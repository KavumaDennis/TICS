/**
 * tripRequestStore.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Zustand store holding the "Tell us about your trip" draft.
 *
 * Keeping the draft outside the screen component means values survive
 * back/forward navigation between the Describe → Match → Confirm steps
 * (and even screen unmounts) without any extra persistence layer.
 * The draft is reset after a request is successfully submitted.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { create } from 'zustand';

import {
  DEFAULT_CURRENCY,
  type TripDescription,
  type TripDestination,
  type TripServiceKey,
  type TripTypeKey,
} from '@/src/firebase/travelRequestTypes';

export const EMPTY_TRIP_DESCRIPTION: TripDescription = {
  destination: { name: '' },
  departureDate: null,
  returnDate: null,
  travelers: 1,
  tripType: 'leisure',
  services: [],
  otherServiceDetails: '',
  budgetMin: null,
  budgetMax: null,
  currency: DEFAULT_CURRENCY,
  notes: '',
};

type TripRequestState = {
  /** Draft trip description (shared across the flow's screens). */
  draft: TripDescription;
  /** Operator chosen on the matching screen, carried to the confirm screen. */
  selectedOperatorId: string | null;
  /** Existing TICS trip linked to this request, when one was available. */
  tripId: string | null;
  /** True once the user has edited the currency manually. */
  currencyTouched: boolean;
  setDestination: (destination: TripDestination) => void;
  patchDraft: (patch: Partial<TripDescription>) => void;
  toggleService: (service: TripServiceKey) => void;
  setTripType: (tripType: TripTypeKey) => void;
  setSelectedOperator: (operatorId: string | null) => void;
  setTripId: (tripId: string | null) => void;
  /** Called when the traveler picks a currency manually. */
  touchCurrency: () => void;
  resetDraft: () => void;
};

export const useTripRequestStore = create<TripRequestState>((set) => ({
  draft: { ...EMPTY_TRIP_DESCRIPTION },
  selectedOperatorId: null,
  tripId: null,
  currencyTouched: false,

  setDestination: (destination) =>
    set((s) => ({ draft: { ...s.draft, destination } })),

  patchDraft: (patch) => set((s) => ({ draft: { ...s.draft, ...patch } })),

  toggleService: (service) =>
    set((s) => ({
      draft: {
        ...s.draft,
        services: s.draft.services.includes(service)
          ? s.draft.services.filter((sv) => sv !== service)
          : [...s.draft.services, service],
      },
    })),

  setTripType: (tripType) => set((s) => ({ draft: { ...s.draft, tripType } })),

  setSelectedOperator: (selectedOperatorId) => set({ selectedOperatorId }),

  setTripId: (tripId) => set({ tripId }),

  /** Called when the traveler picks a currency manually. */
  touchCurrency: () => set({ currencyTouched: true }),

  resetDraft: () =>
    set({
      draft: { ...EMPTY_TRIP_DESCRIPTION },
      selectedOperatorId: null,
      tripId: null,
      currencyTouched: false,
    }),
}));
