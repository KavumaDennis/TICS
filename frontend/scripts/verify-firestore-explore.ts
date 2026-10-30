/**
 * verify-firestore-explore.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * RUNTIME END-TO-END VERIFICATION of the FIRESTORE-ONLY Explore release.
 *
 * Executes the REAL production modules against a fixture of the Firestore
 * `destinations` schema (the SAME shape scripts/seedDestinations.ts writes and
 * scripts/curateDestinationImages.js completes with images) and proves the full
 * chain required by the release:
 *
 *   Firestore document
 *        ↓ FirestoreExploreRepository (ONE dataset load, cache-first)
 *        ↓ ExploreService / SearchService (no per-screen queries)
 *   Trending · Popular · Weekend Escapes · Categories · Category · View All
 *   Search · Related · Destination Detail
 *
 * It also asserts the release constraint directly: ZERO Google Places /
 * Overpass / Nominatim requests are issued for any destination path, and a
 * destination WITHOUT an image is still returned (never filtered out) and
 * falls back to the TICS fallback image.
 *
 * Run: npm run verify:firestore
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  FirestoreExploreRepository,
  hydrateFromRawDocuments,
} from '@/src/modules/explore/services/firestore/FirestoreExploreRepository';
import { ExploreService } from '@/src/modules/explore/services/ExploreService';
import { SearchService } from '@/src/modules/explore/services/SearchService';
import { DiscoveryOrchestrator } from '@/src/modules/explore/services/discovery/DiscoveryOrchestrator';
import { getDefaultCategories } from '@/src/modules/explore/services/discovery/CategoryDiscoveryEngine';
import {
  getExploreConfigSummary,
  isExploreFirestoreMode,
} from '@/src/modules/explore/config/exploreConfig';
import {
  getDestinationPrimaryImage,
  DESTINATION_FALLBACK_IMAGE,
} from '@/src/modules/explore/utils';
import type { Destination } from '@/src/modules/explore/types';

/* ── Fetch spy: proves Google Places / OSM are never contacted ──────────────── */

const BLOCKED_HOSTS = [
  'maps.googleapis.com',
  'places.googleapis.com',
  'nominatim.openstreetmap.org',
  'overpass-api.de',
  'api.openstreetmap.org',
];

const fetchLog: string[] = [];
const realFetch: any = (global as any).fetch;
(global as any).fetch = async (url: string, init: any = {}) => {
  const u = String(url);
  fetchLog.push(u);
  if (realFetch) return realFetch(url, init);
  return { ok: false, status: 599, json: async () => ({}), text: async () => '' };
};

function blockedCalls(): string[] {
  return fetchLog.filter((u) => BLOCKED_HOSTS.some((h) => u.includes(h)));
}

/* ── Test harness ───────────────────────────────────────────────────────────── */

let checks = 0;
let failures = 0;
const failedChecks: string[] = [];

function check(label: string, ok: boolean, detail?: unknown): void {
  checks += 1;
  if (ok) {
    console.log(`  ✓ ${label}`);
  } else {
    failures += 1;
    failedChecks.push(
      `${label}${detail === undefined ? '' : ` → ${JSON.stringify(detail)}`}`
    );
    console.log(`  ✗ ${label}${detail === undefined ? '' : ` → ${JSON.stringify(detail)}`}`);
  }
}

function section(title: string): void {
  console.log('');
  console.log('════════════════════════════════════════════════════════');
  console.log(title);
  console.log('════════════════════════════════════════════════════════');
}

/* ── Firestore fixture (the real `destinations` schema) ─────────────────────── */

const WIKI = 'https://upload.wikimedia.org/wikipedia/commons/thumb';

function doc(
  id: string,
  name: string,
  country: string,
  countryCode: string,
  city: string,
  lat: number,
  lng: number,
  travelCategories: string[],
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    data: {
      name,
      country,
      countryCode,
      city,
      description: `${name} — curated TICS destination in ${country}.`,
      travelTips: ['Visit early', 'Carry cash', 'Book ahead'],
      bestTimeToVisit: 'June–September',
      currency: 'Local currency',
      language: 'Local language',
      timezone: 'UTC+3',
      topAttractions: [`${name} Old Town`, `${name} Viewpoint`],
      travelCategories,
      estimatedBudget: { min: 500, max: 2500, currency: 'USD' },
      lat,
      lng,
      active: true,
      ...extra,
    } as Record<string, unknown>,
  };
}

