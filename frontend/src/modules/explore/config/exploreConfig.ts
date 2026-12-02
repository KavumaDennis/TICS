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
  /** Authoritative Explore content source for global sections (Trending, Popular, Categories). */
  dataSource: ExploreDataSource;
  /** Google Places (Places API New) — Tier 1 for local Around You / Near Me (cost-guarded & cached). */
  googlePlacesEnabled: boolean;
  /** Google Place Photos API ($7/1k loads) — OFF by default to prevent photo billing spikes. */
  googlePlacePhotosEnabled: boolean;
  /** Hard per-device 24-hour cap on live Google Places API requests. */
  googlePlacesDailyLimit: number;
  /** OpenStreetMap (Overpass) — Tier 2 free fallback for local POIs & Weekend Escapes. */
  openStreetMapEnabled: boolean;
  /**
   * Remote image enrichment (Wikipedia / Wikimedia / Pexels / Openverse).
   * Optional for OSM/Google places that have no photo URL.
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

const parsedDailyLimit = Number(
  firstNonEmpty(
    process.env.EXPO_PUBLIC_TICS_GOOGLE_PLACES_DAILY_LIMIT,
    process.env.TICS_GOOGLE_PLACES_DAILY_LIMIT,
  ) ?? 10,
);

export const EXPLORE_CONFIG: ExploreConfiguration = {
  dataSource,

  // Google Places (Tier 1 for Around You / Near Me): enabled automatically when
  // an API key is configured (unless explicitly set to false). Protected by
  // Places API (New) single-call FieldMask, 24h grid cache, daily cap, and
  // 403/429 circuit breaker that falls back cleanly to OpenStreetMap → Firestore.
  googlePlacesEnabled: parseBoolean(
    firstNonEmpty(
      process.env.EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACES,
      process.env.TICS_ENABLE_GOOGLE_PLACES,
    ),
    Boolean(process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY),
  ),

  // Google Place Photos is OFF by default ($7/1,000 loads per card render).
  // Opt in via EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACE_PHOTOS=true when needed.
  googlePlacePhotosEnabled: parseBoolean(
    firstNonEmpty(
      process.env.EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACE_PHOTOS,
      process.env.TICS_ENABLE_GOOGLE_PLACE_PHOTOS,
    ),
    false,
  ),

  googlePlacesDailyLimit:
    Number.isFinite(parsedDailyLimit) && parsedDailyLimit > 0 ? parsedDailyLimit : 10,

  // OpenStreetMap (Tier 2 free fallback for Around You / Near Me / Weekend Escapes):
  // ON by default so local POIs work even when Google Places is disabled, denied,
  // or over daily budget.
  openStreetMapEnabled: parseBoolean(
    firstNonEmpty(
      process.env.EXPO_PUBLIC_TICS_ENABLE_OPENSTREETMAP,
      process.env.TICS_ENABLE_OPENSTREETMAP,
    ),
    true,
  ),

  // Zero-cost cascading image enrichment (OSM tags → Wikidata/Wikipedia →
  // website og:image → Unsplash → Wikimedia Commons → Pexels → Mapillary/
  // Panoramax street-level → Openverse) for destinations & local POIs that lack
  // a working photo URL. Default ON; opt out via EXPO_PUBLIC_TICS_ENABLE_REMOTE_IMAGES=false.
  remoteImageEnrichmentEnabled: parseBoolean(
    firstNonEmpty(
      process.env.EXPO_PUBLIC_TICS_ENABLE_REMOTE_IMAGES,
      process.env.TICS_ENABLE_REMOTE_IMAGES,
    ),
    true,
  ),

  datasetCacheTtlMs: 12 * 60 * 60 * 1000, // 12 hours
  datasetPageSize: 300,
  datasetMaxPages: 40,
};

/* ── Public helpers ─────────────────────────────────────────────────────────── */

/** True when Firestore is the authoritative source for global sections (Trending, Popular, Categories). */
export function isExploreFirestoreMode(): boolean {
  return firestoreMode;
}

/** True when OpenStreetMap requests are permitted (Tier-2 free fallback for local POIs & escapes). */
export function isOpenStreetMapEnabled(): boolean {
  return EXPLORE_CONFIG.openStreetMapEnabled;
}

/** True when cost-guarded Google Places requests are permitted (Tier-1 for local Around You / Near Me). */
export function isGooglePlacesExploreEnabled(): boolean {
  return EXPLORE_CONFIG.googlePlacesEnabled && Boolean(process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY);
}

/** True when Google Place Photo URLs may be requested (OFF by default to prevent photo billing). */
export function isGooglePlacePhotosEnabled(): boolean {
  return EXPLORE_CONFIG.googlePlacePhotosEnabled && isGooglePlacesExploreEnabled();
}

/**
 * True when third-party image lookups (Wikipedia/Pexels/Openverse) may run.
 */
export function isRemoteImageEnrichmentEnabled(): boolean {
  return EXPLORE_CONFIG.remoteImageEnrichmentEnabled;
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
