/**
 * AITimelineOrchestrator.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * AI-first trip timeline orchestrator with seamless static fallback.
 *
 * When AI is active and available:
 *   1. Aggregates live trip context (trip details, type, flight status/gate/delay,
 *      weather, active alerts, hotel/booking info, country metadata).
 *   2. Calls stateless Gemini callable (`exploreDiscoverAI`) to orchestrate a
 *      chronological, context-aware timeline tailored to the exact journey.
 *   3. Validates, normalizes, and caches the AI-orchestrated timeline.
 *
 * When AI is inactive or unavailable (disabled, offline, unauthenticated,
 * quota-limited, or invalid response):
 *   → Falls back cleanly to the existing static timeline setups:
 *       - Saved `trip.timeline` (if present)
 *       - LOCAL:         Leave → Breakfast → Visit → Lunch → Return
 *       - REGIONAL:      Leave → Border → Immigration → Currency → Fuel → Arrival → Accommodation
 *       - INTERNATIONAL: Airport → Check-in → Security → Immigration → Boarding → Departure → In flight → Arrival → Customs → Baggage → Hotel → Local transport
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ComponentProps } from 'react';
import type { Ionicons } from '@expo/vector-icons';

import { exploreDiscoverAI } from '@/src/firebase/callables';
import type { Trip } from '@/src/store/tripStore';
import type { TripType, ClassificationResult } from '@/src/services/trip/TripClassificationService';
import { airlineName } from '@/src/utils/airlineDisplay';

/* ════════════════════════════════════════════════════════════════════════════ */
/*  TYPES & STYLING                                                           */
/* ════════════════════════════════════════════════════════════════════════════ */

export type TimelineStepKind =
  | 'departure' | 'arrival' | 'stop' | 'border' | 'immigration'
  | 'currency' | 'fuel' | 'accommodation' | 'checkin' | 'security'
  | 'boarding' | 'inflight' | 'transit' | 'hotel' | 'local_transport'
  | 'activity' | 'meal' | 'return' | 'customs' | 'baggage' | 'lastmile'
  | 'generic';

export interface TimelineStep {
  key: string;
  kind: TimelineStepKind;
  time: string;
  title: string;
  meta: string;
  tag: string;
  tagColor: string;
  tagBg: string;
  iconColor: string;
  iconBg: string;
  connectorColor: string;
  badge?: string;
}

export type TimelineSource = 'ai' | 'cache' | 'static';

export interface OrchestratedTimelineResult {
  steps: TimelineStep[];
  source: TimelineSource;
  summary?: string;
  model?: string;
  generatedAt: string;
  aiUnavailableReason?: string;
}

export interface TimelineOrchestrationInput {
  trip: Trip;
  tripType: TripType;
  isLocal: boolean;
  isRegional: boolean;
  isInternational: boolean;
  isCompleted: boolean;
  isCancelled: boolean;
  flight?: any | null;
  weather?: any | null;
  alerts?: Array<{
    id?: string;
    title?: string;
    message?: string;
    severity?: string;
    active?: boolean;
  }>;
  classification?: ClassificationResult | null;
  /** Whether AI orchestration is active. If false, static setups are returned immediately. */
  aiActive?: boolean;
  /** Bypass cache and force fresh AI orchestration. */
  forceRefresh?: boolean;
}