const FIXTURES = [
  // ── every image shape the normalizer must understand ──────────────────────
  doc('FR_Paris', 'Paris', 'France', 'FR', 'Paris', 48.8566, 2.3522,
    ['culture', 'romantic', 'food', 'art', 'history', 'shopping'], {
      rating: 4.9, reviewCount: 4200, popularityScore: 99, featured: true, trending: true,
      featuredRank: 1,
      coverImage: `${WIKI}/a/paris.jpg`,
      images: [`${WIKI}/a/paris.jpg`, `${WIKI}/b/paris-2.jpg`, `${WIKI}/c/paris-3.jpg`],
      highlights: ['Eiffel Tower', 'Louvre'],
      activities: ['Museum hopping', 'Seine cruise'],
    }),
  doc('JP_Tokyo', 'Tokyo', 'Japan', 'JP', 'Tokyo', 35.6762, 139.6503,
    ['culture', 'food', 'technology', 'shopping', 'history'], {
      rating: 4.8, reviewCount: 3900, popularityScore: 97, trending: true,
      imageUrl: `${WIKI}/d/tokyo.jpg`, // legacy single-image field
    }),
  doc('GR_Santorini', 'Santorini', 'Greece', 'GR', 'Santorini', 36.3932, 25.4615,
    ['beach', 'romantic', 'food', 'culture', 'photography'], {
      rating: 4.7, reviewCount: 2100, popularityScore: 94,
      image: `${WIKI}/e/santorini.jpg`, // legacy `image` field
    }),
  doc('ID_Bali', 'Bali', 'Indonesia', 'ID', 'Bali', -8.4095, 115.1889,
    ['beach', 'culture', 'spa', 'nature', 'yoga', 'surf'], {
      rating: 4.7, reviewCount: 3300, popularityScore: 93,
      photos: [{ url: `${WIKI}/f/bali.jpg` }], // legacy `photos[]`
    }),
  doc('MV_Maldives', 'Maldives', 'Maldives', 'MV', 'Malé', 3.2028, 73.2207,
    ['beach', 'diving', 'romantic', 'luxury', 'nature'], {
      rating: 4.8, reviewCount: 1800, popularityScore: 92,
      gallery: [`${WIKI}/g/maldives.jpg`], // legacy `gallery[]`
    }),
  doc('KE_Nairobi', 'Nairobi', 'Kenya', 'KE', 'Nairobi', -1.2921, 36.8219,
    ['safari', 'culture', 'nature', 'business', 'history'], {
      rating: 4.4, reviewCount: 900, popularityScore: 78,
      // Firebase Storage reference → must become an HTTPS download URL
      coverImage: 'gs://tics-app.appspot.com/destination_images/KE_Nairobi/cover.jpg',
      images: ['gs://tics-app.appspot.com/destination_images/KE_Nairobi/cover.jpg'],
    }),
  doc('TZ_Zanzibar', 'Zanzibar', 'Tanzania', 'TZ', 'Zanzibar', -6.1659, 39.2026,
    ['beach', 'culture', 'history', 'diving', 'spice'], {
      rating: 4.6, reviewCount: 1500, popularityScore: 88,
      coverImage: `${WIKI}/h/zanzibar.jpg`,
    }),
  doc('KE_Mount_Kenya', 'Mount Kenya', 'Kenya', 'KE', 'Nanyuki', -0.1521, 37.3084,
    ['nature', 'adventure', 'outdoor'], {
      rating: 4.7, reviewCount: 640, popularityScore: 70,
      coverImage: `${WIKI}/i/mount-kenya.jpg`,
    }),
  // Two more Kenyan destinations close to Nairobi so the Weekend Escape /
  // Nearby sections have a realistic pool to rank (all within 300km).
  doc('KE_Lake_Naivasha', 'Lake Naivasha', 'Kenya', 'KE', 'Naivasha', -0.7167, 36.4333,
    ['nature', 'wildlife', 'birdwatching', 'outdoor'], {
      rating: 4.6, reviewCount: 480, popularityScore: 64,
      coverImage: `${WIKI}/j/naivasha.jpg`,
    }),
  doc('KE_Lake_Nakuru', 'Lake Nakuru', 'Kenya', 'KE', 'Nakuru', -0.3031, 36.08,
    ['wildlife', 'nature', 'safari', 'birdwatching'], {
      rating: 4.7, reviewCount: 520, popularityScore: 68,
      coverImage: `${WIKI}/k/nakuru.jpg`,
    }),
  doc('KE_Marsabit', 'Marsabit', 'Kenya', 'KE', 'Marsabit', 2.3344, 37.99,
    ['desert', 'culture', 'nature'], {
      rating: 4.1, reviewCount: 120, popularityScore: 30,
      // NO image field at all — must still be returned, never filtered out
    }),
];

