import { create } from 'zustand';
import {
  addDoc,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';

import { tripsCollection } from '@/src/firebase/collections';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { isTripActive } from '@/src/utils/tripStatus';
import { airlineName } from '@/src/utils/airlineDisplay';

export type AirportData = {
  airportCode: string;
  airportName: string;
  city: string;
  countryCode: string;
  /** ICAO / GPS code (e.g. "HUEN") */
  icao?: string;
  /** Latitude in decimal degrees */
  latitude?: number;
  /** Longitude in decimal degrees */
  longitude?: number;
};

export type FlightLeg = {
  legIndex: number;
  from: string;
  to: string;
  departureAirport?: AirportData;
  arrivalAirport?: AirportData;
  departureTime: string;
  arrivalTime: string;
  flightNumber?: string | null;
  airline?: string | null;
  terminal?: string | null;
  arrivalTerminal?: string | null;
  gate?: string | null;
  arrivalGate?: string | null;
};

export type Trip = {
  id: string;
  userId: string;
  title: string;
  /** Trip type classification: LOCAL, REGIONAL, or INTERNATIONAL */
  type?: 'LOCAL' | 'REGIONAL' | 'INTERNATIONAL';
  status?: 'upcoming' | 'boarding' | 'active' | 'airborne' | 'arriving' | 'completed' | 'canceled' | 'delayed';
  /** When the trip was marked completed */
  completedAt?: string | null;
  /** Monitoring toggle */
  monitoringEnabled?: boolean;
  /** Last time the status was synced */
  lastSyncedAt?: string | null;
  from: string;
  to: string;
  departureTime: string;
  arrivalTime: string;
  airline?: string | null;
  flightNumber?: string | null;
  /** Structured airport data written by the new trip form */
  departureAirport?: AirportData;
  destinationAirport?: AirportData;
  /** Ordered flight legs for connecting / multi-leg trips (2+ legs = connecting flight) */
  legs?: FlightLeg[];
  /** OpenWeather-compatible "City,CC" strings */
  weatherLocationFrom?: string;
  weatherLocationTo?: string;
  monitoringStatus?: 'on_track' | 'at_risk' | 'unknown';
  lastMileStatus?: 'scheduled' | 'none' | 'in_progress' | 'completed';
  timeline?: Array<{ at: string; kind: string; label: string }>;
  hotels?: Array<{
    name?: string;
    placeId?: string;
    lat?: number;
    lng?: number;
    checkInAt?: string;
    checkOutAt?: string;
  }>;
  destinations?: Array<{
    city?: string;
    country?: string;
    lat?: number;
    lng?: number;
    placeId?: string;
  }>;
  /** Booking reference / PNR */
  bookingReference?: string | null;
  /** Confirmation number from booking providers */
  confirmationNumber?: string | null;
  /** Booking provider name */
  bookingProvider?: string | null;
  /** Booking provider type */
  bookingProviderType?: string | null;
  /** Hotel name */
  hotelName?: string | null;
  /** Number of passengers */
  passengers?: number | null;
  /** Total price */
  totalPrice?: string | null;
  /** Whether imported from booking */
  _bookingImport?: boolean;
  /** Booking import source */
  _bookingImportSource?: string | null;
  /** Email sync source */
  _emailSyncSource?: string | null;
  /** Email sync ID */
  _emailSyncId?: string | null;
};

export type CreateTripInput = Omit<Trip, 'id' | 'userId'>;

/** Centralised mapper so both the listener and refreshTrips preserve ALL trip & booking fields */
function mapTripDoc(id: string, data: any): Trip {
  return {
    id,
    userId: data.userId,
    title: data.title,
    status: data.status ?? 'upcoming',
    completedAt: typeof data.completedAt?.toDate === 'function' ? data.completedAt.toDate().toISOString() : (data.completedAt ?? null),
    monitoringEnabled: data.monitoringEnabled ?? false,
    lastSyncedAt: typeof data.lastSyncedAt?.toDate === 'function' ? data.lastSyncedAt.toDate().toISOString() : (data.lastSyncedAt ?? null),
    from: data.from,
    to: data.to,
    departureTime: data.departureTime,
    arrivalTime: data.arrivalTime,
    airline: airlineName(data.airline) || null,
    flightNumber: data.flightNumber ?? null,
    departureAirport: data.departureAirport ?? undefined,
    destinationAirport: data.destinationAirport ?? undefined,
    legs: Array.isArray(data.legs)
      ? data.legs.map((leg: any, idx: number) => ({
          legIndex: typeof leg?.legIndex === 'number' ? leg.legIndex : idx,
          from: String(leg?.from ?? ''),
          to: String(leg?.to ?? ''),
          departureAirport: leg?.departureAirport ?? undefined,
          arrivalAirport: leg?.arrivalAirport ?? undefined,
          departureTime: String(leg?.departureTime ?? ''),
          arrivalTime: String(leg?.arrivalTime ?? ''),
          flightNumber: leg?.flightNumber ?? null,
          airline: airlineName(leg?.airline) || null,
          terminal: leg?.terminal ?? null,
          arrivalTerminal: leg?.arrivalTerminal ?? null,
          gate: leg?.gate ?? null,
          arrivalGate: leg?.arrivalGate ?? null,
        }))
      : undefined,
    weatherLocationFrom: data.weatherLocationFrom ?? undefined,
    weatherLocationTo: data.weatherLocationTo ?? undefined,
    monitoringStatus: data.monitoringStatus ?? 'unknown',
    lastMileStatus: data.lastMileStatus ?? 'none',
    timeline: Array.isArray(data.timeline) ? data.timeline : undefined,
    hotels: Array.isArray(data.hotels) ? data.hotels : undefined,
    destinations: Array.isArray(data.destinations) ? data.destinations : undefined,
    type: data.type ?? undefined,
    bookingReference: data.bookingReference ?? null,
    confirmationNumber: data.confirmationNumber ?? null,
    bookingProvider: data.bookingProvider ?? null,
    bookingProviderType: data.bookingProviderType ?? null,
    hotelName: data.hotelName ?? null,
    passengers: typeof data.passengers === 'number' ? data.passengers : null,
    totalPrice: data.totalPrice ?? null,
    _bookingImport: data._bookingImport ?? undefined,
    _bookingImportSource: data._bookingImportSource ?? null,
    _emailSyncSource: data._emailSyncSource ?? null,
    _emailSyncId: data._emailSyncId ?? null,
  };
}

type TripState = {
  trips: Trip[];
  activeTripId: string | null;
  loading: boolean;
  error: string | null;

  startTripsListener: (userId: string) => void;
  stopTripsListener: () => void;
  refreshTrips: (userId: string) => Promise<void>;
  setActiveTripId: (tripId: string) => void;

  addTrip: (userId: string, input: CreateTripInput) => Promise<Trip | null>;
  updateTrip: (tripId: string, patch: Partial<CreateTripInput>) => Promise<void>;
  deleteTrip: (tripId: string) => Promise<void>;
  deleteCompletedTrips: (userId: string) => Promise<void>;
};

let unsubscribeTrips: Unsubscribe | null = null;

export const useTripStore = create<TripState>((set, get) => ({
  trips: [],
  activeTripId: null,
  loading: false,
  error: null,

  startTripsListener: (userId) => {
    get().stopTripsListener();
    set({ loading: true, error: null });

    const q = query(
      tripsCollection(),
      where('userId', '==', userId),
      orderBy('createdAt', 'desc'),
    );

    unsubscribeTrips = onSnapshot(
      q,
      (snap) => {
        const trips = snap.docs.map((d) => mapTripDoc(d.id, d.data()));
        set((state) => {
          const stillExists = state.activeTripId && trips.some((t) => t.id === state.activeTripId);
          return {
            trips,
            loading: false,
            activeTripId: stillExists ? state.activeTripId : (trips[0]?.id ?? null),
          };
        });
      },
      (err) => set({ loading: false, error: err?.message ?? 'Failed to load trips' }),
    );
  },

  stopTripsListener: () => {
    if (unsubscribeTrips) {
      try { unsubscribeTrips(); } catch {}
      unsubscribeTrips = null;
    }
    set({ trips: [], activeTripId: null, loading: false, error: null });
  },

  refreshTrips: async (userId) => {
    set({ loading: true, error: null });
    try {
      const db = getFirebaseFirestore();
      const q = query(
        tripsCollection(),
        where('userId', '==', userId),
        orderBy('createdAt', 'desc'),
      );
      const snap = await getDocs(q);
      const trips = snap.docs.map((d) => mapTripDoc(d.id, d.data()));
      set({ trips, loading: false, activeTripId: trips[0]?.id ?? null });
    } catch (e: any) {
      set({ loading: false, error: e?.message ?? 'Failed to refresh trips' });
    }
  },

  setActiveTripId: (tripId) => set({ activeTripId: tripId }),

  addTrip: async (userId, input) => {
    set({ loading: true, error: null });
    try {
      const ref = await addDoc(tripsCollection(), {
        ...input,
        userId,
        monitoringStatus: input.monitoringStatus ?? 'unknown',
        lastMileStatus: input.lastMileStatus ?? 'none',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      set({ loading: false, activeTripId: ref.id });
      return { id: ref.id, userId, ...input };
    } catch (e: any) {
      set({ loading: false, error: e?.message ?? 'Failed to create trip' });
      return null;
    }
  },

  updateTrip: async (tripId, patch) => {
    const db = getFirebaseFirestore();
    await updateDoc(doc(db, 'trips', tripId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  },

  deleteTrip: async (tripId: string) => {
    set({ loading: true, error: null });
    try {
      const db = getFirebaseFirestore();
      await deleteDoc(doc(db, 'trips', tripId));
      set((state) => {
        const remaining = state.trips.filter((t) => t.id !== tripId);
        return {
          trips: remaining,
          activeTripId: state.activeTripId === tripId ? (remaining[0]?.id ?? null) : state.activeTripId,
          loading: false,
        };
      });
    } catch (e: any) {
      set({ loading: false, error: e?.message ?? 'Failed to delete trip' });
      throw e;
    }
  },

  deleteCompletedTrips: async (userId: string) => {
    set({ loading: true, error: null });
    try {
      const db = getFirebaseFirestore();
      // Fetch ALL trips for this user, then filter completed client-side
      // using the same status engine as the Trips screen so "Delete all"
      // removes exactly the trips shown under Completed.
      const q = query(
        tripsCollection(),
        where('userId', '==', userId),
      );
      const snap = await getDocs(q);
      const batch: Promise<void>[] = [];
      snap.docs.forEach((d) => {
        const trip = mapTripDoc(d.id, d.data());
        if (!isTripActive(trip)) {
          batch.push(deleteDoc(doc(db, 'trips', d.id)));
        }
      });
      await Promise.all(batch);
      set({ loading: false });
    } catch (e: any) {
      set({ loading: false, error: e?.message ?? 'Failed to delete completed trips' });
      throw e;
    }
  },
}));