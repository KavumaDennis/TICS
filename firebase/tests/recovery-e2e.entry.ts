/**
 * End-to-end validation of the recovery lifecycle against the LIVE Firestore
 * emulator with the production security rules. Exercises the real app service
 * code (RecoveryService + NotificationService), not reimplementations: every
 * step binds the service layer to a different authenticated emulator session,
 * so each write is both a service-code path and a rules decision.
 *
 * Bundled and run by run-e2e-tests.mjs under:
 *   firebase emulators:exec --project demo-tics --only firestore
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

import { bindFirestore } from './stubs/e2e-firebaseApp.mjs';
import {
  analyzeTripRecovery,
  assertStatusTransition,
  estimateRoadETA,
  isPlanComplete,
  loadRecoveryPlan,
  persistRecoveryAction,
  respondToRecoveryPlan,
  saveRecoveryPlan,
  shouldRefreshPlan,
  updateRecoveryPlanStatus,
} from '../../frontend/src/services/RecoveryService';
import {
  notifyOperatorRecoveryAssistance,
  notifyOperatorRecoveryPlan,
} from '../../frontend/src/services/NotificationService';

const RULES = readFileSync(join(process.cwd(), 'firebase', 'firestore.rules'), 'utf8');

const TRIP_ID = 'tripE2E';
const TRAVELER = 'e2e-traveler';
const OPERATOR = 'e2e-operator';
const STRANGER = 'e2e-stranger';

const futureISO = (m) => new Date(Date.now() + m * 60000).toISOString();

let testEnv = null;

/** Point the production service layer at an authenticated emulator session. */
function login(uid, extra) {
  const db = testEnv.authenticatedContext(uid, extra).firestore();
  bindFirestore(db);
  return db;
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(`PASS  ${name}`);
  } catch (err) {
    results.push(
      `FAIL  ${name}\n      ${String(err?.message ?? err).split('\n').slice(0, 3).join(' | ')}`,
    );
  }
}

async function expectPermissionDenied(promise, label) {
  await assert.rejects(promise, /permission[-_]denied|Missing or insufficient/i, label);
}

/** Direct rules-facing write (deliberately bypasses the client-side gates). */
function rawStatusWrite(db, status) {
  return updateDoc(doc(db, 'recoveryPlans', TRIP_ID), {
    status,
    updatedAt: serverTimestamp(),
  });
}

function makeTrip() {
  return {
    id: TRIP_ID,
    userId: TRAVELER,
    title: 'Kampala → Nairobi',
    status: 'upcoming',
    from: 'Entebbe',
    to: 'Nairobi',
    departureTime: futureISO(120),
    arrivalTime: futureISO(60),
    destinationAirport: { airportCode: 'NBO', latitude: -1.319167, longitude: 36.9275 },
    hotels: [{ name: 'Safari Hotel', lat: -1.2864, lng: 36.8172 }],
  };
}

/** Read another user's inbox through the rules (only their own docs resolve). */
async function notificationsFor(uid, type) {
  const db = login(uid);
  const snap = await getDocs(
    query(collection(db, 'notifications'), where('userId', '==', uid), where('type', '==', type)),
  );
  return snap.docs.map((d) => d.data());
}

