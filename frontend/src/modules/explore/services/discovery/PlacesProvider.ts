/**
 * PlacesProvider.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Cost-optimized Google Places API (New) provider for local "Around You" and
 * "Near Me" discovery.
 *
 * Cost-minimization safeguards (cuts spend by >95% vs legacy 15-call approach):
 *  1. SINGLE combined Places API (New) `places:searchNearby` POST request
 *     covering game parks, wildlife parks, parks, restaurants, hotels,
 *     museums, beaches, and tourist attractions (1 call instead of 15 calls).
 *  2. Tight `X-Goog-FieldMask` (excludes reviews, opening hours, website,
 *     phone, and excludes `places.photos` unless explicitly opted in — avoids
 *     the $7/1,000 per-card Place Photo billing explosion).
 *  3. 24-hour persistent AsyncStorage + in-memory ~5 km grid cache so moving
 *     around town or reopening Explore never re-bills Google Places.
 *  4. Single-flight in-flight deduplication across ExploreHomeScreen,
 *     NearMeScreen, WeekendEscapes, and AI Discovery.
 *  5. Persisted daily per-device request cap (`EXPLORE_CONFIG.googlePlacesDailyLimit`)
 *     plus an automatic 6-hour circuit breaker on HTTP 403 / 429 / billing errors
 *     so failures fall through immediately to OpenStreetMap → Firestore.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DestinationCoordinates, NearbyItem } from '@/src/modules/explore/types';
import {
  EXPLORE_CONFIG,
  isGooglePlacePhotosEnabled,
} from '@/src/modules/explore/config/exploreConfig';
import { PROVIDER_TIMEOUTS } from '@/src/modules/explore/utils/withTimeout';
import { googlePlacesAvailable } from './providers/config';

/* ── Constants ───────────────────────────────────────────────────────────────── */

/**
 * Combined Places API (New) types sent in ONE single `searchNearby` request.
 * Covers the authentic Around You vision: game parks / wildlife, parks,
 * restaurants, hotels, beaches, museums, and tourist attractions.
 */
const GOOGLE_NEW_NEARBY_TYPES = [
  'national_park',
  'park',
  'zoo',
  'tourist_attraction',
  'museum',
  'restaurant',
  'lodging',
  'beach',
  'historical_landmark',
  'cultural_landmark',
] as const;

const PLACES_NEW_NEARBY_URL = 'https://places.googleapis.com/v1/places:searchNearby';
const PLACES_NEW_PHOTO_BASE = 'https://places.googleapis.com/v1';

const GRID_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours per ~5km cell
const EMPTY_CACHE_TTL_MS = 15 * 60 * 1000; // 15 min when 0 results
const CIRCUIT_BREAKER_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6h cooldown after 403/429/billing denial

const STORAGE_CACHE_PREFIX = '@tics/gp_nearby_v2:';
const STORAGE_BUDGET_KEY = '@tics/gp_daily_budget_v2';
const STORAGE_CIRCUIT_KEY = '@tics/gp_circuit_v2';

// Minimal FieldMask: only Essentials/Pro identity + location + rating fields.
// Excludes Atmosphere/Enterprise fields (reviews, hours, phone, website).
const BASE_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.types',
  'places.primaryType',
  'places.location',
  'places.formattedAddress',
  'places.shortFormattedAddress',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
].join(',');

/* ── Types ───────────────────────────────────────────────────────────────────── */

export interface PlacesProviderResult {
  places: NearbyItem[];
  provider: 'google_places';
  fetchedAt: number;
  fromCache?: boolean;
  blockedReason?: 'disabled' | 'daily_budget' | 'circuit_open' | 'error';
}

interface GoogleNewPlace {
  id: string;
  displayName?: { text?: string; languageCode?: string };
  types?: string[];
  primaryType?: string;
  location?: { latitude: number; longitude: number };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  photos?: Array<{ name: string; widthPx?: number; heightPx?: number }>;
}

interface GoogleNewNearbyResponse {
  places?: GoogleNewPlace[];
  error?: { code?: number; message?: string; status?: string };
}

interface DailyBudgetRecord {
  dateKey: string; // YYYY-MM-DD (UTC)
  count: number;
}

interface CircuitRecord {
  openUntil: number;
  reason: string;
}

/* ── Helpers ─────────────────────────────────────────────────────────────────── */

