/**
 * ecosystem-logic.entry.ts
 * Pure-logic regression tests for the TICS Ecosystem Journey Mode engine
 * and route integrity across Phases 1–4.
 */
import assert from 'node:assert/strict';
import { computeJourneyMode } from '../../frontend/src/utils/journeyMode';

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS  ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`FAIL  ${name}\n  ${err?.message || err}`);
    failed++;
  }
}

const NOW = Date.parse('2026-12-02T10:00:00.000Z');
const H = 60 * 60 * 1000;

test('dreaming mode when no trips exist', () => {
  const res = computeJourneyMode({ activeTrip: null, latestTrip: null, nowMs: NOW });
  assert.equal(res.mode, 'dreaming');
  assert.equal(res.primaryCta.route, '/explore');
  assert.equal(res.secondaryCta.route, '/trip/add');
});

test('pre_trip mode when departure is > 12h away without operator', () => {
  const trip: any = {
    id: 't1',
    title: 'Kampala Safari',
    to: 'EBB Entebbe',
    status: 'upcoming',
    departureTime: new Date(NOW + 48 * H).toISOString(),
    arrivalTime: new Date(NOW + 54 * H).toISOString(),
  };
  const res = computeJourneyMode({ activeTrip: trip, latestTrip: trip, hasOperator: false, nowMs: NOW });
  assert.equal(res.mode, 'pre_trip');
  assert.ok(res.primaryCta.route.startsWith('/operator/describe-trip?tripId=t1'));
  assert.equal(res.secondaryCta.route, '/(tabs)/assistant');
});

test('pre_trip mode with linked operator points to valid /trips/:id route', () => {
  const trip: any = {
    id: 't2',
    title: 'Nairobi Business',
    to: 'NBO Nairobi',
    status: 'upcoming',
    departureTime: new Date(NOW + 30 * H).toISOString(),
    arrivalTime: new Date(NOW + 33 * H).toISOString(),
  };
  const res = computeJourneyMode({ activeTrip: trip, latestTrip: trip, hasOperator: true, nowMs: NOW });
  assert.equal(res.mode, 'pre_trip');
  assert.equal(res.primaryCta.route, '/trips/t2');
});

test('transit mode when within 12h of departure (on track)', () => {
  const trip: any = {
    id: 't3',
    title: 'London Flight',
    to: 'LHR London',
    flightNumber: 'BA064',
    status: 'upcoming',
    departureTime: new Date(NOW + 3 * H).toISOString(),
    arrivalTime: new Date(NOW + 12 * H).toISOString(),
  };
  const res = computeJourneyMode({ activeTrip: trip, latestTrip: trip, flightStatus: 'scheduled', nowMs: NOW });
  assert.equal(res.mode, 'transit');
  assert.equal(res.primaryCta.route, '/monitoring/t3');
  assert.equal(res.secondaryCta.route, '/last-mile/t3');
});

test('transit disrupted mode when delay >= 30m opens recovery plan', () => {
  const trip: any = {
    id: 't4',
    title: 'Dubai Flight',
    to: 'DXB Dubai',
    flightNumber: 'EK730',
    status: 'delayed',
    departureTime: new Date(NOW + 2 * H).toISOString(),
    arrivalTime: new Date(NOW + 8 * H).toISOString(),
  };
  const res = computeJourneyMode({
    activeTrip: trip,
    latestTrip: trip,
    flightStatus: 'delayed',
    delayMinutes: 65,
    nowMs: NOW,
  });
  assert.equal(res.mode, 'transit');
  assert.ok(res.badge.includes('DISRUPTION'));
  assert.equal(res.primaryCta.route, '/operator/recovery-trip/t4');
});

test('in_destination mode after landing & pickup complete routes to /explore/nearby and /trips/:id', () => {
  const trip: any = {
    id: 't5',
    title: 'Kigali Summit',
    to: 'KGL Kigali',
    status: 'active',
    departureTime: new Date(NOW - 5 * H).toISOString(),
    arrivalTime: new Date(NOW - 1 * H).toISOString(),
  };
  const res = computeJourneyMode({
    activeTrip: trip,
    latestTrip: trip,
    flightStatus: 'landed',
    assignmentStatus: 'completed',
    nowMs: NOW,
  });
  assert.equal(res.mode, 'in_destination');
  assert.equal(res.primaryCta.route, '/explore/nearby');
  assert.equal(res.secondaryCta.route, '/trips/t5');
});

test('post_trip mode within 72h of trip completion', () => {
  const completed: any = {
    id: 't6',
    title: 'Zanzibar Escape',
    to: 'ZNZ Zanzibar',
    status: 'completed',
    departureTime: new Date(NOW - 30 * H).toISOString(),
    arrivalTime: new Date(NOW - 24 * H).toISOString(),
  };
  const res = computeJourneyMode({ activeTrip: null, latestTrip: completed, nowMs: NOW });
  assert.equal(res.mode, 'post_trip');
  assert.equal(res.primaryCta.route, '/(tabs)/profile');
  assert.equal(res.secondaryCta.route, '/explore');
});

test('dreaming mode when completed trip is older than 72h', () => {
  const oldTrip: any = {
    id: 't7',
    title: 'Old Trip',
    to: 'NBO',
    status: 'completed',
    departureTime: new Date(NOW - 120 * H).toISOString(),
    arrivalTime: new Date(NOW - 100 * H).toISOString(),
  };
  const res = computeJourneyMode({ activeTrip: null, latestTrip: oldTrip, nowMs: NOW });
  assert.equal(res.mode, 'dreaming');
});

console.log(`\nEcosystem Logic Tests: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
