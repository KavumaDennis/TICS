import { create } from 'zustand';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  type Unsubscribe,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  getFirebaseAuth,
  getFirebaseFirestore,
  getFirebaseFunctions,
  isUsingFirebaseEmulators,
  firebaseEmulatorHost,
} from '../lib/firebase';
import type { OperatorUser } from '../types';

interface AuthState {
  user: any;
  operator: OperatorUser | null;
  loading: boolean;
  error: string | null;
  initialized: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    name: string,
    lodgeName?: string,
    country?: string,
    services?: string[],
    operatingCountries?: string[],
  ) => Promise<{ status: 'pending' }>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
  clearError: () => void;
}

let activeAuthUnsub: Unsubscribe | null = null;
let registrationInProgress = false;

async function syncClaimsBestEffort(user: any): Promise<void> {
  try {
    const syncFn = httpsCallable(getFirebaseFunctions(), 'syncOperatorClaims');
    await syncFn({});
    await user.getIdToken(true);
  } catch {
    // Non-fatal if functions emulator is offline; Firestore server-locked role fallback still applies
  }
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  operator: null,
  loading: true,
  error: null,
  initialized: false,

  login: async (email, password) => {
    set({ loading: true, error: null });
    const auth = getFirebaseAuth();
    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      const db = getFirebaseFirestore();
      const userDoc = await getDoc(doc(db, 'users', result.user.uid));
      const tokenResult = await result.user.getIdTokenResult();
      const claimRole = tokenResult.claims?.role;
      const data = userDoc.exists() ? (userDoc.data() as OperatorUser) : null;
      const effectiveRole = claimRole === 'operator' || claimRole === 'admin' ? claimRole : data?.role;

      if (effectiveRole !== 'operator' && effectiveRole !== 'admin') {
        // Immediately terminate unauthorized session so non-operators never retain an active portal session
        await signOut(auth);
        throw new Error('Access denied: approved operator role required');
      }

      // Ensure Firebase Auth Custom Claims are synced for RTDB/Firestore rules
      if (claimRole !== effectiveRole) {
        await syncClaimsBestEffort(result.user);
      }

      set({
        user: result.user,
        operator: {
          ...(data ?? { name: result.user.displayName || email, email, role: effectiveRole }),
          role: effectiveRole,
          uid: result.user.uid,
        },
        loading: false,
      });
    } catch (err: any) {
      const message =
        err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential'
          ? 'Invalid email or password'
          : err.code === 'auth/network-request-failed'
            ? isUsingFirebaseEmulators
              ? `Cannot reach the local Firebase Auth emulator at http://${firebaseEmulatorHost}:9099. Start the Firebase emulators or set VITE_USE_EMULATORS=false in Web_portal/.env and restart Vite.`
              : 'Network request failed while contacting Firebase Auth. Check your internet connection, VPN/ad-blocker, or firewall.'
            : err.message || 'Login failed';
      set({ error: message, loading: false });
      throw new Error(message);
    }
  },

  /**
   * Approval-controlled operator onboarding:
   * Creates a standard Auth account and submits an operator application via
   * Cloud Function `requestOperatorOnboarding`. Never self-assigns `role: 'operator'`.
   */
  register: async (email, password, name, lodgeName, country, services = [], operatingCountries = []) => {
    set({ loading: true, error: null });
    const auth = getFirebaseAuth();
    registrationInProgress = true;
    try {
      await createUserWithEmailAndPassword(auth, email, password);
      const requestOnboarding = httpsCallable(getFirebaseFunctions(), 'requestOperatorOnboarding');
      await requestOnboarding({
        name: name.trim(),
        email: email.trim(),
        lodgeName: (lodgeName || '').trim(),
        country: (country || '').trim(),
        services,
        operatingCountries,
      });
      // Sign out immediately until an administrator approves the application and issues operator claims
      await signOut(auth);
      set({ user: null, operator: null, loading: false });
      return { status: 'pending' };
    } catch (err: any) {
      await signOut(auth).catch(() => {});
      const message =
        err.code === 'auth/email-already-in-use'
          ? 'An account with this email already exists'
          : err.code === 'auth/network-request-failed'
            ? isUsingFirebaseEmulators
              ? `Cannot reach the local Firebase Auth emulator at http://${firebaseEmulatorHost}:9099. Start the Firebase emulators or set VITE_USE_EMULATORS=false in Web_portal/.env and restart Vite.`
              : 'Network request failed while contacting Firebase Auth. Check your internet connection, VPN/ad-blocker, or firewall.'
            : err.message || 'Operator application failed';
      set({ error: message, loading: false });
      throw new Error(message);
    } finally {
      registrationInProgress = false;
    }
  },

  logout: async () => {
    const auth = getFirebaseAuth();
    await signOut(auth);
    set({ user: null, operator: null });
  },

  checkAuth: async () => {
    const auth = getFirebaseAuth();
    if (activeAuthUnsub) {
      activeAuthUnsub();
      activeAuthUnsub = null;
    }

    return new Promise<void>((resolve) => {
      let resolved = false;
      activeAuthUnsub = onAuthStateChanged(auth, async (user) => {
        if (registrationInProgress) {
          // Wait for register() to complete requestOperatorOnboarding and signOut without racing
          return;
        }
        if (user) {
          try {
            const db = getFirebaseFirestore();
            const [userDoc, tokenResult] = await Promise.all([
              getDoc(doc(db, 'users', user.uid)),
              user.getIdTokenResult(),
            ]);
            const claimRole = tokenResult.claims?.role;
            const data = userDoc.exists() ? (userDoc.data() as OperatorUser) : null;
            const effectiveRole = claimRole === 'operator' || claimRole === 'admin' ? claimRole : data?.role;

            if (effectiveRole === 'operator' || effectiveRole === 'admin') {
              if (claimRole !== effectiveRole) {
                void syncClaimsBestEffort(user);
              }
              set({
                user,
                operator: {
                  ...(data ?? { name: user.displayName || user.email || '', email: user.email || '', role: effectiveRole }),
                  role: effectiveRole,
                  uid: user.uid,
                },
                loading: false,
                initialized: true,
              });
            } else {
              await signOut(auth).catch(() => {});
              set({ user: null, operator: null, loading: false, initialized: true });
            }
          } catch {
            set({ user: null, operator: null, loading: false, initialized: true });
          }
        } else {
          set({ user: null, operator: null, loading: false, initialized: true });
        }

        if (!resolved) {
          resolved = true;
          resolve();
        }
      });
    });
  },

  clearError: () => set({ error: null }),
}));
