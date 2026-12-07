import { create } from 'zustand';
import { doc, onSnapshot, type Unsubscribe } from 'firebase/firestore';

import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

export type LegMonitoring = {
  legIndex: number;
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
  actualDeparture?: string | null;
  scheduledArrival?: string | null;
  estimatedArrival?: string | null;
  actualArrival?: string | null;
  calculatedArrivalPrediction?: string | null;
  arrivalEstimateSource?: string | null;
  arrivalConfidence?: string | null;
  providerUpdatedAt?: string | null;
  lastSyncedAt?: string | null;
};

export type ConnectionAssessmentDoc = {
  connectionIndex: number;
  fromLegIndex: number;
  toLegIndex: number;
  fromFlightNumber: string | null;
  toFlightNumber: string | null;
  hubAirportCode: string | null;
  hubAirportName: string | null;
  nextDepartureAirportCode: string | null;
  isAirportChange: boolean;
  isTerminalChange: boolean;
  isInternationalTransfer: boolean;
  arrivalTerminal: string | null;
  departureTerminal: string | null;
  scheduledLayoverMinutes: number | null;
  effectiveLayoverMinutes: number | null;
  bufferLostMinutes: number;
  minimumConnectionMinutes: number;
  isStopover: boolean;
  status: 'comfortable' | 'tight' | 'critical' | 'missed' | 'stopover' | 'unknown';
  reason: string;
};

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
  /** Connecting-flight multi-leg monitoring payload */
  isMultiLeg?: boolean;
  activeLegIndex?: number;
  overallConnectionRisk?: 'none' | 'low' | 'tight' | 'critical' | 'missed';
  legs?: LegMonitoring[];
  connections?: ConnectionAssessmentDoc[];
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
    isMultiLeg: typeof data.isMultiLeg === 'boolean' ? data.isMultiLeg : undefined,
    activeLegIndex: typeof data.activeLegIndex === 'number' ? data.activeLegIndex : undefined,
    overallConnectionRisk:
      data.overallConnectionRisk === 'none' ||
      data.overallConnectionRisk === 'low' ||
      data.overallConnectionRisk === 'tight' ||
      data.overallConnectionRisk === 'critical' ||
      data.overallConnectionRisk === 'missed'
        ? data.overallConnectionRisk
        : undefined,
    legs: Array.isArray(data.legs)
      ? data.legs.map((leg: any, idx: number): LegMonitoring => {
          const legStatusRaw = String(leg?.status ?? 'unknown');
          const legStatus: LegMonitoring['status'] =
            legStatusRaw === 'scheduled' || legStatusRaw === 'active' ||
            legStatusRaw === 'landed' || legStatusRaw === 'canceled'
              ? legStatusRaw
              : 'unknown';
          return {
            legIndex: typeof leg?.legIndex === 'number' ? leg.legIndex : idx,
            provider: typeof leg?.provider === 'string' ? leg.provider : null,
            flightNumber: typeof leg?.flightNumber === 'string' ? leg.flightNumber : null,
            airline: typeof leg?.airline === 'string' ? leg.airline : null,
            departureAirport: typeof leg?.departureAirport === 'string' ? leg.departureAirport : null,
            arrivalAirport: typeof leg?.arrivalAirport === 'string' ? leg.arrivalAirport : null,
            departureTimezone: typeof leg?.departureTimezone === 'string' ? leg.departureTimezone : null,
            arrivalTimezone: typeof leg?.arrivalTimezone === 'string' ? leg.arrivalTimezone : null,
            status: legStatus,
            normalizedStatus: typeof leg?.normalizedStatus === 'string' ? leg.normalizedStatus : null,
            rawProviderStatus: typeof leg?.rawProviderStatus === 'string' ? leg.rawProviderStatus : null,
            delayMinutes: typeof leg?.delayMinutes === 'number' ? leg.delayMinutes : null,
            gate: typeof leg?.gate === 'string' ? leg.gate : null,
            terminal: typeof leg?.terminal === 'string' ? leg.terminal : null,
            arrivalGate: typeof leg?.arrivalGate === 'string' ? leg.arrivalGate : null,
            arrivalTerminal: typeof leg?.arrivalTerminal === 'string' ? leg.arrivalTerminal : null,
            baggage: typeof leg?.baggage === 'string' ? leg.baggage : null,
            scheduledDeparture: typeof leg?.scheduledDeparture === 'string' ? leg.scheduledDeparture : null,
            estimatedDeparture: typeof leg?.estimatedDeparture === 'string' ? leg.estimatedDeparture : null,
            actualDeparture: typeof leg?.actualDeparture === 'string' ? leg.actualDeparture : null,
            scheduledArrival: typeof leg?.scheduledArrival === 'string' ? leg.scheduledArrival : null,
            estimatedArrival: typeof leg?.estimatedArrival === 'string' ? leg.estimatedArrival : null,
            actualArrival: typeof leg?.actualArrival === 'string' ? leg.actualArrival : null,
            calculatedArrivalPrediction: typeof leg?.calculatedArrivalPrediction === 'string' ? leg.calculatedArrivalPrediction : null,
            arrivalEstimateSource: typeof leg?.arrivalEstimateSource === 'string' ? leg.arrivalEstimateSource : null,
            arrivalConfidence: typeof leg?.arrivalConfidence === 'string' ? leg.arrivalConfidence : null,
            providerUpdatedAt: typeof leg?.providerUpdatedAt === 'string' ? leg.providerUpdatedAt : null,
            lastSyncedAt: typeof leg?.lastSyncedAt === 'string' ? leg.lastSyncedAt : null,
          };
        })
      : undefined,
    connections: Array.isArray(data.connections) ? data.connections : undefined,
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