export const STEP_STYLE: Record<TimelineStepKind, {
  icon: ComponentProps<typeof Ionicons>['name'];
  iconColor: string;
  iconBg: string;
  connectorColor: string;
  defaultTag: string;
  tagColor: string;
  tagBg: string;
}> = {
  departure: {
    icon: 'airplane-outline', iconColor: '#3B82F6', iconBg: 'rgba(59,130,246,0.40)',
    connectorColor: 'rgba(59,130,246,0.4)', defaultTag: 'On Track', tagColor: '#3B82F6', tagBg: 'rgba(59,130,246,0.12)',
  },
  arrival: {
    icon: 'location-outline', iconColor: '#22C55E', iconBg: 'rgba(34,197,94,0.40)',
    connectorColor: 'rgba(34,197,94,0.3)', defaultTag: 'Landing', tagColor: '#22C55E', tagBg: 'rgba(34,197,94,0.12)',
  },
  stop: {
    icon: 'pause-circle-outline', iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)',
    connectorColor: 'rgba(245,158,11,0.3)', defaultTag: 'Stop', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
  },
  border: {
    icon: 'trail-sign-outline', iconColor: '#F97316', iconBg: 'rgba(249,115,22,0.40)',
    connectorColor: 'rgba(249,115,22,0.3)', defaultTag: 'Border', tagColor: '#F97316', tagBg: 'rgba(249,115,22,0.12)',
  },
  immigration: {
    icon: 'document-text-outline', iconColor: '#8B5CF6', iconBg: 'rgba(139,92,246,0.40)',
    connectorColor: 'rgba(139,92,246,0.3)', defaultTag: 'Immigration', tagColor: '#8B5CF6', tagBg: 'rgba(139,92,246,0.12)',
  },
  currency: {
    icon: 'cash-outline', iconColor: '#14B8A6', iconBg: 'rgba(20,184,166,0.40)',
    connectorColor: 'rgba(20,184,166,0.3)', defaultTag: 'Currency', tagColor: '#14B8A6', tagBg: 'rgba(20,184,166,0.12)',
  },
  fuel: {
    icon: 'flash-outline', iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)',
    connectorColor: 'rgba(245,158,11,0.3)', defaultTag: 'Fuel', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
  },
  accommodation: {
    icon: 'bed-outline', iconColor: '#EC4899', iconBg: 'rgba(236,72,153,0.40)',
    connectorColor: 'rgba(236,72,153,0.3)', defaultTag: 'Stay', tagColor: '#EC4899', tagBg: 'rgba(236,72,153,0.12)',
  },
  checkin: {
    icon: 'person-circle-outline', iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)',
    connectorColor: 'rgba(245,158,11,0.3)', defaultTag: 'Check-in', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
  },
  security: {
    icon: 'shield-checkmark-outline', iconColor: '#8B5CF6', iconBg: 'rgba(139,92,246,0.40)',
    connectorColor: 'rgba(139,92,246,0.3)', defaultTag: 'Security', tagColor: '#8B5CF6', tagBg: 'rgba(139,92,246,0.12)',
  },
  boarding: {
    icon: 'enter-outline', iconColor: '#3B82F6', iconBg: 'rgba(59,130,246,0.40)',
    connectorColor: 'rgba(59,130,246,0.3)', defaultTag: 'Boarding', tagColor: '#3B82F6', tagBg: 'rgba(59,130,246,0.12)',
  },
  inflight: {
    icon: 'airplane', iconColor: '#60A5FA', iconBg: 'rgba(96,165,250,0.40)',
    connectorColor: 'rgba(96,165,250,0.25)', defaultTag: 'Monitoring', tagColor: '#60A5FA', tagBg: 'rgba(96,165,250,0.1)',
  },
  transit: {
    icon: 'swap-horizontal-outline', iconColor: '#A78BFA', iconBg: 'rgba(167,139,250,0.40)',
    connectorColor: 'rgba(167,139,250,0.3)', defaultTag: 'Transit', tagColor: '#A78BFA', tagBg: 'rgba(167,139,250,0.12)',
  },
  hotel: {
    icon: 'bed-outline', iconColor: '#EC4899', iconBg: 'rgba(236,72,153,0.40)',
    connectorColor: 'rgba(236,72,153,0.3)', defaultTag: 'Hotel', tagColor: '#EC4899', tagBg: 'rgba(236,72,153,0.12)',
  },
  local_transport: {
    icon: 'car-outline', iconColor: '#A855F7', iconBg: 'rgba(168,85,247,0.40)',
    connectorColor: 'rgba(168,85,247,0.3)', defaultTag: 'Transport', tagColor: '#A855F7', tagBg: 'rgba(168,85,247,0.12)',
  },
  activity: {
    icon: 'walk-outline', iconColor: '#22C55E', iconBg: 'rgba(34,197,94,0.40)',
    connectorColor: 'rgba(34,197,94,0.3)', defaultTag: 'Activity', tagColor: '#22C55E', tagBg: 'rgba(34,197,94,0.12)',
  },
  meal: {
    icon: 'restaurant-outline', iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)',
    connectorColor: 'rgba(245,158,11,0.3)', defaultTag: 'Meal', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
  },
  return: {
    icon: 'return-down-back-outline', iconColor: '#64748B', iconBg: 'rgba(100,116,139,0.40)',
    connectorColor: 'rgba(100,116,139,0.3)', defaultTag: 'Return', tagColor: '#64748B', tagBg: 'rgba(100,116,139,0.12)',
  },
  customs: {
    icon: 'document-text-outline', iconColor: '#F97316', iconBg: 'rgba(249,115,22,0.40)',
    connectorColor: 'rgba(249,115,22,0.3)', defaultTag: 'Customs', tagColor: '#F97316', tagBg: 'rgba(249,115,22,0.12)',
  },
  baggage: {
    icon: 'briefcase-outline', iconColor: '#14B8A6', iconBg: 'rgba(20,184,166,0.40)',
    connectorColor: 'rgba(20,184,166,0.3)', defaultTag: 'Baggage', tagColor: '#14B8A6', tagBg: 'rgba(20,184,166,0.12)',
  },
  lastmile: {
    icon: 'car-outline', iconColor: '#A855F7', iconBg: 'rgba(168,85,247,0.40)',
    connectorColor: 'rgba(168,85,247,0.3)', defaultTag: 'Last Mile', tagColor: '#A855F7', tagBg: 'rgba(168,85,247,0.12)',
  },
  generic: {
    icon: 'ellipse-outline', iconColor: '#94A3B8', iconBg: 'rgba(148,163,184,0.40)',
    connectorColor: 'rgba(148,163,184,0.2)', defaultTag: 'Scheduled', tagColor: '#94A3B8', tagBg: 'rgba(148,163,184,0.1)',
  },
};

