/**
 * firebaseApp.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Central Firebase initialisation for the TICS Expo app.
 *
 * Production configuration — all services connect to live Firebase cloud
 * endpoints. Emulator code has been removed for EAS production builds.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import {
  getAuth,
  initializeAuth,
  Auth,
} from 'firebase/auth';
import * as firebaseAuth from 'firebase/auth';

// Firebase ships `getReactNativePersistence` for React Native builds, but the
// web type declarations do not surface it. Resolve it at runtime instead of
// forcing a non-RN persistence path.
const getReactNativePersistence = (firebaseAuth as any).getReactNativePersistence as
  | ((storage: typeof AsyncStorage) => any)
  | undefined;
import {
  getFirestore,
} from 'firebase/firestore';
import {
  getFunctions,
} from 'firebase/functions';
import {
  getStorage,
} from 'firebase/storage';
import {
  getDatabase,
} from 'firebase/database';

// ─── Firebase project config (injected at build time via Expo env vars) ───────

// Realtime Database URL. Set EXPO_PUBLIC_FIREBASE_DATABASE_URL for projects
// outside the default US region; otherwise the conventional US URL is used.
const databaseURL =
  process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL ||
  (process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID
    ? `https://${process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID}-default-rtdb.firebaseio.com`
    : undefined);

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
  databaseURL,
} as const;

// ─── Guard: ensure all required config values are present ─────────────────────

function assertFirebaseConfig(): void {
  const missing = Object.entries(firebaseConfig)
    .filter(([, v]) => !v)
    .map(([k]) => k);

  if (missing.length) {
    throw new Error(
      `[TICS] Missing Firebase config env vars: ${missing.join(', ')}\n` +
      'Copy .env.example → .env and fill in all EXPO_PUBLIC_FIREBASE_* values.',
    );
  }
}

// ─── Singleton refs ───────────────────────────────────────────────────────────

let _app: FirebaseApp | null = null;
let _auth: Auth | null = null;

// ─── App initialisation ───────────────────────────────────────────────────────

export function getFirebaseApp(): FirebaseApp {
  if (_app) return _app;

  if (getApps().length) {
    _app = getApps()[0]!;
    return _app;
  }

  assertFirebaseConfig();
  _app = initializeApp(firebaseConfig as any);
  return _app;
}

// ─── Auth initialisation ──────────────────────────────────────────────────────
//  Uses AsyncStorage persistence on native (required for React Native).
//  Falls back to getAuth() if initializeAuth() throws (e.g. already called).

function buildAuth(): Auth {
  if (_auth) return _auth;

  const app = getFirebaseApp();

  if (Platform.OS === 'web') {
    _auth = getAuth(app);
    return _auth;
  }

  try {
    const persistence = getReactNativePersistence?.(AsyncStorage);
    if (!persistence) throw new Error('React Native persistence unavailable');
    _auth = initializeAuth(app, { persistence });
  } catch {
    // initializeAuth throws if persistence setup fails (e.g. in production
    // builds where async-storage is tree-shaken). Fall back to getAuth()
    // which uses the default in-memory persistence – completely safe.
    _auth = getAuth(app);
  }

  return _auth;
}

// ─── Public accessors ─────────────────────────────────────────────────────────

/**
 * Returns the initialised Firebase auth singleton connected to production.
 */
export function getFirebaseAuth() {
  return buildAuth();
}

/**
 * Returns a Firestore instance connected to production.
 */
export function getFirebaseFirestore() {
  return getFirestore(getFirebaseApp());
}

/**
 * Returns a Functions instance connected to production.
 */
export function getFirebaseFunctions() {
  return getFunctions(getFirebaseApp());
}

/**
 * Returns a Storage instance connected to production.
 */
export function getFirebaseStorage() {
  return getStorage(getFirebaseApp());
}

/**
 * Returns a Realtime Database instance used for live presence.
 * Location data stays in Firestore; RTDB holds only online/background state.
 */
export function getFirebaseDatabase() {
  return getDatabase(getFirebaseApp());
}
