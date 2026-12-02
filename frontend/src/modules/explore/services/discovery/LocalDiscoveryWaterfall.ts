/**
 * LocalDiscoveryWaterfall.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Single authoritative 3-tier waterfall for location-aware Explore sections
 * ("Around You", "Near Me", and "Weekend Escapes"):
 *
 *   Tier 1: Google Places API (New) — 1 combined call, minimal FieldMask,
 *           24h ~5km AsyncStorage cache, daily cap, 6h 403/429 circuit breaker
 *   Tier 2: OpenStreetMap (Overpass) — FREE local POIs (game parks, parks,
 *           restaurants, hotels, attractions, waterfalls, lakes, viewpoints)
 *   Tier 3: Firestore destinations — reliable fallback when live APIs fail
 *           or return insufficient results
 *
 * Global sections ("Trending Right Now", "Popular Destinations", "Categories")
 * stay on Firestore so they never spend Google Places quota.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as Location from 'expo-location';
import type {
  Destination,
  DestinationCoordinates,
  NearbyItem,
  WeekendEscape,
} from '@/src/modules/explore/types';
import { PlacesProvider } from './PlacesProvider';
import { OpenStreetMapProvider as PrimaryOsmProvider } from './providers/OpenStreetMapProvider';
import { toDestination, toNearbyItems } from './DestinationAggregator';
import { DestinationCache } from './DestinationCache';
import { FirestoreExploreRepository } from '@/src/modules/explore/services/firestore/FirestoreExploreRepository';
import { withTimeoutFallback } from '@/src/modules/explore/utils/withTimeout';
import { openStreetMapAvailable } from './providers/config';

/* ── Neighboring Countries Map (ISO-2 codes) ───────────────────────────────── */

export const NEIGHBORING_COUNTRIES: Record<string, string[]> = {
  // East Africa
  UG: ['KE', 'TZ', 'RW', 'SS', 'CD', 'BI'],
  KE: ['UG', 'TZ', 'ET', 'SS', 'SO'],
  TZ: ['KE', 'UG', 'RW', 'BI', 'CD', 'ZM', 'MW', 'MZ'],
  RW: ['UG', 'TZ', 'BI', 'CD'],
  BI: ['RW', 'TZ', 'CD'],
  ET: ['KE', 'SS', 'SD', 'DJ', 'SO', 'ER'],
  SS: ['UG', 'KE', 'ET', 'SD', 'CD', 'CF'],
  // Southern Africa
  ZA: ['NA', 'BW', 'ZW', 'MZ', 'SZ', 'LS'],
  NA: ['ZA', 'BW', 'AO', 'ZM'],
  BW: ['ZA', 'NA', 'ZW', 'ZM'],
  ZW: ['ZA', 'BW', 'ZM', 'MZ'],
  ZM: ['TZ', 'MW', 'MZ', 'ZW', 'BW', 'NA', 'AO', 'CD'],
  // West & North Africa
  NG: ['BJ', 'NE', 'TD', 'CM', 'GH'],
  GH: ['CI', 'BF', 'TG', 'NG'],
  MA: ['DZ', 'ES', 'PT', 'MR'],
  EG: ['SD', 'LY', 'JO', 'IL', 'SA'],
  // Europe (popular hubs)
  GB: ['IE', 'FR', 'BE', 'NL'],
  FR: ['ES', 'IT', 'CH', 'DE', 'BE', 'LU', 'GB', 'AD', 'MC'],
  ES: ['PT', 'FR', 'AD', 'MA'],
  IT: ['FR', 'CH', 'AT', 'SI', 'HR', 'GR'],
  DE: ['FR', 'NL', 'BE', 'LU', 'CH', 'AT', 'CZ', 'PL', 'DK'],
  // Americas & Asia-Pacific
  US: ['CA', 'MX'],
  CA: ['US'],
  MX: ['US', 'GT', 'BZ'],
  AE: ['OM', 'SA', 'QA', 'BH'],
  JP: ['KR', 'TW'],
  TH: ['MY', 'KH', 'LA', 'MM', 'VN'],
  ID: ['MY', 'SG', 'TL', 'AU'],
  AU: ['NZ', 'ID', 'PG'],
};

export function getNeighboringCountryCodes(countryCode?: string): string[] {
  if (!countryCode) return [];
  return NEIGHBORING_COUNTRIES[countryCode.trim().toUpperCase()] ?? [];
}

