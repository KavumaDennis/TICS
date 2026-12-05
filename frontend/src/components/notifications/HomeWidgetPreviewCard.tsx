import React, { useEffect } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  FadeIn,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '@/src/motion/haptics';
import type { LiveJourneySnapshot, LiveJourneyStatusTone } from '@/src/services/WidgetBridge';

type Props = {
  snapshot: LiveJourneySnapshot;
  syncEnabled: boolean;
  canPin: boolean;
  pinning: boolean;
  onPinWidget: () => void;
};

function toneColors(tone: LiveJourneyStatusTone): { text: string; bg: string; border: string } {
  switch (tone) {
    case 'on_time':
      return { text: '#34D399', bg: 'rgba(52,211,153,0.16)', border: 'rgba(52,211,153,0.45)' };
    case 'delayed':
      return { text: '#FBBF24', bg: 'rgba(245,158,11,0.16)', border: 'rgba(245,158,11,0.45)' };
    case 'at_risk':
      return { text: '#F87171', bg: 'rgba(239,68,68,0.16)', border: 'rgba(239,68,68,0.45)' };
    case 'airborne':
    case 'boarding':
      return { text: '#38BDF8', bg: 'rgba(56,189,248,0.16)', border: 'rgba(56,189,248,0.45)' };
    default:
      return { text: '#CBD5E1', bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.34)' };
  }
}

