/**
 * DirectionsService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Fetches navigation routes from the Google Directions API (primary),
 * with automatic fallback to OSRM (free, zero-API-key OpenStreetMap routing)
 * when Google Directions is disabled, denied, or unavailable.
 *
 * Supports:
 *   • Point-to-point directions (`fetchDirections`)
 *   • Multi-stop interactive routing with alternative road options, turn-by-turn
 *     next maneuver extraction, and delta-time calculations (`fetchMultiStopDirections`)
 *   • Offline Haversine fallback so every tap on the map immediately recalculates distance
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { decodePolyline } from '@/src/utils/polyline';
import type { LatLng } from '@/src/utils/mapGeometry';

export interface RouteLeg {
  distanceMeters: number;
  durationSeconds: number;
  startAddress: string;
  endAddress: string;
}

export interface DirectionResult {
  polylinePoints: { latitude: number; longitude: number }[];
  distanceMeters: number;
  durationSeconds: number;
  legs: RouteLeg[];
}

export interface NextManeuver {
  instruction: string;
  distanceMeters: number;
  roadName?: string;
}

export interface RouteOption {
  id: string;
  summary: string;
  polylinePoints: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
  /** Difference in seconds compared to the fastest route (0 for fastest, >0 for slower). */
  deltaSeconds: number;
  legs: RouteLeg[];
  nextManeuver: NextManeuver | null;
  source: 'google' | 'osrm' | 'direct';
}

export interface MultiRouteOptions {
  alternatives?: boolean;
  avoidHighways?: boolean;
  avoidTolls?: boolean;
}

export interface MultiRouteResult {
  routes: RouteOption[];
  source: 'google' | 'osrm' | 'direct';
}

/* ── Helpers ───────────────────────────────────────────────────────────────── */

function getApiKey(): string {
  return process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim() ?? '';
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatOsrmStepInstruction(step: any): string {
  const maneuver = step?.maneuver;
  const type: string = maneuver?.type || 'continue';
  const modifier: string = maneuver?.modifier || '';
  const roadName: string = step?.name || '';
  const distMeters = Number(step?.distance ?? 0);
  const distLabel = distMeters > 0 ? ` in ${formatDistance(distMeters)}` : '';

  if (type === 'arrive') return 'Arrive at your stop';
  if (type === 'roundabout' || type === 'rotary') {
    const exit = maneuver?.exit ? ` (exit ${maneuver.exit})` : '';
    return `Take the roundabout${exit}${distLabel}`;
  }
  if (type === 'turn' || type === 'end of road' || type === 'fork' || type === 'off ramp' || type === 'merge') {
    const dir = modifier ? modifier.replace(/_/g, ' ') : 'ahead';
    if (modifier.includes('right')) {
      return `Take a ${dir}${distLabel}${roadName ? ` onto ${roadName}` : ''}`;
    }
    if (modifier.includes('left')) {
      return `Take a ${dir}${distLabel}${roadName ? ` onto ${roadName}` : ''}`;
    }
    return `Keep ${dir}${distLabel}${roadName ? ` onto ${roadName}` : ''}`;
  }
  if (roadName) {
    return `Continue on ${roadName}${distLabel}`;
  }
  return `Continue straight${distLabel}`;
}

function extractOsrmNextManeuver(route: any): NextManeuver | null {
  const steps: any[] = route?.legs?.[0]?.steps ?? [];
  if (!steps.length) return null;
  // Prefer the first actual turn/maneuver after depart, or the first step
  const candidate =
    steps.find((s) => s?.maneuver?.type && s.maneuver.type !== 'depart' && s.maneuver.type !== 'arrive') ??
    steps[0];
  if (!candidate) return null;
  const distanceMeters = Number(steps[0]?.distance ?? candidate?.distance ?? 0);
  return {
    instruction: formatOsrmStepInstruction({ ...candidate, distance: distanceMeters }),
    distanceMeters,
    roadName: candidate?.name || undefined,
  };
}

function extractGoogleNextManeuver(route: any): NextManeuver | null {
  const steps: any[] = route?.legs?.[0]?.steps ?? [];
  if (!steps.length) return null;
  const target = steps.length > 1 ? steps[1] : steps[0];
  const leadDist = Number(steps[0]?.distance?.value ?? target?.distance?.value ?? 0);
  const rawInstruction = stripHtml(target?.html_instructions ?? '');
  if (!rawInstruction) return null;
  const compact =
    leadDist > 0 && !rawInstruction.toLowerCase().includes(' in ')
      ? `${rawInstruction} in ${formatDistance(leadDist)}`
      : rawInstruction;
  return {
    instruction: compact.length > 68 ? `${compact.slice(0, 65)}...` : compact,
    distanceMeters: leadDist,
  };
}

function buildDirectFallback(points: LatLng[]): MultiRouteResult {
  const legs: RouteLeg[] = [];
  let totalDist = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const d = haversineDistance(
      points[i].latitude,
      points[i].longitude,
      points[i + 1].latitude,
      points[i + 1].longitude,
    );
    totalDist += d;
    legs.push({
      distanceMeters: d,
      durationSeconds: Math.round(d / 11.1), // ~40 km/h urban estimate
      startAddress: '',
      endAddress: '',
    });
  }
  const totalDur = legs.reduce((acc, l) => acc + l.durationSeconds, 0);
  return {
    source: 'direct',
    routes: [
      {
        id: 'route-direct-0',
        summary: 'Direct corridor',
        polylinePoints: points,
        distanceMeters: totalDist,
        durationSeconds: totalDur,
        deltaSeconds: 0,
        legs,
        nextManeuver: {
          instruction: `Head toward next stop (${formatDistance(legs[0]?.distanceMeters ?? totalDist)})`,
          distanceMeters: legs[0]?.distanceMeters ?? totalDist,
        },
        source: 'direct',
      },
    ],
  };
}

