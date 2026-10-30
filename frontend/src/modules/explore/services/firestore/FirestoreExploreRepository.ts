/**
 * FirestoreExploreRepository.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * THE Firestore Explore repository — the single authoritative data source for
 * the entire Explore experience in this release.
 *
 *   Firestore `destinations` collection
 *        ↓  (ONE paginated dataset load, coalesced)
 *   ExploreDestination[]  (normalized via FirestoreExploreNormalizer)
 *        ↓  (memory cache + AsyncStorage persistence, 12h TTL)
 *   derived locally:
 *        Trending · Popular · Weekend Escapes · Categories · Category results
 *        View All · Search · Related · Nearby (local haversine)
 *
 * Guarantees:
 *   • NO Google Places / Overpass / Nominatim / Ticketmaster request is ever
 *     issued from this module.
 *   • Cache-first rendering: a persisted dataset renders instantly and the
 *     Firestore refresh happens in the background.
 *   • Firestore failure → the cached dataset is served (no API fallback, no
 *     empty Explore screen). Destinations missing images are NEVER dropped —
 *     they fall back to the TICS bundled fallback image and are logged.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { FIRESTORE_COLLECTIONS } from '@/src/modules/explore/constants';
import {
  EXPLORE_CONFIG,
  logExploreSourceConfig,
} from '@/src/modules/explore/config/exploreConfig';
import type {
  Destination,
  ExploreDestination,
  JourneyFeedItem,
  NearbyItem,
  WeekendEscape,
} from '@/src/modules/explore/types';
import { haversineDistance } from '@/src/modules/explore/utils';
import {
  matchesCategorySlug,
} from '../discovery/categoryMatching';
import {
  hasUsableImage,
  normalizeFirestoreDestination,
} from './FirestoreExploreNormalizer';

/* ── Public types ───────────────────────────────────────────────────────────── */

export interface ExploreDataset {
  destinations: ExploreDestination[];
  byId: Map<string, ExploreDestination>;
  loadedAt: number;
  /** Where the currently served dataset came from. */
  servedFrom: 'memory' | 'persisted-cache' | 'firestore';
}

export interface DatasetDiagnostics {
  total: number;
  withImages: number;
  missingImages: number;
  missingImagesList: { id: string; name: string }[];
  missingDescriptions: number;
  missingCategories: number;
  missingCoordinates: number;
  loadedAt: number;
  servedFrom: ExploreDataset['servedFrom'];
}

/* ── Constants ──────────────────────────────────────────────────────────────── */

const PERSIST_KEY = '@tics/firestore_explore_dataset/v1';

/* ── Module state ───────────────────────────────────────────────────────────── */

let dataset: ExploreDataset | null = null;
let inFlightLoad: Promise<ExploreDataset> | null = null;
let persistScheduled = false;
let diagnostics: DatasetDiagnostics | null = null;

function isStale(loadedAt: number): boolean {
  return Date.now() - loadedAt > EXPLORE_CONFIG.datasetCacheTtlMs;
}

/* ── Firestore reader (ONE efficient dataset load) ──────────────────────────── */

/**
 * Stream the whole `destinations` collection with stable document-id ordering.
 * For datasets up to `datasetPageSize` documents this is exactly ONE query.
 */
async function fetchAllRawDocuments(): Promise<
  { id: string; data: Record<string, unknown> }[]
> {
  const db = getFirebaseFirestore();
  const col = collection(db, FIRESTORE_COLLECTIONS.DESTINATIONS);
  const out: { id: string; data: Record<string, unknown> }[] = [];
  let cursor: QueryDocumentSnapshot | null = null;

  for (let page = 0; page < EXPLORE_CONFIG.datasetMaxPages; page += 1) {
    const q: Query<DocumentData, DocumentData> = cursor
      ? query(
          col,
          orderBy(documentId()),
          startAfter(cursor),
          limit(EXPLORE_CONFIG.datasetPageSize)
        )
      : query(col, orderBy(documentId()), limit(EXPLORE_CONFIG.datasetPageSize));

    const snap: QuerySnapshot<DocumentData, DocumentData> = await getDocs(q);
    for (const docSnap of snap.docs) {
      out.push({ id: docSnap.id, data: docSnap.data() as Record<string, unknown> });
    }
    if (snap.size < EXPLORE_CONFIG.datasetPageSize) break;
    cursor = snap.docs[snap.docs.length - 1] ?? null;
    if (!cursor) break;
  }

  return out;
}

