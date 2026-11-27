/**
 * Automated unit tests for TICS Cloud Functions domain services:
 * - Flight status normalization (10-state taxonomy, raw preservation, landed vs arrived)
 * - Arrival estimation (scheduled vs provider-estimated vs actual vs calculated)
 * - Material flight change detection & adaptive polling cadence
 * - Unified 5-tier travel risk assessment (weather + flight + non-escalation of normal weather)
 * - Notification preference gating & dedup ID sanitization
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeFlightStatus,
  computeArrivalEstimate,
  buildNormalizedFlightRecord,
  detectMaterialFlightChange,
  shouldPollFlightNow,
} from '../lib/domain/flightNormalizer.js';
import {
  computeCanonicalWeatherRiskScore,
  assessTravelRisks,
} from '../lib/domain/riskAssessment.js';
import {
  shouldSendPushForPreferences,
  sanitizeDocId,
} from '../lib/domain/notificationDispatcher.js';

/* ── Flight Normalization ─────────────────────────────────────────────────── */

test('normalizeFlightStatus preserves raw status and never infers when status missing', () => {
  const res = normalizeFlightStatus({});
  assert.equal(res.normalizedStatus, 'unknown');
  assert.equal(res.legacyStatus, 'unknown');
  assert.equal(res.rawProviderStatus, null);
});

test('normalizeFlightStatus distinguishes runway landed from gate arrived', () => {
  const landedOnly = normalizeFlightStatus({ flight_status: 'landed' });
  assert.equal(landedOnly.normalizedStatus, 'landed');
  assert.equal(landedOnly.legacyStatus, 'landed');

  const arrivedAtGate = normalizeFlightStatus({
    flight_status: 'landed',
    arrival: { actual: '2026-11-20T12:15:00Z', gate: 'B4' },
  });
  assert.equal(arrivedAtGate.normalizedStatus, 'arrived');
  assert.equal(arrivedAtGate.legacyStatus, 'landed');
});

test('normalizeFlightStatus handles cancelled, diverted, and delayed scheduled flights', () => {
  assert.equal(normalizeFlightStatus({ flight_status: 'cancelled' }).normalizedStatus, 'cancelled');
  assert.equal(normalizeFlightStatus({ flight_status: 'canceled' }).legacyStatus, 'canceled');
  assert.equal(normalizeFlightStatus({ flight_status: 'diverted' }).normalizedStatus, 'diverted');
  assert.equal(
    normalizeFlightStatus({ flight_status: 'scheduled', departure: { delay: 35 } }).normalizedStatus,
    'delayed',
  );
  assert.equal(
    normalizeFlightStatus({ flight_status: 'scheduled', departure: { delay: 5 } }).normalizedStatus,
    'scheduled',
  );
});

/* ── Arrival Estimation ───────────────────────────────────────────────────── */

test('computeArrivalEstimate separates scheduled, provider-estimated, calculated, and actual', () => {
  const schedDep = '2026-11-20T08:00:00.000Z';
  const schedArr = '2026-11-20T11:00:00.000Z';

  // Calculated from actual departure + scheduled block time (3h)
  const calc = computeArrivalEstimate(
    { departure: { scheduled: schedDep, actual: '2026-11-20T09:00:00.000Z' }, arrival: { scheduled: schedArr } },
  );
  assert.equal(calc.source, 'calculated');
  assert.equal(calc.calculatedArrivalPrediction, '2026-11-20T12:00:00.000Z');
  assert.equal(calc.effectiveArrival, '2026-11-20T12:00:00.000Z');
  assert.equal(calc.confidence, 'medium');

  // Provider-estimated takes precedence over calculated
  const prov = computeArrivalEstimate({
    departure: { scheduled: schedDep, actual: '2026-11-20T09:00:00.000Z' },
    arrival: { scheduled: schedArr, estimated: '2026-11-20T11:50:00.000Z' },
  });
  assert.equal(prov.source, 'provider_estimated');
  assert.equal(prov.effectiveArrival, '2026-11-20T11:50:00.000Z');
  assert.equal(prov.confidence, 'high');

  // Actual arrival takes highest precedence
  const actual = computeArrivalEstimate({
    arrival: { scheduled: schedArr, estimated: '2026-11-20T11:50:00.000Z', actual: '2026-11-20T11:48:00.000Z' },
  });
  assert.equal(actual.source, 'actual');
  assert.equal(actual.uncertaintyMinutes, 0);

  // Never fabricates arrival when nothing is available
  const empty = computeArrivalEstimate({});
  assert.equal(empty.source, 'unavailable');
  assert.equal(empty.effectiveArrival, null);
  assert.equal(empty.confidence, 'none');
});

/* ── Material Change Detection & Adaptive Polling ─────────────────────────── */