const VALID_STEP_KINDS = new Set<TimelineStepKind>(Object.keys(STEP_STYLE) as TimelineStepKind[]);

/* ════════════════════════════════════════════════════════════════════════════ */
/*  HELPERS                                                                   */
/* ════════════════════════════════════════════════════════════════════════════ */

function fmt(d: Date): string {
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function addMinutes(d: Date, mins: number): Date {
  return new Date(d.getTime() + mins * 60_000);
}

function parseDateSafe(value?: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function normalizeStepKind(raw: unknown): TimelineStepKind {
  if (typeof raw !== 'string') return 'generic';
  const cleaned = raw.trim().toLowerCase().replace(/[\s-]+/g, '_') as TimelineStepKind;
  return VALID_STEP_KINDS.has(cleaned) ? cleaned : 'generic';
}

function buildCompletedStep(
  isCompleted: boolean,
  dep: Date | null,
  arr: Date | null,
): TimelineStep {
  const completedTime = arr ? addMinutes(arr, 60) : (dep ? addMinutes(dep, 240) : new Date());
  return {
    key: 'completed',
    kind: 'generic',
    time: fmt(completedTime),
    title: isCompleted ? 'Trip complete' : 'Trip cancelled',
    meta: isCompleted ? 'All trip phases completed successfully' : 'This trip was cancelled',
    tag: isCompleted ? 'Completed ✓' : 'Cancelled ✗',
    tagColor: '#64748B',
    tagBg: 'rgba(100,116,139,0.12)',
    iconColor: '#64748B',
    iconBg: 'rgba(100,116,139,0.40)',
    connectorColor: 'rgba(100,116,139,0.2)',
  };
}

/* ════════════════════════════════════════════════════════════════════════════ */
/*  EXISTING STATIC TIMELINE SETUPS (FALLBACK WHEN AI IS INACTIVE)            */
/* ════════════════════════════════════════════════════════════════════════════ */

function buildLocalTimeline(trip: Trip, dep: Date | null, _arr: Date | null): TimelineStep[] {
  const steps: TimelineStep[] = [];

  if (dep) {
    steps.push({
      key: 'leave', kind: 'departure', time: fmt(dep),
      title: `Leave ${trip.from}`, meta: 'Start your road trip',
      tag: 'Departure', tagColor: '#3B82F6', tagBg: 'rgba(59,130,246,0.12)',
      iconColor: '#3B82F6', iconBg: 'rgba(59,130,246,0.40)', connectorColor: 'rgba(59,130,246,0.3)',
    });
    steps.push({
      key: 'breakfast', kind: 'meal', time: fmt(addMinutes(dep, 90)),
      title: 'Stop for breakfast', meta: 'Enjoy a meal along the way',
      tag: 'Stop', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
      iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)', connectorColor: 'rgba(245,158,11,0.3)',
    });
    steps.push({
      key: 'visit', kind: 'activity', time: fmt(addMinutes(dep, 150)),
      title: `Visit ${trip.to}`, meta: 'Explore the destination',
      tag: 'Activity', tagColor: '#22C55E', tagBg: 'rgba(34,197,94,0.12)',
      iconColor: '#22C55E', iconBg: 'rgba(34,197,94,0.40)', connectorColor: 'rgba(34,197,94,0.3)',
    });
    steps.push({
      key: 'lunch', kind: 'meal', time: fmt(addMinutes(dep, 300)),
      title: 'Lunch', meta: 'Local cuisine experience',
      tag: 'Meal', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
      iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)', connectorColor: 'rgba(245,158,11,0.3)',
    });
    steps.push({
      key: 'return', kind: 'return', time: fmt(addMinutes(dep, 600)),
      title: 'Return', meta: 'Head back home',
      tag: 'Return', tagColor: '#64748B', tagBg: 'rgba(100,116,139,0.12)',
      iconColor: '#64748B', iconBg: 'rgba(100,116,139,0.40)', connectorColor: 'rgba(100,116,139,0.3)',
    });
  }

  return steps;
}

