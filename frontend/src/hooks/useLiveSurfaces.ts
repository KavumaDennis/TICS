import { useEffect, useMemo, useRef } from 'react';

import {
  buildLiveJourneySnapshot,
  dismissLockScreenJourneyNotification,
  syncLockScreenJourneyNotification,
} from '@/src/services/LiveSurfaceService';
import { WidgetBridge } from '@/src/services/WidgetBridge';
import { useAlertStore } from '@/src/store/alertStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useTripStore } from '@/src/store/tripStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useWeatherStore } from '@/src/store/weatherStore';

/**
 * Keeps both external OS surfaces in sync with the traveler's live trip state:
 * 1. Android Home-Screen Widget (via TicsWidgetModule -> SharedPreferences -> AppWidgetManager)
 * 2. Lock-Screen Ongoing Live Journey Banner (via expo-notifications `live_journey` channel)
 */
export function useLiveSurfaces() {
  const uid = useAuthStore((s) => s.token);
  const trips = useTripStore((s) => s.trips);
  const flightByTripId = useFlightMonitoringStore((s) => s.byTripId);
  const weatherByTripId = useWeatherStore((s) => s.byTripId);
  const alertsByTripId = useAlertStore((s) => s.alertsByTripId);
  const userAlerts = useAlertStore((s) => s.userAlerts);
  const userDoc = useUserDocStore((s) => s.doc);

  const lockScreenBannerEnabled = userDoc?.notificationPreferences?.lockScreenBanner ?? true;
  const homeWidgetSyncEnabled = userDoc?.notificationPreferences?.homeWidgetSync ?? true;

  const snapshot = useMemo(
    () =>
      buildLiveJourneySnapshot({
        trips,
        flightByTripId,
        weatherByTripId,
        alertsByTripId,
        userAlerts,
      }),
    [trips, flightByTripId, weatherByTripId, alertsByTripId, userAlerts],
  );

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!uid) {
      void dismissLockScreenJourneyNotification();
      void WidgetBridge.clear();
      return;
    }

    if (timerRef.current) clearTimeout(timerRef.current);

    timerRef.current = setTimeout(() => {
      void syncLockScreenJourneyNotification(snapshot, lockScreenBannerEnabled);
      if (homeWidgetSyncEnabled) {
        void WidgetBridge.update(snapshot);
      } else {
        void WidgetBridge.clear();
      }
    }, 350);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [uid, snapshot, lockScreenBannerEnabled, homeWidgetSyncEnabled]);

  return snapshot;
}
