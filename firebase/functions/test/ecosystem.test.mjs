import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPickupDisruptionAdvisory } from '../lib/domain/pickupDisruptionCoordinator.js';
import { computeOperatorPerformanceMetrics } from '../lib/operatorMetrics.js';

test('buildPickupDisruptionAdvisory returns null for minor delays under 30m', () => {
  const res = buildPickupDisruptionAdvisory({
    flightNumber: 'UR446',
    normalizedStatus: 'active',
    delayMinutes: 15,
    scheduledArrival: '2026-12-01T14:00:00.000Z',
  });
  assert.equal(res, null);
});

test('buildPickupDisruptionAdvisory builds warning advisory with shifted arrival for >=30m delay', () => {
  const res = buildPickupDisruptionAdvisory({
    flightNumber: 'UR446',
    normalizedStatus: 'delayed',
    delayMinutes: 75,
    scheduledArrival: '2026-12-01T14:00:00.000Z',
  }, '2026-12-01T12:00:00.000Z');
  assert.ok(res);
  assert.equal(res.disruptionType, 'flight_delayed');
  assert.equal(res.severity, 'warning');
  assert.equal(res.revisedArrivalIso, '2026-12-01T15:15:00.000Z');
  assert.equal(res.requiresPickupAdjustment, true);
});

test('buildPickupDisruptionAdvisory marks cancelled and diverted flights as critical', () => {
  const cancelled = buildPickupDisruptionAdvisory({
    flightNumber: 'KQ410',
    normalizedStatus: 'cancelled',
    delayMinutes: null,
  });
  assert.equal(cancelled?.disruptionType, 'flight_cancelled');
  assert.equal(cancelled?.severity, 'critical');

  const diverted = buildPickupDisruptionAdvisory({
    flightNumber: 'ET332',
    normalizedStatus: 'diverted',
    delayMinutes: null,
  });
  assert.equal(diverted?.disruptionType, 'flight_diverted');
  assert.equal(diverted?.severity, 'critical');
});

test('computeOperatorPerformanceMetrics computes median response latency, acceptance, and completion rates', () => {
  const base = 1_760_000_000_000;
  const MIN = 60_000;
  const metrics = computeOperatorPerformanceMetrics([
    { status: 'completed', createdAt: base, operatorResponse: { decision: 'accepted', respondedAt: base + 10 * MIN } },
    { status: 'confirmed', createdAt: base, operatorResponse: { decision: 'accepted', respondedAt: base + 30 * MIN } },
    { status: 'declined', createdAt: base, operatorResponse: { decision: 'declined', respondedAt: base + 50 * MIN } },
    { status: 'pending', createdAt: base, operatorResponse: null },
  ]);

  assert.equal(metrics.avgResponseMinutes, 30);
  assert.equal(metrics.completedBookings, 1);
  assert.equal(metrics.completionRate, 0.5);
  assert.equal(metrics.acceptanceRate, 0.667);
  assert.equal(metrics.totalHandledRequests, 3);
});
