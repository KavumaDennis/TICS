/**
 * Canonical Flight Status Normalization, Arrival Estimation & Change Detection.
 *
 * Pure domain logic — zero Firebase side effects so it can be unit-tested
 * deterministically and shared across monitoring cycles, alerts, and AI context.
 */

export type NormalizedFlightStatus =
  | 'scheduled'
  | 'boarding'
  | 'departed'
  | 'in_flight'
  | 'delayed'
  | 'landed'
  | 'arrived'
  | 'cancelled'
  | 'diverted'
  | 'unknown';

export type LegacyFlightStatus = 'scheduled' | 'active' | 'landed' | 'canceled' | 'unknown';

export interface ProviderFlightPayload {
  flight_date?: string | null;
  flight_status?: string | null;
  airline?: { name?: string | null; iata?: string | null } | null;
  departure?: {
    iata?: string | null;
    airport?: string | null;
    timezone?: string | null;
    scheduled?: string | null;
    estimated?: string | null;
    actual?: string | null;
    delay?: number | null;
    terminal?: string | null;
    gate?: string | null;
  } | null;
  arrival?: {
    iata?: string | null;
    airport?: string | null;
    timezone?: string | null;
    scheduled?: string | null;
    estimated?: string | null;
    actual?: string | null;
    delay?: number | null;
    terminal?: string | null;
    gate?: string | null;
    baggage?: string | null;
  } | null;
  live?: {
    updated?: string | null;
    is_ground?: boolean | null;
  } | null;
}

export interface ArrivalEstimate {
  scheduledArrival: string | null;
  providerEstimatedArrival: string | null;
  actualArrival: string | null;
  calculatedArrivalPrediction: string | null;
  effectiveArrival: string | null;
  source: 'actual' | 'provider_estimated' | 'calculated' | 'scheduled' | 'unavailable';
  confidence: 'high' | 'medium' | 'low' | 'none';
  uncertaintyMinutes: number | null;
}

export interface NormalizedFlightRecord {
  flightNumber: string;
  airline: string | null;
  departureAirport: string | null;
  arrivalAirport: string | null;
  departureTimezone: string | null;
  arrivalTimezone: string | null;
  scheduledDeparture: string | null;
  estimatedDeparture: string | null;
  actualDeparture: string | null;
  scheduledArrival: string | null;
  estimatedArrival: string | null;
  actualArrival: string | null;
  calculatedArrivalPrediction: string | null;
  arrivalEstimateSource: ArrivalEstimate['source'];
  arrivalConfidence: ArrivalEstimate['confidence'];
  gate: string | null;
  terminal: string | null;
  arrivalGate: string | null;
  arrivalTerminal: string | null;
  baggage: string | null;
  delayMinutes: number | null;
  normalizedStatus: NormalizedFlightStatus;
  /** Legacy compatibility status consumed by existing mobile & web screens */
  status: LegacyFlightStatus;
  rawProviderStatus: string | null;
  providerUpdatedAt: string | null;
  lastSyncedAt: string;
}

export interface FlightChangeResult {
  changed: boolean;
  reasons: string[];
  gateChanged: boolean;
  terminalChanged: boolean;
  statusChanged: boolean;
  delayIncreased: boolean;
  etaShifted: boolean;
}

