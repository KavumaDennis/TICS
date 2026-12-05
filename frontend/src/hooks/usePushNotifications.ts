import { useEffect } from 'react';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import { useRouter } from 'expo-router';

import { usePushTokenStore } from '@/src/store/pushTokenStore';
import { useAuthStore } from '@/src/store/useAuthStore';

/**
 * Simulators/emulators do NOT support native FCM/APNs push tokens properly,
 * though local lock-screen notifications still work on emulators.
 */
export function isPushSupported() {
  return Device.isDevice;
}

export const NOTIFICATION_CHANNELS = {
  DEFAULT: 'default',
  CRITICAL: 'critical_alerts',
  ASSIGNMENTS: 'assignments',
  LIVE_JOURNEY: 'live_journey',
} as const;

let handlerRegistered = false;
let channelsConfigured = false;

/**
 * Configures the foreground notification presentation handler and all Android
 * notification channels with PUBLIC lock-screen visibility.
 */
export async function ensureNotificationChannels(): Promise<typeof import('expo-notifications') | null> {
  if (Platform.OS === 'web') return null;

  let Notifications: typeof import('expo-notifications');
  try {
    Notifications = await import('expo-notifications');
  } catch {
    return null;
  }

  if (!handlerRegistered) {
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const isLiveBanner =
          notification.request.identifier === 'tics-live-journey-banner' ||
          notification.request.content.data?.channel === NOTIFICATION_CHANNELS.LIVE_JOURNEY;

        return {
          shouldShowAlert: !isLiveBanner,
          shouldShowBanner: !isLiveBanner,
          shouldShowList: true,
          shouldPlaySound: !isLiveBanner,
          shouldSetBadge: false,
        };
      },
    });
    handlerRegistered = true;
  }

  if (Platform.OS === 'android' && !channelsConfigured) {
    const publicVis = Notifications.AndroidNotificationVisibility.PUBLIC;

    await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.DEFAULT, {
      name: 'Travel Alerts',
      description: 'Flight updates, gate changes, and weather advisories.',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: publicVis,
      enableVibrate: true,
      vibrationPattern: [0, 220, 140, 220],
      lightColor: '#3B82F6',
      showBadge: true,
      sound: 'default',
    });

    await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.CRITICAL, {
      name: 'Critical Disruptions',
      description: 'Cancellations, severe weather, and urgent flight delays.',
      importance: Notifications.AndroidImportance.MAX,
      lockscreenVisibility: publicVis,
      bypassDnd: true,
      enableVibrate: true,
      vibrationPattern: [0, 300, 120, 300, 120, 420],
      lightColor: '#EF4444',
      showBadge: true,
      sound: 'default',
    });

    await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.ASSIGNMENTS, {
      name: 'Pickup & Ride Updates',
      description: 'Driver arrivals, transfer updates, and operator responses.',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: publicVis,
      enableVibrate: true,
      vibrationPattern: [0, 200, 100, 200],
      lightColor: '#34D399',
      showBadge: true,
      sound: 'default',
    });

    await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.LIVE_JOURNEY, {
      name: 'Live Journey Status',
      description: 'Silent ongoing flight corridor and gate status on your lock screen.',
      importance: Notifications.AndroidImportance.LOW,
      lockscreenVisibility: publicVis,
      enableVibrate: false,
      enableLights: false,
      showBadge: false,
      sound: null,
    });

    channelsConfigured = true;
  }

  return Notifications;
}

export async function getNotificationPermissionStatus(): Promise<'granted' | 'denied' | 'undetermined' | 'unsupported'> {
  if (Platform.OS === 'web') return 'unsupported';
  try {
    const Notifications = await import('expo-notifications');
    const { status } = await Notifications.getPermissionsAsync();
    return status;
  } catch {
    return 'unsupported';
  }
}

export async function requestNotificationPermission(): Promise<'granted' | 'denied' | 'undetermined' | 'unsupported'> {
  if (Platform.OS === 'web') return 'unsupported';
  try {
    const Notifications = await ensureNotificationChannels();
    if (!Notifications) return 'unsupported';
    const { status } = await Notifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowBadge: true,
        allowSound: true,
      },
    });
    return status;
  } catch {
    return 'unsupported';
  }
}

function navigateFromNotificationData(
  router: ReturnType<typeof useRouter>,
  data: Record<string, any>,
) {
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
}

export function usePushNotifications() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const setToken = usePushTokenStore((s) => s.setToken);
  const setDevicePushToken = useAuthStore((s) => s.setDevicePushToken);

  // Register channels + device push token whenever a signed-in user session becomes available
  useEffect(() => {
    if (!uid) return;
    let cancelled = false;

    async function register() {
      if (Platform.OS === 'web') return;

      const Notifications = await ensureNotificationChannels();
      if (!Notifications) return;

      try {
        const { status: existingStatus } = await Notifications.getPermissionsAsync();
        let status = existingStatus;
        if (existingStatus !== 'granted') {
          const req = await Notifications.requestPermissionsAsync();
          status = req.status;
        }
        if (status !== 'granted') return;

        // Native FCM/APNs device token registration requires a physical device
        if (!isPushSupported()) return;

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

  // Deep-link handler when the user taps a push or lock-screen notification (warm + cold start)
  useEffect(() => {
    if (Platform.OS === 'web' || !uid) return;
    let subscription: { remove: () => void } | null = null;
    let active = true;

    (async () => {
      try {
        const Notifications = await import('expo-notifications');
        if (!active) return;

        // Handle cold-start notification tap
        const lastResponse = await Notifications.getLastNotificationResponseAsync();
        if (active && lastResponse?.notification?.request?.content?.data) {
          const coldData = lastResponse.notification.request.content.data as Record<string, any>;
          if (Object.keys(coldData).length > 0) {
            navigateFromNotificationData(router, coldData);
          }
        }

        subscription = Notifications.addNotificationResponseReceivedListener((response) => {
          const data = (response?.notification?.request?.content?.data ?? {}) as Record<string, any>;
          navigateFromNotificationData(router, data);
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
