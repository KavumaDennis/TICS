import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { useRouter } from 'expo-router';

import { usePushTokenStore } from '@/src/store/pushTokenStore';
import { useAuthStore } from '@/src/store/useAuthStore';

/**
 * Simulators/emulators do NOT support native push tokens properly.
 */
function isPushSupported() {
  return Device.isDevice;
}

let handlerRegistered = false;

export function usePushNotifications() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const setToken = usePushTokenStore((s) => s.setToken);
  const setDevicePushToken = useAuthStore((s) => s.setDevicePushToken);

  // Register device push token whenever a signed-in user session becomes available
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;

    async function register() {
      if (Platform.OS === 'web') return;
      if (!isPushSupported()) return;

      let Notifications: typeof import('expo-notifications');
      try {
        Notifications = await import('expo-notifications');
      } catch {
        return;
      }

      if (!handlerRegistered) {
        Notifications.setNotificationHandler({
          handleNotification: async () => ({
            shouldShowAlert: true,
            shouldShowBanner: true,
            shouldShowList: true,
            shouldPlaySound: true,
            shouldSetBadge: false,
          }),
        });
        handlerRegistered = true;
      }

      try {
        const { status: existingStatus } = await Notifications.getPermissionsAsync();
        let status = existingStatus;
        if (existingStatus !== 'granted') {
          const req = await Notifications.requestPermissionsAsync();
          status = req.status;
        }
        if (status !== 'granted') return;

        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('default', {
            name: 'Travel Alerts',
            importance: Notifications.AndroidImportance.HIGH,
          });
          await Notifications.setNotificationChannelAsync('assignments', {
            name: 'Pickup & Ride Updates',
            importance: Notifications.AndroidImportance.HIGH,
          });
        }

        const token = (await Notifications.getDevicePushTokenAsync()).data;
        if (cancelled || !token) return;

        setToken(token);
        try {
          await setDevicePushToken(token);
        } catch (e) {
          console.warn('Failed to sync push token to backend:', e);
        }
      } catch (e) {
        console.warn('Push notification registration failed:', e);
      }
    }

    register();
    return () => {
      cancelled = true;
    };
  }, [uid, setDevicePushToken, setToken]);

  // Deep-link handler when the user taps a push notification
  useEffect(() => {
    if (Platform.OS === 'web' || !uid) return;
    let subscription: { remove: () => void } | null = null;
    let active = true;

    (async () => {
      try {
        const Notifications = await import('expo-notifications');
        if (!active) return;

        subscription = Notifications.addNotificationResponseReceivedListener((response) => {
          const data = (response?.notification?.request?.content?.data ?? {}) as Record<string, any>;
          if (typeof data.deepLink === 'string' && data.deepLink.startsWith('/')) {
            router.push(data.deepLink as any);
            return;
          }
          if (data.assignmentId) {
            router.push({
              pathname: '/last-mile/tracking' as any,
              params: { assignmentId: String(data.assignmentId), tripId: String(data.tripId ?? '') },
            } as any);
          } else if (data.alertId) {
            router.push(`/alerts/${String(data.alertId)}` as any);
          } else if (data.requestId) {
            router.push('/operator/trip-requests' as any);
          } else if (data.tripId) {
            router.push(`/monitoring/${String(data.tripId)}` as any);
          }
        });
      } catch {
        // Ignore on unsupported environments
      }
    })();

    return () => {
      active = false;
      subscription?.remove();
    };
  }, [uid, router]);
}
