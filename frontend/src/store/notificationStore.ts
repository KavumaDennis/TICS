/**
 * notificationStore.ts
 * Connects `NotificationService.listenToNotifications` into the app lifecycle
 * so operator proposals, driver assignments, recovery responses, and backend
 * alerts surface live in-app with read/unread state.
 */

import { create } from 'zustand';
import type { Unsubscribe } from 'firebase/firestore';
import type { NotificationDoc } from '@/src/firebase/lastMileTypes';
import {
  listenToNotifications,
  markNotificationRead,
} from '@/src/services/NotificationService';

export type InAppNotification = NotificationDoc & { id: string; deepLink?: string | null; priority?: string };

interface NotificationState {
  notifications: InAppNotification[];
  unreadCount: number;
  loading: boolean;
  startNotificationsListener: (uid: string) => void;
  stopNotificationsListener: () => void;
  markAsRead: (id: string) => Promise<void>;
}

let unsubNotifications: Unsubscribe | null = null;

export const useNotificationStore = create<NotificationState>((set, get) => ({
  notifications: [],
  unreadCount: 0,
  loading: false,

  startNotificationsListener: (uid: string) => {
    get().stopNotificationsListener();
    set({ loading: true });
    unsubNotifications = listenToNotifications(
      uid,
      'traveler',
      (items) => {
        const list = items as InAppNotification[];
        set({
          notifications: list,
          unreadCount: list.filter((n) => !n.read).length,
          loading: false,
        });
      },
      () => set({ loading: false }),
    );
  },

  stopNotificationsListener: () => {
    if (unsubNotifications) {
      try {
        unsubNotifications();
      } catch {
        // ignore cleanup error
      }
      unsubNotifications = null;
    }
    set({ notifications: [], unreadCount: 0, loading: false });
  },

  markAsRead: async (id: string) => {
    set((state) => {
      const next = state.notifications.map((n) => (n.id === id ? { ...n, read: true } : n));
      return {
        notifications: next,
        unreadCount: next.filter((n) => !n.read).length,
      };
    });
    await markNotificationRead(id).catch(() => {});
  },
}));
