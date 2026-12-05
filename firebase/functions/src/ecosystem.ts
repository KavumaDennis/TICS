/**
 * ecosystem.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Server-authoritative Cloud Functions powering the TICS 4-Phase Ecosystem:
 *   Phase 1: Actionable Recovery (`executeRecoveryAction`), Trusted Passport XP (`awardEcosystemXP`)
 *   Phase 2: TICS Live Share Links (`createTripShareLink`, `getPublicTripShare`),
 *            Driver Companion & 4-Digit Pickup Handshake (`driverUpdateAssignment`, `verifyPickupHandshake`)
 *   Phase 3: Verified Two-Way Reviews (`submitVerifiedReview`),
 *            In-App Escrow Payments (`createEscrowPayment`, `releaseEscrowPayment`),
 *            TICS Pro Membership (`activateTicsPro`)
 *   Phase 4: Shared Group Trips (`inviteTripCompanion`, `joinTripByInvite`),
 *            B2B Organization Management (`upsertOrganization`)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as admin from 'firebase-admin';
import * as crypto from 'crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';

function requireAuth(request: { auth?: { uid: string; token?: Record<string, any> } }): string {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Authentication required.');
  }
  return request.auth.uid;
}

async function hasOperatorRole(uid: string, token?: Record<string, any>): Promise<boolean> {
  if (token?.role === 'operator' || token?.role === 'admin') return true;
  const snap = await admin.firestore().collection('users').doc(uid).get();
  const role = snap.data()?.role;
  return role === 'operator' || role === 'admin';
}

async function isAdminCaller(uid: string, token?: Record<string, any>): Promise<boolean> {
  if (token?.role === 'admin') return true;
  const snap = await admin.firestore().collection('users').doc(uid).get();
  return snap.data()?.role === 'admin';
}

async function hasActiveOperatorLink(
  db: FirebaseFirestore.Firestore,
  travelerId: string,
  operatorUid: string,
): Promise<boolean> {
  if (!travelerId || !operatorUid) return false;
  const linkSnap = await db.collection('travelerOperators').doc(`${travelerId}_${operatorUid}`).get();
  return linkSnap.exists && linkSnap.data()?.active === true;
}

function safeCompareSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const VALID_ASSIGNMENT_STATUSES = new Set([
  'assigned',
  'driver_en_route',
  'driver_arrived',
  'in_progress',
  'near_destination',
  'completed',
  'cancelled',
]);

function generatePin(): string {
  return String(crypto.randomInt(1000, 9999));
}

function generateToken(bytes = 18): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

/* ============================================================================
 * PHASE 1: Actionable Recovery & Trusted Passport XP
 * ========================================================================== */

