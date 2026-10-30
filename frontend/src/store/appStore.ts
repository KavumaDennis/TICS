import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { Platform } from 'react-native';

const ONBOARDING_KEY = 'tics_onboarding_completed_v1';

/* =========================
   STORAGE LAYER
========================= */

async function storageGet(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function storageSet(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {}
    return;
  }

  try {
    await AsyncStorage.setItem(key, value);
  } catch {}
}

async function storageDelete(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {}
    return;
  }

  try {
    await AsyncStorage.removeItem(key);
  } catch {}
}

/**
 * Older builds stored the flag in SecureStore. Read it once so users who
 * already completed onboarding are not shown it again after upgrading.
 */
async function readLegacyFlag(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    const available = await SecureStore.isAvailableAsync();
    if (!available) return null;
    return await SecureStore.getItemAsync(ONBOARDING_KEY);
  } catch {
    return null;
  }
}

/* =========================
   STATE
========================= */

type AppState = {
  hydrated: boolean;
  booting: boolean;
  onboardingCompleted: boolean;

  hydrate: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  resetOnboarding: () => Promise<void>;
};

export const useAppStore = create<AppState>((set, get) => ({
  hydrated: false,
  booting: false,
  onboardingCompleted: false,

  /* =========================
     APP HYDRATION FLOW
  ========================= */

  hydrate: async () => {
    if (get().booting) return;

    set({ booting: true });

    try {
      let value = await storageGet(ONBOARDING_KEY);

      if (value === null) {
        const legacy = await readLegacyFlag();
        if (legacy !== null) {
          value = legacy;
          await storageSet(ONBOARDING_KEY, legacy);
        }
      }

      // Never downgrade a completion that happened while the read was in flight.
      set((state) => ({
        onboardingCompleted: state.onboardingCompleted || value === '1',
      }));
    } finally {
      set({
        hydrated: true,
        booting: false,
      });
    }
  },

  /* =========================
     ONBOARDING ACTIONS
  ========================= */

  completeOnboarding: async () => {
    // Flip in-memory state first so navigation is never blocked by storage.
    set({ onboardingCompleted: true });
    await storageSet(ONBOARDING_KEY, '1');
  },

  resetOnboarding: async () => {
    set({ onboardingCompleted: false });
    await storageDelete(ONBOARDING_KEY);
    if (Platform.OS !== 'web') {
      try {
        await SecureStore.deleteItemAsync(ONBOARDING_KEY);
      } catch {}
    }
  },
}));
