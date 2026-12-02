/**
 * config.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Central provider configuration for TICS destination discovery.
 *
 * RELEASE MODE (see src/modules/explore/config/exploreConfig.ts):
 *   Firestore     = PRIMARY AND AUTHORITATIVE EXPLORE SOURCE
 *   Google Places = DISABLED
 *   OpenStreetMap = DISABLED
 *
 * Every helper below resolves to `false` in Firestore mode, so no Google Places
 * or Overpass/Nominatim request can be issued — regardless of which module asks.
 *
 * Env controls (all optional; Firestore mode wins):
 *   TICS_ENABLE_GOOGLE_PLACES / EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACES
 *   EXPO_PUBLIC_TICS_ENABLE_OPENSTREETMAP / TICS_ENABLE_OPENSTREETMAP
 *   EXPO_PUBLIC_TICS_EXPLORE_DATA_SOURCE=firestore|providers
 *
 * Google Maps (map rendering) is tracked separately and intentionally NOT
 * gated by the Places flag so that map rendering keeps working.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  isExploreFirestoreMode,
  isGooglePlacesExploreEnabled,
  isOpenStreetMapEnabled,
  logExploreSourceConfig,
} from '@/src/modules/explore/config/exploreConfig';


const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);
const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);

function explicitFlag(): boolean | undefined {
  // Expo inlines EXPO_PUBLIC_* into the bundle; the bare name is honoured too.
  const raw =
    process.env.TICS_ENABLE_GOOGLE_PLACES ??
    process.env.EXPO_PUBLIC_TICS_ENABLE_GOOGLE_PLACES;
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  if (TRUE_VALUES.has(v)) return true;
  if (FALSE_VALUES.has(v)) return false;
  return undefined;
}

let loggedDisabled = false;
let loggedOsmDisabled = false;

/**
 * Google Places (Tier 1 for local Around You / Near Me).
 * Enabled when an API key exists and is not explicitly disabled via env flag.
 * Protected in PlacesProvider by single-call Places API (New) FieldMask,
 * 24-hour ~5km grid caching, daily request cap, and automatic 403/429 circuit
 * breaker that falls back cleanly to OpenStreetMap → Firestore.
 */
export function isGooglePlacesEnabled(): boolean {
  const flag = explicitFlag();
  if (flag === false) {
    if (!loggedDisabled) {
      loggedDisabled = true;
      console.log('[DestinationProviders] Google Places: DISABLED (explicit flag)');
    }
    return false;
  }

  const key = process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY;
  const enabled = Boolean(key) && isGooglePlacesExploreEnabled();

  if (!enabled && !loggedDisabled) {
    loggedDisabled = true;
    console.log('[DestinationProviders] Google Places: DISABLED (no API key or disabled in config)');
    if (isExploreFirestoreMode()) {
      logExploreSourceConfig();
    }
  }
  return enabled;
}

/**
 * Google Places must never throw into the pipeline. This always returns a
 * usable boolean and is safe to call in provider `isAvailable()` checks.
 */
export function googlePlacesAvailable(): boolean {
  try {
    return isGooglePlacesEnabled();
  } catch {
    return false;
  }
}

/**
 * OpenStreetMap (Overpass + Nominatim) availability.
 *
 * DISABLED in Firestore mode: every OSM entry point (provider, aggregator,
 * coordinator, search) short-circuits before any network request is made.
 */
export function openStreetMapAvailable(): boolean {
  try {
    const enabled = isOpenStreetMapEnabled();
    if (!enabled && !loggedOsmDisabled) {
      loggedOsmDisabled = true;
      console.log('[DestinationProviders] OpenStreetMap: DISABLED');
    }
    return enabled;
  } catch {
    return false;
  }
}


/**
 * Google Maps is used only for rendering maps inside the UI (not for data).
 * It is kept independent of the Places flag by design.
 */
export function isGoogleMapsEnabled(): boolean {
  const key = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
  return Boolean(key);
}

/** Human-readable provider configuration for startup / diagnostic logging. */
export function getProviderConfigSummary(): Record<string, boolean | string> {
  return {
    mode: isExploreFirestoreMode() ? 'firestore' : 'providers',
    openstreetmap: openStreetMapAvailable(),
    geonames:
      Boolean(process.env.EXPO_PUBLIC_GEONAMES_USERNAME) && !isExploreFirestoreMode(),
    wikidata: !isExploreFirestoreMode(),
    firestore: true,
    google_places: googlePlacesAvailable(),
    google_maps: isGoogleMapsEnabled(),
  };
}