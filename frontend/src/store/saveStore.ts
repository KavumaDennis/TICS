/**
 * saveStore.ts
 * Manages persisted "save for later" items scoped to the current user.
 * Items are stored under users/{uid}/saved/{savedId} in Firestore.
 * Supports both save and unsave with optimistic UI updates.
 */
import { create } from 'zustand';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  type Unsubscribe,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';
import { saveItem as callSaveItem, unsaveItem as callUnsaveItem } from '@/src/firebase/callables';
import { toast } from '@/src/components/ui/ToastProvider';

export type SavedItem = {
  savedId: string;
  uid: string;
  itemId: string;
  itemType: 'alert' | 'recommendation' | 'insight';
  tripId: string;
  data: Record<string, unknown>;
  tags: string[];
  savedAt?: any;
};

type SaveState = {
  items: SavedItem[];
  loading: boolean;
  error: string | null;
  /** Start real-time listener for saved items */
  startListener: (uid: string) => void;
  stopListener: () => void;
  /** Save an item — calls Firebase function and updates local state optimistically */
  save: (input: {
    itemId: string;
    itemType: SavedItem['itemType'];
    tripId: string;
    data: Record<string, unknown>;
  }) => Promise<void>;
  /** Unsave/remove a saved item */
  unsave: (itemId: string) => Promise<void>;
  /** Toggle save/unsave: saves if not saved, unsaves if already saved */
  toggleSave: (input: {
    itemId: string;
    itemType: SavedItem['itemType'];
    tripId: string;
    data: Record<string, unknown>;
  }) => Promise<void>;
  /** Check if an item is already saved */
  isSaved: (itemId: string) => boolean;
  /** Clear all saved items */
  clearAll: (uid: string) => Promise<void>;
};

let unsub: Unsubscribe | null = null;
let listenerUid: string | null = null;

export const useSaveStore = create<SaveState>((set, get) => ({
  items: [],
  loading: false,
  error: null,

  startListener: (uid) => {
    get().stopListener();
    listenerUid = uid;
    set({ loading: true, error: null });

    const db = getFirebaseFirestore();
    const q = query(
      collection(db, 'users', uid, 'saved'),
      orderBy('savedAt', 'desc'),
    );

    unsub = onSnapshot(
      q,
      (snap) => {
        const items: SavedItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            savedId: d.id,
            uid: data.uid ?? uid,
            itemId: data.itemId ?? '',
            itemType: data.itemType ?? 'recommendation',
            tripId: data.tripId ?? '',
            data: data.data ?? {},
            tags: Array.isArray(data.tags) ? data.tags : [],
            savedAt: data.savedAt,
          };
        });
        set({ items, loading: false });
      },
      (err) => set({ loading: false, error: err.message }),
    );
  },

  stopListener: () => {
    unsub?.();
    unsub = null;
    listenerUid = null;
    set({ items: [], loading: false, error: null });
  },

  clearAll: async (uid: string) => {
    set({ loading: true, error: null });
    try {
      const db = getFirebaseFirestore();
      const q = query(collection(db, 'users', uid, 'saved'));
      const snap = await getDocs(q);
      const batch: Promise<void>[] = [];
      snap.docs.forEach((d) => batch.push(deleteDoc(doc(db, 'users', uid, 'saved', d.id))));
      await Promise.all(batch);
      set({ items: [], loading: false });
    } catch (e: any) {
      set({ loading: false, error: e?.message ?? 'Failed to clear saved items' });
      throw e;
    }
  },

  save: async ({ itemId, itemType, tripId, data }) => {
    const previousItems = get().items;
    const alreadyExists = previousItems.some((i) => i.itemId === itemId);

    // Doherty Threshold (<100ms): optimistic local insertion immediately on tap
    if (!alreadyExists) {
      const optimisticItem: SavedItem = {
        savedId: `optimistic_${itemId}_${Date.now()}`,
        uid: listenerUid ?? '',
        itemId,
        itemType,
        tripId,
        data,
        tags: [],
        savedAt: new Date(),
      };
      set({ items: [optimisticItem, ...previousItems], error: null });
    }

    try {
      await callSaveItem({ itemId, itemType, tripId, data });
      // Firestore listener will reconcile the server document automatically
    } catch (e: any) {
      // Clean rollback to exact prior snapshot + subtle error toast
      const msg = e?.message ?? 'Could not save item. Please try again.';
      set({ items: previousItems, error: msg });
      toast.error(msg);
      throw e;
    }
  },

  unsave: async (itemId) => {
    const previousItems = get().items;
    // Optimistic removal from local state
    set({
      items: previousItems.filter((i) => i.itemId !== itemId),
      error: null,
    });
    try {
      await callUnsaveItem({ itemId });
    } catch (e: any) {
      // Exact snapshot rollback (no listener teardown) + subtle error toast
      const msg = e?.message ?? 'Could not remove saved item. Restored.';
      set({ items: previousItems, error: msg });
      toast.error(msg);
      throw e;
    }
  },

  toggleSave: async ({ itemId, itemType, tripId, data }) => {
    if (get().isSaved(itemId)) {
      await get().unsave(itemId);
    } else {
      await get().save({ itemId, itemType, tripId, data });
    }
  },

  isSaved: (itemId) => get().items.some((i) => i.itemId === itemId),
}));