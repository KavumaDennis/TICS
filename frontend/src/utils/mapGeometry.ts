/**
 * mapGeometry.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure, NaN-safe geographic coordinate validation, polyline decoding,
 * great-circle arc interpolation, and airport/city coordinate lookup.
 *
 * Prevents native map crashes caused by NaN coordinates, zero-length arcs
 * (0 / 0 division in spherical interpolation), truncated polylines, or
 * out-of-range LatLngBounds.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface LatLngRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

export function isValidLatLng(
  pt: { latitude?: unknown; longitude?: unknown } | null | undefined,
): pt is LatLng {
  if (!pt) return false;
  const lat = typeof pt.latitude === 'number' ? pt.latitude : Number(pt.latitude);
  const lng = typeof pt.longitude === 'number' ? pt.longitude : Number(pt.longitude);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function parseSafeLatLng(lat: unknown, lng: unknown): LatLng | null {
  if (lat === null || lat === undefined || lat === '' || lng === null || lng === undefined || lng === '') {
    return null;
  }
  const nLat = typeof lat === 'number' ? lat : Number(lat);
  const nLng = typeof lng === 'number' ? lng : Number(lng);
  if (!isValidLatLng({ latitude: nLat, longitude: nLng })) return null;
  return { latitude: nLat, longitude: nLng };
}

export function clampRegion(region: LatLngRegion): LatLngRegion {
  const lat = Number.isFinite(region.latitude)
    ? Math.max(-85, Math.min(85, region.latitude))
    : 0.3476;
  const lng = Number.isFinite(region.longitude)
    ? Math.max(-180, Math.min(180, region.longitude))
    : 32.5825;
  const maxLatDelta = Math.max(0.01, Math.min(140, (85 - Math.abs(lat)) * 2));
  const latitudeDelta = Number.isFinite(region.latitudeDelta)
    ? Math.max(0.005, Math.min(maxLatDelta, region.latitudeDelta))
    : 0.08;
  const longitudeDelta = Number.isFinite(region.longitudeDelta)
    ? Math.max(0.005, Math.min(170, region.longitudeDelta))
    : 0.08;
  return { latitude: lat, longitude: lng, latitudeDelta, longitudeDelta };
}

/**
 * Safely decode a Google encoded polyline string without looping or producing
 * NaN coordinates on truncated or malformed inputs.
 */
export function safeDecodePolyline(encoded: string | null | undefined): LatLng[] {
  if (!encoded || typeof encoded !== 'string') return [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const coordinates: LatLng[] = [];

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b = 0;
    let complete = false;
    while (index < encoded.length) {
      b = encoded.charCodeAt(index++) - 63;
      if (b < 0 || shift > 30) return coordinates;
      result |= (b & 0x1f) << shift;
      shift += 5;
      if (b < 0x20) {
        complete = true;
        break;
      }
    }
    if (!complete) break;
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    result = 0;
    shift = 0;
    complete = false;
    while (index < encoded.length) {
      b = encoded.charCodeAt(index++) - 63;
      if (b < 0 || shift > 30) return coordinates;
      result |= (b & 0x1f) << shift;
      shift += 5;
      if (b < 0x20) {
        complete = true;
        break;
      }
    }
    if (!complete) break;
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    const pt = { latitude: lat / 1e5, longitude: lng / 1e5 };
    if (isValidLatLng(pt)) {
      coordinates.push(pt);
    }
  }

  return coordinates;
}

/**
 * Generate a great-circle arc between two valid coordinates.
 * Safely handles identical, near-identical, or antipodal points without
 * division-by-zero (`0 / 0 = NaN`).
 */
