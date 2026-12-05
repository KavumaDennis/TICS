/**
 * RecoveryService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Trip Recovery Engine — Detect → Analyze → Recommend → Execute → Update
 *
 * Detection reuses the EXISTING monitoring architecture instead of a parallel
 * system: the Cloud Functions monitoring cycle already writes
 *   - flight_monitoring/{tripId}   (AviationStack: status, delay, gate)
 *   - weather_monitoring/{tripId}  (OpenWeather: riskScore, conditions)
 *   - alerts                       (system/AI detected, severity-ranked)
 * This service consumes those signals, applies deterministic recovery rules,
 * and persists the resulting plan to `recoveryPlans/{tripId}` where the
 * operator web portal (Traveler recovery page) reads and responds to it.
 *
 * Labels: every disruption and action is tagged verified | estimate |
 * suggestion so the UI can distinguish confirmed provider data from
 * heuristics and AI-generated recommendations.
 * ────────────────────────────────────────────────────────────────────────────
 */

import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';

import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { fetchDirections } from '@/src/services/DirectionsService';
import type {
  RecoveryBasis,
  RecoveryPlanDoc,
  RecoveryPlanSnapshot,
  RecoveryPlanStatus,
} from '@/src/firebase/lastMileTypes';
import type { Trip } from '@/src/store/tripStore';

/* ── Monitoring inputs ─────────────────────────────────────────────────────── */

export interface FlightData {
  status: string; // 'scheduled' | 'active' | 'landed' | 'canceled' | 'delayed'
  delayMinutes: number | null;
  gate: string | null;
  terminal: string | null;
  departureAirport: string | null;
  arrivalAirport: string | null;
  departureTime: string | null;
  arrivalTime: string | null;
}

export interface WeatherData {
  tempC: number | null;
  feelsLikeC: number | null;
  description: string | null;
  windKph: number | null;
  riskScore: number;
  label: string;
}

/** Active trip alert written by the monitoring engine (alertStore shape). */
export interface RecoveryAlertSignal {
  category?: string;
  severity: string;
  title: string;
  message: string;
  source?: string;
}

export interface MonitoringContext {
  tripId: string;
  flight: FlightData | null;
  weather: WeatherData | null;
  currentETA: number | null; // minutes until arrival (live estimate)
  plannedETA: number | null; // originally planned ETA in minutes
  userLocation: { lat: number; lng: number } | null;
  departureTime: string | null;
  arrivalTime: string | null;
  lastMileStatus: string;
  pickupTime: string | null;
  checkinTime: string | null;
}

/* ── Disruption types ──────────────────────────────────────────────────────── */

export type DisruptionType =
  | 'flight_delayed'
  | 'flight_cancelled'
  | 'flight_diverted'
  | 'weather_severe'
  | 'late_arrival'
  | 'missed_pickup'
  | 'traffic_delay'
  | 'none';

export interface DisruptionEvent {
  type: DisruptionType;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message: string;
  detectedAt: string;
  basis: RecoveryBasis;
  details: Record<string, any>;
}

/* ── Recovery action & plan ────────────────────────────────────────────────── */

export interface RecoveryAction {
  id: string;
  label: string;
  description: string;
  target: 'traveler' | 'operator' | 'driver' | 'hotel';
  completed: boolean;
  icon: string;
  basis: RecoveryBasis;
  estimatedMinutes: number | null;
  estimatedCost: string | null;
  feasibility: 'high' | 'medium' | 'low';
}

export interface RecoveryPlan {
  tripId: string;
  operatorId?: string | null;
  disruption: DisruptionEvent;
  actions: RecoveryAction[];
  newETA: string | null;
  summary: string;
  status: RecoveryPlanStatus;
  assistanceMessage?: string | null;
  operatorResponse?: { note: string; respondedAt: any } | null;
  history: RecoveryPlanSnapshot[];
  createdAt?: any;
  updatedAt?: any;
}

interface RecoveryRule {
  event: DisruptionType;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message: string;
  summary: string;
  newETA?: (ctx: MonitoringContext) => string | null;
  actions: {
    label: string;
    description: string;
    target: RecoveryAction['target'];
    icon: string;
    basis?: RecoveryBasis;
    estimatedMinutes?: number | null | ((ctx: MonitoringContext) => number | null);
    estimatedCost?: string | null | ((ctx: MonitoringContext) => string | null);
    feasibility?: RecoveryAction['feasibility'] | ((ctx: MonitoringContext) => RecoveryAction['feasibility']);
  }[];
}

/* ── Severity helpers ──────────────────────────────────────────────────────── */

const SEVERITY_RANK: Record<DisruptionEvent['severity'], number> = {
  critical: 3,
  warning: 2,
  info: 1,
};

