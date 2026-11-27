/**
 * pickupDisruptionCoordinator.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure domain logic translating material flight disruptions (delays >= 30 min,
 * cancellations, diversions) into actionable ground-pickup advisories for the
 * assigned tour operator and driver.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface PickupDisruptionInput {
  flightNumber: string;
  normalizedStatus: string;
  delayMinutes: number | null;
  estimatedArrival?: string | null;
  scheduledArrival?: string | null;
}

export interface PickupDisruptionAdvisory {
  flightNumber: string;
  disruptionType: 'flight_delayed' | 'flight_cancelled' | 'flight_diverted';
  severity: 'critical' | 'warning' | 'info';
  delayMinutes: number | null;
  revisedArrivalIso: string | null;
  headline: string;
  recommendedAction: string;
  requiresPickupAdjustment: boolean;
  detectedAt: string;
}

export function buildPickupDisruptionAdvisory(
  input: PickupDisruptionInput,
  nowIso: string = new Date().toISOString(),
): PickupDisruptionAdvisory | null {
  const status = String(input.normalizedStatus || '').toLowerCase();
  const delay = typeof input.delayMinutes === 'number' && Number.isFinite(input.delayMinutes)
    ? Math.round(input.delayMinutes)
    : null;

  if (status === 'cancelled' || status === 'canceled') {
    return {
      flightNumber: input.flightNumber,
      disruptionType: 'flight_cancelled',
      severity: 'critical',
      delayMinutes: delay,
      revisedArrivalIso: null,
      headline: `Flight ${input.flightNumber} cancelled`,
      recommendedAction: 'Hold airport dispatch and contact the traveler to confirm rebooked arrival time.',
      requiresPickupAdjustment: true,
      detectedAt: nowIso,
    };
  }

  if (status === 'diverted') {
    return {
      flightNumber: input.flightNumber,
      disruptionType: 'flight_diverted',
      severity: 'critical',
      delayMinutes: delay,
      revisedArrivalIso: input.estimatedArrival ?? null,
      headline: `Flight ${input.flightNumber} diverted`,
      recommendedAction: 'Pause airport pickup and verify the revised arrival airport with the traveler.',
      requiresPickupAdjustment: true,
      detectedAt: nowIso,
    };
  }

  if (delay != null && delay >= 30) {
    const severity: PickupDisruptionAdvisory['severity'] =
      delay >= 120 ? 'critical' : delay >= 60 ? 'warning' : 'info';
    const revisedArrival = input.estimatedArrival ?? computeShiftedIso(input.scheduledArrival, delay);
    return {
      flightNumber: input.flightNumber,
      disruptionType: 'flight_delayed',
      severity,
      delayMinutes: delay,
      revisedArrivalIso: revisedArrival,
      headline: `Flight ${input.flightNumber} delayed +${delay}m`,
      recommendedAction: revisedArrival
        ? `Shift airport pickup by +${delay}m to align with revised arrival.`
        : `Delay driver dispatch by ~${delay}m and confirm landing before airport entry.`,
      requiresPickupAdjustment: true,
      detectedAt: nowIso,
    };
  }

  return null;
}

function computeShiftedIso(baseIso: string | null | undefined, delayMinutes: number): string | null {
  if (!baseIso) return null;
  const ms = Date.parse(baseIso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + delayMinutes * 60_000).toISOString();
}