/* ── Persistence ────────────────────────────────────────────────────────────── */

interface PersistedDataset {
  loadedAt: number;
  destinations: ExploreDestination[];
}

function serializeDataset(ds: ExploreDataset): string {
  const payload: PersistedDataset = {
    loadedAt: ds.loadedAt,
    destinations: ds.destinations.map((d) => ({
      ...d,
      // Firestore Timestamp objects never survive JSON — persist plain dates.
      createdAt: d.createdAt instanceof Date ? d.createdAt : new Date(0),
      updatedAt: d.updatedAt instanceof Date ? d.updatedAt : new Date(0),
    })),
  };
  return JSON.stringify(payload);
}

function deserializeDataset(raw: string): ExploreDataset | null {
  try {
    const parsed = JSON.parse(raw) as PersistedDataset;
    if (!parsed || !Array.isArray(parsed.destinations)) return null;
    const destinations = parsed.destinations.map((d) => ({
      ...d,
      createdAt: new Date(d.createdAt ?? 0),
      updatedAt: new Date(d.updatedAt ?? 0),
    }));
    return {
      destinations,
      byId: new Map(destinations.map((d) => [d.id, d])),
      loadedAt: typeof parsed.loadedAt === 'number' ? parsed.loadedAt : 0,
      servedFrom: 'persisted-cache',
    };
  } catch {
    return null;
  }
}

async function readPersistedDataset(): Promise<ExploreDataset | null> {
  try {
    const raw = await AsyncStorage.getItem(PERSIST_KEY);
    if (typeof raw !== 'string' || !raw) return null;
    return deserializeDataset(raw);
  } catch (err) {
    console.warn('[FirestoreExplore] persisted cache read failed:', err);
    return null;
  }
}

async function persistDataset(ds: ExploreDataset): Promise<void> {
  try {
    await AsyncStorage.setItem(PERSIST_KEY, serializeDataset(ds));
  } catch (err) {
    console.warn('[FirestoreExplore] persisted cache write failed:', err);
  }
}

/** Debounced background persistence (never blocks rendering). */
function schedulePersist(ds: ExploreDataset): void {
  if (persistScheduled) return;
  persistScheduled = true;
  setTimeout(() => {
    persistScheduled = false;
    void persistDataset(ds);
  }, 250);
}

/* ── Hydration + diagnostics ────────────────────────────────────────────────── */

/**
 * Build an ExploreDataset from raw Firestore documents.
 *
 * Exposed publicly because it is the single entry point used by:
 *   • the Firestore loader below,
 *   • the offline/verification harness,
 *   • the admin curation tooling.
 *
 * Destinations missing images are KEPT (never filtered out) — the TICS
 * fallback image is rendered instead — and are reported so the dataset can be
 * completed before the release.
 */
export function hydrateFromRawDocuments(
  docs: { id: string; data: Record<string, unknown> }[],
  servedFrom: ExploreDataset['servedFrom'] = 'firestore'
): ExploreDataset {
  const destinations: ExploreDestination[] = [];
  const missingImagesList: { id: string; name: string }[] = [];
  let withImages = 0;
  let missingDescriptions = 0;
  let missingCategories = 0;
  let missingCoordinates = 0;

  for (const { id, data } of docs) {
    const destination = normalizeFirestoreDestination(id, data);
    destinations.push(destination);

    const hasImage = hasUsableImage(destination);
    if (hasImage) {
      withImages += 1;
    } else {
      missingImagesList.push({ id, name: destination.name });
      console.log(
        `[FirestoreExplore] Missing image:\ndestination="${destination.name}"\nid="${id}"`
      );
    }

    if (!destination.description) missingDescriptions += 1;
    if (!destination.rawCategories?.length) missingCategories += 1;
    if (!destination.latitude && !destination.longitude) missingCoordinates += 1;
  }

  const ds: ExploreDataset = {
    destinations,
    byId: new Map(destinations.map((d) => [d.id, d])),
    loadedAt: Date.now(),
    servedFrom,
  };

  dataset = ds;
  diagnostics = {
    total: destinations.length,
    withImages,
    missingImages: missingImagesList.length,
    missingImagesList,
    missingDescriptions,
    missingCategories,
    missingCoordinates,
    loadedAt: ds.loadedAt,
    servedFrom,
  };

  logExploreSourceConfig();
  console.log(
    '[FirestoreExplore]\n' +
      `Destinations loaded: ${destinations.length}\n` +
      `Destinations with images: ${withImages}\n` +
      `Destinations missing images: ${missingImagesList.length}`
  );

  return ds;
}

