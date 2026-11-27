import { create } from 'zustand';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithCredential,
  signOut,
  type User,
} from 'firebase/auth';

import {
  arrayRemove,
  arrayUnion,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { ensureUserDoc, registerPushToken } from '@/src/firebase/callables';
import { getFirebaseAuth, getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { stopPresence } from '@/src/services/PresenceService';
import { stopSharingForSignOut } from '@/src/services/LiveLocationService';
import { usePushTokenStore } from '@/src/store/pushTokenStore';

export type AuthUser = {
  uid: string;
  email: string | null;
  name?: string | null;
  premium?: boolean;
};

type AuthState = {
  hydrated: boolean;
  loading: boolean;
  error: string | null;

  token: string | null;
  user: AuthUser | null;

  hydrate: () => Promise<void>;
  logout: () => Promise<void>;
  autoLogin: () => Promise<boolean>;

  login: (email: string, password: string) => Promise<boolean>;
  register: (email: string, password: string, name?: string) => Promise<boolean>;
  loginWithFirebaseCredential: (
    credential: any,
    fallbackEmail?: string | null,
    fallbackName?: string | null
  ) => Promise<boolean>;

  setDevicePushToken: (token: string) => Promise<void>;
  refreshUserProfile: () => Promise<void>;
  updateProfileName: (name: string) => Promise<boolean>;
};

function toAuthUser(u: User, extra?: Partial<AuthUser>): AuthUser {
  return {
    uid: u.uid,
    email: u.email,
    name: u.displayName ?? extra?.name ?? null,
    premium: extra?.premium ?? false,
  };
}

/**
 * Single-source Firestore user sync
 */
async function syncUserDoc(user: User, fallbackName?: string | null) {
  const db = getFirebaseFirestore();
  const ref = doc(db, 'users', user.uid);

  const snap = await getDoc(ref);
  const existing = snap.exists() ? snap.data() : null;

  const payload = {
    email: user.email ?? existing?.email ?? 'unknown',
    name: user.displayName ?? fallbackName ?? existing?.name ?? null,
    updatedAt: serverTimestamp(),
  };

  if (!snap.exists()) {
    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
    });
  } else {
    await setDoc(ref, payload, { merge: true });
  }
}

// Sign-out cleanup talks to the network. Bound it so an offline device can
// still log out instead of hanging on uncleared presence/location writes.
function withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([
    promise.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ]);
}

// Wipe any legacy plaintext credentials saved by older builds.
async function purgeLegacyStoredCredentials(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await SecureStore.deleteItemAsync('tics_login_email');
    await SecureStore.deleteItemAsync('tics_login_password');
  } catch {
    // Best-effort cleanup
  }
}

