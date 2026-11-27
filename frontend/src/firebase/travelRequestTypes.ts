/**
 * travelRequestTypes.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Types and option constants for the "Describe Your Trip" → Match Operators →
 * Submit Request workflow.
 *
 * A dedicated `travelRequests` collection is used because no existing
 * collection can hold the required fields (departure/return dates, traveler
 * count, trip type, required services, budget + currency). The document shape
 * reuses the conventions of `RideRequestDoc` (travelerId, operatorId,
 * destination, status, createdAt/updatedAt with serverTimestamp) so the
 * traveler app and operator portal stay consistent with the rest of TICS.
 */

import type { OperatorDoc } from './lastMileTypes';
import type { Id } from './types';
import type { TripDescriptionErrors } from '../utils/tripDescriptionValidation';

export type { TripDescriptionErrors };

/* ── Trip description (form draft) ─────────────────────────────────────────── */

export interface TripDestination {
  /** Destination display name (search selection or free text). */
  name: string;
  /** Country name when known from the destinations dataset. */
  country?: string;
  /** ISO country code when known (e.g. "UG"). */
  countryCode?: string;
  /** Firestore destinations document id when picked from search results. */
  destinationId?: string;
}

export interface TripDescription {
  destination: TripDestination;
  /** 'YYYY-MM-DD' */
  departureDate: string | null;
  /** 'YYYY-MM-DD' — optional (one-way / not yet decided). */
  returnDate: string | null;
  travelers: number;
  tripType: TripTypeKey;
  services: TripServiceKey[];
  /** Free-text details when "Other" service is selected. */
  otherServiceDetails: string;
  budgetMin: number | null;
  budgetMax: number | null;
  currency: string;
  notes: string;
}

/* ── Trip type categories ──────────────────────────────────────────────────────
 * The project has no user-facing trip-purpose enum (TripType is geographic:
 * LOCAL/REGIONAL/INTERNATIONAL) and Explore categories are Firestore data.
 * These stable keys drive matching and are shown as selectable chips.
 * ───────────────────────────────────────────────────────────────────────────── */

export const TRIP_TYPES = [
  { key: 'safari', label: 'Safari & wildlife' },
  { key: 'adventure', label: 'Adventure' },
  { key: 'cultural', label: 'Cultural experiences' },
  { key: 'leisure', label: 'Leisure & relaxation' },
  { key: 'business', label: 'Business travel' },
  { key: 'family', label: 'Family travel' },
  { key: 'other', label: 'Other' },
] as const;

export type TripTypeKey = (typeof TRIP_TYPES)[number]['key'];

/* ── Required services ────────────────────────────────────────────────────── */

export const TRIP_SERVICES = [
  { key: 'transport', label: 'Transport' },
  { key: 'accommodation', label: 'Accommodation' },
  { key: 'tour_guide', label: 'Tour guide' },
  { key: 'activities', label: 'Activities & excursions' },
  { key: 'airport_transfer', label: 'Airport transfers' },
  { key: 'full_package', label: 'Complete travel package' },
  { key: 'other', label: 'Other' },
] as const;

export type TripServiceKey = (typeof TRIP_SERVICES)[number]['key'];

/* ── Currencies (explicitly captured — never assumed) ─────────────────────── */

export const CURRENCIES = [
  'USD', 'EUR', 'GBP', 'UGX', 'KES', 'TZS', 'RWF', 'NGN',
  'GHS', 'ZAR', 'INR', 'AED', 'AUD', 'CAD', 'CHF', 'JPY',
] as const;

export type CurrencyCode = (typeof CURRENCIES)[number];

export const DEFAULT_CURRENCY: CurrencyCode = 'USD';

export const NOTES_MAX_LENGTH = 500;
export const OTHER_SERVICE_MAX_LENGTH = 200;
export const MAX_TRAVELERS = 99;

/* ── Travel request document ──────────────────────────────────────────────── */

/**
 * Status vocabulary (shared with the operator portal):
 *  - `pending`    Request submitted / awaiting operator response
 *  - `accepted`   Operator sent a proposal (quote) for the request
 *  - `confirmed`  Traveler accepted the proposal — this is a confirmed booking
 *  - `completed`  The booked service has been delivered
 *  - `declined`   Operator declined (`cancelled` is reserved for traveler
 *                 cancellation, as in rideRequests)
 *  - `cancelled`  Traveler (or operator, before confirmation) cancelled
 */
export type TravelRequestStatus =
  | 'pending'
  | 'accepted'
  | 'confirmed'
  | 'completed'
  | 'declined'
  | 'cancelled';

export interface TravelRequestResponse {
  decision: 'accepted' | 'declined';
  message?: string;
  /** Optional quote attached to an accepted proposal. */
  proposedPrice?: number | null;
  currency?: string | null;
  /** Free-text delivery window / itinerary note from the operator. */
  timeline?: string | null;
  /** Firestore Timestamp */
  respondedAt: any;
}

/** Shared display metadata so mobile surfaces use one status vocabulary. */
export const TRAVEL_REQUEST_STATUS_META: Record<
  TravelRequestStatus,
  { label: string; color: string; step: number }
> = {
  pending: { label: 'Awaiting operator', color: '#F59E0B', step: 0 },
  accepted: { label: 'Proposal received', color: '#3B82F6', step: 1 },
  confirmed: { label: 'Booking confirmed', color: '#22C55E', step: 2 },
  completed: { label: 'Service completed', color: '#8B5CF6', step: 3 },
  declined: { label: 'Declined', color: '#EF4444', step: 0 },
  cancelled: { label: 'Cancelled', color: '#64748b', step: 0 },
};

export interface TravelRequestDoc {
  id?: string;
  travelerId: Id;
  travelerName?: string | null;
  operatorId: Id;
  operatorName?: string;
  /** Optional link when the traveler has an existing TICS trip. */
  tripId?: Id | null;

  destination: string;
  destinationCountry?: string;
  destinationId?: string | null;

  /** 'YYYY-MM-DD' */
  departureDate: string;
  /** 'YYYY-MM-DD' */
  returnDate?: string | null;
  travelers: number;
  tripType: TripTypeKey;
  services: TripServiceKey[];
  otherServiceDetails?: string;

  budgetMin?: number | null;
  budgetMax?: number | null;
  currency?: string | null;
  notes?: string;

  status: TravelRequestStatus;
  operatorResponse?: TravelRequestResponse | null;

  /** Set when the traveler accepts the operator's proposal. */
  confirmedAt?: any;
  /** Set when the booked service is marked as delivered. */
  completedAt?: any;

  /** Firestore Timestamp */
  createdAt: any;
  /** Firestore Timestamp */
  updatedAt?: any;
}

/* ── Matching result ──────────────────────────────────────────────────────── */

export type MatchTier = 'strong' | 'possible' | 'alternative';

export interface MatchedOperator {
  operator: OperatorDoc & { id: string };
  /** 0..1 weighted score (deterministic — neutral 0.5 for unknown data). */
  score: number;
  tier: MatchTier;
  /** Human-readable reasons this operator matched the description. */
  reasons: string[];
  /** Honest limitations of the underlying data (never fabricated). */
  caveats: string[];
}