/* ── Loading (cache-first + background refresh) ─────────────────────────────── */

async function fetchAndHydrate(): Promise<ExploreDataset> {
  const raw = await fetchAllRawDocuments();
  const ds = hydrateFromRawDocuments(raw, 'firestore');
  schedulePersist(ds);
  return ds;
}

/** Non-blocking Firestore refresh; never rejects into callers. */
function refreshInBackground(): Promise<ExploreDataset | null> {
  if (inFlightLoad) return inFlightLoad as Promise<ExploreDataset | null>;

  const run = fetchAndHydrate()
    .catch((err) => {
      console.warn(
        '[FirestoreExplore] Firestore refresh failed — serving cached Firestore dataset instead. ' +
          'Google Places / OpenStreetMap are NOT used as fallback.',
        err
      );
      return null;
    })
    .finally(() => {
      inFlightLoad = null;
    });

  inFlightLoad = run as Promise<ExploreDataset>;
  return run;
}

/** Log the summary lines for a dataset served from cache. */
function logCachedSummary(ds: ExploreDataset): void {
  const missing = ds.destinations.filter(
    (d) => !(d.imageUrls?.length ?? 0) && !d.images?.[0]?.url
  );
  console.log(
    '[FirestoreExplore]\n' +
      `Destinations loaded: ${ds.destinations.length} (cached)\n` +
      `Destinations with images: ${ds.destinations.length - missing.length}\n` +
      `Destinations missing images: ${missing.length}`
  );
  diagnostics = {
    total: ds.destinations.length,
    withImages: ds.destinations.length - missing.length,
    missingImages: missing.length,
    missingImagesList: missing.map((d) => ({ id: d.id, name: d.name })),
    missingDescriptions: ds.destinations.filter((d) => !d.description).length,
    missingCategories: ds.destinations.filter((d) => !d.rawCategories?.length).length,
    missingCoordinates: ds.destinations.filter((d) => !d.latitude && !d.longitude).length,
    loadedAt: ds.loadedAt,
    servedFrom: ds.servedFrom,
  };
}

/**
 * Cache-first dataset access.
 *
 *   1. memory cache      → instant
 *   2. persisted cache   → instant + background Firestore refresh
 *   3. cold start        → ONE awaited Firestore dataset load
 *
 * If Firestore is temporarily unavailable the cached dataset is served as the
 * emergency fallback. Google Places / OpenStreetMap are never consulted.
 */
async function load(options: { forceRefresh?: boolean } = {}): Promise<ExploreDataset> {
  logExploreSourceConfig();

  if (dataset) {
    if (options.forceRefresh || isStale(dataset.loadedAt)) {
      void refreshInBackground();
    }
    return dataset;
  }

  const persisted = await readPersistedDataset();
  if (persisted && persisted.destinations.length > 0) {
    dataset = persisted;
    logCachedSummary(persisted);
    console.log(
      '[FirestoreExplore] Rendered cached Firestore dataset instantly — refreshing in background.'
    );
    void refreshInBackground();
    return persisted;
  }

  try {
    if (inFlightLoad) return await inFlightLoad;
    return await fetchAndHydrate();
  } catch (err) {
    console.warn('[FirestoreExplore] Initial Firestore load failed:', err);
    const empty: ExploreDataset = {
      destinations: [],
      byId: new Map(),
      loadedAt: 0,
      servedFrom: 'firestore',
    };
    dataset = empty;
    return empty;
  }
}

/** Synchronous access to the currently hydrated dataset (may be empty). */
function getLoadedDataset(): ExploreDataset {
  return dataset ?? { destinations: [], byId: new Map(), loadedAt: 0, servedFrom: 'memory' };
}

/** Diagnostics for the last hydrated/served dataset. */
function getDiagnostics(): DatasetDiagnostics | null {
  return diagnostics;
}

/* ── Derivation helpers (local — NO extra Firestore queries) ─────────────────── */

/** Stable, deterministic hash used only for tie-breaking (never for identity). */
function stableHash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i += 1) {
    h = (h * 31 + value.charCodeAt(i)) % 100000;
  }
  return h;
}

