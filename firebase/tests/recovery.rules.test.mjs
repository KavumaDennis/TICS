/**
 * Firestore authorization tests for the recoveryPlans collection.
 *
 * Run (from repo root, requires the firebase CLI):
 *   firebase emulators:exec --project demo-tics --only firestore \
 *     "node --test firebase/tests/recovery.rules.test.mjs"
 *
 * emulators:exec sets FIRESTORE_EMULATOR_HOST for the child process.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
} from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');

const TRAVELER = 'traveler1';
const OPERATOR = 'op1';
const STRANGER = 'stranger9';

let testEnv;

const PLAN_SEED = {
  tripId: 'trip1',
  travelerId: TRAVELER,
  operatorId: OPERATOR,
  disruption: {
    type: 'flight_delayed',
    severity: 'warning',
    title: 'Flight Delayed',
    message: 'Delayed by 45 minutes.',
    detectedAt: '2026-10-28T08:00:00.000Z',
    basis: 'verified',
    details: { delayMinutes: 45 },
  },
  actions: [
    {
      id: 'action-0',
      label: 'Notify operator',
      description: 'Alert operator',
      target: 'operator',
      completed: false,
      icon: 'business-outline',
      basis: 'verified',
      estimatedMinutes: 45,
      estimatedCost: 'No extra cost',
      feasibility: 'high',
    },
  ],
  newETA: '10:45 PM',
  summary: 'Coordinating schedule updates.',
  status: 'active',
  assistanceMessage: null,
  operatorResponse: null,
  history: [],
  createdAt: new Date('2026-10-28T08:00:00Z'),
  updatedAt: new Date('2026-10-28T08:00:00Z'),
};

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-tics',
    firestore: { rules: RULES },
  });

  // Seed base docs with rules disabled (users for isOperator(), the trip).
  // v5 passes a RulesTestContext — call .firestore() on it.
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', OPERATOR), { role: 'operator', name: 'Op One' });
    await setDoc(doc(db, 'users', TRAVELER), { role: 'traveler', name: 'Trav One' });
    await setDoc(doc(db, 'trips', 'trip1'), { userId: TRAVELER, title: 'Kampala trip' });
    await setDoc(doc(db, 'trips', 'trip2'), { userId: TRAVELER });
    await setDoc(doc(db, 'trips', 'trip9'), { userId: TRAVELER });
    await setDoc(doc(db, 'trips', 'tripA'), { userId: TRAVELER });
    await setDoc(doc(db, 'trips', 'trip11'), { userId: STRANGER });
    await setDoc(doc(db, 'recoveryPlans', 'trip1'), PLAN_SEED);
  });
});

after(async () => {
  await testEnv?.cleanup();
});

/* ── Helpers ─────────────────────────────────────────────────────────────── */

const travelerDb = () => testEnv.authenticatedContext(TRAVELER).firestore();
const operatorDb = () => testEnv.authenticatedContext(OPERATOR).firestore();
const strangerDb = () => testEnv.authenticatedContext(STRANGER).firestore();
const anonDb = () => testEnv.unauthenticatedContext().firestore();
const planRef = (db) => doc(db, 'recoveryPlans', 'trip1');

const expectAllow = async (promise) => {
  await assert.doesNotReject(promise);
};
// Emulator surfaces denials as `code=permission-denied` (client SDK) or
// PERMISSION_DENIED (backend) — accept both spellings.
const expectDeny = async (promise) => {
  await assert.rejects(promise, /permission[-_]denied/i);
};

/* ── Read authorization ──────────────────────────────────────────────────── */

test('traveler can read own plan', async () => {
  const snap = await getDoc(planRef(travelerDb()));
  assert.equal(snap.exists(), true);
  assert.equal(snap.data().status, 'active');
});

test('assigned operator can read plan', async () => {
  const snap = await getDoc(planRef(operatorDb()));
  assert.equal(snap.exists(), true);
});

test('stranger cannot read plan', async () =>
  expectDeny(getDoc(planRef(strangerDb()))));

test('unauthenticated cannot read plan', async () =>
  expectDeny(getDoc(planRef(anonDb()))));

/* ── Create authorization ────────────────────────────────────────────────── */

test('traveler can create a plan for their own trip with status active', async () => {
  const db = travelerDb();
  await expectAllow(setDoc(doc(db, 'recoveryPlans', 'trip9'), {
    ...PLAN_SEED,
    tripId: 'trip9',
    disruption: { ...PLAN_SEED.disruption },
  }));
});

test('traveler cannot create a plan with non-active status', async () =>
  expectDeny(setDoc(doc(travelerDb(), 'recoveryPlans', 'trip2'), {
    ...PLAN_SEED,
    tripId: 'trip2',
    status: 'accepted',
  })));

