/**
 * exploreConfig.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * SINGLE CONFIGURATION for the entire Explore experience.
 *
 * Release architecture (this APK):
 *   Firestore       = PRIMARY AND AUTHORITATIVE EXPLORE SOURCE
 *   Google Places   = DISABLED
 *   OpenStreetMap   = DISABLED
 *
 * Every Explore screen (cards, Trending, Popular, Weekend Escapes, Categories,
 * Category screens, View All screens, Search, Related destinations and the
 * Destination Detail screen) reads from the Firestore dataset through
 * FirestoreExploreRepository. No Google Places / Overpass / Nominatim call is
 * issued while `dataSource === 'firestore'`.
 *
 * The providers can be re-enabled later purely through configuration:
 *   EXPO_PUBLIC_TICS_EXPLORE_DATA_SOURCE=providers
 *   EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACES=true
 *   EXPO_PUBLIC_TICS_ENABLE_OPENSTREETMAP=true
 * ─────────────────────────────────────────────────────────────────────────────
 */

/* ── Types ──────────────────────────────────────────────────────────────────── */

export type ExploreDataSource = 'firestore' | 'providers';

export interface ExploreConfiguration {
  /** Authoritative Explore content source. */
  dataSource: ExploreDataSource;
  /** Google Places (Places API) — OFF for this release. */
  googlePlacesEnabled: boolean;
  /** OpenStreetMap (Overpass / Nominatim) — OFF for this release. */
  openStreetMapEnabled: boolean;
  /**
   * Remote image enrichment (Wikipedia / Wikimedia / Pexels / Openverse).
   * OFF in Firestore mode: images must come from the Firestore destination
   * document (Firebase Storage URLs) or the TICS bundled fallback image.
   */
  remoteImageEnrichmentEnabled: boolean;
  /** Max age of the persisted Firestore dataset before a refresh is triggered. */
  datasetCacheTtlMs: number;
  /** Firestore page size used while streaming the destinations collection. */
  datasetPageSize: number;
  /** Hard ceiling of pages read for a single dataset load (safety valve). */
  datasetMaxPages: number;
}

/* ── Env parsing helpers ────────────────────────────────────────────────────── */

const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);
const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);

// Expo Metro inlines `process.env.EXPO_PUBLIC_*` ONLY on static dot-access.
// Never use dynamic `process.env[name]` lookups!
function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const raw of values) {
    if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  }
  return undefined;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const v = raw.toLowerCase();
  if (TRUE_VALUES.has(v)) return true;
  if (FALSE_VALUES.has(v)) return false;
  return fallback;
}

function readDataSource(): ExploreDataSource {
  const raw = firstNonEmpty(
    process.env.EXPO_PUBLIC_TICS_EXPLORE_DATA_SOURCE,
    process.env.TICS_EXPLORE_DATA_SOURCE,
  );
  if (!raw) return 'firestore';
  const v = raw.toLowerCase();
  if (v === 'providers' || v === 'api' || v === 'live') return 'providers';
  return 'firestore';
}

/* ── Resolved configuration ─────────────────────────────────────────────────── */

const dataSource = readDataSource();
/** Firestore mode is the release default; providers only via explicit opt-in. */
const firestoreMode = dataSource === 'firestore';

export const EXPLORE_CONFIG: ExploreConfiguration = {
  dataSource,

  // Google Places is OPT-IN and OFF by default (billing blocked in this release).
  googlePlacesEnabled: parseBoolean(
    firstNonEmpty(
      process.env.EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACES,
      process.env.TICS_ENABLE_GOOGLE_PLACES,
    ),
    false,
  ),

  // OpenStreetMap is OPT-IN and OFF by default (data quality requirement).
  openStreetMapEnabled: parseBoolean(
    firstNonEmpty(
      process.env.EXPO_PUBLIC_TICS_ENABLE_OPENSTREETMAP,
      process.env.TICS_ENABLE_OPENSTREETMAP,
    ),
    false,
  ),

  // Never fetch images from third-party APIs in Firestore mode.
  remoteImageEnrichmentEnabled: parseBoolean(
    firstNonEmpty(
      process.env.EXPO_PUBLIC_TICS_ENABLE_REMOTE_IMAGES,
      process.env.TICS_ENABLE_REMOTE_IMAGES,
    ),
    false,
  ),

  datasetCacheTtlMs: 12 * 60 * 60 * 1000, // 12 hours
  datasetPageSize: 300,
  datasetMaxPages: 40,
};

/* ── Public helpers ─────────────────────────────────────────────────────────── */

/** True when Firestore is the authoritative Explore source. */
export function isExploreFirestoreMode(): boolean {
  return firestoreMode;
}

/** True when OpenStreetMap requests are permitted (OFF for this release). */
export function isOpenStreetMapEnabled(): boolean {
  return EXPLORE_CONFIG.openStreetMapEnabled && !firestoreMode;
}

/** True when Google Places requests are permitted (OFF for this release). */
export function isGooglePlacesExploreEnabled(): boolean {
  return EXPLORE_CONFIG.googlePlacesEnabled && !firestoreMode;
}

/**
 * True when third-party image lookups (Wikipedia/Pexels/Openverse) may run.
 * OFF in Firestore mode so the app never depends on an external image API.
 */
export function isRemoteImageEnrichmentEnabled(): boolean {
  return EXPLORE_CONFIG.remoteImageEnrichmentEnabled && !firestoreMode;
}

let loggedSourceBanner = false;

/**
 * Startup diagnostics banner (per the release logging contract):
 *
 *   [ExploreSource]
 *   Mode: FIRESTORE
 *   Google Places: DISABLED
 *   OpenStreetMap: DISABLED
 */
export function logExploreSourceConfig(force = false): void {
  if (loggedSourceBanner && !force) return;
  loggedSourceBanner = true;
  console.log(
    '[ExploreSource]\n' +
      `Mode: ${isExploreFirestoreMode() ? 'FIRESTORE' : 'PROVIDERS'}\n` +
      `Google Places: ${isGooglePlacesExploreEnabled() ? 'ENABLED' : 'DISABLED'}\n` +
      `OpenStreetMap: ${isOpenStreetMapEnabled() ? 'ENABLED' : 'DISABLED'}\n` +
      `Remote image enrichment: ${isRemoteImageEnrichmentEnabled() ? 'ENABLED' : 'DISABLED'}`
  );
}

/** Human-readable configuration snapshot for diagnostics. */
export function getExploreConfigSummary(): Record<string, string | boolean | number> {
  return {
    mode: isExploreFirestoreMode() ? 'FIRESTORE' : 'PROVIDERS',
    dataSource: EXPLORE_CONFIG.dataSource,
    googlePlaces: isGooglePlacesExploreEnabled() ? 'ENABLED' : 'DISABLED',
    openStreetMap: isOpenStreetMapEnabled() ? 'ENABLED' : 'DISABLED',
    remoteImageEnrichment: isRemoteImageEnrichmentEnabled() ? 'ENABLED' : 'DISABLED',
    datasetCacheTtlHours: EXPLORE_CONFIG.datasetCacheTtlMs / (60 * 60 * 1000),
  };
}