function hasImage(d: ExploreDestination): boolean {
  return (d.imageUrls?.length ?? 0) > 0 || Boolean(d.images?.[0]?.url);
}

/** Trending: explicit trending flag → featured → rating/reviews/signals. */
function computeTrendingScore(d: ExploreDestination): number {
  return (
    (d.trending ? 1000 : 0) +
    (d.featured ? 250 : 0) +
    (d.featuredRank !== undefined ? Math.max(0, 100 - d.featuredRank) : 0) +
    (d.rating || 0) * 40 +
    Math.min(d.reviewCount || 0, 2000) * 0.5 +
    (d.popularityScore || 0) * 0.2 +
    (hasImage(d) ? 30 : 0)
  );
}

/** Popular: editorial popularity score → rating/reviews → description depth. */
function computePopularityScore(d: ExploreDestination): number {
  return (
    (d.popularityScore || 0) * 1.5 +
    (d.rating || 0) * 30 +
    Math.min(d.reviewCount || 0, 2000) * 0.4 +
    (d.featured ? 60 : 0) +
    (d.description ? Math.min(d.description.length, 600) * 0.05 : 0)
  );
}

function activeDestinations(): ExploreDestination[] {
  const all = getLoadedDataset().destinations;
  const active = all.filter((d) => d.active !== false);
  // If the dataset is entirely flagged inactive we still serve it rather than
  // showing an empty Explore experience.
  return active.length > 0 ? active : all;
}

function logSectionCounts(counts: {
  trending: number;
  popular: number;
  weekendEscapes: number;
  categories: number;
}): void {
  console.log(
    '[FirestoreExplore]\n' +
      `Trending: ${counts.trending}\n` +
      `Popular: ${counts.popular}\n` +
      `Weekend Escapes: ${counts.weekendEscapes}\n` +
      `Categories: ${counts.categories}`
  );
}

/* ── Public derivation API ──────────────────────────────────────────────────── */

/** Every Firestore destination in the dataset (stable, dataset order). */
async function getAllDestinations(): Promise<ExploreDestination[]> {
  const ds = await load();
  return ds.destinations;
}

/** Resolve ONE destination by its stable Firestore document id. */
async function getDestinationById(
  id: string
): Promise<ExploreDestination | null> {
  if (!id) return null;
  const ds = await load();
  const direct = ds.byId.get(id);
  if (direct) return direct;
  // Defensive: some legacy ids are prefixed (e.g. `escape_<id>`).
  const stripped = id.replace(/^(escape_)?/, '');
  return ds.byId.get(stripped) ?? null;
}

/** 🔥 TRENDING — derived from the Firestore dataset only. */
async function getTrendingDestinations(limit = 20): Promise<ExploreDestination[]> {
  await load();
  const ranked = activeDestinations()
    .filter((d) => d.trending || d.featured || d.rating > 0 || d.reviewCount > 0)
    .sort((a, b) => {
      const diff = computeTrendingScore(b) - computeTrendingScore(a);
      if (diff !== 0) return diff;
      return stableHash(a.id) - stableHash(b.id);
    });

  // A dataset with no ranking signals must still populate the section.
  const pool = ranked.length > 0 ? ranked : activeDestinations();
  const fallbackOrder =
    ranked.length > 0
      ? pool
      : [...pool].sort((a, b) => stableHash(a.id) - stableHash(b.id));

  const result = fallbackOrder.slice(0, limit);
  console.log(`[FirestoreExplore] Trending derived from Firestore: ${result.length}`);
  return result;
}

/** 🔥 POPULAR — derived from the Firestore dataset only (no user location). */
async function getPopularDestinations(limit = 20): Promise<ExploreDestination[]> {
  await load();
  const pool = activeDestinations();

  // Prefer explicit popularity metadata; otherwise still derive an ordered list
  // so the section is never empty. Metadata only exists on part of the dataset
  // (production carries `popularity` on a few documents), so the remaining
  // destinations are APPENDED rather than dropped — otherwise "Popular" would
  // show 2 of 18 destinations.
  const hasPopularitySignal = (d: ExploreDestination) =>
    (d.popularityScore ?? 0) > 0 || d.rating > 0 || d.reviewCount > 0;
  const hasSignals = pool.some(hasPopularitySignal);
  const candidates = hasSignals
    ? [...pool.filter(hasPopularitySignal), ...pool.filter((d) => !hasPopularitySignal(d))]
    : pool;

  const result = [...candidates]
    .sort((a, b) => {
      const diff = computePopularityScore(b) - computePopularityScore(a);
      if (diff !== 0) return diff;
      return stableHash(b.id) - stableHash(a.id);
    })
    .slice(0, limit);

  console.log(`[FirestoreExplore] Popular derived from Firestore: ${result.length}`);
  return result;
}

