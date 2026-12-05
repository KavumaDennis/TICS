/**
 * Root layout — boots all Firestore real-time listeners.
 *
 * Architecture:
 *  • Trips listener starts on auth, loads ALL trips for the user.
 *  • Per-trip listeners (alerts, recs, weather, flight, mobility) are started
 *    for EVERY trip returned — not just the active trip. This ensures data for
 *    all trips persists across navigation and switching the active trip instantly
 *    reflects live data without a cold-start fetch.
 *  • Listeners are keyed by tripId so switching trips has zero latency.
 *  • Cleanup runs when auth state changes (logout).
 */
import { memo, useEffect, useRef } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@react-navigation/native';
import { Stack } from 'expo-router';
import { queryClient } from '@/src/modules/explore/utils/queryClient';
import { StatusBar } from 'expo-status-bar';
import { View, Text, ActivityIndicator, Platform, TouchableOpacity } from "react-native";
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as NavigationBar from "expo-navigation-bar";
import 'react-native-reanimated';
import '../src/nativewind';
import '../src/styles/global.css';
import {
  useFonts,
  ShareTech_400Regular,
} from '@expo-google-fonts/share-tech';
import {
  Syne_700Bold,
  Syne_800ExtraBold,
} from '@expo-google-fonts/syne';

import { colors, darkNavTheme } from '@/src/constants/theme';
import AppBackgroundLayer from '@/src/components/AppBackgroundLayer';
import { usePushNotifications } from '@/src/hooks/usePushNotifications';
import { useLiveSurfaces } from '@/src/hooks/useLiveSurfaces';
import { useAppStore } from '@/src/store/appStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripStore } from '@/src/store/tripStore';
import { useAlertStore } from '@/src/store/alertStore';
import { useRecommendationStore } from '@/src/store/recommendationStore';
import { useWeatherStore } from '@/src/store/weatherStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useMobilityStore } from '@/src/store/mobilityStore';
import { useSaveStore } from '@/src/store/saveStore';
import { useRatingStore } from '@/src/store/ratingStore';
import { useTransportStore } from '@/src/store/transportStore';
import { useLocationSharingStore } from '@/src/store/locationSharingStore';
import { useNotificationStore } from '@/src/store/notificationStore';
import { isTripActive } from '@/src/utils/tripStatus';
import { startPresence, stopPresence } from '@/src/services/PresenceService';
import { startForegroundLocationBroadcast } from '@/src/services/LiveLocationService';
import AIHubTab from '@/src/components/AIHubButton';
import AIHubBottomSheet from '@/src/components/AIHubBottomSheet';
import { StageProvider } from '@/src/motion/StageProvider';
import { ToastHost } from '@/src/components/ui/ToastProvider';
import { GlobalAlertHost } from '@/src/components/AlertModal';
import AppOpenSplashOverlay from '@/src/components/AppOpenSplashOverlay';

/**
 * Run a listener start/stop function without letting a synchronous throw
 * escape. These run inside the ROOT layout's effects — an uncaught error
 * here unmounts the entire app, which on restart lands on the index route
 * and redirects to /home (the "app refreshed back to home" symptom).
 */
function safeListener(label: string, fn: () => void) {
  try {
    fn();
  } catch (err) {
    console.warn(`[ROOT] ${label} failed:`, err);
  }
}

/**
 * Expo Router error boundary — catches render/lifecycle errors in any route
 * below the root layout and shows a recoverable screen instead of letting the
 * whole app crash and restart at Home.
 */
export function ErrorBoundary({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <View className="flex-1 items-center justify-center p-8" style={{ backgroundColor: '#0a0b1e' }}>
      <Text className="text-lg font-sharetech text-white mb-2">Something went wrong</Text>
      <Text className="text-sm font-sharetech text-gray-400 text-center mb-6" numberOfLines={4}>
        {error?.message || 'An unexpected error occurred.'}
      </Text>
      <TouchableOpacity
        onPress={reset}
        className="bg-tics-amber/35 border border-tics-amber/20 rounded-full px-8 py-4"
      >
        <Text className="text-white font-sharetech">Try Again</Text>
      </TouchableOpacity>
    </View>
  );
}

