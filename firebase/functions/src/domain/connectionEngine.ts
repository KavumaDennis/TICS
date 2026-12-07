/**
 * Connecting Flights & Layover Intelligence Engine (Pure Domain Logic)
 * ────────────────────────────────────────────────────────────────────
 * Zero Firebase side effects so it can be unit-tested deterministically
 * and shared across flight monitoring, alerts, and UI risk assessment.
 *
 * Concepts modeled:
 *  - Multi-leg / connecting itineraries (2+ flight segments)
 *  - Layover (< 24h) vs. Stopover (>= 24h)
 *  - Minimum Connection Time (MCT) by domestic/international, terminal change,
 *    and airport change (self-transfer)
 *  - Live connection risk: comfortable | tight | critical | missed | stopover
 *  - Active leg selection for top-level backward-compatible monitoring fields
 */

import type { NormalizedFlightStatus, LegacyFlightStatus } from './flightNormalizer';

export interface AirportRef {
  airportCode: string;
  airportName?: string;
  city?: string;
  countryCode?: string;
  icao?: string;
  latitude?: number;
  longitude?: number;
}

export interface FlightLeg {
  legIndex: number;
  from: string;
  to: string;
  departureAirport?: AirportRef;
  arrivalAirport?: AirportRef;
  departureTime: string; // ISO
  arrivalTime: string;   // ISO
  flightNumber?: string | null;
  airline?: string | null;
  terminal?: string | null;
  arrivalTerminal?: string | null;
  gate?: string | null;
  arrivalGate?: string | null;
}

export interface LegMonitoringRecord {
  legIndex: number;
  flightNumber: string | null;
  airline: string | null;
  departureAirport: string | null;
  arrivalAirport: string | null;
  departureTimezone?: string | null;
  arrivalTimezone?: string | null;
  scheduledDeparture: string | null;
  estimatedDeparture: string | null;
  actualDeparture: string | null;
  scheduledArrival: string | null;
  estimatedArrival: string | null;
  actualArrival: string | null;
  calculatedArrivalPrediction?: string | null;
  arrivalEstimateSource?: string | null;
  arrivalConfidence?: string | null;
  gate: string | null;
  terminal: string | null;
  arrivalGate: string | null;
  arrivalTerminal: string | null;
  baggage?: string | null;
  delayMinutes: number | null;
  normalizedStatus: NormalizedFlightStatus;
  status: LegacyFlightStatus;
  rawProviderStatus?: string | null;
  provider?: string | null;
  providerUpdatedAt?: string | null;
  lastSyncedAt?: string | null;
}

export type ConnectionRiskStatus =
  | 'comfortable'
  | 'tight'
  | 'critical'
  | 'missed'
  | 'stopover'
  | 'unknown';

export type OverallConnectionRisk =
  | 'none'
  | 'low'
  | 'tight'
  | 'critical'
  | 'missed';

export interface ConnectionAssessment {
  connectionIndex: number; // 0 = between leg 0 and leg 1
  fromLegIndex: number;
  toLegIndex: number;
  fromFlightNumber: string | null;
  toFlightNumber: string | null;
  hubAirportCode: string | null;
  hubAirportName: string | null;
  nextDepartureAirportCode: string | null;
  isAirportChange: boolean;
  isTerminalChange: boolean;
  isInternationalTransfer: boolean;
  arrivalTerminal: string | null;
  departureTerminal: string | null;
  scheduledLayoverMinutes: number | null;
  effectiveLayoverMinutes: number | null;
  bufferLostMinutes: number;
  minimumConnectionMinutes: number;
  isStopover: boolean; // >= 24h
  status: ConnectionRiskStatus;
  reason: string;
}

export interface TripConnectionSummary {
  isMultiLeg: boolean;
  legCount: number;
  stopCount: number;
  stopAirportCodes: string[];
  activeLegIndex: number;
  overallRisk: OverallConnectionRisk;
  connections: ConnectionAssessment[];
}

const STOPOVER_THRESHOLD_MIN = 24 * 60; // 1440 min (24 hours)
const MISSED_CUTOFF_MIN = 15;           // < 15 min remaining -> gate closed / missed

