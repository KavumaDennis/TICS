import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  FadeInDown,
  FadeOutUp,
  interpolate,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '@/src/motion/haptics';
import type { LiveJourneySnapshot, LiveJourneyStatusTone } from '@/src/services/WidgetBridge';

type Props = {
  snapshot: LiveJourneySnapshot;
  bannerEnabled: boolean;
  sendingKind: 'disruption' | 'pickup' | 'live' | null;
  onSendTest: (kind: 'disruption' | 'pickup' | 'live') => void;
};

function toneColors(tone: LiveJourneyStatusTone): { text: string; bg: string; border: string } {
  switch (tone) {
    case 'on_time':
      return { text: '#34D399', bg: 'rgba(52,211,153,0.16)', border: 'rgba(52,211,153,0.42)' };
    case 'delayed':
      return { text: '#FBBF24', bg: 'rgba(245,158,11,0.16)', border: 'rgba(245,158,11,0.42)' };
    case 'at_risk':
      return { text: '#F87171', bg: 'rgba(239,68,68,0.16)', border: 'rgba(239,68,68,0.42)' };
    case 'airborne':
    case 'boarding':
      return { text: '#38BDF8', bg: 'rgba(56,189,248,0.16)', border: 'rgba(56,189,248,0.42)' };
    default:
      return { text: '#CBD5E1', bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.34)' };
  }
}

function PulsingBeacon({ color }: { color: string }) {
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, { duration: 1700, easing: Easing.out(Easing.cubic) }),
      -1,
      false,
    );
  }, [pulse]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(pulse.value, [0, 1], [1, 2.6]) }],
    opacity: interpolate(pulse.value, [0, 0.7, 1], [0.7, 0.2, 0]),
  }));

  return (
    <View className="items-center justify-center" style={{ width: 16, height: 16 }}>
      <Animated.View
        className="absolute rounded-full"
        style={[{ width: 6, height: 6, backgroundColor: color }, ringStyle]}
      />
      <View className="rounded-full" style={{ width: 6, height: 6, backgroundColor: color }} />
    </View>
  );
}

