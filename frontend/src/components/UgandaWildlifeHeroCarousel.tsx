/**
 * UgandaWildlifeHeroCarousel.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Calm 5-slide Uganda wildlife background carousel for the Home Screen
 * greeting hero card, using the same pure opacity crossfade as the web portal's
 * AuthShell (7s interval, 1s ease-in-out fade, reduced-motion aware).
 *
 *  - All 5 bundled images stay permanently mounted in GPU memory (`cachePolicy="memory"`).
 *  - Pure native-driver opacity crossfade (`useNativeDriver: true`) — no slide
 *    offset or zoom distortion, and instant interruptible transitions on tap.
 *  - Fixed-width story progress pills animate with `translateX` on the native
 *    driver and sync immediately when the active slide changes.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { type PropsWithChildren, useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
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
const SLIDE_DURATION_MS = 7000;
const TRANSITION_MS = 1000;
const BAR_GAP = 6;

export default function UgandaWildlifeHeroCarousel({ children }: PropsWithChildren) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [barWidth, setBarWidth] = useState(300);
  const [reduceMotion, setReduceMotion] = useState(false);

  const activeRef = useRef(0);
  const opacitiesRef = useRef<Animated.Value[]>(
    UGANDA_WILDLIFE_SLIDES.map((_, i) => new Animated.Value(i === 0 ? 1 : 0))
  );
  const progress = useRef(new Animated.Value(0)).current;
  const labelAnim = useRef(new Animated.Value(1)).current;
  const transitionAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(enabled);
      })
      .catch(() => undefined);

    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      setReduceMotion(enabled);
    });
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  const handleBarLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - barWidth) > 1) {
      setBarWidth(w);
    }
  }, [barWidth]);

  useEffect(() => {
    return () => {
      transitionAnimRef.current?.stop();
    };
  }, []);

  const goToSlide = useCallback(
    (next: number) => {
      const target = ((next % SLIDE_COUNT) + SLIDE_COUNT) % SLIDE_COUNT;
      if (target === activeRef.current) return;

      activeRef.current = target;
      setActiveIndex(target);

      transitionAnimRef.current?.stop();

      const opacities = opacitiesRef.current;
      if (reduceMotion) {
        opacities.forEach((val, i) => val.setValue(i === target ? 1 : 0));
        labelAnim.setValue(1);
        return;
      }

      labelAnim.stopAnimation();
      labelAnim.setValue(0);

      const easing = Easing.inOut(Easing.ease);
      const anim = Animated.parallel([
        ...opacities.map((val, i) =>
          Animated.timing(val, {
            toValue: i === target ? 1 : 0,
            duration: TRANSITION_MS,
            easing,
            useNativeDriver: true,
          })
        ),
        Animated.timing(labelAnim, {
          toValue: 1,
          duration: 420,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]);

      transitionAnimRef.current = anim;
      anim.start(() => {
        if (transitionAnimRef.current === anim) {
          transitionAnimRef.current = null;
        }
      });
    },
    [labelAnim, reduceMotion]
  );

  // 100% Native-driver progress bar synced immediately to `activeIndex`
  useEffect(() => {
    progress.stopAnimation();
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }

    progress.setValue(0);

    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: SLIDE_DURATION_MS,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    anim.start(({ finished }) => {
      if (finished) {
        goToSlide(activeRef.current + 1);
      }
    });

    return () => anim.stop();
  }, [activeIndex, reduceMotion, progress, goToSlide]);

  const activeSlide = UGANDA_WILDLIFE_SLIDES[activeIndex];
  const segmentWidth = Math.max(
    12,
    (barWidth - BAR_GAP * (SLIDE_COUNT - 1)) / SLIDE_COUNT
  );

  return (
    <View
      className="rounded-4xl border border-tics-amber/10 overflow-hidden relative"
      style={{ backgroundColor: '#0d1028' }}
    >
      {/* Permanently mounted wildlife layers — smooth AuthShell-style opacity crossfade */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {UGANDA_WILDLIFE_SLIDES.map((slide, i) => (
          <Animated.View
            key={slide.id}
            renderToHardwareTextureAndroid
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: opacitiesRef.current[i],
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
        ))}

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
        <View className="mt-4 p-3 rounded-3xl bg-tics-amber/25 border border-tics-amber/15">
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
              onPress={() => goToSlide(activeRef.current + 1)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              className="flex-row items-center gap-1 rounded-full bg-tics-amber/40 border border-tics-amber/30 px-2.5 py-1 active:opacity-75"
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-white/80 text-[10px]"
              >
                {activeIndex + 1}/{SLIDE_COUNT}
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
              const isActive = i === activeIndex;
              const isPast = i < activeIndex;
              return (
                <Pressable
                  key={slide.id}
                  onPress={() => goToSlide(i)}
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
