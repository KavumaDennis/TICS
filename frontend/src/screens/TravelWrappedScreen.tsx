/**
 * TravelWrappedScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Full-screen Spotify-Wrapped-style interactive story player for TICS.
 *
 * Features:
 *  • 8 curated slides adapting automatically to Traveler vs. Dreamer mode
 *  • Auto-advancing segmented progress bar with press-and-hold pause
 *  • Tap-left / tap-right navigation + haptic feedback
 *  • Kinetic count-up numbers & slide entrance animations via Reanimated
 *  • Interactive route map on native (with clean route list fallback on web)
 *  • Native Share sheet + public Web Portal `/wrapped/:token` share link
 *  • Archive year selector (current year & previous year)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import Animated, {
  Easing,
  FadeInDown,
  FadeInUp,
  ZoomIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { SafeText } from '@/src/components/responsive/SafeText';
import { useAuthStore } from '@/src/store/useAuthStore';
import { TravelWrappedService } from '@/src/services/TravelWrappedService';
import type { TravelWrappedData, WrappedPaletteKey } from '@/src/types/travelWrapped';

const BG_IMAGE = require('../../assets/images/bg-img.jpg');

const SLIDE_DURATION_MS = 7500;
const TOTAL_SLIDES = 8;

const PALETTES: Record<WrappedPaletteKey, [string, string, string]> = {
  aurora: ['#0F172A', '#312E81', '#0E7490'],
  savannah: ['#1C1917', '#7C2D12', '#B45309'],
  midnight: ['#020617', '#1E1B4B', '#1D4ED8'],
  emerald: ['#022C22', '#065F46', '#0F766E'],
  crimson: ['#1F0914', '#881337', '#9A3412'],
};

const SLIDE_GRADIENTS: [string, string, string][] = [
  ['#090D1F', '#1E1B4B', '#92400E'], // 0: Big Numbers
  ['#020617', '#0F172A', '#1E3A8A'], // 1: Route Map
  ['#1E1B4B', '#4C1D95', '#9D174D'], // 2: Archetype
  ['#0F172A', '#7F1D1D', '#B45309'], // 3: TICS Shield
  ['#022C22', '#065F46', '#1E3A8A'], // 4: Last-Mile
  ['#1E1B4B', '#3730A3', '#0E7490'], // 5: Dream vs Reality
  ['#090D1F', '#3B0764', '#A16207'], // 6: Rank & Crew
  ['#020617', '#1E1B4B', '#7C2D12'], // 7: Passport & 2027
];

/* ── Glowy App-Background Card Container ──────────────────────────────────── */