function parseIsoMs(value?: string | null): number | null {
  if (!value || typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function extractAirportCode(raw?: string | null, ref?: AirportRef | null): string | null {
  if (ref?.airportCode && /^[A-Za-z]{3}$/.test(ref.airportCode.trim())) {
    return ref.airportCode.trim().toUpperCase();
  }
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const paren = trimmed.match(/\(([A-Za-z]{3})\)/);
  if (paren) return paren[1].toUpperCase();
  const leading = trimmed.match(/^([A-Za-z]{3})\b/);
  if (leading) return leading[1].toUpperCase();
  return null;
}

function normalizeTerminal(t?: string | null): string | null {
  if (!t || typeof t !== 'string') return null;
  const clean = t.trim().toUpperCase().replace(/^TERMINAL\s*/i, '').replace(/^T(?=\d)/i, '');
  return clean.length > 0 ? clean : null;
}

/**
 * Compute Minimum Connection Time (MCT) in minutes based on transfer characteristics.
 */
export function computeMinimumConnectionMinutes(params: {
  isAirportChange: boolean;
  isInternationalTransfer: boolean;
  isTerminalChange: boolean;
}): number {
  if (params.isAirportChange) return 180;
  if (params.isInternationalTransfer) {
    return params.isTerminalChange ? 90 : 75;
  }
  return params.isTerminalChange ? 60 : 45;
}

/**
 * Resolve the best available arrival timestamp for a leg (live > estimated > calculated > scheduled).
 */
export function resolveEffectiveArrivalIso(
  leg: FlightLeg,
  mon?: LegMonitoringRecord | null,
): string | null {
  return (
    mon?.actualArrival ||
    mon?.estimatedArrival ||
    mon?.calculatedArrivalPrediction ||
    mon?.scheduledArrival ||
    leg.arrivalTime ||
    null
  );
}

/**
 * Resolve the best available departure timestamp for a leg (live > estimated > scheduled).
 */
export function resolveEffectiveDepartureIso(
  leg: FlightLeg,
  mon?: LegMonitoringRecord | null,
): string | null {
  return (
    mon?.actualDeparture ||
    mon?.estimatedDeparture ||
    mon?.scheduledDeparture ||
    leg.departureTime ||
    null
  );
}

/**
 * Build a normalized FlightLeg[] array from any trip (legacy single-leg or multi-leg).
 */
export function normalizeTripLegs(trip: {
  from: string;
  to: string;
  departureTime: string;
  arrivalTime: string;
  flightNumber?: string | null;
  airline?: string | null;
  departureAirport?: AirportRef;
  destinationAirport?: AirportRef;
  legs?: FlightLeg[] | null;
}): FlightLeg[] {
  if (Array.isArray(trip.legs) && trip.legs.length > 0) {
    return trip.legs.map((leg, idx) => ({
      ...leg,
      legIndex: idx,
      flightNumber: leg.flightNumber ? leg.flightNumber.replace(/\s+/g, '').toUpperCase() : null,
      airline: leg.airline ?? null,
    }));
  }

  return [
    {
      legIndex: 0,
      from: trip.from,
      to: trip.to,
      departureAirport: trip.departureAirport,
      arrivalAirport: trip.destinationAirport,
      departureTime: trip.departureTime,
      arrivalTime: trip.arrivalTime,
      flightNumber: trip.flightNumber ? trip.flightNumber.replace(/\s+/g, '').toUpperCase() : null,
      airline: trip.airline ?? null,
    },
  ];
}

/**
 * Determine which leg is currently active (for top-level monitoring compatibility).
 * Picks the first leg that has not yet landed/arrived, or the last leg if all are completed.
 */
export function selectActiveLegIndex(
  legs: FlightLeg[],
  legMonitoring?: Array<LegMonitoringRecord | null | undefined>,
  nowMs: number = Date.now(),
): number {
  if (legs.length <= 1) return 0;

  for (let i = 0; i < legs.length; i++) {
    const mon = legMonitoring?.[i];
    if (mon) {
      if (mon.normalizedStatus === 'landed' || mon.normalizedStatus === 'arrived') {
        continue;
      }
      return i;
    }

    const arrMs = parseIsoMs(legs[i].arrivalTime);
    // If arrival is still in the future (or within 30 min buffer), consider this leg active
    if (arrMs === null || arrMs + 30 * 60_000 > nowMs) {
      return i;
    }
  }

  return legs.length - 1;
}

/**
 * Assess every connection (transfer) between consecutive legs of a trip.
 */
export function assessTripConnections(
  legs: FlightLeg[],
  legMonitoring?: Array<LegMonitoringRecord | null | undefined>,
  nowMs: number = Date.now(),
): TripConnectionSummary {
  const legCount = legs.length;
  const isMultiLeg = legCount > 1;
  const activeLegIndex = selectActiveLegIndex(legs, legMonitoring, nowMs);

  if (!isMultiLeg) {
    return {
      isMultiLeg: false,
      legCount,
      stopCount: 0,
      stopAirportCodes: [],
      activeLegIndex: 0,
      overallRisk: 'none',
      connections: [],
    };
  }

  const connections: ConnectionAssessment[] = [];
  const stopAirportCodes: string[] = [];

  for (let i = 0; i < legCount - 1; i++) {
    const prevLeg = legs[i];
    const nextLeg = legs[i + 1];
    const prevMon = legMonitoring?.[i] ?? null;
    const nextMon = legMonitoring?.[i + 1] ?? null;

    const hubCode = extractAirportCode(prevMon?.arrivalAirport ?? prevLeg.to, prevLeg.arrivalAirport);
    const nextDepCode = extractAirportCode(nextMon?.departureAirport ?? nextLeg.from, nextLeg.departureAirport);
    if (hubCode) stopAirportCodes.push(hubCode);

    const isAirportChange = Boolean(hubCode && nextDepCode && hubCode !== nextDepCode);

    const arrTerminalRaw = prevMon?.arrivalTerminal ?? prevLeg.arrivalTerminal ?? null;
    const depTerminalRaw = nextMon?.terminal ?? nextLeg.terminal ?? null;
    const normArrT = normalizeTerminal(arrTerminalRaw);
    const normDepT = normalizeTerminal(depTerminalRaw);
    const isTerminalChange = !isAirportChange && Boolean(normArrT && normDepT && normArrT !== normDepT);

    // International transfer if either leg crosses a country border (when country codes are available)
    const prevOrigCountry = prevLeg.departureAirport?.countryCode?.toUpperCase() ?? null;
    const hubCountry = prevLeg.arrivalAirport?.countryCode?.toUpperCase()
      ?? nextLeg.departureAirport?.countryCode?.toUpperCase()
      ?? null;
    const nextDestCountry = nextLeg.arrivalAirport?.countryCode?.toUpperCase() ?? null;
    const isInternationalTransfer = Boolean(
      (prevOrigCountry && hubCountry && prevOrigCountry !== hubCountry) ||
      (hubCountry && nextDestCountry && hubCountry !== nextDestCountry) ||
      (prevOrigCountry && nextDestCountry && prevOrigCountry !== nextDestCountry),
    );

    const mct = computeMinimumConnectionMinutes({
      isAirportChange,
      isInternationalTransfer,
      isTerminalChange,
    });

    const schedArrMs = parseIsoMs(prevMon?.scheduledArrival ?? prevLeg.arrivalTime);
    const schedDepMs = parseIsoMs(nextMon?.scheduledDeparture ?? nextLeg.departureTime);
    const scheduledLayoverMinutes =
      schedArrMs !== null && schedDepMs !== null
        ? Math.round((schedDepMs - schedArrMs) / 60_000)
        : null;

    const effArrMs = parseIsoMs(resolveEffectiveArrivalIso(prevLeg, prevMon));
    const effDepMs = parseIsoMs(resolveEffectiveDepartureIso(nextLeg, nextMon));
    const effectiveLayoverMinutes =
      effArrMs !== null && effDepMs !== null
        ? Math.round((effDepMs - effArrMs) / 60_000)
        : scheduledLayoverMinutes;

    const bufferLostMinutes =
      scheduledLayoverMinutes !== null && effectiveLayoverMinutes !== null
        ? Math.max(0, scheduledLayoverMinutes - effectiveLayoverMinutes)
        : 0;

    const isStopover = (effectiveLayoverMinutes ?? scheduledLayoverMinutes ?? 0) >= STOPOVER_THRESHOLD_MIN;

    const prevCanceled = prevMon?.normalizedStatus === 'cancelled' || prevMon?.status === 'canceled';
    const nextCanceled = nextMon?.normalizedStatus === 'cancelled' || nextMon?.status === 'canceled';
    const prevDiverted = prevMon?.normalizedStatus === 'diverted';

    let status: ConnectionRiskStatus;
    let reason: string;

    if (prevCanceled) {
      status = 'missed';
      reason = `Inbound flight ${prevLeg.flightNumber ?? `Leg ${i + 1}`} is canceled, breaking your onward connection.`;
    } else if (prevDiverted) {
      status = 'missed';
      reason = `Inbound flight ${prevLeg.flightNumber ?? `Leg ${i + 1}`} has been diverted and will miss the connection in ${hubCode ?? 'your transfer hub'}.`;
    } else if (nextCanceled) {
      status = 'missed';
      reason = `Connecting flight ${nextLeg.flightNumber ?? `Leg ${i + 2}`} is canceled. Rebooking is required.`;
    } else if (effectiveLayoverMinutes === null) {
      status = 'unknown';
      reason = 'Connection timing unavailable until flight times are confirmed.';
    } else if (effectiveLayoverMinutes < MISSED_CUTOFF_MIN) {
      status = 'missed';
      reason =
        effectiveLayoverMinutes <= 0
          ? `Inbound arrival is after ${nextLeg.flightNumber ?? `Leg ${i + 2}`} departs (${Math.abs(effectiveLayoverMinutes)}m past departure).`
          : `Only ${effectiveLayoverMinutes}m left before ${nextLeg.flightNumber ?? `Leg ${i + 2}`} departs — boarding gate will be closed.`;
    } else if (effectiveLayoverMinutes < mct) {
      status = 'critical';
      const extra = isAirportChange
        ? ' including airport transfer'
        : isTerminalChange
          ? ` with terminal change (T${normArrT} → T${normDepT})`
          : '';
      reason = `Only ${effectiveLayoverMinutes}m to connect in ${hubCode ?? 'hub'} (minimum recommended ${mct}m${extra}).`;
    } else if (isStopover) {
      status = 'stopover';
      const hrs = Math.round(effectiveLayoverMinutes / 60);
      reason = `${hrs}h stopover in ${hubCode ?? prevLeg.to}.`;
    } else if (effectiveLayoverMinutes < mct + 30) {
      status = 'tight';
      reason = `Tight ${effectiveLayoverMinutes}m connection in ${hubCode ?? 'hub'}${isTerminalChange ? ` (Terminal ${normArrT} → ${normDepT})` : ''}. Proceed directly to your gate.`;
    } else {
      status = 'comfortable';
      reason = `${effectiveLayoverMinutes}m layover in ${hubCode ?? 'hub'}${isTerminalChange ? ` (Terminal ${normArrT} → ${normDepT})` : ''} — comfortable transfer window.`;
    }

    connections.push({
      connectionIndex: i,
      fromLegIndex: i,
      toLegIndex: i + 1,
      fromFlightNumber: prevMon?.flightNumber ?? prevLeg.flightNumber ?? null,
      toFlightNumber: nextMon?.flightNumber ?? nextLeg.flightNumber ?? null,
      hubAirportCode: hubCode,
      hubAirportName: prevLeg.arrivalAirport?.airportName ?? prevLeg.to ?? null,
      nextDepartureAirportCode: nextDepCode,
      isAirportChange,
      isTerminalChange,
      isInternationalTransfer,
      arrivalTerminal: arrTerminalRaw,
      departureTerminal: depTerminalRaw,
      scheduledLayoverMinutes,
      effectiveLayoverMinutes,
      bufferLostMinutes,
      minimumConnectionMinutes: mct,
      isStopover,
      status,
      reason,
    });
  }

  let overallRisk: OverallConnectionRisk = 'low';
  if (connections.some((c) => c.status === 'missed')) {
    overallRisk = 'missed';
  } else if (connections.some((c) => c.status === 'critical')) {
    overallRisk = 'critical';
  } else if (connections.some((c) => c.status === 'tight')) {
    overallRisk = 'tight';
  }

  return {
    isMultiLeg: true,
    legCount,
    stopCount: legCount - 1,
    stopAirportCodes,
    activeLegIndex,
    overallRisk,
    connections,
  };
}
