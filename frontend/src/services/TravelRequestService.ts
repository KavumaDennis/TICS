/**
 * TravelRequestService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Manages "Describe Your Trip" travel requests (collection: `travelRequests`).
 *
 * A travel request is the traveler's description of a trip sent to one matched
 * operator. It is a separate document type from `rideRequests` (which models
 * per-ride pickup→destination requests with driver assignment) and shares its
 * conventions: auto-generated doc ids, serverTimestamp createdAt/updatedAt,
 * `pending` initial status, traveler-owned documents and real-time listeners.
 *
 * The operator web portal reads/responds to the same documents
 * (Web_portal/src/pages/TravelRequestsPage.tsx).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';

import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import type {
  MatchedOperator,
  TravelRequestDoc,
  TravelRequestStatus,
  TripDescription,
} from '@/src/firebase/travelRequestTypes';
import { validateTripDescription } from '@/src/utils/tripDescriptionValidation';
import { fetchOperators } from './OperatorService';
import { rankOperators } from './OperatorMatchingService';
import { notifyOperatorTravelRequest } from './NotificationService';

/* ── Errors ───────────────────────────────────────────────────────────────── */

export class TravelRequestValidationError extends Error {
  constructor(public messages: string[]) {
    super(messages.join('\n'));
    this.name = 'TravelRequestValidationError';
  }
}

export class DuplicateTravelRequestError extends Error {
  constructor(public existingRequestId: string) {
    super('An open request for this trip and operator already exists.');
    this.name = 'DuplicateTravelRequestError';
  }
}

/* ── Matching (fetch + pure ranking) ──────────────────────────────────────── */

/**
 * Load operators with the existing OperatorService and rank them against the
 * trip description using the deterministic matching engine.
 */
export async function findMatchingOperators(
  trip: TripDescription,
): Promise<MatchedOperator[]> {
  const operators = await fetchOperators();
  return rankOperators(operators, trip);
}

/* ── Create a travel request ──────────────────────────────────────────────── */

export interface CreateTravelRequestInput {
  travelerId: string;
  travelerName?: string | null;
  operatorId: string;
  operatorName?: string;
  tripId?: string | null;
  description: TripDescription;
}

/**
 * Find an open (pending/accepted/confirmed) request from the same traveler to
 * the same operator for the same destination + departure date. Used to prevent
 * accidental duplicate submissions.
 */
export async function findOpenDuplicateTravelRequest(
  travelerId: string,
  operatorId: string,
  destination: string,
  departureDate: string,
): Promise<(TravelRequestDoc & { id: string }) | null> {
  const db = getFirebaseFirestore();
  const q = query(
    collection(db, 'travelRequests'),
    where('travelerId', '==', travelerId),
    where('operatorId', '==', operatorId),
    where('status', 'in', ['pending', 'accepted', 'confirmed']),
    limit(10),
  );
  const snap = await getDocs(q);
  const match = snap.docs.find((d) => {
    const data = d.data() as TravelRequestDoc;
    return (
      data.destination.trim().toLowerCase() === destination.trim().toLowerCase() &&
      data.departureDate === departureDate
    );
  });
  return match ? ({ id: match.id, ...match.data() } as TravelRequestDoc & { id: string }) : null;
}

/**
 * Validate and persist a new travel request.
 * Throws TravelRequestValidationError or DuplicateTravelRequestError before
 * any write happens; only returns once Firestore confirms the write.
 */
export async function createTravelRequest(
  input: CreateTravelRequestInput,
): Promise<string> {
  const { description } = input;

  const errors = validateTripDescription(description);
  const messages = Object.values(errors);
  if (messages.length) {
    throw new TravelRequestValidationError(messages);
  }

  const duplicate = await findOpenDuplicateTravelRequest(
    input.travelerId,
    input.operatorId,
    description.destination.name,
    description.departureDate!,
  );
  if (duplicate) {
    throw new DuplicateTravelRequestError(duplicate.id);
  }

  const db = getFirebaseFirestore();
  const ref = doc(collection(db, 'travelRequests'));

  await setDoc(ref, {
    travelerId: input.travelerId,
    travelerName: input.travelerName ?? null,
    operatorId: input.operatorId,
    operatorName: input.operatorName ?? '',
    tripId: input.tripId ?? null,

    destination: description.destination.name.trim(),
    destinationCountry: description.destination.country ?? '',
    destinationId: description.destination.destinationId ?? null,

    departureDate: description.departureDate,
    returnDate: description.returnDate || null,
    travelers: description.travelers,
    tripType: description.tripType,
    services: description.services,
    otherServiceDetails: description.otherServiceDetails?.trim() ?? '',

    budgetMin: description.budgetMin,
    budgetMax: description.budgetMax,
    currency: description.currency || null,
    notes: description.notes?.trim() ?? '',

    status: 'pending' as TravelRequestStatus,
    operatorResponse: null,

    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Best-effort operator notification (mirrors createRideRequest behaviour).
  await notifyOperatorTravelRequest(
    input.operatorId,
    input.travelerName || input.travelerId,
    description.destination.name,
    ref.id,
  ).catch(() => {});

  return ref.id;
}

/* ── Traveler status actions ──────────────────────────────────────────────── */

/** Traveler confirms an operator's proposal (accepted → confirmed). */
export async function confirmTravelRequest(requestId: string): Promise<void> {
  const db = getFirebaseFirestore();
  await updateDoc(doc(db, 'travelRequests', requestId), {
    status: 'confirmed',
    updatedAt: serverTimestamp(),
  });
}

/** Traveler cancels their own request (any open state → cancelled). */
export async function cancelTravelRequest(requestId: string): Promise<void> {
  const db = getFirebaseFirestore();
  await updateDoc(doc(db, 'travelRequests', requestId), {
    status: 'cancelled',
    updatedAt: serverTimestamp(),
  });
}

/* ── Real-time listeners (reuses the established pattern) ─────────────────── */

/** Listen to all of a traveler's travel requests, newest first. */
export function listenToTravelerTravelRequests(
  travelerId: string,
  onData: (requests: (TravelRequestDoc & { id: string })[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  const q = query(
    collection(db, 'travelRequests'),
    where('travelerId', '==', travelerId),
    orderBy('createdAt', 'desc'),
    limit(50),
  );

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      })) as (TravelRequestDoc & { id: string })[];
      onData(items);
    },
    (err) => {
      console.warn('[TravelRequestService] listener error:', err);
      onError?.(err);
    },
  );
}

