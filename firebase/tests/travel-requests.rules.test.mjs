/**
 * Firestore authorization tests for standalone and trip-linked operator
 * requests (collection: travelRequests).
 *
 * Run from the repo root (requires the firebase CLI + emulator):
 *   firebase emulators:exec --project demo-tics --only firestore \
 *     "node --test firebase/tests/travel-requests.rules.test.mjs"
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { doc, setDoc, getDoc, updateDoc, deleteDoc } from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');

const TRAVELER = 'traveler1';
const OPERATOR = 'op1';
const OTHER_OPERATOR = 'op2';
const STRANGER = 'stranger9';

let testEnv;

const requestPayload = (overrides = {}) => ({
  travelerId: TRAVELER,
  travelerName: 'Trav One',
  operatorId: OPERATOR,
  operatorName: 'Op One',
  tripId: null,
  destination: 'Bwindi',
  destinationCountry: 'Uganda',
  destinationId: null,
  departureDate: '2026-11-12',
  returnDate: '2026-11-16',
  travelers: 4,
  tripType: 'safari',
  services: ['transport', 'accommodation'],
  otherServiceDetails: '',
  budgetMin: 1000,
  budgetMax: 2000,
  currency: 'USD',
  notes: '',
  status: 'pending',
  operatorResponse: null,
  confirmedAt: null,
  completedAt: null,
  createdAt: new Date('2026-10-31T08:00:00Z'),
  updatedAt: new Date('2026-10-31T08:00:00Z'),
  ...overrides,
});

const proposal = (decision = 'accepted') => ({
  decision,
  message: 'We can host you.',
  proposedPrice: 1500,
  currency: 'USD',
  timeline: 'Pickup 08:00',
  respondedAt: new Date(),
});

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-tics',
    firestore: { rules: RULES },
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', OPERATOR), { role: 'operator', name: 'Op One' });
    await setDoc(doc(db, 'users', OTHER_OPERATOR), { role: 'operator', name: 'Op Two' });
    await setDoc(doc(db, 'users', TRAVELER), { role: 'traveler', name: 'Trav One' });
    await setDoc(doc(db, 'trips', 'trip1'), { userId: TRAVELER, title: 'Kampala trip' });
    await setDoc(doc(db, 'trips', 'trip11'), { userId: STRANGER, title: 'Not yours' });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

const travelerDb = () => testEnv.authenticatedContext(TRAVELER).firestore();
const operatorDb = () => testEnv.authenticatedContext(OPERATOR).firestore();
const otherOperatorDb = () => testEnv.authenticatedContext(OTHER_OPERATOR).firestore();
const strangerDb = () => testEnv.authenticatedContext(STRANGER).firestore();
const anonDb = () => testEnv.unauthenticatedContext().firestore();

const expectAllow = async (promise) => {
  await assert.doesNotReject(promise);
};
const expectDeny = async (promise) => {
  await assert.rejects(promise, /permission[-_]denied/i);
};

/* ── Create: standalone is first-class ───────────────────────────────────── */

test('traveler creates a standalone request without a trip', async () => {
  await expectAllow(setDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), requestPayload()));
});

test('traveler creates a request linked to their own trip', async () => {
  await expectAllow(setDoc(
    doc(travelerDb(), 'travelRequests', 'linked1'),
    requestPayload({ tripId: 'trip1' }),
  ));
});

test('traveler cannot link a request to somebody else\'s trip', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelRequests', 'linked-bad'),
    requestPayload({ tripId: 'trip11' }),
  ));
});

test('traveler cannot create a request for another traveler', async () => {
  await expectDeny(setDoc(
    doc(strangerDb(), 'travelRequests', 'impersonated'),
    requestPayload({ travelerId: TRAVELER }),
  ));
});

test('create must start pending', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelRequests', 'pre-accepted'),
    requestPayload({ status: 'accepted' }),
  ));
});

test('create cannot prefill the operator response', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelRequests', 'prefilled'),
    requestPayload({ operatorResponse: proposal() }),
  ));
});

/* ── Read ────────────────────────────────────────────────────────────────── */

test('traveler reads their own request', async () => {
  const snap = await getDoc(doc(travelerDb(), 'travelRequests', 'standalone1'));
  assert.equal(snap.exists(), true);
});

test('target operator reads the request', async () => {
  const snap = await getDoc(doc(operatorDb(), 'travelRequests', 'standalone1'));
  assert.equal(snap.exists(), true);
});

test('another operator cannot read the request', async () => {
  await expectDeny(getDoc(doc(otherOperatorDb(), 'travelRequests', 'standalone1')));
});

test('stranger cannot read the request', async () => {
  await expectDeny(getDoc(doc(strangerDb(), 'travelRequests', 'standalone1')));
});

