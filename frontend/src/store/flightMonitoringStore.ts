import { create } from 'zustand';
import { doc, onSnapshot, type Unsubscribe } from 'firebase/firestore';

import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

export type FlightMonitoring = {
  tripId: string;
  provider?: string | null;
  flightNumber?: string | null;
  airline?: string | null;
  departureAirport?: string | null;
  arrivalAirport?: string | null;
  departureTimezone?: string | null;
  arrivalTimezone?: string | null;
  status: 'scheduled' | 'active' | 'landed' | 'canceled' | 'unknown';
  normalizedStatus?: string | null;
  rawProviderStatus?: string | null;
  delayMinutes: number | null;
  gate: string | null;
  terminal: string | null;
  arrivalGate?: string | null;
  arrivalTerminal?: string | null;
  baggage?: string | null;
  scheduledDeparture?: string | null;
  estimatedDeparture?: string | null;
  departureActual?: string | null;   // ISO string from AviationStack
  scheduledArrival?: string | null;
  estimatedArrival?: string | null;
  arrivalActual?: string | null;
  calculatedArrivalPrediction?: string | null;
  arrivalEstimateSource?: string | null;
  arrivalConfidence?: string | null;
  providerUpdatedAt?: string | null;
  lastSyncedAt?: string | null;
  updatedAt?: any;
};

type FlightMonitoringState = {
  byTripId: Record<string, FlightMonitoring>;
  startFlightMonitoringListener: (tripId: string) => void;
  stopFlightMonitoringListener: (tripId: string) => void;
};

const unsubByTrip: Record<string, Unsubscribe | undefined> = {};

function parse(tripId: string, data: any): FlightMonitoring | null {
  if (!data) return null;

  const statusRaw = String(data.status ?? 'unknown');
  const status: FlightMonitoring['status'] =
    statusRaw === 'scheduled' || statusRaw === 'active' ||
    statusRaw === 'landed'    || statusRaw === 'canceled'
      ? statusRaw : 'unknown';

  return {
    tripId,
    provider: typeof data.provider === 'string' ? data.provider : null,
    flightNumber: typeof data.flightNumber === 'string' ? data.flightNumber : null,
    airline: typeof data.airline === 'string' ? data.airline : null,
    departureAirport: typeof data.departureAirport === 'string' ? data.departureAirport : null,
    arrivalAirport: typeof data.arrivalAirport === 'string' ? data.arrivalAirport : null,
    departureTimezone: typeof data.departureTimezone === 'string' ? data.departureTimezone : null,
    arrivalTimezone: typeof data.arrivalTimezone === 'string' ? data.arrivalTimezone : null,
    status,
    normalizedStatus: typeof data.normalizedStatus === 'string' ? data.normalizedStatus : null,
    rawProviderStatus: typeof data.rawProviderStatus === 'string' ? data.rawProviderStatus : null,
    delayMinutes: typeof data.delayMinutes === 'number' ? data.delayMinutes : null,
    gate: typeof data.gate === 'string' ? data.gate : null,
    terminal: typeof data.terminal === 'string' ? data.terminal : null,
    arrivalGate: typeof data.arrivalGate === 'string' ? data.arrivalGate : null,
    arrivalTerminal: typeof data.arrivalTerminal === 'string' ? data.arrivalTerminal : null,
    baggage: typeof data.baggage === 'string' ? data.baggage : null,
    scheduledDeparture: typeof data.scheduledDeparture === 'string' ? data.scheduledDeparture : null,
    estimatedDeparture: typeof data.estimatedDeparture === 'string' ? data.estimatedDeparture : null,
    departureActual: typeof data.departureActual === 'string' ? data.departureActual : null,
    scheduledArrival: typeof data.scheduledArrival === 'string' ? data.scheduledArrival : null,
    estimatedArrival: typeof data.estimatedArrival === 'string' ? data.estimatedArrival : null,
    arrivalActual: typeof data.arrivalActual === 'string' ? data.arrivalActual : null,
    calculatedArrivalPrediction: typeof data.calculatedArrivalPrediction === 'string' ? data.calculatedArrivalPrediction : null,
    arrivalEstimateSource: typeof data.arrivalEstimateSource === 'string' ? data.arrivalEstimateSource : null,
    arrivalConfidence: typeof data.arrivalConfidence === 'string' ? data.arrivalConfidence : null,
    providerUpdatedAt: typeof data.providerUpdatedAt === 'string' ? data.providerUpdatedAt : null,
    lastSyncedAt: typeof data.lastSyncedAt === 'string' ? data.lastSyncedAt : null,
    updatedAt: data.updatedAt,
  };
}

export const useFlightMonitoringStore = create<FlightMonitoringState>((set, get) => ({
  byTripId: {},

  startFlightMonitoringListener: (tripId) => {
    const db = getFirebaseFirestore();

    // Prevent duplicate listeners
    if (unsubByTrip[tripId]) return;

    unsubByTrip[tripId] = onSnapshot(
      doc(db, 'flight_monitoring', tripId),

      (snap) => {
        if (!snap.exists()) return;

        const parsed = parse(tripId, snap.data());
        if (!parsed) return;

        set((state) => ({
          byTripId: {
            ...state.byTripId,
            [tripId]: parsed,
          },
        }));
      },

      (error) => {
        console.warn('Flight monitoring listener error:', error);
      }
    );
  },

  stopFlightMonitoringListener: (tripId) => {
    const unsub = unsubByTrip[tripId];

    if (unsub) {
      delete unsubByTrip[tripId];
      try {
        unsub();
      } catch (e) {
        console.warn('Error unsubscribing flight monitoring:', e);
      }
    }

    set((state) => {
      const next = { ...state.byTripId };
      delete next[tripId];
      return { byTripId: next };
    });
  },
}));