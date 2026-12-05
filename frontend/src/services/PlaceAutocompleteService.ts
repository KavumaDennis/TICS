/**
 * PlaceAutocompleteService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * 3-tier cascading place autocomplete, coordinate resolution, and geocoding
 * service for the Last Mile ride-request flow.
 *
 * Cascade order:
 *   Tier 1 (Primary)      : Google Places Autocomplete / Details / Geocoding
 *   Tier 2 (Free API Key) : Geoapify Autocomplete / Geocoding (3,000 req/day free)
 *   Tier 3 (Zero API Key) : Photon (Komoot) → OpenStreetMap Nominatim → expo-location
 *
 * Google Places is ALWAYS attempted first when configured. If it is disabled,
 * denied (REQUEST_DENIED / OVER_QUERY_LIMIT), times out, or fails, the request
 * transparently falls through to Tier 2, then Tier 3 without breaking the UX.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as Location from 'expo-location';

/* ── Types ──────────────────────────────────────────────────────────────────── */

export type PlaceProvider = 'google' | 'geoapify' | 'photon' | 'nominatim' | 'device';

export interface PlaceSuggestion {
  place_id: string;
  description: string;
  structured_formatting: {
    main_text: string;
    secondary_text: string;
  };
  /** Pre-resolved coordinates when supplied by the provider (Geoapify / Photon / Nominatim). */
  latitude?: number;
  longitude?: number;
  /** Provider that produced this suggestion. */
  provider: PlaceProvider;
}

export interface AutocompleteResult {
  suggestions: PlaceSuggestion[];
  provider: PlaceProvider | null;
  error: string | null;
}

export interface ResolvedPlace {
  name: string;
  latitude: number;
  longitude: number;
  provider: PlaceProvider;
}

export interface BiasCoordinates {
  latitude: number;
  longitude: number;
}

/* ── Configuration & Circuit Breakers ───────────────────────────────────────── */

// Static dot-access is required so Expo Metro inlines EXPO_PUBLIC_* values.
function getGoogleApiKey(): string {
  return (
    process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() ||
    process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY?.trim() ||
    ''
  );
}

function getGeoapifyApiKey(): string {
  return process.env.EXPO_PUBLIC_GEOAPIFY_API_KEY?.trim() || '';
}

const REQUEST_TIMEOUT_MS = 6000;
const CIRCUIT_BREAKER_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const NOMINATIM_USER_AGENT = 'TICS-TravelApp/1.0 (LastMileDestinationSearch)';

let googleBlockedUntil = 0;
let geoapifyBlockedUntil = 0;

function isGoogleCircuitOpen(): boolean {
  return Date.now() < googleBlockedUntil;
}

function tripGoogleCircuit(reason: string): void {
  googleBlockedUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
  console.warn(`[PlaceAutocompleteService] Google Places circuit opened (${reason}); falling back for 5m.`);
}

function isGeoapifyCircuitOpen(): boolean {
  return Date.now() < geoapifyBlockedUntil;
}

function tripGeoapifyCircuit(reason: string): void {
  geoapifyBlockedUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
  console.warn(`[PlaceAutocompleteService] Geoapify circuit opened (${reason}); falling back for 5m.`);
}