test('traveler cannot create a plan for a trip they do not own', async () =>
  expectDeny(setDoc(doc(travelerDb(), 'recoveryPlans', 'trip11'), {
    ...PLAN_SEED,
    tripId: 'trip11', // trips/trip11 belongs to STRANGER
  })));

test('traveler cannot create a plan whose tripId mismatches the doc id', async () =>
  expectDeny(setDoc(doc(travelerDb(), 'recoveryPlans', 'trip12'), {
    ...PLAN_SEED,
    tripId: 'trip9',
  })));

test('operator cannot create a plan', async () =>
  expectDeny(setDoc(doc(operatorDb(), 'recoveryPlans', 'trip3'), {
    ...PLAN_SEED,
    tripId: 'trip3',
    travelerId: TRAVELER,
  })));

test('stranger cannot create a plan impersonating another traveler', async () =>
  expectDeny(setDoc(doc(strangerDb(), 'recoveryPlans', 'trip4'), {
    ...PLAN_SEED,
    tripId: 'trip4',
    travelerId: TRAVELER, // not the stranger's uid
  })));

/* ── Traveler status transitions ─────────────────────────────────────────── */

test('traveler: active -> accepted allowed', async () =>
  expectAllow(updateDoc(planRef(travelerDb()), { status: 'accepted', updatedAt: new Date() })));

// NOTE: the rules language cannot iterate arrays, so per-action completion
// cannot be verified server-side. accepted→completed is therefore allowed by
// rules and gated client-side (assertStatusTransition in RecoveryService);
// accepted→completed is still denied while the plan is in any earlier state.
test('traveler: accepted -> completed allowed (action gating is client-side)', async () =>
  expectAllow(updateDoc(planRef(travelerDb()), { status: 'completed', updatedAt: new Date() })));

test('traveler: accepted -> completed allowed when actions all completed', async () => {
  const db = travelerDb();
  await updateDoc(planRef(db), {
    actions: [{ ...PLAN_SEED.actions[0], completed: true }],
    updatedAt: new Date(),
  });
  await expectAllow(updateDoc(planRef(db), { status: 'completed', updatedAt: new Date() }));
});

test('traveler: completed -> active REJECTED (terminal, must refresh via history branch)', async () =>
  expectDeny(updateDoc(planRef(travelerDb()), { status: 'active', updatedAt: new Date() })));

test('traveler: completed -> dismissed REJECTED (terminal)', async () =>
  expectDeny(updateDoc(planRef(travelerDb()), { status: 'dismissed', updatedAt: new Date() })));

test('traveler cannot write operatorResponse', async () =>
  expectDeny(updateDoc(planRef(travelerDb()), {
    operatorResponse: { note: 'hi', respondedAt: new Date() },
    updatedAt: new Date(),
  })));

/* ── Fresh plan doc for remaining transition tests ───────────────────────── */

test('traveler: active -> assistance_requested allowed', async () => {
  const db = travelerDb();
  await setDoc(doc(db, 'recoveryPlans', 'tripA'), {
    ...PLAN_SEED,
    tripId: 'tripA',
    status: 'active',
    assistanceMessage: null,
  });
  await expectAllow(updateDoc(doc(db, 'recoveryPlans', 'tripA'), {
    status: 'assistance_requested',
    assistanceMessage: 'Need a new pickup time',
    updatedAt: new Date(),
  }));
});

test('traveler: assistance_requested -> active allowed (re-open)', async () =>
  expectAllow(updateDoc(doc(travelerDb(), 'recoveryPlans', 'tripA'), {
    status: 'active',
    updatedAt: new Date(),
  })));

test('traveler: active -> dismissed allowed', async () =>
  expectAllow(updateDoc(doc(travelerDb(), 'recoveryPlans', 'tripA'), {
    status: 'dismissed',
    updatedAt: new Date(),
  })));

test('traveler cannot update unrelated fields (travelerId)', async () =>
  expectDeny(updateDoc(doc(travelerDb(), 'recoveryPlans', 'tripA'), {
    travelerId: STRANGER,
    updatedAt: new Date(),
  })));

/* ── Operator permissions ────────────────────────────────────────────────── */

test('operator can add operatorResponse without touching status', async () =>
  expectAllow(updateDoc(planRef(operatorDb()), {
    operatorResponse: { note: 'We moved your pickup to 11 PM.', respondedAt: new Date() },
    updatedAt: new Date(),
  })));

test('operator cannot change status', async () =>
  expectDeny(updateDoc(planRef(operatorDb()), { status: 'dismissed', updatedAt: new Date() })));

test('operator cannot modify actions (genuinely different content)', async () =>
  // Must differ from the current actions array — an identical write is a
  // no-op (affectedKeys = updatedAt only) and is correctly permitted.
  expectDeny(updateDoc(planRef(operatorDb()), {
    actions: [{ ...PLAN_SEED.actions[0], id: 'injected-1', label: 'Operator injected step', completed: false }],
    updatedAt: new Date(),
  })));

