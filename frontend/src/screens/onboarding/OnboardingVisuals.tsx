import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { haptics } from '@/src/motion/haptics';

const TICS_BLUE = '#1e56cd';
const TICS_BLUE_BRIGHT = '#3B82F6';
const TICS_SKY = '#60A5FA';
const TICS_CYAN = '#38BDF8';

/* ============================================================================
   SHARED PULSING BEACON DOT
============================================================================ */

function LivePulseDot({ color = '#38BDF8', size = 7 }: { color?: string; size?: number }) {
  const pulse = useSharedValue(0);

  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, { duration: 1650, easing: Easing.out(Easing.cubic) }),
      -1,
      false,
    );
  }, [pulse]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(pulse.value, [0, 1], [1, 2.8]) }],
    opacity: interpolate(pulse.value, [0, 0.7, 1], [0.75, 0.2, 0]),
  }));

  return (
    <View
      className="items-center justify-center"
      style={{ width: size * 2.8, height: size * 2.8 }}
    >
      <Animated.View
        className="absolute rounded-full"
        style={[
          { width: size, height: size, backgroundColor: color },
          ringStyle,
        ]}
      />
      <View
        className="rounded-full"
        style={{ width: size, height: size, backgroundColor: color }}
      />
    </View>
  );
}

/* ============================================================================
   SLIDE 0: OPEN FLOATING FLIGHT CORRIDOR (NO HEAVY CARD)
============================================================================ */

export function JourneyHeroVisual({ isActive }: { isActive: boolean }) {
  const planeProgress = useSharedValue(0);

  useEffect(() => {
    if (isActive) {
      planeProgress.value = 0;
      planeProgress.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 3200, easing: Easing.inOut(Easing.cubic) }),
          withDelay(450, withTiming(0, { duration: 0 })),
        ),
        -1,
        false,
      );
    }
  }, [isActive, planeProgress]);

  const planeStyle = useAnimatedStyle(() => {
    const translateX = interpolate(planeProgress.value, [0, 1], [-86, 86]);
    const translateY = interpolate(planeProgress.value, [0, 0.5, 1], [8, -14, 8]);
    const rotate = interpolate(planeProgress.value, [0, 0.5, 1], [-12, 0, 12]);
    const opacity = interpolate(planeProgress.value, [0, 0.08, 0.92, 1], [0, 1, 1, 0]);
    return {
      opacity,
      transform: [{ translateX }, { translateY }, { rotate: `${rotate}deg` }],
    };
  });

  const progressFillStyle = useAnimatedStyle(() => ({
    width: `${Math.round(planeProgress.value * 100)}%` as `${number}%`,
  }));

  return (
    <View className="w-full items-center">
      {/* Top Floating Live Pill */}
      <View className="mb-6 flex-row items-center gap-1.5 rounded-full bg-tics-amber/35 border border-tics-amber/10 px-3.5 py-1.5">
        <LivePulseDot color="#34D399" size={6} />
        <Text className="font-sharetech text-[11px] tracking-widest text-sky-100">
          LIVE JOURNEY · GATE B4 · ON TIME
        </Text>
      </View>

      {/* Open Borderless Flight Corridor */}
      <View className="mb-6 w-full flex-row items-center justify-between px-1.5">
        <View className="items-start">
          <Text
            className="text-[34px] tracking-wide text-tics-text"
            style={{ fontFamily: 'Syne_800ExtraBold' }}
          >
            EBB
          </Text>
          <Text className="mt-0.5 font-sharetech text-[12px] text-sky-100/80">Entebbe</Text>
        </View>

        <View className="mx-4 h-9 flex-1 items-center justify-center">
          <View className="h-[3px] w-full overflow-hidden rounded-full bg-blue-300/20">
            <Animated.View className="h-full rounded-full bg-blue-400" style={progressFillStyle} />
          </View>
          <Animated.View
            className="absolute h-16 w-16 items-center justify-center"
            style={planeStyle}
          >
            <View className="absolute h-16 w-16 rounded-full bg-blue-500/10" />
            <View className="absolute h-12 w-12 rounded-full bg-blue-400/20" />
            <View className="h-9 w-9 items-center justify-center rounded-full bg-tics-amber/90">
              <Ionicons name="airplane" size={18} color="#F8FAFC" />
            </View>
          </Animated.View>
        </View>

        <View className="items-end">
          <Text
            className="text-[34px] tracking-wide text-tics-text"
            style={{ fontFamily: 'Syne_800ExtraBold' }}
          >
            JRO
          </Text>
          <Text className="mt-0.5 font-sharetech text-[12px] text-sky-100/80">Kilimanjaro</Text>
        </View>
      </View>

      {/* Telemetry Pills */}
      <View className="flex-row flex-wrap justify-center gap-2">
        <View className="flex-row items-center gap-1.5 rounded-full bg-tics-amber/35 border border-tics-amber/10 px-3 py-2">
          <Ionicons name="radio-outline" size={14} color={TICS_SKY} />
          <Text className="font-sharetech text-[11.5px] text-slate-100">Flight Synced</Text>
        </View>
        <View className="flex-row items-center gap-1.5 rounded-full bg-tics-amber/35 border border-tics-amber/10 px-3 py-2">
          <Ionicons name="partly-sunny-outline" size={14} color={TICS_CYAN} />
          <Text className="font-sharetech text-[11.5px] text-slate-100">24°C Clear</Text>
        </View>
        <View className="flex-row items-center gap-1.5 rounded-full bg-tics-amber/35 border border-tics-amber/10 px-3 py-2">
          <Ionicons name="car-sport-outline" size={14} color="#34D399" />
          <Text className="font-sharetech text-[11.5px] text-slate-100">Pickup Ready</Text>
        </View>
      </View>
    </View>
  );
}

