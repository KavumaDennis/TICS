/**
 * OperatorMatchingService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Deterministic operator matching for the "Describe Your Trip" workflow.
 *
 * Pure scoring logic — this module intentionally has NO Firebase imports so it
 * can be executed directly in tests. Fetching operators and returning ranked
 * results is wrapped by `TravelRequestService.findMatchingOperators()`.
 *
 * Scoring (weights sum to 1.0, each factor is 0..1):
 *   destination/service-area 0.30 · required services 0.25 · trip type 0.15
 *   rating 0.10 · budget 0.10 · availability 0.05 · verification 0.05
 *
 * Rules honoured by the implementation:
 *  - Never fabricates ratings, verification, availability, prices or response
 *    times. Factors without underlying data score NEUTRAL (0.5) for everyone,
 *    so they can neither promote nor demote an operator.
 *  - Missing operator profile data is "unknown" (neutral), not a mismatch —
 *    only explicit contradicting data scores low.
 *  - Operators are ranked, never silently dropped; tiers:
 *      strong      score ≥ 0.65
 *      possible    score ≥ 0.55
 *      alternative below that (e.g. listed service area differs)
 *  - Ties break deterministically: known rating first, then name (A→Z).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  TRIP_SERVICES,
  TRIP_TYPES,
  type MatchedOperator,
  type MatchTier,
  type TripDescription,
} from '@/src/firebase/travelRequestTypes';
import type { OperatorDoc } from '@/src/firebase/lastMileTypes';

/* ── Weights ───────────────────────────────────────────────────────────────── */

export const MATCH_WEIGHTS = {
  destination: 0.3,
  services: 0.25,
  tripType: 0.15,
  rating: 0.1,
  budget: 0.1,
  availability: 0.05,
  verification: 0.05,
} as const;

export const TIER_STRONG_MIN = 0.65;
export const TIER_POSSIBLE_MIN = 0.55;

/** Neutral score used whenever the underlying data simply does not exist. */
const NEUTRAL = 0.5;

/* ── Keyword evidence tables ──────────────────────────────────────────────────
 * Used only when profile TEXT actually exists. A hit becomes a visible reason
 * ("Profile mentions …"); absence of text stays neutral.
 * ───────────────────────────────────────────────────────────────────────────── */

const SERVICE_KEYWORDS: Record<string, string[]> = {
  transport: ['transport', 'car ', 'cars', 'vehicle', 'driver', 'shuttle', 'transfer', 'fleet', 'pickup', 'safari van'],
  accommodation: ['lodge', 'hotel', 'accommodation', 'resort', 'camp', 'guesthouse', 'guest house', 'stay', 'bnb', 'villa', 'motel'],
  tour_guide: ['guide', 'guided', 'tour ', 'tours', 'tour operator', 'safari guide'],
  activities: ['activity', 'activities', 'excursion', 'adventure', 'hike', 'hiking', 'game drive', 'safari', 'trek', 'experience'],
  airport_transfer: ['airport', 'transfer', 'shuttle', 'pickup', 'drop-off', 'dropoff'],
  full_package: ['package', 'all-inclusive', 'all inclusive', 'full service', 'complete travel', 'end-to-end', 'one-stop'],
  other: [],
};

const TRIP_TYPE_KEYWORDS: Record<string, string[]> = {
  safari: ['safari', 'wildlife', 'game', 'national park', 'animal', 'birding', 'gorilla', 'chimpanzee'],
  adventure: ['adventure', 'hike', 'hiking', 'climb', 'climbing', 'raft', 'trek', 'mountain', 'kayak', 'bungee', 'zip'],
  cultural: ['cultural', 'culture', 'museum', 'heritage', 'community', 'tribe', 'history', 'craft', 'tradition'],
  leisure: ['beach', 'relax', 'spa', 'resort', 'leisure', 'wellness', 'sunset', 'island'],
  business: ['business', 'corporate', 'conference', 'meeting', 'executive', 'mice'],
  family: ['family', 'child', 'children', 'kids', 'playground', 'pool'],
  other: [],
};

/* ── Helpers ───────────────────────────────────────────────────────────────── */

function norm(value?: string | null): string {
  return (value || '').trim().toLowerCase();
}

function clamp01(n: number): number {
  if (Number.isNaN(n)) return NEUTRAL;
  return Math.max(0, Math.min(1, n));
}

/** Optional profile text blocks (only real fields are scanned). */
function profileText(op: OperatorDoc): string {
  return [op.name, op.lodgeName, op.description, op.location, op.country]
    .map(norm)
    .filter(Boolean)
    .join(' · ');
}

interface Factor {
  value: number;
  known: boolean;
  reason?: string;
  caveat?: string;
}

