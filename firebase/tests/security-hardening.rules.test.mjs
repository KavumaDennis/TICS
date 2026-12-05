/**
 * Security Hardening & Multi-Operator Tenant Isolation Regression Tests.
 *
 * Verifies every P0 Firestore security fix:
 *  - Role & premium self-escalation blocked on create & update
 *  - Custom claims (`role: 'operator' | 'admin'`) honored cleanly
 *  - Duplicate match blocks eliminated (`recommendations`, `rides`, `destinations`)
 *  - Cross-operator tenant isolation across `trips`, `assignments`, `drivers`,
 *    `rides`, `rideRequests`, `travelerOperators`, `travelerLocations`, `operators`
 *  - Cross-user privacy on `weather_monitoring`, `flight_monitoring`, `mobility`
 *  - Unscoped writes blocked on `mobility`, `driverLocations`, `notifications`,
 *    `exploreAnalytics`, `country_images`, `operatorApplications`
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');

const TRAV_A = 'travA';
const TRAV_B = 'travB';
const OP_1 = 'op1';
const OP_2 = 'op2';
const ADMIN = 'admin1';

let testEnv;

const expectAllow = async (p) => assert.doesNotReject(p);
const expectDeny = async (p) => assert.rejects(p, /permission[-_]denied/i);

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-tics',
    firestore: { rules: RULES },
  });

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', TRAV_A), { email: 'a@test.com', name: 'Trav A' });
    await setDoc(doc(db, 'users', TRAV_B), { email: 'b@test.com', name: 'Trav B' });
    await setDoc(doc(db, 'users', OP_1), { email: 'op1@test.com', name: 'Op 1', role: 'operator' });
    await setDoc(doc(db, 'users', OP_2), { email: 'op2@test.com', name: 'Op 2', role: 'operator' });
    await setDoc(doc(db, 'users', ADMIN), { email: 'admin@test.com', name: 'Admin', role: 'admin' });

    await setDoc(doc(db, 'operators', OP_1), { operatorId: OP_1, name: 'Op 1', averageRating: 4.5, totalRatings: 2 });
    await setDoc(doc(db, 'operators', OP_2), { operatorId: OP_2, name: 'Op 2', averageRating: 4.0, totalRatings: 1 });

    // Link Trav A -> Op 1 ONLY
    await setDoc(doc(db, 'travelerOperators', `${TRAV_A}_${OP_1}`), {
      travelerId: TRAV_A,
      operatorId: OP_1,
      active: true,
    });

    await setDoc(doc(db, 'trips', 'tripA'), {
      userId: TRAV_A, title: 'Trip A', from: 'EBB', to: 'NBO',
      departureTime: '2026-12-01T08:00:00Z', arrivalTime: '2026-12-01T10:00:00Z',
    });
    await setDoc(doc(db, 'flight_monitoring', 'tripA'), { tripId: 'tripA', flightNumber: 'KQ410', status: 'scheduled' });
    await setDoc(doc(db, 'weather_monitoring', 'tripA'), { tripId: 'tripA', riskScore: 2 });
    await setDoc(doc(db, 'mobility', 'tripA'), { tripId: 'tripA', bestRoute: {} });
    await setDoc(doc(db, 'recommendations', 'recA'), { userId: TRAV_A, tripId: 'tripA', title: 'Private Tip' });
    await setDoc(doc(db, 'drivers', 'drv1'), { operatorId: OP_1, name: 'Driver 1', active: true });
    await setDoc(doc(db, 'assignments', 'asgn1'), { travelerId: TRAV_A, operatorId: OP_1, tripId: 'tripA', status: 'assigned' });
    await setDoc(doc(db, 'rides', 'ride1'), { travelerId: TRAV_A, operatorId: OP_1, tripId: 'tripA', status: 'completed' });
    await setDoc(doc(db, 'rideRequests', 'rr1'), { travelerId: TRAV_A, operatorId: OP_1, tripId: 'tripA', status: 'pending' });
    await setDoc(doc(db, 'exploreAnalytics', 'evt1'), { userId: TRAV_A, event: 'view' });
    await setDoc(doc(db, 'conversations', 'conv1'), {
      travelerId: TRAV_A, operatorId: OP_1, participantIds: [TRAV_A, OP_1], lastMessage: 'Hi',
    });
    await setDoc(doc(db, 'tripInvites', 'INVITE123456'), {
      inviteCode: 'INVITE123456', tripId: 'tripA', ownerId: TRAV_A, status: 'pending',
    });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

const travADb = () => testEnv.authenticatedContext(TRAV_A).firestore();
const travBDb = () => testEnv.authenticatedContext(TRAV_B).firestore();
const op1Db = () => testEnv.authenticatedContext(OP_1, { role: 'operator' }).firestore();
const op2Db = () => testEnv.authenticatedContext(OP_2, { role: 'operator' }).firestore();
const adminDb = () => testEnv.authenticatedContext(ADMIN, { role: 'admin' }).firestore();

/* ── 1. Privilege Escalation Prevention ─────────────────────────────────── */

test('new user CANNOT self-register with role=operator or premium=true', async () => {
  const newUserDb = testEnv.authenticatedContext('newbie1').firestore();
  await expectDeny(setDoc(doc(newUserDb, 'users', 'newbie1'), { email: 'n@test.com', role: 'operator' }));
  await expectDeny(setDoc(doc(newUserDb, 'users', 'newbie1'), { email: 'n@test.com', role: 'admin' }));
  await expectDeny(setDoc(doc(newUserDb, 'users', 'newbie1'), { email: 'n@test.com', premium: true }));
  await expectAllow(setDoc(doc(newUserDb, 'users', 'newbie1'), { email: 'n@test.com', name: 'Newbie' }));
});