test('unauthenticated cannot read the request', async () => {
  await expectDeny(getDoc(doc(anonDb(), 'travelRequests', 'standalone1')));
});

/* ── Operator proposal ───────────────────────────────────────────────────── */

test('operator sends a proposal on a standalone request', async () => {
  await expectAllow(updateDoc(doc(operatorDb(), 'travelRequests', 'standalone1'), {
    status: 'accepted',
    operatorResponse: proposal(),
    updatedAt: new Date(),
  }));
});

test('operator cannot accept twice', async () => {
  await expectDeny(updateDoc(doc(operatorDb(), 'travelRequests', 'standalone1'), {
    status: 'declined',
    operatorResponse: proposal('declined'),
    updatedAt: new Date(),
  }));
});

test('operator cannot confirm a booking on the traveler\'s behalf', async () => {
  await setDoc(doc(testEnv.authenticatedContext(TRAVELER).firestore(), 'travelRequests', 'pending2'), requestPayload());
  await expectDeny(updateDoc(doc(operatorDb(), 'travelRequests', 'pending2'), {
    status: 'confirmed',
    confirmedAt: new Date(),
    updatedAt: new Date(),
  }));
});

/* ── Traveler confirmation and linking ───────────────────────────────────── */

test('traveler confirms the proposal (booking created, still standalone)', async () => {
  await expectAllow(updateDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), {
    status: 'confirmed',
    confirmedAt: new Date(),
    updatedAt: new Date(),
  }));
});

test('traveler attaches the confirmed booking to an existing trip', async () => {
  await expectAllow(updateDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), {
    tripId: 'trip1',
    updatedAt: new Date(),
  }));
});

test('traveler cannot attach a booking to a trip they do not own', async () => {
  await expectDeny(updateDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), {
    tripId: 'trip11',
    updatedAt: new Date(),
  }));
});

test('traveler cannot rewrite the operator response', async () => {
  await expectDeny(updateDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), {
    operatorResponse: proposal('declined'),
    updatedAt: new Date(),
  }));
});

test('traveler cannot rewrite request details (destination)', async () => {
  await expectDeny(updateDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), {
    destination: 'Maldives',
    updatedAt: new Date(),
  }));
});

/* ── Completion and cancellation ─────────────────────────────────────────── */

test('traveler completes a confirmed booking', async () => {
  await expectAllow(updateDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), {
    status: 'completed',
    completedAt: new Date(),
    updatedAt: new Date(),
  }));
});

test('completed bookings cannot be cancelled', async () => {
  await expectDeny(updateDoc(doc(travelerDb(), 'travelRequests', 'standalone1'), {
    status: 'cancelled',
    updatedAt: new Date(),
  }));
});

test('operator completes a confirmed booking', async () => {
  await setDoc(doc(travelerDb(), 'travelRequests', 'linked2'), requestPayload({ tripId: 'trip1' }));
  await updateDoc(doc(operatorDb(), 'travelRequests', 'linked2'), {
    status: 'accepted',
    operatorResponse: proposal(),
    updatedAt: new Date(),
  });
  await updateDoc(doc(travelerDb(), 'travelRequests', 'linked2'), {
    status: 'confirmed',
    confirmedAt: new Date(),
    updatedAt: new Date(),
  });
  await expectAllow(updateDoc(doc(operatorDb(), 'travelRequests', 'linked2'), {
    status: 'completed',
    completedAt: new Date(),
    updatedAt: new Date(),
  }));
});

test('traveler can cancel a confirmed booking', async () => {
  await setDoc(doc(travelerDb(), 'travelRequests', 'cancel1'), requestPayload());
  await updateDoc(doc(operatorDb(), 'travelRequests', 'cancel1'), {
    status: 'accepted',
    operatorResponse: proposal(),
    updatedAt: new Date(),
  });
  await updateDoc(doc(travelerDb(), 'travelRequests', 'cancel1'), {
    status: 'confirmed',
    confirmedAt: new Date(),
    updatedAt: new Date(),
  });
  await expectAllow(updateDoc(doc(travelerDb(), 'travelRequests', 'cancel1'), {
    status: 'cancelled',
    updatedAt: new Date(),
  }));
});

test('operator cannot complete a pending request', async () => {
  await setDoc(doc(travelerDb(), 'travelRequests', 'pending3'), requestPayload());
  await expectDeny(updateDoc(doc(operatorDb(), 'travelRequests', 'pending3'), {
    status: 'completed',
    completedAt: new Date(),
    updatedAt: new Date(),
  }));
});

test('requests cannot be deleted', async () => {
  await expectDeny(deleteDoc(doc(travelerDb(), 'travelRequests', 'pending3')));
});