export const useAuthStore = create<AuthState>((set, get) => {
  let authUnsub: (() => void) | null = null;

  return {
    hydrated: false,
    loading: false,
    error: null,

    token: null,
    user: null,

    hydrate: async () => {
      // Immediately clear any legacy plaintext password entries from older app versions.
      void purgeLegacyStoredCredentials();

      // Ensure hydration completes even if Firebase init fails.
      // Without this guard the app blocks forever on the loading screen.
      try {
        const auth = getFirebaseAuth();
        const db = getFirebaseFirestore();

        await new Promise<void>((resolve) => {
          if (authUnsub) authUnsub();

          // Timeout: if onAuthStateChanged never fires (e.g. production
          // build anomaly), force-resolve after 10 seconds so the app
          // doesn't hang.
          const timeout = setTimeout(() => {
            console.warn("[AUTH] onAuthStateChanged timed out – resolving anyway");
            set({ hydrated: true });
            resolve();
          }, 10_000);

          authUnsub = onAuthStateChanged(auth, async (u) => {
            clearTimeout(timeout);

            if (!u) {
              // Rely strictly on Firebase Authentication persistent sessions — never replay plaintext passwords.
              set({ token: null, user: null, hydrated: true });
              return resolve();
            }

            try {
              const snap = await getDoc(doc(db, 'users', u.uid));
              const data = snap.data();

              set({
                token: u.uid,
                user: toAuthUser(u, {
                  name: data?.name ?? u.displayName,
                  premium: Boolean(data?.premium),
                }),
              });

              await ensureUserDoc();
            } catch {
              set({
                token: u.uid,
                user: toAuthUser(u),
              });
            } finally {
              set({ hydrated: true });
              resolve();
            }
          });
        });
      } catch (err) {
        console.error("[AUTH] onAuthStateChanged failed during hydration", err);
        set({ hydrated: true, error: err instanceof Error ? err.message : String(err) });
      }
    },

    login: async (email, password) => {
      set({ loading: true, error: null });

      try {
        const auth = getFirebaseAuth();
        const { user } = await signInWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );

        await syncUserDoc(user, null);
        await ensureUserDoc();

        set({
          token: user.uid,
          user: toAuthUser(user),
          loading: false,
        });

        return true;
      } catch (e: any) {
        set({ loading: false, error: e?.message ?? 'Login failed' });
        return false;
      }
    },

    register: async (email, password, name) => {
      set({ loading: true, error: null });

      try {
        const auth = getFirebaseAuth();
        const { user } = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );

        await syncUserDoc(user, name?.trim() ?? null);
        await ensureUserDoc();

        set({
          token: user.uid,
          user: toAuthUser(user, { name: name?.trim() ?? null }),
          loading: false,
        });

        return true;
      } catch (e: any) {
        set({ loading: false, error: e?.message ?? 'Registration failed' });
        return false;
      }
    },

    loginWithFirebaseCredential: async (
      credential,
      fallbackEmail,
      fallbackName
    ) => {
      set({ loading: true, error: null });

      try {
        const auth = getFirebaseAuth();
        const { user } = await signInWithCredential(auth, credential);

        await syncUserDoc(user, fallbackName ?? null);
        await ensureUserDoc();

        set({
          token: user.uid,
          user: toAuthUser(user),
          loading: false,
        });

        return true;
      } catch (e: any) {
        set({ loading: false, error: e?.message ?? 'Login failed' });
        return false;
      }
    },

    logout: async () => {
      set({ loading: true });

      // Clear live presence, shared location, and push token while the session is still
      // authenticated, so the operator map does not retain a stale position and this device
      // stops receiving notifications for the signed-out account.
      const signedInUid = get().token;
      const pushTokens = usePushTokenStore.getState().devicePushTokens;
      if (signedInUid) {
        await withTimeout(stopSharingForSignOut(signedInUid), 4000);
        if (pushTokens.length > 0) {
          const db = getFirebaseFirestore();
          await withTimeout(
            updateDoc(doc(db, 'users', signedInUid), {
              devicePushTokens: arrayRemove(...pushTokens),
              updatedAt: serverTimestamp(),
            }),
            3000,
          );
        }
      }
      usePushTokenStore.getState().clear();
      await withTimeout(stopPresence({ removeNode: true }), 4000);

      try {
        if (Platform.OS !== 'web') {
          try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { GoogleSignin } = require('@react-native-google-signin/google-signin');
            await withTimeout(GoogleSignin.signOut(), 2000);
          } catch {
            // Google Sign-In may not be initialized or signed in
          }
        }
        await signOut(getFirebaseAuth());
        await purgeLegacyStoredCredentials();
      } finally {
        set({
          token: null,
          user: null,
          loading: false,
        });
      }
    },

    autoLogin: async () => {
      // Disabled by design: Firebase Auth manages persistent session tokens securely.
      await purgeLegacyStoredCredentials();
      return false;
    },

    setDevicePushToken: async (token) => {
      const uid = get().token;
      if (!uid) return;

      try {
        await registerPushToken(token);
      } catch {
        const db = getFirebaseFirestore();
        await updateDoc(doc(db, 'users', uid), {
          devicePushTokens: arrayUnion(token),
          updatedAt: serverTimestamp(),
        });
      }
    },

    refreshUserProfile: async () => {
      const uid = get().token;
      const user = get().user;
      if (!uid || !user) return;

      const db = getFirebaseFirestore();

      try {
        const snap = await getDoc(doc(db, 'users', uid));
        const data = snap.data();

        set({
          user: {
            ...user,
            name: data?.name ?? user.name,
            premium: Boolean(data?.premium),
          },
        });
      } catch {
        // ignore offline
      }
    },

    updateProfileName: async (name) => {
      const uid = get().token;
      const user = get().user;
      if (!uid || !user) return false;

      try {
        const db = getFirebaseFirestore();

        await updateDoc(doc(db, 'users', uid), {
          name: name.trim(),
          updatedAt: serverTimestamp(),
        });

        set({
          user: { ...user, name: name.trim() },
        });

        return true;
      } catch {
        set({ error: 'Could not update profile.' });
        return false;
      }
    },
  };
});