/**
 * Multi-Provider Real-World Flight Data Fetcher
 * ─────────────────────────────────────────────
 * Primary:  AeroDataBox (RapidAPI) — exact flight-date queries over HTTPS,
 *           accurate UTC times, gate/terminal/baggage belt, aircraft info.
 * Fallback: AviationStack — date- and route-matched (`limit=10`) via
 *           `selectBestFlightForTrip()`.
 *
 * Both providers normalize into the canonical `ProviderFlightPayload` shape
 * consumed by `buildNormalizedFlightRecord()` in `flightNormalizer.ts`.
 */

import { logger } from 'firebase-functions';
import {
  selectBestFlightForTrip,
  type ProviderFlightPayload,
} from './flightNormalizer';

export interface FlightFetchResult {
  payload: ProviderFlightPayload;
  provider: 'aerodatabox' | 'aviationstack';
}

export interface FlightMatchContext {
  departureTime?: string | null;
  depIata?: string | null;
  arrIata?: string | null;
}

function toFlightDateYmd(iso?: string | null): string {
  if (iso) {
    const ms = Date.parse(iso);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

function mapAeroDataBoxStatus(raw?: string | null): string {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (s.includes('cancel')) return 'cancelled';
  if (s.includes('divert')) return 'diverted';
  if (s.includes('arrived')) return 'arrived';
  if (s.includes('landed')) return 'landed';
  if (s.includes('enroute') || s.includes('en-route') || s.includes('approaching')) return 'active';
  if (s.includes('departed')) return 'departed';
  if (s.includes('boarding') || s.includes('gateopen')) return 'boarding';
  if (s.includes('delay')) return 'delayed';
  if (s.includes('expected') || s.includes('scheduled') || s.includes('checkin')) return 'scheduled';
  return 'unknown';
}

function computeDiffMinutes(scheduled?: string | null, revised?: string | null): number | null {
  if (!scheduled || !revised) return null;
  const sMs = Date.parse(scheduled);
  const rMs = Date.parse(revised);
  if (!Number.isFinite(sMs) || !Number.isFinite(rMs)) return null;
  const diff = Math.round((rMs - sMs) / 60_000);
  return diff > 0 ? diff : 0;
}

/**
 * Convert an AeroDataBox flight item into TICS's canonical `ProviderFlightPayload`.
 */
export function adaptAeroDataBoxFlight(item: any): ProviderFlightPayload {
  const dep = item?.departure ?? {};
  const arr = item?.arrival ?? {};

  const depScheduled = dep?.scheduledTime?.utc ?? dep?.scheduledTime?.local ?? null;
  const depEstimated = dep?.revisedTime?.utc ?? dep?.predictedTime?.utc ?? dep?.revisedTime?.local ?? null;
  const depActual = dep?.runwayTime?.utc ?? dep?.actualTime?.utc ?? null;

  const arrScheduled = arr?.scheduledTime?.utc ?? arr?.scheduledTime?.local ?? null;
  const arrEstimated = arr?.revisedTime?.utc ?? arr?.predictedTime?.utc ?? arr?.revisedTime?.local ?? null;
  const arrActual = arr?.runwayTime?.utc ?? arr?.actualTime?.utc ?? null;

  return {
    flight_date: depScheduled ? String(depScheduled).slice(0, 10) : null,
    flight_status: mapAeroDataBoxStatus(item?.status),
    airline: {
      name: item?.airline?.name ?? null,
      iata: item?.airline?.iata ?? null,
    },
    departure: {
      iata: dep?.airport?.iata ?? null,
      airport: dep?.airport?.name ?? null,
      timezone: dep?.airport?.timeZone ?? null,
      scheduled: depScheduled,
      estimated: depEstimated,
      actual: depActual,
      delay: computeDiffMinutes(depScheduled, depActual ?? depEstimated),
      terminal: dep?.terminal ?? null,
      gate: dep?.gate ?? null,
    },
    arrival: {
      iata: arr?.airport?.iata ?? null,
      airport: arr?.airport?.name ?? null,
      timezone: arr?.airport?.timeZone ?? null,
      scheduled: arrScheduled,
      estimated: arrEstimated,
      actual: arrActual,
      delay: computeDiffMinutes(arrScheduled, arrActual ?? arrEstimated),
      terminal: arr?.terminal ?? null,
      gate: arr?.gate ?? null,
      baggage: arr?.baggageBelt ?? null,
    },
    live: {
      updated: item?.lastUpdatedUtc ?? null,
      is_ground: item?.location?.groundSpeed?.kt != null ? Number(item.location.groundSpeed.kt) < 30 : null,
    },
  };
}

/**
 * Fetch exact-date real-world flight data from AeroDataBox (RapidAPI).
 */
export async function fetchAeroDataBoxFlight(
  apiKey: string,
  flightIata: string,
  matchContext?: FlightMatchContext,
): Promise<ProviderFlightPayload | null> {
  if (!apiKey) return null;

  const dateYmd = toFlightDateYmd(matchContext?.departureTime);
  const host = process.env.AERODATABOX_RAPIDAPI_HOST || 'aerodatabox.p.rapidapi.com';
  const url = `https://${host}/flights/number/${encodeURIComponent(flightIata)}/${encodeURIComponent(dateYmd)}?withAircraftImage=false&withLocation=true`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);

  try {
    const resp = await fetch(url, {
      headers: {
        'X-RapidAPI-Key': apiKey,
        'X-RapidAPI-Host': host,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (resp.status === 204 || resp.status === 404) {
      return null;
    }
    if (!resp.ok) {
      logger.warn(`[flightProviders] AeroDataBox ${resp.status} for ${flightIata} (${dateYmd})`);
      return null;
    }

    const json: any = await resp.json().catch(() => null);
    const items = Array.isArray(json) ? json : json ? [json] : [];
    if (!items.length) return null;

    const adapted = items.map(adaptAeroDataBoxFlight);
    return selectBestFlightForTrip(
      adapted,
      matchContext?.departureTime,
      matchContext?.depIata,
      matchContext?.arrIata,
    );
  } catch (err) {
    clearTimeout(timer);
    logger.warn(`[flightProviders] AeroDataBox fetch error for ${flightIata}:`, err);
    return null;
  }
}

/**
 * Fetch date- and route-matched flight data from AviationStack (`limit=10`).
 */
export async function fetchAviationStackFlight(
  apiKey: string,
  flightIata: string,
  matchContext?: FlightMatchContext,
): Promise<ProviderFlightPayload | null> {
  if (!apiKey) return null;

  const preferHttps = process.env.AVIATIONSTACK_USE_HTTPS !== 'false';
  const allowHttpFallback = process.env.AVIATIONSTACK_ALLOW_HTTP_FALLBACK === 'true';

  const attempt = async (
    scheme: 'https' | 'http',
  ): Promise<{ data: ProviderFlightPayload | null; httpsRestricted: boolean }> => {
    const url = `${scheme}://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(apiKey)}&flight_iata=${encodeURIComponent(flightIata)}&limit=10`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      const json: any = await resp.json().catch(() => null);
      if (json?.error?.code === 105 || json?.error?.type === 'https_access_restricted') {
        return { data: null, httpsRestricted: true };
      }
      if (!resp.ok || json?.error) {
        logger.warn(`[flightProviders] AviationStack ${resp.status} (${json?.error?.type ?? 'unknown'}) for ${flightIata}`);
        return { data: null, httpsRestricted: false };
      }
      const list = Array.isArray(json?.data) ? (json.data as ProviderFlightPayload[]) : [];
      const matched = selectBestFlightForTrip(
        list,
        matchContext?.departureTime,
        matchContext?.depIata,
        matchContext?.arrIata,
      );
      return { data: matched, httpsRestricted: false };
    } catch (e) {
      clearTimeout(timer);
      logger.warn(`[flightProviders] AviationStack ${scheme} fetch error for ${flightIata}`, e);
      return { data: null, httpsRestricted: false };
    }
  };

  if (preferHttps) {
    const httpsRes = await attempt('https');
    if (!httpsRes.httpsRestricted) return httpsRes.data;
    if (!allowHttpFallback) {
      logger.warn(
        `[flightProviders] AviationStack plan rejected HTTPS (code 105) for ${flightIata}. ` +
          'Configure AERODATABOX_API_KEY, upgrade AviationStack plan, or set AVIATIONSTACK_ALLOW_HTTP_FALLBACK=true.',
      );
      return null;
    }
    logger.warn(`[flightProviders] Falling back to HTTP for ${flightIata} (AVIATIONSTACK_ALLOW_HTTP_FALLBACK=true)`);
  }

  const httpRes = await attempt('http');
  return httpRes.data;
}

/**
 * Unified real-world flight lookup: AeroDataBox (primary) -> AviationStack (fallback).
 */
export async function fetchRealWorldFlight(options: {
  flightIata: string;
  aeroDataBoxKey?: string;
  aviationStackKey?: string;
  matchContext?: FlightMatchContext;
}): Promise<FlightFetchResult | null> {
  const { flightIata, aeroDataBoxKey, aviationStackKey, matchContext } = options;

  if (aeroDataBoxKey) {
    const adb = await fetchAeroDataBoxFlight(aeroDataBoxKey, flightIata, matchContext);
    if (adb) {
      return { payload: adb, provider: 'aerodatabox' };
    }
  }

  if (aviationStackKey) {
    const avs = await fetchAviationStackFlight(aviationStackKey, flightIata, matchContext);
    if (avs) {
      return { payload: avs, provider: 'aviationstack' };
    }
  }

  return null;
}
