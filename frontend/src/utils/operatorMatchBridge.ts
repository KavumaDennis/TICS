/**
 * operatorMatchBridge.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Connects Explore destinations, AI Discovery recommendations, and Saved Items
 * directly to the Trip-First Operator Matching workflow so travelers never
 * have to re-type destination, country, trip style, or starter services.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { Router } from 'expo-router';
import {
  type TripServiceKey,
  type TripTypeKey,
} from '@/src/firebase/travelRequestTypes';
import { inferCountryFromText } from '@/src/services/OperatorMatchingService';
import { useTripRequestStore } from '@/src/store/tripRequestStore';
import { formatCountryDisplay } from '@/src/utils/travelerCountry';

export interface OperatorMatchSeed {
  name: string;
  country?: string | null;
  countryCode?: string | null;
  destinationId?: string | null;
  category?: string | null;
  tags?: string[];
  budgetMin?: number | null;
  budgetMax?: number | null;
  currency?: string | null;
  notes?: string | null;
}

export function inferTripTypeFromDiscovery(
  category?: string | null,
  tags: string[] = [],
): TripTypeKey {
  const haystack = [category, ...tags].filter(Boolean).join(' ').toLowerCase();
  if (/safari|wildlife|park|gorilla|nature|bird/.test(haystack)) return 'safari';
  if (/adventure|hik|trek|climb|raft|mountain|sport|activit/.test(haystack)) return 'adventure';
  if (/cultur|histor|heritag|museum|art|city|local|food/.test(haystack)) return 'cultural';
  if (/business|corporate|conference/.test(haystack)) return 'business';
  if (/family|kid|child/.test(haystack)) return 'family';
  return 'leisure';
}

export function suggestStarterServices(tripType: TripTypeKey): TripServiceKey[] {
  switch (tripType) {
    case 'safari':
      return ['transport', 'tour_guide', 'accommodation'];
    case 'adventure':
      return ['transport', 'activities', 'tour_guide'];
    case 'business':
      return ['airport_transfer', 'transport'];
    case 'cultural':
      return ['transport', 'tour_guide'];
    case 'family':
      return ['transport', 'accommodation', 'activities'];
    default:
      return ['transport', 'tour_guide'];
  }
}

export function startOperatorMatchForDestination(
  router: Router,
  seed: OperatorMatchSeed,
): void {
  const store = useTripRequestStore.getState();
  store.resetDraft();

  const resolvedCountry =
    formatCountryDisplay(seed.country) ||
    formatCountryDisplay(seed.countryCode) ||
    formatCountryDisplay(inferCountryFromText(seed.name));

  const tripType = inferTripTypeFromDiscovery(seed.category, seed.tags);
  const services = suggestStarterServices(tripType);

  store.setDestination({
    name: seed.name.trim(),
    country: resolvedCountry || undefined,
    countryCode: seed.countryCode || undefined,
    destinationId: seed.destinationId || undefined,
  });
  store.setTripType(tripType);
  store.patchDraft({
    services,
    budgetMin: typeof seed.budgetMin === 'number' && seed.budgetMin > 0 ? seed.budgetMin : null,
    budgetMax: typeof seed.budgetMax === 'number' && seed.budgetMax > 0 ? seed.budgetMax : null,
    ...(seed.currency ? { currency: seed.currency } : {}),
    ...(seed.notes ? { notes: seed.notes } : {}),
  });

  router.push('/operator/describe-trip' as any);
}
