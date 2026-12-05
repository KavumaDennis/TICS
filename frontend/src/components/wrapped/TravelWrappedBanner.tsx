/**
 * TravelWrappedBanner.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * High-contrast animated entry banner for Dashboard & Profile screens.
 * Launches the full-screen TICS Travel Wrapped story player.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { SafeText } from '@/src/components/responsive/SafeText';

const BG_IMAGE = require('../../../assets/images/bg-img.jpg');

interface Props {
  year?: number;
  compact?: boolean;
  tripsCount?: number;
}

export default function TravelWrappedBanner({
  year = new Date().getFullYear(),
  compact = false,
  tripsCount,
}: Props) {
  const router = useRouter();
  const pulse = useSharedValue(0.85);

  useEffect(() => {
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.08, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.85, { duration: 1800, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
  }, [pulse]);

  const orbStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const handleOpen = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => null);
    router.push(`/wrapped/${year}` as any);
  };

  return (
    <Pressable onPress={handleOpen} className="active:opacity-90">
      {/* Soft feathered outer halo (no sharp outline) */}
      <View
        style={{
          borderRadius: 31,
          padding: 3,
          backgroundColor: 'rgba(245, 158, 11, 0.08)',
        }}
      >
        <View
          style={{
            borderRadius: 28,
            overflow: 'hidden',
            backgroundColor: '#0a0b1e',
          }}
        >
          <Image
            source={BG_IMAGE}
            contentFit="cover"
            blurRadius={18}
            cachePolicy="memory"
            priority="high"
            transition={0}
            recyclingKey="wrapped-banner-bg"
            style={StyleSheet.absoluteFillObject}
          />
          <LinearGradient
            colors={['rgba(15, 23, 42, 0.54)', 'rgba(49, 46, 129, 0.48)', 'rgba(124, 45, 18, 0.60)']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              padding: compact ? 16 : 20,
              overflow: 'hidden',
            }}
          >
        {/* Soft feathered ambient glow (no hard circle edge) */}
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              right: -70,
              top: -70,
              width: 220,
              height: 220,
              alignItems: 'center',
              justifyContent: 'center',
            },
            orbStyle,
          ]}
        >
          <View style={{ position: 'absolute', width: 220, height: 220, borderRadius: 110, backgroundColor: 'rgba(245, 158, 11, 0.03)' }} />
          <View style={{ position: 'absolute', width: 170, height: 170, borderRadius: 85, backgroundColor: 'rgba(245, 158, 11, 0.05)' }} />
          <View style={{ position: 'absolute', width: 120, height: 120, borderRadius: 60, backgroundColor: 'rgba(245, 158, 11, 0.08)' }} />
          <View style={{ position: 'absolute', width: 72, height: 72, borderRadius: 36, backgroundColor: 'rgba(251, 191, 36, 0.12)' }} />
        </Animated.View>

        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-2 rounded-full bg-white/15 px-3 py-1">
            <Ionicons name="timer" size={14} color="#FBBF24" />
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-[10px] tracking-widest text-amber-300 uppercase"
            >
              {year} Travel Wrapped
            </SafeText>
          </View>
          <View className="rounded-full bg-amber-400/30 px-2.5 py-1">
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-[10px] text-amber-200"
            >
              READY
            </SafeText>
          </View>
        </View>

        <SafeText
          allowUnlimited
          style={{ fontFamily: 'Syne_800ExtraBold' }}
          className={`text-white ${compact ? 'text-[19px] mt-2.5' : 'text-[23px] mt-3'} leading-7`}
        >
          Your {year} Year in Travel
        </SafeText>

        <SafeText
          allowUnlimited
          style={{ fontFamily: 'ShareTech_400Regular' }}
          className="text-slate-200/85 text-[12px] mt-1.5 leading-5"
        >
          {typeof tripsCount === 'number' && tripsCount > 0
            ? `${tripsCount} journey${tripsCount === 1 ? '' : 's'}, your AI traveler archetype, route map & shareable passport.`
            : 'Unwrap your wanderlust stats, AI travel archetype & 2027 destination forecast.'}
        </SafeText>

        <View className="mt-4 flex-row items-end justify-between">
          <View className="flex-row items-center gap-2 rounded-full bg-amber-400 px-4 py-4">
            <SafeText
              style={{ fontFamily: 'Syne_700Bold' }}
              className="text-[12px] text-slate-950"
            >
              Unwrap Now
            </SafeText>
            <Ionicons name="arrow-forward" size={14} color="#020617" />
          </View>
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-[12px] text-amber-200/80"
          >
            8 interactive stories
          </SafeText>
        </View>
          </LinearGradient>
        </View>
      </View>
    </Pressable>
  );
}
