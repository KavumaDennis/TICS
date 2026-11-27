/**
 * OperatorService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Manages the Traveler ↔ Operator relationship. Travelers select a tour
 * operator who becomes responsible for managing their rides during the trip.
 * Only the selected operator can assign drivers for that traveler.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import type { OperatorDoc, TravelerOperatorDoc } from '@/src/firebase/lastMileTypes';
import { notifyOperatorNewTraveler } from './NotificationService';
import {
  filterOperatorsByCriteria,
  type OperatorFilterCriteria,
} from './OperatorMatchingService';

/* ── Fetch available operators (with optional country & service filtering) ── */

export async function fetchOperators(
  criteria?: OperatorFilterCriteria,
): Promise<(OperatorDoc & { id: string })[]> {
  const db = getFirebaseFirestore();
  // Operators are stored in the 'users' collection with role == 'operator'
  const q = query(
    collection(db, 'users'),
    where('role', '==', 'operator'),
    limit(50),
  );
  const snap = await getDocs(q);
  const operators = snap.docs.map((d) => ({
    id: d.id,
    ...d.data(),
  })) as (OperatorDoc & { id: string })[];

  // Filter to only active operators (or those without active field for backward compatibility)
  const activeOperators = operators.filter((op) => op.active !== false);

  // Merge catalog metadata & aggregated ratings from `operators/{uid}`
  const catalogDocs = await Promise.all(
    activeOperators.map(async (op) => {
      try {
        const opSnap = await getDoc(doc(db, 'operators', op.id));
        if (!opSnap.exists()) return null;
        const data = opSnap.data() as {
          averageRating?: number;
          totalRatings?: number;
          services?: string[];
          operatingCountries?: string[];
          country?: string;
          priceFrom?: number;
          priceCurrency?: string;
          servicePricing?: Record<string, number>;
          fleetSize?: number;
          avgResponseMinutes?: number | null;
          acceptanceRate?: number | null;
          completedBookings?: number;
          completionRate?: number | null;
        };
        return data;
      } catch {
        return null;
      }
    }),
  );

  const merged = activeOperators.map((op, i) => {
    const catalog = catalogDocs[i];
    if (!catalog) return op;
    return {
      ...op,
      averageRating: catalog.averageRating ?? op.averageRating,
      totalRatings: catalog.totalRatings ?? op.totalRatings,
      services:
        Array.isArray(op.services) && op.services.length > 0
          ? op.services
          : Array.isArray(catalog.services)
            ? catalog.services
            : op.services,
      operatingCountries:
        Array.isArray(op.operatingCountries) && op.operatingCountries.length > 0
          ? op.operatingCountries
          : Array.isArray(catalog.operatingCountries)
            ? catalog.operatingCountries
            : op.operatingCountries,
      country: op.country || catalog.country,
      priceFrom: catalog.priceFrom ?? op.priceFrom,
      priceCurrency: catalog.priceCurrency || op.priceCurrency,
      servicePricing: catalog.servicePricing ?? op.servicePricing,
      fleetSize: catalog.fleetSize ?? op.fleetSize,
      avgResponseMinutes: catalog.avgResponseMinutes ?? op.avgResponseMinutes ?? null,
      acceptanceRate: catalog.acceptanceRate ?? op.acceptanceRate ?? null,
      completedBookings: catalog.completedBookings ?? op.completedBookings,
      completionRate: catalog.completionRate ?? op.completionRate ?? null,
    };
  });

  if (criteria && (criteria.country || criteria.countryCode || criteria.services?.length)) {
    return filterOperatorsByCriteria(merged, criteria);
  }
  return merged;
}

/* ── Select an operator for a trip ────────────────────────────────────────── */

export async function selectOperator(
  travelerId: string,
  operatorId: string,
  operatorName: string,
  operatorPhone: string | undefined,
  operatorLogo: string | undefined,
  tripId: string,
  travelerName?: string,
): Promise<string> {
  const db = getFirebaseFirestore();

  const linkId = `${travelerId}_${operatorId}`;

  // Deactivate any previous active operator for this traveler+trip (excluding same pair)
  const prevQ = query(
    collection(db, 'travelerOperators'),
    where('travelerId', '==', travelerId),
    where('tripId', '==', tripId),
    where('active', '==', true),
  );
  const prevSnap = await getDocs(prevQ);
  await Promise.all(
    prevSnap.docs
      .filter((d) => d.id !== linkId)
      .map((d) =>
        updateDoc(doc(db, 'travelerOperators', d.id), { active: false, updatedAt: serverTimestamp() }),
      ),
  );

  // Create or reactivate canonical relationship doc ({travelerId}_{operatorId})
  // so Firestore security rules can enforce strict O(1) operator tenant scoping.
  const ref = doc(db, 'travelerOperators', linkId);
  await setDoc(
    ref,
    {
      travelerId,
      operatorId,
      operatorName,
      operatorPhone: operatorPhone || '',
      operatorLogo: operatorLogo || '',
      travelerName: travelerName || null,
      tripId,
      assignedAt: serverTimestamp(),
      active: true,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // Notify the operator
  const displayName = travelerName || travelerId;
  await notifyOperatorNewTraveler(operatorId, displayName, tripId).catch(() => {});

  return ref.id;
}

/* ── Get the active operator for a traveler's trip ────────────────────────── */

export async function getActiveOperator(
  travelerId: string,
  tripId: string,
): Promise<(TravelerOperatorDoc & { id: string }) | null> {
  const db = getFirebaseFirestore();
  const q = query(
    collection(db, 'travelerOperators'),
    where('travelerId', '==', travelerId),
    where('tripId', '==', tripId),
    where('active', '==', true),
    limit(1),
  );
  const snap = await getDocs(q);
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() } as TravelerOperatorDoc & { id: string };
}

/* ── Listen to active operator changes in real time ───────────────────────── */

export function listenToActiveOperator(
  travelerId: string,
  tripId: string,
  onData: (operator: (TravelerOperatorDoc & { id: string }) | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  const q = query(
    collection(db, 'travelerOperators'),
    where('travelerId', '==', travelerId),
    where('tripId', '==', tripId),
    where('active', '==', true),
    limit(1),
  );

  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) {
        onData(null);
        return;
      }
      const d = snap.docs[0];
      onData({ id: d.id, ...d.data() } as TravelerOperatorDoc & { id: string });
    },
    (err) => {
      console.warn('[OperatorService] listener error:', err);
      onError?.(err);
    },
  );
}

/* ── Get all travelers assigned to an operator ────────────────────────────── */

export async function getOperatorTravelers(
  operatorId: string,
): Promise<(TravelerOperatorDoc & { id: string })[]> {
  const db = getFirebaseFirestore();
  const q = query(
    collection(db, 'travelerOperators'),
    where('operatorId', '==', operatorId),
    where('active', '==', true),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({
    id: d.id,
    ...d.data(),
  })) as (TravelerOperatorDoc & { id: string })[];
}

/* ── Listen to operator's travelers in real time ──────────────────────────── */

export function listenToOperatorTravelers(
  operatorId: string,
  onData: (travelers: (TravelerOperatorDoc & { id: string })[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  const q = query(
    collection(db, 'travelerOperators'),
    where('operatorId', '==', operatorId),
    where('active', '==', true),
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      })) as (TravelerOperatorDoc & { id: string })[];
      onData(items);
    },
    (err) => {
      console.warn('[OperatorService] listener error:', err);
      onError?.(err);
    },
  );
}