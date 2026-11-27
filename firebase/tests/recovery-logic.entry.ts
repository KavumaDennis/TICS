/**
 * Pure-logic validation of the recovery engine with seeded trip/monitoring
 * data. Bundled with esbuild (aliases below) and run in plain Node — no
 * Firestore, no network. See package.json scripts.
 */
import assert from 'node:assert/strict';
import {
  analyzeTripRecovery,
  collectDisruptions,
  detectDisruption,
  disruptionFromAlert,
  shouldRefreshPlan,
  isPlanComplete,
  completeAction,
  assertStatusTransition,
  estimateRoadETA,
  buildMonitoringContext,
  generateRecoveryPlan,
  type RecoveryPlan,
} from '../../frontend/src/services/RecoveryService';

let passed = 0;
const results: string[] = [];
const queue: Array<{ name: string; fn: () => void | Promise<void> }> = [];
function check(name: string, fn: () => void | Promise<void>) {
  queue.push({ name, fn });
}

const futureISO = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();

function makeTrip(overrides: Record<string, any> = {}): any {
  return {
    id: 'trip1',
    userId: 'traveler1',
    title: 'Kampala → Nairobi',
    status: 'upcoming',
    from: 'Kampala',
    to: 'Nairobi',
    departureTime: futureISO(120),
    arrivalTime: futureISO(60),
    destinationAirport: { airportCode: 'NBO', latitude: -1.319167, longitude: 36.9275 },
    hotels: [{ name: 'Safari Hotel', lat: -1.2864, lng: 36.8172 }],
    ...overrides,
  };
}

/* ── 1. Seeded flight delay (verified provider data) ────────────────────── */

check('flight delayed 45 min → flight_delayed plan, verified, 3 actions', () => {
  const plan = analyzeTripRecovery({
    trip: makeTrip(),
    flight: { status: 'active', delayMinutes: 45, gate: '4A', terminal: '1A' },
    weather: null,
    alerts: [],
  });
  assert.ok(plan);
  assert.equal(plan!.disruption.type, 'flight_delayed');
  assert.equal(plan!.disruption.basis, 'verified');
  assert.equal(plan!.disruption.severity, 'warning');
  assert.equal(plan!.actions.length, 3);
  assert.equal(plan!.actions[0].basis, 'verified');
  assert.equal(plan!.actions[2].basis, 'estimate');
  assert.ok(plan!.newETA);
  assert.equal(plan!.status, 'active');
});

/* ── 2. Cancelled flight wins over delay ────────────────────────────────── */

check('cancelled flight → critical flight_cancelled (cancel checked first)', () => {
  const plan = analyzeTripRecovery({
    trip: makeTrip(),
    flight: { status: 'canceled', delayMinutes: 45 },
    weather: null,
    alerts: [],
  });
  assert.equal(plan!.disruption.type, 'flight_cancelled');
  assert.equal(plan!.disruption.severity, 'critical');
  assert.equal(plan!.actions.length, 4);
});

/* ── 3. Severe weather from monitoring store ────────────────────────────── */

check('weather riskScore 8 → critical weather_severe', () => {
  const plan = analyzeTripRecovery({
    trip: makeTrip(),
    flight: null,
    weather: { tempC: 18, feelsLikeC: 12, description: 'thunderstorm', windKph: 60, riskScore: 8, label: 'Nairobi' },
    alerts: [],
  });
  assert.equal(plan!.disruption.type, 'weather_severe');
  assert.equal(plan!.disruption.basis, 'verified');
});

/* ── 4. AI-sourced alert → suggestion basis, delay parsed ───────────────── */

check('AI flight alert "delayed by 25 minutes" → suggestion + delayMinutes 25', () => {
  const ev = disruptionFromAlert({
    category: 'flight',
    severity: 'info',
    title: 'Possible delay',
    message: 'Your flight may be delayed by 25 minutes.',
    source: 'ai',
  });
  assert.ok(ev);
  assert.equal(ev!.type, 'flight_delayed');
  assert.equal(ev!.basis, 'suggestion');
  assert.equal(ev!.details.delayMinutes, 25);
});

check('provider-sourced flight alert → verified basis', () => {
  const ev = disruptionFromAlert({
    category: 'flight',
    severity: 'warning',
    title: 'Delayed',
    message: 'Delayed 40 min',
    source: 'aviationstack',
  });
  assert.equal(ev!.basis, 'verified');
});

check('cancellation wording in alert → flight_cancelled', () => {
  const ev = disruptionFromAlert({
    category: 'flight',
    severity: 'critical',
    title: 'Cancellation',
    message: 'Your flight was cancelled.',
    source: 'aviationstack',
  });
  assert.equal(ev!.type, 'flight_cancelled');
});

