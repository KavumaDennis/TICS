import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, Auth } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, Firestore } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator, Functions } from 'firebase/functions';
import { getDatabase, connectDatabaseEmulator, Database } from 'firebase/database';
import { getStorage, connectStorageEmulator, FirebaseStorage } from 'firebase/storage';

const isLocalhost =
  typeof window !== 'undefined' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);

// Never connect to local Firebase emulators in production builds or on deployed hosts
// (even if VITE_USE_EMULATORS=true is accidentally configured in Vercel env vars).
const useEmulators =
  import.meta.env.DEV &&
  isLocalhost &&
  String(import.meta.env.VITE_USE_EMULATORS ?? '').toLowerCase() === 'true';
const emulatorHost = import.meta.env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1';

export const isUsingFirebaseEmulators = useEmulators;
export const firebaseEmulatorHost = emulatorHost;

const databaseURL =
  import.meta.env.VITE_FIREBASE_DATABASE_URL ||
  (import.meta.env.VITE_FIREBASE_PROJECT_ID
    ? `https://${import.meta.env.VITE_FIREBASE_PROJECT_ID}-default-rtdb.firebaseio.com`
    : undefined);

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  databaseURL,
};

let _app: FirebaseApp | null = null;
let _auth: Auth | null = null;
let _db: Firestore | null = null;
let _functions: Functions | null = null;
let _rtdb: Database | null = null;
let _storage: FirebaseStorage | null = null;

function getApp(): FirebaseApp {
  if (_app) return _app;
  if (getApps().length) {
    _app = getApps()[0]!;
    return _app;
  }
  _app = initializeApp(firebaseConfig);
  return _app;
}

export function getFirebaseAuth(): Auth {
  if (_auth) return _auth;
  _auth = getAuth(getApp());
  if (useEmulators) {
    connectAuthEmulator(_auth, `http://${emulatorHost}:9099`, { disableWarnings: true });
  }
  return _auth;
}

export function getFirebaseFirestore(): Firestore {
  if (_db) return _db;
  _db = getFirestore(getApp());
  if (useEmulators) {
    connectFirestoreEmulator(_db, emulatorHost, 8080);
  }
  return _db;
}

export function getFirebaseFunctions(): Functions {
  if (_functions) return _functions;
  _functions = getFunctions(getApp());
  if (useEmulators) {
    connectFunctionsEmulator(_functions, emulatorHost, 5001);
  }
  return _functions;
}

export const db = getFirebaseFirestore();
export const functions = getFirebaseFunctions();

export function getFirebaseDatabase(): Database {
  if (_rtdb) return _rtdb;
  _rtdb = getDatabase(getApp());
  if (useEmulators) {
    connectDatabaseEmulator(_rtdb, emulatorHost, 9000);
  }
  return _rtdb;
}

export function getFirebaseStorage(): FirebaseStorage {
  if (_storage) return _storage;
  _storage = getStorage(getApp());
  if (useEmulators) {
    connectStorageEmulator(_storage, emulatorHost, 9199);
  }
  return _storage;
}