const PARIS_ID = 'FR_Paris';
const NAIROBI = { lat: -1.2921, lng: 36.8219 };

/* ── The end-to-end walk (every Explore data path) ──────────────────────────── */

async function main(): Promise<void> {
  section('0 — CONFIGURATION (release banner)');
  console.log(JSON.stringify(getExploreConfigSummary(), null, 2));
  check('Firestore is the authoritative Explore source', isExploreFirestoreMode() === true);
  check('Google Places disabled', getExploreConfigSummary().googlePlaces === 'DISABLED');
  check('OpenStreetMap disabled', getExploreConfigSummary().openStreetMap === 'DISABLED');

  section('1 — FIRESTORE DATASET LOAD (ONE load, normalized)');
  const ds = hydrateFromRawDocuments(FIXTURES);
  const diagnostics = FirestoreExploreRepository.getDiagnostics();
  check('dataset hydrated from Firestore documents', ds.destinations.length === FIXTURES.length, ds.destinations.length);
  check('byId index built', ds.byId.size === FIXTURES.length);

  const paris = ds.byId.get(PARIS_ID);
  check('canonical id preserved (FR_Paris)', paris?.id === PARIS_ID);
  check('source flagged firestore', paris?.source === 'firestore');
  check('coverImage normalized', Boolean(paris?.coverImage), paris?.coverImage);
  check('gallery normalized (3 images)', paris?.imageUrls?.length === 3, paris?.imageUrls?.length);
  check('editorial categories retained', (paris?.rawCategories || []).includes('history'));
  check('coordinates normalized', paris?.coordinates?.lat === 48.8566);
  check('legacy imageUrl normalized', ds.byId.get('JP_Tokyo')?.imageUrls?.[0]?.includes('tokyo') === true);
  check('legacy image field normalized', ds.byId.get('GR_Santorini')?.imageUrls?.length === 1);
  check('legacy photos[] normalized', ds.byId.get('ID_Bali')?.coverImage?.includes('bali') === true);
  check('legacy gallery[] normalized', ds.byId.get('MV_Maldives')?.coverImage?.includes('maldives') === true);
  check(
    'gs:// Storage reference converted to HTTPS',
    ds.byId.get('KE_Nairobi')?.coverImage?.startsWith('https://firebasestorage.googleapis.com/') === true,
    ds.byId.get('KE_Nairobi')?.coverImage
  );

  // §8 — a destination without an image is KEPT and falls back.
  const marsabit = ds.byId.get('KE_Marsabit') as Destination;
  check('destination without image still in dataset', Boolean(marsabit));
  check('destination without image reported', diagnostics?.missingImagesList.some((m) => m.id === 'KE_Marsabit') === true);
  check(
    'destination without image uses the TICS fallback card image',
    getDestinationPrimaryImage(marsabit) === DESTINATION_FALLBACK_IMAGE
  );

  section('2 — COMPLETENESS REPORT (§32)');
  console.log(
    `Total destinations: ${diagnostics?.total}\n` +
      `Complete (with images): ${diagnostics?.withImages}\n` +
      `Missing images: ${diagnostics?.missingImages}\n` +
      `Missing descriptions: ${diagnostics?.missingDescriptions}\n` +
      `Missing categories: ${diagnostics?.missingCategories}\n` +
      `Missing coordinates: ${diagnostics?.missingCoordinates}`
  );
  check('image completeness counted', (diagnostics?.withImages ?? 0) + (diagnostics?.missingImages ?? 0) === FIXTURES.length);

  section('3 — TRENDING (Firestore → card → View All → detail)');
  const trending = await FirestoreExploreRepository.getTrendingDestinations(20);
  check('trending derived from Firestore', trending.length > 0, trending.length);
  const trendingService = await ExploreService.loadTrendingDestinations();
  check('ExploreService trending uses Firestore', (trendingService.data?.length ?? 0) === trending.length);
  const firstTrending = trending[0];

  section('4 — POPULAR (Firestore → card → View All → detail)');
  const popular = await FirestoreExploreRepository.getPopularDestinations(20);
  check('popular derived from Firestore', popular.length > 0, popular.length);
  const popularService = await ExploreService.loadPopularDestinations();
  check('ExploreService popular uses Firestore', (popularService.data?.length ?? 0) === popular.length);
  const popularDetail = await ExploreService.getDestinationById(popular[0].id);
  check('popular → detail resolves the SAME document', popularDetail.data?.id === popular[0].id);
  check('popular card resolves an image', Boolean(getDestinationPrimaryImage(popular[0])));

  section('5 — WEEKEND ESCAPES (Firestore + local haversine → View All → detail)');
  const escapes = await FirestoreExploreRepository.getWeekendEscapes(NAIROBI, {
    minKm: 5,
    maxKm: 300,
    limit: 12,
  });
  check('weekend escapes derived from Firestore', escapes.length > 0, escapes.length);
  check('multiple escapes ranked locally', escapes.length >= 3, escapes.length);
  check('every escape points at a Firestore destination id', escapes.every((e) => Boolean(ds.byId.get(e.destinationId))));
  check('distance computed locally (km > 0)', escapes.every((e) => (e.distance ?? 0) > 0));
  const escapeDetail = await ExploreService.getDestinationById(escapes[0].destinationId);
  check('weekend escape → detail resolves the SAME document', escapeDetail.data?.id === escapes[0].destinationId);

  section('6 — CATEGORIES (Firestore counts) + CATEGORY SCREEN + VIEW ALL');
  const categories = getDefaultCategories();
  const counts = await FirestoreExploreRepository.getCategoryCounts(categories);
  console.log('[FirestoreExplore] Category counts: ' + JSON.stringify(counts));
  check('category counts derived from the Firestore dataset', Object.keys(counts).length > 0);
  check('Beaches count > 0', (counts['beach'] ?? 0) > 0, counts['beach']);
  check('Wildlife count > 0 (safari inventory)', (counts['wildlife'] ?? 0) > 0, counts['wildlife']);
  check('Historical count > 0 (history inventory)', (counts['historical'] ?? 0) > 0, counts['historical']);
  check('Nature count > 0', (counts['nature'] ?? 0) > 0, counts['nature']);

  const wildlife = await FirestoreExploreRepository.getDestinationsByCategory('wildlife');
  check('tapping Wildlife returns Firestore destinations', wildlife.length > 0, wildlife.length);
  check('Wildlife results include the safari inventory', wildlife.some((d) => d.id === 'KE_Nairobi'));

  // Editorial slugs that are not part of the default grid still resolve — this
  // is what the `exploreCategories` collection can contain (e.g. "Luxury").
  const luxury = await FirestoreExploreRepository.getDestinationsByCategory('luxury');
  check('editorial category "Luxury" resolves from Firestore', luxury.length > 0, luxury.length);
  const historical = await FirestoreExploreRepository.getDestinationsByCategory('historical');
  check('editorial category "Historical" resolves from Firestore', historical.length > 0, historical.length);
  const wildlifePage = await ExploreService.loadDestinationsByCategory('wildlife');
  check(
    'Category screen uses the Firestore dataset',
    wildlifePage.data.length === wildlife.length && wildlifePage.total === wildlife.length
  );

  const beachesAll = await FirestoreExploreRepository.getDestinationsByCategory('beach');
  check('Beaches returns Firestore destinations', beachesAll.length > 0, beachesAll.length);
  const beachesPage1 = await ExploreService.loadDestinationsByCategory('beach', '0');
  const beachesPage2 = beachesPage1.hasMore
    ? await ExploreService.loadDestinationsByCategory('beach', beachesPage1.lastCursor ?? undefined)
    : { data: [] as Destination[], hasMore: false, total: beachesAll.length, lastCursor: null };
  check(
    'Beaches → View All pages over the same dataset',
    beachesPage1.data.length > 0
  );
  check(
    'View All second page is distinct (no duplicates)',
    beachesPage2.data.every((d) => !beachesPage1.data.some((p) => p.id === d.id))
  );
  const categoryDetail = await ExploreService.getDestinationById(beachesAll[0].id);
  check('category card → detail resolves the SAME document', categoryDetail.data?.id === beachesAll[0].id);

  section('7 — SEARCH (Firestore index → result → detail)');
  const search = await SearchService.performSearch('paris');
  check('search finds the Firestore destination', search.destinations.some((r) => r.id === PARIS_ID), search.destinations.map((d) => d.id));
  check('search result carries the Firestore id for navigation', search.destinations[0]?.destinationId === PARIS_ID);
  check('search result carries an image', Boolean(search.destinations[0]?.imageUrl));
  const searchDetail = await ExploreService.getDestinationById(search.destinations[0].id);
  check('search → detail resolves the SAME document', searchDetail.data?.id === PARIS_ID);
  const suggestions = await SearchService.getAutocompleteSuggestions('zanz');
  check('autocomplete suggestions come from Firestore', suggestions.some((s) => s.text.toLowerCase().includes('zanzibar')));
  const countrySearch = await SearchService.performSearch('kenya');
  check('search matches country/city too', countrySearch.destinations.length >= 3, countrySearch.destinations.length);

  section('8 — RELATED DESTINATIONS (Firestore, no provider query)');
  const related = await FirestoreExploreRepository.getRelatedDestinations(PARIS_ID, 6);
  check('related destinations resolved', related.length > 0, related.length);
  check('related excludes the source destination', related.every((d) => d.id !== PARIS_ID));
  check('related cards resolve images', related.every((d) => Boolean(getDestinationPrimaryImage(d))));
  const relatedDetail = await ExploreService.getDestinationById(related[0].id);
  check('related → detail resolves the SAME document', relatedDetail.data?.id === related[0].id);

  section('9 — NEARBY (Firestore coordinates + local distance)');
  const nearby = await FirestoreExploreRepository.getNearby(NAIROBI.lat, NAIROBI.lng, 300, 20);
  check('nearby places come from Firestore', nearby.length > 0, nearby.length);
  check('multiple nearby destinations ranked by distance', nearby.length >= 3, nearby.length);
  check('nearby distances computed locally', nearby.every((n) => typeof n.distance === 'number'));
  check(
    'nearby sorted nearest-first',
    nearby.every((n, i) => i === 0 || (nearby[i - 1].distance ?? 0) <= (n.distance ?? 0))
  );
  check('nearby items navigate to a Firestore id', nearby.every((n) => Boolean(ds.byId.get(n.destinationId || n.id))));

  section('10 — ORCHESTRATOR (the real Explore runtime entry point)');
  const discovery = await DiscoveryOrchestrator.discover({ location: NAIROBI });
  console.log(`[Explorer] providersUsed=${JSON.stringify(discovery.providersUsed)}`);
  check('orchestrator returned categories', discovery.categories.length > 0, discovery.categories.length);
  check('orchestrator returned trending', discovery.trending.length > 0, discovery.trending.length);
  check('orchestrator returned popular', discovery.popular.length > 0, discovery.popular.length);
  check('orchestrator returned weekend escapes', discovery.weekendEscapes.length > 0, discovery.weekendEscapes.length);
  check('orchestrator returned a journey feed', discovery.journeyFeed.length > 0, discovery.journeyFeed.length);
  check(
    'journey feed items navigate to Firestore destinations',
    discovery.journeyFeed.every((item) => Boolean(ds.byId.get(item.destinationId)))
  );
  check(
    'journey feed items carry images',
    discovery.journeyFeed.every((item) => /^https?:\/\//.test(item.imageUrl))
  );
  check('orchestrator did NOT use openstreetmap', !discovery.providersUsed.includes('openstreetmap_provider'));
  check('orchestrator did NOT use any Google provider', !discovery.providersUsed.join(',').includes('google'));
  check('orchestrator marked Firestore authoritative', discovery.providersUsed.includes('firestore'));
  check(
    'every section id resolves in the Firestore dataset',
    [
      ...discovery.trending,
      ...discovery.popular,
      ...discovery.weekendEscapes.map((e) => e.destination).filter(Boolean),
    ].every((d: any) => Boolean(ds.byId.get(d.id)))
  );

  section('11 — RELEASE CONSTRAINT: no Google Places / OSM request in Firestore mode');
  const blocked = blockedCalls();
  check('zero Google Places / Overpass / Nominatim requests for destination paths', blocked.length === 0, blocked);
  console.log(`[ExploreSource] fetch requests observed: ${fetchLog.length}`);

  section('12 — ID CONSISTENCY (§15) across every section');
  const idsEverywhere = [
    ...trending.map((d) => d.id),
    ...popular.map((d) => d.id),
    ...wildlife.map((d) => d.id),
    ...beachesAll.map((d) => d.id),
    ...nearby.map((n) => n.destinationId || n.id),
    ...escapes.map((e) => e.destinationId),
    ...search.destinations.map((r) => r.id),
    ...related.map((d) => d.id),
  ];
  check('every id in every section is a Firestore document id', idsEverywhere.every((id) => Boolean(ds.byId.get(id))));
  check('no array-index ids generated', idsEverywhere.every((id) => !/^\d+$/.test(id)));

  section('13 — IMAGES RENDER FROM FIRESTORE ONLY (§31)');
  for (const d of [...trending, ...popular].slice(0, 6)) {
    const url = getDestinationPrimaryImage(d);
    check(`${d.name}: card image resolvable (https)`, /^https?:\/\//.test(url));
    check(
      `${d.name}: no Places/OSM photo reference`,
      !/maps\.googleapis|photo_reference|overpass|nominatim/i.test(url)
    );
  }
  check('Paris detail gallery has multiple images', (paris?.imageUrls?.length ?? 0) > 1);

  section('SUMMARY');
  console.log(`Checks: ${checks}   Failures: ${failures}`);
  for (const failed of failedChecks) {
    console.log(`  ✗ ${failed}`);
  }
  try {
    // Machine-readable result for CI / release sign-off (§37).
    require('fs').writeFileSync(
      'scripts/.verify-firestore-summary.json',
      JSON.stringify(
        {
          checks,
          failures,
          failedChecks,
          config: getExploreConfigSummary(),
          destinations: diagnostics?.total,
          withImages: diagnostics?.withImages,
          missingImages: diagnostics?.missingImages,
          trending: trending.length,
          popular: popular.length,
          weekendEscapes: escapes.length,
          categories: categories.length,
          nearby: nearby.length,
          blockedRequests: blocked.length,
        },
        null,
        2
      )
    );
  } catch {
    // summary file is best-effort
  }
  if (failures > 0) {
    console.log('❌ FIRESTORE EXPLORE VERIFICATION FAILED');
    process.exit(1);
  }
  console.log('✅ FIRESTORE EXPLORE VERIFICATION PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('[verify-firestore-explore] fatal:', err);
  process.exit(1);
});