/**
 * 🏕️ WEEKEND ESCAPES — Firestore destinations with valid coordinates, filtered
 * and ranked locally with the Haversine formula. No Overpass / Places request.
 */
async function getWeekendEscapes(
  userLocation?: { lat: number; lng: number },
  options: { maxKm?: number; minKm?: number; limit?: number } = {}
): Promise<WeekendEscape[]> {
  await load();
  const { maxKm = 250, minKm = 5, limit = 20 } = options;

  if (
    !userLocation ||
    typeof userLocation.lat !== 'number' ||
    typeof userLocation.lng !== 'number'
  ) {
    console.log(
      '[FirestoreExplore] Weekend Escapes need a valid GPS location — section stays empty until location is available.'
    );
    return [];
  }

  const scored = activeDestinations()
    .filter(
      (d) =>
        typeof d.coordinates?.lat === 'number' &&
        typeof d.coordinates?.lng === 'number' &&
        !(d.coordinates.lat === 0 && d.coordinates.lng === 0)
    )
    .map((d) => ({
      destination: d,
      km: haversineDistance(
        userLocation.lat,
        userLocation.lng,
        d.coordinates.lat,
        d.coordinates.lng
      ),
    }))
    .filter((x) => x.km >= minKm && x.km <= maxKm)
    .sort((a, b) => a.km - b.km || computeTrendingScore(b.destination) - computeTrendingScore(a.destination));

  const selected = scored.slice(0, limit);
  const result: WeekendEscape[] = selected.map((x, index) => {
    const km = Math.round(x.km * 10) / 10;
    return {
      id: `escape_${x.destination.id}`,
      destinationId: x.destination.id,
      type: km <= 60 ? 'day_trip' : km <= 150 ? 'weekend' : 'road_trip',
      distance: km,
      travelTime: `${Math.max(1, Math.round(km / 60))}h`,
      reason: escapeReason(km, x.destination, index),
      destination: x.destination,
    };
  });

  console.log(
    `[FirestoreExplore] Weekend Escapes derived from Firestore: ${result.length} (within ${maxKm}km)`
  );
  return result;
}

function escapeReason(
  km: number,
  destination: ExploreDestination,
  index: number
): string {
  if (km <= 60) return `Perfect day trip — ${Math.round(km)}km away`;
  if (destination.rawCategories?.length) {
    const label = destination.rawCategories[0];
    return `${label} escape about ${Math.round(km)}km away`;
  }
  const generic = [
    'Ideal for a weekend getaway',
    'Great for a short road trip',
    'A change of scenery close by',
  ];
  return generic[index % generic.length];
}

/* ── Categories (filter + real counts from the Firestore dataset) ───────────── */

/** True when a destination belongs to the given category slug/name. */
function matchesCategory(
  destination: ExploreDestination,
  category: string
): boolean {
  // ONE shared predicate (categoryMatching.matchesCategorySlug) so the
  // Categories grid, Category screen, View All screen and counts can never
  // disagree about membership.
  return matchesCategorySlug(destination as unknown as Record<string, any>, category);
}

/**
 * CATEGORY RESULTS — Firestore dataset → category filter → results.
 * Tapping a category never triggers a Google Places or OSM request.
 */
