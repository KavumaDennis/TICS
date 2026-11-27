/**
 * Realtime Database authorization tests for live presence.
 * Path: /presence/{uid}/{deviceId}
 *
 * Run from the repo root (auth + database emulators):
 *   firebase emulators:exec --project demo-tics --only auth,database \
 *     "node --test firebase/tests/presence.rules.test.mjs"
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import {
  connectDatabaseEmulator,
  get,
  getDatabase,
  ref,
  remove,
  set,
} from 'firebase/database';

const PROJECT = 'demo-tics';
const DATABASE_URL = 'http://127.0.0.1:9000?ns=demo-tics-default-rtdb';
const AUTH_URL = 'http://127.0.0.1:9099';

// Unauthenticated checks use REST because multiple Firebase app instances in
// one Node process share a database repo and auth token provider.
const restUrl = (path) => `http://127.0.0.1:9000/${path}.json?ns=demo-tics-default-rtdb`;

let uidA;
let uidB;

let appA;
let appB;
let authA;
let authB;
let dbA;
let dbB;

const presencePayload = (uid, overrides = {}) => ({
  state: 'online',
  lastSeen: Date.now(),
  platform: 'android',
  ...overrides,
});

async function createSignedInApp(name, email) {
  const app = initializeApp(
    {
      apiKey: 'demo-api-key',
      projectId: PROJECT,
      appId: `1:1:web:${name}`,
      databaseURL: DATABASE_URL,
    },
    name,
  );

  const auth = getAuth(app);
  connectAuthEmulator(auth, AUTH_URL, { disableWarnings: true });

  try {
    await createUserWithEmailAndPassword(auth, email, 'test-password-123');
  } catch (err) {
    // A reused local emulator may still hold the user from a previous run.
    if (err?.code !== 'auth/email-already-in-use') throw err;
    await signInWithEmailAndPassword(auth, email, 'test-password-123');
  }

  const db = getDatabase(app);
  connectDatabaseEmulator(db, '127.0.0.1', 9000);

  return { app, auth, db };
}

before(async () => {
  const a = await createSignedInApp('presence-a', 'presence-a@example.test');
  appA = a.app;
  authA = a.auth;
  dbA = a.db;
  uidA = authA.currentUser?.uid;
  assert.ok(uidA);

  const b = await createSignedInApp('presence-b', 'presence-b@example.test');
  appB = b.app;
  authB = b.auth;
  dbB = b.db;
  uidB = authB.currentUser?.uid;
  assert.ok(uidB);
});

after(async () => {
  await Promise.all([appA, appB].filter(Boolean).map((app) => deleteApp(app)));
});

const expectAllow = async (promise) => {
  await assert.doesNotReject(promise);
};
const expectDeny = async (promise) => {
  await assert.rejects(promise, /permission[-_\s]denied/i);
};

/* ── Writes ─────────────────────────────────────────────────────────────── */

test('traveller writes their own device presence', async () => {
  await expectAllow(
    set(ref(dbA, `presence/${uidA}/device-a`), presencePayload(uidA)),
  );
});

test('presence can be updated with a background state', async () => {
  await expectAllow(
    set(ref(dbA, `presence/${uidA}/device-a`), presencePayload(uidA, { state: 'background' })),
  );
});

test('traveller cannot write another traveller\'s presence', async () => {
  await expectDeny(
    set(ref(dbA, `presence/${uidB}/device-a`), presencePayload(uidB)),
  );
});

test('unauthenticated writes are rejected', async () => {
  const response = await fetch(restUrl(`presence/${uidA}/device-anon`), {
    method: 'PUT',
    body: JSON.stringify(presencePayload(uidA)),
  });
  assert.equal(response.status, 401);
});

test('presence without lastSeen is rejected', async () => {
  await expectDeny(
    set(ref(dbA, `presence/${uidA}/device-bad`), { state: 'online', platform: 'android' }),
  );
});

test('unknown presence states are rejected', async () => {
  await expectDeny(
    set(ref(dbA, `presence/${uidA}/device-bad`), presencePayload(uidA, { state: 'tracking' })),
  );
});

test('unexpected presence fields are rejected', async () => {
  await expectDeny(
    set(ref(dbA, `presence/${uidA}/device-bad`), presencePayload(uidA, { lat: 0.31 })),
  );
});

test('unknown sibling nodes under presence are rejected', async () => {
  await expectDeny(
    set(ref(dbA, `presence/${uidA}/not-a-device/child`), { state: 'online' }),
  );
});

/* ── Reads ──────────────────────────────────────────────────────────────── */

test('traveller reads their own presence', async () => {
  const snapshot = await get(ref(dbA, `presence/${uidA}/device-a`));
  assert.equal(snapshot.exists(), true);
  assert.equal(snapshot.val().state, 'background');
});

test('an unrelated signed-in traveller CANNOT read another traveller\'s presence (privacy)', async () => {
  await expectDeny(get(ref(dbB, `presence/${uidA}/device-a`)));
});

test('unauthenticated reads are rejected', async () => {
  const response = await fetch(restUrl(`presence/${uidA}/device-a`));
  assert.equal(response.status, 401);
});

/* ── Multi-device presence ──────────────────────────────────────────────── */

test('two devices for one traveller keep independent presence nodes', async () => {
  await set(ref(dbA, `presence/${uidA}/device-a`), presencePayload(uidA, { state: 'online' }));
  await set(ref(dbA, `presence/${uidA}/device-b`), presencePayload(uidA, { state: 'background' }));

  const [a, b] = await Promise.all([
    get(ref(dbA, `presence/${uidA}/device-a`)),
    get(ref(dbA, `presence/${uidA}/device-b`)),
  ]);

  assert.equal(a.val().state, 'online');
  assert.equal(b.val().state, 'background');
});

test('removing one device node leaves the sibling node intact', async () => {
  await remove(ref(dbA, `presence/${uidA}/device-a`));

  const [a, b] = await Promise.all([
    get(ref(dbA, `presence/${uidA}/device-a`)),
    get(ref(dbA, `presence/${uidA}/device-b`)),
  ]);

  assert.equal(a.exists(), false);
  assert.equal(b.exists(), true);
});

/* ── Cleanup ────────────────────────────────────────────────────────────── */

test('removing the device node is allowed', async () => {
  await expectAllow(remove(ref(dbA, `presence/${uidA}/device-b`)));
  const snapshot = await get(ref(dbA, `presence/${uidA}/device-b`));
  assert.equal(snapshot.exists(), false);
});
