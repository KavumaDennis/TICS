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
} from '../firebase/travelRequestTypes';
import type { OperatorDoc } from '../firebase/lastMileTypes';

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

const COUNTRY_CODE_TO_NAME: Record<string, string> = {
  UG: 'uganda',
  KE: 'kenya',
  TZ: 'tanzania',
  RW: 'rwanda',
  BI: 'burundi',
  SS: 'south sudan',
  CD: 'democratic republic of the congo',
  ET: 'ethiopia',
  ZA: 'south africa',
  NA: 'namibia',
  BW: 'botswana',
  ZM: 'zambia',
  ZW: 'zimbabwe',
  EG: 'egypt',
  MA: 'morocco',
  NG: 'nigeria',
  GH: 'ghana',
  AE: 'united arab emirates',
  QA: 'qatar',
  SA: 'saudi arabia',
  TR: 'turkey',
  GB: 'united kingdom',
  UK: 'united kingdom',
  US: 'united states',
  USA: 'united states',
  CA: 'canada',
  FR: 'france',
  DE: 'germany',
  IT: 'italy',
  ES: 'spain',
  NL: 'netherlands',
  GR: 'greece',
  IN: 'india',
  JP: 'japan',
  CN: 'china',
  SG: 'singapore',
  TH: 'thailand',
  ID: 'indonesia',
  AU: 'australia',
  BR: 'brazil',
  MX: 'mexico',
};

const CITY_TO_COUNTRY: Record<string, string> = {
  kampala: 'uganda',
  entebbe: 'uganda',
  jinja: 'uganda',
  bwindi: 'uganda',
  murchison: 'uganda',
  kasese: 'uganda',
  mbarara: 'uganda',
  nairobi: 'kenya',
  mombasa: 'kenya',
  kisumu: 'kenya',
  maasai: 'kenya',
  nakuru: 'kenya',
  diani: 'kenya',
  'dar es salaam': 'tanzania',
  zanzibar: 'tanzania',
  arusha: 'tanzania',
  serengeti: 'tanzania',
  kilimanjaro: 'tanzania',
  kigali: 'rwanda',
  musanze: 'rwanda',
  'addis ababa': 'ethiopia',
  johannesburg: 'south africa',
  'cape town': 'south africa',
  cairo: 'egypt',
  lagos: 'nigeria',
  accra: 'ghana',
  dubai: 'united arab emirates',
  'abu dhabi': 'united arab emirates',
  doha: 'qatar',
  london: 'united kingdom',
  paris: 'france',
  'new york': 'united states',
  tokyo: 'japan',
  sydney: 'australia',
};

export interface OperatorFilterCriteria {
  country?: string | null;
  countryCode?: string | null;
  services?: string[];
  serviceMatchMode?: 'all' | 'any';
}

/* ── Helpers ───────────────────────────────────────────────────────────────── */

function norm(value?: string | null): string {
  return (value || '').trim().toLowerCase();
}

export function normalizeCountryName(value?: string | null): string {
  const cleaned = norm(value);
  if (!cleaned) return '';
  const upper = cleaned.toUpperCase();
  if (COUNTRY_CODE_TO_NAME[upper]) return COUNTRY_CODE_TO_NAME[upper];
  if (cleaned === 'uae') return 'united arab emirates';
  return cleaned;
}

export function inferCountryFromText(text?: string | null): string {
  const lower = norm(text);
  if (!lower) return '';
  const knownCountries = Array.from(new Set(Object.values(COUNTRY_CODE_TO_NAME)));
  for (const country of knownCountries) {
    if (lower === country || lower.includes(country)) return country;
  }
  for (const [city, country] of Object.entries(CITY_TO_COUNTRY)) {
    if (lower.includes(city)) return country;
  }
  const tokens = lower.toUpperCase().match(/\b[A-Z]{2,3}\b/g) ?? [];
  for (const tok of tokens) {
    if (COUNTRY_CODE_TO_NAME[tok]) return COUNTRY_CODE_TO_NAME[tok];
  }
  return '';
}