/* ── 5. Genuine no-disruption vs inactive trip ──────────────────────────── */

check('no monitoring data at all → null (genuine all-clear)', () => {
  const plan = analyzeTripRecovery({ trip: makeTrip(), flight: null, weather: null, alerts: [] });
  assert.equal(plan, null);
});

check('completed trip → null even with disrupted flight', () => {
  const plan = analyzeTripRecovery({
    trip: makeTrip({ status: 'completed' }),
    flight: { status: 'canceled', delayMinutes: 0 },
    weather: null,
    alerts: [],
  });
  assert.equal(plan, null);
});

check('collectDisruptions sorts critical before info, verified before suggestion', () => {
  const ctx = buildMonitoringContext({ tripId: 'trip1', trip: makeTrip() });
  const list = collectDisruptions(ctx, [
    { category: 'flight', severity: 'info', title: 'AI tip', message: 'may be delayed 10 min', source: 'ai' },
    { category: 'weather', severity: 'critical', title: 'Storm', message: 'severe', source: 'openweather' },
  ]);
  assert.equal(list.length, 2);
  assert.equal(list[0].type, 'weather_severe');
  assert.equal(list[0].basis, 'verified');
});

/* ── 6. Late arrival via road ETA (estimate, never invented) ────────────── */

check('roadETA 25 min over plan → late_arrival estimate with lateBy', () => {
  const plan = analyzeTripRecovery({
    trip: makeTrip({ arrivalTime: futureISO(60) }),
    flight: null,
    weather: null,
    alerts: [],
    roadETA: 85, // planned 60 → 25 min late
  });
  assert.ok(plan);
  assert.equal(plan!.disruption.type, 'late_arrival');
  assert.equal(plan!.disruption.basis, 'estimate');
  assert.equal(plan!.disruption.details.lateBy, 25);
});

check('roadETA within threshold → no disruption (traffic only past +10)', () => {
  const plan = analyzeTripRecovery({
    trip: makeTrip({ arrivalTime: futureISO(60) }),
    flight: null,
    weather: null,
    alerts: [],
    roadETA: 66,
  });
  assert.equal(plan, null);
});

/* ── 7. estimateRoadETA: coordinates required, null when unavailable ────── */

check('estimateRoadETA returns null when trip has no coordinates', async () => {
  const eta = await estimateRoadETA(makeTrip({ destinationAirport: undefined, hotels: undefined, destinations: undefined }));
  assert.equal(eta, null);
});

check('estimateRoadETA returns null when routing service unavailable', async () => {
  (globalThis as any).__mockDirectionsResult = null;
  const eta = await estimateRoadETA(makeTrip());
  assert.equal(eta, null);
});

check('estimateRoadETA converts 1800s route to 30 minutes', async () => {
  (globalThis as any).__mockDirectionsResult = { durationSeconds: 1800, distanceMeters: 15000 };
  const eta = await estimateRoadETA(makeTrip());
  assert.equal(eta, 30);
  (globalThis as any).__mockDirectionsResult = null;
});

/* ── 8. Duplicate prevention / refresh decisions ────────────────────────── */

function delayedPlan(): RecoveryPlan {
  return analyzeTripRecovery({
    trip: makeTrip(),
    flight: { status: 'active', delayMinutes: 45 },
    weather: null,
    alerts: [],
  })!;
}

function weatherPlan(): RecoveryPlan {
  return analyzeTripRecovery({
    trip: makeTrip(),
    flight: null,
    weather: { riskScore: 8, label: 'Nairobi' },
    alerts: [],
  })!;
}

check('same disruption re-detected → shouldRefreshPlan false (no duplicate)', () => {
  const a = delayedPlan();
  const b = delayedPlan();
  assert.equal(shouldRefreshPlan(a, b), false);
});

check('different disruption type → shouldRefreshPlan true (supersede)', () => {
  assert.equal(shouldRefreshPlan(delayedPlan(), weatherPlan()), true);
});

check('terminal plan + SAME disruption re-detected → no refresh (avoids churn)', () => {
  const done = { ...delayedPlan(), status: 'completed' as const };
  assert.equal(shouldRefreshPlan(done, delayedPlan()), false);
});

check('terminal plan + DIFFERENT disruption → refresh (supersede)', () => {
  const done = { ...delayedPlan(), status: 'completed' as const };
  assert.equal(shouldRefreshPlan(done, weatherPlan()), true);
});

check('generateRecoveryPlan is content-stable for identical inputs (ignoring timestamps)', () => {
  const strip = (p: RecoveryPlan) =>
    JSON.stringify({ ...p, disruption: { ...p.disruption, detectedAt: null } });
  assert.equal(strip(delayedPlan()), strip(delayedPlan()));
});