async function fetchWithTimeout(url: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ── Tier 1: Google Places & Geocoding ──────────────────────────────────────── */

async function autocompleteGoogle(
  input: string,
  bias?: BiasCoordinates,
): Promise<{ ok: true; suggestions: PlaceSuggestion[] } | { ok: false }> {
  const apiKey = getGoogleApiKey();
  if (!apiKey || isGoogleCircuitOpen()) return { ok: false };

  try {
    const biasParam = bias ? `&location=${bias.latitude},${bias.longitude}&radius=50000` : '';
    const url =
      `https://maps.googleapis.com/maps/api/place/autocomplete/json` +
      `?input=${encodeURIComponent(input)}&key=${encodeURIComponent(apiKey)}&types=geocode|establishment${biasParam}`;

    const res = await fetchWithTimeout(url);
    if (!res.ok) return { ok: false };

    const data = await res.json();
    if (data.status === 'OK' && Array.isArray(data.predictions)) {
      const suggestions: PlaceSuggestion[] = data.predictions.map((p: any) => ({
        place_id: p.place_id,
        description: p.description,
        structured_formatting: {
          main_text: p.structured_formatting?.main_text || p.description,
          secondary_text: p.structured_formatting?.secondary_text || '',
        },
        provider: 'google',
      }));
      return { ok: true, suggestions };
    }

    if (data.status === 'ZERO_RESULTS') {
      return { ok: true, suggestions: [] };
    }

    if (data.status === 'REQUEST_DENIED' || data.status === 'OVER_QUERY_LIMIT') {
      tripGoogleCircuit(data.status);
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

async function resolveGooglePlaceDetails(placeId: string, fallbackName: string): Promise<ResolvedPlace | null> {
  const apiKey = getGoogleApiKey();
  if (!apiKey || isGoogleCircuitOpen()) return null;

  try {
    const url =
      `https://maps.googleapis.com/maps/api/place/details/json` +
      `?place_id=${encodeURIComponent(placeId)}&key=${encodeURIComponent(apiKey)}&fields=geometry,name,formatted_address`;

    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;

    const data = await res.json();
    if (data.status === 'REQUEST_DENIED' || data.status === 'OVER_QUERY_LIMIT') {
      tripGoogleCircuit(data.status);
      return null;
    }

    const loc = data.result?.geometry?.location;
    if (typeof loc?.lat !== 'number' || typeof loc?.lng !== 'number') return null;

    return {
      name: data.result?.formatted_address || data.result?.name || fallbackName,
      latitude: loc.lat,
      longitude: loc.lng,
      provider: 'google',
    };
  } catch {
    return null;
  }
}

async function geocodeGoogle(address: string): Promise<ResolvedPlace | null> {
  const apiKey = getGoogleApiKey();
  if (!apiKey || isGoogleCircuitOpen()) return null;

  try {
    const url =
      `https://maps.googleapis.com/maps/api/geocode/json` +
      `?address=${encodeURIComponent(address)}&key=${encodeURIComponent(apiKey)}`;

    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;

    const data = await res.json();
    if (data.status === 'REQUEST_DENIED' || data.status === 'OVER_QUERY_LIMIT') {
      tripGoogleCircuit(data.status);
      return null;
    }

    const first = data.results?.[0];
    const loc = first?.geometry?.location;
    if (typeof loc?.lat !== 'number' || typeof loc?.lng !== 'number') return null;

    return {
      name: first.formatted_address || address,
      latitude: loc.lat,
      longitude: loc.lng,
      provider: 'google',
    };
  } catch {
    return null;
  }
}

/* ── Tier 2: Geoapify (Free-Tier API Key Fallback) ──────────────────────────── */

async function autocompleteGeoapify(
  input: string,
  bias?: BiasCoordinates,
): Promise<{ ok: true; suggestions: PlaceSuggestion[] } | { ok: false }> {
  const apiKey = getGeoapifyApiKey();
  if (!apiKey || isGeoapifyCircuitOpen()) return { ok: false };

  try {
    const biasParam = bias ? `&bias=proximity:${bias.longitude},${bias.latitude}` : '';
    const url =
      `https://api.geoapify.com/v1/geocode/autocomplete` +
      `?text=${encodeURIComponent(input)}&limit=6&format=json&apiKey=${encodeURIComponent(apiKey)}${biasParam}`;

    const res = await fetchWithTimeout(url);
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      tripGeoapifyCircuit(`HTTP ${res.status}`);
      return { ok: false };
    }
    if (!res.ok) return { ok: false };

    const data = await res.json();
    const results: any[] = Array.isArray(data?.results) ? data.results : [];

    const suggestions: PlaceSuggestion[] = results
      .filter((r) => typeof r?.lat === 'number' && typeof r?.lon === 'number')
      .map((r, idx) => {
        const mainText = r.address_line1 || r.name || r.formatted || input;
        const secondaryText =
          r.address_line2 || [r.city, r.state, r.country].filter(Boolean).join(', ');
        const formatted = r.formatted || [mainText, secondaryText].filter(Boolean).join(', ');

        return {
          place_id: `geoapify:${r.place_id || `${r.lat},${r.lon},${idx}`}`,
          description: formatted,
          structured_formatting: {
            main_text: mainText,
            secondary_text: secondaryText,
          },
          latitude: r.lat,
          longitude: r.lon,
          provider: 'geoapify',
        };
      });

    return { ok: true, suggestions };
  } catch {
    return { ok: false };
  }
}

async function geocodeGeoapify(address: string, bias?: BiasCoordinates): Promise<ResolvedPlace | null> {
  const apiKey = getGeoapifyApiKey();
  if (!apiKey || isGeoapifyCircuitOpen()) return null;

  try {
    const biasParam = bias ? `&bias=proximity:${bias.longitude},${bias.latitude}` : '';
    const url =
      `https://api.geoapify.com/v1/geocode/search` +
      `?text=${encodeURIComponent(address)}&limit=1&format=json&apiKey=${encodeURIComponent(apiKey)}${biasParam}`;

    const res = await fetchWithTimeout(url);
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      tripGeoapifyCircuit(`HTTP ${res.status}`);
      return null;
    }
    if (!res.ok) return null;

    const data = await res.json();
    const first = data?.results?.[0];
    if (typeof first?.lat !== 'number' || typeof first?.lon !== 'number') return null;

    return {
      name: first.formatted || address,
      latitude: first.lat,
      longitude: first.lon,
      provider: 'geoapify',
    };
  } catch {
    return null;
  }
}

/* ── Tier 3: Zero-API-Key Fallbacks (Photon → Nominatim → expo-location) ────── */

function formatPhotonFeature(feature: any, idx: number): PlaceSuggestion | null {
  const coords = feature?.geometry?.coordinates;
  const props = feature?.properties;
  if (!Array.isArray(coords) || coords.length < 2 || !props) return null;

  const [lng, lat] = coords;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;

  const streetLine = [props.housenumber, props.street].filter(Boolean).join(' ').trim();
  const mainText = props.name || streetLine || props.city || props.county || props.country || 'Selected location';

  const secondaryParts = [
    props.name && streetLine ? streetLine : null,
    props.district || props.locality,
    props.city && props.city !== mainText ? props.city : null,
    props.state,
    props.country,
  ].filter(Boolean);

  // Deduplicate adjacent identical labels
  const dedupedSecondary = Array.from(new Set(secondaryParts)).join(', ');
  const description = dedupedSecondary ? `${mainText}, ${dedupedSecondary}` : mainText;

  return {
    place_id: `photon:${props.osm_type || 'n'}:${props.osm_id || idx}:${lat.toFixed(5)},${lng.toFixed(5)}`,
    description,
    structured_formatting: {
      main_text: mainText,
      secondary_text: dedupedSecondary,
    },
    latitude: lat,
    longitude: lng,
    provider: 'photon',
  };
}

async function autocompletePhoton(
  input: string,
  bias?: BiasCoordinates,
): Promise<{ ok: true; suggestions: PlaceSuggestion[] } | { ok: false }> {
  try {
    const biasParam = bias ? `&lat=${bias.latitude}&lon=${bias.longitude}` : '';
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(input)}&limit=6${biasParam}`;

    const res = await fetchWithTimeout(url);
    if (!res.ok) return { ok: false };

    const data = await res.json();
    const features: any[] = Array.isArray(data?.features) ? data.features : [];
    const suggestions = features
      .map((f, idx) => formatPhotonFeature(f, idx))
      .filter((s): s is PlaceSuggestion => s !== null);

    return { ok: true, suggestions };
  } catch {
    return { ok: false };
  }
}

async function autocompleteNominatim(
  input: string,
): Promise<{ ok: true; suggestions: PlaceSuggestion[] } | { ok: false }> {
  try {
    const url =
      `https://nominatim.openstreetmap.org/search` +
      `?format=jsonv2&addressdetails=1&limit=6&q=${encodeURIComponent(input)}`;

    const res = await fetchWithTimeout(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': NOMINATIM_USER_AGENT,
      },
    });
    if (!res.ok) return { ok: false };

    const items: any[] = await res.json();
    if (!Array.isArray(items)) return { ok: false };

    const suggestions: PlaceSuggestion[] = items
      .map((item, idx): PlaceSuggestion | null => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

        const parts = String(item.display_name || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const mainText = item.name || parts[0] || input;
        const secondaryText = parts.slice(parts[0] === mainText ? 1 : 0).join(', ');

        return {
          place_id: `nominatim:${item.place_id || idx}`,
          description: item.display_name || mainText,
          structured_formatting: {
            main_text: mainText,
            secondary_text: secondaryText,
          },
          latitude: lat,
          longitude: lng,
          provider: 'nominatim' as const,
        };
      })
      .filter((s): s is PlaceSuggestion => s !== null);

    return { ok: true, suggestions };
  } catch {
    return { ok: false };
  }
}