function maxSeverity(
  a: DisruptionEvent['severity'],
  b: DisruptionEvent['severity'],
): DisruptionEvent['severity'] {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

/* ════════════════════════════════════════════════════════════════════════════
 * Step 2 — Detect disruptions from live monitoring data
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Detects disruptions by comparing live monitoring data with the itinerary.
 * Pure rules over the monitoring stores; alert-derived detection lives in
 * `disruptionFromAlert` and is merged by `collectDisruptions`.
 */
export function detectDisruption(ctx: MonitoringContext): DisruptionEvent {
  const flightStatus = String(ctx.flight?.status || '').toLowerCase();

  // Rule 1: Flight cancelled (checked before delay — a cancelled flight wins)
  if (ctx.flight && (flightStatus === 'canceled' || flightStatus === 'cancelled')) {
    return {
      type: 'flight_cancelled',
      severity: 'critical',
      title: 'Flight Cancelled',
      message: 'Your flight has been cancelled. Contact your airline for rebooking options.',
      detectedAt: new Date().toISOString(),
      basis: 'verified',
      details: { status: ctx.flight.status, gate: ctx.flight.gate, terminal: ctx.flight.terminal },
    };
  }

  // Rule 1b: Flight diverted (matches backend pickupDisruptionCoordinator)
  if (ctx.flight && flightStatus === 'diverted') {
    return {
      type: 'flight_diverted',
      severity: 'critical',
      title: 'Flight Diverted',
      message: 'Your flight has been diverted to an alternate airport. Pause airport pickup and confirm your new arrival airport.',
      detectedAt: new Date().toISOString(),
      basis: 'verified',
      details: {
        status: ctx.flight.status,
        delayMinutes: ctx.flight.delayMinutes,
        arrivalAirport: ctx.flight.arrivalAirport,
        gate: ctx.flight.gate,
        terminal: ctx.flight.terminal,
      },
    };
  }

  // Rule 2: Flight delayed >= 30 minutes (thresholds aligned with backend pickupDisruptionCoordinator)
  if (ctx.flight && ctx.flight.delayMinutes != null && ctx.flight.delayMinutes >= 30) {
    return {
      type: 'flight_delayed',
      severity:
        ctx.flight.delayMinutes >= 120
          ? 'critical'
          : ctx.flight.delayMinutes >= 60
            ? 'warning'
            : 'info',
      title: 'Flight Delayed',
      message: `Your flight has been delayed by ${ctx.flight.delayMinutes} minutes.`,
      detectedAt: new Date().toISOString(),
      basis: 'verified',
      details: { delayMinutes: ctx.flight.delayMinutes, gate: ctx.flight.gate, terminal: ctx.flight.terminal },
    };
  }

  // Rule 2b: Missed pickup (from last-mile status or overdue pickup time)
  const lmStatus = String(ctx.lastMileStatus || '').toLowerCase();
  if (lmStatus === 'missed' || lmStatus === 'no_show' || lmStatus === 'driver_cancelled') {
    return {
      type: 'missed_pickup',
      severity: 'critical',
      title: 'Missed Pickup',
      message: 'Your scheduled airport pickup could not be completed. Request immediate operator assistance.',
      detectedAt: new Date().toISOString(),
      basis: 'verified',
      details: { lastMileStatus: ctx.lastMileStatus, pickupTime: ctx.pickupTime },
    };
  }
  if (ctx.pickupTime && (lmStatus === 'scheduled' || lmStatus === 'pending')) {
    const pickupMs = Date.parse(ctx.pickupTime);
    if (Number.isFinite(pickupMs) && Date.now() - pickupMs > 30 * 60_000) {
      const overdueMin = Math.round((Date.now() - pickupMs) / 60_000);
      return {
        type: 'missed_pickup',
        severity: 'critical',
        title: 'Pickup Overdue',
        message: `Your scheduled pickup is ${overdueMin} minutes overdue. Contact your operator to arrange a replacement driver.`,
        detectedAt: new Date().toISOString(),
        basis: 'estimate',
        details: { lastMileStatus: ctx.lastMileStatus, pickupTime: ctx.pickupTime, overdueMinutes: overdueMin },
      };
    }
  }

  // Rule 3: Severe weather at destination
  if (ctx.weather && ctx.weather.riskScore >= 7) {
    return {
      type: 'weather_severe',
      severity: ctx.weather.riskScore >= 8 ? 'critical' : 'warning',
      title: 'Severe Weather Warning',
      message: `Severe weather at your destination: ${ctx.weather.description ?? 'adverse conditions'}.`,
      detectedAt: new Date().toISOString(),
      basis: 'verified',
      details: {
        tempC: ctx.weather.tempC,
        windKph: ctx.weather.windKph,
        riskScore: ctx.weather.riskScore,
        description: ctx.weather.description,
      },
    };
  }

  // Rule 4: Late arrival (live ETA materially worse than planned)
  if (ctx.currentETA != null && ctx.plannedETA != null && ctx.currentETA > ctx.plannedETA + 15) {
    const lateBy = Math.round(ctx.currentETA - ctx.plannedETA);
    return {
      type: 'late_arrival',
      severity: lateBy > 30 ? 'warning' : 'info',
      title: 'Late Arrival Detected',
      message: `You're estimated to arrive ${lateBy} minutes later than planned.`,
      detectedAt: new Date().toISOString(),
      basis: 'estimate',
      details: { currentETA: ctx.currentETA, plannedETA: ctx.plannedETA, lateBy },
    };
  }

  // Rule 5: Road traffic (smaller ETA slip than late_arrival)
  if (ctx.currentETA != null && ctx.plannedETA != null && ctx.currentETA > ctx.plannedETA + 10) {
    return {
      type: 'traffic_delay',
      severity: 'info',
      title: 'Traffic Delay',
      message: 'Traffic is heavier than expected. Your ETA has been updated.',
      detectedAt: new Date().toISOString(),
      basis: 'estimate',
      details: { currentETA: ctx.currentETA, plannedETA: ctx.plannedETA },
    };
  }

  return {
    type: 'none',
    severity: 'info',
    title: 'All Clear',
    message: 'Everything is on track for your trip.',
    detectedAt: new Date().toISOString(),
    basis: 'verified',
    details: {},
  };
}

/**
 * Maps an active monitoring alert (written by the Cloud Functions monitoring
 * cycle) into a disruption event. AI-sourced alerts are labeled 'suggestion';
 * provider-sourced alerts (aviationstack/openweather) are 'verified'.
 */
export function disruptionFromAlert(alert: RecoveryAlertSignal): DisruptionEvent | null {
  if (!alert) return null;

  const severity: DisruptionEvent['severity'] =
    alert.severity === 'critical'
      ? 'critical'
      : alert.severity === 'warning'
        ? 'warning'
        : 'info';
  const basis: RecoveryBasis =
    alert.source === 'ai' || alert.source === 'system' ? 'suggestion' : 'verified';
  const text = `${alert.title ?? ''} ${alert.message ?? ''}`;

  switch (alert.category) {
    case 'flight': {
      if (/cancel/i.test(text)) {
        return {
          type: 'flight_cancelled',
          severity: 'critical',
          title: alert.title || 'Flight Cancelled',
          message: alert.message || 'Your flight has been cancelled.',
          detectedAt: new Date().toISOString(),
          basis,
          details: { alertSource: alert.source ?? 'system' },
        };
      }
      if (/divert/i.test(text)) {
        return {
          type: 'flight_diverted',
          severity: 'critical',
          title: alert.title || 'Flight Diverted',
          message: alert.message || 'Your flight has been diverted to an alternate airport.',
          detectedAt: new Date().toISOString(),
          basis,
          details: { alertSource: alert.source ?? 'system' },
        };
      }
      const delayMatch = text.match(/(\d+)\s*(min|minute)/i);
      return {
        type: 'flight_delayed',
        severity,
        title: alert.title || 'Flight Delay',
        message: alert.message || 'Your flight is delayed.',
        detectedAt: new Date().toISOString(),
        basis,
        details: {
          alertSource: alert.source ?? 'system',
          delayMinutes: delayMatch ? Number(delayMatch[1]) : null,
        },
      };
    }
    case 'weather':
      return {
        type: 'weather_severe',
        severity,
        title: alert.title || 'Severe Weather Warning',
        message: alert.message || 'Severe weather may affect your travel plans.',
        detectedAt: new Date().toISOString(),
        basis,
        details: { alertSource: alert.source ?? 'system' },
      };
    case 'transport':
      if (/missed\s*pickup|no[- ]?show|driver\s*cancel/i.test(text)) {
        return {
          type: 'missed_pickup',
          severity: 'critical',
          title: alert.title || 'Missed Pickup',
          message: alert.message || 'Your scheduled pickup could not be completed.',
          detectedAt: new Date().toISOString(),
          basis,
          details: { alertSource: alert.source ?? 'system' },
        };
      }
      return {
        type: 'traffic_delay',
        severity,
        title: alert.title || 'Transport Disruption',
        message: alert.message || 'A transport disruption affects your route.',
        detectedAt: new Date().toISOString(),
        basis,
        details: { alertSource: alert.source ?? 'system' },
      };
    default:
      return null;
  }
}

/**
 * Merges rule-based detection with active alerts, de-duplicated by type.
 * The most severe disruption wins; ties prefer verified data over estimates
 * and estimates over AI suggestions.
 */
export function collectDisruptions(
  ctx: MonitoringContext,
  alerts: RecoveryAlertSignal[],
): DisruptionEvent[] {
  const found: DisruptionEvent[] = [];

  const ruleEvent = detectDisruption(ctx);
  if (ruleEvent.type !== 'none') found.push(ruleEvent);

  const seenTypes = new Set(found.map((d) => d.type));
  for (const alert of alerts) {
    const ev = disruptionFromAlert(alert);
    if (!ev || ev.type === 'none' || seenTypes.has(ev.type)) continue;
    seenTypes.add(ev.type);

    // Enrich alert-derived flight delays with the verified delay from monitoring
    if (ev.type === 'flight_delayed' && ev.details.delayMinutes == null && ctx.flight?.delayMinutes != null) {
      ev.details = { ...ev.details, delayMinutes: ctx.flight.delayMinutes };
    }
    if (ev.type === 'flight_delayed' && ev.details.delayMinutes != null && ev.basis === 'suggestion') {
      ev.severity = maxSeverity(ev.severity, (ev.details.delayMinutes as number) > 60 ? 'warning' : 'info');
    }
    found.push(ev);
  }

  const basisRank: Record<RecoveryBasis, number> = { verified: 3, estimate: 2, suggestion: 1 };
  return found.sort((a, b) => {
    const sev = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sev !== 0) return sev;
    return basisRank[b.basis] - basisRank[a.basis];
  });
}