export function safeGenerateArc(from: LatLng, to: LatLng, segments = 50): LatLng[] {
  if (!isValidLatLng(from) || !isValidLatLng(to)) return [];

  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;

  const lat1 = toRad(from.latitude);
  const lng1 = toRad(from.longitude);
  const lat2 = toRad(to.latitude);
  const lng2 = toRad(to.longitude);

  const sinHalfLat = Math.sin((lat1 - lat2) / 2);
  const sinHalfLng = Math.sin((lng1 - lng2) / 2);
  const h = sinHalfLat * sinHalfLat + Math.cos(lat1) * Math.cos(lat2) * sinHalfLng * sinHalfLng;
  const clampedSqrt = Math.min(1, Math.max(0, Math.sqrt(Math.max(0, h))));
  const d = 2 * Math.asin(clampedSqrt);

  // Identical or near-identical points: avoid 0 / 0 = NaN
  if (!Number.isFinite(d) || d < 1e-6) {
    return [from];
  }

  const sinD = Math.sin(d);
  // Antipodal points: fall back to direct endpoints
  if (!Number.isFinite(sinD) || Math.abs(sinD) < 1e-6) {
    return [from, to];
  }

  const count = Math.max(2, Math.min(200, Math.floor(segments)));
  const points: LatLng[] = [];
  for (let i = 0; i <= count; i++) {
    const f = i / count;
    const A = Math.sin((1 - f) * d) / sinD;
    const B = Math.sin(f * d) / sinD;
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2);
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    const pt = {
      latitude: toDeg(Math.atan2(z, Math.sqrt(x * x + y * y))),
      longitude: toDeg(Math.atan2(y, x)),
    };
    if (isValidLatLng(pt)) {
      points.push(pt);
    }
  }
  return points;
}

/* ─── Known airport & city coordinates ─────────────────────────────────────── */

const AIRPORT_COORDS: Record<string, LatLng> = {
  EBB: { latitude: 0.0424, longitude: 32.4435 },
  NBO: { latitude: -1.3192, longitude: 36.9278 },
  MBA: { latitude: -4.0348, longitude: 39.5942 },
  DAR: { latitude: -6.8781, longitude: 39.2026 },
  KGL: { latitude: -1.9686, longitude: 30.1395 },
  ADD: { latitude: 8.9779, longitude: 38.7993 },
  JNB: { latitude: -26.1367, longitude: 28.2411 },
  CPT: { latitude: -33.9649, longitude: 18.6017 },
  LOS: { latitude: 6.5774, longitude: 3.3212 },
  ACC: { latitude: 5.6052, longitude: -0.1668 },
  CAI: { latitude: 30.1219, longitude: 31.4056 },
  DXB: { latitude: 25.2532, longitude: 55.3657 },
  AUH: { latitude: 24.4330, longitude: 54.6511 },
  DOH: { latitude: 25.2609, longitude: 51.6138 },
  JED: { latitude: 21.6796, longitude: 39.1566 },
  IST: { latitude: 41.2753, longitude: 28.7519 },
  LHR: { latitude: 51.4700, longitude: -0.4543 },
  CDG: { latitude: 49.0097, longitude: 2.5479 },
  AMS: { latitude: 52.3105, longitude: 4.7683 },
  FRA: { latitude: 50.0379, longitude: 8.5622 },
  JFK: { latitude: 40.6413, longitude: -73.7781 },
  LAX: { latitude: 33.9416, longitude: -118.4085 },
  ORD: { latitude: 41.9742, longitude: -87.9073 },
  ATL: { latitude: 33.6407, longitude: -84.4277 },
  SFO: { latitude: 37.6213, longitude: -122.3790 },
  MIA: { latitude: 25.7959, longitude: -80.2870 },
  SIN: { latitude: 1.3644, longitude: 103.9915 },
  BKK: { latitude: 13.6900, longitude: 100.7501 },
  HKG: { latitude: 22.3080, longitude: 113.9185 },
  HND: { latitude: 35.5494, longitude: 139.7798 },
  ICN: { latitude: 37.4602, longitude: 126.4407 },
  DEL: { latitude: 28.5562, longitude: 77.1000 },
  BOM: { latitude: 19.0896, longitude: 72.8656 },
  SYD: { latitude: -33.9461, longitude: 151.1772 },
  GRU: { latitude: -23.4356, longitude: -46.4731 },
  MEX: { latitude: 19.4363, longitude: -99.0721 },
  YYZ: { latitude: 43.6777, longitude: -79.6248 },
  PEK: { latitude: 40.0799, longitude: 116.6031 },
  PVG: { latitude: 31.1443, longitude: 121.8083 },
  KUL: { latitude: 2.7456, longitude: 101.7099 },
};