export function HomeWidgetPreviewCard({
  snapshot,
  syncEnabled,
  canPin,
  pinning,
  onPinWidget,
}: Props) {
  const pulse = useSharedValue(0);
  const progress = useSharedValue(snapshot.hasActiveTrip ? Math.max(12, snapshot.progressPercent) : 48);
  const ctaScale = useSharedValue(1);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, { duration: 1800, easing: Easing.out(Easing.cubic) }),
      -1,
      false,
    );
  }, [pulse]);

  useEffect(() => {
    const target = snapshot.hasActiveTrip ? Math.max(12, snapshot.progressPercent) : 48;
    progress.value = withSpring(target, { damping: 16, stiffness: 110 });
  }, [snapshot.hasActiveTrip, snapshot.progressPercent, progress]);

  const pulseRingStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(pulse.value, [0, 1], [1, 2.5]) }],
    opacity: interpolate(pulse.value, [0, 0.7, 1], [0.7, 0.2, 0]),
  }));

  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.round(progress.value)}%` as `${number}%`,
  }));

  const ctaAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: ctaScale.value }],
  }));

  const isLive = snapshot.hasActiveTrip;
  const palette = toneColors(isLive ? snapshot.statusTone : 'on_time');
  const fromCode = isLive ? snapshot.fromCode : 'EBB';
  const fromCity = isLive ? snapshot.fromCity : 'Entebbe';
  const toCode = isLive ? snapshot.toCode : 'JRO';
  const toCity = isLive ? snapshot.toCity : 'Kilimanjaro';
  const flightMeta = isLive ? snapshot.flightNumber : 'UA 256';
  const depTime = isLive ? snapshot.departureLabel : '14:35';
  const gate = isLive ? snapshot.gate : 'Gate B4';
  const weather = isLive ? snapshot.weatherSummary : '24°C Clear';
  const statusPill = isLive
    ? snapshot.alertCount > 0
      ? `${snapshot.alertCount} Alert${snapshot.alertCount > 1 ? 's' : ''}`
      : snapshot.lastMileLabel
    : 'Pickup Ready';

  return (
    <Animated.View entering={FadeIn.duration(260)} className="gap-3.5">
      {/* 1:1 Home-Screen Widget Mirror */}
      <View className="overflow-hidden rounded-[26px] border border-blue-400/25 shadow-lg">
        <LinearGradient
          colors={['#0A0B1E', '#10183A', '#0D1028']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          className="px-4 py-4"
        >
          {/* Header Row */}
          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center gap-1.5">
              <View className="items-center justify-center" style={{ width: 14, height: 14 }}>
                <Animated.View
                  className="absolute rounded-full"
                  style={[
                    { width: 6, height: 6, backgroundColor: syncEnabled ? palette.text : '#64748B' },
                    pulseRingStyle,
                  ]}
                />
                <View
                  className="rounded-full"
                  style={{
                    width: 6,
                    height: 6,
                    backgroundColor: syncEnabled ? palette.text : '#64748B',
                  }}
                />
              </View>
              <Text className="font-sharetech text-[10px] tracking-[1.6px] text-blue-300">
                {isLive ? 'TICS · LIVE JOURNEY' : 'TICS · WIDGET PREVIEW'}
              </Text>
            </View>

            <View
              className="rounded-full border px-2.5 py-0.5"
              style={{ backgroundColor: palette.bg, borderColor: palette.border }}
            >
              <Text
                className="font-sharetech text-[9.5px] tracking-wider"
                style={{ color: palette.text }}
              >
                {isLive ? snapshot.statusLabel : 'ON TIME'}
              </Text>
            </View>
          </View>

          {/* Hero Flight Corridor */}
          <View className="my-4 flex-row items-center justify-between">
            <View className="items-start">
              <Text
                className="text-[28px] tracking-wide text-tics-text"
                style={{ fontFamily: 'Syne_800ExtraBold', lineHeight: 32 }}
              >
                {fromCode}
              </Text>
              <Text className="mt-0.5 font-sharetech text-[11px] text-slate-300/80" numberOfLines={1}>
                {fromCity}
              </Text>
            </View>

            <View className="mx-3 flex-1 items-center">
              <View className="mb-1.5 flex-row items-center gap-1">
                <Ionicons name="airplane" size={12} color="#38BDF8" />
                <Text className="font-sharetech text-[11px] text-sky-300">{flightMeta}</Text>
              </View>
              <View className="h-[4px] w-full overflow-hidden rounded-full bg-blue-300/20">
                <Animated.View
                  className="h-full rounded-full bg-sky-400"
                  style={fillStyle}
                />
              </View>
              <Text className="mt-1.5 font-sharetech text-[10px] text-slate-400">
                {depTime}
              </Text>
            </View>

            <View className="items-end">
              <Text
                className="text-[28px] tracking-wide text-tics-text"
                style={{ fontFamily: 'Syne_800ExtraBold', lineHeight: 32 }}
              >
                {toCode}
              </Text>
              <Text className="mt-0.5 font-sharetech text-[11px] text-slate-300/80" numberOfLines={1}>
                {toCity}
              </Text>
            </View>
          </View>

          {/* Telemetry Footer Pills */}
          <View className="flex-row gap-1.5">
            <View className="flex-1 items-center rounded-full border border-blue-400/25 bg-tics-amber/30 px-2 py-1.5">
              <Text className="font-sharetech text-[10.5px] text-slate-100" numberOfLines={1}>
                {gate}
              </Text>
            </View>
            <View className="flex-1 items-center rounded-full border border-blue-400/25 bg-tics-amber/30 px-2 py-1.5">
              <Text className="font-sharetech text-[10.5px] text-sky-300" numberOfLines={1}>
                {weather}
              </Text>
            </View>
            <View className="flex-1 items-center rounded-full border border-blue-400/25 bg-tics-amber/30 px-2 py-1.5">
              <Text
                className="font-sharetech text-[10.5px]"
                style={{ color: isLive && snapshot.alertCount > 0 ? '#FCA5A5' : '#6EE7B7' }}
                numberOfLines={1}
              >
                {statusPill}
              </Text>
            </View>
          </View>
        </LinearGradient>
      </View>

      {/* Pin to Home Screen Action Button */}
      <Animated.View style={ctaAnimStyle}>
        <Pressable
          disabled={pinning}
          onPressIn={() => {
            ctaScale.value = withSpring(0.97, { damping: 18, stiffness: 320 });
          }}
          onPressOut={() => {
            ctaScale.value = withSpring(1, { damping: 16, stiffness: 280 });
          }}
          onPress={() => {
            haptics.medium();
            onPinWidget();
          }}
          className="flex-row items-center justify-between rounded-full border border-blue-400/40 bg-tics-amber/35 px-4 py-3.5"
        >
          <View className="flex-row items-center gap-3">
            <View className="h-9 w-9 items-center justify-center rounded-full bg-blue-500/25 border border-blue-400/35">
              <Ionicons name="apps" size={17} color="#93C5FD" />
            </View>
            <View>
              <Text className="font-sharetech text-[13.5px] text-tics-text">
                {pinning
                  ? 'Opening Launcher…'
                  : Platform.OS === 'android'
                    ? 'Pin Widget to Home Screen'
                    : 'Home-Screen Widget'}
              </Text>
              <Text className="mt-0.5 font-sharetech text-[11px] text-slate-300/80">
                {Platform.OS === 'android'
                  ? canPin
                    ? '4×2 live flight corridor · Tap to add now'
                    : 'Long-press home screen → Widgets → TICS'
                  : 'Native Android widget · Live sync active'}
              </Text>
            </View>
          </View>
          <Ionicons name="add-circle-outline" size={20} color="#93C5FD" />
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}