const renderScreenLayout = ({ children }: { children: React.ReactElement }) => (
  <View style={{ flex: 1 }}>
    <AppBackgroundLayer />
    {children}
  </View>
);

const ROOT_STACK_OPTIONS = {
  headerShown: false,
  contentStyle: { backgroundColor: 'transparent' },
  animation: 'none' as const,
};

/**
 * Isolated Firestore & presence listener orchestrator.
 * Kept in its own memoized component so live trips/location store updates
 * never trigger re-renders of the navigation Stack or global overlays.
 */
const RootListeners = memo(function RootListeners() {
  const uid = useAuthStore((s) => s.token);

  // Trip store
  const startTripsListener = useTripStore((s) => s.startTripsListener);
  const stopTripsListener = useTripStore((s) => s.stopTripsListener);
  const trips = useTripStore((s) => s.trips);

  // Per-trip stores
  const startAlertsListener = useAlertStore((s) => s.startAlertsListener);
  const stopAlertsListener = useAlertStore((s) => s.stopAlertsListener);
  const startUserAlertsListener = useAlertStore((s) => s.startUserAlertsListener);
  const stopUserAlertsListener = useAlertStore((s) => s.stopUserAlertsListener);
  const startRecsListener = useRecommendationStore((s) => s.startRecommendationsListener);
  const stopRecsListener = useRecommendationStore((s) => s.stopRecommendationsListener);
  const startWeather = useWeatherStore((s) => s.startWeatherListener);
  const stopWeather = useWeatherStore((s) => s.stopWeatherListener);
  const startFlight = useFlightMonitoringStore((s) => s.startFlightMonitoringListener);
  const stopFlight = useFlightMonitoringStore((s) => s.stopFlightMonitoringListener);
  const stopMobility = useMobilityStore((s) => s.stopMobilityListener);
  const stopTransport = useTransportStore((s) => s.stopListener);

  // User-level stores
  const startUserDoc = useUserDocStore((s) => s.startUserDocListener);
  const stopUserDoc = useUserDocStore((s) => s.stopUserDocListener);
  const startSaved = useSaveStore((s) => s.startListener);
  const stopSaved = useSaveStore((s) => s.stopListener);
  const startNotifications = useNotificationStore((s) => s.startNotificationsListener);
  const stopNotifications = useNotificationStore((s) => s.stopNotificationsListener);
  const loadRatings = useRatingStore((s) => s.loadRatings);

  // Live map: presence (RTDB) + foreground location (Firestore)
  const sharingEnabled = useLocationSharingStore((s) => s.enabled);
  const sharingOwnerUid = useLocationSharingStore((s) => s.ownerUid);
  const sharingHydrated = useLocationSharingStore((s) => s.hydrated);
  const hydrateSharing = useLocationSharingStore((s) => s.hydrate);
  const sharingForThisUser =
    !!uid && sharingHydrated && sharingEnabled && sharingOwnerUid === uid;

  // Track which tripIds have active per-trip listeners
  const activeTripListeners = useRef<Set<string>>(new Set());

  usePushNotifications();
  useLiveSurfaces();

  useEffect(() => { void hydrateSharing(uid); }, [hydrateSharing, uid]);

  // Presence is independent of location permission and sharing preference.
  useEffect(() => {
    if (!uid) return;
    return startPresence(uid);
  }, [uid]);

  // Foreground-only location publishing, gated by this account's preference.
  useEffect(() => {
    if (!uid || !sharingForThisUser) return;
    return startForegroundLocationBroadcast(uid);
  }, [uid, sharingForThisUser]);

  // Safety net: never leave a presence node behind on sign-out.
  useEffect(() => {
    if (uid) return;
    void stopPresence({ removeNode: true });
  }, [uid]);

  // Auth-level listeners (start/stop on uid change)
  useEffect(() => {
    if (!uid) {
      safeListener('stopTripsListener', stopTripsListener);
      safeListener('stopUserAlertsListener', stopUserAlertsListener);
      safeListener('stopUserDoc', stopUserDoc);
      safeListener('stopSaved', stopSaved);
      safeListener('stopNotifications', stopNotifications);
      activeTripListeners.current.forEach((id) => {
        safeListener(`stopAlertsListener(${id})`, () => stopAlertsListener(id));
        safeListener(`stopRecsListener(${id})`, () => stopRecsListener(id));
        safeListener(`stopWeather(${id})`, () => stopWeather(id));
        safeListener(`stopFlight(${id})`, () => stopFlight(id));
        safeListener(`stopMobility(${id})`, () => stopMobility(id));
        safeListener(`stopTransport(${id})`, () => stopTransport(id));
      });
      activeTripListeners.current.clear();
      return;
    }

    safeListener('startTripsListener', () => startTripsListener(uid));
    safeListener('startUserAlertsListener', () => startUserAlertsListener(uid));
    safeListener('startUserDoc', () => startUserDoc(uid));
    safeListener('startSaved', () => startSaved(uid));
    safeListener('startNotifications', () => startNotifications(uid));
    loadRatings(uid).catch(() => { });

    return () => {
      safeListener('stopTripsListener', stopTripsListener);
      safeListener('stopUserAlertsListener', stopUserAlertsListener);
      safeListener('stopUserDoc', stopUserDoc);
      safeListener('stopSaved', stopSaved);
      safeListener('stopNotifications', stopNotifications);
    };
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Per-trip listeners — subscribe only to active/upcoming trips (avoid wasting
   * Firestore reads on completed/cancelled trips).
   */
  useEffect(() => {
    if (!uid) return;

    const monitoredIds = new Set(trips.filter((t) => isTripActive(t)).map((t) => t.id));

    monitoredIds.forEach((id) => {
      if (!activeTripListeners.current.has(id)) {
        safeListener(`startAlertsListener(${id})`, () => startAlertsListener(uid, id));
        safeListener(`startRecsListener(${id})`, () => startRecsListener(uid, id));
        safeListener(`startWeather(${id})`, () => startWeather(id));
        safeListener(`startFlight(${id})`, () => startFlight(id));
        activeTripListeners.current.add(id);
      }
    });

    activeTripListeners.current.forEach((id) => {
      if (!monitoredIds.has(id)) {
        safeListener(`stopAlertsListener(${id})`, () => stopAlertsListener(id));
        safeListener(`stopRecsListener(${id})`, () => stopRecsListener(id));
        safeListener(`stopWeather(${id})`, () => stopWeather(id));
        safeListener(`stopFlight(${id})`, () => stopFlight(id));
        safeListener(`stopMobility(${id})`, () => stopMobility(id));
        safeListener(`stopTransport(${id})`, () => stopTransport(id));
        activeTripListeners.current.delete(id);
      }
    });
  }, [trips, uid]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
});

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    ShareTech_400Regular,
    Syne_700Bold,
    Syne_800ExtraBold,
  });

  const hydrate = useAuthStore((s) => s.hydrate);
  const hydrated = useAuthStore((s) => s.hydrated);
  const appHydrate = useAppStore((s) => s.hydrate);
  const appHydrated = useAppStore((s) => s.hydrated);

  // Hydrate on mount
  useEffect(() => { hydrate(); }, [hydrate]);
  useEffect(() => { appHydrate(); }, [appHydrate]);

  // Hide navigation bar on android for immersive mode
  useEffect(() => {
    if (Platform.OS !== "android") return;

    async function enableImmersiveMode() {
      try {
        await NavigationBar.setVisibilityAsync("hidden");
        await NavigationBar.setBehaviorAsync("overlay-swipe");
        await NavigationBar.setBackgroundColorAsync("#00000000");
      } catch {
        // Ignore on unsupported Android versions
      }
    }

    enableImmersiveMode();
  }, []);

  // Safety net – force hydration to complete after 15 seconds no matter what.
  useEffect(() => {
    const t = setTimeout(() => {
      if (!hydrated || !appHydrated) {
        if (!hydrated) useAuthStore.setState({ hydrated: true });
        if (!appHydrated) useAppStore.setState({ hydrated: true });
      }
    }, 15_000);
    return () => clearTimeout(t);
  }, [hydrated, appHydrated]);

  const appReady = Boolean(fontsLoaded && hydrated && appHydrated);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <AppBackgroundLayer />
      <RootListeners />
      {appReady ? (
        <QueryClientProvider client={queryClient}>
        <ThemeProvider value={darkNavTheme}>
          <StageProvider>
            <Stack
              screenLayout={renderScreenLayout}
              screenOptions={ROOT_STACK_OPTIONS}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="onboarding/splash" options={{ animation: 'fade' }} />
              <Stack.Screen name="onboarding/intro" options={{ animation: 'fade' }} />
              <Stack.Screen name="onboarding/monitoring" options={{ animation: 'fade' }} />
              <Stack.Screen name="onboarding/recommendations" options={{ animation: 'fade' }} />
              <Stack.Screen name="onboarding/coordination" options={{ animation: 'fade' }} />
              <Stack.Screen name="auth/login" options={{ animation: 'fade' }} />
              <Stack.Screen name="auth/register" options={{ animation: 'fade' }} />
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="dashboard" />
              <Stack.Screen name="trip-input" />
              <Stack.Screen name="trips/[id]/index" />
              <Stack.Screen name="trips/[id]/map" />
              <Stack.Screen name="trip/email-sync" />
              <Stack.Screen name="trip/booking-import" />
              <Stack.Screen name="saved" />
              <Stack.Screen name="last-mile/[tripId]" />
              <Stack.Screen name="last-mile/tracking" />
              <Stack.Screen name="last-mile/operator-details" />
              <Stack.Screen name="last-mile/destination-select" />
              <Stack.Screen name="last-mile/ride-complete" />
              <Stack.Screen name="operator/select" />
              <Stack.Screen name="operator/discover" />
              <Stack.Screen name="operator/recovery-trip/[tripId]" />
              <Stack.Screen name="explore" />
              <Stack.Screen name="explore/search" />
              <Stack.Screen name="explore/category/[id]" />
              <Stack.Screen name="explore/destination/[id]" />
              <Stack.Screen name="explore/event/[id]" />
              <Stack.Screen name="explore/nearby" />
              <Stack.Screen name="explore/weekend-escapes" />
              <Stack.Screen name="explore/events" />
              <Stack.Screen name="explore/discovery" />
              <Stack.Screen
                name="wrapped/index"
                options={{ presentation: 'fullScreenModal', animation: 'fade' }}
              />
              <Stack.Screen
                name="wrapped/[year]"
                options={{ presentation: 'fullScreenModal', animation: 'fade' }}
              />
            </Stack>
          </StageProvider>
          <StatusBar hidden />
          {/* Global AI Hub elements */}
          <AIHubTab />
          <AIHubBottomSheet />
          {/* Global masked-reveal toast notifications */}
          <ToastHost />
          {/* Global bottom-sheet alerts */}
          <GlobalAlertHost />
        </ThemeProvider>
        </QueryClientProvider>
      ) : null}

      {/* Full-screen airplane wing launch screen shown on every app open, fading smoothly into app contents */}
      <AppOpenSplashOverlay ready={appReady} />
    </GestureHandlerRootView>
  );
}