/* ── 9. Action completion & completion gating ───────────────────────────── */

check('isPlanComplete false until every action done', () => {
  const plan = delayedPlan();
  assert.equal(isPlanComplete(plan), false);
  const oneDone = completeAction(plan, plan.actions[0].id);
  assert.equal(isPlanComplete(oneDone), false);
});

check('completeAction(plan, actionId) correct arg order completes single action', () => {
  const plan = delayedPlan();
  const updated = completeAction(plan, plan.actions[1].id);
  assert.equal(updated.actions.filter((a) => a.completed).length, 1);
  assert.equal(updated.actions[1].completed, true);
  assert.equal(updated.actions[0].completed, false);
});

/* ── 10. Status transition validation (client-side state machine) ───────── */

check('active → accepted allowed', () => {
  assert.doesNotThrow(() => assertStatusTransition(delayedPlan(), 'accepted'));
});

check('active → completed REJECTED (must accept first)', () => {
  assert.throws(() => assertStatusTransition(delayedPlan(), 'completed'), /Cannot move/);
});

check('accepted → completed REJECTED while actions incomplete', () => {
  const p = { ...delayedPlan(), status: 'accepted' as const };
  assert.throws(() => assertStatusTransition(p, 'completed'), /Complete every recovery step/);
});

check('accepted → completed allowed when all actions complete', () => {
  let p = { ...delayedPlan(), status: 'accepted' as const };
  for (const a of p.actions) p = completeAction(p, a.id);
  assert.doesNotThrow(() => assertStatusTransition(p, 'completed'));
});

check('completed → anything REJECTED (terminal)', () => {
  const p = { ...delayedPlan(), status: 'completed' as const };
  assert.throws(() => assertStatusTransition(p, 'active'), /Cannot move/);
  assert.throws(() => assertStatusTransition(p, 'dismissed'), /Cannot move/);
});

check('assistance_requested → completed REJECTED (must re-accept)', () => {
  const p = { ...delayedPlan(), status: 'assistance_requested' as const };
  assert.throws(() => assertStatusTransition(p, 'completed'), /Cannot move/);
});

check('assistance_requested → active and → accepted allowed', () => {
  const p = { ...delayedPlan(), status: 'assistance_requested' as const };
  assert.doesNotThrow(() => assertStatusTransition(p, 'active'));
  assert.doesNotThrow(() => assertStatusTransition(p, 'accepted'));
});

check('active → assistance_requested allowed with message', () => {
  assert.doesNotThrow(() => assertStatusTransition(delayedPlan(), 'assistance_requested'));
});

check('same-status is a no-op (no throw)', () => {
  assert.doesNotThrow(() => assertStatusTransition(delayedPlan(), 'active'));
});

/* ── 11. detectDisruption direct rules ──────────────────────────────────── */

check('flight delayed exactly 30 min → no disruption (rule is strictly > 30)', () => {
  const ctx = buildMonitoringContext({
    tripId: 'trip1',
    trip: makeTrip(),
    flight: { status: 'active', delayMinutes: 30 },
  });
  const ev = detectDisruption(ctx);
  assert.equal(ev.type, 'none');
});

check('flight delayed 31 min → info severity (just over threshold)', () => {
  const ctx = buildMonitoringContext({
    tripId: 'trip1',
    trip: makeTrip(),
    flight: { status: 'active', delayMinutes: 31 },
  });
  const ev = detectDisruption(ctx);
  assert.equal(ev.type, 'flight_delayed');
  assert.equal(ev.severity, 'info');
});

check('flight delayed 91 min → critical', () => {
  const ctx = buildMonitoringContext({
    tripId: 'trip1',
    trip: makeTrip(),
    flight: { status: 'active', delayMinutes: 91 },
  });
  assert.equal(detectDisruption(ctx).severity, 'critical');
});

check('weather riskScore 7 → warning weather_severe', () => {
  const ctx = buildMonitoringContext({
    tripId: 'trip1',
    trip: makeTrip(),
    weather: { riskScore: 7, label: 'Nairobi' },
  });
  const ev = detectDisruption(ctx);
  assert.equal(ev.type, 'weather_severe');
  assert.equal(ev.severity, 'warning');
});

(async () => {
  for (const { name, fn } of queue) {
    try {
      await fn();
      passed++;
      results.push(`PASS  ${name}`);
    } catch (err: any) {
      results.push(`FAIL  ${name}\n      ${err?.message ?? String(err)}`);
    }
  }
  console.log(results.join('\n'));
  console.log(`\n${passed} passed, ${results.length - passed} failed`);
  process.exit(results.length === passed ? 0 : 1);
})();
