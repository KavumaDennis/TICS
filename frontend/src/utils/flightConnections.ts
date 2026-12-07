/**
 * Connecting Flights & Layover Intelligence (Frontend Mirror)
 * ───────────────────────────────────────────────────────────
 * Mirrors `firebase/functions/src/domain/connectionEngine.ts` so the mobile app
 * can compute layover durations, Minimum Connection Times (MCT), and live
 * missed-connection risks both during trip creation and in monitoring screens.
 */

import type { AirportData, FlightLeg, Trip } from '@/src/store/tripStore';
import type { FlightMonitoring, LegMonitoring } from '@/src/store/flightMonitoringStore';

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
  connectionIndex: number;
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
  isStopover: boolean;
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

const STOPOVER_THRESHOLD_MIN = 24 * 60;
const MISSED_CUTOFF_MIN = 15;

function parseIsoMs(value?: string | null): number | null {
  if (!value || typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function extractAirportCode(raw?: string | null, ref?: Partial<AirportData> | null): string | null {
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

export function formatLayoverDuration(mins: number | null | undefined): string {
  if (mins == null || !Number.isFinite(mins)) return '—';
  if (mins < 0) return `-${formatLayoverDuration(Math.abs(mins))}`;
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const rem = Math.round(mins % 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours === 0) return `${rem}m`;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

export function connectionStatusColor(status: ConnectionRiskStatus): string {
  switch (status) {
    case 'missed':
      return '#EF4444';
    case 'critical':
      return '#F97316';
    case 'tight':
      return '#F59E0B';
    case 'stopover':
      return '#38BDF8';
    case 'comfortable':
      return '#22C55E';
    default:
      return '#94A3B8';
  }
}

export function connectionStatusLabel(status: ConnectionRiskStatus): string {
  switch (status) {
    case 'missed':
      return 'Missed Connection';
    case 'critical':
      return 'Critical';
    case 'tight':
      return 'Tight Transfer';
    case 'stopover':
      return 'Stopover';
    case 'comfortable':
      return 'Comfortable';
    default:
      return 'Pending';
  }
}

export function overallRiskDisplay(risk: OverallConnectionRisk): { label: string; color: string } {
  switch (risk) {
    case 'missed':
      return { label: 'Missed Connection', color: '#EF4444' };
    case 'critical':
      return { label: 'Critical', color: '#F97316' };
    case 'tight':
      return { label: 'Tight', color: '#F59E0B' };
    case 'low':
      return { label: 'Low', color: '#22C55E' };
    default:
      return { label: 'None (Direct)', color: '#22C55E' };
  }
}

/**
 * Normalize any trip (legacy single-leg or multi-leg) into a FlightLeg[] array.
 */
export function normalizeTripLegs(trip?: Partial<Trip> | null): FlightLeg[] {
  if (!trip) return [];
  if (Array.isArray(trip.legs) && trip.legs.length > 0) {
    return trip.legs.map((leg, idx) => ({
      ...leg,
      legIndex: idx,
      flightNumber: leg.flightNumber ? leg.flightNumber.replace(/\s+/g, '').toUpperCase() : null,
      airline: leg.airline ?? null,
    }));
  }
  if (!trip.from && !trip.to) return [];
  return [
    {
      legIndex: 0,
      from: trip.from ?? '',
      to: trip.to ?? '',
      departureAirport: trip.departureAirport,
      arrivalAirport: trip.destinationAirport,
      departureTime: trip.departureTime ?? '',
      arrivalTime: trip.arrivalTime ?? '',
      flightNumber: trip.flightNumber ? trip.flightNumber.replace(/\s+/g, '').toUpperCase() : null,
      airline: trip.airline ?? null,
    },
  ];
}

/**
 * Human-readable stop summary for TripCard / headers (e.g. "1 stop · NBO" or "2 stops · NBO, DXB").
 */
export function getStopSummaryBadge(trip?: Partial<Trip> | null): string | null {
  const legs = normalizeTripLegs(trip);
  if (legs.length <= 1) return null;
  const stops = legs.slice(0, -1).map((l) => extractAirportCode(l.to, l.arrivalAirport) || l.to).filter(Boolean);
  const count = legs.length - 1;
  const stopWord = count === 1 ? '1 stop' : `${count} stops`;
  return stops.length > 0 ? `${stopWord} · ${stops.join(', ')}` : stopWord;
}

export function selectActiveLegIndex(
  legs: FlightLeg[],
  legMonitoring?: Array<LegMonitoring | null | undefined>,
  nowMs: number = Date.now(),
): number {
  if (legs.length <= 1) return 0;
  for (let i = 0; i < legs.length; i++) {
    const mon = legMonitoring?.[i];
    if (mon) {
      if (mon.normalizedStatus === 'landed' || mon.normalizedStatus === 'arrived') continue;
      return i;
    }
    const arrMs = parseIsoMs(legs[i].arrivalTime);
    if (arrMs === null || arrMs + 30 * 60_000 > nowMs) return i;
  }
  return legs.length - 1;
}

export function assessTripConnections(
  trip?: Partial<Trip> | null,
  monitoring?: FlightMonitoring | null,
  nowMs: number = Date.now(),
): TripConnectionSummary {
  const legs = normalizeTripLegs(trip);
  const legMonitoring = monitoring?.legs ?? undefined;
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

    const effArrIso =
      prevMon?.actualArrival ||
      prevMon?.estimatedArrival ||
      prevMon?.calculatedArrivalPrediction ||
      prevMon?.scheduledArrival ||
      prevLeg.arrivalTime ||
      null;
    const effDepIso =
      nextMon?.actualDeparture ||
      nextMon?.estimatedDeparture ||
      nextMon?.scheduledDeparture ||
      nextLeg.departureTime ||
      null;

    const effArrMs = parseIsoMs(effArrIso);
    const effDepMs = parseIsoMs(effDepIso);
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
      reason = `${formatLayoverDuration(effectiveLayoverMinutes)} layover in ${hubCode ?? 'hub'}${isTerminalChange ? ` (Terminal ${normArrT} → ${normDepT})` : ''} — comfortable transfer window.`;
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
