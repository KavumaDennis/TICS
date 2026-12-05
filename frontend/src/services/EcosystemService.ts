/**
 * EcosystemService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Unified client SDK for the TICS 4-Phase Ecosystem with automatic Spark-plan
 * Firestore fallbacks when Cloud Functions v2 are not deployed.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { httpsCallable } from 'firebase/functions';
import { isProActive } from '@/src/utils/proStatus';
import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  getFirebaseAuth,
  getFirebaseFirestore,
  getFirebaseFunctions,
} from '@/src/firebase/firebaseApp';

/* ── Helpers ───────────────────────────────────────────────────────────────── */

function isCallableUnavailable(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code.includes('not-found') ||
    code.includes('unimplemented') ||
    code.includes('unavailable') ||
    msg.includes('not-found') ||
    msg.includes('not found') ||
    msg.includes('cors')
  );
}

function randomToken(len = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function randomPin(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function requireUid(): string {
  const uid = getFirebaseAuth().currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  return uid;
}

/* ── Types ─────────────────────────────────────────────────────────────────── */

export interface EcosystemMessage {
  id: string;
  senderId: string;
  senderRole: 'traveler' | 'operator' | 'driver' | 'system';
  type: 'text' | 'quote_card' | 'system_event' | 'recovery_alert' | 'location_pin';
  text: string;
  metadata?: Record<string, any>;
  createdAt?: any;
}

export interface EscrowPaymentRecord {
  id: string;
  paymentId: string;
  receiptNumber: string;
  travelRequestId: string;
  travelerId: string;
  operatorId?: string | null;
  amount: number;
  serviceFee: number;
  feeWaived: boolean;
  totalCharged: number;
  currency: string;
  method: string;
  status: 'escrow_held' | 'released' | 'refunded';
  createdAt?: any;
}

export interface SuggestedAIAction {
  id: string;
  label: string;
  icon: string;
  route: string;
}

/* ── Phase 1: Actionable Recovery & Passport XP ────────────────────────────── */

export async function executeRecoveryAction(params: {
  tripId: string;
  actionType: 'shift_pickup' | 'notify_hotel_late_arrival' | 'request_operator_assist';
  delayMinutes?: number;
  note?: string;
  hotelName?: string;
}) {
  try {
    const fn = httpsCallable<typeof params, Record<string, any>>(
      getFirebaseFunctions(),
      'executeRecoveryAction',
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const uid = requireUid();
    const db = getFirebaseFirestore();
    const nowIso = new Date().toISOString();

    if (params.actionType === 'shift_pickup') {
      const shiftMins = params.delayMinutes && params.delayMinutes > 0 ? Math.round(params.delayMinutes) : 45;
      await sendConversationMessage({
        conversationId: buildConversationId('recovery', params.tripId),
        entityType: 'recovery',
        entityId: params.tripId,
        tripId: params.tripId,
        travelerId: uid,
        senderId: uid,
        senderRole: 'traveler',
        type: 'system_event',
        text: `Pickup window shift requested (+${shiftMins}m). ${params.note || ''}`.trim(),
      }).catch(() => undefined);
      return { ok: true, actionType: params.actionType, shiftMins };
    }

    if (params.actionType === 'notify_hotel_late_arrival') {
      await updateDoc(doc(db, 'trips', params.tripId), {
        lateArrivalNotifiedAt: nowIso,
        lateArrivalNote: params.note || 'Late arrival notice recorded.',
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
      return { ok: true, actionType: params.actionType, recordedAt: nowIso };
    }

    return { ok: true, actionType: params.actionType };
  }
}

export async function awardEcosystemXP(params: {
  amount: number;
  reason: string;
  countryCode?: string;
  actionKey?: string;
}) {
  try {
    const fn = httpsCallable<typeof params, { ok: boolean; totalXP: number; stampedCountry: string | null }>(
      getFirebaseFunctions(),
      'awardEcosystemXP',
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) {
      console.warn('[EcosystemService] awardEcosystemXP skipped:', err);
      return null;
    }
    try {
      const uid = requireUid();
      const db = getFirebaseFirestore();
      const safeAmount = Math.min(500, Math.max(5, Math.round(params.amount || 0)));
      const payload: Record<string, any> = {
        totalXP: increment(safeAmount),
        lastXpReason: params.reason,
        lastXpAwarded: safeAmount,
        updatedAt: serverTimestamp(),
      };
      if (params.countryCode) {
        payload.visitedCountries = arrayUnion(params.countryCode.trim().toUpperCase().slice(0, 3));
      }
      await updateDoc(doc(db, 'users', uid), payload);
      return { ok: true, totalXP: safeAmount, stampedCountry: params.countryCode ?? null };
    } catch (inner) {
      console.warn('[EcosystemService] awardEcosystemXP fallback skipped:', inner);
      return null;
    }
  }
}

/* ── Phase 2: Contextual In-App Chat ───────────────────────────────────────── */

export function buildConversationId(
  entityType: 'travelRequest' | 'assignment' | 'recovery',
  entityId: string,
): string {
  return `${entityType}_${entityId}`;
}

export function listenToConversationMessages(
  conversationId: string,
  onMessages: (messages: EcosystemMessage[]) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  const q = query(
    collection(db, 'conversations', conversationId, 'messages'),
    orderBy('createdAt', 'asc'),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list: EcosystemMessage[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<EcosystemMessage, 'id'>),
      }));
      onMessages(list);
    },
    (err) => {
      console.warn('[EcosystemService] conversation listener error:', err);
      onMessages([]);
    },
  );
}

export async function sendConversationMessage(params: {
  conversationId: string;
  entityType: 'travelRequest' | 'assignment' | 'recovery';
  entityId: string;
  tripId?: string | null;
  travelerId: string;
  operatorId?: string | null;
  driverUid?: string | null;
  senderId: string;
  senderRole: 'traveler' | 'operator' | 'driver';
  text: string;
  type?: EcosystemMessage['type'];
  metadata?: Record<string, any>;
}) {
  const db = getFirebaseFirestore();
  const trimmed = params.text.trim();
  if (!trimmed) return;

  const convRef = doc(db, 'conversations', params.conversationId);
  const participants = Array.from(
    new Set([params.travelerId, params.operatorId, params.driverUid, params.senderId].filter((v): v is string => Boolean(v))),
  );

  await setDoc(
    convRef,
    {
      entityType: params.entityType,
      entityId: params.entityId,
      tripId: params.tripId || null,
      travelerId: params.travelerId,
      operatorId: params.operatorId || '',
      ...(params.driverUid ? { driverUid: params.driverUid } : {}),
      participantIds: participants,
      lastMessage: trimmed.slice(0, 140),
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  await addDoc(collection(db, 'conversations', params.conversationId, 'messages'), {
    senderId: params.senderId,
    senderRole: params.senderRole,
    type: params.type || 'text',
    text: trimmed,
    metadata: params.metadata || null,
    createdAt: serverTimestamp(),
  });
}

/* ── Phase 2: TICS Live Share Links & Pickup PIN ───────────────────────────── */

export async function createTripShareLink(params: {
  tripId: string;
  expiresInHours?: number;
  showFlight?: boolean;
  showWeather?: boolean;
  showPickupStatus?: boolean;
  showHotel?: boolean;
}) {
  try {
    const fn = httpsCallable<typeof params, { ok: boolean; token: string; expiresAt: string; sharePath: string }>(
      getFirebaseFunctions(),
      'createTripShareLink',
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const uid = requireUid();
    const db = getFirebaseFirestore();
    const token = randomToken(18);
    const hours = Math.min(336, Math.max(2, params.expiresInHours || 72));
    const expiresAt = new Date(Date.now() + hours * 3600_000).toISOString();

    const [tripSnap, flightSnap, weatherSnap] = await Promise.all([
      getDoc(doc(db, 'trips', params.tripId)),
      getDoc(doc(db, 'flight_monitoring', params.tripId)).catch(() => null),
      getDoc(doc(db, 'weather_monitoring', params.tripId)).catch(() => null),
    ]);
    const trip = tripSnap.exists() ? tripSnap.data() : {};
    const flight = flightSnap?.exists() ? flightSnap.data() : null;
    const weather = weatherSnap?.exists() ? weatherSnap.data() : null;

    await setDoc(doc(db, 'tripShareLinks', token), {
      token,
      tripId: params.tripId,
      ownerId: uid,
      active: true,
      expiresAt,
      privacy: {
        showFlight: params.showFlight !== false,
        showWeather: params.showWeather !== false,
        showPickupStatus: params.showPickupStatus !== false,
        showHotel: Boolean(params.showHotel),
      },
      snapshot: {
        trip: {
          title: trip.title || `${trip.from || ''} → ${trip.to || ''}`,
          from: trip.from || null,
          to: trip.to || null,
          flightNumber: trip.flightNumber || null,
          airline: typeof trip.airline === 'string' ? trip.airline : trip.airline?.name || null,
          departureTime: trip.departureTime || null,
          arrivalTime: trip.arrivalTime || null,
          status: trip.status || 'upcoming',
          monitoringStatus: trip.monitoringStatus || 'on_track',
          hotelName: params.showHotel ? (trip.hotels?.[0]?.name ?? trip.hotelName ?? null) : null,
        },
        flight: flight
          ? {
              status: flight.normalizedStatus || flight.status || 'scheduled',
              delayMinutes: flight.delayMinutes ?? 0,
              departureGate: flight.departureGate || null,
              arrivalTerminal: flight.arrivalTerminal || null,
              estimatedArrival: flight.estimatedArrival || null,
            }
          : null,
        weather: weather
          ? {
              tempC: weather.tempC ?? null,
              condition: weather.condition || weather.description || null,
              riskLevel: weather.riskLevel || 'low',
            }
          : null,
        pickup: null,
      },
      viewCount: 0,
      createdAt: serverTimestamp(),
    });

    return { ok: true, token, expiresAt, sharePath: `/share/${token}` };
  }
}

export async function ensurePickupPin(assignmentId: string) {
  try {
    const fn = httpsCallable<{ assignmentId: string }, { ok: boolean; pickupPin: string; handshakeVerified: boolean }>(
      getFirebaseFunctions(),
      'ensurePickupPin',
    );
    const res = await fn({ assignmentId });
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const db = getFirebaseFirestore();
    const ref = doc(db, 'assignments', assignmentId);
    const snap = await getDoc(ref);
    const existing = snap.exists() ? snap.data() : null;
    if (existing?.pickupPin) {
      return { ok: true, pickupPin: String(existing.pickupPin), handshakeVerified: Boolean(existing.handshakeVerifiedAt) };
    }
    const pin = randomPin();
    await updateDoc(ref, { pickupPin: pin, updatedAt: serverTimestamp() }).catch(() => undefined);
    return { ok: true, pickupPin: pin, handshakeVerified: false };
  }
}

export async function verifyPickupHandshake(assignmentId: string, pin: string) {
  try {
    const fn = httpsCallable<{ assignmentId: string; pin: string }, { ok: boolean; status: string; verified: boolean }>(
      getFirebaseFunctions(),
      'verifyPickupHandshake',
    );
    const res = await fn({ assignmentId, pin });
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const db = getFirebaseFirestore();
    const ref = doc(db, 'assignments', assignmentId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Assignment not found.');
    if (String(snap.data()?.pickupPin || '') !== pin.trim()) {
      throw new Error('Incorrect 4-digit Pickup PIN.');
    }
    await updateDoc(ref, {
      status: 'in_progress',
      handshakeVerifiedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ok: true, status: 'in_progress', verified: true };
  }
}

/* ── Phase 3: Verified Reviews, Escrow Payments & TICS Pro ─────────────────── */

export async function submitVerifiedReview(params: {
  entityType: 'travelRequest' | 'assignment';
  entityId: string;
  operatorId: string;
  rating: number;
  comment?: string;
  tags?: string[];
}) {
  try {
    const fn = httpsCallable<typeof params, { ok: boolean; reviewId: string; operatorRating: number; xpAwarded: number }>(
      getFirebaseFunctions(),
      'submitVerifiedReview',
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const uid = requireUid();
    const db = getFirebaseFirestore();
    const safeRating = Math.min(5, Math.max(1, Math.round(params.rating)));
    const reviewId = `${params.entityType}_${params.entityId}_${uid}`;
    await setDoc(doc(db, 'reviews', reviewId), {
      entityType: params.entityType,
      entityId: params.entityId,
      operatorId: params.operatorId,
      travelerId: uid,
      rating: safeRating,
      comment: String(params.comment || '').trim().slice(0, 600),
      tags: Array.isArray(params.tags) ? params.tags.slice(0, 6) : [],
      verified: true,
      createdAt: serverTimestamp(),
    });
    await awardEcosystemXP({ amount: 50, reason: 'Verified operator review' });
    return { ok: true, reviewId, operatorRating: safeRating, xpAwarded: 50 };
  }
}

export async function createEscrowPayment(params: {
  travelRequestId: string;
  amount: number;
  currency?: string;
  method?: 'stripe_card' | 'mobile_money_mtn' | 'mobile_money_airtel' | 'flutterwave';
}) {
  try {
    const fn = httpsCallable<
      typeof params,
      { ok: boolean; paymentId: string; receiptNumber: string; totalCharged: number; serviceFee: number; feeWaived: boolean; status: string }
    >(getFirebaseFunctions(), 'createEscrowPayment');
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const uid = requireUid();
    const db = getFirebaseFirestore();
    const [reqSnap, userSnap] = await Promise.all([
      getDoc(doc(db, 'travelRequests', params.travelRequestId)),
      getDoc(doc(db, 'users', uid)),
    ]);
    const reqData = reqSnap.exists() ? reqSnap.data() : {};
    const userData = userSnap.exists() ? userSnap.data() : {};
    const feeWaived = isProActive(userData) || Number(userData.totalXP || 0) >= 3000;
    const serviceFee = feeWaived ? 0 : Math.round(params.amount * 0.05 * 100) / 100;
    const totalCharged = Math.round((params.amount + serviceFee) * 100) / 100;
    const currency = String(params.currency || 'USD').toUpperCase();
    const receiptNumber = `TICS-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 899)}`;

    const payRef = await addDoc(collection(db, 'payments'), {
      receiptNumber,
      travelRequestId: params.travelRequestId,
      travelerId: uid,
      operatorId: reqData.operatorId || null,
      amount: params.amount,
      serviceFee,
      feeWaived,
      totalCharged,
      currency,
      method: params.method || 'stripe_card',
      status: 'escrow_held',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      ok: true,
      paymentId: payRef.id,
      receiptNumber,
      totalCharged,
      serviceFee,
      feeWaived,
      status: 'escrow_held',
    };
  }
}

export async function releaseEscrowPayment(paymentId: string) {
  try {
    const fn = httpsCallable<{ paymentId: string }, { ok: boolean; paymentId: string; status: string }>(
      getFirebaseFunctions(),
      'releaseEscrowPayment',
    );
    const res = await fn({ paymentId });
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const db = getFirebaseFirestore();
    await updateDoc(doc(db, 'payments', paymentId), {
      status: 'released',
      releasedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ok: true, paymentId, status: 'released' };
  }
}

export function listenToMyPayments(
  uid: string,
  onPayments: (payments: EscrowPaymentRecord[]) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  const q = query(collection(db, 'payments'), where('travelerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({
        id: d.id,
        paymentId: d.id,
        ...(d.data() as Omit<EscrowPaymentRecord, 'id' | 'paymentId'>),
      }));
      onPayments(rows);
    },
    () => onPayments([]),
  );
}

export async function activateTicsPro(params: { plan: 'trial' | 'monthly' | 'annual'; method?: string }) {
  try {
    const fn = httpsCallable<typeof params, { ok: boolean; active: boolean; plan: string; expiresAt: string }>(
      getFirebaseFunctions(),
      'activateTicsPro',
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const uid = requireUid();
    const db = getFirebaseFirestore();
    const days = params.plan === 'annual' ? 365 : params.plan === 'trial' ? 14 : 30;
    const expiresAt = new Date(Date.now() + days * 24 * 3600_000).toISOString();
    await setDoc(
      doc(db, 'users', uid),
      {
        premium: {
          active: true,
          plan: params.plan,
          method: params.method || 'in_app',
          activatedAt: new Date().toISOString(),
          expiresAt,
        },
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return { ok: true, active: true, plan: params.plan, expiresAt };
  }
}

/* ── Phase 4: Shared Group Trips ───────────────────────────────────────────── */

export async function inviteTripCompanion(params: { tripId: string; email: string; role?: 'companion' | 'coordinator' }) {
  try {
    const fn = httpsCallable<typeof params, { ok: boolean; inviteCode: string; email: string; autoLinked: boolean }>(
      getFirebaseFunctions(),
      'inviteTripCompanion',
    );
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const uid = requireUid();
    const db = getFirebaseFirestore();
    const normalizedEmail = params.email.trim().toLowerCase();
    const inviteCode = randomToken(8).toUpperCase();

    await setDoc(doc(db, 'tripInvites', inviteCode), {
      inviteCode,
      tripId: params.tripId,
      ownerId: uid,
      email: normalizedEmail,
      role: params.role || 'companion',
      status: 'pending',
      createdAt: serverTimestamp(),
    });

    await updateDoc(doc(db, 'trips', params.tripId), {
      companionEmails: arrayUnion(normalizedEmail),
      updatedAt: serverTimestamp(),
    });

    return { ok: true, inviteCode, email: normalizedEmail, autoLinked: false };
  }
}

export async function joinTripByInvite(inviteCode: string) {
  try {
    const fn = httpsCallable<{ inviteCode: string }, { ok: boolean; tripId: string }>(
      getFirebaseFunctions(),
      'joinTripByInvite',
    );
    const res = await fn({ inviteCode });
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;
    const uid = requireUid();
    const db = getFirebaseFirestore();
    const code = inviteCode.trim().toUpperCase();
    const invRef = doc(db, 'tripInvites', code);
    const invSnap = await getDoc(invRef);
    if (!invSnap.exists()) throw new Error('Trip invite code not found.');
    const inv = invSnap.data();
    await updateDoc(invRef, {
      status: 'accepted',
      acceptedBy: uid,
      acceptedAt: serverTimestamp(),
    });
    return { ok: true, tripId: String(inv.tripId || '') };
  }
}