test('detectMaterialFlightChange suppresses noisy unchanged polls and catches material deltas', () => {
  const rec1 = buildNormalizedFlightRecord(
    'KQ410',
    { flight_status: 'scheduled', departure: { gate: 'A2', terminal: '1', delay: 10 } },
    'Kenya Airways',
    '2026-11-20T08:00:00Z',
    '2026-11-20T09:30:00Z',
  );
  assert.equal(detectMaterialFlightChange(rec1, rec1).changed, false);

  const rec2 = buildNormalizedFlightRecord(
    'KQ410',
    { flight_status: 'scheduled', departure: { gate: 'B7', terminal: '1', delay: 45 } },
    'Kenya Airways',
    '2026-11-20T08:00:00Z',
    '2026-11-20T09:30:00Z',
  );
  const diff = detectMaterialFlightChange(rec1, rec2);
  assert.equal(diff.changed, true);
  assert.equal(diff.gateChanged, true);
  assert.equal(diff.delayIncreased, true);
});

test('shouldPollFlightNow stops polling terminal flights and adapts cadence by window', () => {
  const now = Date.parse('2026-11-20T06:00:00Z');
  // Terminal status -> never poll
  assert.equal(shouldPollFlightNow('2026-11-20T08:00:00Z', '2026-11-20T10:00:00Z', null, 'landed', now), false);
  assert.equal(shouldPollFlightNow('2026-11-20T08:00:00Z', '2026-11-20T10:00:00Z', null, 'cancelled', now), false);
  // > 48h out -> skip
  assert.equal(shouldPollFlightNow('2026-11-23T08:00:00Z', '2026-11-23T10:00:00Z', null, 'scheduled', now), false);
  // 2h before departure, synced 10 min ago -> skip; synced 16 min ago -> poll
  assert.equal(shouldPollFlightNow('2026-11-20T08:00:00Z', '2026-11-20T10:00:00Z', now - 10 * 60_000, 'scheduled', now), false);
  assert.equal(shouldPollFlightNow('2026-11-20T08:00:00Z', '2026-11-20T10:00:00Z', now - 16 * 60_000, 'scheduled', now), true);
  // 30h before departure, synced 2h ago -> skip (6h cadence); synced 7h ago -> poll
  assert.equal(shouldPollFlightNow('2026-11-21T12:00:00Z', '2026-11-21T14:00:00Z', now - 120 * 60_000, 'scheduled', now), false);
  assert.equal(shouldPollFlightNow('2026-11-21T12:00:00Z', '2026-11-21T14:00:00Z', now - 420 * 60_000, 'scheduled', now), true);
});

/* ── Unified 5-Tier Risk Assessment ───────────────────────────────────────── */

test('computeCanonicalWeatherRiskScore does not escalate ordinary weather as severe', () => {
  const clear = computeCanonicalWeatherRiskScore({
    location: 'Nairobi',
    tempC: 24,
    windKph: 12,
    weatherMain: 'Clouds',
    description: 'scattered clouds',
    isForecast: false,
    observedAt: '2026-11-20T08:00:00Z',
  });
  assert.equal(clear.severity, 'informational');
  assert.equal(clear.riskScore, 0);

  const storm = computeCanonicalWeatherRiskScore({
    location: 'Entebbe',
    tempC: 21,
    windKph: 70,
    weatherMain: 'Thunderstorm',
    description: 'heavy thunderstorm',
    rainProbability: 0.9,
    isForecast: false,
    observedAt: '2026-11-20T08:00:00Z',
  });
  assert.equal(storm.severity, 'critical');
  assert.ok(storm.riskScore >= 8);
});

test('assessTravelRisks combines flight and weather risks sorted by severity without ordinary noise', () => {
  const flight = buildNormalizedFlightRecord(
    'QR1384',
    { flight_status: 'cancelled' },
    'Qatar Airways',
  );
  const risks = assessTravelRisks({
    tripId: 'trip_1',
    destination: 'Doha',
    flight,
    weather: {
      location: 'Doha',
      tempC: 26,
      windKph: 10,
      weatherMain: 'Clear',
      description: 'clear sky',
      isForecast: false,
      observedAt: '2026-11-20T08:00:00Z',
    },
    forecastWeather: {
      location: 'Doha',
      tempC: 42,
      windKph: 50,
      weatherMain: 'Rain',
      description: 'heavy rain',
      rainProbability: 0.85,
      isForecast: true,
      observedAt: '2026-11-20T14:00:00Z',
    },
  });
  assert.equal(risks.length, 2); // flight_cancellation + forecast severe weather (ordinary current ignored)
  assert.equal(risks[0].category, 'flight_cancellation');
  assert.equal(risks[0].severity, 'critical');
  assert.ok(risks[1].description.includes('OpenWeather forecast'));
});

/* ── Notification Preferences & Dedup Sanitization ────────────────────────── */

test('shouldSendPushForPreferences honors opt-outs while preserving critical alerts', () => {
  assert.equal(shouldSendPushForPreferences({ tripUpdates: false, disruptionAlerts: true }, 'tripUpdates', 'normal'), false);
  assert.equal(shouldSendPushForPreferences({ tripUpdates: false, disruptionAlerts: false }, 'disruptionAlerts', 'high'), false);
  assert.equal(shouldSendPushForPreferences({ tripUpdates: false, disruptionAlerts: false }, 'disruptionAlerts', 'critical'), true);
  assert.equal(sanitizeDocId('alert/trip:123 bad id!'), 'alert_trip_123_bad_id_');
});
