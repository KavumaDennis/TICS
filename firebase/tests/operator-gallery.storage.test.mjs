/**
 * Storage authorization tests for the operator place gallery.
 *
 * Path: operators/{operatorId}/gallery/{imageId}
 *   - the owning operator can create, replace and delete photos
 *   - other signed-in users cannot write
 *   - signed-in users can read (traveller discovery)
 *   - anonymous users cannot read
 *   - content type and the 5 MB limit are enforced by the rules
 *
 * Run from the repo root (requires the firebase CLI + emulators):
 *   firebase emulators:exec --project demo-tics --only auth,storage \
 *     "node --test firebase/tests/operator-gallery.storage.test.mjs"
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  connectStorageEmulator,
  deleteObject,
  getBytes,
  getStorage,
  ref,
  uploadBytes,
} from 'firebase/storage';

const PROJECT = 'demo-tics';
const BUCKET = `${PROJECT}.appspot.com`;
const OWNER_EMAIL = 'gallery-owner@example.com';
const OTHER_EMAIL = 'gallery-other@example.com';
const TRAVELER_EMAIL = 'gallery-traveler@example.com';

let app;
let auth;
let storage;
let ownerUid;

const bytes = (size, filler = 0x41) => new Uint8Array(size).fill(filler);
const jpeg = () => new Blob([bytes(1024)], { type: 'image/jpeg' });

const signUpAs = async (email) => {
  await signOut(auth).catch(() => undefined);
  const credential = await createUserWithEmailAndPassword(auth, email, 'password123');
  return credential.user.uid;
};

const signInAs = async (email) => {
  await signOut(auth).catch(() => undefined);
  await signInWithEmailAndPassword(auth, email, 'password123');
};

before(async () => {
  app = initializeApp({ projectId: PROJECT, apiKey: 'demo-api-key', storageBucket: BUCKET });
  auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  storage = getStorage(app);
  connectStorageEmulator(storage, '127.0.0.1', 9199);

  ownerUid = await signUpAs(OWNER_EMAIL);
});

after(async () => {
  await deleteApp(app).catch(() => undefined);
});

const galleryRef = (uid, image = 'img-1') =>
  ref(storage, `operators/${uid}/gallery/${image}`);const expectAllow = async (promise) => {
  await assert.doesNotReject(promise);
};
const expectDeny = async (promise) => {
  await assert.rejects(promise, (error) => {
    const code = error?.code ?? '';
    return (
      code === 'storage/unauthorized' ||
      code === 'storage/retry-limit-exceeded' ||
      /unauthorized|permission[-_]denied|403/i.test(error?.message ?? '')
    );
  });
};

test('owner uploads two gallery photos', async () => {
  await expectAllow(uploadBytes(galleryRef(ownerUid, 'img-1'), jpeg(), { contentType: 'image/jpeg' }));
  await expectAllow(uploadBytes(galleryRef(ownerUid, 'img-2'), jpeg(), { contentType: 'image/jpeg' }));
});

test('signed-in traveler can read an operator gallery photo', async () => {
  await signUpAs(TRAVELER_EMAIL);
  const data = await getBytes(galleryRef(ownerUid, 'img-1'));
  assert.equal(data.byteLength, 1024);
});

test('another signed-in user cannot upload to the owner gallery', async () => {
  await signUpAs(OTHER_EMAIL);
  await expectDeny(
    uploadBytes(galleryRef(ownerUid, 'intruder'), jpeg(), { contentType: 'image/jpeg' })
  );
});

test('another signed-in user cannot delete the owner gallery', async () => {
  await expectDeny(deleteObject(galleryRef(ownerUid, 'img-1')));
});

test('anonymous users cannot read operator gallery photos', async () => {
  await signOut(auth);
  await expectDeny(getBytes(galleryRef(ownerUid, 'img-1')));
});

test('owner cannot upload a non-image file', async () => {
  await signInAs(OWNER_EMAIL);
  await expectDeny(
    uploadBytes(galleryRef(ownerUid, 'notes'), new Blob([bytes(64)], { type: 'text/plain' }), {
      contentType: 'text/plain',
    })
  );
});

test('owner cannot upload a photo larger than 5 MB', async () => {
  await expectDeny(
    uploadBytes(galleryRef(ownerUid, 'huge'), new Blob([bytes(5 * 1024 * 1024 + 1)], { type: 'image/jpeg' }), {
      contentType: 'image/jpeg',
    })
  );
});

test('owner can replace and delete their own gallery photo', async () => {
  await expectAllow(
    uploadBytes(galleryRef(ownerUid, 'img-1'), new Blob([bytes(2048)], { type: 'image/png' }), {
      contentType: 'image/png',
    })
  );
  await expectAllow(deleteObject(galleryRef(ownerUid, 'img-1')));
  await expectAllow(deleteObject(galleryRef(ownerUid, 'img-2')));
});

test('profile_photos: owner can upload valid image, rejects non-image and >5MB', async () => {
  const avatarRef = (uid, name = 'avatar.jpg') => ref(storage, `profile_photos/${uid}/${name}`);
  await expectAllow(uploadBytes(avatarRef(ownerUid, 'avatar.jpg'), jpeg(), { contentType: 'image/jpeg' }));
  await expectDeny(
    uploadBytes(avatarRef(ownerUid, 'bad.txt'), new Blob([bytes(32)], { type: 'text/plain' }), {
      contentType: 'text/plain',
    })
  );
  await expectDeny(
    uploadBytes(avatarRef(ownerUid, 'huge.jpg'), new Blob([bytes(5 * 1024 * 1024 + 1)], { type: 'image/jpeg' }), {
      contentType: 'image/jpeg',
    })
  );
});

test('profile_photos: other signed-in users and anonymous users are denied write/read', async () => {
  const avatarRef = (uid, name = 'avatar.jpg') => ref(storage, `profile_photos/${uid}/${name}`);
  await signInAs(OTHER_EMAIL);
  await expectDeny(uploadBytes(avatarRef(ownerUid, 'hijack.jpg'), jpeg(), { contentType: 'image/jpeg' }));
  await signOut(auth);
  await expectDeny(getBytes(avatarRef(ownerUid, 'avatar.jpg')));
});