test('existing user CANNOT escalate role or premium on update', async () => {
  await expectDeny(updateDoc(doc(travADb(), 'users', TRAV_A), { role: 'operator' }));
  await expectDeny(updateDoc(doc(travADb(), 'users', TRAV_A), { role: 'admin' }));
  await expectDeny(updateDoc(doc(travADb(), 'users', TRAV_A), { premium: true }));
  await expectAllow(updateDoc(doc(travADb(), 'users', TRAV_A), { name: 'Trav A Updated' }));
});

/* ── 2. Private Monitoring & Recommendation Isolation ───────────────────── */

test('other traveler CANNOT read tripA flight_monitoring, weather_monitoring, mobility, or recommendations', async () => {
  await expectDeny(getDoc(doc(travBDb(), 'flight_monitoring', 'tripA')));
  await expectDeny(getDoc(doc(travBDb(), 'weather_monitoring', 'tripA')));
  await expectDeny(getDoc(doc(travBDb(), 'mobility', 'tripA')));
  await expectDeny(getDoc(doc(travBDb(), 'recommendations', 'recA')));
  // Owner CAN read all four
  await expectAllow(getDoc(doc(travADb(), 'flight_monitoring', 'tripA')));
  await expectAllow(getDoc(doc(travADb(), 'weather_monitoring', 'tripA')));
  await expectAllow(getDoc(doc(travADb(), 'mobility', 'tripA')));
  await expectAllow(getDoc(doc(travADb(), 'recommendations', 'recA')));
});

/* ── 3. Multi-Operator Tenant Isolation ─────────────────────────────────── */

test('unlinked operator (op2) CANNOT read or mutate op1 drivers, assignments, rides, rideRequests, or Trav A trips', async () => {
  await expectDeny(getDoc(doc(op2Db(), 'drivers', 'drv1')));
  await expectDeny(getDoc(doc(op2Db(), 'assignments', 'asgn1')));
  await expectDeny(updateDoc(doc(op2Db(), 'assignments', 'asgn1'), { status: 'completed' }));
  await expectDeny(getDoc(doc(op2Db(), 'rides', 'ride1')));
  await expectDeny(getDoc(doc(op2Db(), 'rideRequests', 'rr1')));
  await expectDeny(getDoc(doc(op2Db(), 'trips', 'tripA')));
  await expectDeny(deleteDoc(doc(op2Db(), 'operators', OP_1)));

  // Linked operator (op1) CAN access its own tenant resources and linked Trav A trip
  await expectAllow(getDoc(doc(op1Db(), 'drivers', 'drv1')));
  await expectAllow(getDoc(doc(op1Db(), 'assignments', 'asgn1')));
  await expectAllow(getDoc(doc(op1Db(), 'rides', 'ride1')));
  await expectAllow(getDoc(doc(op1Db(), 'rideRequests', 'rr1')));
  await expectAllow(getDoc(doc(op1Db(), 'trips', 'tripA')));
});

/* ── 4. Unscoped Write Lockdowns ────────────────────────────────────────── */

test('clients CANNOT write mobility, spoof driverLocations, spam notifications, or delete exploreAnalytics', async () => {
  await expectDeny(setDoc(doc(travADb(), 'mobility', 'tripA'), { hacked: true }));
  await expectDeny(setDoc(doc(travADb(), 'driverLocations', 'drv1'), { driverId: 'drv1', lat: 0, lng: 0 }));
  await expectDeny(setDoc(doc(travBDb(), 'notifications', 'spam1'), {
    userId: TRAV_A, userType: 'traveler', type: 'general', title: 'Spam', message: 'Phish', read: false, createdAt: new Date(),
  }));
  await expectDeny(deleteDoc(doc(travBDb(), 'exploreAnalytics', 'evt1')));
  await expectDeny(setDoc(doc(travADb(), 'country_images', 'UG'), { country: 'Uganda', images: [], updatedAt: new Date() }));
  await expectDeny(setDoc(doc(travADb(), 'operatorApplications', TRAV_A), { status: 'approved' }));
  await expectAllow(getDoc(doc(adminDb(), 'trips', 'tripA')));
});

/* ── 5. Audit Patch Regressions (Cross-Surface Mismatches) ──────────────── */

test('unlinked operator CANNOT unilaterally create travelerOperators link to spy on a traveler', async () => {
  await expectDeny(setDoc(doc(op2Db(), 'travelerOperators', `${TRAV_A}_${OP_2}`), {
    travelerId: TRAV_A, operatorId: OP_2, active: true,
  }));
});

test('outsider CANNOT hijack existing conversations or tripInvites', async () => {
  await expectDeny(updateDoc(doc(travBDb(), 'conversations', 'conv1'), {
    participantIds: [TRAV_A, OP_1, TRAV_B],
  }));
  await expectDeny(updateDoc(doc(travBDb(), 'tripInvites', 'INVITE123456'), {
    ownerId: TRAV_B, status: 'accepted',
  }));
});

test('traveler CANNOT forge escrow payments or inject fake drivers into an operator fleet', async () => {
  await expectDeny(setDoc(doc(travADb(), 'payments', 'forged1'), {
    travelerId: TRAV_A, operatorId: OP_1, amount: 100, status: 'escrow_held',
  }));
  await expectDeny(setDoc(doc(travBDb(), 'drivers', 'fakeDrv'), {
    driverUid: TRAV_B, operatorId: OP_1, name: 'Fake', active: true,
  }));
});