const CITY_COORDS: Record<string, LatLng> = {
  entebbe: { latitude: 0.0512, longitude: 32.4637 },
  kampala: { latitude: 0.3476, longitude: 32.5825 },
  nairobi: { latitude: -1.2921, longitude: 36.8219 },
  mombasa: { latitude: -4.0435, longitude: 39.6682 },
  'dar es salaam': { latitude: -6.7924, longitude: 39.2083 },
  kigali: { latitude: -1.9403, longitude: 29.8739 },
  'addis ababa': { latitude: 9.0250, longitude: 38.7469 },
  johannesburg: { latitude: -26.2041, longitude: 28.0473 },
  'cape town': { latitude: -33.9249, longitude: 18.4241 },
  lagos: { latitude: 6.5244, longitude: 3.3792 },
  accra: { latitude: 5.6037, longitude: -0.1870 },
  cairo: { latitude: 30.0444, longitude: 31.2357 },
  dubai: { latitude: 25.2048, longitude: 55.2708 },
  doha: { latitude: 25.2854, longitude: 51.5310 },
  istanbul: { latitude: 41.0082, longitude: 28.9784 },
  london: { latitude: 51.5074, longitude: -0.1278 },
  paris: { latitude: 48.8566, longitude: 2.3522 },
  amsterdam: { latitude: 52.3676, longitude: 4.9041 },
  frankfurt: { latitude: 50.1109, longitude: 8.6821 },
  'new york': { latitude: 40.7128, longitude: -74.0060 },
  'los angeles': { latitude: 34.0522, longitude: -118.2437 },
  singapore: { latitude: 1.3521, longitude: 103.8198 },
  bangkok: { latitude: 13.7563, longitude: 100.5018 },
  'hong kong': { latitude: 22.3193, longitude: 114.1694 },
  tokyo: { latitude: 35.6762, longitude: 139.6503 },
  seoul: { latitude: 37.5665, longitude: 126.9780 },
  'new delhi': { latitude: 28.6139, longitude: 77.2090 },
  mumbai: { latitude: 19.0760, longitude: 72.8777 },
  sydney: { latitude: -33.8688, longitude: 151.2093 },
};

/**
 * Resolve location string (or structured airport object) to valid coordinates.
 * Prefers structured airport latitude/longitude, then word-boundary IATA code
 * matching (preventing false substring hits), then city lookup.
 */
export function resolveLocationCoords(
  location?: string | null,
  airport?: { latitude?: number; longitude?: number; airportCode?: string } | null,
): LatLng | null {
  const fromAirport = parseSafeLatLng(airport?.latitude, airport?.longitude);
  if (fromAirport && !(fromAirport.latitude === 0 && fromAirport.longitude === 0)) {
    return fromAirport;
  }

  if (airport?.airportCode) {
    const code = airport.airportCode.trim().toUpperCase();
    if (AIRPORT_COORDS[code]) return AIRPORT_COORDS[code];
  }

  if (!location) return null;
  const trimmed = location.trim();
  if (!trimmed) return null;

  // Match standalone 3-letter IATA tokens on word boundaries (e.g. "EBB", "EBB Entebbe", "(NBO)")
  const tokens = trimmed.toUpperCase().match(/\b[A-Z]{3}\b/g) ?? [];
  for (const token of tokens) {
    if (AIRPORT_COORDS[token]) return AIRPORT_COORDS[token];
  }

  const lower = trimmed.toLowerCase();
  for (const [city, coords] of Object.entries(CITY_COORDS)) {
    if (lower.includes(city)) return coords;
  }

  const beforeComma = trimmed.split(',')[0]?.toLowerCase().trim();
  if (beforeComma && CITY_COORDS[beforeComma]) {
    return CITY_COORDS[beforeComma];
  }

  return null;
}