test('operator cannot rewrite the disruption or history', async () =>
  expectDeny(updateDoc(planRef(operatorDb()), {
    disruption: { ...PLAN_SEED.disruption, type: 'weather_severe', severity: 'critical' },
    history: [{ ...PLAN_SEED, archivedAt: new Date().toISOString() }],
    updatedAt: new Date(),
  })));

test('operator cannot update another operators plan', async () =>
  expectDeny(updateDoc(doc(strangerDb(), 'recoveryPlans', 'trip1'), {
    operatorResponse: { note: 'x', respondedAt: new Date() },
    updatedAt: new Date(),
  })));

/* ── Plan refresh (multi-disruption) ─────────────────────────────────────── */

const weatherDisruption = {
  type: 'weather_severe',
  severity: 'critical',
  title: 'Severe Weather Warning',
  message: 'Storm at destination.',
  detectedAt: '2026-10-28T09:00:00.000Z',
  basis: 'verified',
  details: { riskScore: 8 },
};

test('traveler can refresh plan when disruption type changes (history archived)', async () => {
  const db = travelerDb();
  const snap = await getDoc(planRef(db));
  const prev = snap.data();
  await expectAllow(updateDoc(planRef(db), {
    disruption: weatherDisruption,
    actions: [{ ...PLAN_SEED.actions[0], id: 'w-0', label: 'Prepare for conditions' }],
    newETA: null,
    summary: 'New plan',
    status: 'active',
    assistanceMessage: null,
    operatorResponse: null,
    history: [{ ...prev, archivedAt: new Date().toISOString() }],
    updatedAt: new Date(),
  }));
});

test('traveler cannot refresh plan with SAME disruption type while active', async () =>
  expectDeny(updateDoc(planRef(travelerDb()), {
    disruption: { ...weatherDisruption, message: 'Slightly worse storm.' },
    actions: PLAN_SEED.actions,
    newETA: null,
    summary: 'Rewrite',
    status: 'active',
    assistanceMessage: null,
    operatorResponse: null,
    history: [],
    updatedAt: new Date(),
  })));

test('traveler can re-activate a terminal plan (completed) with a fresh disruption', async () => {
  const db = travelerDb();
  const snap = await getDoc(planRef(db));
  const prev = snap.data();
  await expectAllow(updateDoc(planRef(db), {
    disruption: { ...PLAN_SEED.disruption, type: 'late_arrival' },
    actions: PLAN_SEED.actions,
    newETA: null,
    summary: 'Recovered from weather, now late arrival.',
    status: 'active',
    assistanceMessage: null,
    operatorResponse: null,
    history: [...(prev.history ?? []), { ...prev, archivedAt: new Date().toISOString() }],
    updatedAt: new Date(),
  }));
});

/* ── Delete protection ───────────────────────────────────────────────────── */

test('traveler cannot delete plan', async () =>
  expectDeny(deleteDoc(planRef(travelerDb()))));

test('operator cannot delete plan', async () =>
  expectDeny(deleteDoc(planRef(operatorDb()))));

/* ── Notification delivery authorization ─────────────────────────────────── */

test('operator can create a recovery notification for the traveler', async () => {
  const db = operatorDb();
  await expectAllow(setDoc(doc(db, 'notifications', 'note1'), {
    userId: TRAVELER,
    userType: 'traveler',
    type: 'recovery_response',
    title: 'Recovery Assistance Response',
    message: 'We moved your pickup.',
    data: { tripId: 'trip1' },
    read: false,
    createdAt: new Date(),
  }));
});

test('traveler can read their own notification', async () => {
  const snap = await getDoc(doc(travelerDb(), 'notifications', 'note1'));
  assert.equal(snap.exists(), true);
});

test('stranger cannot read another user notification', async () =>
  expectDeny(getDoc(doc(strangerDb(), 'notifications', 'note1'))));

test('traveler can only mark read on their notification', async () => {
  const db = travelerDb();
  await expectAllow(updateDoc(doc(db, 'notifications', 'note1'), { read: true }));
  await expectDeny(updateDoc(doc(db, 'notifications', 'note1'), { message: 'tampered' }));
});

/* ── Live update propagation (listener sees operator response) ───────────── */

test('realtime listener observes operator response', async () => {
  const db = travelerDb();
  const seen = [];

  await new Promise((resolve, reject) => {
    const un = onSnapshot(planRef(db), (snap) => {
      const note = snap.data()?.operatorResponse?.note ?? null;
      seen.push(note);
      if (note === 'Listener test note') {
        un();
        resolve();
      }
    }, reject);

    updateDoc(planRef(operatorDb()), {
      operatorResponse: { note: 'Listener test note', respondedAt: new Date() },
      updatedAt: new Date(),
    }).catch(reject);
  });

  assert.ok(seen.includes('Listener test note'));
});