/* ── Free Native Reverse Geocoding (zero Google Geocoding billing) ─────────── */

export interface ResolvedLocationInfo {
  city: string;
  country: string;
  countryCode?: string;
}

const geocodeCache = new Map<string, ResolvedLocationInfo>();

export async function resolveUserLocationLabel(
  lat: number,
  lng: number
): Promise<ResolvedLocationInfo> {
  const key = `${(Math.round(lat * 20) / 20).toFixed(2)},${(Math.round(lng * 20) / 20).toFixed(2)}`;
  const cached = geocodeCache.get(key);
  if (cached) return cached;

  // 1. FREE native OS reverse geocoder (Android / iOS)
  try {
    const native = await withTimeoutFallback(
      Location.reverseGeocodeAsync({ latitude: lat, longitude: lng }),
      4_000,
      'native_reverse_geocode',
      []
    );
    const first = native?.[0];
    if (first && (first.city || first.subregion || first.region || first.country)) {
      const info: ResolvedLocationInfo = {
        city: first.city || first.subregion || first.region || '',
        country: first.country || '',
        countryCode: first.isoCountryCode?.toUpperCase() || undefined,
      };
      geocodeCache.set(key, info);
      return info;
    }
  } catch {
    // fall through to Firestore label
  }

  // 2. Fallback: nearest Firestore destination within 250 km
  try {
    const nearest = await FirestoreExploreRepository.getNearby(lat, lng, 250, 1);
    if (nearest[0]) {
      const dest = await FirestoreExploreRepository.getDestinationById(nearest[0].id);
      if (dest?.city || dest?.country) {
        const info: ResolvedLocationInfo = {
          city: dest.city || '',
          country: dest.country || '',
          countryCode: dest.countryCode?.toUpperCase() || undefined,
        };
        geocodeCache.set(key, info);
        return info;
      }
    }
  } catch {
    // ignore
  }

  return { city: `${lat.toFixed(3)}`, country: `${lng.toFixed(3)}` };
}

/* ── Helpers ───────────────────────────────────────────────────────────────── */

