/**
 * tripDescriptionValidation.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Validation for the "Tell us about your trip" form.
 *
 * Required: destination, departure date, ≥1 traveler, trip type, ≥1 service.
 * Optional: return date, budget, other-service details, additional notes.
 * Pure functions — no Firebase imports so they can be unit tested directly.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  MAX_TRAVELERS,
  NOTES_MAX_LENGTH,
  OTHER_SERVICE_MAX_LENGTH,
  TRIP_SERVICES,
  TRIP_TYPES,
  type TripDescription,
} from '@/src/firebase/travelRequestTypes';

export type TripDescriptionErrorKey =
  | 'destination'
  | 'departureDate'
  | 'returnDate'
  | 'travelers'
  | 'tripType'
  | 'services'
  | 'budget'
  | 'notes';

export type TripDescriptionErrors = Partial<Record<TripDescriptionErrorKey, string>>;

/** Parse a 'YYYY-MM-DD' string into a local Date (midnight). Null if invalid. */
export function parseDateOnly(value: string | null): Date | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) {
    return null;
  }
  return date;
}

/** 'YYYY-MM-DD' for a Date in local time. */
export function toDateOnly(date: Date): string {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Today at local midnight. */
export function todayOnly(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Human-friendly date label, e.g. "12 Mar 2026". */
export function formatDateOnly(value: string | null): string {
  const date = parseDateOnly(value);
  if (!date) return '';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function validateTripDescription(d: TripDescription): TripDescriptionErrors {
  const errors: TripDescriptionErrors = {};

  /* Destination — required free text (may originate from search) */
  if (!d.destination.name || !d.destination.name.trim()) {
    errors.destination = 'Where are you travelling to?';
  }

  /* Departure — required, not in the past */
  const departure = parseDateOnly(d.departureDate);
  if (!d.departureDate) {
    errors.departureDate = 'Pick your departure date.';
  } else if (!departure) {
    errors.departureDate = 'That date is not valid.';
  } else if (departure.getTime() < todayOnly().getTime()) {
    errors.departureDate = 'Departure cannot be in the past.';
  }

  /* Return — optional, but never before departure */
  const ret = parseDateOnly(d.returnDate);
  if (d.returnDate) {
    if (!ret) {
      errors.returnDate = 'That date is not valid.';
    } else if (departure && ret.getTime() < departure.getTime()) {
      errors.returnDate = 'Return cannot be before departure.';
    }
  }

  /* Travelers — integer, 1..MAX */
  if (
    !Number.isInteger(d.travelers) ||
    d.travelers < 1 ||
    d.travelers > MAX_TRAVELERS
  ) {
    errors.travelers = `Between 1 and ${MAX_TRAVELERS} travelers.`;
  }

  /* Trip type — must be a known category */
  if (!TRIP_TYPES.some((t) => t.key === d.tripType)) {
    errors.tripType = 'Choose the kind of trip.';
  }

  /* Services — at least one required for matching */
  if (!d.services.length) {
    errors.services = 'Pick at least one thing you need.';
  } else if (d.services.some((s) => !TRIP_SERVICES.some((rs) => rs.key === s))) {
    errors.services = 'Unknown service selected.';
  }

  /* Budget — both optional; when both set, min must not exceed max */
  const hasMin = d.budgetMin !== null && !Number.isNaN(d.budgetMin);
  const hasMax = d.budgetMax !== null && !Number.isNaN(d.budgetMax);
  if (hasMin && d.budgetMin! < 0) {
    errors.budget = 'Budget cannot be negative.';
  } else if (hasMax && d.budgetMax! < 0) {
    errors.budget = 'Budget cannot be negative.';
  } else if (hasMin && hasMax && d.budgetMin! > d.budgetMax!) {
    errors.budget = 'Minimum cannot exceed maximum.';
  }

  /* Optional text areas — length limits only */
  if (d.notes.length > NOTES_MAX_LENGTH) {
    errors.notes = `Keep this under ${NOTES_MAX_LENGTH} characters.`;
  }
  if (d.otherServiceDetails.length > OTHER_SERVICE_MAX_LENGTH) {
    errors.services = `Keep "Other" details under ${OTHER_SERVICE_MAX_LENGTH} characters.`;
  }

  return errors;
}

/** True when there is at least one error. */
export function hasTripDescriptionErrors(errors: TripDescriptionErrors): boolean {
  return Object.keys(errors).length > 0;
}