function buildRegionalTimeline(trip: Trip, dep: Date | null, arr: Date | null): TimelineStep[] {
  const steps: TimelineStep[] = [];

  if (dep) {
    steps.push({
      key: 'depart', kind: 'departure', time: fmt(dep),
      title: `Leave ${trip.from}`, meta: 'Start your regional journey',
      tag: 'Departure', tagColor: '#3B82F6', tagBg: 'rgba(59,130,246,0.12)',
      iconColor: '#3B82F6', iconBg: 'rgba(59,130,246,0.40)', connectorColor: 'rgba(59,130,246,0.3)',
    });
    steps.push({
      key: 'border', kind: 'border', time: fmt(addMinutes(dep, 120)),
      title: 'Border crossing', meta: 'Present passport and vehicle documents',
      tag: 'Required', tagColor: '#F97316', tagBg: 'rgba(249,115,22,0.12)',
      iconColor: '#F97316', iconBg: 'rgba(249,115,22,0.40)', connectorColor: 'rgba(249,115,22,0.3)',
    });
    steps.push({
      key: 'immigration', kind: 'immigration', time: fmt(addMinutes(dep, 150)),
      title: 'Immigration', meta: 'Passport stamping and entry processing',
      tag: 'Required', tagColor: '#8B5CF6', tagBg: 'rgba(139,92,246,0.12)',
      iconColor: '#8B5CF6', iconBg: 'rgba(139,92,246,0.40)', connectorColor: 'rgba(139,92,246,0.3)',
    });
    steps.push({
      key: 'currency', kind: 'currency', time: fmt(addMinutes(dep, 180)),
      title: 'Currency exchange', meta: 'Convert to local currency',
      tag: 'Optional', tagColor: '#14B8A6', tagBg: 'rgba(20,184,166,0.12)',
      iconColor: '#14B8A6', iconBg: 'rgba(20,184,166,0.40)', connectorColor: 'rgba(20,184,166,0.3)',
    });
    steps.push({
      key: 'fuel', kind: 'fuel', time: fmt(addMinutes(dep, 240)),
      title: 'Fuel stop', meta: 'Refuel before continuing',
      tag: 'Stop', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
      iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)', connectorColor: 'rgba(245,158,11,0.3)',
    });
    if (arr) {
      steps.push({
        key: 'arrive', kind: 'arrival', time: fmt(arr),
        title: `Arrive at ${trip.to}`, meta: 'Destination reached',
        tag: 'Arrival', tagColor: '#22C55E', tagBg: 'rgba(34,197,94,0.12)',
        iconColor: '#22C55E', iconBg: 'rgba(34,197,94,0.40)', connectorColor: 'rgba(34,197,94,0.3)',
      });
      steps.push({
        key: 'accommodation', kind: 'accommodation', time: fmt(addMinutes(arr, 30)),
        title: 'Check into accommodation', meta: 'Settle in and rest',
        tag: 'Stay', tagColor: '#EC4899', tagBg: 'rgba(236,72,153,0.12)',
        iconColor: '#EC4899', iconBg: 'rgba(236,72,153,0.40)', connectorColor: 'rgba(236,72,153,0.3)',
      });
    }
  }

  return steps;
}

