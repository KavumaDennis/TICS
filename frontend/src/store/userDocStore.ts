import { create } from 'zustand';
import { doc, onSnapshot, type Unsubscribe } from 'firebase/firestore';

import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

export type DriverProfileSummary = {
  driverDocId?: string;
  operatorId?: string | null;
  operatorName?: string | null;
  name?: string;
  phone?: string;
  vehicle?: string;
  plateNumber?: string;
  licenseNumber?: string | null;
  online?: boolean;
  updatedAt?: string;
};

export type UserDoc = {
  uid: string;
  email?: string;
  name?: string | null;
  phone?: string | null;
  photoURL?: string | null;
  isDriver?: boolean;
  activeMode?: 'traveler' | 'driver';
  driverProfile?: DriverProfileSummary | null;
  notificationPreferences?: {
    tripUpdates?: boolean;
    disruptionAlerts?: boolean;
    emailDigest?: boolean;
    lockScreenBanner?: boolean;
    homeWidgetSync?: boolean;
  };
  travel_behavior?: {
    rating?: number;
    flights?: number;
    trips?: number;
  };
  updatedAt?: any;
};

type UserDocState = {
  uid: string | null;
  doc: UserDoc | null;
  loading: boolean;
  error: string | null;
  startUserDocListener: (uid: string) => void;
  stopUserDocListener: () => void;
};

let unsub: Unsubscribe | null = null;

export const useUserDocStore = create<UserDocState>((set, get) => ({
  uid: null,
  doc: null,
  loading: false,
  error: null,

  startUserDocListener: (uid) => {
    get().stopUserDocListener();

    set({
      uid,
      doc: null,
      loading: true,
      error: null,
    });

    const db = getFirebaseFirestore();

    unsub = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) {
          set({
            loading: false,
            doc: null,
          });
          return;
        }

        const data = snap.data() as Omit<UserDoc, 'uid'>;

        set({
          loading: false,
          doc: {
            uid,
            ...data,
          },
        });
      },
      (err) => {
        set({
          loading: false,
          error: err?.message ?? 'Failed to load profile.',
        });
      }
    );
  },

  stopUserDocListener: () => {
    unsub?.();
    unsub = null;

    set({
      uid: null,
      doc: null,
      loading: false,
      error: null,
    });
  },
}));