function GlowCard({
  children,
  className = '',
  radius = 24,
  borderColor = 'rgba(251, 191, 36, 0.08)',
  overlayOpacity = 0.56,
}: {
  children: React.ReactNode;
  className?: string;
  radius?: number;
  borderColor?: string;
  overlayOpacity?: number;
}) {
  // Soften any bright border color into a low-alpha feathered halo instead of a sharp outline
  const haloColor = borderColor.replace(/[\d.]+\)\s*$/, '0.09)');
  return (
    <View
      style={{
        borderRadius: radius + 3,
        padding: 3,
        backgroundColor: haloColor,
      }}
    >
      <View
        style={{
          borderRadius: radius,
          overflow: 'hidden',
          backgroundColor: '#0a0b1e',
        }}
      >
        <Image
          source={BG_IMAGE}
          contentFit="cover"
          blurRadius={20}
          cachePolicy="memory"
          priority="high"
          transition={0}
          recyclingKey="wrapped-card-bg"
          style={StyleSheet.absoluteFillObject}
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            { backgroundColor: `rgba(10, 11, 30, ${overlayOpacity})` },
          ]}
        />
        {/* Feathered internal corner aura */}
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -55,
            right: -55,
            width: 150,
            height: 150,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View style={{ position: 'absolute', width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(255, 255, 255, 0.025)' }} />
          <View style={{ position: 'absolute', width: 100, height: 100, borderRadius: 50, backgroundColor: 'rgba(251, 191, 36, 0.04)' }} />
          <View style={{ position: 'absolute', width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(251, 191, 36, 0.06)' }} />
        </View>
        <View className={className}>{children}</View>
      </View>
    </View>
  );
}

/* ── Animated Count-Up Number ─────────────────────────────────────────────── */

function AnimatedCounter({
  value,
  suffix = '',
  prefix = '',
  style,
  className,
}: {
  value: number;
  suffix?: string;
  prefix?: string;
  style?: any;
  className?: string;
}) {
  const [displayed, setDisplayed] = useState(0);

  useEffect(() => {
    const target = Math.max(0, Math.round(value));
    if (target === 0) {
      setDisplayed(0);
      return;
    }
    const start = Date.now();
    const duration = 900;
    let frame: ReturnType<typeof setInterval> | null = null;
    frame = setInterval(() => {
      const elapsed = Date.now() - start;
      const t = Math.min(1, elapsed / duration);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayed(Math.round(target * eased));
      if (t >= 1 && frame) {
        clearInterval(frame);
        frame = null;
      }
    }, 24);
    return () => {
      if (frame) clearInterval(frame);
    };
  }, [value]);

  return (
    <SafeText style={style} className={className}>
      {prefix}
      {displayed.toLocaleString()}
      {suffix}
    </SafeText>
  );
}

/* ── Progress Segment ─────────────────────────────────────────────────────── */

function ProgressSegment({
  index,
  activeIndex,
  paused,
  durationMs,
}: {
  index: number;
  activeIndex: number;
  paused: boolean;
  durationMs: number;
}) {
  const progress = useSharedValue(index < activeIndex ? 1 : 0);

  useEffect(() => {
    if (index < activeIndex) {
      progress.value = 1;
    } else if (index > activeIndex) {
      progress.value = 0;
    } else {
      progress.value = 0;
      if (!paused) {
        progress.value = withTiming(1, {
          duration: durationMs,
          easing: Easing.linear,
        });
      }
    }
  }, [activeIndex, index, paused, durationMs, progress]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${Math.min(100, Math.max(0, progress.value * 100))}%`,
  }));

  return (
    <View style={styles.segmentTrack}>
      <Animated.View style={[styles.segmentFill, fillStyle]} />
    </View>
  );
}

/* ── Main Screen ──────────────────────────────────────────────────────────── */

export default function TravelWrappedScreen({ initialYear }: { initialYear?: number }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const uid = useAuthStore((s) => s.token);

  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState<number>(initialYear || currentYear);
  const [wrapped, setWrapped] = useState<TravelWrappedData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [slideIndex, setSlideIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadWrapped = useCallback(
    async (targetYear: number, forceRefresh = false) => {
      if (!uid) {
        setLoading(false);
        return;
      }
      setError(null);
      if (forceRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
        const cached = await TravelWrappedService.getCached(uid, targetYear);
        if (cached) {
          setWrapped(cached);
          setLoading(false);
        }
      }

      try {
        const fresh = await TravelWrappedService.fetchOrGenerate(uid, targetYear, { forceRefresh });
        setWrapped(fresh);
        if (forceRefresh) setSlideIndex(0);
      } catch (err: any) {
        setError(err?.message || 'Unable to generate your Travel Wrapped right now.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [uid],
  );

  useEffect(() => {
    setSlideIndex(0);
    loadWrapped(year, false);
  }, [year, loadWrapped]);

  // Auto-advance timer (stops on final slide so user can share/explore)
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!wrapped || paused || slideIndex >= TOTAL_SLIDES - 1) return;

    timerRef.current = setTimeout(() => {
      setSlideIndex((prev) => Math.min(TOTAL_SLIDES - 1, prev + 1));
    }, SLIDE_DURATION_MS);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [slideIndex, paused, wrapped]);

  const goNext = useCallback(() => {
    Haptics.selectionAsync().catch(() => null);
    setSlideIndex((prev) => (prev < TOTAL_SLIDES - 1 ? prev + 1 : prev));
  }, []);

  const goPrev = useCallback(() => {
    Haptics.selectionAsync().catch(() => null);
    setSlideIndex((prev) => (prev > 0 ? prev - 1 : 0));
  }, []);

  const handleShare = useCallback(async () => {
    if (!uid || !wrapped || sharing) return;
    setSharing(true);
    setShareFeedback(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => null);
    try {
      await TravelWrappedService.shareWrapped(uid, wrapped);
      setShareFeedback('Share link ready!');
    } catch {
      setShareFeedback('Could not open share sheet.');
    } finally {
      setSharing(false);
    }
  }, [uid, wrapped, sharing]);

  const handleTapZone = useCallback(
    (evt: any) => {
      const x = evt?.nativeEvent?.locationX ?? width / 2;
      if (x < width * 0.32) {
        goPrev();
      } else {
        goNext();
      }
    },
    [width, goPrev, goNext],
  );

  const activeGradient = useMemo<[string, string, string]>(() => {
    if (slideIndex === 2 && wrapped?.archetype?.paletteKey) {
      return PALETTES[wrapped.archetype.paletteKey] || SLIDE_GRADIENTS[2]!;
    }
    return SLIDE_GRADIENTS[slideIndex] || SLIDE_GRADIENTS[0]!;
  }, [slideIndex, wrapped]);

  /* ── Not Signed In ── */
  if (!uid) {
    return (
      <LinearGradient colors={['#090D1F', '#1E1B4B', '#7C2D12']} style={{ flex: 1 }}>
        <SafeAreaView className="flex-1 items-center justify-center px-6">
          <Ionicons name="gift" size={44} color="#FBBF24" />
          <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="mt-4 text-center text-[26px] text-white">
            Sign in to Unwrap Your Year
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-center text-[13px] text-slate-300">
            Your personalized TICS Travel Wrapped is waiting inside your account.
          </SafeText>
          <Pressable
            onPress={() => router.replace('/auth/login' as any)}
            className="mt-6 rounded-full bg-amber-400 px-8 py-4"
          >
            <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-slate-950 text-[14px]">
              Sign In
            </SafeText>
          </Pressable>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  /* ── Loading ── */
  if (loading && !wrapped) {
    return (
      <LinearGradient colors={['#090D1F', '#1E1B4B', '#7C2D12']} style={{ flex: 1 }}>
        <SafeAreaView className="flex-1 items-center justify-center px-8">
          <ActivityIndicator size="large" color="#FBBF24" />
          <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="mt-5 text-center text-[22px] text-white">
            Unwrapping {year}…
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-center text-[12px] text-slate-300">
            Tracing your routes, computing air & ground miles, and crafting your travel archetype.
          </SafeText>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  /* ── Error ── */
  if (error && !wrapped) {
    return (
      <LinearGradient colors={['#090D1F', '#1E1B4B', '#7F1D1D']} style={{ flex: 1 }}>
        <SafeAreaView className="flex-1 items-center justify-center px-8">
          <Ionicons name="alert-circle-outline" size={44} color="#FBBF24" />
          <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="mt-4 text-center text-[20px] text-white">
            Couldn&apos;t load {year} Wrapped
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-center text-[12px] text-slate-300">
            {error}
          </SafeText>
          <View className="mt-6 flex-row gap-3">
            <Pressable onPress={() => loadWrapped(year, true)} className="rounded-full bg-amber-400 px-6 py-3">
              <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-slate-950 text-[13px]">
                Try Again
              </SafeText>
            </Pressable>
            <Pressable onPress={() => router.back()} className="rounded-full border border-white/25 px-6 py-3">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-white text-[13px]">
                Close
              </SafeText>
            </Pressable>
          </View>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  if (!wrapped) return null;

  const isTraveler = wrapped.mode === 'traveler';

  return (
    <View style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
      <Image
        source={BG_IMAGE}
        contentFit="cover"
        cachePolicy="memory"
        priority="high"
        transition={0}
        recyclingKey="wrapped-screen-bg"
        style={StyleSheet.absoluteFillObject}
      />
      <LinearGradient
        colors={activeGradient}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[StyleSheet.absoluteFillObject, { opacity: 0.76 }]}
      />
      {/* Soft feathered ambient glow orbs (no sharp outlines) */}
      <View pointerEvents="none" style={styles.ambientOrbTop}>
        <View style={{ position: 'absolute', width: 320, height: 320, borderRadius: 160, backgroundColor: 'rgba(251, 191, 36, 0.025)' }} />
        <View style={{ position: 'absolute', width: 240, height: 240, borderRadius: 120, backgroundColor: 'rgba(251, 191, 36, 0.04)' }} />
        <View style={{ position: 'absolute', width: 165, height: 165, borderRadius: 82.5, backgroundColor: 'rgba(251, 191, 36, 0.06)' }} />
        <View style={{ position: 'absolute', width: 96, height: 96, borderRadius: 48, backgroundColor: 'rgba(251, 191, 36, 0.08)' }} />
      </View>
      <View pointerEvents="none" style={styles.ambientOrbBottom}>
        <View style={{ position: 'absolute', width: 340, height: 340, borderRadius: 170, backgroundColor: 'rgba(56, 189, 248, 0.025)' }} />
        <View style={{ position: 'absolute', width: 255, height: 255, borderRadius: 127.5, backgroundColor: 'rgba(56, 189, 248, 0.04)' }} />
        <View style={{ position: 'absolute', width: 175, height: 175, borderRadius: 87.5, backgroundColor: 'rgba(56, 189, 248, 0.06)' }} />
        <View style={{ position: 'absolute', width: 100, height: 100, borderRadius: 50, backgroundColor: 'rgba(56, 189, 248, 0.08)' }} />
      </View>

      <SafeAreaView style={{ flex: 1 }}>
        {/* ── Top Story Progress Bars ── */}
        <View style={styles.progressRow}>
          {Array.from({ length: TOTAL_SLIDES }).map((_, idx) => (
            <ProgressSegment
              key={`${year}-${idx}`}
              index={idx}
              activeIndex={slideIndex}
              paused={paused || slideIndex === TOTAL_SLIDES - 1}
              durationMs={SLIDE_DURATION_MS}
            />
          ))}
        </View>

        {/* ── Header Controls ── */}
        <View className="flex-row items-center justify-between px-4 pt-2 pb-1">
          <View className="flex-row items-center gap-2">
            <View className="flex-row items-center gap-1.5 rounded-full bg-white/15 px-3 py-1">
              <Ionicons name="timer" size={14} color="#FBBF24" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-amber-300">
                TICS WRAPPED
              </SafeText>
            </View>
            {/* Year archive toggle */}
            {[currentYear, currentYear - 1].map((y) => (
              <Pressable
                key={y}
                onPress={() => setYear(y)}
                className={`rounded-full px-2.5 py-1 ${year === y ? 'bg-amber-400' : 'bg-white/10'
                  }`}
              >
                <SafeText
                  style={{ fontFamily: 'ShareTech_400Regular' }}
                  className={`text-[11px] ${year === y ? 'text-slate-950' : 'text-white/80'}`}
                >
                  {y}
                </SafeText>
              </Pressable>
            ))}
          </View>

          <View className="flex-row items-center gap-2">
            <Pressable
              onPress={() => setPaused((p) => !p)}
              className="h-9 w-9 items-center justify-center rounded-full bg-white/15"
            >
              <Ionicons name={paused ? 'play' : 'pause'} size={15} color="#FFFFFF" />
            </Pressable>
            <Pressable
              onPress={() => loadWrapped(year, true)}
              disabled={refreshing}
              className="h-9 w-9 items-center justify-center rounded-full bg-white/15"
            >
              {refreshing ? (
                <ActivityIndicator size="small" color="#FBBF24" />
              ) : (
                <Ionicons name="refresh" size={15} color="#FFFFFF" />
              )}
            </Pressable>
            <Pressable
              onPress={() => router.back()}
              className="h-9 w-9 items-center justify-center rounded-full bg-white/15"
            >
              <Ionicons name="close" size={18} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>

        {/* ── Slide Body (Tap left/right to navigate, hold to pause) ── */}
        <Pressable
          style={{ flex: 1 }}
          onPress={slideIndex < TOTAL_SLIDES - 1 ? handleTapZone : undefined}
          onPressIn={() => setPaused(true)}
          onPressOut={() => setPaused(false)}
        >
          {/* SLIDE 0: THE BIG NUMBERS / HOOK */}
          {slideIndex === 0 && (
            <View key="slide-0" className="flex-1 justify-center px-6">
              <Animated.View entering={FadeInDown.duration(450)}>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[12px] tracking-widest uppercase">
                  {wrapped.displayName}&apos;s {year} Recap
                </SafeText>
                <SafeText allowUnlimited style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[34px] leading-[40px] mt-2">
                  {isTraveler ? 'What a year\nin motion.' : 'Your compass\nwas wide awake.'}
                </SafeText>
              </Animated.View>

              {isTraveler ? (
                <Animated.View entering={FadeInUp.delay(180).duration(500)} className="mt-8 gap-4">
                  <GlowCard className="p-5" borderColor="rgba(251, 191, 36, 0.32)">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] uppercase tracking-wider">
                      Total Distance Covered
                    </SafeText>
                    <AnimatedCounter
                      value={wrapped.stats.totalDistanceKm}
                      suffix=" km"
                      style={{ fontFamily: 'Syne_800ExtraBold' }}
                      className="text-amber-300 text-[44px] mt-1"
                    />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200/80 text-[12px] mt-1">
                      That&apos;s {Math.max(1, wrapped.stats.earthLapsPercent)}% of the way around Earth 🌍
                    </SafeText>
                  </GlowCard>

                  <View className="flex-row gap-3">
                    <View className="flex-1 rounded-3xl bg-white/[0.09] p-4">
                      <AnimatedCounter
                        value={wrapped.stats.totalTrips}
                        style={{ fontFamily: 'Syne_800ExtraBold' }}
                        className="text-white text-[32px]"
                      />
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] mt-1">
                        Journeys Logged
                      </SafeText>
                    </View>
                    <View className="flex-1 rounded-3xl bg-white/[0.09] p-4">
                      <AnimatedCounter
                        value={Math.max(1, wrapped.stats.countriesCount)}
                        style={{ fontFamily: 'Syne_800ExtraBold' }}
                        className="text-white text-[32px]"
                      />
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] mt-1">
                        Countries
                      </SafeText>
                    </View>
                    <View className="flex-1 rounded-3xl bg-white/[0.09] p-4">
                      <AnimatedCounter
                        value={wrapped.stats.daysOnTheRoad}
                        style={{ fontFamily: 'Syne_800ExtraBold' }}
                        className="text-white text-[32px]"
                      />
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] mt-1">
                        Travel Days
                      </SafeText>
                    </View>
                  </View>
                </Animated.View>
              ) : (
                <Animated.View entering={FadeInUp.delay(180).duration(500)} className="mt-8 gap-4">
                  <View className="rounded-3xl bg-white/[0.09] p-5">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] uppercase tracking-wider">
                      Dream Spots Saved
                    </SafeText>
                    <AnimatedCounter
                      value={wrapped.wanderlust.savedPlacesCount}
                      style={{ fontFamily: 'Syne_800ExtraBold' }}
                      className="text-amber-300 text-[52px] mt-1"
                    />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200/85 text-[12px] mt-1">
                      You didn&apos;t log a flight yet—so we unwrapped your {year} Wanderlust DNA instead.
                    </SafeText>
                  </View>
                </Animated.View>
              )}
            </View>
          )}

          {/* SLIDE 1: ROUTE MAP & HIGHLIGHTS */}
          {slideIndex === 1 && (
            <View key="slide-1" className="flex-1 justify-center px-5">
              <Animated.View entering={FadeInDown.duration(400)}>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-sky-300 text-[11px] uppercase tracking-widest">
                  Flight Path & Highlights
                </SafeText>
                <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[28px] mt-1">
                  {wrapped.highlights.topDestination
                    ? `Most drawn to ${wrapped.highlights.topDestination}`
                    : 'Your Mapped Horizons'}
                </SafeText>
              </Animated.View>

              <Animated.View entering={ZoomIn.delay(120).duration(420)} className="mt-5">
                <GlowCard className="p-4 gap-3" borderColor="rgba(56, 189, 248, 0.3)">
                  {wrapped.routes.length > 0 ? (
                    wrapped.routes.slice(0, 4).map((r, idx) => (
                      <View
                        key={r.tripId}
                        className={`pb-3 ${idx < Math.min(wrapped.routes.length, 4) - 1 ? 'border-b border-white/10' : ''}`}
                      >
                        <View className="flex-row items-center justify-between">
                          <View className="flex-1">
                            <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[16px]">
                              {r.fromCode || r.from.slice(0, 3).toUpperCase()}
                            </SafeText>
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[10px]">
                              {r.from}
                            </SafeText>
                          </View>

                          <View className="flex-1 items-center px-2">
                            <View className="w-full flex-row items-center justify-center gap-1.5">
                              <View className="h-[1px] flex-1 bg-amber-400/40" />
                              <Ionicons name="airplane" size={14} color="#FBBF24" />
                              <View className="h-[1px] flex-1 bg-amber-400/40" />
                            </View>
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[10px] mt-1">
                              {r.distanceKm.toLocaleString()} km
                            </SafeText>
                          </View>

                          <View className="flex-1 items-end">
                            <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[16px]">
                              {r.toCode || r.to.slice(0, 3).toUpperCase()}
                            </SafeText>
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[10px]">
                              {r.to}
                            </SafeText>
                          </View>
                        </View>
                      </View>
                    ))
                  ) : (
                    <SafeText allowUnlimited style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200 text-[13px] leading-5">
                      Log your first trip in TICS to unlock your personal flight path board next year.
                    </SafeText>
                  )}
                </GlowCard>
              </Animated.View>

              <Animated.View entering={FadeInUp.delay(240).duration(450)} className="mt-4 flex-row flex-wrap gap-2.5">
                {wrapped.highlights.farthestTrip && (
                  <View className="w-full rounded-2xl bg-white/[0.09] p-3.5 flex-row items-center justify-between">
                    <View className="flex-1 pr-2">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[10px] uppercase">
                        Farthest Journey
                      </SafeText>
                      <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[14px] mt-0.5" numberOfLines={1}>
                        {wrapped.highlights.farthestTrip.from} → {wrapped.highlights.farthestTrip.to}
                      </SafeText>
                    </View>
                    <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-amber-300 text-[16px]">
                      {wrapped.highlights.farthestTrip.distanceKm.toLocaleString()} km
                    </SafeText>
                  </View>
                )}
                <View className="flex-1 rounded-2xl bg-white/[0.09] p-3.5">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[10px] uppercase">
                    Busiest Month
                  </SafeText>
                  <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[16px] mt-1">
                    {wrapped.highlights.busiestMonth || 'Year-Round'}
                  </SafeText>
                </View>
                <View className="flex-1 rounded-2xl bg-white/[0.09] p-3.5">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[10px] uppercase">
                    Top Airline
                  </SafeText>
                  <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[16px] mt-1" numberOfLines={1}>
                    {wrapped.highlights.topAirline || 'Multi-Carrier'}
                  </SafeText>
                </View>
              </Animated.View>
            </View>
          )}

          {/* SLIDE 2: AI TRAVEL ARCHETYPE */}
          {slideIndex === 2 && (
            <View key="slide-2" className="flex-1 justify-center items-center px-6">
              <Animated.View entering={ZoomIn.duration(480)} className="h-24 w-24 items-center justify-center rounded-full bg-white/15 border-2 border-amber-300/60">
                <Ionicons name={(wrapped.archetype.badgeIcon as any) || 'compass'} size={44} color="#FBBF24" />
              </Animated.View>

              <Animated.View entering={FadeInUp.delay(140).duration(450)} className="items-center mt-6">
                <View className="flex-row items-center gap-1.5 rounded-full bg-white/15 px-3 py-1">
                  <Ionicons name="ribbon" size={12} color="#FBBF24" />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[11px] text-amber-200 uppercase">
                    Your {year} Travel Archetype
                  </SafeText>
                </View>

                <SafeText allowUnlimited style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[34px] text-center leading-[40px] mt-4">
                  {wrapped.archetype.title}
                </SafeText>

                <SafeText allowUnlimited style={{ fontFamily: 'Syne_700Bold' }} className="text-amber-300 text-[15px] text-center mt-3">
                  &ldquo;{wrapped.archetype.tagline}&rdquo;
                </SafeText>

                <View className="mt-6 w-full">
                  <GlowCard className="p-5" borderColor="rgba(251, 191, 36, 0.35)">
                    <SafeText allowUnlimited style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-100 text-[14px] text-center leading-6">
                      {wrapped.archetype.summary}
                    </SafeText>
                  </GlowCard>
                </View>
              </Animated.View>
            </View>
          )}

          {/* SLIDE 3: TICS SHIELD — DISRUPTIONS SURVIVED */}
          {slideIndex === 3 && (
            <View key="slide-3" className="flex-1 justify-center px-6">
              <Animated.View entering={FadeInDown.duration(420)}>
                <View className="self-center flex-row items-center gap-1.5 rounded-full bg-amber-400/30 px-3 py-1">
                  <Ionicons name="shield-checkmark" size={14} color="#FBBF24" />
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-200 text-[11px] uppercase">
                    TICS Disruption Shield
                  </SafeText>
                </View>
                <SafeText allowUnlimited style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[32px] leading-[38px] mt-3">
                  {wrapped.resilience.disruptionsSurvived > 0
                    ? 'Turbulence tried.\nYou still won.'
                    : 'Clear skies\nall year long.'}
                </SafeText>
              </Animated.View>

              <Animated.View entering={FadeInUp.delay(180).duration(450)} className="mt-7 gap-4">
                {wrapped.resilience.disruptionsSurvived > 0 ? (
                  <>
                    <GlowCard className="p-5" borderColor="rgba(251, 191, 36, 0.32)">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] uppercase">
                        Disruptions Navigated
                      </SafeText>
                      <AnimatedCounter
                        value={wrapped.resilience.disruptionsSurvived}
                        style={{ fontFamily: 'Syne_800ExtraBold' }}
                        className="text-amber-300 text-[52px] mt-1"
                      />
                      <SafeText allowUnlimited style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200 text-[13px] mt-1 leading-5">
                        Estimated {(wrapped.resilience.estimatedMinutesSaved / 60).toFixed(1)} hours recovered with proactive TICS alerts & recovery plans.
                      </SafeText>
                    </GlowCard>
                    <GlowCard radius={18} className="p-4 flex-row items-center justify-between">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200 text-[13px]">
                        Recovery Plans Executed
                      </SafeText>
                      <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[22px]">
                        {wrapped.resilience.recoveryPlansCompleted}
                      </SafeText>
                    </GlowCard>
                  </>
                ) : (
                  <GlowCard className="p-6" borderColor="rgba(52, 211, 153, 0.35)">
                    <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-emerald-300 text-[46px]">
                      100%
                    </SafeText>
                    <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[18px] mt-1">
                      Zero Major Disruptions
                    </SafeText>
                    <SafeText allowUnlimited style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200/85 text-[13px] mt-2 leading-5">
                      TICS Flight & Weather Shield watched over your itineraries all year—and luck was firmly on your side.
                    </SafeText>
                  </GlowCard>
                )}
              </Animated.View>
            </View>
          )}

          {/* SLIDE 4: LAST-MILE & GROUND MILES */}
          {slideIndex === 4 && (
            <View key="slide-4" className="flex-1 justify-center px-6">
              <Animated.View entering={FadeInDown.duration(420)}>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-emerald-300 text-[11px] uppercase tracking-widest">
                  Touchdown to Doorstep
                </SafeText>
                <SafeText allowUnlimited style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[32px] leading-[38px] mt-2">
                  {'Your Last-Mile\nGround Game'}
                </SafeText>
              </Animated.View>

              <Animated.View entering={FadeInUp.delay(180).duration(450)} className="mt-7 gap-3.5">
                <View className="flex-row gap-3">
                  <View className="flex-1 rounded-3xl bg-white/[0.09] p-5">
                    <Ionicons name="car-sport" size={22} color="#34D399" />
                    <AnimatedCounter
                      value={wrapped.lastMile.ridesCompleted}
                      style={{ fontFamily: 'Syne_800ExtraBold' }}
                      className="text-white text-[38px] mt-2"
                    />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px]">
                      Pickups Completed
                    </SafeText>
                  </View>
                  <View className="flex-1 rounded-3xl bg-white/[0.09] p-5">
                    <Ionicons name="navigate" size={22} color="#FBBF24" />
                    <AnimatedCounter
                      value={wrapped.lastMile.groundDistanceKm}
                      suffix=" km"
                      style={{ fontFamily: 'Syne_800ExtraBold' }}
                      className="text-amber-300 text-[34px] mt-2"
                    />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px]">
                      Ground Miles
                    </SafeText>
                  </View>
                </View>

                <GlowCard className="p-5" borderColor="rgba(52, 211, 153, 0.3)">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] uppercase">
                    Favorite TICS Operator
                  </SafeText>
                  <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[20px] mt-1">
                    {wrapped.lastMile.favoriteOperatorName || 'Ready for your first pickup'}
                  </SafeText>
                  <SafeText allowUnlimited style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200/80 text-[12px] mt-1.5 leading-5">
                    {wrapped.lastMile.travelRequestsCompleted > 0
                      ? `${wrapped.lastMile.travelRequestsCompleted} curated operator booking${wrapped.lastMile.travelRequestsCompleted === 1 ? '' : 's'} coordinated in-app.`
                      : 'Connect with verified tour & airport transfer operators anytime from Trips.'}
                  </SafeText>
                </GlowCard>
              </Animated.View>
            </View>
          )}

          {/* SLIDE 5: DREAM VS. REALITY */}
          {slideIndex === 5 && (
            <View key="slide-5" className="flex-1 justify-center px-6">
              <Animated.View entering={FadeInDown.duration(420)}>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-cyan-300 text-[11px] uppercase tracking-widest">
                  Dream vs. Reality
                </SafeText>
                <SafeText allowUnlimited style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[32px] leading-[38px] mt-2">
                  {'Where your mind\nwandered most'}
                </SafeText>
              </Animated.View>

              <Animated.View entering={FadeInUp.delay(180).duration(450)} className="mt-7 gap-4">
                <GlowCard className="p-5" borderColor="rgba(34, 211, 238, 0.32)">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-cyan-200 text-[11px] uppercase">
                    #1 Dream Destination
                  </SafeText>
                  <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[28px] mt-1">
                    {wrapped.wanderlust.topDreamDestination || wrapped.nextYear.destination}
                  </SafeText>
                  <SafeText allowUnlimited style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200 text-[13px] mt-2 leading-5">
                    {wrapped.wanderlust.dreamVsRealityLine}
                  </SafeText>
                </GlowCard>

                <View className="flex-row gap-3">
                  <View className="flex-1 rounded-2xl bg-white/[0.09] p-4">
                    <AnimatedCounter
                      value={wrapped.wanderlust.savedPlacesCount}
                      style={{ fontFamily: 'Syne_800ExtraBold' }}
                      className="text-amber-300 text-[30px]"
                    />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px]">
                      Places Saved
                    </SafeText>
                  </View>
                  <View className="flex-1 rounded-2xl bg-white/[0.09] p-4">
                    <AnimatedCounter
                      value={wrapped.wanderlust.searchesCount}
                      style={{ fontFamily: 'Syne_800ExtraBold' }}
                      className="text-cyan-300 text-[30px]"
                    />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px]">
                      Explore Searches
                    </SafeText>
                  </View>
                </View>

                {wrapped.wanderlust.topCategories.length > 0 && (
                  <View className="flex-row flex-wrap gap-2">
                    {wrapped.wanderlust.topCategories.map((cat) => (
                      <View key={cat} className="rounded-full bg-white/15 px-3.5 py-1.5 border border-white/15">
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-white text-[11px] capitalize">
                          #{cat}
                        </SafeText>
                      </View>
                    ))}
                  </View>
                )}
              </Animated.View>
            </View>
          )}

          {/* SLIDE 6: EXPLORER RANK & CREW */}
          {slideIndex === 6 && (
            <View key="slide-6" className="flex-1 justify-center items-center px-6">
              <Animated.View entering={ZoomIn.duration(460)} className="items-center">
                <View className="rounded-full bg-amber-400/30 px-4 py-1.5">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[11px] uppercase tracking-widest">
                    TICS Global Standing
                  </SafeText>
                </View>

                <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-amber-300 text-[58px] mt-4">
                  Top {wrapped.rank.percentileTop}%
                </SafeText>
                <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[20px] text-center">
                  of TICS Explorers in {year}
                </SafeText>
              </Animated.View>

              <Animated.View entering={FadeInUp.delay(180).duration(450)} className="w-full mt-8 gap-3">
                <GlowCard className="p-5 flex-row items-center justify-between" borderColor="rgba(251, 191, 36, 0.3)">
                  <View>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] uppercase">
                      Explorer Level {wrapped.rank.level}
                    </SafeText>
                    <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[20px] mt-0.5">
                      {wrapped.rank.levelTitle}
                    </SafeText>
                  </View>
                  <View className="items-end">
                    <AnimatedCounter
                      value={wrapped.rank.totalXP}
                      suffix=" XP"
                      style={{ fontFamily: 'Syne_800ExtraBold' }}
                      className="text-amber-300 text-[22px]"
                    />
                  </View>
                </GlowCard>

                <GlowCard className="p-5 flex-row items-center justify-between">
                  <View className="flex-1 pr-3">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px] uppercase">
                      Travel Crew
                    </SafeText>
                    <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-white text-[17px] mt-0.5">
                      {wrapped.rank.companionsCount > 0
                        ? `Shared journeys with ${wrapped.rank.companionsCount} companion${wrapped.rank.companionsCount === 1 ? '' : 's'}`
                        : 'Solo Trailblazer Mode'}
                    </SafeText>
                  </View>
                  <Ionicons name="people" size={28} color="#FBBF24" />
                </GlowCard>
              </Animated.View>
            </View>
          )}

          {/* SLIDE 7: SHAREABLE PASSPORT CARD + 2027 FORECAST */}
          {slideIndex === 7 && (
            <ScrollView
              key="slide-7"
              className="flex-1 px-5"
              contentContainerStyle={{ paddingTop: 8, paddingBottom: 28, gap: 14 }}
              showsVerticalScrollIndicator={false}
            >
              {/* Boarding Pass / Travel Passport Card */}
              <Animated.View entering={ZoomIn.duration(450)}>
                <GlowCard
                  radius={28}
                  borderColor="rgba(251, 191, 36, 0.55)"
                  overlayOpacity={0.58}
                  className="p-5"
                >
                  <View className="flex-row items-center justify-between">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[11px] tracking-widest uppercase">
                      TICS PASSPORT • {year}
                    </SafeText>
                    <View className="rounded-full bg-amber-400/20 px-2.5 py-0.5">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[10px]">
                        TOP {wrapped.rank.percentileTop}%
                      </SafeText>
                    </View>
                  </View>

                  <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[24px] mt-2">
                    {wrapped.archetype.title}
                  </SafeText>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[12px] mt-0.5">
                    {wrapped.displayName} • Level {wrapped.rank.level} {wrapped.rank.levelTitle}
                  </SafeText>

                  <View className="my-4 h-px bg-white/15" />

                  <View className="flex-row justify-between">
                    <View>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[10px]">
                        DISTANCE
                      </SafeText>
                      <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-amber-300 text-[20px]">
                        {wrapped.stats.totalDistanceKm.toLocaleString()} km
                      </SafeText>
                    </View>
                    <View>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[10px]">
                        TRIPS
                      </SafeText>
                      <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[20px]">
                        {wrapped.stats.totalTrips}
                      </SafeText>
                    </View>
                    <View>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[10px]">
                        COUNTRIES
                      </SafeText>
                      <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[20px]">
                        {Math.max(1, wrapped.stats.countriesCount)}
                      </SafeText>
                    </View>
                  </View>

                  {wrapped.stats.countriesVisited.length > 0 && (
                    <View className="mt-3 flex-row flex-wrap gap-1.5">
                      {wrapped.stats.countriesVisited.slice(0, 6).map((c) => (
                        <View key={c} className="rounded-full bg-white/10 px-2.5 py-0.5">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200 text-[10px]">
                            {c}
                          </SafeText>
                        </View>
                      ))}
                    </View>
                  )}
                </GlowCard>
              </Animated.View>

              {/* Next Year Forecast + Pro Itinerary Teaser */}
              <Animated.View entering={FadeInUp.delay(140).duration(450)}>
                <GlowCard className="p-5" borderColor="rgba(255, 255, 255, 0.2)">
                  <View className="flex-row items-center justify-between">
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[11px] uppercase tracking-widest">
                      Your {wrapped.nextYear.year} Forecast
                    </SafeText>
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-300 text-[11px]">
                      Best in {wrapped.nextYear.bestMonth}
                    </SafeText>
                  </View>
                  <SafeText style={{ fontFamily: 'Syne_800ExtraBold' }} className="text-white text-[22px] mt-1">
                    {wrapped.nextYear.destination}
                  </SafeText>
                  <SafeText allowUnlimited style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200/85 text-[12px] mt-1.5 leading-5">
                    {wrapped.nextYear.reason}
                  </SafeText>

                  {/* Pro 3-Day Itinerary Teaser */}
                  <View className="mt-4 gap-2">
                    <View className="flex-row items-center justify-between">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[10px] uppercase">
                        {wrapped.rank.isPro ? 'TICS Pro 3-Day Blueprint' : 'TICS Pro Preview'}
                      </SafeText>
                      {!wrapped.rank.isPro && <Ionicons name="lock-closed" size={12} color="#FBBF24" />}
                    </View>
                    {(wrapped.rank.isPro
                      ? wrapped.nextYear.proItineraryTeaser
                      : wrapped.nextYear.proItineraryTeaser.slice(0, 1)
                    ).map((line, i) => (
                      <SafeText allowUnlimited key={i} style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200 text-[11px] leading-4">
                        • {line}
                      </SafeText>
                    ))}
                    {!wrapped.rank.isPro && (
                      <Pressable onPress={() => router.push('/premium/benefits' as any)} className="mt-1">
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[11px] underline">
                          Unlock full AI itinerary with TICS Pro →
                        </SafeText>
                      </Pressable>
                    )}
                  </View>
                </GlowCard>
              </Animated.View>

              {/* Share & Plan CTAs */}
              <View className="gap-2.5">
                <Pressable
                  onPress={handleShare}
                  disabled={sharing}
                  className="flex-row items-center justify-center gap-2 rounded-full bg-amber-400 py-6 active:opacity-90"
                >
                  {sharing ? (
                    <ActivityIndicator size="small" color="#020617" />
                  ) : (
                    <Ionicons name="share-social" size={18} color="#020617" />
                  )}
                  <SafeText style={{ fontFamily: 'Syne_700Bold' }} className="text-slate-950 text-[15px]">
                    {sharing ? 'Creating Share Link…' : 'Share My Travel Wrapped'}
                  </SafeText>
                </Pressable>

                {shareFeedback && (
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-center text-amber-200 text-[11px]">
                    {shareFeedback}
                  </SafeText>
                )}

                <View className="flex-row gap-2.5">
                  <Pressable
                    onPress={() => router.push('/trip/add' as any)}
                    className="flex-1 flex-row items-center justify-center gap-2 rounded-full bg-white/15 border border-white/20 py-6"
                  >
                    <Ionicons name="airplane-outline" size={16} color="#FFFFFF" />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-white text-[13px]">
                      Plan {wrapped.nextYear.year} Trip
                    </SafeText>
                  </Pressable>
                  <Pressable
                    onPress={() => setSlideIndex(0)}
                    className="flex-row items-center justify-center gap-1.5 rounded-full bg-white/[0.09] px-5 py-6"
                  >
                    <Ionicons name="play-back" size={15} color="#FFFFFF" />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-white text-[13px]">
                      Replay
                    </SafeText>
                  </Pressable>
                </View>
              </View>
            </ScrollView>
          )}
        </Pressable>

        {/* ── Bottom Navigation Hint ── */}
        {slideIndex < TOTAL_SLIDES - 1 && (
          <View className="flex-row items-center justify-between px-6 pb-3 pt-1">
            <Pressable onPress={goPrev} disabled={slideIndex === 0} style={{ opacity: slideIndex === 0 ? 0.3 : 1 }}>
              <View className="flex-row items-center">
                <MaterialCommunityIcons name="skip-previous-outline" size={14} color="rgb(255 255 255 / 0.75)" />
                <SafeText className='text-white/75 text-[12px] ml-1' style={{ fontFamily: 'ShareTech_400Regular' }}>
                  Back
                </SafeText>
              </View>
            </Pressable>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-white/55 bg-amber-400/30 p-2 px-4 rounded-full text-[11px]">
              {slideIndex + 1} / {TOTAL_SLIDES} • Hold to pause
            </SafeText>
            <Pressable onPress={goNext}>
              <View className="flex-row items-center">
                <SafeText className='text-amber-300 mr-1 text-[12px]' style={{ fontFamily: 'ShareTech_400Regular' }}>
                  Next
                </SafeText>
                <MaterialCommunityIcons name="skip-next-outline" size={14} color="#fcd34d" />
              </View>
            </Pressable>
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  progressRow: {
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  segmentTrack: {
    flex: 1,
    height: 3,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
  },
  segmentFill: {
    height: '100%',
    borderRadius: 99,
    backgroundColor: '#FBBF24',
  },
  ambientOrbTop: {
    position: 'absolute',
    top: -120,
    right: -100,
    width: 320,
    height: 320,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ambientOrbBottom: {
    position: 'absolute',
    bottom: -130,
    left: -110,
    width: 340,
    height: 340,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