export function getOperatorOperatingCountries(op: OperatorDoc): string[] {
  const raw: string[] = [];
  if (Array.isArray(op.operatingCountries)) raw.push(...op.operatingCountries);
  if (op.country) raw.push(op.country);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = String(item || '').trim();
    if (!cleaned) continue;
    const key = normalizeCountryName(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function operatorOperatesInCountry(
  op: OperatorDoc,
  targetCountry?: string | null,
  targetCountryCode?: string | null,
): boolean {
  const target =
    normalizeCountryName(targetCountry) ||
    normalizeCountryName(targetCountryCode) ||
    inferCountryFromText(targetCountry);
  if (!target) return true;

  const opCountries = getOperatorOperatingCountries(op).map(normalizeCountryName).filter(Boolean);
  if (opCountries.length === 0) {
    // Fall back to inferring from operator's listed location if country fields were never populated
    const inferred = inferCountryFromText(op.location);
    return !!inferred && inferred === target;
  }

  return opCountries.some((c) => c === target || c.includes(target) || target.includes(c));
}

export function operatorOffersService(op: OperatorDoc, serviceKey: string): boolean {
  const key = norm(serviceKey);
  if (!key || key === 'other' || key === 'all') return true;

  const label = norm(TRIP_SERVICES.find((s) => s.key === key)?.label || key);
  const explicit = Array.isArray(op.services)
    ? op.services.map(norm).filter(Boolean)
    : [];

  // Strict matching whenever an operator has declared their services:
  // only operators who offer the requested service match.
  // An operator who declares 'full_package' ("Complete Travel Package")
  // inherently covers standard core travel services as well.
  if (explicit.length > 0) {
    const corePackageServices = new Set([
      'transport',
      'accommodation',
      'tour_guide',
      'activities',
      'airport_transfer',
    ]);
    if (
      corePackageServices.has(key) &&
      explicit.some((sv) => sv === 'full_package' || sv === 'complete travel package')
    ) {
      return true;
    }
    return explicit.some(
      (sv) =>
        sv === key ||
        sv === label ||
        sv.replace(/\s+/g, '_') === key ||
        sv === key.replace(/_/g, ' '),
    );
  }

  // Backward compatibility ONLY for legacy operator records that predate explicit `services`:
  if ((key === 'transport' || key === 'airport_transfer') && typeof op.availableDrivers === 'number' && op.availableDrivers > 0) {
    return true;
  }
  const text = profileText(op);
  if (!text) return false;
  const keywords = SERVICE_KEYWORDS[key] || [];
  return keywords.some((k) => text.includes(k));
}

export function operatorOffersServices(
  op: OperatorDoc,
  requestedServices: string[],
  mode: 'all' | 'any' = 'all',
): boolean {
  const concrete = requestedServices
    .map(norm)
    .filter((s) => !!s && s !== 'other' && s !== 'all');
  if (concrete.length === 0) return true;
  if (mode === 'any') {
    return concrete.some((s) => operatorOffersService(op, s));
  }
  return concrete.every((s) => operatorOffersService(op, s));
}

/**
 * Centralized strict operator filter used across every retrieval surface
 * (Trip Matching, Operator Directory, Last-Mile Operator Selection).
 */
export function filterOperatorsByCriteria<T extends OperatorDoc>(
  operators: T[],
  criteria: OperatorFilterCriteria = {},
): T[] {
  const { country, countryCode, services = [], serviceMatchMode = 'all' } = criteria;
  return operators.filter((op) => {
    if (op.active === false) return false;
    if ((country || countryCode) && !operatorOperatesInCountry(op, country, countryCode)) {
      return false;
    }
    if (services.length > 0 && !operatorOffersServices(op, services, serviceMatchMode)) {
      return false;
    }
    return true;
  });
}

function clamp01(n: number): number {
  if (Number.isNaN(n)) return NEUTRAL;
  return Math.max(0, Math.min(1, n));
}

/** Optional profile text blocks (only real fields are scanned). */
function profileText(op: OperatorDoc): string {
  return [
    op.name,
    op.lodgeName,
    op.description,
    op.location,
    op.country,
    ...(op.operatingCountries ?? []),
  ]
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
  const destCountry =
    normalizeCountryName(trip.destination.country) ||
    normalizeCountryName(trip.destination.countryCode) ||
    inferCountryFromText(trip.destination.name);
  const opCountries = getOperatorOperatingCountries(op);

  if (!destCountry) {
    return { value: NEUTRAL, known: false, caveat: 'Destination country unknown — service area not compared.' };
  }
  if (opCountries.length === 0 && !op.location) {
    return { value: NEUTRAL, known: false, caveat: 'Service area not listed by this operator.' };
  }

  if (operatorOperatesInCountry(op, trip.destination.country || destCountry, trip.destination.countryCode)) {
    const labelCountry = trip.destination.country || destCountry.replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      value: 1,
      known: true,
      reason: `Operates in ${labelCountry}`,
    };
  }

  return {
    value: 0,
    known: true,
    caveat: `Operates in ${opCountries.join(', ') || op.location} (differs from destination).`,
  };
}

/* ── Factor 2 — required services (0.25) ──────────────────────────────────── */

function scoreServices(op: OperatorDoc, trip: TripDescription): Factor {
  const requested = trip.services.filter((s) => s !== 'other');
  if (!requested.length) {
    return { value: NEUTRAL, known: false };
  }

  let hits = 0;
  const matchedLabels: string[] = [];
  const missingLabels: string[] = [];

  for (const service of requested) {
    const label = TRIP_SERVICES.find((s) => s.key === service)?.label || service;
    if (operatorOffersService(op, service)) {
      hits += 1;
      matchedLabels.push(label);
    } else {
      missingLabels.push(label);
    }
  }

  const hasExplicitServices = Array.isArray(op.services) && op.services.length > 0;
  const reason = matchedLabels.length
    ? `${hasExplicitServices ? 'Offers' : 'Supports'}: ${matchedLabels.slice(0, 3).join(', ')}${matchedLabels.length > 3 ? ` +${matchedLabels.length - 3}` : ''}`
    : undefined;

  const caveat = missingLabels.length
    ? `Does not list: ${missingLabels.join(', ')}`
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

function resolveOperatorStartingPrice(op: OperatorDoc, trip: TripDescription): number | null {
  const pricing = op.servicePricing;
  if (pricing && typeof pricing === 'object') {
    const requested = trip.services.filter((s) => s !== 'other');
    let sum = 0;
    let hits = 0;
    for (const s of requested) {
      const val = Number(pricing[s]);
      if (Number.isFinite(val) && val > 0) {
        sum += val;
        hits++;
      }
    }
    if (hits > 0) return sum;
  }
  return typeof op.priceFrom === 'number' && op.priceFrom > 0 ? op.priceFrom : null;
}

function computeTripDays(trip: TripDescription): number {
  if (!trip.departureDate || !trip.returnDate) return 1;
  const start = Date.parse(trip.departureDate);
  const end = Date.parse(trip.returnDate);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 1;
  return Math.max(1, Math.min(60, Math.round((end - start) / 86_400_000)));
}

function scoreBudget(op: OperatorDoc, trip: TripDescription): Factor {
  const priceFrom = resolveOperatorStartingPrice(op, trip);
  const opCurrency = (op.priceCurrency || 'USD').trim().toUpperCase();
  const tripCurrency = (trip.currency || 'USD').trim().toUpperCase();
  const hasBudget = trip.budgetMin !== null || trip.budgetMax !== null;

  if (priceFrom == null || !hasBudget) {
    return {
      value: NEUTRAL,
      known: false,
      reason: priceFrom != null ? `Rates from ${opCurrency} ${priceFrom}/day` : undefined,
      caveat: hasBudget ? 'Operator has not published pricing.' : undefined,
    };
  }

  // Never compare raw numbers across mismatched currencies (e.g. USD vs UGX).
  if (opCurrency !== tripCurrency) {
    return {
      value: NEUTRAL,
      known: false,
      reason: `Rates from ${opCurrency} ${priceFrom}/day`,
      caveat: `Operator prices in ${opCurrency}; compare against your ${tripCurrency} budget.`,
    };
  }

  const days = computeTripDays(trip);
  const comparablePrice = days > 1 ? Math.round(priceFrom * days) : priceFrom;
  const rateLabel =
    days > 1
      ? `${opCurrency} ${priceFrom}/day (~${opCurrency} ${comparablePrice} for ${days}d)`
      : `${opCurrency} ${priceFrom}/day`;

  if (trip.budgetMax !== null && comparablePrice > trip.budgetMax) {
    return {
      value: 0.15,
      known: true,
      caveat: `Est. rates (${rateLabel}) exceed your max budget.`,
    };
  }
  if (trip.budgetMin !== null && comparablePrice < trip.budgetMin) {
    return {
      value: 0.75,
      known: true,
      reason: `Budget-friendly (from ${rateLabel})`,
    };
  }
  return {
    value: 1,
    known: true,
    reason: `Pricing fits your budget (from ${rateLabel})`,
  };
}

/* ── Factor 6 — responsiveness & reliability (0.05) ────────────────────────── */

function scoreAvailability(op: OperatorDoc): Factor {
  const responseMins =
    typeof op.avgResponseMinutes === 'number' && op.avgResponseMinutes > 0
      ? Math.round(op.avgResponseMinutes)
      : null;
  const completed =
    typeof op.completedBookings === 'number' && op.completedBookings > 0
      ? op.completedBookings
      : 0;

  if (responseMins != null || completed > 0) {
    let score = 0.65;
    if (responseMins != null) {
      if (responseMins <= 30) score += 0.25;
      else if (responseMins <= 120) score += 0.15;
      else if (responseMins > 720) score -= 0.15;
    }
    if (completed >= 5) score += 0.1;

    const parts: string[] = [];
    if (responseMins != null) {
      parts.push(responseMins < 60 ? `Replies in ~${responseMins}m` : `Replies in ~${Math.round(responseMins / 60)}h`);
    }
    if (completed > 0) {
      parts.push(`${completed} completed booking${completed === 1 ? '' : 's'}`);
    }
    return {
      value: clamp01(score),
      known: true,
      reason: parts.join(' · '),
    };
  }

  // No platform execution history yet — stay neutral and honest.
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
 * Strictly filter and rank operators against a trip description.
 * - Filters strictly by operating country when destination country is known.
 * - Filters strictly by requested services so only operators offering the
 *   required services are returned.
 */
export function rankOperators(
  operators: (OperatorDoc & { id: string })[],
  trip: TripDescription,
): MatchedOperator[] {
  const targetCountry =
    trip.destination.country ||
    inferCountryFromText(trip.destination.name) ||
    undefined;
  const requestedServices = trip.services.filter((s) => s !== 'other');

  // Filter strictly by operating country when known, and include operators who
  // offer at least one requested service (full matches naturally score highest
  // as 'strong', while partial matches remain visible as 'possible'/'alternative'
  // instead of returning an empty screen).
  const inCountryWithAnyService = filterOperatorsByCriteria(operators, {
    country: targetCountry,
    countryCode: trip.destination.countryCode,
    services: requestedServices,
    serviceMatchMode: 'any',
  });

  // If no in-country operator explicitly matches the services yet, still surface
  // in-country operators ranked honestly with service caveats.
  const eligible =
    inCountryWithAnyService.length > 0
      ? inCountryWithAnyService
      : filterOperatorsByCriteria(operators, {
          country: targetCountry,
          countryCode: trip.destination.countryCode,
        });

  const ranked = eligible
    .map((op) => {
      const factors: Record<string, Factor> = {
        destination: scoreDestination(op, trip),
        services: scoreServices(op, trip),
        tripType: scoreTripType(op, trip),
        rating: scoreRating(op),
        budget: scoreBudget(op, trip),
        availability: scoreAvailability(op),
        verification: scoreVerification(op),
      };

      const score = Object.entries(MATCH_WEIGHTS).reduce(
        (sum, [key, weight]) => sum + weight * factors[key].value,
        0,
      );

      const reasons = Object.values(factors)
        .map((f) => f.reason)
        .filter((r): r is string => !!r)
        .slice(0, 6);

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