function parseIsoMs(value?: string | null): number | null {
  if (!value || typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Normalize an AviationStack (or similar provider) flight status into TICS's
 * 10-state canonical taxonomy without inventing status when fields are missing.
 */
export function normalizeFlightStatus(payload: ProviderFlightPayload | null | undefined): {
  normalizedStatus: NormalizedFlightStatus;
  legacyStatus: LegacyFlightStatus;
  rawProviderStatus: string | null;
} {
  const raw = typeof payload?.flight_status === 'string' && payload.flight_status.trim()
    ? payload.flight_status.trim().toLowerCase()
    : null;

  if (!raw) {
    return { normalizedStatus: 'unknown', legacyStatus: 'unknown', rawProviderStatus: null };
  }

  const depDelay = typeof payload?.departure?.delay === 'number' ? payload.departure.delay : null;
  const arrDelay = typeof payload?.arrival?.delay === 'number' ? payload.arrival.delay : null;
  const effectiveDelay = Math.max(depDelay ?? 0, arrDelay ?? 0);
  const hasActualDeparture = Boolean(parseIsoMs(payload?.departure?.actual));
  const hasActualArrival = Boolean(parseIsoMs(payload?.arrival?.actual));
  const hasArrivalGate = Boolean(payload?.arrival?.gate && payload.arrival.gate.trim());
  const isOnGround = payload?.live?.is_ground === true;

  let normalizedStatus: NormalizedFlightStatus;

  if (raw === 'cancelled' || raw === 'canceled') {
    normalizedStatus = 'cancelled';
  } else if (raw === 'diverted') {
    normalizedStatus = 'diverted';
  } else if (raw === 'landed') {
    // Distinguish runway landing from confirmed gate arrival where provider info permits.
    normalizedStatus = hasActualArrival && (hasArrivalGate || isOnGround) ? 'arrived' : 'landed';
  } else if (raw === 'arrived') {
    normalizedStatus = 'arrived';
  } else if (raw === 'boarding') {
    normalizedStatus = 'boarding';
  } else if (raw === 'departed') {
    normalizedStatus = 'departed';
  } else if (raw === 'active' || raw === 'en-route' || raw === 'in_flight') {
    normalizedStatus = hasActualDeparture ? 'in_flight' : 'departed';
  } else if (raw === 'delayed') {
    normalizedStatus = 'delayed';
  } else if (raw === 'scheduled') {
    normalizedStatus = effectiveDelay >= 15 ? 'delayed' : 'scheduled';
  } else {
    normalizedStatus = 'unknown';
  }

  return {
    normalizedStatus,
    legacyStatus: toLegacyFlightStatus(normalizedStatus),
    rawProviderStatus: raw,
  };
}

export function toLegacyFlightStatus(status: NormalizedFlightStatus): LegacyFlightStatus {
  switch (status) {
    case 'cancelled':
      return 'canceled';
    case 'landed':
    case 'arrived':
      return 'landed';
    case 'departed':
    case 'in_flight':
    case 'boarding':
      return 'active';
    case 'scheduled':
    case 'delayed':
      return 'scheduled';
    case 'diverted':
    case 'unknown':
    default:
      return 'unknown';
  }
}

/**
 * Compute transparent arrival estimates separating scheduled, provider-estimated,
 * actual, and independently calculated arrival times. Never manufactures precise
 * predictions when required inputs are absent.
 */
export function computeArrivalEstimate(
  payload: ProviderFlightPayload | null | undefined,
  fallbackScheduledDeparture?: string | null,
  fallbackScheduledArrival?: string | null,
): ArrivalEstimate {
  const scheduledDep = payload?.departure?.scheduled ?? fallbackScheduledDeparture ?? null;
  const scheduledArr = payload?.arrival?.scheduled ?? fallbackScheduledArrival ?? null;
  const providerEstArr = payload?.arrival?.estimated ?? null;
  const actualArr = payload?.arrival?.actual ?? null;
  const actualDep = payload?.departure?.actual ?? null;

  const schedDepMs = parseIsoMs(scheduledDep);
  const schedArrMs = parseIsoMs(scheduledArr);
  const actDepMs = parseIsoMs(actualDep);
  const provEstMs = parseIsoMs(providerEstArr);
  const actArrMs = parseIsoMs(actualArr);
  const depDelay = typeof payload?.departure?.delay === 'number' && payload.departure.delay > 0
    ? payload.departure.delay
    : null;

  // Independent calculated prediction: only computed when we have a reliable scheduled block
  // duration AND either actual departure or verified positive departure delay.
  let calculatedArr: string | null = null;
  if (schedDepMs !== null && schedArrMs !== null && schedArrMs > schedDepMs) {
    const blockDurationMs = schedArrMs - schedDepMs;
    if (actDepMs !== null) {
      calculatedArr = new Date(actDepMs + blockDurationMs).toISOString();
    } else if (depDelay !== null) {
      calculatedArr = new Date(schedArrMs + depDelay * 60_000).toISOString();
    }
  }

  if (actArrMs !== null) {
    return {
      scheduledArrival: scheduledArr,
      providerEstimatedArrival: providerEstArr,
      actualArrival: actualArr,
      calculatedArrivalPrediction: calculatedArr,
      effectiveArrival: actualArr,
      source: 'actual',
      confidence: 'high',
      uncertaintyMinutes: 0,
    };
  }

  if (provEstMs !== null) {
    return {
      scheduledArrival: scheduledArr,
      providerEstimatedArrival: providerEstArr,
      actualArrival: null,
      calculatedArrivalPrediction: calculatedArr,
      effectiveArrival: providerEstArr,
      source: 'provider_estimated',
      confidence: actDepMs !== null ? 'high' : 'medium',
      uncertaintyMinutes: actDepMs !== null ? 10 : 20,
    };
  }

  if (calculatedArr !== null) {
    return {
      scheduledArrival: scheduledArr,
      providerEstimatedArrival: null,
      actualArrival: null,
      calculatedArrivalPrediction: calculatedArr,
      effectiveArrival: calculatedArr,
      source: 'calculated',
      confidence: actDepMs !== null ? 'medium' : 'low',
      uncertaintyMinutes: actDepMs !== null ? 15 : 30,
    };
  }

  if (schedArrMs !== null) {
    return {
      scheduledArrival: scheduledArr,
      providerEstimatedArrival: null,
      actualArrival: null,
      calculatedArrivalPrediction: null,
      effectiveArrival: scheduledArr,
      source: 'scheduled',
      confidence: 'low',
      uncertaintyMinutes: 30,
    };
  }

  return {
    scheduledArrival: null,
    providerEstimatedArrival: null,
    actualArrival: null,
    calculatedArrivalPrediction: null,
    effectiveArrival: null,
    source: 'unavailable',
    confidence: 'none',
    uncertaintyMinutes: null,
  };
}

export function buildNormalizedFlightRecord(
  flightNumber: string,
  payload: ProviderFlightPayload,
  fallbackAirline?: string | null,
  fallbackScheduledDeparture?: string | null,
  fallbackScheduledArrival?: string | null,
  nowIso: string = new Date().toISOString(),
): NormalizedFlightRecord {
  const { normalizedStatus, legacyStatus, rawProviderStatus } = normalizeFlightStatus(payload);
  const estimate = computeArrivalEstimate(payload, fallbackScheduledDeparture, fallbackScheduledArrival);

  const depDelay = typeof payload?.departure?.delay === 'number' ? payload.departure.delay : null;
  const arrDelay = typeof payload?.arrival?.delay === 'number' ? payload.arrival.delay : null;
  let delayMinutes: number | null =
    depDelay !== null && arrDelay !== null
      ? Math.max(depDelay, arrDelay)
      : depDelay !== null
        ? depDelay
        : arrDelay;

  // Fallback: when AviationStack leaves delay=null but provides estimated vs scheduled times,
  // compute real delay in minutes rather than reporting null/0.
  if (delayMinutes === null) {
    const schedArrMs = parseIsoMs(payload?.arrival?.scheduled);
    const estArrMs = parseIsoMs(payload?.arrival?.estimated ?? payload?.arrival?.actual);
    const schedDepMs = parseIsoMs(payload?.departure?.scheduled);
    const estDepMs = parseIsoMs(payload?.departure?.estimated ?? payload?.departure?.actual);
    const computedArr = schedArrMs !== null && estArrMs !== null ? Math.round((estArrMs - schedArrMs) / 60_000) : null;
    const computedDep = schedDepMs !== null && estDepMs !== null ? Math.round((estDepMs - schedDepMs) / 60_000) : null;
    const bestComputed = Math.max(computedArr ?? 0, computedDep ?? 0);
    if (bestComputed >= 5) {
      delayMinutes = bestComputed;
    }
  }

  return {
    flightNumber,
    airline: payload?.airline?.name ?? fallbackAirline ?? null,
    departureAirport: payload?.departure?.iata ?? payload?.departure?.airport ?? null,
    arrivalAirport: payload?.arrival?.iata ?? payload?.arrival?.airport ?? null,
    departureTimezone: payload?.departure?.timezone ?? null,
    arrivalTimezone: payload?.arrival?.timezone ?? null,
    scheduledDeparture: payload?.departure?.scheduled ?? fallbackScheduledDeparture ?? null,
    estimatedDeparture: payload?.departure?.estimated ?? null,
    actualDeparture: payload?.departure?.actual ?? null,
    scheduledArrival: estimate.scheduledArrival,
    estimatedArrival: estimate.providerEstimatedArrival,
    actualArrival: estimate.actualArrival,
    calculatedArrivalPrediction: estimate.calculatedArrivalPrediction,
    arrivalEstimateSource: estimate.source,
    arrivalConfidence: estimate.confidence,
    gate: payload?.departure?.gate ?? null,
    terminal: payload?.departure?.terminal ?? null,
    arrivalGate: payload?.arrival?.gate ?? null,
    arrivalTerminal: payload?.arrival?.terminal ?? null,
    baggage: payload?.arrival?.baggage ?? null,
    delayMinutes,
    normalizedStatus,
    status: legacyStatus,
    rawProviderStatus,
    providerUpdatedAt: payload?.live?.updated ?? null,
    lastSyncedAt: nowIso,
  };
}

/**
 * Meaningful change detection so downstream reassessment & notifications only
 * trigger when material flight information changes (not on every 15-min poll).
 */
export function detectMaterialFlightChange(
  prev: Partial<NormalizedFlightRecord> | null | undefined,
  next: NormalizedFlightRecord,
): FlightChangeResult {
  const reasons: string[] = [];

  const gateChanged = Boolean(prev?.gate && next.gate && prev.gate !== next.gate);
  if (gateChanged) reasons.push(`gate:${prev!.gate}->${next.gate}`);

  const terminalChanged = Boolean(prev?.terminal && next.terminal && prev.terminal !== next.terminal);
  if (terminalChanged) reasons.push(`terminal:${prev!.terminal}->${next.terminal}`);

  const prevStatus = prev?.normalizedStatus ?? prev?.status ?? null;
  const statusChanged = Boolean(prevStatus && prevStatus !== next.normalizedStatus && prevStatus !== next.status);
  if (statusChanged) reasons.push(`status:${prevStatus}->${next.normalizedStatus}`);

  const prevDelay = typeof prev?.delayMinutes === 'number' ? prev.delayMinutes : 0;
  const nextDelay = typeof next.delayMinutes === 'number' ? next.delayMinutes : 0;
  const delayIncreased = nextDelay >= 30 && (prev?.delayMinutes == null || nextDelay >= prevDelay + 15);
  if (delayIncreased) reasons.push(`delay:${prevDelay}->${nextDelay}`);

  const prevEtaMs = parseIsoMs(prev?.estimatedArrival ?? prev?.calculatedArrivalPrediction ?? prev?.scheduledArrival);
  const nextEtaMs = parseIsoMs(next.estimatedArrival ?? next.calculatedArrivalPrediction ?? next.scheduledArrival);
  const etaShifted = prevEtaMs !== null && nextEtaMs !== null && Math.abs(nextEtaMs - prevEtaMs) >= 15 * 60_000;
  if (etaShifted) reasons.push(`eta_shift:${Math.round((nextEtaMs! - prevEtaMs!) / 60_000)}m`);

  return {
    changed: reasons.length > 0,
    reasons,
    gateChanged,
    terminalChanged,
    statusChanged,
    delayIncreased,
    etaShifted,
  };
}

/**
 * Select the exact flight leg matching the traveler's scheduled departure date
 * and route from an AviationStack multi-result response (`limit=10`).
 * Prevents daily recurring flight numbers from matching yesterday's landed leg
 * or a different segment.
 */
export function selectBestFlightForTrip(
  candidates: ProviderFlightPayload[],
  tripDepartureIso?: string | null,
  expectedDepIata?: string | null,
  expectedArrIata?: string | null,
): ProviderFlightPayload | null {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const targetDepMs = parseIsoMs(tripDepartureIso);
  const depIata = expectedDepIata?.trim().toUpperCase() || null;
  const arrIata = expectedArrIata?.trim().toUpperCase() || null;

  let best: ProviderFlightPayload | null = null;
  let bestScore = -Infinity;

  for (const c of candidates) {
    let score = 0;

    // Route match bonus / mismatch penalty
    const cDep = c?.departure?.iata?.trim().toUpperCase() || null;
    const cArr = c?.arrival?.iata?.trim().toUpperCase() || null;
    if (depIata && cDep) score += cDep === depIata ? 40 : -30;
    if (arrIata && cArr) score += cArr === arrIata ? 40 : -30;

    // Date proximity scoring (critical for daily flights)
    const candDepMs = parseIsoMs(c?.departure?.scheduled) ?? (c?.flight_date ? parseIsoMs(`${c.flight_date}T12:00:00Z`) : null);
    if (targetDepMs !== null && candDepMs !== null) {
      const diffHours = Math.abs(candDepMs - targetDepMs) / 3_600_000;
      if (diffHours > 36) {
        // Wrong day's flight — skip so we never mark tomorrow's flight as "landed"
        continue;
      }
      score += Math.max(0, 100 - diffHours * 3);
    }

    // Prefer records with live telemetry or gate/terminal info when tied
    if (c?.departure?.gate || c?.departure?.terminal) score += 5;
    if (c?.live?.updated) score += 5;

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  return best;
}

/**
 * Adaptive polling cadence to protect AviationStack quota while keeping
 * imminent flights tightly monitored.
 */
export function shouldPollFlightNow(
  departureTimeIso: string,
  arrivalTimeIso: string,
  lastSyncedAtMs: number | null,
  currentStatus: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  // Stop polling terminal flights
  if (currentStatus === 'landed' || currentStatus === 'arrived' || currentStatus === 'cancelled' || currentStatus === 'canceled') {
    return false;
  }

  const depMs = parseIsoMs(departureTimeIso);
  const arrMs = parseIsoMs(arrivalTimeIso);
  if (depMs === null || arrMs === null) return false;

  const hoursUntilDep = (depMs - nowMs) / 3_600_000;
  const hoursAfterArr = (nowMs - arrMs) / 3_600_000;

  // Outside monitoring window (>48h before dep, or >6h after scheduled arrival)
  if (hoursUntilDep > 48 || hoursAfterArr > 6) return false;

  if (lastSyncedAtMs === null) return true;
  const elapsedMin = (nowMs - lastSyncedAtMs) / 60_000;

  if (hoursUntilDep > 24) return elapsedMin >= 360; // every 6 hours
  if (hoursUntilDep > 6) return elapsedMin >= 60;   // every 60 minutes
  return elapsedMin >= 15;                          // every 15 minutes within 6h of departure through arrival
}
