/**
 * Firestore authorization tests for live traveller location
 * (collection: travelerLocations).
 *
 * Run from the repo root:
 *   firebase emulators:exec --project demo-tics --only firestore \
 *     "node --test firebase/tests/live-location.rules.test.mjs"
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  setDoc,
} from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');

const TRAVELER = 'traveler1';
const OTHER_TRAVELER = 'traveler2';
const OPERATOR = 'op1';
const UNLINKED_OPERATOR = 'op2';
const ANON = 'anon';

let testEnv;

const livePayload = (overrides = {}) => ({
  travelerId: TRAVELER,
  lat: 0.3136,
  lng: 32.5811,
  heading: 90,
  speed: 12.5,
  accuracy: 8,
  timestamp: new Date('2026-10-31T09:00:00Z'),
  updatedAt: new Date('2026-10-31T09:00:00Z'),
  sharing: true,
  status: 'live',
  platform: 'android',
  source: 'foreground',
  ...overrides,
});

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-tics',
    firestore: { rules: RULES },
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', TRAVELER), { role: 'traveler', name: 'Trav One' });
    await setDoc(doc(db, 'users', OTHER_TRAVELER), { role: 'traveler', name: 'Trav Two' });
    await setDoc(doc(db, 'users', OPERATOR), { role: 'operator', name: 'Op One' });
    await setDoc(doc(db, 'users', UNLINKED_OPERATOR), { role: 'operator', name: 'Op Two' });
    // Link OPERATOR (op1) to TRAVELER; leave UNLINKED_OPERATOR (op2) unlinked
    await setDoc(doc(db, 'travelerOperators', `${TRAVELER}_${OPERATOR}`), {
      travelerId: TRAVELER,
      operatorId: OPERATOR,
      active: true,
    });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

const travelerDb = () => testEnv.authenticatedContext(TRAVELER).firestore();
const otherTravelerDb = () => testEnv.authenticatedContext(OTHER_TRAVELER).firestore();
const operatorDb = () => testEnv.authenticatedContext(OPERATOR, { role: 'operator' }).firestore();
const unlinkedOperatorDb = () => testEnv.authenticatedContext(UNLINKED_OPERATOR, { role: 'operator' }).firestore();
const anonDb = () => testEnv.unauthenticatedContext().firestore();

const expectAllow = async (promise) => {
  await assert.doesNotReject(promise);
};
const expectDeny = async (promise) => {
  await assert.rejects(promise, /permission[-_]denied/i);
};

/* ── Publishing ─────────────────────────────────────────────────────────── */

test('traveller publishes their own live location', async () => {
  await expectAllow(setDoc(doc(travelerDb(), 'travelerLocations', TRAVELER), livePayload()));
});

test('traveller can update their own live location', async () => {
  await expectAllow(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ lat: 0.32, lng: 32.59, timestamp: new Date() }),
  ));
});

test('legacy ride-tracking payload without sharing/status is still accepted', async () => {
  await expectAllow(setDoc(doc(travelerDb(), 'travelerLocations', TRAVELER), {
    travelerId: TRAVELER,
    lat: 0.33,
    lng: 32.6,
    heading: null,
    speed: null,
    accuracy: null,
    timestamp: new Date(),
  }));
});

test('traveller can mark background status while keeping last position', async () => {
  await expectAllow(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    { sharing: true, status: 'background', updatedAt: new Date() },
    { merge: true },
  ));
});

test('traveller can revoke sharing and delete coordinates', async () => {
  await expectAllow(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    {
      sharing: false,
      status: 'disabled',
      updatedAt: new Date(),
      timestamp: deleteField(),
      lat: deleteField(),
      lng: deleteField(),
      heading: deleteField(),
      speed: deleteField(),
      accuracy: deleteField(),
      source: deleteField(),
      platform: deleteField(),
    },
    { merge: true },
  ));
});

test('ride-authorized live payload is accepted with the ride source', async () => {
  await expectAllow(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ source: 'ride', timestamp: new Date() }),
  ));
});

test('an unknown location source is rejected', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ source: 'hidden', timestamp: new Date() }),
  ));
});

test('an unknown location status is rejected', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ status: 'always_on', timestamp: new Date() }),
  ));
});

test('disabled status must not claim sharing is on', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    { sharing: true, status: 'disabled', updatedAt: new Date() },
    { merge: true },
  ));
});

test('background status must keep sharing on', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    { sharing: false, status: 'background', updatedAt: new Date() },
    { merge: true },
  ));
});

test('live status without coordinates is rejected', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    { sharing: true, status: 'live', updatedAt: new Date() },
  ));
});

test('re-labelling the sharing source does not require a new GPS fix', async () => {
  await expectAllow(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ timestamp: new Date(), source: 'ride' }),
  ));
  await expectAllow(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    { travelerId: TRAVELER, source: 'foreground', updatedAt: new Date() },
    { merge: true },
  ));
});

test('invalid coordinates are rejected', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ lat: 999, timestamp: new Date() }),
  ));
});

test('live status without sharing is rejected', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ sharing: false, timestamp: new Date() }),
  ));
});

test('unexpected fields are rejected', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', TRAVELER),
    livePayload({ secret: 'unexpected', timestamp: new Date() }),
  ));
});

/* ── Impersonation and writes by others ─────────────────────────────────── */

test('traveller cannot publish another traveller\'s location', async () => {
  await expectDeny(setDoc(
    doc(travelerDb(), 'travelerLocations', OTHER_TRAVELER),
    livePayload({ travelerId: OTHER_TRAVELER, timestamp: new Date() }),
  ));
});

test('operator cannot write a traveller location', async () => {
  await expectDeny(setDoc(
    doc(operatorDb(), 'travelerLocations', TRAVELER),
    livePayload({ timestamp: new Date() }),
  ));
});

test('anonymous writes are rejected', async () => {
  await expectDeny(setDoc(
    doc(anonDb(), 'travelerLocations', TRAVELER),
    livePayload({ timestamp: new Date() }),
  ));
});

test('deleting a location document is not allowed', async () => {
  await expectDeny(deleteDoc(doc(travelerDb(), 'travelerLocations', TRAVELER)));
});

/* ── Reads ──────────────────────────────────────────────────────────────── */

test('traveller can read their own location', async () => {
  await expectAllow(getDoc(doc(travelerDb(), 'travelerLocations', TRAVELER)));
});

test('linked operator can read their traveller location', async () => {
  await expectAllow(getDoc(doc(operatorDb(), 'travelerLocations', TRAVELER)));
});

test('unlinked operator CANNOT read another traveller location (tenant isolation)', async () => {
  await expectDeny(getDoc(doc(unlinkedOperatorDb(), 'travelerLocations', TRAVELER)));
});

test('another traveller cannot read someone else\'s location', async () => {
  await expectDeny(getDoc(doc(otherTravelerDb(), 'travelerLocations', TRAVELER)));
});

test('anonymous reads are rejected', async () => {
  await expectDeny(getDoc(doc(anonDb(), 'travelerLocations', TRAVELER)));
});
