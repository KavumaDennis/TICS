/**
 * verify-prod-dataset.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * PRODUCTION DATASET VERIFICATION — runs the REAL Explore modules against a
 * snapshot of the LIVE Firestore `destinations` collection.
 *
 * `verify-firestore-explore.ts` proves the module chain with a schema fixture;
 * THIS script proves the data that is actually in production satisfies the same
 * release contract: canonical ids, coordinates, images, categories, sections and
 * the detail path — and that no Google Places / Overpass / Nominatim request is
 * issued for it.
 *
 *   1. npm run explore:snapshot   (read-only snapshot of production)
 *   2. npm run verify:prod        (offline replay of that snapshot)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import fs from 'fs';
import path from 'path';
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
import { NearMeEngine } from '@/src/modules/explore/services/nearme/NearMeEngine';
import { DEFAULT_NEARBY_FILTERS } from '@/src/modules/explore/types/nearme';
import {
  getDestinationPrimaryImage,
  DESTINATION_FALLBACK_IMAGE,
  isValidImageUrl,
} from '@/src/modules/explore/utils';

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
  fetchLog.push(String(url));
  if (realFetch) return realFetch(url, init);
  return { ok: false, status: 599, json: async () => ({}), text: async () => '' };
};

const blockedCalls = () =>
  fetchLog.filter((u) => BLOCKED_HOSTS.some((h) => u.includes(h)));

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
    failedChecks.push(`${label}${detail === undefined ? '' : ` → ${JSON.stringify(detail)}`}`);
    console.log(`  ✗ ${label}${detail === undefined ? '' : ` → ${JSON.stringify(detail)}`}`);
  }
}

function section(title: string): void {
  console.log('');
  console.log('════════════════════════════════════════════════════════');
  console.log(title);
  console.log('════════════════════════════════════════════════════════');
}

/* ── Snapshot loading ───────────────────────────────────────────────────────── */

interface SnapshotDocument {
  id: string;
  data: Record<string, unknown>;
}

const SNAPSHOT_PATH = path.join('scripts', '.prod-destinations.json');

/** Rebuild the Firestore `{ toDate() }` shape from `{ __timestamp: iso }`. */
function rehydrate(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(rehydrate);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.__timestamp === 'string') {
      return { toDate: () => new Date(record.__timestamp as string) };
    }
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) out[key] = rehydrate(entry);
    return out;
  }
  return value;
}

function loadSnapshotDocuments(): SnapshotDocument[] {
  if (!fs.existsSync(SNAPSHOT_PATH)) {
    throw new Error(
      `missing ${SNAPSHOT_PATH} — run \`npm run explore:snapshot\` first (read-only)`
    );
  }
  const parsed = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  const documents: SnapshotDocument[] = (parsed.documents || []).map(
    (doc: SnapshotDocument) => ({
      id: doc.id,
      data: rehydrate(doc.data) as Record<string, unknown>,
    })
  );
  console.log(
    `[verify-prod] snapshot: ${documents.length} destinations (captured ${parsed.snapshotAt ?? 'unknown'})`
  );
  return documents;
}

const NAIROBI = { lat: -1.2921, lng: 36.8219 };