/* ============================================================================
   SLIDE 1: LIVE SONAR RADAR + 2 SLIM FLOATING SIGNAL STRIPS
============================================================================ */

type SignalStripData = {
  id: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  title: string;
  detail: string;
  tag: string;
  tagColor: string;
};

const SIGNAL_STRIPS: SignalStripData[] = [
  {
    id: 'flight',
    icon: 'airplane',
    iconColor: '#60A5FA',
    title: 'UA 256 Delayed 1h 20m',
    detail: 'Gate shifted · Weather front over Nairobi',
    tag: 'LIVE',
    tagColor: '#60A5FA',
  },
  {
    id: 'sync',
    icon: 'sync-circle',
    iconColor: '#34D399',
    title: 'Transfer Auto-Adjusted',
    detail: 'Driver pickup updated to 6:15 PM',
    tag: 'SYNCED',
    tagColor: '#34D399',
  },
];

function SonarRing({ delayMs }: { delayMs: number }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      delayMs,
      withRepeat(
        withTiming(1, { duration: 2400, easing: Easing.out(Easing.cubic) }),
        -1,
        false,
      ),
    );
  }, [delayMs, progress]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.value, [0, 1], [0.45, 1.45]) }],
    opacity: interpolate(progress.value, [0, 0.25, 1], [0, 0.55, 0]),
  }));

  return (
    <Animated.View
      className="absolute h-[110px] w-[110px] rounded-full border-[1.5px] border-blue-400"
      style={ringStyle}
    />
  );
}

