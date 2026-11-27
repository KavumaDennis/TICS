import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';

// The preference is stored per account, not per device. Otherwise a second
// traveller signing in on the same phone would silently inherit the previous
// user's live-location consent.
const STORAGE_PREFIX = 'tics_location_sharing_enabled:';

function storageKey(uid: string): string {
  return `${STORAGE_PREFIX}${uid}`;
}

interface LocationSharingState {
  enabled: boolean;
  ownerUid: string | null;
  hydrated: boolean;
  hydrate: (uid: string | null) => Promise<void>;
  setEnabled: (uid: string, value: boolean) => Promise<void>;
}

export const useLocationSharingStore = create<LocationSharingState>((set, get) => ({
  enabled: false,
  ownerUid: null,
  hydrated: false,

  hydrate: async (uid) => {
    if (!uid) {
      set({ enabled: false, ownerUid: null, hydrated: true });
      return;
    }

    set({ hydrated: false, enabled: false, ownerUid: uid });

    let stored: string | null = null;
    try {
      stored = await AsyncStorage.getItem(storageKey(uid));
    } catch {
      // Treat an unreadable preference as off: never share without consent.
    }

    // A newer hydrate (account switch) owns the state now.
    if (get().ownerUid !== uid) return;

    set({ enabled: stored === 'true', hydrated: true });
  },

  setEnabled: async (uid, value) => {
    set({ enabled: value, ownerUid: uid, hydrated: true });
    try {
      await AsyncStorage.setItem(storageKey(uid), value ? 'true' : 'false');
    } catch {
      // Keep the in-memory preference for this session.
    }
  },
}));