async function main() {
  testEnv = await initializeTestEnvironment({ projectId: 'demo-tics', firestore: { rules: RULES } });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', OPERATOR), { role: 'operator', name: 'Op E2E' });
    await setDoc(doc(db, 'users', TRAVELER), { role: 'traveler', name: 'Trav E2E' });
    await setDoc(doc(db, 'users', STRANGER), { role: 'traveler', name: 'Stranger' });
    await setDoc(doc(db, 'trips', TRIP_ID), {
      userId: TRAVELER,
      title: 'Kampala trip',
      status: 'upcoming',
    });
  });

  const travelerDb = login(TRAVELER);

  /* ── 1. Plan creation from verified flight delay ─────────────────────── */

  let flightPlan = null;

  await check('traveler saves a plan generated from a verified 45-min delay', async () => {
    const plan = analyzeTripRecovery({
      trip: makeTrip(),
      flight: { status: 'active', delayMinutes: 45, gate: '4A' },
      weather: null,
      alerts: [],
    });
    assert.ok(plan, 'expected a recovery plan');
    assert.equal(plan.disruption.basis, 'verified');
    await saveRecoveryPlan(null, plan, TRAVELER, OPERATOR);
    flightPlan = plan;
    const loaded = await loadRecoveryPlan(TRIP_ID);
    assert.ok(loaded);
    assert.equal(loaded.disruption.type, 'flight_delayed');
    assert.equal(loaded.status, 'active');
    assert.deepEqual(loaded.history, []);
    assert.equal(loaded.operatorId, OPERATOR);
    assert.ok(loaded.actions.length >= 1);
  });

  await check('operator receives a recovery_plan notification row', async () => {
    await notifyOperatorRecoveryPlan({
      operatorId: OPERATOR,
      travelerId: TRAVELER,
      tripId: TRIP_ID,
      title: flightPlan.disruption.title,
      severity: flightPlan.disruption.severity,
    });
    const rows = await notificationsFor(OPERATOR, 'recovery_plan');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].data.tripId, TRIP_ID);
    login(TRAVELER);
  });

  /* ── 2. Duplicate prevention ─────────────────────────────────────────── */

  await check('same-type re-detection does NOT refresh the plan (dedup)', () => {
    const again = analyzeTripRecovery({
      trip: makeTrip(), flight: { status: 'active', delayMinutes: 46 }, weather: null, alerts: [],
    });
    assert.equal(shouldRefreshPlan(flightPlan, again), false);
  });

  await check('a SAME-type plan rewrite is rejected by the rules', async () => {
    const again = analyzeTripRecovery({
      trip: makeTrip(), flight: { status: 'active', delayMinutes: 46 }, weather: null, alerts: [],
    });
    await expectPermissionDenied(
      saveRecoveryPlan(flightPlan, again, TRAVELER, OPERATOR),
      'same-type rewrite',
    );
  });

  /* ── 3. Multi-disruption refresh with history ────────────────────────── */

  await check('a different disruption supersedes the plan and archives history', async () => {
    const weather = analyzeTripRecovery({
      trip: makeTrip(), flight: null,
      weather: { riskScore: 8, label: 'Nairobi', description: 'thunderstorm' },
      alerts: [],
    });
    assert.equal(shouldRefreshPlan(flightPlan, weather), true);
    await saveRecoveryPlan(flightPlan, weather, TRAVELER, OPERATOR);
    const loaded = await loadRecoveryPlan(TRIP_ID);
    assert.equal(loaded.disruption.type, 'weather_severe');
    assert.equal(loaded.status, 'active');
    assert.equal(loaded.history.length, 1);
    assert.equal(loaded.history[0].disruption.type, 'flight_delayed');
    flightPlan = loaded;
  });

  /* ── 4. Stranger isolation ───────────────────────────────────────────── */

  await check('a stranger cannot read the plan or impersonate the traveler', async () => {
    const strangerDb = login(STRANGER);
    await expectPermissionDenied(getDoc(doc(strangerDb, 'recoveryPlans', TRIP_ID)), 'stranger read');
    await expectPermissionDenied(
      setDoc(doc(strangerDb, 'recoveryPlans', 'tripOther'), {
        tripId: 'tripOther', travelerId: TRAVELER, status: 'active',
      }),
      'stranger impersonate',
    );
    login(TRAVELER);
  });

  /* ── 5. Accept → action completion → completed (success path) ────────── */

  await check('accepted→completed is blocked while actions are incomplete', () => {
    assert.throws(
      () => assertStatusTransition({ ...flightPlan, status: 'accepted' }, 'completed'),
      /Complete every recovery step/,
    );
  });

  await check('happy path: accept, complete every action, mark completed', async () => {
    let plan = await loadRecoveryPlan(TRIP_ID);
    await updateRecoveryPlanStatus(plan, 'accepted');
    plan = await loadRecoveryPlan(TRIP_ID);
    assert.equal(plan.status, 'accepted');
    for (const a of plan.actions) plan = await persistRecoveryAction(plan, a.id);
    assert.equal(isPlanComplete(plan), true);
    await updateRecoveryPlanStatus(plan, 'completed');
    plan = await loadRecoveryPlan(TRIP_ID);
    assert.equal(plan.status, 'completed');
    flightPlan = plan;
  });

  /* ── 6. Rejected transitions + stale writes ──────────────────────────── */

  await check('a terminal plan cannot be re-opened (client AND rules)', async () => {
    assert.throws(() => assertStatusTransition(flightPlan, 'active'), /Cannot move/);
    await expectPermissionDenied(
      rawStatusWrite(travelerDb, 'active'),
      'rules: completed→active bare flip',
    );
  });

  await check('a stale snapshot cannot overwrite a completed plan', async () => {
    const stale = { ...flightPlan, status: 'active' };
    // The client gate passes (active→accepted); the rules must catch it.
    await updateRecoveryPlanStatus(stale, 'accepted').then(
      () => assert.fail('stale write unexpectedly succeeded'),
      (err) => assert.match(String(err?.message ?? err), /permission[-_]denied|insufficient/i),
    );
  });

  /* ── 7. Operator permissions via the real service call ───────────────── */

  await check('operator can respond but can never change the status', async () => {
    const opDb = login(OPERATOR);
    await respondToRecoveryPlan(TRIP_ID, 'Hotel late check-in confirmed.');
    // Mirrors the portal's best-effort inbox write (RecoveryPlansPage.tsx).
    const noteRef = doc(collection(opDb, 'notifications'));
    await setDoc(noteRef, {
      userId: TRAVELER,
      userType: 'traveler',
      type: 'recovery_response',
      title: 'Operator Response',
      message: 'Hotel late check-in confirmed.',
      data: { tripId: TRIP_ID },
      read: false,
      createdAt: serverTimestamp(),
    });
    await expectPermissionDenied(rawStatusWrite(opDb, 'dismissed'), 'operator status write');
    login(TRAVELER);
    const plan = await loadRecoveryPlan(TRIP_ID);
    assert.equal(plan.operatorResponse?.note, 'Hotel late check-in confirmed.');
    assert.equal(plan.status, 'completed');
  });

  /* ── 8. Later disruption re-activates the terminal plan ──────────────── */

  await check('a traffic disruption re-activates the plan and grows history', async () => {
    const traffic = analyzeTripRecovery({
      trip: makeTrip(), flight: null, weather: null,
      alerts: [{
        category: 'transport', severity: 'warning', title: 'Road closure',
        message: 'Highway blocked', source: 'system',
      }],
    });
    assert.equal(traffic.disruption.type, 'traffic_delay');
    assert.equal(shouldRefreshPlan(flightPlan, traffic), true);
    await saveRecoveryPlan(flightPlan, traffic, TRAVELER, OPERATOR);
    const plan = await loadRecoveryPlan(TRIP_ID);
    assert.equal(plan.status, 'active');
    assert.equal(plan.history.length, 2);
    assert.equal(plan.operatorResponse, null, 'refresh clears the stale operator response');
    flightPlan = plan;
  });

  /* ── 9. Assistance request + notification delivery ───────────────────── */

  await check('assistance request persists the message and notifies the operator', async () => {
    const plan = await loadRecoveryPlan(TRIP_ID);
    await updateRecoveryPlanStatus(plan, 'assistance_requested', {
      assistanceMessage: 'Need a later pickup',
    });
    await notifyOperatorRecoveryAssistance({
      operatorId: OPERATOR, travelerId: TRAVELER, tripId: TRIP_ID,
      message: 'Need a later pickup',
    });
    const loaded = await loadRecoveryPlan(TRIP_ID);
    assert.equal(loaded.status, 'assistance_requested');
    assert.equal(loaded.assistanceMessage, 'Need a later pickup');
    flightPlan = loaded;
    const rows = await notificationsFor(OPERATOR, 'recovery_assistance');
    assert.equal(rows.length, 1);
    assert.match(rows[0].message, /later pickup/);
    login(TRAVELER);
  });

  await check('assistance_requested → active → accepted are allowed', async () => {
    let plan = await loadRecoveryPlan(TRIP_ID);
    await updateRecoveryPlanStatus(plan, 'active');
    plan = await loadRecoveryPlan(TRIP_ID);
    await updateRecoveryPlanStatus(plan, 'accepted');
    plan = await loadRecoveryPlan(TRIP_ID);
    assert.equal(plan.status, 'accepted');
    flightPlan = plan;
  });

  /* ── 10. Missing / delayed monitoring data ───────────────────────────── */

  await check('no monitoring data returns no plan and leaves state untouched', async () => {
    const none = analyzeTripRecovery({ trip: makeTrip(), flight: null, weather: null, alerts: [] });
    assert.equal(none, null);
    const loaded = await loadRecoveryPlan(TRIP_ID);
    assert.equal(loaded.status, 'accepted', 'an empty analysis must not mutate the plan');
  });

  await check('scheduled flight with no delay is a genuine all-clear', () => {
    const none = analyzeTripRecovery({
      trip: makeTrip(), flight: { status: 'scheduled' }, weather: null, alerts: [],
    });
    assert.equal(none, null);
  });

  await check('road ETA returns null when routing is unavailable', async () => {
    globalThis.__mockDirectionsResult = null;
    assert.equal(await estimateRoadETA(makeTrip()), null, 'no route → no invented ETA');
    assert.equal(
      await estimateRoadETA({ ...makeTrip(), hotels: [], destinationAirport: undefined }),
      null,
      'no coordinates → no ETA',
    );
    globalThis.__mockDirectionsResult = {
      durationSeconds: 5400, distanceMeters: 18000, legs: [], polylinePoints: [],
    };
    assert.equal(await estimateRoadETA(makeTrip()), 90, 'a 90-min route maps to 90');
    delete globalThis.__mockDirectionsResult;
  });

  /* ── 11. Seeded monitoring data → genuine disruption (seed-script parity) ── */

  await check('seeded flight/weather/alert documents produce a real plan', async () => {
    const SEED_TRIP = 'tripSeedE2E';
    const seededTrip = {
      ...makeTrip(),
      id: SEED_TRIP,
      arrivalTime: futureISO(60),
      departureTime: futureISO(120),
    };
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'trips', SEED_TRIP), { ...seededTrip });
      await setDoc(doc(db, 'flight_monitoring', SEED_TRIP), {
        status: 'active', delayMinutes: 65, gate: '7B', terminal: '1A',
        arrivalAirport: 'NBO', updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'weather_monitoring', SEED_TRIP), {
        riskScore: 6, location: 'Nairobi',
        current: { temp: 24, weather: [{ main: 'Rain', description: 'heavy rain' }] },
        windKph: 31,
      });
      await setDoc(doc(collection(db, 'alerts')), {
        userId: TRAVELER, tripId: SEED_TRIP, category: 'transport', severity: 'warning',
        title: 'Road closure on the airport route', message: 'Highway blocked',
        source: 'system', read: false, createdAt: new Date(),
      });
    });

    const seedDb = login(TRAVELER);
    const flightSnap = await getDoc(doc(seedDb, 'flight_monitoring', SEED_TRIP));
    const weatherSnap = await getDoc(doc(seedDb, 'weather_monitoring', SEED_TRIP));
    const alertSnap = await getDocs(query(
      collection(seedDb, 'alerts'),
      where('userId', '==', TRAVELER),
      where('tripId', '==', SEED_TRIP),
      orderBy('createdAt', 'desc'),
    ));
    assert.ok(flightSnap.exists() && weatherSnap.exists() && alertSnap.size === 1,
      'the app listeners can read all three seeded signals');

    const plan = analyzeTripRecovery({
      trip: seededTrip,
      flight: flightSnap.data(),
      weather: weatherSnap.data(),
      alerts: alertSnap.docs.map((d) => d.data()),
    });
    assert.ok(plan, 'seeded signals must surface a disruption, not an empty state');
    assert.equal(plan.disruption.basis, 'verified');
    await saveRecoveryPlan(null, plan, TRAVELER, OPERATOR);
    const loaded = await loadRecoveryPlan(SEED_TRIP);
    assert.equal(loaded.status, 'active');
    assert.equal(loaded.disruption.type, plan.disruption.type);

    // Monitoring collections are Cloud-Function owned: a traveler cannot forge them.
    await expectPermissionDenied(
      setDoc(doc(seedDb, 'flight_monitoring', SEED_TRIP), { status: 'active', delayMinutes: 0 }),
      'traveler overwriting flight monitoring',
    );
    login(TRAVELER);
  });

  /* ── 12. Realtime listener + cleanup ─────────────────────────────────── */

  await check('listener receives live updates and stops after unsubscribe', async () => {
    const seen = [];
    const unsub = onSnapshot(doc(travelerDb, 'recoveryPlans', TRIP_ID), (snap) => {
      seen.push(snap.data()?.status);
    });
    await new Promise((r) => setTimeout(r, 800));
    const baseline = seen.length;
    unsub();
    await updateRecoveryPlanStatus(await loadRecoveryPlan(TRIP_ID), 'dismissed');
    await new Promise((r) => setTimeout(r, 800));
    assert.ok(baseline >= 1, 'listener saw the initial snapshot');
    assert.equal(seen.length, baseline, 'no callback fired after unsubscribe');
    const plan = await loadRecoveryPlan(TRIP_ID);
    assert.equal(plan.status, 'dismissed');
  });

  await check('traveler receives the operator reply and may only mark it read', async () => {
    const rows = await getDocs(
      query(collection(travelerDb, 'notifications'), where('userId', '==', TRAVELER)),
    );
    assert.equal(rows.docs.length, 1, 'traveler inbox received the operator response');
    assert.equal(rows.docs[0].data().type, 'recovery_response');
    await updateDoc(rows.docs[0].ref, { read: true });
    await expectPermissionDenied(
      updateDoc(rows.docs[0].ref, { read: true, title: 'hijacked' }),
      'extra field in notification update',
    );
    const strangerDb = login(STRANGER);
    await expectPermissionDenied(
      getDocs(query(collection(strangerDb, 'notifications'), where('userId', '==', TRAVELER))),
      'stranger reading the traveler inbox',
    );
    login(TRAVELER);
  });

  await check('unauthenticated reads are rejected', async () => {
    const anon = testEnv.unauthenticatedContext().firestore();
    await expectPermissionDenied(getDoc(doc(anon, 'recoveryPlans', TRIP_ID)), 'anon read');
  });
}

main()
  .then(async () => {
    const failed = results.filter((r) => r.startsWith('FAIL')).length;
    console.log(results.join('\n'));
    console.log(`\nE2E: ${results.length - failed} passed, ${failed} failed`);
    await testEnv?.cleanup().catch(() => undefined);
    process.exit(failed ? 1 : 0);
  })
  .catch(async (err) => {
    console.error('E2E harness error:', err?.stack ?? err);
    console.log(results.join('\n'));
    await testEnv?.cleanup().catch(() => undefined);
    process.exit(2);
  });