/* ════════════════════════════════════════════════════════════════════════════
 * Recovery Rules Table
 * ════════════════════════════════════════════════════════════════════════════ */

const RECOVERY_RULES: RecoveryRule[] = [
  {
    event: 'flight_delayed',
    severity: 'warning',
    title: 'Flight Delayed',
    message: 'Your flight has been delayed. Here is your recovery plan.',
    summary: 'Coordinating schedule updates with your driver, operator, and accommodations.',
    newETA: (ctx) => {
      if (ctx.flight?.arrivalTime) {
        const arrival = new Date(ctx.flight.arrivalTime);
        if (ctx.flight.delayMinutes) {
          arrival.setMinutes(arrival.getMinutes() + ctx.flight.delayMinutes);
        }
        return arrival.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
      }
      return null;
    },
    actions: [
      {
        label: 'Notify operator',
        description: 'Alert your tour operator about the schedule change',
        target: 'operator',
        icon: 'business-outline',
        basis: 'verified',
        estimatedMinutes: (ctx) => ctx.flight?.delayMinutes ?? 10,
        estimatedCost: 'No extra cost — schedule update',
        feasibility: 'high',
      },
      {
        label: 'Update pickup time',
        description: 'Adjust driver pickup to match the new arrival',
        target: 'driver',
        icon: 'car-outline',
        basis: 'verified',
        estimatedMinutes: (ctx) => ctx.flight?.delayMinutes ?? null,
        estimatedCost: 'Included in your package',
        feasibility: 'high',
      },
      {
        label: 'Notify hotel',
        description: 'Inform the hotel of a late check-in',
        target: 'hotel',
        icon: 'bed-outline',
        basis: 'estimate',
        estimatedMinutes: 5,
        estimatedCost: 'Possible late check-in fee — confirm with the hotel',
        feasibility: 'medium',
      },
    ],
  },
  {
    event: 'flight_cancelled',
    severity: 'critical',
    title: 'Flight Cancelled',
    message: 'Your flight has been cancelled. Contact your airline for rebooking options.',
    summary: 'Airline rebooking first; your contacts are notified of the change.',
    newETA: () => null,
    actions: [
      {
        label: 'Contact airline',
        description: 'Call or chat with airline support for rebooking',
        target: 'traveler',
        icon: 'airplane-outline',
        basis: 'verified',
        estimatedMinutes: 30,
        estimatedCost: 'Rebooking fee per airline policy',
        feasibility: 'high',
      },
      {
        label: 'Contact operator',
        description: 'Advise your tour operator of the cancellation',
        target: 'operator',
        icon: 'business-outline',
        basis: 'verified',
        estimatedMinutes: 10,
        estimatedCost: 'No extra cost — schedule update',
        feasibility: 'high',
      },
      {
        label: 'Reschedule pickup',
        description: 'Move or cancel the driver pickup until a new flight is confirmed',
        target: 'driver',
        icon: 'car-outline',
        basis: 'estimate',
        estimatedMinutes: 15,
        estimatedCost: 'Included in your package',
        feasibility: 'medium',
      },
      {
        label: 'Update hotel booking',
        description: 'Inform the hotel you will not arrive as planned',
        target: 'hotel',
        icon: 'bed-outline',
        basis: 'estimate',
        estimatedMinutes: 10,
        estimatedCost: 'Change fee per hotel policy — confirm before paying',
        feasibility: 'medium',
      },
    ],
  },
  {
    event: 'flight_diverted',
    severity: 'critical',
    title: 'Flight Diverted',
    message: 'Your flight has been diverted to an alternate airport.',
    summary: 'Pause airport pickup immediately and coordinate arrival transfer once your revised airport is confirmed.',
    newETA: () => null,
    actions: [
      {
        label: 'Confirm revised arrival airport',
        description: 'Verify with airline crew or support where the aircraft is landing and whether onward transport is provided',
        target: 'traveler',
        icon: 'airplane-outline',
        basis: 'verified',
        estimatedMinutes: 15,
        estimatedCost: 'Covered by airline under diversion policy',
        feasibility: 'high',
      },
      {
        label: 'Pause airport pickup',
        description: 'Notify your operator to hold driver dispatch until the new arrival airport and time are confirmed',
        target: 'operator',
        icon: 'business-outline',
        basis: 'verified',
        estimatedMinutes: 5,
        estimatedCost: 'No extra cost — dispatch hold',
        feasibility: 'high',
      },
      {
        label: 'Update hotel check-in',
        description: 'Inform your accommodation about the diversion and delayed arrival window',
        target: 'hotel',
        icon: 'bed-outline',
        basis: 'estimate',
        estimatedMinutes: 10,
        estimatedCost: 'Confirm late check-in policy with hotel',
        feasibility: 'medium',
      },
    ],
  },
  {
    event: 'weather_severe',
    severity: 'warning',
    title: 'Weather Alert',
    message: 'Severe weather may affect your travel plans.',
    summary: 'Timing adjustments and alternate arrangements are being prepared.',
    newETA: (ctx) => {
      if (ctx.flight?.arrivalTime) {
        const arrival = new Date(ctx.flight.arrivalTime);
        arrival.setMinutes(arrival.getMinutes() + 30);
        return arrival.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
      }
      return null;
    },
    actions: [
      {
        label: 'Prepare for conditions',
        description: 'Pack and plan for the reported weather at your destination',
        target: 'traveler',
        icon: 'warning-outline',
        basis: 'verified',
        estimatedMinutes: 15,
        estimatedCost: null,
        feasibility: 'high',
      },
      {
        label: 'Update travel timing',
        description: 'Adjust the schedule based on weather delays',
        target: 'operator',
        icon: 'time-outline',
        basis: 'estimate',
        estimatedMinutes: 20,
        estimatedCost: 'No extra cost — schedule update',
        feasibility: 'medium',
      },
    ],
  },
  {
    event: 'late_arrival',
    severity: 'info',
    title: 'Late Arrival',
    message: "You're arriving later than planned. Adjustments are being made.",
    summary: 'Your pickup and schedule can be updated for the new arrival time.',
    newETA: (ctx) => {
      if (ctx.currentETA != null) {
        const eta = new Date();
        eta.setMinutes(eta.getMinutes() + ctx.currentETA);
        return eta.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
      }
      return null;
    },
    actions: [
      {
        label: 'Update pickup time',
        description: 'Adjust driver pickup to match the new arrival',
        target: 'driver',
        icon: 'car-outline',
        basis: 'estimate',
        estimatedMinutes: (ctx) => ctx.currentETA,
        estimatedCost: 'Included in your package',
        feasibility: 'high',
      },
      {
        label: 'Notify operator',
        description: 'Alert the operator of the schedule change',
        target: 'operator',
        icon: 'business-outline',
        basis: 'estimate',
        estimatedMinutes: 10,
        estimatedCost: 'No extra cost — schedule update',
        feasibility: 'high',
      },
    ],
  },
  {
    event: 'traffic_delay',
    severity: 'info',
    title: 'Traffic Delay',
    message: 'Heavier traffic than expected. Your ETA has been recalculated.',
    summary: 'Route recalculated and schedules adjusted where needed.',
    newETA: (ctx) => {
      if (ctx.currentETA != null) {
        const eta = new Date();
        eta.setMinutes(eta.getMinutes() + ctx.currentETA);
        return eta.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
      }
      return null;
    },
    actions: [
      {
        label: 'Follow updated route',
        description: 'Use the recalculated route with the current ETA',
        target: 'traveler',
        icon: 'map-outline',
        basis: 'estimate',
        estimatedMinutes: (ctx) => ctx.currentETA,
        estimatedCost: null,
        feasibility: 'high',
      },
      {
        label: 'Notify driver',
        description: 'Update the driver with the new arrival estimate',
        target: 'driver',
        icon: 'person-outline',
        basis: 'estimate',
        estimatedMinutes: 5,
        estimatedCost: 'No extra cost — schedule update',
        feasibility: 'high',
      },
    ],
  },
  {
    event: 'missed_pickup',
    severity: 'critical',
    title: 'Missed Pickup',
    message: 'Your driver was unable to complete the pickup.',
    summary: 'The operator is arranging alternative transport.',
    newETA: () => null,
    actions: [
      {
        label: 'Request operator assistance',
        description: 'Emergency alert sent to the operator dashboard',
        target: 'operator',
        icon: 'alert-circle-outline',
        basis: 'verified',
        estimatedMinutes: 5,
        estimatedCost: null,
        feasibility: 'high',
      },
      {
        label: 'Arrange alternative transport',
        description: 'Operator arranges a replacement pickup',
        target: 'traveler',
        icon: 'car-outline',
        basis: 'estimate',
        estimatedMinutes: 45,
        estimatedCost: 'Operator quote required',
        feasibility: 'medium',
      },
    ],
  },
];