function normalizeRouteDeltas(routes: RouteOption[]): RouteOption[] {
  if (!routes.length) return [];
  const sorted = [...routes].sort((a, b) => a.durationSeconds - b.durationSeconds);
  const fastest = sorted[0].durationSeconds;
  return sorted.map((r, idx) => ({
    ...r,
    id: `route-${r.source}-${idx}`,
    deltaSeconds: Math.max(0, Math.round(r.durationSeconds - fastest)),
  }));
}

/* ── OSRM fetchers ──────────────────────────────────────────────────────────── */

async function fetchOsrmMultiStop(
  points: LatLng[],
  options: MultiRouteOptions = {},
): Promise<MultiRouteResult | null> {
  if (points.length < 2) return null;
  try {
    const coordStr = points.map((p) => `${p.longitude},${p.latitude}`).join(';');
    const wantAlts = options.alternatives !== false && points.length === 2;
    const excludeParts: string[] = [];
    if (options.avoidHighways) excludeParts.push('motorway');
    if (options.avoidTolls) excludeParts.push('toll');
    const excludeParam = excludeParts.length ? `&exclude=${excludeParts.join(',')}` : '';

    const url =
      `https://router.project-osrm.org/route/v1/driving/${coordStr}` +
      `?overview=full&geometries=polyline&steps=true&alternatives=${wantAlts ? 'true' : 'false'}${excludeParam}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    let res: Response;
    try {
      res = await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return null;

    const data = await res.json();
    if (data?.code !== 'Ok' || !Array.isArray(data?.routes) || !data.routes.length) return null;

    const parsed: RouteOption[] = data.routes.slice(0, 3).map((route: any, idx: number) => {
      const polylinePoints = decodePolyline(route.geometry ?? '');
      const distanceMeters = Number(route.distance ?? 0);
      const durationSeconds = Number(route.duration ?? 0);
      const legs: RouteLeg[] = Array.isArray(route.legs)
        ? route.legs.map((leg: any) => ({
            distanceMeters: Number(leg.distance ?? 0),
            durationSeconds: Number(leg.duration ?? 0),
            startAddress: '',
            endAddress: leg.summary || '',
          }))
        : [
            {
              distanceMeters,
              durationSeconds,
              startAddress: '',
              endAddress: '',
            },
          ];

      const summary =
        (route.legs ?? [])
          .map((l: any) => l?.summary)
          .filter(Boolean)
          .slice(0, 2)
          .join(' · ') || `Route ${idx + 1}`;

      return {
        id: `route-osrm-${idx}`,
        summary,
        polylinePoints,
        distanceMeters,
        durationSeconds,
        deltaSeconds: 0,
        legs,
        nextManeuver: extractOsrmNextManeuver(route),
        source: 'osrm',
      };
    });

    return {
      source: 'osrm',
      routes: normalizeRouteDeltas(parsed),
    };
  } catch (err) {
    console.warn('[DirectionsService] OSRM multi-stop error:', err);
    return null;
  }
}

async function fetchOsrmDirections(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): Promise<DirectionResult | null> {
  const multi = await fetchOsrmMultiStop(
    [
      { latitude: originLat, longitude: originLng },
      { latitude: destLat, longitude: destLng },
    ],
    { alternatives: false },
  );
  const first = multi?.routes[0];
  if (!first) return null;
  return {
    polylinePoints: first.polylinePoints,
    distanceMeters: first.distanceMeters,
    durationSeconds: first.durationSeconds,
    legs: first.legs,
  };
}

/* ── Google Directions multi-stop fetcher ───────────────────────────────────── */

async function fetchGoogleMultiStop(
  points: LatLng[],
  options: MultiRouteOptions = {},
): Promise<MultiRouteResult | null> {
  const apiKey = getApiKey();
  if (!apiKey || points.length < 2) return null;

  const origin = `${points[0].latitude},${points[0].longitude}`;
  const destination = `${points[points.length - 1].latitude},${points[points.length - 1].longitude}`;
  const mid = points.slice(1, -1);
  const waypointsParam = mid.length
    ? `&waypoints=${encodeURIComponent(mid.map((p) => `${p.latitude},${p.longitude}`).join('|'))}`
    : '';
  const avoidList: string[] = [];
  if (options.avoidHighways) avoidList.push('highways');
  if (options.avoidTolls) avoidList.push('tolls');
  const avoidParam = avoidList.length ? `&avoid=${avoidList.join('|')}` : '';
  const altsParam = options.alternatives !== false && mid.length === 0 ? '&alternatives=true' : '';

  const url =
    `https://maps.googleapis.com/maps/api/directions/json` +
    `?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}` +
    `${waypointsParam}${avoidParam}${altsParam}&mode=driving&key=${encodeURIComponent(apiKey)}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    let res: Response;
    try {
      res = await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    const data = await res.json();

    if (data.status === 'OK' && Array.isArray(data.routes) && data.routes.length) {
      const parsed: RouteOption[] = data.routes.slice(0, 3).map((route: any, idx: number) => {
        const polylinePoints = decodePolyline(route.overview_polyline?.points ?? '');
        const rawLegs: any[] = Array.isArray(route.legs) ? route.legs : [];
        const legs: RouteLeg[] = rawLegs.map((leg: any) => ({
          distanceMeters: leg.distance?.value ?? 0,
          durationSeconds: leg.duration?.value ?? 0,
          startAddress: leg.start_address ?? '',
          endAddress: leg.end_address ?? '',
        }));
        const distanceMeters = legs.reduce((acc, l) => acc + l.distanceMeters, 0);
        const durationSeconds = legs.reduce((acc, l) => acc + l.durationSeconds, 0);

        return {
          id: `route-google-${idx}`,
          summary: route.summary || `Route ${idx + 1}`,
          polylinePoints,
          distanceMeters,
          durationSeconds,
          deltaSeconds: 0,
          legs,
          nextManeuver: extractGoogleNextManeuver(route),
          source: 'google',
        };
      });

      return {
        source: 'google',
        routes: normalizeRouteDeltas(parsed),
      };
    }

    console.warn('[DirectionsService] Google Directions returned:', data.status, '— falling back to OSRM');
    return null;
  } catch (err) {
    console.warn('[DirectionsService] Google Directions fetch error, falling back to OSRM:', err);
    return null;
  }
}

/* ── Public API ─────────────────────────────────────────────────────────────── */

/**
 * Fetch primary + alternative routes across 2 or more stops.
 * Always returns at least a direct Haversine corridor if network routing fails.
 */
export async function fetchMultiStopDirections(
  points: LatLng[],
  options: MultiRouteOptions = { alternatives: true },
): Promise<MultiRouteResult> {
  if (points.length < 2) {
    return { routes: [], source: 'direct' };
  }

  const google = await fetchGoogleMultiStop(points, options);
  if (google && google.routes.length > 0) return google;

  const osrm = await fetchOsrmMultiStop(points, options);
  if (osrm && osrm.routes.length > 0) return osrm;

  return buildDirectFallback(points);
}

/**
 * Legacy point-to-point directions helper (used by RideTracking & LastMile).
 */
export async function fetchDirections(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): Promise<DirectionResult | null> {
  const apiKey = getApiKey();

  if (apiKey) {
    const origin = `${originLat},${originLng}`;
    const dest = `${destLat},${destLng}`;
    const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(dest)}&key=${apiKey}&mode=driving`;

    try {
      const res = await fetch(url);
      const data = await res.json();

      if (data.status === 'OK' && data.routes?.length) {
        const route = data.routes[0];
        const leg = route.legs?.[0];
        if (leg) {
          const polylinePoints = decodePolyline(route.overview_polyline?.points ?? '');
          return {
            polylinePoints,
            distanceMeters: leg.distance?.value ?? 0,
            durationSeconds: leg.duration?.value ?? 0,
            legs: [
              {
                distanceMeters: leg.distance?.value ?? 0,
                durationSeconds: leg.duration?.value ?? 0,
                startAddress: leg.start_address ?? '',
                endAddress: leg.end_address ?? '',
              },
            ],
          };
        }
      } else {
        console.warn('[DirectionsService] Google Directions returned:', data.status, '— falling back to OSRM');
      }
    } catch (err) {
      console.warn('[DirectionsService] Google Directions fetch error, falling back to OSRM:', err);
    }
  }

  return fetchOsrmDirections(originLat, originLng, destLat, destLng);
}

/**
 * Calculate straight-line distance between two coordinates in meters
 * using the Haversine formula. Used for arrival detection and offline fallback.
 */
export function haversineDistance(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000; // Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Format distance for display.
 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Format duration (seconds) for display (e.g. "12 min" or "1h 23m").
 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Format a positive route delta in seconds as an uppercase callout pill
 * matching the navigation UI (e.g. "20 MIN SLOWER", "5 MIN SLOWER").
 */
export function formatDeltaBadge(deltaSeconds: number): string {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds < 45) return 'SIMILAR ETA';
  const mins = Math.max(1, Math.round(deltaSeconds / 60));
  if (mins < 60) return `${mins} MIN SLOWER`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}H ${m}M SLOWER` : `${h}H SLOWER`;
}
