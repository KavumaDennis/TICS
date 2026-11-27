/**
 * Firestore authorization tests for the operator place gallery.
 *
 * The gallery is stored on the canonical operator profile (users/{uid}) and
 * may be mirrored onto the legacy operators/{uid} rating document. These tests
 * pin the security requirements:
 *   - only the owning operator can write their gallery
 *   - signed-in travelers can read operator profiles (and their photos)
 *   - the users update whitelist is not widened (no role/premium escalation)
 *
 * Run from the repo root (requires the firebase CLI + emulator):
 *   firebase emulators:exec --project demo-tics --only firestore \
 *     "node --test firebase/tests/operator-gallery.rules.test.mjs"
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

const here = dirname(fileURLToPath(import.meta.url));
const RULES = readFileSync(join(here, '..', 'firestore.rules'), 'utf8');

const OPERATOR = 'op1';
const OTHER_OPERATOR = 'op2';
const TRAVELER = 'traveler1';
const STRANGER = 'stranger1';

let testEnv;

const galleryPayload = (overrides = {}) => ({
  images: [
    {
      id: 'img-1',
      url: 'https://firebasestorage.googleapis.com/v0/b/demo/o/operators%2Fop1%2Fgallery%2Fimg-1',
      storagePath: `operators/${OPERATOR}/gallery/img-1`,
      order: 0,
      isPrimary: true,
      uploadedAt: new Date('2026-11-01T09:00:00Z'),
    },
    {
      id: 'img-2',
      url: 'https://firebasestorage.googleapis.com/v0/b/demo/o/operators%2Fop1%2Fgallery%2Fimg-2',
      storagePath: `operators/${OPERATOR}/gallery/img-2`,
      order: 1,
      isPrimary: false,
      uploadedAt: new Date('2026-11-01T09:05:00Z'),
    },
  ],
  coverImageUrl:
    'https://firebasestorage.googleapis.com/v0/b/demo/o/operators%2Fop1%2Fgallery%2Fimg-1',
  imageCount: 2,
  updatedAt: new Date('2026-11-01T09:05:00Z'),
  ...overrides,
});

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-tics',
    firestore: { rules: RULES },
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'users', OPERATOR), {
      role: 'operator',
      name: 'Op One',
      lodgeName: 'Op One Lodge',
      gallery: galleryPayload(),
    });
    await setDoc(doc(db, 'users', OTHER_OPERATOR), { role: 'operator', name: 'Op Two' });
    await setDoc(doc(db, 'users', TRAVELER), { role: 'traveler', name: 'Trav One' });
    await setDoc(doc(db, 'users', STRANGER), { role: 'traveler', name: 'Stranger' });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

const operatorDb = () => testEnv.authenticatedContext(OPERATOR).firestore();
const otherOperatorDb = () => testEnv.authenticatedContext(OTHER_OPERATOR).firestore();
const travelerDb = () => testEnv.authenticatedContext(TRAVELER).firestore();
const strangerDb = () => testEnv.authenticatedContext(STRANGER).firestore();
const anonDb = () => testEnv.unauthenticatedContext().firestore();

const expectAllow = async (promise) => {
  await assert.doesNotReject(promise);
};
const expectDeny = async (promise) => {
  await assert.rejects(promise, /permission[-_]denied/i);
};

/* ── Writes: only the owning operator ─────────────────────────────────────── */

test('owner operator can save their gallery', async () => {
  await expectAllow(
    updateDoc(doc(operatorDb(), 'users', OPERATOR), {
      gallery: galleryPayload({ imageCount: 3 }),
    })
  );
});

test('another operator cannot write someone else\'s gallery', async () => {
  await expectDeny(
    updateDoc(doc(otherOperatorDb(), 'users', OPERATOR), {
      gallery: galleryPayload(),
    })
  );
});

test('a signed-in traveler cannot write an operator gallery', async () => {
  await expectDeny(
    updateDoc(doc(travelerDb(), 'users', OPERATOR), {
      gallery: galleryPayload(),
    })
  );
});

test('an unrelated signed-in user cannot write an operator gallery', async () => {
  await expectDeny(
    updateDoc(doc(strangerDb(), 'users', OPERATOR), {
      gallery: galleryPayload(),
    })
  );
});

/* ── Wholesale doc replacement is still denied ────────────────────────────── */

test('owner cannot update the gallery and an unlisted field in one write', async () => {
  await expectDeny(
    updateDoc(doc(operatorDb(), 'users', OPERATOR), {
      gallery: galleryPayload(),
      verificationStatus: 'verified',
    })
  );
});

test('gallery metadata cannot be used to bypass the premium lock', async () => {
  await expectDeny(
    updateDoc(doc(operatorDb(), 'users', OPERATOR), {
      gallery: galleryPayload(),
      premium: true,
    })
  );
});

/* ── Reads: signed-in travelers, never anonymous ──────────────────────────── */

test('signed-in traveler can read an operator profile and gallery', async () => {
  const snap = await getDoc(doc(travelerDb(), 'users', OPERATOR));
  assert.equal(snap.exists(), true);
  assert.equal(snap.data().gallery.images.length >= 2, true);
});

test('signed-in stranger can read an operator profile (public discovery)', async () => {
  await expectAllow(getDoc(doc(strangerDb(), 'users', OPERATOR)));
});

test('anonymous users cannot read operator galleries', async () => {
  await expectDeny(getDoc(doc(anonDb(), 'users', OPERATOR)));
});

/* ── Legacy mirror: operators/{uid} owner path remains intact ─────────────── */

test('owner can mirror the gallery onto their legacy operators document', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'operators', OPERATOR), {
      averageRating: 4.8,
      totalRatings: 10,
    });
  });

  await expectAllow(
    updateDoc(doc(operatorDb(), 'operators', OPERATOR), {
      gallery: galleryPayload(),
      updatedAt: new Date(),
    })
  );
});

test('another operator cannot mirror onto the owner\'s operators document', async () => {
  await expectDeny(
    updateDoc(doc(otherOperatorDb(), 'operators', OPERATOR), {
      gallery: galleryPayload({ imageCount: 4 }),
    })
  );
});
