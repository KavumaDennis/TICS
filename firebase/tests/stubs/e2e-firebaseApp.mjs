/**
 * Stub for '@/src/firebase/firebaseApp' used by the e2e bundle.
 * The real app builds its Firestore client from the Expo config; here the
 * test binds an authenticated emulator context (via @firebase/rules-unit-testing)
 * before every service call, so the production service code talks to the
 * emulator under the production security rules.
 */
let current = null;

export function getFirebaseFirestore() {
  if (!current) throw new Error('e2e harness: no Firestore context bound');
  return current;
}

export function bindFirestore(db) {
  current = db;
}