function TactileSignalStrip({
  item,
}: {
  item: SignalStripData;
  index: number;
  isActive: boolean;
}) {
  return (
    <Pressable onPress={() => haptics.light()} className="active:opacity-85">
      <View className="flex-row items-center gap-3 rounded-full border border-tics-amber/20 bg-tics-amber/35 px-3.5 py-3">
        <View
          className="h-9 w-9 items-center justify-center rounded-full"
          style={{ backgroundColor: `${item.iconColor}24` }}
        >
          <Ionicons name={item.icon} size={18} color={item.iconColor} />
        </View>
        <View className="flex-1">
          <Text className="text-[13.5px] font-semibold font-sharetech text-tics-text" numberOfLines={1}>
            {item.title}
          </Text>
          <Text className="mt-0.5 text-[11.5px] font-sharetech text-tics-muted" numberOfLines={1}>
            {item.detail}
          </Text>
        </View>
        <View
          className="rounded-full border px-2 py-0.5"
          style={{ borderColor: `${item.tagColor}55`, backgroundColor: `${item.tagColor}18` }}
        >
          <Text
            className="font-sharetech text-[9.5px] tracking-wider"
            style={{ color: item.tagColor }}
          >
            {item.tag}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

export function MonitoringVisual({ isActive }: { isActive: boolean }) {
  const sweep = useSharedValue(0);
  const blip = useSharedValue(0);

  useEffect(() => {
    sweep.value = withRepeat(
      withTiming(360, { duration: 4200, easing: Easing.linear }),
      -1,
      false,
    );
    blip.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
        withTiming(0.25, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
  }, [sweep, blip]);

  const sweepStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${sweep.value}deg` }],
  }));

  const blipStyle = useAnimatedStyle(() => ({
    opacity: blip.value,
    transform: [{ scale: interpolate(blip.value, [0.25, 1], [0.85, 1.25]) }],
  }));

  return (
    <View className="w-full items-center">
      {/* Live Animated Sonar Radar */}
      <View className="h-[156px] w-[156px] items-center justify-center">
        <SonarRing delayMs={0} />
        <SonarRing delayMs={800} />
        <SonarRing delayMs={1600} />

        <View className="absolute h-[146px] w-[146px] rounded-full border border-blue-400/20" />
        <View className="absolute h-[96px] w-[96px] rounded-full border border-blue-400/25" />

        <Animated.View className="absolute h-[146px] w-[146px] items-center" style={sweepStyle}>
          <LinearGradient
            colors={['rgba(59, 130, 246, 0.5)', 'rgba(56, 189, 248, 0.0)']}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            className="h-[73px] w-[3px] rounded-full"
          />
        </Animated.View>

        <Animated.View
          className="absolute right-[34px] top-[26px] h-2 w-2 rounded-full bg-sky-400"
          style={blipStyle}
        />
        <Animated.View
          className="absolute bottom-[30px] left-[32px] h-2 w-2 rounded-full bg-emerald-400"
          style={blipStyle}
        />

        <View className="h-24 w-24 items-center justify-center">
          <View className="absolute h-24 w-24 rounded-full bg-blue-500/10" />
          <View className="absolute h-[74px] w-[74px] rounded-full bg-blue-400/20" />
          <View className="h-[54px] w-[54px] items-center justify-center rounded-full bg-tics-amber/90">
            <Ionicons name="radio" size={24} color="#F8FAFC" />
          </View>
        </View>
      </View>

      {/* Two Slim Floating Signal Strips */}
      <View className="mt-3.5 w-full gap-2.5">
        {SIGNAL_STRIPS.map((item, idx) => (
          <TactileSignalStrip key={item.id} item={item} index={idx} isActive={isActive} />
        ))}
      </View>
    </View>
  );
}

/* ============================================================================
   SLIDE 2: OPEN REROUTE FLOW + SINGLE INTERACTIVE RECOVERY CARD
============================================================================ */

export function RecoveryVisual({ isActive }: { isActive: boolean }) {
  const [switched, setSwitched] = useState(false);

  useEffect(() => {
    if (isActive) {
      setSwitched(false);
    }
  }, [isActive]);

  const handleToggleSwitch = () => {
    const next = !switched;
    setSwitched(next);
    if (next) {
      haptics.success();
    } else {
      haptics.light();
    }
  };

  return (
    <View className="w-full items-center">
      {/* Disrupted Pill */}
      <View className="flex-row items-center gap-2 rounded-full border border-tics-red/25 bg-tics-red/30 px-3.5 py-2">
        <Ionicons name="alert-circle" size={15} color="#FCA5A5" />
        <Text className="font-sharetech text-[12px] text-red-200">UA 256 · Delayed 1h 20m</Text>
      </View>

      {/* Reroute Connector */}
      <View className="my-2 items-center gap-1">
        <View className="h-2.5 w-[1.5px] bg-blue-400/50" />
        <View className="flex-row items-center gap-1.5 rounded-full bg-tics-amber/35 border border-tics-amber/10 px-2.5 py-1">
          <Ionicons name="git-branch-outline" size={14} color={TICS_CYAN} />
          <Text className="font-sharetech text-[10px] tracking-widest text-sky-200">
            SMART REROUTE
          </Text>
        </View>
        <Ionicons name="chevron-down" size={16} color={TICS_SKY} />
      </View>

      {/* Single Sleek Recovery Card */}
      <View
        className={[
          'w-full overflow-hidden rounded-4xl bg-tics-amber/35 border border-tics-amber/20 p-4',
          switched ? 'border-emerald-400/55' : 'border-tics-amber/20',
        ].join(' ')}
      >
       

        <View className="mb-3 flex-row items-center justify-between">
          <View className="gap-0.5">
            <Text className="text-[22px] text-tics-text" style={{ fontFamily: 'Syne_700Bold' }}>
              KQ 484
            </Text>
            <Text className="font-sharetech text-[11px] tracking-wider text-sky-100/70">
              NBO → JRO · DIRECT
            </Text>
          </View>
          <View className="rounded-full border border-tics-green/25 bg-tics-green/40 px-2.5 py-1">
            <Text className="font-sharetech text-[10px] tracking-wider text-emerald-400">
              SAVES 1H 05M
            </Text>
          </View>
        </View>

        <View className="flex-row items-center gap-2.5">
          <Text className="font-sharetech text-[14.5px] text-tics-text">3:10 PM</Text>
          <View className="flex-1 flex-row items-center gap-1">
            <View className="h-1.5 w-1.5 rounded-full bg-blue-400" />
            <View className="h-[1.5px] flex-1 bg-blue-400/35" />
            <Ionicons name="airplane" size={14} color={TICS_SKY} />
            <View className="h-[1.5px] flex-1 bg-blue-400/35" />
            <View className="h-1.5 w-1.5 rounded-full bg-blue-400" />
          </View>
          <Text className="font-sharetech text-[14.5px] text-tics-text">5:45 PM</Text>
        </View>

        <Pressable onPress={handleToggleSwitch} className="mt-3.5 active:opacity-85">
          <View
            className={[
              'flex-row items-center justify-center gap-2 rounded-full px-4 py-6',
              switched
                ? 'bg-emerald-400'
                : 'border border-tics-amber/20 bg-tics-amber/35',
            ].join(' ')}
          >
            <Ionicons
              name={switched ? 'checkmark-circle' : 'swap-horizontal'}
              size={17}
              color={switched ? '#0A0B1E' : '#F8FAFC'}
            />
            <Text
              className={[
                'text-[13px] font-sharetech',
                switched ? 'text-tics-bg' : 'text-tics-text',
              ].join(' ')}
            >
              {switched ? 'Switched · Operator & Driver Notified' : 'Tap to Test 1-Tap Reroute'}
            </Text>
          </View>
        </Pressable>
      </View>
    </View>
  );
}

/* ============================================================================
   SLIDE 3: ALIVE CONNECTED CREW CONSTELLATION (OPEN & INTERACTIVE)
============================================================================ */

export function CoordinationVisual({ isActive }: { isActive: boolean }) {
  const [pinged, setPinged] = useState(false);
  const waveScale = useSharedValue(0.6);
  const waveOpacity = useSharedValue(0);

  useEffect(() => {
    if (isActive) {
      setPinged(false);
    }
  }, [isActive]);

  const waveStyle = useAnimatedStyle(() => ({
    transform: [{ scale: waveScale.value }],
    opacity: waveOpacity.value,
  }));

  const handlePing = () => {
    setPinged(true);
    haptics.success();
    waveScale.value = 0.6;
    waveOpacity.value = 0.85;
    waveScale.value = withTiming(2.8, { duration: 850, easing: Easing.out(Easing.cubic) });
    waveOpacity.value = withTiming(0, { duration: 850, easing: Easing.out(Easing.quad) });
  };

  return (
    <View className="w-full items-center">
      {/* Open Constellation Hub */}
      <View className="w-full flex-row items-center justify-between px-2.5 py-3">
        {/* Horizontal Connecting Beam */}
        <LinearGradient
          colors={['rgba(52, 211, 153, 0.45)', 'rgba(59, 130, 246, 0.85)', 'rgba(56, 189, 248, 0.45)']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          className="absolute left-12 right-12 top-[46px] h-[2px] rounded-full"
        />

        {/* Left Node: Operator */}
        <View className="w-[90px] items-center">
          <View className="h-20 w-20 items-center justify-center">
            <View className="absolute h-20 w-20 rounded-full bg-tics-green/35" />
            <View className="absolute h-[68px] w-[68px] rounded-full bg-emerald-400/15" />
            <View className="h-[56px] w-[56px] items-center justify-center rounded-full">
              <Ionicons name="shield-checkmark" size={22} color="#34D399" />
              <View className="absolute -right-1 -top-1">
              </View>
            </View>
          </View>
          <Text className="mt-1 text-[13.5px] font-sharetech text-tics-text">Grace M.</Text>
          <Text className="mt-0.5 font-sharetech text-[11px] text-sky-100/75">
            {pinged ? 'Synced ✓' : 'Operator'}
          </Text>
        </View>

        {/* Center Node: YOU */}
        <View className="items-center justify-center">
          <Animated.View
            className="absolute top-6 h-[54px] w-[54px] rounded-full border-2 border-sky-400"
            style={waveStyle}
          />
          <View className="h-[104px] w-[104px] items-center justify-center">
            <View className="absolute h-[104px] w-[104px] rounded-full bg-tics-amber/20" />
            <View className="absolute h-[88px] w-[88px] rounded-full bg-tics-amber/15" />
            <View className="absolute h-[76px] w-[76px] rounded-full" />
            <View
              className="h-[78px] w-[78px] items-center justify-center rounded-full bg-tics-amber/35 p-3"
            >
              <Ionicons name="navigate" size={16} color="#F8FAFC" />
            </View>
          </View>
          <Text className="mt-0.5 text-[13.5px] font-sharetech text-tics-text">You</Text>
          <Text className="mt-0.5 font-sharetech text-[11px] text-sky-400">Live ETA</Text>
        </View>

        {/* Right Node: Driver */}
        <View className="w-[90px] items-center">
          <View className="h-20 w-20 items-center justify-center">
            <View className="absolute h-20 w-20 rounded-full bg-tics-amber/20" />
            <View className="absolute h-[68px] w-[68px] rounded-full bg-tics-amber/15" />
            <View className="h-[56px] w-[56px] items-center justify-center">
              <Ionicons name="car-sport" size={22} color={TICS_SKY} />
            </View>
          </View>
          <Text className="mt-1 text-[13.5px] font-sharetech text-tics-text">James K.</Text>
          <Text className="mt-0.5 font-sharetech text-[11px] text-sky-100/75">
            {pinged ? 'Gate 2 ✓' : '4 min away'}
          </Text>
        </View>
      </View>

      {/* Interactive Sync Pill */}
      <Pressable onPress={handlePing} className="mt-5 active:opacity-85">
        <View
          className={[
            'flex-row items-center justify-center gap-2 rounded-full border px-5 py-3',
            pinged
              ? 'border-tics-green/25 bg-tics-green/35'
              : 'border-tics-amber/15 bg-tics-amber/35',
          ].join(' ')}
        >
          <Ionicons
            name={pinged ? 'checkmark-done' : 'radio'}
            size={16}
            color={pinged ? '#34D399' : '#E0F2FE'}
          />
          <Text
            className={[
              'text-[13px] font-sharetech',
              pinged ? 'text-emerald-400' : 'text-sky-100',
            ].join(' ')}
          >
            {pinged ? 'All 3 Synced in Real Time' : 'Tap to Send Live Sync Ping'}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

/* ============================================================================
   PARALLAX WRAPPER HELPER
============================================================================ */

export function ParallaxVisualContainer({
  index,
  scrollX,
  width,
  children,
}: {
  index: number;
  scrollX: SharedValue<number>;
  width: number;
  children: React.ReactNode;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
    const translateX = interpolate(scrollX.value, inputRange, [width * 0.16, 0, -width * 0.16]);
    const scale = interpolate(scrollX.value, inputRange, [0.9, 1, 0.9]);
    const opacity = interpolate(scrollX.value, inputRange, [0.2, 1, 0.2]);
    return {
      opacity,
      transform: [{ translateX }, { scale }],
    };
  });

  return <Animated.View style={animatedStyle}>{children}</Animated.View>;
}
