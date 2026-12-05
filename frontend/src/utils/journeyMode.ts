/**
 * journeyMode.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure deterministic engine that derives the traveler's live Journey Mode
 * from their active/latest trip, flight telemetry, and Last Mile assignment.
 *
 * Powers context-morphing UI across DashboardScreen and contextual CTAs:
 *   - dreaming       : No upcoming/active trip (Explore, Saved, Passport)
 *   - pre_trip       : Upcoming trip > 12h before departure (Prep, Pickup, Hotel)
 *   - transit        : <= 12h before departure through landing (Live Flight, Gate, Recovery)
 *   - in_destination : Landed / pickup completed while in destination (Near Me, Chat, SOS)
 *   - post_trip      : Completed within last 72h (Trip Recap, Review Operator, Passport XP)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { Trip } from '@/src/store/tripStore';

export type JourneyModeId =
  | 'dreaming'
  | 'pre_trip'
  | 'transit'
  | 'in_destination'
  | 'post_trip';

export interface JourneyActionCta {
  id: string;
  label: string;
  icon: string;
  route: string;
  accent?: string;
}

export interface JourneyModeState {
  mode: JourneyModeId;
  badge: string;
  headline: string;
  subheadline: string;
  accentColor: string;
  accentBg: string;
  primaryCta: JourneyActionCta;
  secondaryCta: JourneyActionCta;
  highlights: string[];
  tripId?: string;
}

export interface JourneyModeInput {
  activeTrip: Trip | null;
  latestTrip: Trip | null;
  flightStatus?: string | null;
  delayMinutes?: number | null;
  assignmentStatus?: string | null;
  hasOperator?: boolean;
  hasHotel?: boolean;
  nowMs?: number;
}

const HOUR_MS = 60 * 60 * 1000;

function parseMs(iso?: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function computeJourneyMode(input: JourneyModeInput): JourneyModeState {
  const now = input.nowMs ?? Date.now();
  const trip = input.activeTrip;
  const latest = input.latestTrip;
  const flightStatus = String(input.flightStatus || '').toLowerCase();
  const assignmentStatus = String(input.assignmentStatus || '').toLowerCase();
  const delay = typeof input.delayMinutes === 'number' && Number.isFinite(input.delayMinutes)
    ? input.delayMinutes
    : 0;

  // 1. Active / Upcoming trip present
  const rawTripStatus = String(trip?.status || '').toLowerCase();
  if (trip && rawTripStatus !== 'completed' && rawTripStatus !== 'canceled' && rawTripStatus !== 'cancelled') {
    const depMs = parseMs(trip.departureTime);
    const arrMs = parseMs(trip.arrivalTime);
    const destLabel = trip.to || trip.title || 'your destination';
    const isDisrupted =
      delay >= 30 ||
      flightStatus === 'cancelled' ||
      flightStatus === 'canceled' ||
      flightStatus === 'diverted' ||
      trip.monitoringStatus === 'at_risk';

    // Landed or pickup completed -> In-Destination Mode
    const hasLanded =
      flightStatus === 'landed' ||
      assignmentStatus === 'completed' ||
      (arrMs != null && now >= arrMs + 30 * 60_000);

    if (hasLanded) {
      return {
        mode: 'in_destination',
        badge: 'IN DESTINATION',
        headline: `Welcome to ${destLabel}`,
        subheadline:
          assignmentStatus === 'completed'
            ? 'Airport pickup complete. Discover local spots, message your operator, or track your stay.'
            : 'You have arrived. Coordinate your pickup, explore nearby spots, or chat with your operator.',
        accentColor: '#10B981',
        accentBg: 'rgba(16,185,129,0.16)',
        primaryCta:
          assignmentStatus === 'completed'
            ? {
                id: 'near-me',
                label: 'Explore Near Me',
                icon: 'compass-outline',
                route: '/explore/nearby',
              }
            : {
                id: 'last-mile',
                label: 'Track Pickup',
                icon: 'car-outline',
                route: `/last-mile/${trip.id}`,
              },
        secondaryCta: {
          id: 'live-share',
          label: 'Share Live Link',
          icon: 'share-variant-outline',
          route: `/trips/${trip.id}`,
        },
        highlights: [
          input.hasHotel ? 'Hotel drop-off linked' : 'Add hotel for smart drop-off',
          input.hasOperator ? 'Operator desk connected' : 'Browse verified local operators',
        ],
        tripId: trip.id,
      };
    }

    // Within 12h of departure or actively flying -> Transit Mode
    const isTransitWindow =
      (depMs != null && depMs - now <= 12 * HOUR_MS) ||
      flightStatus === 'active' ||
      flightStatus === 'boarding' ||
      flightStatus === 'delayed' ||
      isDisrupted;

    if (isTransitWindow) {
      return {
        mode: 'transit',
        badge: isDisrupted ? 'DISRUPTION ACTIVE' : 'TRAVEL DAY · TRANSIT',
        headline: isDisrupted
          ? `${trip.flightNumber || 'Flight'} needs attention`
          : `Heading to ${destLabel}`,
        subheadline: isDisrupted
          ? `Delay/disruption detected${delay > 0 ? ` (+${delay}m)` : ''}. Shift your pickup and activate your recovery plan in one tap.`
          : 'Live flight telemetry, terminal weather, and ground pickup coordination are active.',
        accentColor: isDisrupted ? '#F59E0B' : '#3B82F6',
        accentBg: isDisrupted ? 'rgba(245,158,11,0.18)' : 'rgba(59,130,246,0.18)',
        primaryCta: isDisrupted
          ? {
              id: 'open-recovery',
              label: 'Open Recovery Plan',
              icon: 'shield-alert-outline',
              route: `/operator/recovery-trip/${trip.id}`,
            }
          : {
              id: 'live-monitor',
              label: 'Live Flight Board',
              icon: 'airplane-clock',
              route: `/monitoring/${trip.id}`,
            },
        secondaryCta: {
          id: 'pickup-sync',
          label: input.hasOperator ? 'Pickup & Chat' : 'Book Airport Pickup',
          icon: 'car-connected',
          route: `/last-mile/${trip.id}`,
        },
        highlights: [
          isDisrupted ? 'Auto pickup-shift ready' : '15-min live flight & weather sync',
          input.hasOperator ? 'Operator synced to arrival ETA' : 'Pre-book pickup before boarding',
        ],
        tripId: trip.id,
      };
    }

    // > 12h before departure -> Pre-Trip Mode
    const daysAway = depMs != null ? Math.max(1, Math.ceil((depMs - now) / (24 * HOUR_MS))) : null;
    return {
      mode: 'pre_trip',
      badge: daysAway ? `PRE-TRIP · T-${daysAway}D` : 'PRE-TRIP PREP',
      headline: `Prepare for ${destLabel}`,
      subheadline:
        'Lock in your verified airport pickup, link your hotel drop-off, and invite companions to track your trip.',
      accentColor: '#38BDF8',
      accentBg: 'rgba(56,189,248,0.16)',
      primaryCta: input.hasOperator
        ? {
            id: 'trip-hub',
            label: 'Trip Hub & Sharing',
            icon: 'briefcase-check-outline',
            route: `/trips/${trip.id}`,
          }
        : {
            id: 'match-operator',
            label: 'Pre-Book Pickup',
            icon: 'account-search-outline',
            route: `/operator/describe-trip?tripId=${encodeURIComponent(trip.id)}`,
          },
      secondaryCta: {
        id: 'ask-ai-prep',
        label: 'AI Packing & Tips',
        icon: 'briefcase',
        route: '/(tabs)/assistant',
      },
      highlights: [
        input.hasHotel ? 'Accommodation linked' : 'Add hotel in Trip Details',
        input.hasOperator ? 'Verified operator attached' : 'No pickup operator linked yet',
      ],
      tripId: trip.id,
    };
  }

  // 2. Recently completed trip (within 72h) -> Post-Trip Mode
  if (latest && latest.status === 'completed') {
    const arrMs = parseMs(latest.arrivalTime) ?? parseMs((latest as any).updatedAt);
    if (arrMs != null && now - arrMs <= 72 * HOUR_MS) {
      return {
        mode: 'post_trip',
        badge: 'TRIP COMPLETE · RECAP',
        headline: `Welcome back from ${latest.to || latest.title}`,
        subheadline:
          'Claim your Explorer Passport XP, review your operator, and save favorite spots for your next adventure.',
        accentColor: '#A855F7',
        accentBg: 'rgba(168,85,247,0.16)',
        primaryCta: {
          id: 'passport',
          label: 'View Travel Passport',
          icon: 'passport',
          route: '/(tabs)/profile',
        },
        secondaryCta: {
          id: 'explore-next',
          label: 'Plan Next Escape',
          icon: 'compass-outline',
          route: '/explore',
        },
        highlights: ['Trip XP credited to Passport', 'Verified review unlocks bonus XP'],
        tripId: latest.id,
      };
    }
  }

  // 3. Default -> Dreaming Mode
  return {
    mode: 'dreaming',
    badge: 'DREAMING MODE',
    headline: 'Where will TICS take you next?',
    subheadline:
      'Discover destinations, match with verified local operators, or import a booking confirmation in seconds.',
    accentColor: '#F59E0B',
    accentBg: 'rgba(245,158,11,0.15)',
    primaryCta: {
      id: 'explore-home',
      label: 'Explore Destinations',
      icon: 'compass-outline',
      route: '/explore',
    },
    secondaryCta: {
      id: 'add-trip',
      label: 'Import or Add Trip',
      icon: 'plus-circle-outline',
      route: '/trip/add',
    },
    highlights: ['Firestore-backed Explore', 'Verified operators ready on demand'],
  };
}