function buildInternationalTimeline(trip: Trip, dep: Date | null, arr: Date | null, flight: any): TimelineStep[] {
  const steps: TimelineStep[] = [];
  const gate = flight?.gate ?? null;
  const terminal = flight?.terminal ?? null;
  const delayMin = flight?.delayMinutes ?? null;

  if (dep) {
    steps.push({
      key: 'airport_arrival', kind: 'checkin', time: fmt(addMinutes(dep, -180)),
      title: 'Airport arrival', meta: terminal ? `Terminal ${terminal}` : 'Arrive 3 hours early',
      tag: 'Be early', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
      iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)', connectorColor: 'rgba(245,158,11,0.3)',
    });
    steps.push({
      key: 'checkin', kind: 'checkin', time: fmt(addMinutes(dep, -150)),
      title: 'Check-in', meta: trip?.flightNumber ? `${airlineName(trip.airline)} ${trip.flightNumber}`.trim() : 'Online or airport desk',
      tag: 'Do this first', tagColor: '#F59E0B', tagBg: 'rgba(245,158,11,0.12)',
      iconColor: '#F59E0B', iconBg: 'rgba(245,158,11,0.40)', connectorColor: 'rgba(245,158,11,0.3)',
    });
    steps.push({
      key: 'security', kind: 'security', time: fmt(addMinutes(dep, -120)),
      title: 'Security screening', meta: terminal ? `Terminal ${terminal}` : 'Allow 45–60 min',
      tag: 'Be early', tagColor: '#8B5CF6', tagBg: 'rgba(139,92,246,0.12)',
      iconColor: '#8B5CF6', iconBg: 'rgba(139,92,246,0.40)', connectorColor: 'rgba(139,92,246,0.3)',
    });
    steps.push({
      key: 'immigration', kind: 'immigration', time: fmt(addMinutes(dep, -90)),
      title: 'Immigration (outbound)', meta: 'Passport control for international travel',
      tag: 'Required', tagColor: '#8B5CF6', tagBg: 'rgba(139,92,246,0.12)',
      iconColor: '#8B5CF6', iconBg: 'rgba(139,92,246,0.40)', connectorColor: 'rgba(139,92,246,0.3)',
    });
    steps.push({
      key: 'boarding', kind: 'boarding', time: fmt(addMinutes(dep, -45)),
      title: 'Boarding', meta: gate ? `Gate ${gate}${terminal ? ` · Terminal ${terminal}` : ''}` : 'Check departure board',
      tag: gate ? `Gate ${gate}` : 'Pending', tagColor: '#3B82F6', tagBg: 'rgba(59,130,246,0.12)',
      iconColor: '#3B82F6', iconBg: 'rgba(59,130,246,0.40)', connectorColor: 'rgba(59,130,246,0.3)',
    });
    steps.push({
      key: 'departure', kind: 'departure', time: fmt(dep),
      title: 'Flight departure', meta: trip?.flightNumber ? `${airlineName(trip.airline)} ${trip.flightNumber}`.trim() : 'Scheduled departure',
      tag: delayMin && delayMin >= 30 ? 'Delayed' : 'On Track',
      tagColor: delayMin && delayMin >= 30 ? '#F59E0B' : '#22C55E',
      tagBg: delayMin && delayMin >= 30 ? 'rgba(245,158,11,0.12)' : 'rgba(34,197,94,0.12)',
      iconColor: '#3B82F6', iconBg: 'rgba(59,130,246,0.40)', connectorColor: 'rgba(59,130,246,0.4)',
      badge: delayMin && delayMin > 0 ? `+${delayMin} min delay` : undefined,
    });
    steps.push({
      key: 'inflight', kind: 'inflight', time: '···',
      title: 'In flight', meta: 'Live monitoring & disruption alerts',
      tag: 'Monitoring', tagColor: '#60A5FA', tagBg: 'rgba(96,165,250,0.1)',
      iconColor: '#60A5FA', iconBg: 'rgba(96,165,250,0.40)', connectorColor: 'rgba(96,165,250,0.25)',
    });
  }

  if (arr) {
    steps.push({
      key: 'arrival', kind: 'arrival', time: fmt(arr),
      title: 'Arrival', meta: trip?.to ? `Landing at ${trip.to}` : 'Landing',
      tag: 'Expected', tagColor: '#22C55E', tagBg: 'rgba(34,197,94,0.12)',
      iconColor: '#22C55E', iconBg: 'rgba(34,197,94,0.40)', connectorColor: 'rgba(34,197,94,0.3)',
    });
    steps.push({
      key: 'customs', kind: 'customs', time: fmt(addMinutes(arr, 15)),
      title: 'Immigration & Customs', meta: 'Have your passport and documents ready',
      tag: 'Required', tagColor: '#F97316', tagBg: 'rgba(249,115,22,0.12)',
      iconColor: '#F97316', iconBg: 'rgba(249,115,22,0.40)', connectorColor: 'rgba(249,115,22,0.3)',
    });
    steps.push({
      key: 'baggage', kind: 'baggage', time: fmt(addMinutes(arr, 35)),
      title: 'Baggage claim', meta: 'Collect checked bags at the carousel',
      tag: 'After landing', tagColor: '#14B8A6', tagBg: 'rgba(20,184,166,0.12)',
      iconColor: '#14B8A6', iconBg: 'rgba(20,184,166,0.40)', connectorColor: 'rgba(20,184,166,0.3)',
    });
    steps.push({
      key: 'hotel', kind: 'hotel', time: fmt(addMinutes(arr, 90)),
      title: 'Hotel check-in', meta: 'Settle into your accommodation',
      tag: 'Stay', tagColor: '#EC4899', tagBg: 'rgba(236,72,153,0.12)',
      iconColor: '#EC4899', iconBg: 'rgba(236,72,153,0.40)', connectorColor: 'rgba(236,72,153,0.3)',
    });
    steps.push({
      key: 'local_transport', kind: 'local_transport', time: fmt(addMinutes(arr, 120)),
      title: 'Local transport', meta: 'Explore the city — metro, taxi, or walking',
      tag: 'Explore', tagColor: '#A855F7', tagBg: 'rgba(168,85,247,0.12)',
      iconColor: '#A855F7', iconBg: 'rgba(168,85,247,0.40)', connectorColor: 'rgba(168,85,247,0.3)',
    });
  }

  return steps;
}

/**
 * Builds the exact static timeline setup (used as fallback whenever AI is inactive or unavailable).
 */
export function buildStaticTimeline(input: {
  trip: Trip | null;
  isLocal: boolean;
  isRegional: boolean;
  isInternational: boolean;
  isCompleted: boolean;
  isCancelled: boolean;
  flight?: any | null;
}): TimelineStep[] {
  const { trip, isLocal, isRegional, isCompleted, isCancelled, flight } = input;
  if (!trip) return [];

  const dep = parseDateSafe(trip.departureTime);
  const arr = parseDateSafe(trip.arrivalTime);
  const isCompletedOrCancelled = isCompleted || isCancelled;

  // If trip has a saved timeline array, preserve existing behavior
  const savedTimeline = Array.isArray(trip.timeline) && trip.timeline.length > 0
    ? trip.timeline
        .filter((t: any) => typeof t?.at === 'string' && typeof t?.label === 'string')
        .map((t: any) => {
          const kind = normalizeStepKind(t.kind);
          const style = STEP_STYLE[kind];
          return {
            key: `${t.at}_${t.kind ?? 'item'}`,
            kind,
            time: fmt(new Date(t.at)),
            title: String(t.label),
            meta: String(t.kind ?? 'timeline'),
            tag: style.defaultTag,
            tagColor: style.tagColor,
            tagBg: style.tagBg,
            iconColor: style.iconColor,
            iconBg: style.iconBg,
            connectorColor: style.connectorColor,
          } as TimelineStep;
        })
    : null;

  if (savedTimeline && savedTimeline.length > 0) return savedTimeline;

  let generated: TimelineStep[];
  if (isLocal) {
    generated = buildLocalTimeline(trip, dep, arr);
  } else if (isRegional) {
    generated = buildRegionalTimeline(trip, dep, arr);
  } else {
    generated = buildInternationalTimeline(trip, dep, arr, flight);
  }

  if (isCompletedOrCancelled) {
    generated.push(buildCompletedStep(isCompleted, dep, arr));
  }

  return generated;
}

