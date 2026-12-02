/**
 * UgandaWildlifeHeroCarousel.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Seamless 5-slide Uganda wildlife background carousel for the Home Screen
 * greeting hero card.
 *
 * True cinema video-transition architecture (100% native UI thread):
 *  - All 5 bundled images stay permanently mounted in GPU memory (never
 *    unmounted/remounted, eliminating decode flashes).
 *  - The incoming slide is ALREADY placed underneath at solid opacity 1.0
 *    before the transition begins.
 *  - As the outgoing slide glides softly out while dissolving (opacity 1 → 0),
 *    total composited opacity remains 1.000 at every frame — ZERO dark dip,
 *    ZERO harsh vertical seam, and ZERO snap-back on finish.
 *  - Fixed-width story progress pills animate with `translateX` on the native
 *    driver (`useNativeDriver: true`) and sync immediately when a slide starts
 *    transitioning — locked 60/120fps with zero width-snapping jitter.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { type PropsWithChildren, useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Image, type ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { SafeText } from '@/src/components/responsive/SafeText';

interface WildlifeSlide {
  id: string;
  source: ImageSource;
  title: string;
  park: string;
}

const UGANDA_WILDLIFE_SLIDES: WildlifeSlide[] = [
  {
    id: 'bwindi-gorilla',
    source: require('../../assets/images/uganda/uganda-gorilla.jpg'),
    title: 'Mountain Gorilla',
    park: 'Bwindi Forest, Uganda',
  },
  {
    id: 'ishasha-lion',
    source: require('../../assets/images/uganda/uganda-lion.jpg'),
    title: 'Tree-Climbing Lion',
    park: 'Queen Elizabeth NP, Uganda',
  },
  {
    id: 'kazinga-elephants',
    source: require('../../assets/images/uganda/uganda-elephants.jpg'),
    title: 'African Elephants',
    park: 'Queen Elizabeth NP, Uganda',
  },
  {
    id: 'murchison-giraffes',
    source: require('../../assets/images/uganda/uganda-giraffes.jpg'),
    title: "Rothschild's Giraffe",
    park: 'Murchison Falls NP, Uganda',
  },
  {
    id: 'uganda-crane',
    source: require('../../assets/images/uganda/uganda-crane.jpg'),
    title: 'Grey Crowned Crane',
    park: 'Western Highlands, Uganda',
  },
];

const SLIDE_COUNT = UGANDA_WILDLIFE_SLIDES.length;
const SLIDE_DURATION_MS = 6200;
const TRANSITION_MS = 950;
const INCOMING_OFFSET_PX = 20;
const OUTGOING_OFFSET_PX = 28;
const INCOMING_SCALE = 1.07;
const REST_DRIFT_SCALE = 1.035;
const BAR_GAP = 6;

interface SlideMotion {
  translateX: Animated.Value;
  scale: Animated.Value;
  opacity: Animated.Value;
}

function createSlideMotions(count: number): SlideMotion[] {
  return Array.from({ length: count }, (_, i) => ({
    translateX: new Animated.Value(i === 1 ? INCOMING_OFFSET_PX : 0),
    scale: new Animated.Value(i === 1 ? INCOMING_SCALE : 1),
    opacity: new Animated.Value(i === 0 || i === 1 ? 1 : 0),
  }));
}

export default function UgandaWildlifeHeroCarousel({ children }: PropsWithChildren) {
  // `topIndex` is the slide on zIndex 2 (the active slide when idle, or the outgoing slide mid-transition).
  // `underIndex` is the pre-placed slide on zIndex 1 (already at opacity 1 underneath).
  // `displayIndex` updates IMMEDIATELY when a transition starts so caption & indicators never lag.
  const [topIndex, setTopIndex] = useState(0);
  const [underIndex, setUnderIndex] = useState(1);
  const [displayIndex, setDisplayIndex] = useState(0);
  const [barWidth, setBarWidth] = useState(300);

  const topRef = useRef(0);
  const underRef = useRef(1);
  const isAnimatingRef = useRef(false);
  const motionsRef = useRef<SlideMotion[]>(createSlideMotions(SLIDE_COUNT));
  const progress = useRef(new Animated.Value(0)).current;
  const labelAnim = useRef(new Animated.Value(1)).current;
  const transitionAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const driftAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const handleBarLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - barWidth) > 1) {
      setBarWidth(w);
    }
  }, [barWidth]);

  /** Start gentle living Ken Burns drift on the currently settled slide. */
  const startDrift = useCallback((index: number) => {
    driftAnimRef.current?.stop();
    const m = motionsRef.current[index];
    if (!m) return;
    const anim = Animated.timing(m.scale, {
      toValue: REST_DRIFT_SCALE,
      duration: SLIDE_DURATION_MS + 1000,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    driftAnimRef.current = anim;
    anim.start();
  }, []);

  /** Quietly place the next standby slide underneath the opaque top slide. */
  const primeStandby = useCallback((current: number) => {
    const standby = (current + 1) % SLIDE_COUNT;
    const motions = motionsRef.current;

    for (let i = 0; i < SLIDE_COUNT; i++) {
      if (i === current) continue;
      if (i === standby) {
        motions[i].translateX.setValue(INCOMING_OFFSET_PX);
        motions[i].scale.setValue(INCOMING_SCALE);
        motions[i].opacity.setValue(1);
      } else {
        motions[i].opacity.setValue(0);
        motions[i].translateX.setValue(0);
        motions[i].scale.setValue(1);
      }
    }
    underRef.current = standby;
    setUnderIndex(standby);
  }, []);

  // Start subtle drift on initial mount
  useEffect(() => {
    startDrift(0);
    return () => {
      driftAnimRef.current?.stop();
      transitionAnimRef.current?.stop();
    };
  }, [startDrift]);

  const goToSlide = useCallback(
    (next: number, explicitDir?: 1 | -1) => {
      if (isAnimatingRef.current) return;
      const current = topRef.current;
      const target = ((next % SLIDE_COUNT) + SLIDE_COUNT) % SLIDE_COUNT;
      if (target === current) return;

      const dir: 1 | -1 = explicitDir ?? (next > current ? 1 : -1);
      const motions = motionsRef.current;
      const fromMotion = motions[current];
      const toMotion = motions[target];
      const needsLayerSwap = underRef.current !== target;

      isAnimatingRef.current = true;
      driftAnimRef.current?.stop();

      // Update caption, counter & indicator IMMEDIATELY so they glide in sync with the video cut
      setDisplayIndex(target);

      // Ensure incoming slide is ALREADY placed underneath at solid opacity 1.0
      toMotion.translateX.setValue(dir * INCOMING_OFFSET_PX);
      toMotion.scale.setValue(INCOMING_SCALE);
      toMotion.opacity.setValue(1);

      if (needsLayerSwap) {
        underRef.current = target;
        setUnderIndex(target);
      }

      const startAnimation = () => {
        labelAnim.stopAnimation();
        labelAnim.setValue(0);

        const easing = Easing.bezier(0.33, 0, 0.2, 1);

        const anim = Animated.parallel([
          // Outgoing slide glides softly out while dissolving smoothly (zero hard seam!)
          Animated.timing(fromMotion.opacity, {
            toValue: 0,
            duration: TRANSITION_MS,
            easing,
            useNativeDriver: true,
          }),
          Animated.timing(fromMotion.translateX, {
            toValue: -dir * OUTGOING_OFFSET_PX,
            duration: TRANSITION_MS,
            easing,
            useNativeDriver: true,
          }),
          // Incoming slide (already solid opacity 1 underneath) settles smoothly into place
          Animated.timing(toMotion.translateX, {
            toValue: 0,
            duration: TRANSITION_MS,
            easing,
            useNativeDriver: true,
          }),
          Animated.timing(toMotion.scale, {
            toValue: 1,
            duration: TRANSITION_MS,
            easing,
            useNativeDriver: true,
          }),
          Animated.timing(labelAnim, {
            toValue: 1,
            duration: 420,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]);

        transitionAnimRef.current = anim;
        anim.start(({ finished }) => {
          isAnimatingRef.current = false;
          transitionAnimRef.current = null;
          if (!finished) return;

          // `target` is ALREADY settled at translateX=0, scale=1, opacity=1.
          // Never reset `target` — only clean up hidden `current` and prime the next standby.
          fromMotion.translateX.setValue(0);
          fromMotion.scale.setValue(1);

          topRef.current = target;
          setTopIndex(target);
          primeStandby(target);
          startDrift(target);
        });
      };

      if (needsLayerSwap) {
        requestAnimationFrame(startAnimation);
      } else {
        startAnimation();
      }
    },
    [labelAnim, primeStandby, startDrift]
  );

  // 100% Native-driver progress bar synced immediately to `displayIndex`
  useEffect(() => {
    progress.stopAnimation();
    progress.setValue(0);

    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: SLIDE_DURATION_MS,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    anim.start(({ finished }) => {
      if (finished) {
        goToSlide(topRef.current + 1, 1);
      }
    });

    return () => anim.stop();
  }, [displayIndex, progress, goToSlide]);

  const activeSlide = UGANDA_WILDLIFE_SLIDES[displayIndex];
  const segmentWidth = Math.max(
    12,
    (barWidth - BAR_GAP * (SLIDE_COUNT - 1)) / SLIDE_COUNT
  );

  return (
    <View
      className="rounded-4xl border border-tics-amber/10 overflow-hidden relative"
      style={{ backgroundColor: '#0d1028' }}
    >
      {/* Permanently mounted wildlife layers — zero remount flicker, zero alpha dip */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {UGANDA_WILDLIFE_SLIDES.map((slide, i) => {
          const motion = motionsRef.current[i];
          const zIndex = i === topIndex ? 2 : i === underIndex ? 1 : 0;
          return (
            <Animated.View
              key={slide.id}
              renderToHardwareTextureAndroid
              style={[
                StyleSheet.absoluteFill,
                {
                  zIndex,
                  opacity: motion.opacity,
                  transform: [
                    { translateX: motion.translateX },
                    { scale: motion.scale },
                  ],
                },
              ]}
            >
              <Image
                source={slide.source}
                contentFit="cover"
                contentPosition="center"
                cachePolicy="memory"
                style={{ width: '100%', height: '100%' }}
              />
            </Animated.View>
          );
        })}

        {/* Editorial dark gradient scrim for crisp foreground legibility */}
        <LinearGradient
          colors={[
            'rgba(10,11,30,0.72)',
            'rgba(10,11,30,0.46)',
            'rgba(10,11,30,0.74)',
            'rgba(10,11,30,0.90)',
          ]}
          locations={[0, 0.35, 0.72, 1]}
          style={[StyleSheet.absoluteFill, { zIndex: 5 }]}
        />
        <LinearGradient
          colors={['rgba(10,11,30,0.05)', 'transparent']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 0.85, y: 0.5 }}
          style={[StyleSheet.absoluteFill, { zIndex: 6 }]}
        />
      </View>

      {/* Foreground greeting + DestinationInsights content */}
      <View className="p-5" style={{ zIndex: 10 }}>
        {children}

        {/* Uganda wildlife caption + 100% native-driver smooth progress pills */}
        <View className="mt-4 p-3 rounded-2xl bg-tics-amber/25 border border-tics-amber/15">
          <View className="flex-row items-center justify-between mb-2.5">
            <Animated.View
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                opacity: labelAnim,
                transform: [
                  {
                    translateY: labelAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [5, 0],
                    }),
                  },
                ],
              }}
            >
              <Ionicons name="paw-outline" size={12} color="#93C5FD" />
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-white/90 text-[11px]"
                numberOfLines={1}
              >
                {activeSlide.title} · {activeSlide.park}
              </SafeText>
            </Animated.View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next Uganda wildlife photo"
              onPress={() => goToSlide(topRef.current + 1, 1)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              className="flex-row items-center gap-1 rounded-full bg-tics-amber/40 border border-tics-amber/30 px-2.5 py-1 active:opacity-75"
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-white/80 text-[10px]"
              >
                {displayIndex + 1}/{SLIDE_COUNT}
              </SafeText>
              <Ionicons name="chevron-forward" size={11} color="#E2E8F0" />
            </Pressable>
          </View>

          {/* Fixed-width equal segments — zero flex-jump, 100% UI-thread translateX fill */}
          <View
            onLayout={handleBarLayout}
            style={{ flexDirection: 'row', gap: BAR_GAP, alignItems: 'center' }}
          >
            {UGANDA_WILDLIFE_SLIDES.map((slide, i) => {
              const isActive = i === displayIndex;
              const isPast = i < displayIndex;
              return (
                <Pressable
                  key={slide.id}
                  onPress={() => goToSlide(i, i > displayIndex ? 1 : -1)}
                  hitSlop={{ top: 8, bottom: 8, left: 2, right: 2 }}
                  style={{
                    flex: 1,
                    height: 3.5,
                    borderRadius: 99,
                    backgroundColor: 'rgba(255,255,255,0.22)',
                    overflow: 'hidden',
                  }}
                >
                  {isActive ? (
                    <Animated.View
                      style={{
                        width: '100%',
                        height: '100%',
                        borderRadius: 99,
                        backgroundColor: '#FFFFFF',
                        transform: [
                          {
                            translateX: progress.interpolate({
                              inputRange: [0, 1],
                              outputRange: [-segmentWidth, 0],
                            }),
                          },
                        ],
                      }}
                    />
                  ) : isPast ? (
                    <View
                      style={{
                        width: '100%',
                        height: '100%',
                        borderRadius: 99,
                        backgroundColor: 'rgba(255,255,255,0.6)',
                      }}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </View>
  );
}