export function LockScreenPreviewCard({
  snapshot,
  bannerEnabled,
  sendingKind,
  onSendTest,
}: Props) {
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
  );
  const dateLabel = new Date().toLocaleDateString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  useEffect(() => {
    const id = setInterval(() => {
      setClock(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
      );
    }, 15_000);
    return () => clearInterval(id);
  }, []);

  const palette = toneColors(snapshot.hasActiveTrip ? snapshot.statusTone : 'on_time');
  const routeFrom = snapshot.hasActiveTrip ? snapshot.fromCode : 'EBB';
  const routeTo = snapshot.hasActiveTrip ? snapshot.toCode : 'JRO';
  const flightLabel = snapshot.hasActiveTrip ? snapshot.flightNumber : 'UA 256';
  const statusLabel = snapshot.hasActiveTrip ? snapshot.statusLabel : 'ON TIME';
  const gateLabel = snapshot.hasActiveTrip ? snapshot.gate : 'Gate B4';
  const weatherLabel = snapshot.hasActiveTrip ? snapshot.weatherSummary : '24°C Clear';

  return (
    <Animated.View
      layout={LinearTransition.springify().damping(18).stiffness(160)}
      className="overflow-hidden rounded-[28px] border border-blue-400/20"
    >
      <LinearGradient
        colors={['#070918', '#0E1736', '#0A0D24']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        className="px-4 pb-4 pt-5"
      >
        {/* Lock-screen status + clock header */}
        <View className="items-center">
          <View className="mb-1.5 flex-row items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-0.5">
            <Ionicons name="lock-closed" size={10} color="#93C5FD" />
            <Text className="font-sharetech text-[10px] tracking-[1.6px] text-sky-200/80">
              LOCK SCREEN PREVIEW
            </Text>
          </View>
          <Text
            className="text-[36px] tracking-wider text-tics-text"
            style={{ fontFamily: 'Syne_800ExtraBold', lineHeight: 42 }}
          >
            {clock}
          </Text>
          <Text className="font-sharetech text-[11px] tracking-wide text-slate-400">
            {dateLabel}
          </Text>
        </View>

        {/* Live Ongoing Journey Notification Card */}
        <View className="mt-4 gap-2.5">
          {bannerEnabled ? (
            <Animated.View
              entering={FadeInDown.duration(320).springify()}
              exiting={FadeOutUp.duration(220)}
              className="rounded-2xl border border-blue-400/25 bg-[#111936]/95 px-3.5 py-3"
            >
              <View className="flex-row items-center justify-between">
                <View className="flex-row items-center gap-1.5">
                  <PulsingBeacon color={palette.text} />
                  <Text className="font-sharetech text-[10px] tracking-[1.4px] text-sky-200">
                    TICS · LIVE JOURNEY
                  </Text>
                </View>
                <View
                  className="rounded-full border px-2 py-0.5"
                  style={{ backgroundColor: palette.bg, borderColor: palette.border }}
                >
                  <Text
                    className="font-sharetech text-[9.5px] tracking-wider"
                    style={{ color: palette.text }}
                  >
                    {statusLabel}
                  </Text>
                </View>
              </View>

              <View className="mt-2 flex-row items-center justify-between">
                <Text
                  className="text-[17px] tracking-wide text-tics-text"
                  style={{ fontFamily: 'Syne_800ExtraBold' }}
                >
                  {routeFrom} ✈ {routeTo}
                </Text>
                <Text className="font-sharetech text-[11.5px] text-sky-300">
                  {flightLabel} · {gateLabel}
                </Text>
              </View>

              <Text
                className="mt-1 font-sharetech text-[11.5px] text-slate-300/85"
                numberOfLines={1}
              >
                {weatherLabel} · {snapshot.hasActiveTrip ? snapshot.lastMileLabel : 'Pickup Ready'}
              </Text>
            </Animated.View>
          ) : (
            <Animated.View
              entering={FadeInDown.duration(240)}
              exiting={FadeOutUp.duration(200)}
              className="items-center rounded-2xl border border-dashed border-white/15 bg-white/[0.03] px-4 py-3.5"
            >
              <Text className="font-sharetech text-[11.5px] text-slate-400">
                Live Journey banner paused · Enable below to pin to lock screen
              </Text>
            </Animated.View>
          )}

          {/* Stacked High-Priority Alert Notification */}
          <Animated.View
            entering={FadeInDown.delay(90).duration(340).springify()}
            className="flex-row items-center gap-3 rounded-2xl border border-white/10 bg-[#0F152D]/90 px-3.5 py-2.5"
          >
            <View className="h-8 w-8 items-center justify-center rounded-full bg-tics-amber/35 border border-blue-400/30">
              <Ionicons name="notifications" size={15} color="#60A5FA" />
            </View>
            <View className="flex-1">
              <View className="flex-row items-center justify-between">
                <Text className="font-sharetech text-[12px] text-tics-text" numberOfLines={1}>
                  {snapshot.topAlertTitle ?? `${flightLabel} · Gate & Transfer Synced`}
                </Text>
                <Text className="font-sharetech text-[10px] text-slate-400">now</Text>
              </View>
              <Text className="mt-0.5 font-sharetech text-[11px] text-slate-400" numberOfLines={1}>
                {routeFrom} → {routeTo} · Public lock-screen visibility active
              </Text>
            </View>
          </Animated.View>
        </View>

        {/* Tactile Test-Alert Trigger Bar */}
        <View className="mt-4 border-t border-white/10 pt-3.5">
          <Text className="mb-2 font-sharetech text-[10.5px] tracking-[1.2px] text-slate-400">
            SEND REAL LOCK-SCREEN TEST
          </Text>
          <View className="flex-row gap-2">
            {(
              [
                { id: 'live', label: 'Live Status', icon: 'airplane-outline', accent: '#38BDF8' },
                { id: 'disruption', label: 'Disruption', icon: 'warning-outline', accent: '#F87171' },
                { id: 'pickup', label: 'Pickup', icon: 'car-sport-outline', accent: '#34D399' },
              ] as const
            ).map((item) => {
              const busy = sendingKind === item.id;
              return (
                <Pressable
                  key={item.id}
                  disabled={sendingKind !== null}
                  onPress={() => {
                    haptics.medium();
                    onSendTest(item.id);
                  }}
                  className="flex-1 flex-row items-center justify-center gap-1.5 rounded-full border border-white/15 bg-tics-amber/25 py-2 active:opacity-75"
                  style={busy ? { opacity: 0.6 } : undefined}
                >
                  <Ionicons name={item.icon} size={13} color={item.accent} />
                  <Text className="font-sharetech text-[11px] text-tics-text">
                    {busy ? 'Sending…' : item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </LinearGradient>
    </Animated.View>
  );
}