/* ════════════════════════════════════════════════════════════════════════════ */
/*  AI TIMELINE ORCHESTRATOR                                                  */
/* ════════════════════════════════════════════════════════════════════════════ */

interface RawAITimelineStep {
  key?: string;
  kind?: string;
  time?: string;
  title?: string;
  meta?: string;
  tag?: string;
  badge?: string | null;
}

interface RawAITimelineResponse {
  summary?: string;
  steps?: RawAITimelineStep[];
}

interface CacheEntry {
  signature: string;
  steps: TimelineStep[];
  summary?: string;
  model?: string;
  generatedAt: string;
  expiresAt: number;
}

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const STORAGE_PREFIX = 'tics_ai_timeline_v1_';

const SYSTEM_PROMPT = `You are the TICS AI Timeline Orchestrator. Your job is to dynamically orchestrate a realistic, practical, chronological travel timeline for a traveler's specific trip.

Return ONLY valid JSON matching this exact schema (no markdown, no code fences, no extra text):
{
  "summary": "One concise sentence summarizing the orchestrated plan (max 110 chars)",
  "steps": [
    {
      "key": "unique_snake_case_id",
      "kind": "one of: departure | arrival | stop | border | immigration | currency | fuel | accommodation | checkin | security | boarding | inflight | transit | hotel | local_transport | activity | meal | return | customs | baggage | lastmile | generic",
      "time": "Formatted local time like '08:30 AM' or '14:15' or '···' for in-flight",
      "title": "Concise action title (3-6 words)",
      "meta": "Actionable, trip-specific guidance referencing real places, flight/gate/terminal, hotel, weather, or alerts (max 110 chars)",
      "tag": "Short 1-2 word badge (e.g., 'On Track', 'Delayed', 'Required', 'Be Early', 'Weather Tip', 'Stay', 'Meal', 'Explore')",
      "badge": "Optional short warning/alert callout string (e.g., '+45 min delay', 'Rain expected', 'Gate B12') or omit if none"
    }
  ]
}

Rules:
- Anchor all step times accurately around the actual departureTime and arrivalTime provided.
- Tailor steps to the Trip Type:
  * LOCAL: road/local journey steps (departure, scenic/fuel/meal stops suited to the time of day, destination activity, return if same-day).
  * REGIONAL: cross-border journey steps (departure, border/immigration documents, currency exchange for destination currency, rest/fuel stops, arrival, accommodation).
  * INTERNATIONAL: full airport-to-hotel orchestration (airport arrival adjusted for international buffers, check-in, security, outbound immigration, boarding with gate/terminal if known, flight departure, in-flight, arrival, customs/immigration, baggage, last-mile transport, hotel check-in using actual hotel name if provided).
- Factor in live flight delays, gate/terminal info, destination weather conditions, and active alerts directly into step timing, meta, tags, and warning badges.
- If the trip has existing saved timeline events, weave them into the orchestrated timeline rather than ignoring them.
- Produce between 5 and 12 well-paced steps in strict chronological order.`;

export class AITimelineOrchestrator {
  private memoryCache = new Map<string, CacheEntry>();

  /**
   * Orchestrate a timeline for the given trip.
   * Uses AI when `aiActive` is true (default) and Gemini responds cleanly;
   * automatically falls back to the existing static timeline setups otherwise.
   */
  async orchestrate(input: TimelineOrchestrationInput): Promise<OrchestratedTimelineResult> {
    const nowIso = new Date().toISOString();
    const aiActive = input.aiActive !== false;

    // If AI is explicitly inactive, immediately return the existing static setup
    if (!aiActive) {
      return {
        steps: buildStaticTimeline(input),
        source: 'static',
        generatedAt: nowIso,
        aiUnavailableReason: 'AI orchestration is turned off',
      };
    }

    const signature = this.buildContextSignature(input);

    // 1. Check cache unless force-refreshing
    if (!input.forceRefresh) {
      const cached = await this.getCached(input.trip.id, signature);
      if (cached) {
        return {
          steps: cached.steps,
          source: 'cache',
          summary: cached.summary,
          model: cached.model,
          generatedAt: cached.generatedAt,
        };
      }
    }

    // 2. Call Gemini via stateless Firebase callable (`exploreDiscoverAI`)
    try {
      const userPrompt = this.buildUserPrompt(input);
      const res = await exploreDiscoverAI({
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        maxOutputTokens: 1800,
        temperature: 0.35,
      });

      if (!res?.text) {
        throw new Error('Empty AI response');
      }

      const parsed = this.parseAIResponse(res.text);
      const steps = this.normalizeAISteps(parsed.steps ?? [], input);

      if (steps.length === 0) {
        throw new Error('AI returned no valid timeline steps');
      }

      const summary = typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : undefined;

      await this.setCache(input.trip.id, {
        signature,
        steps,
        summary,
        model: res.model || undefined,
        generatedAt: nowIso,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });

      return {
        steps,
        source: 'ai',
        summary,
        model: res.model || undefined,
        generatedAt: nowIso,
      };
    } catch (err: any) {
      const reason = err?.message ? String(err.message) : 'AI service unavailable';
      console.warn('[AITimelineOrchestrator] AI unavailable, keeping static timeline setup:', reason);

      return {
        steps: buildStaticTimeline(input),
        source: 'static',
        generatedAt: nowIso,
        aiUnavailableReason: reason,
      };
    }
  }

