import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import {
  Animated,
  Easing,
  type LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

import ScreenBackground from '@/src/components/ScreenBackground';
import Card from '@/src/components/Card';
import { Image } from 'expo-image';
import { fetchTravelCarouselImages } from '@/src/services/PexelsService';
import type { TravelImage } from '@/src/services/PexelsService';
import { SafeText } from '@/src/components/responsive/SafeText';


export default function AddYourTripScreen() {
  const router = useRouter();

  return (

    <View className="flex-1 p-1 pb-3">

      <View className='p-2 flex-row items-center gap-3 bg-tics-amber/25 border border-tics-amber/10 rounded-full'>
        <Pressable
          onPress={() => router.back()}
          style={{ width: 46, height: 46 }}
          className="items-center justify-center bg-tics-amber/35 border border-tics-amber/20 rounded-full">
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </Pressable>

        <View>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[17px]">Add your trip</SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[13px] leading-5">Import your trip details.</SafeText>
        </View>
      </View>

      <View className="mt-5 gap-5 px-1">
        <Pressable onPress={() => router.push('/trip/email-sync')} className="">
          <Card accent="blue" className="bg-tics-amber/25 border border-tics-amber/10 rounded-full justify-center px-4 py-4">
            <View className="flex-row items-center">
              <View
                style={{
                  width: 46,
                  height: 46,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                className='rounded-full bg-tics-amber/35 border border-tics-amber/20'
              >
                <Ionicons name="mail" size={22} color="#fff" />
              </View>
              <View className="ml-4 flex-1">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[16px]">Sync from email</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-tics-muted text-[12px] leading-5">Gmail, Outlook</SafeText>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#96C7B3" />
            </View>
          </Card>
        </Pressable>

        <Pressable onPress={() => router.push('/trip/booking-import')}>
          <Card accent="purple" className="bg-tics-amber/25 border border-tics-amber/10 rounded-full justify-center px-4 py-4">
            <View className="flex-row items-center">
              <View
                style={{
                  width: 52,
                  height: 52,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                className='rounded-full bg-tics-amber/35 border border-tics-amber/20'
              >
                <Ionicons name="download" size={22} color="#fff" />
              </View>
              <View className="ml-4 flex-1">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[16px]">Import from booking</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-tics-muted text-[12px] leading-5">Expedia, Booking.com, Skyscanner</SafeText>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#fff" />
            </View>
          </Card>
        </Pressable>

        <Pressable onPress={() => router.push('/trip-input')} className="">
          <Card accent="green" className="bg-tics-amber/25 border border-tics-amber/10 rounded-full justify-center px-4 py-4">
            <View className="flex-row items-center">
              <View
                className='rounded-full bg-tics-amber/35 border border-tics-amber/20'
                style={{
                  width: 52,
                  height: 52,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="create" size={22} color="#fff" />
              </View>
              <View className="ml-4 flex-1">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[16px]">Enter manually</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-2 text-tics-muted text-[12px] leading-5">Manual entry (V1)</SafeText>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#96C7B3" />
            </View>
          </Card>
        </Pressable>
      </View>
      {/* Travel image carousel with overlaid indicators */}
      <View className="flex-1 px-1 mt-4">
        <AssetCarousel />
      </View>

      <Pressable onPress={() => router.replace('/home')} className="mt-auto bg-tics-amber/35 border border-tics-amber/20 rounded-full p-6">
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-center text-[12px] font-semibold text-tics-muted">Skip for now</SafeText>
      </Pressable>
    </View>

  );
}

/* ── Seamless cinema travel carousel (pre-placed layers + native indicators) ── */

const SLIDE_DURATION = 5500;
const TRANSITION_MS = 900;
const INCOMING_OFFSET_PX = 22;
const OUTGOING_OFFSET_PX = 34;
const INCOMING_SCALE = 1.07;
const REST_DRIFT_SCALE = 1.04;
const BAR_GAP = 5;

interface TravelSlideMotion {
  translateX: Animated.Value;
  scale: Animated.Value;
  opacity: Animated.Value;
}

function makeTravelMotions(count: number): TravelSlideMotion[] {
  return Array.from({ length: count }, (_, i) => ({
    translateX: new Animated.Value(i === 1 ? INCOMING_OFFSET_PX : 0),
    scale: new Animated.Value(i === 1 ? INCOMING_SCALE : 1),
    opacity: new Animated.Value(i === 0 || i === 1 ? 1 : 0),
  }));
}

function AssetCarousel() {
  const [slides, setSlides] = useState<TravelImage[]>([]);
  const [loading, setLoading] = useState(true);
  // `topIndex` = zIndex 2 (active when idle, outgoing during transition).
  // `underIndex` = zIndex 1 (already placed underneath at solid opacity 1.0).
  // `displayIndex` updates IMMEDIATELY at transition start so counter, label,
  // and progress bar move in perfect lockstep with the incoming image.
  const [topIndex, setTopIndex] = useState(0);
  const [underIndex, setUnderIndex] = useState(1);
  const [displayIndex, setDisplayIndex] = useState(0);
  const [barWidth, setBarWidth] = useState(300);
  const [isDragging, setIsDragging] = useState(false);

  const widthRef = useRef(360);
  const topRef = useRef(0);
  const underRef = useRef(1);
  const slidesRef = useRef<TravelImage[]>([]);
  const motionsRef = useRef<TravelSlideMotion[]>([]);
  const isAnimatingRef = useRef(false);
  const isDraggingRef = useRef(false);
  const dragTargetRef = useRef<number | null>(null);
  const dragDirRef = useRef<1 | -1>(1);
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const driftAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const progress = useRef(new Animated.Value(0)).current;
  const captionAnim = useRef(new Animated.Value(1)).current;

  /** Gentle continuous cinema drift while resting on a slide. */
  const startDrift = useCallback((index: number) => {
    driftAnimRef.current?.stop();
    const m = motionsRef.current[index];
    if (!m) return;
    const anim = Animated.timing(m.scale, {
      toValue: REST_DRIFT_SCALE,
      duration: SLIDE_DURATION + 1000,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    driftAnimRef.current = anim;
    anim.start();
  }, []);

  // Fetch the same Pexels travel images on mount and prefetch all of them
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const images = await fetchTravelCarouselImages();
        if (!cancelled && images.length > 0) {
          motionsRef.current = makeTravelMotions(images.length);
          slidesRef.current = images;
          topRef.current = 0;
          const initialUnder = images.length > 1 ? 1 : 0;
          underRef.current = initialUnder;
          setTopIndex(0);
          setUnderIndex(initialUnder);
          setDisplayIndex(0);
          setSlides(images);
          startDrift(0);

          images.forEach((img) => {
            if (img.url) {
              Image.prefetch(img.url).catch(() => undefined);
            }
          });
        }
      } catch (err) {
        console.warn('[AddYourTrip] carousel fetch error:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [startDrift]);

  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0 && Math.abs(w - widthRef.current) > 1) {
      widthRef.current = w;
    }
  }, []);

  const handleBarLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0 && Math.abs(w - barWidth) > 1) {
        setBarWidth(w);
      }
    },
    [barWidth]
  );

  /** Silently pre-place the next slide underneath opaque current slide at full opacity. */
  const primeStandby = useCallback((current: number) => {
    const total = slidesRef.current.length;
    if (total < 2) return;
    const standby = (current + 1) % total;
    const motions = motionsRef.current;

    for (let i = 0; i < total; i++) {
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

  /**
   * True video-style cross-dissolve + gentle glide:
   *  - Incoming slide is ALREADY placed underneath at solid opacity 1.0.
   *  - Outgoing slide glides gently out while dissolving (opacity 1 → 0).
   *  - Composited opacity is 1.000 at every single frame: zero hard vertical
   *    seam, zero dark dip, zero blank frame, and immediate caption/indicator sync.
   */
  const goToSlide = useCallback(
    (next: number, explicitDir?: 1 | -1, remainingDurationMs?: number) => {
      const total = slidesRef.current.length;
      if (total < 2 || isAnimatingRef.current) return;

      const current = topRef.current;
      const target = ((next % total) + total) % total;
      if (target === current) return;

      const dir: 1 | -1 = explicitDir ?? (next > current ? 1 : -1);
      const motions = motionsRef.current;
      const fromMotion = motions[current];
      const toMotion = motions[target];
      if (!fromMotion || !toMotion) return;

      isAnimatingRef.current = true;
      driftAnimRef.current?.stop();

      // Sync caption, counter, and indicator bar IMMEDIATELY when the transition begins
      setDisplayIndex(target);

      const wasDraggingIntoTarget = dragTargetRef.current === target;
      const needsLayerSwap = !wasDraggingIntoTarget && underRef.current !== target;

      if (!wasDraggingIntoTarget) {
        toMotion.translateX.setValue(dir * INCOMING_OFFSET_PX);
        toMotion.scale.setValue(INCOMING_SCALE);
        toMotion.opacity.setValue(1);
        if (underRef.current !== target) {
          underRef.current = target;
          setUnderIndex(target);
        }
      }
      dragTargetRef.current = null;

      const startAnimation = () => {
        captionAnim.stopAnimation();
        captionAnim.setValue(0);

        const duration = remainingDurationMs ?? TRANSITION_MS;
        const easing = remainingDurationMs
          ? Easing.out(Easing.cubic)
          : Easing.bezier(0.33, 0, 0.2, 1);

        const anim = Animated.parallel([
          // Outgoing glides gently & dissolves cleanly into the already-placed image underneath
          Animated.timing(fromMotion.opacity, {
            toValue: 0,
            duration,
            easing,
            useNativeDriver: true,
          }),
          Animated.timing(fromMotion.translateX, {
            toValue: -dir * OUTGOING_OFFSET_PX,
            duration,
            easing,
            useNativeDriver: true,
          }),
          // Incoming (already at solid opacity 1.0 underneath) glides smoothly into rest
          Animated.timing(toMotion.translateX, {
            toValue: 0,
            duration,
            easing,
            useNativeDriver: true,
          }),
          Animated.timing(toMotion.scale, {
            toValue: 1,
            duration,
            easing,
            useNativeDriver: true,
          }),
          Animated.timing(captionAnim, {
            toValue: 1,
            duration: Math.max(240, Math.round(duration * 0.55)),
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
        ]);

        activeAnimRef.current = anim;
        anim.start(({ finished }) => {
          isAnimatingRef.current = false;
          activeAnimRef.current = null;
          if (!finished) return;

          // `target` is ALREADY resting at translateX=0, scale=1, opacity=1.
          // Never touch `target` — only reset hidden `current` and prime the next standby.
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
    [captionAnim, primeStandby, startDrift]
  );

  // 100% native-driver story progress bar synced immediately to `displayIndex`
  useEffect(() => {
    if (slides.length < 2 || isDragging) return;
    progress.stopAnimation();
    progress.setValue(0);

    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: SLIDE_DURATION,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    anim.start(({ finished }) => {
      if (finished && !isDraggingRef.current) {
        goToSlide(topRef.current + 1, 1);
      }
    });

    return () => anim.stop();
  }, [displayIndex, slides.length, isDragging, progress, goToSlide]);

  useEffect(() => {
    return () => {
      activeAnimRef.current?.stop();
      driftAnimRef.current?.stop();
    };
  }, []);

  // Interactive horizontal swipe — dragging softly glides & dissolves the top
  // slide to reveal the pre-placed next/previous image underneath with zero seam.
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        !isAnimatingRef.current &&
        slidesRef.current.length > 1 &&
        Math.abs(g.dx) > 8 &&
        Math.abs(g.dx) > Math.abs(g.dy) * 1.15,
      onPanResponderGrant: () => {
        isDraggingRef.current = true;
        setIsDragging(true);
        driftAnimRef.current?.stop();
        dragTargetRef.current = null;
      },
      onPanResponderMove: (_, g) => {
        const total = slidesRef.current.length;
        if (total < 2) return;
        const w = widthRef.current;
        const current = topRef.current;
        const dir: 1 | -1 = g.dx <= 0 ? 1 : -1;
        const target = ((current + dir) % total + total) % total;
        const motions = motionsRef.current;
        const fromMotion = motions[current];
        const toMotion = motions[target];
        if (!fromMotion || !toMotion) return;

        if (dragTargetRef.current !== target) {
          if (dragTargetRef.current != null && dragTargetRef.current !== current) {
            motions[dragTargetRef.current]?.opacity.setValue(0);
          }
          dragTargetRef.current = target;
          dragDirRef.current = dir;
          toMotion.opacity.setValue(1);
          underRef.current = target;
          setUnderIndex(target);
        }

        const ratio = Math.min(1, Math.abs(g.dx) / (w * 0.65));
        fromMotion.translateX.setValue(-dir * OUTGOING_OFFSET_PX * ratio);
        fromMotion.opacity.setValue(Math.max(0.05, 1 - ratio));
        toMotion.translateX.setValue(dir * INCOMING_OFFSET_PX * (1 - ratio));
        toMotion.scale.setValue(1 + (INCOMING_SCALE - 1) * (1 - ratio));
      },
      onPanResponderRelease: (_, g) => {
        isDraggingRef.current = false;
        setIsDragging(false);

        const total = slidesRef.current.length;
        const w = widthRef.current;
        const current = topRef.current;
        const target = dragTargetRef.current;
        const dir = dragDirRef.current;
        const motions = motionsRef.current;

        if (total < 2 || target == null || target === current) {
          dragTargetRef.current = null;
          return;
        }

        const swipedEnough =
          Math.abs(g.dx) > w * 0.14 || Math.abs(g.vx) > 0.32;

        if (swipedEnough) {
          const remainingRatio = Math.max(0.2, 1 - Math.abs(g.dx) / (w * 0.65));
          const remainingMs = Math.round(Math.max(260, remainingRatio * 520));
          goToSlide(target, dir, remainingMs);
        } else {
          const fromMotion = motions[current];
          const toMotion = motions[target];
          dragTargetRef.current = null;
          if (!fromMotion || !toMotion) return;

          Animated.parallel([
            Animated.timing(fromMotion.translateX, {
              toValue: 0,
              duration: 260,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(fromMotion.opacity, {
              toValue: 1,
              duration: 260,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(toMotion.translateX, {
              toValue: dir * INCOMING_OFFSET_PX,
              duration: 260,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.timing(toMotion.scale, {
              toValue: INCOMING_SCALE,
              duration: 260,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
          ]).start(() => {
            primeStandby(current);
            startDrift(current);
          });
        }
      },
      onPanResponderTerminate: () => {
        isDraggingRef.current = false;
        setIsDragging(false);
        const current = topRef.current;
        const fromMotion = motionsRef.current[current];
        dragTargetRef.current = null;
        if (fromMotion) {
          Animated.parallel([
            Animated.timing(fromMotion.translateX, {
              toValue: 0,
              duration: 240,
              useNativeDriver: true,
            }),
            Animated.timing(fromMotion.opacity, {
              toValue: 1,
              duration: 240,
              useNativeDriver: true,
            }),
          ]).start(() => {
            primeStandby(current);
            startDrift(current);
          });
        }
      },
    })
  ).current;

  // Loading placeholder
  if (loading || slides.length === 0) {
    return (
      <View style={{ flex: 1, marginBottom: 12, borderRadius: 34, overflow: 'hidden' }}>
        <View className="flex-1 bg-tics-amber/20 border border-tics-amber/15 rounded-4xl items-center justify-center">
          <Ionicons name="airplane-outline" size={28} color="rgba(148,163,184,0.45)" />
        </View>
      </View>
    );
  }

  const activeSlide = slides[displayIndex];
  const segmentWidth = Math.max(
    10,
    (barWidth - BAR_GAP * (slides.length - 1)) / slides.length
  );

  return (
    <View style={{ marginBottom: 12, flex: 1 }}>
      <View
        onLayout={handleLayout}
        {...panResponder.panHandlers}
        style={{
          flex: 1,
          overflow: 'hidden',
          position: 'relative',
          backgroundColor: '#0d1028',
        }}
        className="rounded-4xl border border-white/10"
      >
        {/* Permanently mounted travel images — zero blank flicker, zero vertical seam */}
        {slides.map((slide, i) => {
          const motion = motionsRef.current[i];
          if (!motion) return null;
          const zIndex = i === topIndex ? 2 : i === underIndex ? 1 : 0;
          return (
            <Animated.View
              key={`travel-slide-${i}-${slide.url}`}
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
                source={{ uri: slide.url }}
                contentFit="cover"
                cachePolicy="memory-disk"
                style={{ width: '100%', height: '100%' }}
              />
            </Animated.View>
          );
        })}

        {/* Editorial dark vignette for crisp text & controls */}
        <LinearGradient
          colors={['rgba(10,11,30,0.42)', 'transparent', 'transparent', 'rgba(10,11,30,0.82)']}
          locations={[0, 0.25, 0.58, 1]}
          style={[StyleSheet.absoluteFill, { zIndex: 5 }]}
          pointerEvents="none"
        />

        {/* Top bar: synchronized counter + prev/next controls */}
        <View
          style={{
            position: 'absolute',
            top: 14,
            left: 14,
            right: 14,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            zIndex: 12,
          }}
        >
          <View className="flex-row items-center gap-1.5 rounded-full bg-black/45 border border-white/15 px-3 py-1.5">
            <Ionicons name="compass-outline" size={13} color="#93C5FD" />
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-white/90 text-[11px] tracking-wide"
            >
              {displayIndex + 1} / {slides.length}
            </SafeText>
          </View>

          {slides.length > 1 && (
            <View className="flex-row items-center gap-1.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous travel destination"
                onPress={() => goToSlide(topRef.current - 1, -1)}
                className="w-8 h-8 rounded-full bg-black/45 border border-white/15 items-center justify-center active:opacity-75"
              >
                <Ionicons name="chevron-back" size={16} color="#F8FAFC" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next travel destination"
                onPress={() => goToSlide(topRef.current + 1, 1)}
                className="w-8 h-8 rounded-full bg-black/45 border border-white/15 items-center justify-center active:opacity-75"
              >
                <Ionicons name="chevron-forward" size={16} color="#F8FAFC" />
              </Pressable>
            </View>
          )}
        </View>

        {/* Bottom caption + 100% native-driver fixed-width story progress pills */}
        <View
          style={{
            position: 'absolute',
            bottom: 14,
            left: 16,
            right: 16,
            zIndex: 12,
          }}
        >
          {activeSlide?.label ? (
            <Animated.View
              style={{
                opacity: captionAnim,
                transform: [
                  {
                    translateY: captionAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [6, 0],
                    }),
                  },
                ],
                marginBottom: 10,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Ionicons name="location-outline" size={14} color="#60A5FA" />
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-white text-[15px] tracking-wide"
                numberOfLines={1}
              >
                {activeSlide.label}
              </SafeText>
            </Animated.View>
          ) : null}

          {/* Equal-width segments (zero flex snapping) + native translateX fill */}
          <View
            onLayout={handleBarLayout}
            style={{ flexDirection: 'row', gap: BAR_GAP, alignItems: 'center' }}
          >
            {slides.map((slide, i) => {
              const isActive = i === displayIndex;
              const isPast = i < displayIndex;
              return (
                <Pressable
                  key={`seg-${i}-${slide.url}`}
                  onPress={() => goToSlide(i, i > displayIndex ? 1 : -1)}
                  hitSlop={{ top: 10, bottom: 10, left: 2, right: 2 }}
                  style={{
                    flex: 1,
                    height: 3.5,
                    borderRadius: 99,
                    backgroundColor: 'rgba(255,255,255,0.26)',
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
                        backgroundColor: 'rgba(255,255,255,0.65)',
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