function nearbyItemToDestination(
  item: NearbyItem,
  locationLabel?: ResolvedLocationInfo
): Destination {
  return {
    id: item.destinationId || item.id,
    name: item.name,
    slug: item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    description: item.description || `${item.type.replace(/_/g, ' ')} near you`,
    country: locationLabel?.country || '',
    countryCode: locationLabel?.countryCode || '',
    city: locationLabel?.city || '',
    coordinates: item.coordinates,
    images: item.imageUrl ? [{ url: item.imageUrl, caption: '', credit: '' }] : [],
    categories: Array.from(new Set([item.type, ...(item.tags || []).slice(0, 3)])),
    travelTips: [],
    nearbyAirport: null,
    nearbyHotels: [],
    nearbyAttractions: [],
    weatherSummary: null,
    bestSeason: '',
    bestTimeToVisit: '',
    popularity: item.rating ? Math.round(item.rating * 20) : 50,
    rating: item.rating || 0,
    reviewCount: item.reviewCount || 0,
    reviews: [],
    travelRequirements: [],
    emergencyContacts: [],
    currency: '',
    language: '',
    timezone: '',
    timezoneOffset: '',
    estimatedBudget: null,
    topAttractions: [],
    relatedDestinationIds: [],
    featured: false,
    trending: false,
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function isWeekendWorthyLivePlace(item: NearbyItem): boolean {
  // Exclude very close daily-errand spots (<3 km) and ordinary city dining/malls
  if (typeof item.distance === 'number' && item.distance < 3) return false;
  const hay = [item.name, item.type, ...(item.tags || [])].join(' ').toLowerCase();
  if (/restaurant|cafe|coffee|fast_food|bar|pub|mall|supermarket|shop|bank|pharmacy/.test(hay)) {
    return false;
  }
  return /national_park|wildlife|game|safari|nature_reserve|park|beach|island|lake|waterfall|mountain|resort|lodge|camp|historic|castle|monument|museum|viewpoint|attraction|zoo|garden/.test(
    hay
  );
}

function estimateDriveTime(km: number): string {
  const hours = Math.max(1, Math.round(km / 55));
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/* ── 1. Around You / Near Me 3-Tier Waterfall ─────────────────────────────── */

export interface WaterfallNearbyResult {
  items: NearbyItem[];
  source: 'google_places' | 'openstreetmap' | 'firestore';
}

/**
 * Authentic Around You waterfall for real local POIs (game parks, wildlife,
 * parks, restaurants, hotels, museums, beaches, attractions):
 *   1. Google Places API (New) — 1-call cached + budget-guarded
 *   2. OpenStreetMap (Overpass) — FREE local POIs
 *   3. Firestore destinations — fallback only if both live sources fail
 */
export async function getNearbyPlacesWaterfall(
  lat: number,
  lng: number,
  options: { radiusKm?: number; limit?: number } = {}
): Promise<WaterfallNearbyResult> {
  const radiusKm = options.radiusKm ?? 30;
  const limit = options.limit ?? 20;
  const locationLabel = await resolveUserLocationLabel(lat, lng).catch(() => undefined);

  // ── Tier 1: Cost-guarded Google Places API (New) ─────────────────────────
  try {
    const gpResult = await PlacesProvider.getNearbyPlaces(lat, lng, Math.min(radiusKm, 50));
    if (gpResult.places.length >= 3) {
      const top = gpResult.places.slice(0, limit);
      DestinationCache.setMany(top.map((p) => nearbyItemToDestination(p, locationLabel)));
      console.log(
        `[LocalDiscoveryWaterfall] Around You served by Google Places (${top.length} places${gpResult.fromCache ? ', cached' : ''})`
      );
      return { items: top, source: 'google_places' };
    }
  } catch (err) {
    console.warn('[LocalDiscoveryWaterfall] Google Places failed, falling back to OSM:', err);
  }

  // ── Tier 2: OpenStreetMap (Overpass) — FREE ──────────────────────────────
  if (openStreetMapAvailable()) {
    try {
      const osmDests = await withTimeoutFallback(
        PrimaryOsmProvider.searchNearby({
          lat,
          lng,
          radiusKm: Math.min(radiusKm, 35),
          limit: Math.max(limit, 30),
        }),
        12_000,
        'waterfall_osm_nearby',
        []
      );

      if (osmDests.length > 0) {
        const items = toNearbyItems(osmDests, { lat, lng }).slice(0, limit);
        DestinationCache.setMany(
          osmDests.slice(0, limit).map((d) => {
            const dest = toDestination(d);
            if (!dest.country && locationLabel?.country) dest.country = locationLabel.country;
            if (!dest.countryCode && locationLabel?.countryCode) {
              dest.countryCode = locationLabel.countryCode;
            }
            if (!dest.city && locationLabel?.city) dest.city = locationLabel.city;
            return dest;
          })
        );
        console.log(
          `[LocalDiscoveryWaterfall] Around You served by OpenStreetMap (${items.length} places)`
        );
        return { items, source: 'openstreetmap' };
      }
    } catch (err) {
      console.warn('[LocalDiscoveryWaterfall] OpenStreetMap failed, falling back to Firestore:', err);
    }
  }

  // ── Tier 3: Firestore Destinations fallback ──────────────────────────────
  const firestoreItems = await FirestoreExploreRepository.getNearby(
    lat,
    lng,
    Math.max(radiusKm, 100),
    limit,
    { nearestWhenEmpty: true }
  ).catch(() => [] as NearbyItem[]);

  console.log(
    `[LocalDiscoveryWaterfall] Around You served by Firestore fallback (${firestoreItems.length} places)`
  );
  return { items: firestoreItems, source: 'firestore' };
}

/* ── 2. Authentic Regional Weekend Escapes Waterfall ──────────────────────── */

export interface WaterfallWeekendResult {
  escapes: WeekendEscape[];
  source: 'google_places' | 'openstreetmap' | 'firestore' | 'mixed';
  userCountryCode?: string;
}

/**
 * Authentic Weekend Escapes near the user:
 *  - Prioritizes getaways WITHIN the user's country (game parks, lakes,
 *    waterfalls, resorts, beaches, mountains from Google Places / OSM / Firestore)
 *  - Followed by getaways in NEIGHBORING countries (e.g. Uganda → Kenya,
 *    Tanzania, Rwanda within 1,500 km)
 *  - Never fills Weekend Escapes with 8,000+ km transcontinental cities unless
 *    all regional sources are completely empty.
 */
export async function getRegionalWeekendEscapesWaterfall(
  lat: number,
  lng: number,
  options: { limit?: number; maxRegionalKm?: number } = {}
): Promise<WaterfallWeekendResult> {
  const limit = options.limit ?? 12;
  const maxRegionalKm = options.maxRegionalKm ?? 1500;
  const userLoc: DestinationCoordinates = { lat, lng };
  const locationLabel = await resolveUserLocationLabel(lat, lng).catch(() => undefined);
  const userCountryCode = locationLabel?.countryCode;
  const neighboringCountryCodes = getNeighboringCountryCodes(userCountryCode);

  const liveEscapes: WeekendEscape[] = [];
  const seenNames = new Set<string>();
  let usedGoogle = false;
  let usedOsm = false;

  // ── Tier 1: Reuse Google Places (cached or 1-call) for in-country escapes ─
  try {
    const gp = await PlacesProvider.getNearbyPlaces(lat, lng, 50);
    const gpEscapes = gp.places.filter(isWeekendWorthyLivePlace);
    for (const item of gpEscapes.slice(0, 6)) {
      const key = item.name.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      const dest = nearbyItemToDestination(item, locationLabel);
      DestinationCache.set(dest);
      const km = Math.round(item.distance * 10) / 10;
      liveEscapes.push({
        id: `escape_${dest.id}`,
        destinationId: dest.id,
        type: km <= 60 ? 'day_trip' : km <= 180 ? 'weekend' : 'road_trip',
        distance: km,
        travelTime: estimateDriveTime(km),
        reason: locationLabel?.country
          ? `Weekend getaway in ${locationLabel.country} · ${Math.round(km)} km away`
          : `Local getaway · ${Math.round(km)} km away`,
        destination: dest,
      });
      usedGoogle = true;
    }
  } catch {
    // continue to OSM
  }

  // ── Tier 2: OpenStreetMap (5–120 km in-country parks, lakes, waterfalls) ──
  if (liveEscapes.length < 5 && openStreetMapAvailable()) {
    try {
      const osmDests = await withTimeoutFallback(
        PrimaryOsmProvider.searchNearby({
          lat,
          lng,
          radiusKm: 90,
          category: 'nature',
          limit: 25,
        }),
        10_000,
        'waterfall_osm_weekend',
        []
      );
      const osmItems = toNearbyItems(osmDests, userLoc).filter(isWeekendWorthyLivePlace);
      for (const item of osmItems) {
        if (liveEscapes.length >= 6) break;
        const key = item.name.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);
        const dest = nearbyItemToDestination(item, locationLabel);
        DestinationCache.set(dest);
        const km = Math.round(item.distance * 10) / 10;
        liveEscapes.push({
          id: `escape_${dest.id}`,
          destinationId: dest.id,
          type: km <= 60 ? 'day_trip' : km <= 180 ? 'weekend' : 'road_trip',
          distance: km,
          travelTime: estimateDriveTime(km),
          reason: locationLabel?.country
            ? `Nature escape in ${locationLabel.country} · ${Math.round(km)} km away`
            : `Nature getaway · ${Math.round(km)} km away`,
          destination: dest,
        });
        usedOsm = true;
      }
    } catch {
      // continue to Firestore regional
    }
  }

  // ── Tier 3: Regional Firestore destinations (same country + neighbors) ───
  const firestoreRegional = await FirestoreExploreRepository.getWeekendEscapes(userLoc, {
    minKm: 5,
    maxKm: 350,
    maxRegionalKm,
    userCountryCode,
    neighboringCountryCodes,
    limit,
    nearestWhenEmpty: liveEscapes.length === 0,
  }).catch(() => [] as WeekendEscape[]);

  const merged: WeekendEscape[] = [...liveEscapes];
  for (const esc of firestoreRegional) {
    if (merged.length >= limit) break;
    const key = (esc.destination?.name || '').toLowerCase();
    if (key && seenNames.has(key)) continue;
    if (key) seenNames.add(key);
    merged.push(esc);
  }

  const source: WaterfallWeekendResult['source'] =
    liveEscapes.length > 0 && firestoreRegional.length > 0
      ? 'mixed'
      : usedGoogle
        ? 'google_places'
        : usedOsm
          ? 'openstreetmap'
          : 'firestore';

  console.log(
    `[LocalDiscoveryWaterfall] Weekend Escapes (${locationLabel?.country || 'unknown'}): ${merged.length} total (live=${liveEscapes.length}, regionalFirestore=${firestoreRegional.length}, source=${source})`
  );

  return { escapes: merged, source, userCountryCode };
}