function getApiKey(): string {
  return process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY || '';
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Bucket coordinates to a ~5.5 km grid (0.05° ≈ 5.5 km) and coarse radius so
 * normal movement around a city always reuses the cached response.
 */
function getGridCacheKey(lat: number, lng: number, radiusKm: number): string {
  const latBucket = (Math.round(lat * 20) / 20).toFixed(2);
  const lngBucket = (Math.round(lng * 20) / 20).toFixed(2);
  // Google Places API (New) max searchNearby radius is 50,000 m (50 km).
  const clampedKm = Math.min(Math.max(Math.round(radiusKm / 10) * 10, 10), 50);
  return `${latBucket},${lngBucket},${clampedKm}`;
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

function calculateHaversineDistance(
  from: DestinationCoordinates,
  to: DestinationCoordinates
): number {
  const R = 6371;
  const dLat = toRad(to.lat - from.lat);
  const dLon = toRad(to.lng - from.lng);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(from.lat)) *
      Math.cos(toRad(to.lat)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function parsePriceLevel(raw?: string): number {
  switch (raw) {
    case 'PRICE_LEVEL_FREE':
      return 0;
    case 'PRICE_LEVEL_INEXPENSIVE':
      return 1;
    case 'PRICE_LEVEL_MODERATE':
      return 2;
    case 'PRICE_LEVEL_EXPENSIVE':
      return 3;
    case 'PRICE_LEVEL_VERY_EXPENSIVE':
      return 4;
    default:
      return 1;
  }
}

function mapGoogleTypeToNearbyType(types: string[], primaryType?: string): NearbyItem['type'] {
  const ordered = primaryType ? [primaryType, ...types] : types;
  const typeMap: Record<string, NearbyItem['type']> = {
    national_park: 'park',
    wildlife_park: 'park',
    wildlife_refuge: 'park',
    state_park: 'park',
    park: 'park',
    zoo: 'attraction',
    aquarium: 'attraction',
    tourist_attraction: 'attraction',
    amusement_park: 'attraction',
    museum: 'museum',
    art_gallery: 'museum',
    beach: 'beach',
    lodging: 'hotel',
    hotel: 'hotel',
    resort_hotel: 'hotel',
    bed_and_breakfast: 'hotel',
    campground: 'hotel',
    restaurant: 'restaurant',
    cafe: 'restaurant',
    coffee_shop: 'restaurant',
    shopping_mall: 'mall',
    stadium: 'sports_venue',
    night_club: 'theater',
    movie_theater: 'theater',
    performing_arts_theater: 'theater',
    historical_landmark: 'historical_site',
    cultural_landmark: 'historical_site',
    monument: 'historical_site',
    church: 'historical_site',
    mosque: 'historical_site',
    temple: 'historical_site',
  };

  for (const t of ordered) {
    if (typeMap[t]) return typeMap[t];
  }
  return 'attraction';
}

function buildNewPhotoUrl(photoName: string, maxWidthPx = 400): string {
  if (!isGooglePlacePhotosEnabled()) return '';
  const key = getApiKey();
  if (!key || !photoName) return '';
  return `${PLACES_NEW_PHOTO_BASE}/${photoName}/media?maxWidthPx=${maxWidthPx}&key=${key}`;
}

function transformNewPlace(
  place: GoogleNewPlace,
  userLocation: DestinationCoordinates
): NearbyItem | null {
  const lat = place.location?.latitude;
  const lng = place.location?.longitude;
  const name = place.displayName?.text?.trim();
  if (!name || typeof lat !== 'number' || typeof lng !== 'number') return null;

  const coords: DestinationCoordinates = { lat, lng };
  const distance = calculateHaversineDistance(userLocation, coords);
  const types = place.types ?? [];
  const type = mapGoogleTypeToNearbyType(types, place.primaryType);
  const firstPhotoName = place.photos?.[0]?.name;

  return {
    id: `gp_${place.id}`,
    name,
    type,
    description: place.shortFormattedAddress || place.formattedAddress || '',
    // Never invent a stock photo or fire Place Photos unless explicitly opted in.
    imageUrl: firstPhotoName ? buildNewPhotoUrl(firstPhotoName) : '',
    coordinates: coords,
    distance: Math.round(distance * 100) / 100,
    rating: place.rating || 0,
    reviewCount: place.userRatingCount || 0,
    priceLevel: parsePriceLevel(place.priceLevel),
    openingHours: '',
    phone: '',
    website: '',
    tags: place.primaryType ? Array.from(new Set([place.primaryType, ...types])) : types,
    destinationId: null,
    isOpen: true,
  };
}

/* ── Persistent cache + daily budget + circuit breaker ──────────────────────── */

const memoryCache = new Map<string, { result: PlacesProviderResult; expiresAt: number }>();
const inFlightRequests = new Map<string, Promise<PlacesProviderResult>>();

let circuitCache: CircuitRecord | null = null;
let circuitLoaded = false;

async function isCircuitOpen(): Promise<{ open: boolean; reason?: string }> {
  if (!circuitLoaded) {
    circuitLoaded = true;
    try {
      const raw = await AsyncStorage.getItem(STORAGE_CIRCUIT_KEY);
      if (raw) circuitCache = JSON.parse(raw) as CircuitRecord;
    } catch {
      circuitCache = null;
    }
  }
  if (circuitCache && circuitCache.openUntil > Date.now()) {
    return { open: true, reason: circuitCache.reason };
  }
  return { open: false };
}

async function tripCircuit(reason: string): Promise<void> {
  circuitCache = {
    openUntil: Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS,
    reason,
  };
  circuitLoaded = true;
  console.warn(
    `[PlacesProvider] Circuit breaker OPEN for 6h (${reason}) — falling back to OpenStreetMap → Firestore`
  );
  try {
    await AsyncStorage.setItem(STORAGE_CIRCUIT_KEY, JSON.stringify(circuitCache));
  } catch {
    // non-fatal
  }
}

async function consumeDailyBudget(): Promise<boolean> {
  const limit = EXPLORE_CONFIG.googlePlacesDailyLimit;
  const today = todayKey();
  try {
    const raw = await AsyncStorage.getItem(STORAGE_BUDGET_KEY);
    let record: DailyBudgetRecord = raw ? JSON.parse(raw) : { dateKey: today, count: 0 };
    if (record.dateKey !== today) {
      record = { dateKey: today, count: 0 };
    }
    if (record.count >= limit) {
      console.log(
        `[PlacesProvider] Daily budget reached (${record.count}/${limit}) — using OpenStreetMap → Firestore`
      );
      return false;
    }
    record.count += 1;
    await AsyncStorage.setItem(STORAGE_BUDGET_KEY, JSON.stringify(record));
    return true;
  } catch {
    return true;
  }
}

async function readPersistentCache(
  gridKey: string
): Promise<{ result: PlacesProviderResult; expiresAt: number } | null> {
  const mem = memoryCache.get(gridKey);
  if (mem && mem.expiresAt > Date.now()) {
    return mem;
  }
  try {
    const raw = await AsyncStorage.getItem(`${STORAGE_CACHE_PREFIX}${gridKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { result: PlacesProviderResult; expiresAt: number };
    if (parsed && parsed.expiresAt > Date.now() && Array.isArray(parsed.result?.places)) {
      memoryCache.set(gridKey, parsed);
      return parsed;
    }
  } catch {
    // ignore corrupted cache entry
  }
  return null;
}

async function writePersistentCache(
  gridKey: string,
  result: PlacesProviderResult,
  ttlMs: number
): Promise<void> {
  const entry = { result, expiresAt: Date.now() + ttlMs };
  memoryCache.set(gridKey, entry);
  try {
    await AsyncStorage.setItem(`${STORAGE_CACHE_PREFIX}${gridKey}`, JSON.stringify(entry));
  } catch {
    // ignore storage quota errors
  }
}

/** Recompute exact distance from the user's current GPS for cached grid results. */
function withUpdatedDistances(
  places: NearbyItem[],
  userLocation: DestinationCoordinates
): NearbyItem[] {
  return places
    .map((p) => ({
      ...p,
      distance:
        Math.round(calculateHaversineDistance(userLocation, p.coordinates) * 100) / 100,
    }))
    .sort((a, b) => {
      const distDiff = a.distance - b.distance;
      if (Math.abs(distDiff) > 1) return distDiff;
      return (b.rating ?? 0) - (a.rating ?? 0);
    });
}

/* ── Public API ──────────────────────────────────────────────────────────────── */

export const PlacesProvider = {
  /**
   * Fetch nearby places via ONE cost-guarded Google Places API (New) call
   * backed by a 24-hour ~5 km persistent grid cache, daily quota cap, and
   * automatic 403/429 circuit breaker.
   */
  async getNearbyPlaces(
    lat: number,
    lng: number,
    radiusKm: number = 50
  ): Promise<PlacesProviderResult> {
    if (!googlePlacesAvailable()) {
      return {
        places: [],
        provider: 'google_places',
        fetchedAt: Date.now(),
        blockedReason: 'disabled',
      };
    }

    const userLocation: DestinationCoordinates = { lat, lng };
    const gridKey = getGridCacheKey(lat, lng, radiusKm);

    // 1. Check memory + 24h persistent AsyncStorage grid cache FIRST (zero cost)
    const cached = await readPersistentCache(gridKey);
    if (cached) {
      return {
        ...cached.result,
        places: withUpdatedDistances(cached.result.places, userLocation),
        fromCache: true,
      };
    }

    // 2. Join any in-flight request for the same grid cell (zero duplicate billing)
    const existingFlight = inFlightRequests.get(gridKey);
    if (existingFlight) {
      const shared = await existingFlight;
      return {
        ...shared,
        places: withUpdatedDistances(shared.places, userLocation),
      };
    }

    // 3. Check 6h billing/quota circuit breaker
    const circuit = await isCircuitOpen();
    if (circuit.open) {
      return {
        places: [],
        provider: 'google_places',
        fetchedAt: Date.now(),
        blockedReason: 'circuit_open',
      };
    }

    // 4. Enforce daily per-device cap before making a billable network call
    const allowed = await consumeDailyBudget();
    if (!allowed) {
      return {
        places: [],
        provider: 'google_places',
        fetchedAt: Date.now(),
        blockedReason: 'daily_budget',
      };
    }

    const run = (async (): Promise<PlacesProviderResult> => {
      const apiKey = getApiKey();
      const radiusMeters = Math.min(Math.max(radiusKm * 1000, 1000), 50_000);
      const fieldMask = isGooglePlacePhotosEnabled()
        ? `${BASE_FIELD_MASK},places.photos`
        : BASE_FIELD_MASK;

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), PROVIDER_TIMEOUTS.GOOGLE_PLACES);

        const response = await fetch(PLACES_NEW_NEARBY_URL, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': fieldMask,
            'Accept-Language': 'en',
          },
          body: JSON.stringify({
            includedTypes: [...GOOGLE_NEW_NEARBY_TYPES],
            maxResultCount: 20,
            rankPreference: 'POPULARITY',
            locationRestriction: {
              circle: {
                center: { latitude: lat, longitude: lng },
                radius: radiusMeters,
              },
            },
          }),
        });
        clearTimeout(timeout);

        if (response.status === 403 || response.status === 429) {
          const text = await response.text().catch(() => '');
          await tripCircuit(`HTTP ${response.status}: ${text.slice(0, 120)}`);
          return {
            places: [],
            provider: 'google_places',
            fetchedAt: Date.now(),
            blockedReason: 'circuit_open',
          };
        }

        if (!response.ok) {
          console.warn(`[PlacesProvider] Places API (New) HTTP ${response.status}`);
          return {
            places: [],
            provider: 'google_places',
            fetchedAt: Date.now(),
            blockedReason: 'error',
          };
        }

        const data: GoogleNewNearbyResponse = await response.json();
        if (data.error) {
          const status = data.error.status || String(data.error.code || 'ERROR');
          if (status === 'PERMISSION_DENIED' || status === 'RESOURCE_EXHAUSTED') {
            await tripCircuit(`${status}: ${data.error.message || ''}`);
          } else {
            console.warn('[PlacesProvider] Places API (New) error:', data.error.message);
          }
          return {
            places: [],
            provider: 'google_places',
            fetchedAt: Date.now(),
            blockedReason: 'error',
          };
        }

        const rawPlaces = data.places ?? [];
        const transformed = rawPlaces
          .map((p) => transformNewPlace(p, userLocation))
          .filter((p): p is NearbyItem => p !== null);

        const sorted = withUpdatedDistances(transformed, userLocation);
        const result: PlacesProviderResult = {
          places: sorted,
          provider: 'google_places',
          fetchedAt: Date.now(),
        };

        console.log(
          `[PlacesProvider] Places API (New) 1-call fetch → ${sorted.length} nearby places (grid=${gridKey}, photos=${isGooglePlacePhotosEnabled() ? 'ON' : 'OFF'})`
        );

        await writePersistentCache(
          gridKey,
          result,
          sorted.length > 0 ? GRID_CACHE_TTL_MS : EMPTY_CACHE_TTL_MS
        );

        return result;
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.code === 20) {
          console.warn('[PlacesProvider] Places API (New) timeout — falling back to OSM');
        } else {
          console.warn('[PlacesProvider] Places API (New) request failed:', err?.message || err);
        }
        return {
          places: [],
          provider: 'google_places',
          fetchedAt: Date.now(),
          blockedReason: 'error',
        };
      } finally {
        inFlightRequests.delete(gridKey);
      }
    })();

    inFlightRequests.set(gridKey, run);
    return run;
  },

  /**
   * Read-only cache check (zero API cost) for callers like AI Discovery that
   * want already-fetched nearby places without triggering a new billable call.
   */
  async getCachedNearbyPlaces(
    lat: number,
    lng: number,
    radiusKm: number = 50
  ): Promise<NearbyItem[]> {
    const gridKey = getGridCacheKey(lat, lng, radiusKm);
    const cached = await readPersistentCache(gridKey);
    if (!cached) return [];
    return withUpdatedDistances(cached.result.places, { lat, lng });
  },

  /** Reset the circuit breaker (useful after enabling billing on Google Cloud). */
  async resetCircuitBreaker(): Promise<void> {
    circuitCache = null;
    circuitLoaded = true;
    try {
      await AsyncStorage.removeItem(STORAGE_CIRCUIT_KEY);
    } catch {
      // ignore
    }
  },

  getSupportedTypes(): readonly string[] {
    return GOOGLE_NEW_NEARBY_TYPES;
  },
};