/* ── Factor 1 — destination / service-area compatibility (0.30) ───────────── */

function scoreDestination(op: OperatorDoc, trip: TripDescription): Factor {
  const destCountry = norm(trip.destination.country);
  const destCode = norm(trip.destination.countryCode).toUpperCase();
  const opCountry = norm(op.country);
  const opLocation = norm(op.location);

  // Nothing to compare against on either side → neutral.
  if (!destCountry && !destCode) {
    return { value: NEUTRAL, known: false, caveat: 'Destination country unknown — service area not compared.' };
  }
  if (!opCountry && !opLocation) {
    return { value: NEUTRAL, known: false, caveat: 'Service area not listed by this operator.' };
  }

  const countryMatch =
    (!!opCountry && !!destCountry && opCountry === destCountry) ||
    (!!opCountry && !!destCode && opCountry === destCode) ||
    (!!opCountry && !!destCountry && (opCountry.includes(destCountry) || destCountry.includes(opCountry))) ||
    (!!opLocation && !!destCountry && opLocation.includes(destCountry));

  if (countryMatch) {
    return {
      value: 1,
      known: true,
      reason: `Operates in ${trip.destination.country || trip.destination.name}`,
    };
  }

  // Explicit, contradicting data → low score (but never excluded).
  return {
    value: 0,
    known: true,
    caveat: `Listed service area (${op.country || op.location}) differs from your destination.`,
  };
}

/* ── Factor 2 — required services (0.25) ──────────────────────────────────── */

function scoreServices(op: OperatorDoc, trip: TripDescription): Factor {
  const requested = trip.services.filter((s) => s !== 'other' || trip.otherServiceDetails.trim());
  if (!requested.length) {
    return { value: NEUTRAL, known: false };
  }

  const text = profileText(op);
  // No profile text at all → nothing to evaluate → neutral (not a penalty).
  if (!text) {
    return { value: NEUTRAL, known: false, caveat: 'Profile has no service details yet.' };
  }

  const explicit = Array.isArray(op.services)
    ? op.services.map(norm)
    : [];

  let hits = 0;
  const mentioned: string[] = [];

  for (const service of requested) {
    const label = TRIP_SERVICES.find((s) => s.key === service)?.label || service;
    let hit = explicit.some((sv) => sv === service || sv === norm(label));

    if (!hit && service === 'transport' && typeof op.availableDrivers === 'number' && op.availableDrivers > 0) {
      hit = true;
    }
    if (!hit) {
      const keywords = SERVICE_KEYWORDS[service] || [];
      hit = keywords.some((k) => text.includes(k));
    }
    if (hit) {
      hits += 1;
      mentioned.push(label);
    }
  }

  const driversNote =
    typeof op.availableDrivers === 'number' && op.availableDrivers > 0 && requested.includes('transport')
      ? `Lists ${op.availableDrivers} driver${op.availableDrivers === 1 ? '' : 's'} for transport`
      : null;

  const serviceLabel = (key: string) => TRIP_SERVICES.find((rs) => rs.key === key)?.label || key;

  const reason = mentioned.length
    ? driversNote && requested.includes('transport')
      ? `${driversNote}; profile mentions ${mentioned.filter((m) => m !== 'Transport').slice(0, 2).join(', ') || mentioned[0]}`
      : `Profile mentions ${mentioned.slice(0, 3).join(', ')}`
    : undefined;

  const missing = requested.filter((s) => !mentioned.includes(serviceLabel(s)));
  const caveat = missing.length
    ? `No profile mention of: ${missing.map(serviceLabel).join(', ')}`
    : undefined;

  return {
    value: clamp01(hits / requested.length),
    known: true,
    reason,
    caveat,
  };
}

/* ── Factor 3 — trip type / specialization (0.15) ─────────────────────────── */

function scoreTripType(op: OperatorDoc, trip: TripDescription): Factor {
  if (trip.tripType === 'other') {
    return { value: NEUTRAL, known: false };
  }
  const text = profileText(op);
  if (!text) {
    return { value: NEUTRAL, known: false };
  }

  const keywords = TRIP_TYPE_KEYWORDS[trip.tripType] || [];
  const hit = keywords.some((k) => text.includes(k));

  if (hit) {
    const label = TRIP_TYPES.find((t) => t.key === trip.tripType)?.label || trip.tripType;
    return { value: 1, known: true, reason: `Profile fits ${label.toLowerCase()} trips` };
  }
  // Profile exists but shows no specialization for this trip type.
  return { value: 0.4, known: true };
}

/* ── Factor 4 — rating (0.10): only with real rating + count data ─────────── */