async function geocodeNominatim(address: string): Promise<ResolvedPlace | null> {
  const result = await autocompleteNominatim(address);
  if (!result.ok || result.suggestions.length === 0) return null;
  const top = result.suggestions[0];
  if (typeof top.latitude !== 'number' || typeof top.longitude !== 'number') return null;

  return {
    name: top.description,
    latitude: top.latitude,
    longitude: top.longitude,
    provider: 'nominatim',
  };
}

async function geocodeDevice(address: string): Promise<ResolvedPlace | null> {
  try {
    const results = await Location.geocodeAsync(address);
    const first = results?.[0];
    if (typeof first?.latitude !== 'number' || typeof first?.longitude !== 'number') return null;

    return {
      name: address,
      latitude: first.latitude,
      longitude: first.longitude,
      provider: 'device',
    };
  } catch {
    return null;
  }
}

/* ── Public Cascading API ───────────────────────────────────────────────────── */

/**
 * Search place autocomplete suggestions using the 3-tier cascade:
 *   1. Google Places Autocomplete
 *   2. Geoapify Autocomplete (free-tier API key)
 *   3. Photon (Komoot) → Nominatim (zero API key)
 */
export async function searchPlaceSuggestions(
  input: string,
  bias?: BiasCoordinates,
): Promise<AutocompleteResult> {
  const trimmed = input.trim();
  if (trimmed.length < 2) {
    return { suggestions: [], provider: null, error: null };
  }

  // Tier 1: Google Places
  const google = await autocompleteGoogle(trimmed, bias);
  if (google.ok) {
    return {
      suggestions: google.suggestions,
      provider: 'google',
      error:
        google.suggestions.length === 0
          ? 'No results found. Try a different search or enter manually.'
          : null,
    };
  }

  // Tier 2: Geoapify (Free-tier API key)
  const geoapify = await autocompleteGeoapify(trimmed, bias);
  if (geoapify.ok) {
    return {
      suggestions: geoapify.suggestions,
      provider: 'geoapify',
      error:
        geoapify.suggestions.length === 0
          ? 'No results found. Try a different search or enter manually.'
          : null,
    };
  }

  // Tier 3a: Photon (Zero API key — optimized for typeahead)
  const photon = await autocompletePhoton(trimmed, bias);
  if (photon.ok) {
    return {
      suggestions: photon.suggestions,
      provider: 'photon',
      error:
        photon.suggestions.length === 0
          ? 'No results found. Try a different search or enter manually.'
          : null,
    };
  }

  // Tier 3b: Nominatim (Zero API key — secondary backup if Photon is unreachable)
  const nominatim = await autocompleteNominatim(trimmed);
  if (nominatim.ok) {
    return {
      suggestions: nominatim.suggestions,
      provider: 'nominatim',
      error:
        nominatim.suggestions.length === 0
          ? 'No results found. Try a different search or enter manually.'
          : null,
    };
  }

  return {
    suggestions: [],
    provider: null,
    error: 'Could not reach place search services. Check your connection or enter an address manually.',
  };
}

