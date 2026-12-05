import { Ionicons } from '@expo/vector-icons';
import { AppState, Linking, Platform, Pressable, ScrollView, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import Animated, {
  FadeIn,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import { SafeText } from '@/src/components/responsive/SafeText';
import { toast } from '@/src/components/ui/ToastProvider';
import { LockScreenPreviewCard } from '@/src/components/notifications/LockScreenPreviewCard';
import { HomeWidgetPreviewCard } from '@/src/components/notifications/HomeWidgetPreviewCard';
import { haptics } from '@/src/motion/haptics';
import {
  getNotificationPermissionStatus,
  requestNotificationPermission,
} from '@/src/hooks/usePushNotifications';
import {
  buildLiveJourneySnapshot,
  sendTestLockScreenNotification,
  syncLockScreenJourneyNotification,
} from '@/src/services/LiveSurfaceService';
import { WidgetBridge } from '@/src/services/WidgetBridge';
import { useAlertStore } from '@/src/store/alertStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useTripStore } from '@/src/store/tripStore';
import { useUserDocStore } from '@/src/store/userDocStore';
import { useWeatherStore } from '@/src/store/weatherStore';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

type NotificationKey =
  | 'tripUpdates'
  | 'disruptionAlerts'
  | 'emailDigest'
  | 'lockScreenBanner'
  | 'homeWidgetSync';

type NotificationPrefs = {
  tripUpdates: boolean;
  disruptionAlerts: boolean;
  emailDigest: boolean;
  lockScreenBanner: boolean;
  homeWidgetSync: boolean;
};

const DEFAULTS: NotificationPrefs = {
  tripUpdates: true,
  disruptionAlerts: true,
  emailDigest: false,
  lockScreenBanner: true,
  homeWidgetSync: true,
};

type SurfaceTab = 'lockscreen' | 'widget';

export default function NotificationsSettingsScreen() {
  const router = useRouter();
  const uid = useAuthStore((s) => s.token);
  const userDoc = useUserDocStore((s) => s.doc);
  const trips = useTripStore((s) => s.trips);
  const flightByTripId = useFlightMonitoringStore((s) => s.byTripId);
  const weatherByTripId = useWeatherStore((s) => s.byTripId);
  const alertsByTripId = useAlertStore((s) => s.alertsByTripId);
  const userAlerts = useAlertStore((s) => s.userAlerts);

  const [prefs, setPrefs] = useState<NotificationPrefs>(DEFAULTS);
  const prefsRef = useRef<NotificationPrefs>(DEFAULTS);

  const [activeTab, setActiveTab] = useState<SurfaceTab>('lockscreen');
  const [segmentWidth, setSegmentWidth] = useState(0);
  const tabIndex = useSharedValue(0);

  const [permStatus, setPermStatus] = useState<'granted' | 'denied' | 'undetermined' | 'unsupported'>('undetermined');
  const [sendingKind, setSendingKind] = useState<'disruption' | 'pickup' | 'live' | null>(null);
  const [canPinWidget, setCanPinWidget] = useState(false);
  const [pinningWidget, setPinningWidget] = useState(false);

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

  const refreshSystemStatus = useCallback(async () => {
    const [status, pinnable] = await Promise.all([
      getNotificationPermissionStatus(),
      WidgetBridge.canPin(),
    ]);
    setPermStatus(status);
    setCanPinWidget(pinnable);
  }, []);

  useEffect(() => {
    void refreshSystemStatus();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshSystemStatus();
    });
    return () => sub.remove();
  }, [refreshSystemStatus]);

  useEffect(() => {
    const stored = userDoc?.notificationPreferences ?? {};
    const hydrated: NotificationPrefs = {
      tripUpdates: stored.tripUpdates ?? DEFAULTS.tripUpdates,
      disruptionAlerts: stored.disruptionAlerts ?? DEFAULTS.disruptionAlerts,
      emailDigest: stored.emailDigest ?? DEFAULTS.emailDigest,
      lockScreenBanner: stored.lockScreenBanner ?? DEFAULTS.lockScreenBanner,
      homeWidgetSync: stored.homeWidgetSync ?? DEFAULTS.homeWidgetSync,
    };
    prefsRef.current = hydrated;
    setPrefs(hydrated);
  }, [userDoc]);

  const switchTab = (next: SurfaceTab) => {
    if (next === activeTab) return;
    haptics.selection();
    setActiveTab(next);
    tabIndex.value = withSpring(next === 'lockscreen' ? 0 : 1, {
      damping: 18,
      stiffness: 220,
    });
  };

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tabIndex.value * (segmentWidth / 2) }],
  }));

  async function handleEnablePermission() {
    haptics.medium();
    if (permStatus === 'denied') {
      await Linking.openSettings().catch(() => {});
      return;
    }
    const nextStatus = await requestNotificationPermission();
    setPermStatus(nextStatus);
    if (nextStatus === 'granted') {
      toast.success('Lock-screen notifications enabled.');
      void syncLockScreenJourneyNotification(snapshot, prefsRef.current.lockScreenBanner);
    } else if (nextStatus === 'denied') {
      toast.error('Notifications blocked. Enable them in device settings.');
    }
  }

  async function handleSendTest(kind: 'disruption' | 'pickup' | 'live') {
    setSendingKind(kind);
    try {
      const res = await sendTestLockScreenNotification(kind, snapshot);
      if (res.ok) {
        toast.success('Test alert sent — check your notification shade or lock screen.');
        void refreshSystemStatus();
      } else {
        toast.error(res.reason ?? 'Could not send test notification.');
      }
    } finally {
      setSendingKind(null);
    }
  }

  async function handlePinWidget() {
    if (Platform.OS !== 'android') {
      toast.info('Native home-screen widgets are available on Android devices.');
      return;
    }
    setPinningWidget(true);
    try {
      await WidgetBridge.update(snapshot);
      const requested = await WidgetBridge.requestPin();
      if (requested) {
        toast.success('Confirm on your launcher to pin the TICS Live Journey widget.');
      } else {
        toast.info('Long-press your Android home screen → Widgets → TICS Live Journey.');
      }
    } finally {
      setPinningWidget(false);
    }
  }

  /**
   * Doherty Threshold (Principle 10): instant per-key optimistic toggle without
   * locking sibling switches, paired with exact per-key rollback + error toast.
   */
  async function updatePref(key: NotificationKey, value: boolean) {
    if (!uid) return;
    haptics.selection();
    const prevValue = prefsRef.current[key];
    const next = { ...prefsRef.current, [key]: value };
    prefsRef.current = next;
    setPrefs(next);

    // Immediately reflect surface toggles on the OS
    if (key === 'lockScreenBanner') {
      void syncLockScreenJourneyNotification(snapshot, value);
    } else if (key === 'homeWidgetSync') {
      if (value) {
        void WidgetBridge.update(snapshot);
      } else {
        void WidgetBridge.clear();
      }
    }

    try {
      await updateDoc(doc(getFirebaseFirestore(), 'users', uid), {
        [`notificationPreferences.${key}`]: value,
        updatedAt: serverTimestamp(),
      });
    } catch (e: any) {
      const reverted = { ...prefsRef.current, [key]: prevValue };
      prefsRef.current = reverted;
      setPrefs(reverted);
      toast.error(e?.message ?? 'Could not save notification preference. Restored.');
    }
  }

  const isGranted = permStatus === 'granted';

  return (
    <ScreenBackground variant="blue">
      <View className="flex-1 p-1">
        {/* Top Navigation Pill */}
        <View className="flex-row items-center justify-between bg-tics-amber/25 border border-tics-amber/10 rounded-full p-2 gap-2">
          <Pressable
            onPress={() => {
              haptics.light();
              router.back();
            }}
            style={{ height: 46, width: 46 }}
            className="items-center justify-center bg-tics-amber/35 border border-tics-amber/20 rounded-full"
          >
            <Ionicons name="chevron-back" size={22} color="#f8fafc" />
          </Pressable>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[17px] text-white">
            Notifications & Widgets
          </SafeText>
          <Pressable
            onPress={handleEnablePermission}
            className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5"
            style={{
              backgroundColor: isGranted ? 'rgba(52,211,153,0.16)' : 'rgba(239,68,68,0.16)',
              borderColor: isGranted ? 'rgba(52,211,153,0.45)' : 'rgba(239,68,68,0.45)',
            }}
          >
            <View
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: isGranted ? '#34D399' : '#F87171' }}
            />
            <SafeText
              style={{
                fontFamily: 'ShareTech_400Regular',
                color: isGranted ? '#6EE7B7' : '#FCA5A5',
              }}
              className="text-[10.5px] tracking-wider"
            >
              {isGranted ? 'ACTIVE' : 'ENABLE'}
            </SafeText>
          </Pressable>
        </View>

        <ScrollView
          className="mt-5"
          contentContainerClassName="gap-4 pb-28"
          bounces
          overScrollMode="always"
          showsVerticalScrollIndicator={false}
        >
          {/* Lock Screen & Home Widget Studio */}
          <Card className="py-5 px-3">
            <View className="flex-row items-center justify-between">
              <View>
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="text-[11px] tracking-[1.6px] text-sky-300"
                >
                  LIVE SURFACES
                </SafeText>
                <SafeText
                  style={{ fontFamily: 'Syne_800ExtraBold' }}
                  className="mt-0.5 text-[18px] text-white"
                >
                  Lock Screen & Widget
                </SafeText>
              </View>
              <View className="rounded-full border border-blue-400/30 bg-tics-amber/30 px-2.5 py-1">
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className="text-[10px] tracking-wider text-sky-200"
                >
                  {snapshot.hasActiveTrip ? `${snapshot.fromCode} → ${snapshot.toCode}` : 'STANDBY'}
                </SafeText>
              </View>
            </View>

            {/* Animated Segmented Switcher */}
            <View
              onLayout={(e) => setSegmentWidth(e.nativeEvent.layout.width - 8)}
              className="mt-4 flex-row rounded-full border border-white/10 bg-[#0A0D24] p-1"
            >
              {segmentWidth > 0 && (
                <Animated.View
                  style={[
                    {
                      position: 'absolute',
                      top: 4,
                      left: 4,
                      bottom: 4,
                      width: segmentWidth / 2,
                      borderRadius: 999,
                      backgroundColor: 'rgba(30,86,205,0.55)',
                      borderWidth: 1,
                      borderColor: 'rgba(96,165,250,0.45)',
                    },
                    indicatorStyle,
                  ]}
                />
              )}
              <Pressable
                onPress={() => switchTab('lockscreen')}
                className="flex-1 flex-row items-center justify-center gap-1.5 py-2.5"
              >
                <Ionicons
                  name="phone-portrait-outline"
                  size={14}
                  color={activeTab === 'lockscreen' ? '#F8FAFC' : '#94A3B8'}
                />
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className={`text-[12.5px] ${activeTab === 'lockscreen' ? 'text-white' : 'text-slate-400'}`}
                >
                  Lock Screen
                </SafeText>
              </Pressable>
              <Pressable
                onPress={() => switchTab('widget')}
                className="flex-1 flex-row items-center justify-center gap-1.5 py-2.5"
              >
                <Ionicons
                  name="grid-outline"
                  size={14}
                  color={activeTab === 'widget' ? '#F8FAFC' : '#94A3B8'}
                />
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className={`text-[12.5px] ${activeTab === 'widget' ? 'text-white' : 'text-slate-400'}`}
                >
                  Home Widget
                </SafeText>
              </Pressable>
            </View>

            {/* Interactive Preview Stage */}
            <Animated.View
              layout={LinearTransition.springify().damping(18).stiffness(160)}
              entering={FadeIn.duration(220)}
              className="mt-4"
            >
              {activeTab === 'lockscreen' ? (
                <LockScreenPreviewCard
                  snapshot={snapshot}
                  bannerEnabled={prefs.lockScreenBanner}
                  sendingKind={sendingKind}
                  onSendTest={handleSendTest}
                />
              ) : (
                <HomeWidgetPreviewCard
                  snapshot={snapshot}
                  syncEnabled={prefs.homeWidgetSync}
                  canPin={canPinWidget}
                  pinning={pinningWidget}
                  onPinWidget={handlePinWidget}
                />
              )}
            </Animated.View>

            {/* Surface Toggles */}
            <View className="mt-5 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
                  Live Journey Lock-Screen Banner
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-400">
                  Silent ongoing flight, gate & weather status on lock screen
                </SafeText>
              </View>
              <Switch
                value={prefs.lockScreenBanner}
                onValueChange={(v) => updatePref('lockScreenBanner', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>

            <View className="mt-4 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
                  Home-Screen Widget Auto-Sync
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-400">
                  Keep your pinned Android widget synced with live telemetry
                </SafeText>
              </View>
              <Switch
                value={prefs.homeWidgetSync}
                onValueChange={(v) => updatePref('homeWidgetSync', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>
          </Card>

          {/* Push Notification Channels */}
          <Card className="py-5 px-3">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
              Alert Channels
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1.5 text-[12px] leading-5 text-slate-400">
              High-priority alerts display publicly on your lock screen and apply across every signed-in device.
            </SafeText>

            <View className="mt-5 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
                  Trip updates
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-400">
                  Departures, arrivals, timeline & pickup changes
                </SafeText>
              </View>
              <Switch
                value={prefs.tripUpdates}
                onValueChange={(v) => updatePref('tripUpdates', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>

            <View className="mt-4 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
                  Disruption alerts
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-400">
                  Delays, cancellations, gate moves & weather fronts
                </SafeText>
              </View>
              <Switch
                value={prefs.disruptionAlerts}
                onValueChange={(v) => updatePref('disruptionAlerts', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>

            <View className="mt-4 flex-row items-center justify-between border-t border-white/10 pt-4">
              <View className="flex-1 pr-4">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
                  Weekly digest email
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-[12px] text-slate-400">
                  Summary of trips & recommendations
                </SafeText>
              </View>
              <Switch
                value={prefs.emailDigest}
                onValueChange={(v) => updatePref('emailDigest', v)}
                trackColor={{ false: '#334155', true: '#2563eb' }}
              />
            </View>
          </Card>

          {/* Driver Program */}
          <Card className="py-5 px-3">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
              Driver Program
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-[12px] leading-5 text-slate-400">
              {userDoc?.isDriver
                ? 'Your driver account is active. Switch to Driver Mode to manage pickups, share live GPS, verify PINs, and chat with travelers.'
                : 'Drive with TICS operators directly from this app — receive pickup assignments, send arrival alerts, verify 4-digit PINs, and message travelers.'}
            </SafeText>
            <Pressable
              onPress={() => {
                haptics.medium();
                router.push((userDoc?.isDriver ? '/driver' : '/driver/onboarding') as any);
              }}
              className="mt-4 flex-row items-center justify-between rounded-full border border-tics-amber/35 bg-tics-amber/25 px-5 py-4 active:opacity-80"
            >
              <View className="flex-row items-center gap-3">
                <Ionicons name="car-sport" size={20} color="#F8FAFC" />
                <View>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[14px] text-white">
                    {userDoc?.isDriver ? 'Open Driver Mode' : 'Want to be a Driver?'}
                  </SafeText>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-0.5 text-[11px] text-slate-300">
                    {userDoc?.isDriver
                      ? `${userDoc.driverProfile?.vehicle || 'Driver Dashboard'} · ${userDoc.driverProfile?.plateNumber || 'Ready'}`
                      : 'Create your driver account in 1 minute'}
                  </SafeText>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#F8FAFC" />
            </Pressable>
          </Card>
        </ScrollView>
      </View>
    </ScreenBackground>
  );
}