  /**
   * Build a deterministic cache key signature reflecting live trip state.
   */
  private buildContextSignature(input: TimelineOrchestrationInput): string {
    const { trip, tripType, isCompleted, isCancelled, flight, weather, alerts } = input;
    const activeAlerts = (alerts ?? []).filter((a) => a.active !== false);
    return [
      trip.id,
      tripType,
      trip.from,
      trip.to,
      trip.departureTime,
      trip.arrivalTime,
      trip.flightNumber ?? '',
      trip.hotelName ?? '',
      isCompleted ? 'completed' : isCancelled ? 'cancelled' : (trip.status ?? 'active'),
      flight?.status ?? '',
      flight?.gate ?? '',
      flight?.terminal ?? '',
      flight?.delayMinutes ?? 0,
      weather?.tempC != null ? Math.round(weather.tempC) : '',
      weather?.description ?? '',
      activeAlerts.length,
    ].join('|');
  }

  /**
   * Build the structured context prompt for Gemini.
   */
  private buildUserPrompt(input: TimelineOrchestrationInput): string {
    const { trip, tripType, isCompleted, isCancelled, flight, weather, alerts, classification } = input;
    const dep = parseDateSafe(trip.departureTime);
    const arr = parseDateSafe(trip.arrivalTime);
    const destInfo = classification?.destinationCountryInfo;

    const lines: string[] = [
      '=== TRIP DETAILS ===',
      `Title: ${trip.title}`,
      `Trip Type: ${tripType}`,
      `Status: ${isCompleted ? 'completed' : isCancelled ? 'cancelled' : (trip.status ?? 'upcoming')}`,
      `From: ${trip.from}${trip.departureAirport?.airportCode ? ` (${trip.departureAirport.airportCode})` : ''}`,
      `To: ${trip.to}${trip.destinationAirport?.airportCode ? ` (${trip.destinationAirport.airportCode})` : ''}`,
      `Departure: ${dep ? dep.toLocaleString() : (trip.departureTime || 'Unknown')}`,
      `Arrival: ${arr ? arr.toLocaleString() : (trip.arrivalTime || 'Unknown')}`,
    ];

    if (trip.flightNumber || trip.airline) {
      lines.push(`Flight: ${airlineName(trip.airline)} ${trip.flightNumber ?? ''}`.trim());
    }
    if (trip.hotelName || (trip.hotels && trip.hotels.length > 0)) {
      const hotelNames = [
        trip.hotelName,
        ...(trip.hotels ?? []).map((h) => h.name),
      ].filter(Boolean);
      if (hotelNames.length > 0) {
        lines.push(`Accommodation: ${hotelNames.join(', ')}`);
      }
    }
    if (trip.passengers) {
      lines.push(`Passengers: ${trip.passengers}`);
    }
    if (destInfo) {
      const metaParts = [
        classification?.destinationCountry ? `Country: ${classification.destinationCountry}` : null,
        destInfo.currency ? `Currency: ${destInfo.currency}` : null,
        destInfo.timezone ? `Timezone: ${destInfo.timezone}` : null,
        destInfo.language ? `Language: ${destInfo.language}` : null,
      ].filter(Boolean);
      if (metaParts.length > 0) {
        lines.push(`Destination Info: ${metaParts.join(' | ')}`);
      }
    }

    if (flight) {
      lines.push('', '=== LIVE FLIGHT MONITORING ===');
      if (flight.status) lines.push(`Flight Status: ${flight.status}`);
      if (flight.terminal) lines.push(`Terminal: ${flight.terminal}`);
      if (flight.gate) lines.push(`Gate: ${flight.gate}`);
      if (typeof flight.delayMinutes === 'number' && flight.delayMinutes > 0) {
        lines.push(`Delay: +${flight.delayMinutes} minutes`);
      }
    }

    if (weather) {
      lines.push('', '=== DESTINATION WEATHER ===');
      const temp = weather.tempC != null ? `${Math.round(weather.tempC)}°C` : 'Unknown';
      lines.push(`Conditions: ${temp}${weather.description ? `, ${weather.description}` : ''}${weather.label ? ` (${weather.label})` : ''}`);
      if (weather.riskSummary) {
        lines.push(`Weather Advisory: ${weather.riskSummary}`);
      }
    }

    const activeAlerts = (alerts ?? []).filter((a) => a.active !== false);
    if (activeAlerts.length > 0) {
      lines.push('', '=== ACTIVE ALERTS ===');
      activeAlerts.slice(0, 4).forEach((a) => {
        lines.push(`- [${a.severity ?? 'info'}] ${a.title ?? 'Alert'}: ${a.message ?? ''}`);
      });
    }

    if (Array.isArray(trip.timeline) && trip.timeline.length > 0) {
      lines.push('', '=== EXISTING SAVED TIMELINE ITEMS ===');
      trip.timeline.slice(0, 8).forEach((item) => {
        lines.push(`- ${item.at}: ${item.label} (${item.kind})`);
      });
    }

    lines.push(
      '',
      `Current local time: ${new Date().toLocaleString()}`,
      'Orchestrate the optimal chronological timeline JSON for this trip now.',
    );

    return lines.join('\n');
  }