/**
 * Resolve a selected suggestion to coordinates + formatted name.
 * If the suggestion already carries coordinates (Geoapify / Photon / Nominatim),
 * returns immediately without an extra network round-trip.
 * If it came from Google Places, fetches Place Details and falls back to
 * cascading forward geocoding if Place Details fails.
 */
export async function resolvePlaceSuggestion(
  suggestion: PlaceSuggestion,
  bias?: BiasCoordinates,
): Promise<ResolvedPlace | null> {
  if (typeof suggestion.latitude === 'number' && typeof suggestion.longitude === 'number') {
    return {
      name: suggestion.description,
      latitude: suggestion.latitude,
      longitude: suggestion.longitude,
      provider: suggestion.provider,
    };
  }

  if (suggestion.provider === 'google') {
    const details = await resolveGooglePlaceDetails(suggestion.place_id, suggestion.description);
    if (details) return details;
  }

  // Fallback: forward geocode the description through the cascade
  return geocodeAddress(suggestion.description, bias);
}

/**
 * Geocode a manually typed address using the 3-tier cascade:
 *   1. Google Geocoding API
 *   2. Geoapify Forward Geocode (free-tier API key)
 *   3. Nominatim → native OS geocoder (expo-location) (zero API key)
 */
export async function geocodeAddress(
  address: string,
  bias?: BiasCoordinates,
): Promise<ResolvedPlace | null> {
  const trimmed = address.trim();
  if (!trimmed) return null;

  // Tier 1: Google Geocoding
  const google = await geocodeGoogle(trimmed);
  if (google) return google;

  // Tier 2: Geoapify
  const geoapify = await geocodeGeoapify(trimmed, bias);
  if (geoapify) return geoapify;

  // Tier 3a: OpenStreetMap Nominatim
  const nominatim = await geocodeNominatim(trimmed);
  if (nominatim) return nominatim;

  // Tier 3b: Native device geocoder (expo-location)
  const device = await geocodeDevice(trimmed);
  if (device) return device;

  return null;
}