async function main(): Promise<void> {
  section('0 — CONFIGURATION (release banner)');
  console.log(JSON.stringify(getExploreConfigSummary(), null, 2));
  check('Firestore is the authoritative Explore source', isExploreFirestoreMode() === true);
  check('Google Places disabled', getExploreConfigSummary().googlePlaces === 'DISABLED');
  check('OpenStreetMap disabled', getExploreConfigSummary().openStreetMap === 'DISABLED');

  section('1 — PRODUCTION DATASET LOAD (ONE load, normalized)');
  const documents = loadSnapshotDocuments();
  const ds = hydrateFromRawDocuments(documents);
  const diagnostics = FirestoreExploreRepository.getDiagnostics();
  check('every production document is in the dataset', ds.destinations.length === documents.length);
  check('byId index built for every document', ds.byId.size === documents.length);
  check(
    'every id is the Firestore document id',
    documents.every((d) => ds.byId.get(d.id)?.id === d.id)
  );
  check(
    'every destination is flagged source=firestore',
    ds.destinations.every((d) => d.source === 'firestore')
  );

  section('2 — DATA COMPLETENESS (production report)');
  console.log(
    `Total destinations: ${diagnostics?.total}\n` +
      `With images: ${diagnostics?.withImages}\n` +
      `Missing images: ${diagnostics?.missingImages}\n` +
      `Missing descriptions: ${diagnostics?.missingDescriptions}\n` +
      `Missing categories: ${diagnostics?.missingCategories}\n` +
      `Missing coordinates: ${diagnostics?.missingCoordinates}`
  );
  check('every destination has a description', (diagnostics?.missingDescriptions ?? 1) === 0);
  check('every destination has categories', (diagnostics?.missingCategories ?? 1) === 0);
  check(
    'every destination has coordinates (Near Me depends on it)',
    (diagnostics?.missingCoordinates ?? 1) === 0
  );

  section('3 — IMAGE CONTRACT (Firestore-only images)');
  const withFallback = ds.destinations.filter(
    (d) => getDestinationPrimaryImage(d) === DESTINATION_FALLBACK_IMAGE
  );
  check(
    'every card resolves an https image URL',
    ds.destinations.every((d) => isValidImageUrl(getDestinationPrimaryImage(d)))
  );
  check(
    'no image URL comes from Places/OSM',
    ds.destinations.every(
      (d) => !/maps\.googleapis|photo_reference|overpass|nominatim/i.test(getDestinationPrimaryImage(d))
    )
  );
  console.log(
    `[FirestoreExplore] Destinations rendering the bundled fallback: ${withFallback.length}` +
      (withFallback.length ? ` → ${withFallback.map((d) => d.id).join(', ')}` : '')
  );
  check(
    'destinations without an image are still returned',
    ds.destinations.length === documents.length
  );

  section('4 — TRENDING + POPULAR (section → card → detail)');
  const trending = await FirestoreExploreRepository.getTrendingDestinations(20);
  const popular = await FirestoreExploreRepository.getPopularDestinations(20);
  check('trending derived from Firestore', trending.length > 0, trending.length);
  check('popular derived from Firestore', popular.length > 0, popular.length);
  const trendingService = await ExploreService.loadTrendingDestinations();
  check('ExploreService trending uses Firestore', (trendingService.data?.length ?? 0) === trending.length);
  const popularDetail = await ExploreService.getDestinationById(popular[0].id);
  check('popular → detail resolves the SAME document', popularDetail.data?.id === popular[0].id);

  section('5 — WEEKEND ESCAPES + NEAR ME (local haversine, no provider)');
  const escapes = await FirestoreExploreRepository.getWeekendEscapes(NAIROBI, {
    minKm: 5,
    maxKm: 300,
    limit: 12,
  });
  const nearby = await FirestoreExploreRepository.getNearby(NAIROBI.lat, NAIROBI.lng, 300, 20);
  check('nearby returns production destinations', nearby.length > 0, nearby.length);
  check(
    'nearby sorted nearest-first',
    nearby.every((n, i) => i === 0 || (nearby[i - 1].distance ?? 0) <= (n.distance ?? 0))
  );
  check(
    'nearby items navigate to a Firestore id',
    nearby.every((n) => Boolean(ds.byId.get(n.destinationId || n.id)))
  );
  check(
    'every escape points at a Firestore destination id',
    escapes.every((e) => Boolean(ds.byId.get(e.destinationId)))
  );
  check('escape distances computed locally (km > 0)', escapes.every((e) => (e.distance ?? 0) > 0));
  const escapeDetail = escapes[0]
    ? await ExploreService.getDestinationById(escapes[0].destinationId)
    : null;
  check(
    'weekend escape → detail resolves the SAME document',
    escapeDetail?.data?.id === escapes[0]?.destinationId
  );
  const nearbyDetail = await ExploreService.getDestinationById(
    nearby[0].destinationId || nearby[0].id
  );
  check('nearby card → detail resolves the SAME document', Boolean(nearbyDetail.data));

  section('6 — CATEGORIES + CATEGORY SCREEN + VIEW ALL');
  const categories = getDefaultCategories();
  const counts = await FirestoreExploreRepository.getCategoryCounts(categories);
  console.log('[FirestoreExplore] Category counts: ' + JSON.stringify(counts));
  const nonEmpty = Object.entries(counts)
    .filter(([, n]) => (n as number) > 0)
    .sort((a, b) => (b[1] as number) - (a[1] as number));
  check('category counts derived from the production dataset', nonEmpty.length > 0, nonEmpty.length);
  const topCategory = nonEmpty[0]?.[0] as string;
  const categoryResults = await FirestoreExploreRepository.getDestinationsByCategory(topCategory);
  check(
    `category "${topCategory}" returns production destinations`,
    categoryResults.length > 0,
    categoryResults.length
  );
  check(
    'every category result keeps the Firestore id',
    categoryResults.every((d) => Boolean(ds.byId.get(d.id)))
  );
  const categoryDetail = await ExploreService.getDestinationById(categoryResults[0].id);
  check('category card → detail resolves the SAME document', categoryDetail.data?.id === categoryResults[0].id);

  section('7 — SEARCH (Firestore index → result → detail)');
  const search = await SearchService.performSearch('paris');
  check(
    'search finds the production destination',
    search.destinations.some((r) => r.id === 'FR_Paris'),
    search.destinations.map((r) => r.id)
  );
  check('search result carries the Firestore id for navigation', Boolean(search.destinations[0]?.destinationId));
  const searchDetail = await ExploreService.getDestinationById(search.destinations[0].id);
  check('search → detail resolves the SAME document', searchDetail.data?.id === search.destinations[0].id);

  section('8 — DETAIL + RELATED (Firestore, no provider query)');
  const related = await FirestoreExploreRepository.getRelatedDestinations('FR_Paris', 6);
  check('related destinations resolved', related.length > 0, related.length);
  check('related excludes the source destination', related.every((d) => d.id !== 'FR_Paris'));
  check(
    'related cards resolve images',
    related.every((d) => isValidImageUrl(getDestinationPrimaryImage(d)))
  );

  section('9 — ORCHESTRATOR (the real Explore runtime entry point)');
  const discovery = await DiscoveryOrchestrator.discover({ location: NAIROBI });
  console.log(`[Explorer] providersUsed=${JSON.stringify(discovery.providersUsed)}`);
  check('orchestrator returned categories', discovery.categories.length > 0, discovery.categories.length);
  check('orchestrator returned trending', discovery.trending.length > 0, discovery.trending.length);
  check('orchestrator returned popular', discovery.popular.length > 0, discovery.popular.length);
  check('orchestrator returned a journey feed', discovery.journeyFeed.length > 0, discovery.journeyFeed.length);
  check('orchestrator did NOT use openstreetmap', !discovery.providersUsed.includes('openstreetmap_provider'));
  check('orchestrator did NOT use any Google provider', !discovery.providersUsed.join(',').includes('google'));
  check('orchestrator marked Firestore authoritative', discovery.providersUsed.includes('firestore'));
  check(
    'every section id resolves in the production dataset',
    [
      ...discovery.trending,
      ...discovery.popular,
      ...discovery.weekendEscapes.map((e) => e.destination).filter(Boolean),
    ].every((d: any) => Boolean(ds.byId.get(d.id)))
  );

  section('10 — RELEASE CONSTRAINT: no Google Places / OSM request in Firestore mode');
  const blocked = blockedCalls();
  check('zero Google Places / Overpass / Nominatim requests for production paths', blocked.length === 0, blocked);
  console.log(`[ExploreSource] fetch requests observed: ${fetchLog.length}`);

  section('11 — AROUND YOU + NEAR ME (far location — sparse-dataset regression)');
  // The production dataset is 18 globally-spread destinations. A user farther
  // than the nearby radius from ALL of them (e.g. Kampala, >100km from every
  // destination) previously got an EMPTY "Around You" section and an EMPTY
  // Near Me screen while Trending/Popular rendered fine. Both surfaces must
  // fall back to the nearest destinations instead.
  const KAMPALA = { lat: 0.3476, lng: 32.5825 };
  console.log(`[ExploreSource] far-location probe: Kampala ${KAMPALA.lat},${KAMPALA.lng}`);

  const farWithinRadius = await FirestoreExploreRepository.getNearby(
    KAMPALA.lat, KAMPALA.lng, 100, 20
  );
  check(
    'probe location really is out of radius (strict nearby is empty)',
    farWithinRadius.length === 0,
    farWithinRadius.length
  );

  const farNearby = await FirestoreExploreRepository.getNearby(
    KAMPALA.lat, KAMPALA.lng, 100, 20, { nearestWhenEmpty: true }
  );
  check('far location receives nearest destinations (repository fallback)', farNearby.length > 0, farNearby.length);
  check(
    'fallback stays sorted nearest-first',
    farNearby.every((n, i) => i === 0 || (farNearby[i - 1].distance ?? 0) <= (n.distance ?? 0))
  );
  check(
    'fallback ids resolve in the production dataset',
    farNearby.every((n) => Boolean(ds.byId.get(n.destinationId || n.id)))
  );

  const farDiscovery = await DiscoveryOrchestrator.discover({ location: KAMPALA });
  console.log(`[Explorer] Around You @ far location → ${farDiscovery.nearby.length} places`);
  check('Around You section populated for a far location', farDiscovery.nearby.length > 0, farDiscovery.nearby.length);
  check(
    'Around You items navigate to production dataset ids',
    farDiscovery.nearby.every((n) => Boolean(ds.byId.get(n.destinationId || n.id)))
  );

  const farNearMe = await NearMeEngine.getNearbyExperiences(KAMPALA.lat, KAMPALA.lng, {
    category: 'all',
    sortBy: 'distance',
    filters: DEFAULT_NEARBY_FILTERS as any,
  });
  console.log(`[NearMe] Near Me @ far location → ${farNearMe.places.length} places`);
  check('Near Me screen populated for a far location', farNearMe.places.length > 0, farNearMe.places.length);
  check(
    'Near Me default filters never blank the list',
    NearMeEngine.filterPlaces(farNearMe.places, DEFAULT_NEARBY_FILTERS as any).length > 0
  );
  check(
    'Near Me places navigate to production dataset ids',
    farNearMe.places.every((p) => Boolean(ds.byId.get(p.id)))
  );

  section('SUMMARY');
  console.log(`Checks: ${checks}   Failures: ${failures}`);
  for (const failed of failedChecks) console.log(`  ✗ ${failed}`);
  try {
    fs.writeFileSync(
      path.join('scripts', '.verify-prod-summary.json'),
      JSON.stringify(
        {
          checks,
          failures,
          failedChecks,
          snapshot: SNAPSHOT_PATH,
          config: getExploreConfigSummary(),
          destinations: diagnostics?.total,
          withImages: diagnostics?.withImages,
          fallbackImages: withFallback.map((d) => d.id),
          missingCoordinates: diagnostics?.missingCoordinates,
          trending: trending.length,
          popular: popular.length,
          weekendEscapes: escapes.length,
          nearby: nearby.length,
          categoriesWithResults: nonEmpty.length,
          blockedRequests: blocked.length,
        },
        null,
        2
      )
    );
  } catch {
    // best effort
  }
  if (failures > 0) {
    console.log('❌ PRODUCTION DATASET VERIFICATION FAILED');
    process.exit(1);
  }
  console.log('✅ PRODUCTION DATASET VERIFICATION PASSED');
  process.exit(0);
}

main().catch((error) => {
  console.error('[verify-prod] fatal:', error?.message || error);
  process.exit(1);
});
