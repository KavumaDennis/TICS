/**
 * operatorCopilot.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Pure two-sided Travel Intelligence helpers for the Operator Web Portal:
 *  1. `draftOperatorProposal`: generates a grounded, editable quote draft from
 *     the traveler's request + the operator's real services and rate card.
 *  2. `computeOperatorDemandInsights`: summarizes real request demand, response
 *     latency, conversion rate, and actionable profile/catalog recommendations.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { OperatorUser, TravelRequest } from '../types';
import { OPERATOR_SERVICES } from './operatorCatalog';

export interface ProposalDraft {
  price: number | null;
  currency: string;
  timeline: string;
  message: string;
  pricingBasis: string;
}

export interface DemandInsightAction {
  id: string;
  title: string;
  detail: string;
  route: string;
  cta: string;
}

export interface DemandInsights {
  totalRequests: number;
  conversionRate: number | null;
  avgResponseMinutes: number | null;
  topServices: Array<{ key: string; label: string; count: number }>;
  topDestinations: Array<{ name: string; count: number }>;
  recommendations: DemandInsightAction[];
}

function serviceLabel(key: string): string {
  const found = OPERATOR_SERVICES.find((s) => s.key === key);
  return found ? found.label : key.replace(/_/g, ' ');
}

function toMs(value: any): number | null {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function daysBetween(start?: string | null, end?: string | null): number {
  if (!start || !end) return 1;
  const s = Date.parse(start);
  const e = Date.parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 1;
  return Math.max(1, Math.round((e - s) / 86_400_000));
}

export function draftOperatorProposal(
  request: TravelRequest,
  operator: OperatorUser,
): ProposalDraft {
  const days = daysBetween(request.departureDate, request.returnDate);
  const travelers = Math.max(1, Number(request.travelers || 1));
  const currency = (request.currency || operator.priceCurrency || 'USD').toUpperCase();

  const requestedKeys = Array.isArray(request.services)
    ? request.services.filter((s) => s && s !== 'other')
    : [];
  const offeredKeys = Array.isArray(operator.services) ? operator.services : [];
  const matchedLabels = (requestedKeys.length ? requestedKeys : offeredKeys)
    .map(serviceLabel)
    .slice(0, 5);

  // Price calculation strictly grounded in operator rate card or traveler budget
  let price: number | null = null;
  let pricingBasis = 'Enter your custom quote — no published rate card or traveler budget on file.';

  const servicePricing = operator.servicePricing || {};
  let rateCardSum = 0;
  let matchedRateCount = 0;
  for (const key of requestedKeys) {
    const unit = Number(servicePricing[key]);
    if (Number.isFinite(unit) && unit > 0) {
      rateCardSum += unit;
      matchedRateCount++;
    }
  }

  if (matchedRateCount > 0) {
    price = Math.round(rateCardSum * Math.max(1, days) * (travelers > 2 ? 1 + (travelers - 2) * 0.35 : 1));
    pricingBasis = `Calculated from your service rate card (${matchedRateCount} matched service${matchedRateCount === 1 ? '' : 's'} × ${days}d).`;
  } else if (typeof operator.priceFrom === 'number' && operator.priceFrom > 0) {
    price = Math.round(operator.priceFrom * Math.max(1, days));
    pricingBasis = `Estimated from your base starting rate (${currency} ${operator.priceFrom}/day × ${days}d).`;
  } else if (
    typeof request.budgetMin === 'number' &&
    typeof request.budgetMax === 'number' &&
    request.budgetMax >= request.budgetMin &&
    request.budgetMax > 0
  ) {
    price = Math.round((request.budgetMin + request.budgetMax) / 2);
    pricingBasis = `Anchored to the midpoint of the traveler's stated budget (${currency} ${request.budgetMin}–${request.budgetMax}).`;
  } else if (typeof request.budgetMax === 'number' && request.budgetMax > 0) {
    price = Math.round(request.budgetMax * 0.9);
    pricingBasis = `Anchored 10% below the traveler's max budget (${currency} ${request.budgetMax}).`;
  }

  const timelineParts = [
    request.returnDate
      ? `${request.departureDate} to ${request.returnDate} (${days} day${days === 1 ? '' : 's'})`
      : `Starting ${request.departureDate}`,
  ];
  if (requestedKeys.includes('airport_transfer')) {
    timelineParts.push('Airport meet & greet aligned to live flight arrival');
  } else if (requestedKeys.includes('transport')) {
    timelineParts.push('Dedicated vehicle & driver pickup');
  } else {
    timelineParts.push('Confirmed itinerary & local coordination');
  }

  const opName = operator.lodgeName || operator.name || 'our team';
  const greeting = request.travelerName ? `Hello ${request.travelerName.split(' ')[0]},` : 'Hello,';
  const serviceLine = matchedLabels.length
    ? `Included services: ${matchedLabels.join(', ')}.`
    : 'Full local coordination included.';

  const message = [
    `${greeting} thank you for reaching out to ${opName} for your ${request.tripType || 'upcoming'} trip to ${request.destination}.`,
    `We can host ${travelers} traveler${travelers === 1 ? '' : 's'} ${request.returnDate ? `from ${request.departureDate} to ${request.returnDate}` : `on ${request.departureDate}`}. ${serviceLine}`,
    `Once you confirm in TICS, we will assign your dedicated coordinator and sync pickup timing with your live flight status.`,
  ].join(' ');

  return {
    price,
    currency,
    timeline: timelineParts.join(' · '),
    message,
    pricingBasis,
  };
}

export function computeOperatorDemandInsights(
  requests: TravelRequest[],
  operator: OperatorUser | null,
): DemandInsights {
  const totalRequests = requests.length;
  const converted = requests.filter((r) => r.status === 'confirmed' || r.status === 'completed').length;
  const conversionRate = totalRequests > 0 ? Math.round((converted / totalRequests) * 100) : null;

  const responseLatencies: number[] = [];
  const serviceCounts = new Map<string, number>();
  const destCounts = new Map<string, number>();

  for (const req of requests) {
    const createdMs = toMs(req.createdAt);
    const respondedMs = toMs(req.operatorResponse?.respondedAt);
    if (createdMs && respondedMs && respondedMs >= createdMs) {
      responseLatencies.push((respondedMs - createdMs) / 60_000);
    }

    if (Array.isArray(req.services)) {
      req.services
        .filter((s) => s && s !== 'other')
        .forEach((s) => serviceCounts.set(s, (serviceCounts.get(s) || 0) + 1));
    }

    const dest = (req.destination || '').trim();
    if (dest) {
      destCounts.set(dest, (destCounts.get(dest) || 0) + 1);
    }
  }

  let avgResponseMinutes: number | null = null;
  if (responseLatencies.length > 0) {
    avgResponseMinutes = Math.round(
      responseLatencies.reduce((sum, n) => sum + n, 0) / responseLatencies.length,
    );
  } else if (typeof operator?.avgResponseMinutes === 'number' && operator.avgResponseMinutes > 0) {
    avgResponseMinutes = Math.round(operator.avgResponseMinutes);
  }

  const topServices = Array.from(serviceCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([key, count]) => ({ key, label: serviceLabel(key), count }));

  const topDestinations = Array.from(destCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([name, count]) => ({ name, count }));

  const recommendations: DemandInsightAction[] = [];

  if (operator) {
    if (!operator.priceFrom || operator.priceFrom <= 0) {
      recommendations.push({
        id: 'set-pricing',
        title: 'Publish your starting rate',
        detail: 'Operators with transparent starting prices qualify for budget-fit ranking and faster traveler confirmation.',
        route: '/profile',
        cta: 'Set pricing',
      });
    }
    const galleryCount = operator.gallery?.imageCount ?? operator.gallery?.images?.length ?? 0;
    if (galleryCount < 3) {
      recommendations.push({
        id: 'add-gallery',
        title: 'Upload at least 3 showcase photos',
        detail: 'Travelers compare operator fleet and hospitality photos before sending requests.',
        route: '/profile',
        cta: 'Add photos',
      });
    }
    if (!operator.operatingCountries || operator.operatingCountries.length === 0) {
      recommendations.push({
        id: 'add-countries',
        title: 'Confirm your operating countries',
        detail: 'Country filtering only surfaces operators who explicitly list the traveler’s destination country.',
        route: '/profile',
        cta: 'Update countries',
      });
    }
    const pendingCount = requests.filter((r) => r.status === 'pending').length;
    if (pendingCount > 0) {
      recommendations.push({
        id: 'answer-pending',
        title: `${pendingCount} pending travel request${pendingCount === 1 ? '' : 's'} waiting`,
        detail: 'Fast responses improve your verified response-time score in traveler matching.',
        route: '/travel-requests',
        cta: 'Draft quotes',
      });
    }
  }

  return {
    totalRequests,
    conversionRate,
    avgResponseMinutes,
    topServices,
    topDestinations,
    recommendations: recommendations.slice(0, 3),
  };
}