function scoreRating(op: OperatorDoc): Factor {
  const rating = op.averageRating ?? op.rating;
  const total = op.totalRatings ?? 0;
  if (typeof rating === 'number' && rating > 0 && total > 0) {
    return {
      value: clamp01(rating / 5),
      known: true,
      reason: `Rated ${rating.toFixed(1)}/5 from ${total} review${total === 1 ? '' : 's'}`,
    };
  }
  // No trustworthy rating data → neutral, and nothing is displayed.
  return { value: NEUTRAL, known: false };
}

/* ── Factor 5 — budget compatibility (0.10) ───────────────────────────────────
 * Operator price data does not exist in the current records, so this factor is
 * always neutral: travelers' budgets never exclude or demote an operator. If a
 * record ever carries `priceFrom`, the comparison activates automatically.
 * ───────────────────────────────────────────────────────────────────────────── */

function scoreBudget(op: OperatorDoc, trip: TripDescription): Factor {
  const priceFrom = (op as any).priceFrom;
  const hasBudget = trip.budgetMin !== null || trip.budgetMax !== null;

  if (typeof priceFrom !== 'number' || !hasBudget) {
    return {
      value: NEUTRAL,
      known: false,
      caveat: hasBudget ? 'Operator has not published pricing.' : undefined,
    };
  }
  if (trip.budgetMax !== null && priceFrom > trip.budgetMax) {
    return { value: 0, known: true, caveat: 'Starts above your maximum budget.' };
  }
  if (trip.budgetMin !== null && priceFrom < trip.budgetMin) {
    return { value: 0.5, known: true, caveat: 'Starts below your minimum budget.' };
  }
  return { value: 1, known: true, reason: 'Pricing fits your budget' };
}

/* ── Factor 6 — availability (0.05): no availability data exists ──────────── */

function scoreAvailability(): Factor {
  // No operator carries availability data, so nobody is ever labelled
  // "available" — the caveat is surfaced instead.
  return { value: NEUTRAL, known: false, caveat: 'Availability for your dates not confirmed yet.' };
}

/* ── Factor 7 — verification (0.05): no verification data exists ──────────── */

function scoreVerification(op: OperatorDoc): Factor {
  const verified = (op as any).verified === true;
  if (verified) {
    return { value: 1, known: true, reason: 'Verified operator' };
  }
  // Unverified is never asserted either — the field simply does not exist.
  return { value: NEUTRAL, known: false };
}

/* ── Public API ───────────────────────────────────────────────────────────── */

function tierFor(score: number): MatchTier {
  if (score >= TIER_STRONG_MIN) return 'strong';
  if (score >= TIER_POSSIBLE_MIN) return 'possible';
  return 'alternative';
}

/**
 * Rank operators against a trip description.
 * Pure, deterministic, and tolerant of incomplete/legacy operator records.
 */
export function rankOperators(
  operators: (OperatorDoc & { id: string })[],
  trip: TripDescription,
): MatchedOperator[] {
  const ranked = operators
    // Inactive operators are hidden (same rule as OperatorService.fetchOperators).
    .filter((op) => op.active !== false)
    .map((op) => {
      const factors: Record<string, Factor> = {
        destination: scoreDestination(op, trip),
        services: scoreServices(op, trip),
        tripType: scoreTripType(op, trip),
        rating: scoreRating(op),
        budget: scoreBudget(op, trip),
        availability: scoreAvailability(),
        verification: scoreVerification(op),
      };

      const score = Object.entries(MATCH_WEIGHTS).reduce(
        (sum, [key, weight]) => sum + weight * factors[key].value,
        0,
      );

      const reasons = Object.values(factors)
        .map((f) => f.reason)
        .filter((r): r is string => !!r)
        .slice(0, 4);

      const caveats = Object.values(factors)
        .map((f) => f.caveat)
        .filter((c): c is string => !!c);

      const rounded = Math.round(score * 1000) / 1000;

      return {
        operator: op,
        score: rounded,
        tier: tierFor(rounded),
        reasons,
        caveats,
      } satisfies MatchedOperator;
    });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    // Deterministic tie-breakers.
    const aRating = a.operator.averageRating ?? a.operator.rating ?? 0;
    const bRating = b.operator.averageRating ?? b.operator.rating ?? 0;
    if (bRating !== aRating) return bRating - aRating;
    const aName = norm(a.operator.lodgeName || a.operator.name);
    const bName = norm(b.operator.lodgeName || b.operator.name);
    if (aName !== bName) return aName < bName ? -1 : 1;
    return a.operator.id < b.operator.id ? -1 : 1;
  });

  return ranked;
}

/** Operators with a strong or possible match (used for the empty state). */
export function exactMatches(results: MatchedOperator[]): MatchedOperator[] {
  return results.filter((r) => r.tier !== 'alternative');
}