const resolve = <T,>(v: T | ((ctx: MonitoringContext) => T) | null | undefined, ctx: MonitoringContext): T | null =>
  typeof v === 'function' ? (v as (c: MonitoringContext) => T)(ctx) : (v ?? null);

/* ════════════════════════════════════════════════════════════════════════════
 * Step 3 & 4 — Recovery Engine: generate the plan
 * ════════════════════════════════════════════════════════════════════════════ */

export function generateRecoveryPlan(disruption: DisruptionEvent, ctx: MonitoringContext): RecoveryPlan {
  const rule = RECOVERY_RULES.find((r) => r.event === disruption.type);

  if (!rule) {
    return {
      tripId: ctx.tripId,
      disruption,
      actions: [
        {
          id: 'notify-operator',
          label: 'Notify operator',
          description: 'Alert your tour operator about the situation',
          target: 'operator',
          completed: false,
          icon: 'business-outline',
          basis: 'suggestion',
          estimatedMinutes: 10,
          estimatedCost: 'No extra cost — schedule update',
          feasibility: 'medium',
        },
      ],
      newETA: null,
      summary: 'Monitoring the situation and will update you shortly.',
      status: 'active',
      history: [],
    };
  }

  const actions: RecoveryAction[] = rule.actions.map((a, index) => ({
    id: `action-${index}-${a.label.toLowerCase().replace(/\s+/g, '-')}`,
    label: a.label,
    description: a.description,
    target: a.target,
    completed: false,
    icon: a.icon,
    basis: a.basis ?? 'estimate',
    estimatedMinutes: resolve(a.estimatedMinutes, ctx),
    estimatedCost: resolve(a.estimatedCost, ctx),
    feasibility: resolve(a.feasibility, ctx) ?? 'medium',
  }));

  return {
    tripId: ctx.tripId,
    disruption: {
      ...disruption,
      title: disruption.title || rule.title,
      message: disruption.message || rule.message,
      severity: maxSeverity(rule.severity, disruption.severity),
    },
    actions,
    newETA: rule.newETA ? rule.newETA(ctx) : null,
    summary: rule.summary,
    status: 'active',
    history: [],
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * Step 5 — Plan completion helpers
 * ════════════════════════════════════════════════════════════════════════════ */

/** Marks a specific action completed (pure — persistence lives in persistRecoveryAction). */
export function completeAction(plan: RecoveryPlan, actionId: string): RecoveryPlan {
  return {
    ...plan,
    actions: plan.actions.map((a) =>
      a.id === actionId ? { ...a, completed: true } : a
    ),
  };
}

export function isPlanComplete(plan: RecoveryPlan): boolean {
  return plan.actions.length > 0 && plan.actions.every((a) => a.completed);
}

/* ════════════════════════════════════════════════════════════════════════════
 * Monitoring context builder (object form — the old 7-positional-arg
 * signature was the root cause of the always-empty recovery screen)
 * ════════════════════════════════════════════════════════════════════════════ */

export interface BuildContextInput {
  tripId: string;
  trip: Trip | null;
  flight?: any | null;
  weather?: any | null;
  currentETA?: number | null;
  plannedETA?: number | null;
  userLocation?: { lat: number; lng: number } | null;
}

export function buildMonitoringContext(input: BuildContextInput): MonitoringContext {
  const { tripId, trip, flight: flightData, weather: weatherData } = input;
  return {
    tripId,
    flight: flightData
      ? {
          status: flightData.status ?? 'scheduled',
          delayMinutes: typeof flightData.delayMinutes === 'number' ? flightData.delayMinutes : null,
          gate: flightData.gate ?? null,
          terminal: flightData.terminal ?? null,
          departureAirport: flightData.departureAirport ?? trip?.departureAirport?.airportCode ?? null,
          arrivalAirport: flightData.arrivalAirport ?? trip?.destinationAirport?.airportCode ?? null,
          departureTime: flightData.departureTime ?? trip?.departureTime ?? null,
          arrivalTime: flightData.arrivalTime ?? trip?.arrivalTime ?? null,
        }
      : null,
    weather: weatherData
      ? {
          tempC: weatherData.tempC ?? null,
          feelsLikeC: weatherData.feelsLikeC ?? null,
          description: weatherData.description ?? null,
          windKph: weatherData.windKph ?? null,
          riskScore: typeof weatherData.riskScore === 'number' ? weatherData.riskScore : 0,
          label: weatherData.label ?? 'Destination',
        }
      : null,
    currentETA: input.currentETA ?? null,
    plannedETA: input.plannedETA ?? null,
    userLocation: input.userLocation ?? null,
    departureTime: trip?.departureTime ?? null,
    arrivalTime: trip?.arrivalTime ?? null,
    lastMileStatus: trip?.lastMileStatus ?? 'none',
    pickupTime: (trip as any)?.pickupTime ?? null,
    checkinTime: trip?.hotels?.[0]?.checkInAt ?? null,
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * Orchestrator — analyze a trip and produce a plan (or null)
 * ════════════════════════════════════════════════════════════════════════════ */

export interface RecoveryAnalysisInput {
  trip: Trip;
  flight?: any | null;
  weather?: any | null;
  alerts?: RecoveryAlertSignal[];
  /** Live road ETA in minutes (DirectionsService); null when unavailable. */
  roadETA?: number | null;
  userLocation?: { lat: number; lng: number } | null;
}

const ACTIVE_TRIP_STATUSES = new Set(['upcoming', 'boarding', 'active', 'airborne', 'arriving', 'delayed']);

/**
 * Full detect → analyze → recommend pass for one trip.
 * Returns null when the trip is inactive or no disruption is found —
 * never invents disruptions when monitoring data is missing.
 */
export function analyzeTripRecovery(input: RecoveryAnalysisInput): RecoveryPlan | null {
  const { trip } = input;
  if (!trip || trip.status === 'completed') return null;
  const tripStatus = String(trip.status ?? '').toLowerCase();
  const flightStatus = String(input.flight?.status ?? '').toLowerCase();
  const isTripCancelled = tripStatus === 'canceled' || tripStatus === 'cancelled';
  const isFlightCancelled = flightStatus === 'canceled' || flightStatus === 'cancelled';
  const isAirlineCancelled = isTripCancelled && isFlightCancelled;
  if (isTripCancelled && !isAirlineCancelled) return null;
  if (!isAirlineCancelled && !ACTIVE_TRIP_STATUSES.has(tripStatus)) return null;

  const now = Date.now();
  const plannedETA =
    trip.arrivalTime && new Date(trip.arrivalTime).getTime() > now
      ? Math.max(0, Math.round((new Date(trip.arrivalTime).getTime() - now) / 60000))
      : null;

  let currentETA: number | null = null;
  if (input.flight && typeof input.flight.delayMinutes === 'number' && plannedETA != null) {
    // Flight delay pushes the arrival out — verified data
    currentETA = plannedETA + input.flight.delayMinutes;
  } else if (input.roadETA != null) {
    currentETA = Math.round(input.roadETA);
  } else if (plannedETA != null) {
    currentETA = plannedETA;
  }

  const ctx = buildMonitoringContext({
    tripId: trip.id,
    trip,
    flight: input.flight ?? null,
    weather: input.weather ?? null,
    currentETA,
    plannedETA,
    userLocation: input.userLocation ?? null,
  });

  const disruptions = collectDisruptions(ctx, input.alerts ?? []);
  if (!disruptions.length) return null;

  return generateRecoveryPlan(disruptions[0], ctx);
}

/* ════════════════════════════════════════════════════════════════════════════
 * Road-ETA estimation
 *
 * Minimum data required:
 *   origin  — destinationAirport.latitude/longitude (where the traveler lands)
 *   dest    — first hotel with lat/lng, else first destination with lat/lng
 * Returns null whenever coordinates or the routing service are unavailable —
 * callers must treat null as "no data", never substitute a made-up value.
 * ════════════════════════════════════════════════════════════════════════════ */

export async function estimateRoadETA(trip: Trip): Promise<number | null> {
  const airport = trip.destinationAirport;
  const dest =
    trip.hotels?.find((h) => typeof h.lat === 'number' && typeof h.lng === 'number') ??
    trip.destinations?.find((d) => typeof d.lat === 'number' && typeof d.lng === 'number');

  if (airport?.latitude == null || airport?.longitude == null || !dest) return null;

  try {
    const route = await fetchDirections(airport.latitude, airport.longitude, dest.lat as number, dest.lng as number);
    if (!route || route.durationSeconds <= 0) return null;
    return Math.max(1, Math.round(route.durationSeconds / 60));
  } catch {
    return null;
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * Firestore persistence — collection: recoveryPlans/{tripId}
 * ════════════════════════════════════════════════════════════════════════════ */

function mapPlanDoc(data: any): RecoveryPlan {
  return {
    tripId: data.tripId,
    operatorId: data.operatorId ?? null,
    disruption: data.disruption,
    actions: Array.isArray(data.actions) ? data.actions : [],
    newETA: data.newETA ?? null,
    summary: data.summary ?? '',
    status: data.status ?? 'active',
    assistanceMessage: data.assistanceMessage ?? null,
    operatorResponse: data.operatorResponse ?? null,
    history: Array.isArray(data.history) ? data.history : [],
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

/** Immutable snapshot of the current plan generation, for the history archive. */
function archiveSnapshot(plan: RecoveryPlan): RecoveryPlanSnapshot {
  return {
    disruption: plan.disruption,
    actions: plan.actions,
    newETA: plan.newETA,
    summary: plan.summary,
    status: plan.status,
    assistanceMessage: plan.assistanceMessage ?? null,
    operatorResponse: plan.operatorResponse ?? null,
    archivedAt: new Date().toISOString(),
  };
}

/**
 * Decides whether a freshly analyzed plan should supersede the persisted one.
 * Only a genuinely DIFFERENT disruption (different type) triggers a refresh —
 * same-type re-detections keep the existing plan (no duplicated actions, no
 * churn on terminal plans), and the rules enforce the same requirement.
 */
export function shouldRefreshPlan(current: RecoveryPlan, candidate: RecoveryPlan): boolean {
  return current.disruption.type !== candidate.disruption.type;
}

/** Read the persisted plan for a trip, if any. */
export async function loadRecoveryPlan(tripId: string): Promise<RecoveryPlan | null> {
  const db = getFirebaseFirestore();
  const snap = await getDoc(doc(db, 'recoveryPlans', tripId));
  if (!snap.exists()) return null;
  return mapPlanDoc(snap.data());
}

/** Real-time listener so operator responses appear without a refresh. */
export function listenToRecoveryPlan(
  tripId: string,
  onData: (plan: RecoveryPlan | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  return onSnapshot(
    doc(db, 'recoveryPlans', tripId),
    (snap) => {
      onData(snap.exists() ? mapPlanDoc(snap.data()) : null);
    },
    (err) => {
      console.warn('[RecoveryService] listener error:', err);
      onError?.(err);
    },
  );
}

/**
 * Persists a plan (doc id = tripId, one plan per trip).
 * When a previous plan exists, its full state is archived into `history`
 * before the new disruption/actions replace it — subsequent disruptions
 * during the same trip never create a second doc and never lose history.
 */
export async function saveRecoveryPlan(
  prev: RecoveryPlan | null,
  plan: RecoveryPlan,
  travelerId: string,
  operatorId: string | null,
): Promise<void> {
  const db = getFirebaseFirestore();
  const ref = doc(db, 'recoveryPlans', plan.tripId);

  if (!prev) {
    await setDoc(ref, {
      tripId: plan.tripId,
      travelerId,
      operatorId,
      disruption: plan.disruption,
      actions: plan.actions,
      newETA: plan.newETA,
      summary: plan.summary,
      status: 'active',
      assistanceMessage: null,
      operatorResponse: null,
      history: [],
      updatedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
    });
    return;
  }

  await updateDoc(ref, {
    disruption: plan.disruption,
    actions: plan.actions,
    newETA: plan.newETA,
    summary: plan.summary,
    status: 'active',
    assistanceMessage: null,
    operatorResponse: null,
    operatorId: operatorId ?? prev.operatorId ?? null,
    history: [...(prev.history ?? []), archiveSnapshot(prev)],
    updatedAt: serverTimestamp(),
  });
}

/** Back-compat wrapper: persists a fresh plan, replacing any prior doc. */
export async function createRecoveryPlan(
  plan: RecoveryPlan,
  travelerId: string,
  operatorId: string | null,
): Promise<void> {
  await saveRecoveryPlan(null, plan, travelerId, operatorId);
}

const ALLOWED_STATUS_TRANSITIONS: Record<RecoveryPlanStatus, RecoveryPlanStatus[]> = {
  active: ['accepted', 'dismissed', 'assistance_requested'],
  accepted: ['completed', 'dismissed', 'assistance_requested'],
  assistance_requested: ['active', 'accepted', 'dismissed'],
  completed: [],
  dismissed: [],
};

/**
 * Pure transition validation — throws with a user-facing message.
 * A plan may only be marked completed from 'accepted' once every action is
 * confirmed done. Mirrors the transition guards in firestore.rules.
 */
export function assertStatusTransition(plan: RecoveryPlan, nextStatus: RecoveryPlanStatus): void {
  if (plan.status === nextStatus) return;
  const allowed = ALLOWED_STATUS_TRANSITIONS[plan.status] ?? [];
  if (!allowed.includes(nextStatus)) {
    throw new Error(`Cannot move a recovery plan from '${plan.status}' to '${nextStatus}'.`);
  }
  if (nextStatus === 'completed' && !isPlanComplete(plan)) {
    throw new Error('Complete every recovery step before marking the plan as done.');
  }
}

/**
 * Traveler-side status change with client-side transition validation.
 * The Firestore rules enforce the same transitions server-side.
 */
export async function updateRecoveryPlanStatus(
  plan: RecoveryPlan,
  nextStatus: RecoveryPlanStatus,
  opts?: { assistanceMessage?: string },
): Promise<void> {
  assertStatusTransition(plan, nextStatus);

  const db = getFirebaseFirestore();
  const patch: Record<string, any> = { status: nextStatus, updatedAt: serverTimestamp() };
  if (opts?.assistanceMessage !== undefined) patch.assistanceMessage = opts.assistanceMessage;
  await updateDoc(doc(db, 'recoveryPlans', plan.tripId), patch);
}

/** Persist a single action completion (requires a successful Firestore write). */
export async function persistRecoveryAction(
  plan: RecoveryPlan,
  actionId: string,
): Promise<RecoveryPlan> {
  const updated = completeAction(plan, actionId);
  const db = getFirebaseFirestore();
  await updateDoc(doc(db, 'recoveryPlans', plan.tripId), {
    actions: updated.actions,
    updatedAt: serverTimestamp(),
  });
  return updated;
}

/** Operator portal response — note back to the traveler. Status untouched. */
export async function respondToRecoveryPlan(
  tripId: string,
  note: string,
): Promise<void> {
  const db = getFirebaseFirestore();
  await updateDoc(doc(db, 'recoveryPlans', tripId), {
    operatorResponse: { note, respondedAt: serverTimestamp() },
    updatedAt: serverTimestamp(),
  });
}

/** Type re-export for consumers that work with the raw doc shape. */
export type { RecoveryPlanDoc };

export { RECOVERY_RULES };