  /**
   * Parse Gemini JSON response defensively.
   */
  private parseAIResponse(text: string): RawAITimelineResponse {
    try {
      return JSON.parse(text);
    } catch {
      const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (fenced) {
        try {
          return JSON.parse(fenced[1]);
        } catch {
          // continue
        }
      }
      const objMatch = text.match(/\{[\s\S]*"steps"[\s\S]*\}/);
      if (objMatch) {
        return JSON.parse(objMatch[0]);
      }
      throw new Error('Invalid JSON in AI timeline response');
    }
  }

  /**
   * Validate and style raw AI steps into UI-ready TimelineStep items.
   */
  private normalizeAISteps(
    rawSteps: RawAITimelineStep[],
    input: TimelineOrchestrationInput,
  ): TimelineStep[] {
    if (!Array.isArray(rawSteps)) return [];

    const usedKeys = new Set<string>();
    const steps: TimelineStep[] = [];

    for (let i = 0; i < rawSteps.length; i++) {
      const item = rawSteps[i];
      if (!item || typeof item !== 'object') continue;

      const title = typeof item.title === 'string' ? item.title.trim() : '';
      const meta = typeof item.meta === 'string' ? item.meta.trim() : '';
      if (!title) continue;

      const kind = normalizeStepKind(item.kind);
      const style = STEP_STYLE[kind];
      const time = typeof item.time === 'string' && item.time.trim() ? item.time.trim() : '—';
      const tag = typeof item.tag === 'string' && item.tag.trim() ? item.tag.trim() : style.defaultTag;
      const badge = typeof item.badge === 'string' && item.badge.trim() ? item.badge.trim() : undefined;

      let baseKey = typeof item.key === 'string' && item.key.trim()
        ? item.key.trim().replace(/[^a-zA-Z0-9_-]/g, '_')
        : `${kind}_${i}`;
      while (usedKeys.has(baseKey)) {
        baseKey = `${baseKey}_${i}`;
      }
      usedKeys.add(baseKey);

      const isDelayedTag = /delay|warning|alert|risk|cancel/i.test(tag);
      const tagColor = isDelayedTag ? '#F59E0B' : style.tagColor;
      const tagBg = isDelayedTag ? 'rgba(245,158,11,0.12)' : style.tagBg;

      steps.push({
        key: baseKey,
        kind,
        time,
        title,
        meta: meta || style.defaultTag,
        tag,
        tagColor,
        tagBg,
        iconColor: style.iconColor,
        iconBg: style.iconBg,
        connectorColor: style.connectorColor,
        badge,
      });
    }

    // Ensure completed/cancelled marker is present if trip is finished
    if ((input.isCompleted || input.isCancelled) && steps.length > 0) {
      const hasTerminalStep = steps.some((s) => /complete|cancel/i.test(s.title) || /complete|cancel/i.test(s.tag));
      if (!hasTerminalStep) {
        const dep = parseDateSafe(input.trip.departureTime);
        const arr = parseDateSafe(input.trip.arrivalTime);
        steps.push(buildCompletedStep(input.isCompleted, dep, arr));
      }
    }

    return steps;
  }

  private async getCached(tripId: string, signature: string): Promise<CacheEntry | null> {
    const now = Date.now();
    const mem = this.memoryCache.get(tripId);
    if (mem && mem.signature === signature && mem.expiresAt > now) {
      return mem;
    }

    try {
      const raw = await AsyncStorage.getItem(`${STORAGE_PREFIX}${tripId}`);
      if (!raw) return null;
      const parsed: CacheEntry = JSON.parse(raw);
      if (parsed && parsed.signature === signature && parsed.expiresAt > now && Array.isArray(parsed.steps) && parsed.steps.length > 0) {
        this.memoryCache.set(tripId, parsed);
        return parsed;
      }
    } catch {
      // Ignore storage read errors
    }

    return null;
  }

  private async setCache(tripId: string, entry: CacheEntry): Promise<void> {
    this.memoryCache.set(tripId, entry);
    try {
      await AsyncStorage.setItem(`${STORAGE_PREFIX}${tripId}`, JSON.stringify(entry));
    } catch {
      // Ignore storage write errors
    }
  }
}

export const aiTimelineOrchestrator = new AITimelineOrchestrator();