export const executeRecoveryAction = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { tripId, actionType, delayMinutes, note, hotelName } = (request.data || {}) as {
    tripId?: string;
    actionType?: 'shift_pickup' | 'notify_hotel_late_arrival' | 'request_operator_assist';
    delayMinutes?: number;
    note?: string;
    hotelName?: string;
  };

  if (!tripId || !actionType) {
    throw new HttpsError('invalid-argument', 'tripId and actionType are required.');
  }

  const db = admin.firestore();
  const tripRef = db.collection('trips').doc(tripId);
  const tripSnap = await tripRef.get();
  if (!tripSnap.exists) {
    throw new HttpsError('not-found', 'Trip not found.');
  }
  const trip = tripSnap.data()!;
  const planRef = db.collection('recoveryPlans').doc(tripId);
  const planSnap = await planRef.get();
  const isOwner = trip.userId === uid || (Array.isArray(trip.companionUids) && trip.companionUids.includes(uid));
  const isAdmin = await isAdminCaller(uid, request.auth?.token);
  const isLinkedOperator =
    !isOwner &&
    !isAdmin &&
    (await hasOperatorRole(uid, request.auth?.token)) &&
    (planSnap.data()?.operatorId === uid ||
      trip.operatorId === uid ||
      (await hasActiveOperatorLink(db, String(trip.userId || ''), uid)));
  if (!isOwner && !isAdmin && !isLinkedOperator) {
    throw new HttpsError('permission-denied', 'Not authorized to execute recovery actions for this trip.');
  }

  const nowIso = new Date().toISOString();
  const operatorId = (planSnap.data()?.operatorId as string | undefined) ?? (trip.operatorId as string | undefined) ?? null;

  if (actionType === 'shift_pickup') {
    const shiftMins = typeof delayMinutes === 'number' && delayMinutes > 0 ? Math.round(delayMinutes) : 45;
    const assignSnap = await db
      .collection('assignments')
      .where('tripId', '==', tripId)
      .limit(5)
      .get();

    const updatedAssignmentIds: string[] = [];
    const batch = db.batch();

    for (const docSnap of assignSnap.docs) {
      const data = docSnap.data();
      if (data.status === 'completed' || data.status === 'cancelled') continue;
      updatedAssignmentIds.push(docSnap.id);
      batch.update(docSnap.ref, {
        pickupShiftedMinutes: shiftMins,
        pickupDisruptionNote: note || `Pickup shifted +${shiftMins}m due to flight delay`,
        pickupAdjustedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });

      // Inject automated system bubble into contextual conversation
      const convRef = db.collection('conversations').doc(`assignment_${docSnap.id}`);
      batch.set(
        convRef,
        {
          entityType: 'assignment',
          entityId: docSnap.id,
          tripId,
          travelerId: trip.userId,
          operatorId: data.operatorId || operatorId || '',
          participantIds: Array.from(new Set([trip.userId, data.operatorId || operatorId].filter(Boolean))),
          lastMessage: `Pickup auto-shifted +${shiftMins}m due to flight delay.`,
          lastMessageAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      batch.set(convRef.collection('messages').doc(), {
        senderId: 'system',
        senderRole: 'system',
        type: 'system_event',
        text: `Flight disruption update: Pickup window shifted by +${shiftMins} minutes.${note ? ` Note: ${note}` : ''}`,
        metadata: { actionType, shiftMins, tripId },
        createdAt: FieldValue.serverTimestamp(),
      });

      if (data.operatorId) {
        batch.set(db.collection('notifications').doc(), {
          userId: data.operatorId,
          type: 'recovery_pickup_shift',
          title: 'Airport Pickup Shifted',
          message: `Traveler shifted pickup for ${trip.flightNumber || trip.title} by +${shiftMins}m.`,
          tripId,
          assignmentId: docSnap.id,
          read: false,
          createdAt: FieldValue.serverTimestamp(),
        });
      }
    }

    batch.set(
      planRef,
      {
        tripId,
        travelerId: trip.userId,
        lastActionExecuted: 'shift_pickup',
        lastActionAt: nowIso,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    await batch.commit();
    return { ok: true, actionType, shiftedAssignments: updatedAssignmentIds.length, shiftMins };
  }

  if (actionType === 'notify_hotel_late_arrival') {
    const resolvedHotel =
      hotelName ||
      (Array.isArray(trip.hotels) && trip.hotels[0]?.name) ||
      trip.hotelName ||
      'Accommodation';

    await db.runTransaction(async (tx) => {
      tx.set(
        tripRef,
        {
          lateArrivalNotifiedAt: nowIso,
          lateArrivalHotel: resolvedHotel,
          lateArrivalNote: note || `Delayed arrival notice recorded for ${resolvedHotel}.`,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      tx.set(
        planRef,
        {
          tripId,
          travelerId: trip.userId,
          hotelNotified: true,
          hotelNotifiedAt: nowIso,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    });

    return { ok: true, actionType, hotelName: resolvedHotel, recordedAt: nowIso };
  }

  // request_operator_assist
  const assistText = note || 'Traveler requested priority operator recovery assistance.';
  const batch = db.batch();
  batch.set(
    planRef,
    {
      tripId,
      travelerId: trip.userId,
      operatorId: operatorId || null,
      status: 'assistance_requested',
      assistanceRequestedAt: nowIso,
      assistanceMessage: assistText,
      assistanceNote: assistText,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  if (operatorId) {
    batch.set(db.collection('notifications').doc(), {
      userId: operatorId,
      type: 'recovery_assistance',
      title: 'Priority Trip Recovery Request',
      message: `Traveler needs assistance on ${trip.title || trip.flightNumber || 'active trip'}.`,
      tripId,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });

    const convRef = db.collection('conversations').doc(`recovery_${tripId}`);
    batch.set(
      convRef,
      {
        entityType: 'recovery',
        entityId: tripId,
        tripId,
        travelerId: trip.userId,
        operatorId,
        participantIds: [trip.userId, operatorId],
        lastMessage: 'Priority recovery assistance requested.',
        lastMessageAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    batch.set(convRef.collection('messages').doc(), {
      senderId: uid,
      senderRole: 'traveler',
      type: 'recovery_alert',
      text: note || 'I need operator assistance adjusting my ground plan due to a flight disruption.',
      metadata: { tripId },
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  await batch.commit();
  return { ok: true, actionType, operatorNotified: Boolean(operatorId) };
});

export const awardEcosystemXP = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { amount, reason, countryCode, actionKey } = (request.data || {}) as {
    amount?: number;
    reason?: string;
    countryCode?: string;
    actionKey?: string;
  };

  const safeAmount = Math.min(500, Math.max(5, Math.round(Number(amount || 0))));
  const safeReason = String(reason || 'Ecosystem activity').slice(0, 120);
  const db = admin.firestore();
  const userRef = db.collection('users').doc(uid);

  let newTotal = 0;
  let stampedCountry: string | null = null;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const data = snap.exists ? snap.data()! : {};
    const awardedKeys: string[] = Array.isArray(data.awardedXpKeys) ? data.awardedXpKeys : [];
    if (actionKey && awardedKeys.includes(actionKey)) {
      newTotal = Number(data.totalXP || 0);
      return;
    }

    const currentXP = Number(data.totalXP || 0);
    const visited: string[] = Array.isArray(data.visitedCountries) ? [...data.visitedCountries] : [];
    let bonus = 0;

    if (countryCode && typeof countryCode === 'string') {
      const normalized = countryCode.trim().toUpperCase().slice(0, 3);
      if (normalized && !visited.includes(normalized)) {
        visited.push(normalized);
        stampedCountry = normalized;
        bonus = 150;
      }
    }

    newTotal = currentXP + safeAmount + bonus;
    const nextKeys = actionKey ? [...awardedKeys.slice(-99), actionKey] : awardedKeys;

    tx.set(
      userRef,
      {
        totalXP: newTotal,
        visitedCountries: visited,
        lastXpReason: stampedCountry ? `${safeReason} + New stamp (${stampedCountry})` : safeReason,
        lastXpAwarded: safeAmount + bonus,
        awardedXpKeys: nextKeys,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });

  return { ok: true, totalXP: newTotal, stampedCountry };
});

/* ============================================================================
 * PHASE 2: TICS Live Share Links & Driver Companion + Pickup PIN Handshake
 * ========================================================================== */

export const createTripShareLink = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { tripId, expiresInHours = 72, showFlight = true, showWeather = true, showPickupStatus = true, showHotel = false } =
    (request.data || {}) as {
      tripId?: string;
      expiresInHours?: number;
      showFlight?: boolean;
      showWeather?: boolean;
      showPickupStatus?: boolean;
      showHotel?: boolean;
    };

  if (!tripId) {
    throw new HttpsError('invalid-argument', 'tripId is required.');
  }

  const db = admin.firestore();
  const tripSnap = await db.collection('trips').doc(tripId).get();
  if (!tripSnap.exists) {
    throw new HttpsError('not-found', 'Trip not found.');
  }
  const trip = tripSnap.data()!;
  if (trip.userId !== uid) {
    throw new HttpsError('permission-denied', 'Only the trip owner can create a live share link.');
  }

  const token = generateToken(16);
  const clampedHours = Math.min(336, Math.max(2, Number(expiresInHours) || 72));
  const expiresAt = new Date(Date.now() + clampedHours * 3600_000).toISOString();

  await db.collection('tripShareLinks').doc(token).set({
    token,
    tripId,
    ownerId: uid,
    active: true,
    expiresAt,
    privacy: {
      showFlight: Boolean(showFlight),
      showWeather: Boolean(showWeather),
      showPickupStatus: Boolean(showPickupStatus),
      showHotel: Boolean(showHotel),
    },
    viewCount: 0,
    createdAt: FieldValue.serverTimestamp(),
  });

  return {
    ok: true,
    token,
    expiresAt,
    sharePath: `/share/${token}`,
  };
});

export const getPublicTripShare = onCall({ region: 'us-central1' }, async (request) => {
  const { token } = (request.data || {}) as { token?: string };
  if (!token || typeof token !== 'string' || token.length < 10) {
    throw new HttpsError('invalid-argument', 'Valid share token is required.');
  }

  const db = admin.firestore();
  const linkRef = db.collection('tripShareLinks').doc(token);
  const linkSnap = await linkRef.get();
  if (!linkSnap.exists) {
    throw new HttpsError('not-found', 'Live share link not found.');
  }
  const link = linkSnap.data()!;
  if (!link.active || (link.expiresAt && Date.parse(link.expiresAt) < Date.now())) {
    throw new HttpsError('failed-precondition', 'This TICS Live Link has expired or been revoked.');
  }

  const [tripSnap, flightSnap, weatherSnap, assignSnap] = await Promise.all([
    db.collection('trips').doc(link.tripId).get(),
    link.privacy?.showFlight ? db.collection('flight_monitoring').doc(link.tripId).get() : Promise.resolve(null),
    link.privacy?.showWeather ? db.collection('weather_monitoring').doc(link.tripId).get() : Promise.resolve(null),
    link.privacy?.showPickupStatus
      ? db.collection('assignments').where('tripId', '==', link.tripId).limit(1).get()
      : Promise.resolve(null),
  ]);

  if (!tripSnap.exists) {
    throw new HttpsError('not-found', 'Trip no longer exists.');
  }

  // Increment view count best-effort
  linkRef.update({ viewCount: FieldValue.increment(1), lastViewedAt: FieldValue.serverTimestamp() }).catch(() => {});

  const trip = tripSnap.data()!;
  const flight = flightSnap?.exists ? flightSnap.data() : null;
  const weather = weatherSnap?.exists ? weatherSnap.data() : null;
  const assignment = assignSnap && !assignSnap.empty ? assignSnap.docs[0].data() : null;

  return {
    ok: true,
    expiresAt: link.expiresAt,
    trip: {
      title: trip.title || `${trip.from || ''} → ${trip.to || ''}`,
      from: trip.from || null,
      to: trip.to || null,
      flightNumber: trip.flightNumber || null,
      airline: trip.airline || null,
      departureTime: trip.departureTime || null,
      arrivalTime: trip.arrivalTime || null,
      status: trip.status || 'upcoming',
      monitoringStatus: trip.monitoringStatus || 'on_track',
      hotelName: link.privacy?.showHotel ? (trip.hotels?.[0]?.name ?? trip.hotelName ?? null) : null,
    },
    flight: flight
      ? {
          status: flight.normalizedStatus || flight.status || 'scheduled',
          delayMinutes: flight.delayMinutes ?? 0,
          departureGate: flight.departureGate || null,
          arrivalTerminal: flight.arrivalTerminal || null,
          estimatedArrival: flight.estimatedArrival || null,
          updatedAt: flight.updatedAt || null,
        }
      : null,
    weather: weather
      ? {
          tempC: weather.tempC ?? null,
          condition: weather.condition || weather.description || null,
          riskLevel: weather.riskLevel || 'low',
        }
      : null,
    pickup: assignment
      ? {
          status: assignment.status || 'assigned',
          driverName: assignment.driverName || null,
          vehicleModel: assignment.vehicleModel || null,
          pickupShiftedMinutes: assignment.pickupShiftedMinutes ?? 0,
          handshakeVerified: Boolean(assignment.handshakeVerifiedAt),
        }
      : null,
  };
});

export const ensurePickupPin = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { assignmentId } = (request.data || {}) as { assignmentId?: string };
  if (!assignmentId) {
    throw new HttpsError('invalid-argument', 'assignmentId is required.');
  }

  const db = admin.firestore();
  const ref = db.collection('assignments').doc(assignmentId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Assignment not found.');
  }
  const data = snap.data()!;
  if (data.travelerId !== uid && data.operatorId !== uid) {
    throw new HttpsError('permission-denied', 'Not authorized to view this pickup PIN.');
  }

  if (data.pickupPin) {
    return { ok: true, pickupPin: String(data.pickupPin), handshakeVerified: Boolean(data.handshakeVerifiedAt) };
  }

  const pin = generatePin();
  await ref.update({ pickupPin: pin, updatedAt: FieldValue.serverTimestamp() });
  return { ok: true, pickupPin: pin, handshakeVerified: false };
});

export const verifyPickupHandshake = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { assignmentId, pin } = (request.data || {}) as { assignmentId?: string; pin?: string };
  if (!assignmentId || !pin) {
    throw new HttpsError('invalid-argument', 'assignmentId and 4-digit pin are required.');
  }

  const db = admin.firestore();
  const ref = db.collection('assignments').doc(assignmentId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Assignment not found.');
  }
  const data = snap.data()!;
  const isAdmin = await isAdminCaller(uid, request.auth?.token);
  const isAuthorized =
    data.operatorId === uid ||
    data.driverUid === uid ||
    data.travelerId === uid ||
    isAdmin;
  if (!isAuthorized) {
    throw new HttpsError('permission-denied', 'Not authorized to verify this pickup handshake.');
  }

  if (!data.pickupPin) {
    throw new HttpsError('failed-precondition', 'No Pickup PIN has been issued for this assignment yet.');
  }
  const failedAttempts = Number(data.pinFailedAttempts || 0);
  if (failedAttempts >= 5) {
    throw new HttpsError(
      'resource-exhausted',
      'Too many failed Pickup PIN attempts. Contact support or issue a new PIN.',
    );
  }
  if (!safeCompareSecret(String(data.pickupPin), String(pin).trim())) {
    await ref.update({
      pinFailedAttempts: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    });
    throw new HttpsError('invalid-argument', 'Incorrect 4-digit Pickup PIN. Please confirm with the traveler.');
  }

  const batch = db.batch();
  batch.update(ref, {
    status: 'in_progress',
    pinFailedAttempts: 0,
    handshakeVerifiedAt: FieldValue.serverTimestamp(),
    handshakeVerifiedBy: uid,
    updatedAt: FieldValue.serverTimestamp(),
  });
  if (data.tripId) {
    batch.set(
      db.collection('trips').doc(data.tripId),
      { lastMileStatus: 'in_progress', updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    );
  }
  const convRef = db.collection('conversations').doc(`assignment_${assignmentId}`);
  batch.set(
    convRef,
    {
      entityType: 'assignment',
      entityId: assignmentId,
      tripId: data.tripId || null,
      travelerId: data.travelerId || '',
      operatorId: data.operatorId || '',
      driverUid: data.driverUid || null,
      participantIds: Array.from(new Set([data.travelerId, data.operatorId, data.driverUid].filter(Boolean))),
      lastMessage: '4-Digit Pickup Safety PIN verified — ride is now in progress.',
      lastMessageAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.set(convRef.collection('messages').doc(), {
    senderId: 'system',
    senderRole: 'system',
    type: 'system_event',
    text: '4-Digit Pickup Safety Handshake verified. Your ride is now in progress.',
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return { ok: true, status: 'in_progress', verified: true };
});

export const driverUpdateAssignment = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { assignmentId, status, driverLat, driverLng } = (request.data || {}) as {
    assignmentId?: string;
    status?: 'assigned' | 'driver_en_route' | 'driver_arrived' | 'in_progress' | 'near_destination' | 'completed' | 'cancelled';
    driverLat?: number;
    driverLng?: number;
  };

  if (!assignmentId || !status || !VALID_ASSIGNMENT_STATUSES.has(status)) {
    throw new HttpsError('invalid-argument', 'assignmentId and a valid status are required.');
  }
  if (
    (driverLat !== undefined && (typeof driverLat !== 'number' || !Number.isFinite(driverLat) || driverLat < -90 || driverLat > 90)) ||
    (driverLng !== undefined && (typeof driverLng !== 'number' || !Number.isFinite(driverLng) || driverLng < -180 || driverLng > 180))
  ) {
    throw new HttpsError('invalid-argument', 'Invalid driver coordinates.');
  }

  const db = admin.firestore();
  const ref = db.collection('assignments').doc(assignmentId);
  const snap = await ref.get();
  if (!snap.exists) {
    throw new HttpsError('not-found', 'Assignment not found.');
  }
  const data = snap.data()!;
  const isAdmin = await isAdminCaller(uid, request.auth?.token);
  const isAllowed =
    data.operatorId === uid ||
    data.driverUid === uid ||
    isAdmin;
  if (!isAllowed) {
    throw new HttpsError('permission-denied', 'Only the assigned operator or driver can update assignment status.');
  }

  const updatePayload: Record<string, any> = {
    status,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (typeof driverLat === 'number' && typeof driverLng === 'number') {
    updatePayload.driverLocation = { latitude: driverLat, longitude: driverLng, updatedAt: new Date().toISOString() };
  }
  if (!data.pickupPin) {
    updatePayload.pickupPin = generatePin();
  }

  const batch = db.batch();
  batch.update(ref, updatePayload);

  if (data.driverId && typeof driverLat === 'number' && typeof driverLng === 'number') {
    const locDocId = data.driverUid || data.driverId;
    batch.set(
      db.collection('driverLocations').doc(locDocId),
      {
        driverId: locDocId,
        driverDocId: data.driverId,
        operatorId: data.operatorId || uid,
        assignmentId,
        latitude: driverLat,
        longitude: driverLng,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  if (data.tripId) {
    batch.set(
      db.collection('trips').doc(data.tripId),
      {
        lastMileStatus: status,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  if (status === 'completed') {
    batch.set(db.collection('rides').doc(assignmentId), {
      assignmentId,
      operatorId: data.operatorId || uid,
      travelerId: data.travelerId || null,
      tripId: data.tripId || null,
      driverId: data.driverId || null,
      driverUid: data.driverUid || null,
      driverName: data.driverName || null,
      pickupLocation: data.pickupLocation || null,
      destinationName: data.destination?.name || data.destinationName || null,
      status: 'completed',
      completedAt: FieldValue.serverTimestamp(),
      createdAt: data.createdAt || FieldValue.serverTimestamp(),
    });
  }

  await batch.commit();
  return { ok: true, assignmentId, status };
});

export const registerDriverAccount = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { name, phone, vehicle, plateNumber, licenseNumber, operatorId, operatorName } = (request.data || {}) as {
    name?: string;
    phone?: string;
    vehicle?: string;
    plateNumber?: string;
    licenseNumber?: string;
    operatorId?: string | null;
    operatorName?: string | null;
  };

  const safeName = String(name || '').trim();
  const safePhone = String(phone || '').trim();
  const safeVehicle = String(vehicle || '').trim();
  const safePlate = String(plateNumber || '').trim().toUpperCase();
  const safeLicense = String(licenseNumber || '').trim();

  if (!safeName || !safePhone || !safeVehicle || !safePlate) {
    throw new HttpsError('invalid-argument', 'Name, phone, vehicle, and plate number are required.');
  }

  const db = admin.firestore();
  const tokenEmail = String(request.auth?.token?.email || '').trim().toLowerCase();
  const isEmailVerified = request.auth?.token?.email_verified === true;
  const userEmail = tokenEmail;

  const requestedOperatorId = operatorId ? String(operatorId).trim() : '';
  let resolvedOperatorId = '';
  let resolvedOperatorName = operatorName ? String(operatorName).trim() : '';

  // Check if an operator already pre-created a driver record with this driverUid or verified email
  let targetDriverRef: FirebaseFirestore.DocumentReference | null = null;
  const existingByUid = await db.collection('drivers').where('driverUid', '==', uid).limit(1).get();
  if (!existingByUid.empty) {
    targetDriverRef = existingByUid.docs[0].ref;
    const existingData = existingByUid.docs[0].data();
    if (existingData.operatorId) {
      resolvedOperatorId = String(existingData.operatorId);
    }
  } else if (userEmail && isEmailVerified) {
    const existingByEmail = await db.collection('drivers').where('email', '==', userEmail).limit(1).get();
    if (!existingByEmail.empty) {
      const existingData = existingByEmail.docs[0].data();
      // Only claim unclaimed operator-created stubs (never hijack an already-claimed driver record)
      if (!existingData.driverUid || existingData.driverUid === uid) {
        targetDriverRef = existingByEmail.docs[0].ref;
        if (existingData.operatorId) {
          resolvedOperatorId = String(existingData.operatorId);
        }
      }
    }
  }

  // Only allow linking to a requested operatorId if the caller is that operator or an admin;
  // otherwise drivers cannot unilaterally inject themselves into an arbitrary operator's fleet.
  if (!resolvedOperatorId && requestedOperatorId) {
    const isAdmin = await isAdminCaller(uid, request.auth?.token);
    if (isAdmin || requestedOperatorId === uid) {
      resolvedOperatorId = requestedOperatorId;
    }
  }

  if (resolvedOperatorId && !resolvedOperatorName) {
    const opSnap = await db.collection('operators').doc(resolvedOperatorId).get();
    if (opSnap.exists) {
      resolvedOperatorName = String(opSnap.data()?.lodgeName || opSnap.data()?.name || '');
    }
  }

  if (!targetDriverRef) {
    targetDriverRef = db.collection('drivers').doc(uid);
  }

  const batch = db.batch();
  batch.set(
    targetDriverRef,
    {
      driverUid: uid,
      email: userEmail || null,
      name: safeName,
      phone: safePhone,
      vehicle: safeVehicle,
      plateNumber: safePlate,
      licenseNumber: safeLicense || null,
      operatorId: resolvedOperatorId,
      operatorName: resolvedOperatorName || null,
      active: true,
      online: true,
      linkedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  batch.set(
    db.collection('users').doc(uid),
    {
      isDriver: true,
      activeMode: 'driver',
      driverProfile: {
        driverDocId: targetDriverRef.id,
        operatorId: resolvedOperatorId || null,
        operatorName: resolvedOperatorName || null,
        name: safeName,
        phone: safePhone,
        vehicle: safeVehicle,
        plateNumber: safePlate,
        licenseNumber: safeLicense || null,
        online: true,
        updatedAt: new Date().toISOString(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await batch.commit();

  return {
    ok: true,
    driverDocId: targetDriverRef.id,
    operatorId: resolvedOperatorId || null,
    operatorName: resolvedOperatorName || null,
  };
});

/* ============================================================================
 * PHASE 3: Verified Two-Way Reviews, Escrow Payments & TICS Pro Membership
 * ========================================================================== */

export const submitVerifiedReview = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { entityType, entityId, operatorId, rating, comment, tags } = (request.data || {}) as {
    entityType?: 'travelRequest' | 'assignment';
    entityId?: string;
    operatorId?: string;
    rating?: number;
    comment?: string;
    tags?: string[];
  };

  if (!entityType || !entityId || typeof rating !== 'number' || !Number.isFinite(rating)) {
    throw new HttpsError('invalid-argument', 'entityType, entityId, and numeric rating are required.');
  }
  const safeRating = Math.min(5, Math.max(1, Math.round(rating)));

  const db = admin.firestore();
  const collectionName = entityType === 'travelRequest' ? 'travelRequests' : 'assignments';
  const entitySnap = await db.collection(collectionName).doc(entityId).get();
  if (!entitySnap.exists) {
    throw new HttpsError('not-found', 'Booking or ride record not found.');
  }
  const entity = entitySnap.data()!;
  if (entity.travelerId !== uid) {
    throw new HttpsError('permission-denied', 'Only the traveler on this booking can submit a verified review.');
  }
  if (entity.status !== 'completed') {
    throw new HttpsError('failed-precondition', 'Reviews can only be submitted after completion.');
  }
  // Always derive operatorId from the authoritative completed booking/assignment record
  const authoritativeOperatorId = String(entity.operatorId || '').trim();
  if (!authoritativeOperatorId || (operatorId && operatorId !== authoritativeOperatorId)) {
    throw new HttpsError('permission-denied', 'Operator does not match the completed booking.');
  }

  const reviewId = `${entityType}_${entityId}_${uid}`;
  const reviewRef = db.collection('reviews').doc(reviewId);
  const userRef = db.collection('users').doc(uid);

  await db.runTransaction(async (tx) => {
    const existing = await tx.get(reviewRef);
    if (existing.exists) {
      throw new HttpsError('already-exists', 'You have already reviewed this service.');
    }
    tx.set(reviewRef, {
      entityType,
      entityId,
      operatorId: authoritativeOperatorId,
      travelerId: uid,
      rating: safeRating,
      comment: String(comment || '').trim().slice(0, 600),
      tags: Array.isArray(tags) ? tags.slice(0, 6) : [],
      verified: true,
      createdAt: FieldValue.serverTimestamp(),
    });
    tx.set(
      userRef,
      {
        totalXP: FieldValue.increment(50),
        lastXpReason: 'Verified operator review',
        lastXpAwarded: 50,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });

  // Recompute operator aggregate rating server-side
  const opReviews = await db
    .collection('reviews')
    .where('operatorId', '==', authoritativeOperatorId)
    .limit(200)
    .get();
  const ratings = opReviews.docs.map((d) => Number(d.data().rating || 0)).filter((r) => r >= 1 && r <= 5);
  const avg = ratings.length > 0 ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : safeRating;

  await db.collection('operators').doc(authoritativeOperatorId).set(
    {
      rating: avg,
      reviewCount: ratings.length,
      verifiedTier: ratings.length >= 5 && avg >= 4.7 ? 'premier' : 'verified',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return { ok: true, reviewId, operatorRating: avg, reviewCount: ratings.length, xpAwarded: 50 };
});

export const createEscrowPayment = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { travelRequestId, amount, currency = 'USD', method = 'stripe_card' } = (request.data || {}) as {
    travelRequestId?: string;
    amount?: number;
    currency?: string;
    method?: 'stripe_card' | 'mobile_money_mtn' | 'mobile_money_airtel' | 'flutterwave';
  };

  if (!travelRequestId || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) {
    throw new HttpsError('invalid-argument', 'travelRequestId and a valid positive amount are required.');
  }

  const db = admin.firestore();
  const reqRef = db.collection('travelRequests').doc(travelRequestId);
  const [reqSnap, userSnap] = await Promise.all([reqRef.get(), db.collection('users').doc(uid).get()]);
  if (!reqSnap.exists) {
    throw new HttpsError('not-found', 'Travel request not found.');
  }
  const reqData = reqSnap.data()!;
  if (reqData.travelerId !== uid) {
    throw new HttpsError('permission-denied', 'Not authorized to pay for this booking.');
  }
  if (reqData.paymentStatus === 'escrow_held' || reqData.paymentStatus === 'released') {
    throw new HttpsError('already-exists', 'This booking already has an active or completed escrow payment.');
  }
  const quotedPrice = Number(reqData.operatorResponse?.proposedPrice);
  if (Number.isFinite(quotedPrice) && quotedPrice > 0 && Math.abs(amount - quotedPrice) > 0.01) {
    throw new HttpsError('invalid-argument', 'Payment amount must match the operator quoted price.');
  }

  const userData = userSnap.data() || {};
  const premiumExpiresMs = userData.premium?.expiresAt ? Date.parse(String(userData.premium.expiresAt)) : NaN;
  const isPro =
    Boolean(userData.premium?.active) &&
    (!Number.isFinite(premiumExpiresMs) || premiumExpiresMs > Date.now());
  const totalXP = Number(userData.totalXP || 0);
  // Explorer Level 4 starts at 3,000 XP -> Zero Service Fee perk!
  const feeWaived = isPro || totalXP >= 3000;
  const serviceFee = feeWaived ? 0 : Math.round(amount * 0.05 * 100) / 100;
  const totalCharged = Math.round((amount + serviceFee) * 100) / 100;
  const receiptNumber = `TICS-${Date.now().toString(36).toUpperCase()}-${crypto.randomInt(100, 999)}`;

  const paymentRef = db.collection('payments').doc();
  const batch = db.batch();
  batch.set(paymentRef, {
    paymentId: paymentRef.id,
    receiptNumber,
    travelRequestId,
    travelerId: uid,
    operatorId: reqData.operatorId || null,
    amount,
    serviceFee,
    feeWaived,
    totalCharged,
    currency: String(currency).toUpperCase().slice(0, 5),
    method,
    status: 'escrow_held',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  batch.update(reqRef, {
    paymentId: paymentRef.id,
    paymentStatus: 'escrow_held',
    receiptNumber,
    paidAmount: totalCharged,
    paidCurrency: String(currency).toUpperCase().slice(0, 5),
    updatedAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();

  return {
    ok: true,
    paymentId: paymentRef.id,
    receiptNumber,
    totalCharged,
    serviceFee,
    feeWaived,
    status: 'escrow_held',
  };
});

export const releaseEscrowPayment = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { paymentId } = (request.data || {}) as { paymentId?: string };
  if (!paymentId) {
    throw new HttpsError('invalid-argument', 'paymentId is required.');
  }

  const db = admin.firestore();
  const payRef = db.collection('payments').doc(paymentId);
  const paySnap = await payRef.get();
  if (!paySnap.exists) {
    throw new HttpsError('not-found', 'Payment record not found.');
  }
  const pay = paySnap.data()!;
  const isOpOrAdmin = request.auth?.token?.role === 'admin';
  if (pay.travelerId !== uid && !isOpOrAdmin) {
    throw new HttpsError('permission-denied', 'Only the traveler or platform admin can release escrow.');
  }
  if (pay.status !== 'escrow_held') {
    return { ok: true, paymentId, status: pay.status };
  }

  const batch = db.batch();
  batch.update(payRef, {
    status: 'released',
    releasedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  if (pay.travelRequestId) {
    batch.update(db.collection('travelRequests').doc(pay.travelRequestId), {
      paymentStatus: 'released',
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();

  return { ok: true, paymentId, status: 'released' };
});

export const activateTicsPro = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { plan = 'monthly', method = 'card' } = (request.data || {}) as {
    plan?: 'trial' | 'monthly' | 'annual';
    method?: string;
  };

  const days = plan === 'annual' ? 365 : plan === 'trial' ? 14 : 30;
  const expiresAt = new Date(Date.now() + days * 24 * 3600_000).toISOString();

  await admin.firestore().collection('users').doc(uid).set(
    {
      premium: {
        active: true,
        plan,
        method,
        activatedAt: new Date().toISOString(),
        expiresAt,
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return { ok: true, active: true, plan, expiresAt };
});

/* ============================================================================
 * PHASE 4: Shared Group Trips & B2B / Corporate Organization Portal
 * ========================================================================== */

export const inviteTripCompanion = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { tripId, email, role = 'companion' } = (request.data || {}) as {
    tripId?: string;
    email?: string;
    role?: 'companion' | 'coordinator';
  };

  if (!tripId || !email || !email.includes('@')) {
    throw new HttpsError('invalid-argument', 'tripId and a valid companion email are required.');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const db = admin.firestore();
  const tripRef = db.collection('trips').doc(tripId);
  const tripSnap = await tripRef.get();
  if (!tripSnap.exists) {
    throw new HttpsError('not-found', 'Trip not found.');
  }
  const trip = tripSnap.data()!;
  if (trip.userId !== uid) {
    throw new HttpsError('permission-denied', 'Only the trip owner can invite companions.');
  }

  const inviteCode = generateToken(8).toUpperCase();
  const existingUsers = await db.collection('users').where('email', '==', normalizedEmail).limit(1).get();
  const matchedUid = existingUsers.empty ? null : existingUsers.docs[0].id;
  const expiresAtIso = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const batch = db.batch();
  batch.set(db.collection('tripInvites').doc(inviteCode), {
    inviteCode,
    tripId,
    ownerId: uid,
    email: normalizedEmail,
    matchedUid,
    role,
    status: matchedUid ? 'accepted' : 'pending',
    expiresAt: expiresAtIso,
    createdAt: FieldValue.serverTimestamp(),
  });

  const tripUpdate: Record<string, any> = {
    companionEmails: FieldValue.arrayUnion(normalizedEmail),
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (matchedUid) {
    tripUpdate.companionUids = FieldValue.arrayUnion(matchedUid);
    batch.set(db.collection('notifications').doc(), {
      userId: matchedUid,
      type: 'trip_companion_invite',
      title: 'Shared Trip Added',
      message: `You were added as a companion on "${trip.title || `${trip.from} → ${trip.to}`}".`,
      tripId,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  batch.update(tripRef, tripUpdate);
  await batch.commit();

  // Do not return `autoLinked` to avoid acting as an account-existence oracle.
  return { ok: true, inviteCode, email: normalizedEmail };
});

export const joinTripByInvite = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const { inviteCode } = (request.data || {}) as { inviteCode?: string };
  if (!inviteCode || typeof inviteCode !== 'string' || inviteCode.includes('/')) {
    throw new HttpsError('invalid-argument', 'inviteCode is required.');
  }

  const db = admin.firestore();
  const invRef = db.collection('tripInvites').doc(inviteCode.trim().toUpperCase());
  const callerEmail = String(request.auth?.token?.email || '').trim().toLowerCase();

  const tripId = await db.runTransaction(async (tx) => {
    const invSnap = await tx.get(invRef);
    if (!invSnap.exists) {
      throw new HttpsError('not-found', 'Trip invite code not found.');
    }
    const inv = invSnap.data()!;
    if (inv.status !== 'pending') {
      throw new HttpsError('failed-precondition', 'This trip invite has already been used or revoked.');
    }
    if (inv.expiresAt && Date.parse(String(inv.expiresAt)) < Date.now()) {
      throw new HttpsError('failed-precondition', 'This trip invite has expired.');
    }
    if (inv.email && callerEmail && String(inv.email).toLowerCase() !== callerEmail) {
      throw new HttpsError('permission-denied', 'This invite was issued for a different email address.');
    }

    tx.update(db.collection('trips').doc(inv.tripId), {
      companionUids: FieldValue.arrayUnion(uid),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.update(invRef, {
      status: 'accepted',
      acceptedBy: uid,
      acceptedAt: FieldValue.serverTimestamp(),
    });
    return String(inv.tripId);
  });

  return { ok: true, tripId };
});

export const upsertOrganization = onCall({ region: 'us-central1' }, async (request) => {
  const uid = requireAuth(request);
  const isOp = request.auth?.token?.role === 'operator' || request.auth?.token?.role === 'admin';
  const db = admin.firestore();
  if (!isOp) {
    const uSnap = await db.collection('users').doc(uid).get();
    const role = uSnap.data()?.role;
    if (role !== 'operator' && role !== 'admin') {
      throw new HttpsError('permission-denied', 'Operator role required to manage an organization.');
    }
  }

  const { name, type = 'tour_agency', billingEmail, memberEmails = [], dutyOfCareEnabled = true } =
    (request.data || {}) as {
      name?: string;
      type?: 'tour_agency' | 'hotel_concierge' | 'corporate_travel';
      billingEmail?: string;
      memberEmails?: string[];
      dutyOfCareEnabled?: boolean;
    };

  if (!name || !name.trim()) {
    throw new HttpsError('invalid-argument', 'Organization name is required.');
  }

  const orgRef = db.collection('organizations').doc(uid);
  await orgRef.set(
    {
      orgId: uid,
      ownerId: uid,
      name: name.trim().slice(0, 100),
      type,
      billingEmail: String(billingEmail || '').trim().toLowerCase(),
      memberEmails: Array.isArray(memberEmails)
        ? memberEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean).slice(0, 50)
        : [],
      dutyOfCareEnabled: Boolean(dutyOfCareEnabled),
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return { ok: true, orgId: uid, name: name.trim() };
});
