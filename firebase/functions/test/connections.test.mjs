/**
 * Automated unit tests for Connecting Flights & Layover Intelligence Engine:
 * - Single-leg normalization & backward compatibility
 * - Minimum Connection Time (MCT) for domestic, international, terminal change, airport change
 * - Comfortable, tight, critical, missed, and stopover (>= 24h) classification
 * - Live delay propagation (bufferLostMinutes & missed connection detection)
 * - Inbound cancellation / diversion breaking onward connection
 * - Active leg selection across multi-leg itineraries
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessTripConnections,
  computeMinimumConnectionMinutes,
  normalizeTripLegs,
  selectActiveLegIndex,
} from '../lib/domain/connectionEngine.js';

const baseTripLegs = [
  {
    legIndex: 0,
    from: 'EBB Entebbe',
    to: 'NBO Nairobi',
    departureAirport: { airportCode: 'EBB', countryCode: 'UG' },
    arrivalAirport: { airportCode: 'NBO', countryCode: 'KE' },
    departureTime: '2026-12-10T08:00:00Z',
    arrivalTime: '2026-12-10T09:15:00Z',
    flightNumber: 'KQ415',
    airline: 'Kenya Airways',
  },
  {
    legIndex: 1,
    from: 'NBO Nairobi',
    to: 'LHR London',
    departureAirport: { airportCode: 'NBO', countryCode: 'KE' },
    arrivalAirport: { airportCode: 'LHR', countryCode: 'GB' },
    departureTime: '2026-12-10T11:30:00Z',
    arrivalTime: '2026-12-10T20:15:00Z',
    flightNumber: 'KQ100',
    airline: 'Kenya Airways',
  },
];

test('normalizeTripLegs wraps legacy single-leg trips cleanly', () => {
  const legs = normalizeTripLegs({
    from: 'EBB Entebbe',
    to: 'NBO Nairobi',
    departureTime: '2026-12-10T08:00:00Z',
    arrivalTime: '2026-12-10T09:15:00Z',
    flightNumber: ' kq 415 ',
    airline: 'Kenya Airways',
  });
  assert.equal(legs.length, 1);
  assert.equal(legs[0].flightNumber, 'KQ415');
  assert.equal(legs[0].legIndex, 0);
});

test('computeMinimumConnectionMinutes scales by transfer type', () => {
  assert.equal(computeMinimumConnectionMinutes({ isAirportChange: false, isInternationalTransfer: false, isTerminalChange: false }), 45);
  assert.equal(computeMinimumConnectionMinutes({ isAirportChange: false, isInternationalTransfer: false, isTerminalChange: true }), 60);
  assert.equal(computeMinimumConnectionMinutes({ isAirportChange: false, isInternationalTransfer: true, isTerminalChange: false }), 75);
  assert.equal(computeMinimumConnectionMinutes({ isAirportChange: false, isInternationalTransfer: true, isTerminalChange: true }), 90);
  assert.equal(computeMinimumConnectionMinutes({ isAirportChange: true, isInternationalTransfer: false, isTerminalChange: false }), 180);
});

test('assessTripConnections returns none/direct for single-leg trips', () => {
  const summary = assessTripConnections([baseTripLegs[0]]);
  assert.equal(summary.isMultiLeg, false);
  assert.equal(summary.stopCount, 0);
  assert.equal(summary.overallRisk, 'none');
  assert.equal(summary.connections.length, 0);
});

test('assessTripConnections classifies comfortable international layover', () => {
  const summary = assessTripConnections(baseTripLegs);
  assert.equal(summary.isMultiLeg, true);
  assert.equal(summary.stopCount, 1);
  assert.deepEqual(summary.stopAirportCodes, ['NBO']);
  assert.equal(summary.overallRisk, 'low');
  assert.equal(summary.connections[0].scheduledLayoverMinutes, 135);
  assert.equal(summary.connections[0].effectiveLayoverMinutes, 135);
  assert.equal(summary.connections[0].minimumConnectionMinutes, 75);
  assert.equal(summary.connections[0].status, 'comfortable');
});

test('assessTripConnections detects live delay causing critical connection with terminal change', () => {
  const mon = [
    {
      legIndex: 0,
      flightNumber: 'KQ415',
      airline: 'Kenya Airways',
      departureAirport: 'EBB',
      arrivalAirport: 'NBO',
      scheduledDeparture: '2026-12-10T08:00:00Z',
      estimatedDeparture: '2026-12-10T09:15:00Z',
      actualDeparture: null,
      scheduledArrival: '2026-12-10T09:15:00Z',
      estimatedArrival: '2026-12-10T10:30:00Z', // +75m delay -> 60m left
      actualArrival: null,
      gate: '2',
      terminal: '1',
      arrivalGate: '5',
      arrivalTerminal: '1A',
      delayMinutes: 75,
      normalizedStatus: 'delayed',
      status: 'scheduled',
    },
    {
      legIndex: 1,
      flightNumber: 'KQ100',
      airline: 'Kenya Airways',
      departureAirport: 'NBO',
      arrivalAirport: 'LHR',
      scheduledDeparture: '2026-12-10T11:30:00Z',
      estimatedDeparture: null,
      actualDeparture: null,
      scheduledArrival: '2026-12-10T20:15:00Z',
      estimatedArrival: null,
      actualArrival: null,
      gate: '12',
      terminal: '1B', // terminal change from 1A -> 1B -> MCT 90m
      arrivalGate: null,
      arrivalTerminal: null,
      delayMinutes: 0,
      normalizedStatus: 'scheduled',
      status: 'scheduled',
    },
  ];

  const summary = assessTripConnections(baseTripLegs, mon);
  const conn = summary.connections[0];
  assert.equal(conn.isTerminalChange, true);
  assert.equal(conn.minimumConnectionMinutes, 90);
  assert.equal(conn.effectiveLayoverMinutes, 60);
  assert.equal(conn.bufferLostMinutes, 75);
  assert.equal(conn.status, 'critical');
  assert.equal(summary.overallRisk, 'critical');
});

test('assessTripConnections detects missed connection when delay pushes arrival past departure', () => {
  const mon = [
    {
      legIndex: 0,
      flightNumber: 'KQ415',
      airline: 'Kenya Airways',
      departureAirport: 'EBB',
      arrivalAirport: 'NBO',
      scheduledDeparture: '2026-12-10T08:00:00Z',
      estimatedDeparture: null,
      actualDeparture: null,
      scheduledArrival: '2026-12-10T09:15:00Z',
      estimatedArrival: '2026-12-10T11:25:00Z', // only 5m before 11:30 departure
      actualArrival: null,
      gate: null,
      terminal: null,
      arrivalGate: null,
      arrivalTerminal: null,
      delayMinutes: 130,
      normalizedStatus: 'delayed',
      status: 'scheduled',
    },
    null,
  ];

  const summary = assessTripConnections(baseTripLegs, mon);
  assert.equal(summary.connections[0].status, 'missed');
  assert.equal(summary.overallRisk, 'missed');
});

test('assessTripConnections flags missed connection if inbound leg is cancelled', () => {
  const mon = [
    {
      legIndex: 0,
      flightNumber: 'KQ415',
      airline: 'Kenya Airways',
      departureAirport: 'EBB',
      arrivalAirport: 'NBO',
      scheduledDeparture: '2026-12-10T08:00:00Z',
      estimatedDeparture: null,
      actualDeparture: null,
      scheduledArrival: '2026-12-10T09:15:00Z',
      estimatedArrival: null,
      actualArrival: null,
      gate: null,
      terminal: null,
      arrivalGate: null,
      arrivalTerminal: null,
      delayMinutes: null,
      normalizedStatus: 'cancelled',
      status: 'canceled',
    },
    null,
  ];

  const summary = assessTripConnections(baseTripLegs, mon);
  assert.equal(summary.connections[0].status, 'missed');
  assert.equal(summary.overallRisk, 'missed');
});

test('assessTripConnections identifies stopovers >= 24 hours', () => {
  const stopoverLegs = [
    baseTripLegs[0],
    {
      ...baseTripLegs[1],
      departureTime: '2026-12-11T15:00:00Z', // > 24h after 09:15
      arrivalTime: '2026-12-11T23:30:00Z',
    },
  ];
  const summary = assessTripConnections(stopoverLegs);
  assert.equal(summary.connections[0].isStopover, true);
  assert.equal(summary.connections[0].status, 'stopover');
  assert.equal(summary.overallRisk, 'low');
});

test('selectActiveLegIndex advances to leg 2 once leg 1 has landed', () => {
  const mon = [
    { normalizedStatus: 'arrived', status: 'landed' },
    { normalizedStatus: 'scheduled', status: 'scheduled' },
  ];
  assert.equal(selectActiveLegIndex(baseTripLegs, mon), 1);
});