async function getDestinationsByCategory(
  category: string,
  options: { limit?: number } = {}
): Promise<ExploreDestination[]> {
  await load();
  const { limit = 200 } = options;
  const result = activeDestinations()
    .filter((d) => matchesCategory(d, category))
    .sort((a, b) => {
      const diff = computeTrendingScore(b) - computeTrendingScore(a);
      if (diff !== 0) return diff;
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);

  console.log(
    `[FirestoreExplore] Category "${category}" → ${result.length} destinations (Firestore)`
  );
  return result;
}

/**
 * CATEGORY COUNTS — grouped from the Firestore dataset (real counts, never
 * estimates from old API data).
 */
async function getCategoryCounts(
  categories: { slug: string; name?: string }[]
): Promise<Record<string, number>> {
  await load();
  const pool = activeDestinations();
  const counts: Record<string, number> = {};

  for (const category of categories) {
    if (!category?.slug) continue;
    counts[category.slug] = pool.filter((d) => matchesCategory(d, category.slug)).length;
    if (category.name) {
      counts[category.name.toLowerCase()] = counts[category.slug];
    }
  }

  console.log(
    '[FirestoreExplore] Category counts (Firestore): ' +
      Object.entries(counts)
        .filter(([key]) => !key.includes(' '))
        .map(([key, value]) => `${key}=${value}`)
        .join(', ')
  );
  return counts;
}

/**
 * Destination counts per raw Firestore `travelCategories` value — used when
 * `exploreCategories` is not seeded, so no category is ever invented.
 */
async function getRawCategoryCounts(): Promise<Record<string, number>> {
  await load();
  const counts: Record<string, number> = {};
  for (const d of activeDestinations()) {
    for (const category of d.rawCategories || []) {
      const key = category.toLowerCase();
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
}

/* ── Related destinations ───────────────────────────────────────────────────── */

/**
 * RELATED DESTINATIONS — same category / same region / same country, derived
 * entirely from the Firestore dataset. No Google or OSM query.
 */
async function getRelatedDestinations(
  destinationId: string,
  limit = 6
): Promise<ExploreDestination[]> {
  await load();
  const ds = getLoadedDataset();
  const source = ds.byId.get(destinationId);
  if (!source) return [];

  // 1. Explicit editorial relations win.
  const explicit = (source.relatedDestinationIds || [])
    .map((id) => ds.byId.get(id))
    .filter((d): d is ExploreDestination => Boolean(d) && d!.id !== destinationId);

  if (explicit.length >= limit) return explicit.slice(0, limit);

  const seen = new Set<string>([destinationId, ...explicit.map((d) => d.id)]);
  const sourceCategories = new Set(
    (source.rawCategories || []).map((c) => c.toLowerCase())
  );

  const scored = activeDestinations()
    .filter((d) => !seen.has(d.id))
    .map((d) => {
      let score = 0;
      for (const c of d.rawCategories || []) {
        if (sourceCategories.has(c.toLowerCase())) score += 10;
      }
      if (source.primaryCategory && source.primaryCategory === d.primaryCategory) score += 6;
      if (source.region && d.region && source.region === d.region) score += 4;
      if (source.country && d.country && source.country === d.country) score += 2;
      score += computeTrendingScore(d) / 500;
      return { d, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const result = [...explicit, ...scored.map((x) => x.d)].slice(0, limit);
  console.log(
    `[FirestoreExplore] Related for "${source.name}": ${result.length} (Firestore)`
  );
  return result;
}

/* ── Search (Firestore dataset only) ────────────────────────────────────────── */

/**
 * SEARCH — ranks the Firestore dataset locally. No Google Places, no Nominatim.
 */
async function searchDestinations(
  queryText: string,
  limit = 20
): Promise<ExploreDestination[]> {
  await load();
  const text = (queryText || '').trim().toLowerCase();
  if (text.length < 2) return [];

  const tokens = text.split(/\s+/).filter(Boolean);
  const pool = activeDestinations();

  const scored = pool
    .map((d) => {
      const name = d.name.toLowerCase();
      const country = (d.country || '').toLowerCase();
      const city = (d.city || '').toLowerCase();
      const region = (d.region || '').toLowerCase();
      const categoryText = (d.rawCategories || []).join(' ').toLowerCase();
      const attractionText = (d.topAttractions || []).join(' ').toLowerCase();
      const body = `${d.description || ''} ${d.shortDescription || ''}`.toLowerCase();

      let score = 0;
      if (name === text) score += 1000;
      if (name.startsWith(text)) score += 400;
      if (name.includes(text)) score += 200;
      if (city.includes(text)) score += 120;
      if (country.includes(text)) score += 100;
      if (region.includes(text)) score += 80;
      if (categoryText.includes(text)) score += 60;
      if (attractionText.includes(text)) score += 40;
      if (body.includes(text)) score += 20;

      // Token coverage (e.g. "beach kenya").
      if (tokens.length > 1) {
        const haystack = [name, city, country, region, categoryText, attractionText, body].join(' ');
        if (tokens.every((t) => haystack.includes(t))) score += 80;
      }

      score += computeTrendingScore(d) / 1000;
      return { d, score };
    })
    .filter((x) => x.score > 1)
    .sort((a, b) => b.score - a.score);

  const result = scored.slice(0, limit).map((x) => x.d);
  console.log(
    `[FirestoreExplore] Search "${queryText}" → ${result.length} results (Firestore)`
  );
  return result;
}

/** Autocomplete suggestions derived from the Firestore dataset. */
async function getAutocompleteSuggestions(
  queryText: string,
  limit = 6
): Promise<ExploreDestination[]> {
  return searchDestinations(queryText, limit);
}

/* ── Nearby (local Haversine, Firestore dataset only) ───────────────────────── */

/**
 * NEARBY — Firestore destinations with valid coordinates, distance computed
 * locally. Google Places and OSM are never called.
 *
 * `options.nearestWhenEmpty` — the dataset is sparse and globally distributed
 * (18 editorial destinations: Paris, Tokyo, Nairobi, ...). A user who is
 * farther than `radiusKm` from every destination would otherwise get an empty
 * "Around You" / "Near Me" list while the location-independent sections render
 * fine. When the radius yields NOTHING, fall back to the NEAREST destinations
 * in the whole dataset (still sorted nearest-first, `limit` applied, true
 * haversine distances preserved on every card) instead of rendering empty.
 * Genuinely nearby destinations always win — the fallback only runs when the
 * radius produced zero results.
 */
async function getNearby(
  lat: number,
  lng: number,
  radiusKm = 100,
  limit = 40,
  options?: { nearestWhenEmpty?: boolean }
): Promise<NearbyItem[]> {
  await load();
  if (typeof lat !== 'number' || typeof lng !== 'number') return [];

  const sorted: NearbyItem[] = activeDestinations()
    .filter(
      (d) =>
        typeof d.coordinates?.lat === 'number' &&
        typeof d.coordinates?.lng === 'number' &&
        !(d.coordinates.lat === 0 && d.coordinates.lng === 0)
    )
    .map((d) => ({
      id: d.id,
      name: d.name,
      type: 'attraction' as NearbyItem['type'],
      description: d.description || '',
      imageUrl: d.imageUrls?.[0] || d.images?.[0]?.url || '',
      coordinates: d.coordinates,
      distance: Math.round(
        haversineDistance(lat, lng, d.coordinates.lat, d.coordinates.lng) * 100
      ) / 100,
      rating: d.rating || 0,
      reviewCount: d.reviewCount || 0,
      priceLevel: 1,
      openingHours: typeof d.openingHours === 'string' ? d.openingHours : '',
      phone: '',
      website: '',
      tags: [...(d.rawCategories || []), ...(d.categories || [])],
      destinationId: d.id,
    }))
    .sort((a, b) => a.distance - b.distance);

  const inRadius = sorted.filter((item) => item.distance <= radiusKm).slice(0, limit);

  if (inRadius.length > 0 || !options?.nearestWhenEmpty) {
    console.log(
      `[FirestoreExplore] Nearby → ${inRadius.length} destinations within ${radiusKm}km (Firestore, local distance)`
    );
    return inRadius;
  }

  // NEAREST FALLBACK — nothing inside the radius: serve the dataset's nearest
  // destinations so the location sections never render empty while content
  // exists. Distances stay honest (each card shows the true km).
  const nearest = sorted.slice(0, limit);
  console.log(
    `[FirestoreExplore] Nearby → 0 destinations within ${radiusKm}km — serving the ${nearest.length} NEAREST destinations instead (nearest: ${nearest[0]?.distance ?? '?'}km, farthest shown: ${nearest[nearest.length - 1]?.distance ?? '?'}km)`
  );
  return nearest;
}

/* ── Journey feed (derived from the Firestore dataset) ──────────────────────── */

/**
 * JOURNEY FEED — derived entirely from the Firestore dataset.
 *
 * The provider-backed JourneyFeedGenerator queries OSM/Places, so in Firestore
 * mode the feed is derived locally instead: trending picks, editorial
 * highlights and the ranked weekend escapes. Everything keeps a Firestore
 * `destinationId`, so tapping a feed item opens the correct detail document.
 */
async function getJourneyFeed(
  userLocation?: { lat: number; lng: number },
  limit = 12
): Promise<JourneyFeedItem[]> {
  await load();
  const now = Date.now();
  const items: JourneyFeedItem[] = [];

  const trending = await getTrendingDestinations(4);
  for (const destination of trending) {
    items.push(
      journeyFeedItem({
        id: `feed_trending_${destination.id}`,
        type: 'trending_destination',
        title: `${destination.name} is trending this week 📈`,
        description:
          destination.shortDescription ||
          destination.description ||
          `A standout ${destination.primaryCategory || 'destination'} in ${destination.country || 'the region'}.`,
        destination,
        badgeLabel: 'Trending',
        badgeIcon: 'trending-up',
        badgeColor: '#F59E0B',
        now,
        priority: 90,
      })
    );
  }

  const featured = activeDestinations()
    .filter((d) => d.featured === true)
    .slice(0, 2);
  for (const destination of featured) {
    items.push(
      journeyFeedItem({
        id: `feed_featured_${destination.id}`,
        type: 'for_you',
        title: `${destination.name} — editor's pick ✨`,
        description:
          destination.shortDescription ||
          destination.description ||
          `Hand-picked by TICS for this season.`,
        destination,
        badgeLabel: 'Editor\'s pick',
        badgeIcon: 'sparkles',
        badgeColor: '#8B5CF6',
        now,
        priority: 80,
      })
    );
  }

  if (userLocation) {
    const escapes = await getWeekendEscapes(userLocation, { minKm: 5, maxKm: 300, limit: 4 });
    for (const escape of escapes) {
      items.push(
        journeyFeedItem({
          id: `feed_escape_${escape.destinationId}`,
          type: 'weekend_escape',
          title: `${escape.destination.name} — ${Math.round(escape.distance)}km away 🏕️`,
          description: escape.reason,
          destination: escape.destination,
          badgeLabel: escape.type === 'day_trip' ? 'Day trip' : 'Weekend',
          badgeIcon: 'sunny',
          badgeColor: '#0288D1',
          now,
          priority: 70,
        })
      );
    }
  }

  const seen = new Set<string>();
  return items
    .sort((a, b) => b.priority - a.priority)
    .filter((item) => {
      if (seen.has(item.destinationId)) return false;
      seen.add(item.destinationId);
      return true;
    })
    .slice(0, limit);
}

function journeyFeedItem(input: {
  id: string;
  type: JourneyFeedItem['type'];
  title: string;
  description: string;
  destination: Destination;
  badgeLabel: string;
  badgeIcon: string;
  badgeColor: string;
  now: number;
  priority: number;
}): JourneyFeedItem {
  const destination = input.destination as ExploreDestination;
  return {
    id: input.id,
    type: input.type,
    title: input.title,
    description: input.description,
    imageUrl:
      destination.coverImage ||
      destination.imageUrls?.[0] ||
      destination.images?.[0]?.url ||
      '',
    destinationId: destination.id,
    eventId: null,
    source: 'destination',
    priority: input.priority,
    expiryDate: null,
    cta: { label: 'View Destination', action: 'view_destination' },
    metadata: {
      country: destination.country,
      city: destination.city,
      categories: destination.rawCategories || destination.categories,
      source: 'firestore',
    },
    badge: { label: input.badgeLabel, icon: input.badgeIcon, color: input.badgeColor },
    createdAt: new Date(input.now),
  };
}

/* ── Cache control ──────────────────────────────────────────────────────────── */

/** Force a Firestore refresh (background) — used by pull-to-refresh. */
async function refresh(): Promise<ExploreDataset> {
  const result = await refreshInBackground();
  return result ?? getLoadedDataset();
}

/** Clear all caches (memory + persisted). */
async function clearCache(): Promise<void> {
  dataset = null;
  diagnostics = null;
  try {
    await AsyncStorage.removeItem(PERSIST_KEY);
  } catch {
    // best effort
  }
}

/* ── Export ─────────────────────────────────────────────────────────────────── */

export const FirestoreExploreRepository = {
  // Dataset
  load,
  refresh,
  clearCache,
  hydrateFromRawDocuments,
  getAllDestinations,

  // Sections
  getTrendingDestinations,
  getPopularDestinations,
  getWeekendEscapes,

  // Categories
  getDestinationsByCategory,
  getCategoryCounts,
  getRawCategoryCounts,

  // Single destination + relations
  getDestinationById,
  getRelatedDestinations,

  // Search + nearby
  searchDestinations,
  getAutocompleteSuggestions,
  getNearby,

  // Journey feed (derived — no provider queries)
  getJourneyFeed,

  // Diagnostics
  getDiagnostics,
  getLoadedDataset,
  logSectionCounts,
  logExploreSourceConfig,
};
