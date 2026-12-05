/**
 * DestinationCarousel.tsx
 * Calm opacity-crossfade carousel showing destination country images,
 * using the same native-driver crossfade, story progress pills, and swipe
 * logic as UgandaWildlifeHeroCarousel and AddYourTripScreen's AssetCarousel
 * (7s interval, 1s ease-in-out fade, reduced-motion aware).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  type LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';

import { fetchCountryImagesWithLabels, resolveCountry } from '@/src/services/PexelsService';
import type { CountryImage } from '@/src/services/PexelsService';
import type { Trip } from '@/src/store/tripStore';
import { SafeText } from '@/src/components/responsive/SafeText';

const CAROUSEL_HEIGHT = 220;
const IMAGE_BORDER_RADIUS = 24;
const SLIDE_DURATION_MS = 7000;
const TRANSITION_MS = 1000;
const BAR_GAP = 5;

/* ── Pulse Skeleton ────────────────────────────────────────────────────────── */

function SkeletonSlide() {
  const pulse = useRef(new Animated.Value(0.3)).current;
  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.7, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.3, duration: 900, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [pulse]);

  return (
    <Animated.View
      style={{
        width: '100%',
        height: CAROUSEL_HEIGHT,
        borderRadius: IMAGE_BORDER_RADIUS,
        backgroundColor: 'rgba(255,255,255,0.08)',
        opacity: pulse,
      }}
    />
  );
}

/* ── Main Component ────────────────────────────────────────────────────────── */

interface DestinationCarouselProps {
  trip: Trip;
}

export default function DestinationCarousel({ trip }: DestinationCarouselProps) {
  const [countryImages, setCountryImages] = useState<CountryImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [barWidth, setBarWidth] = useState(300);
  const [isDragging, setIsDragging] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);

  const widthRef = useRef(360);
  const activeRef = useRef(0);
  const slidesRef = useRef<CountryImage[]>([]);
  const opacitiesRef = useRef<Animated.Value[]>([]);
  const isDraggingRef = useRef(false);
  const dragTargetRef = useRef<number | null>(null);
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const progress = useRef(new Animated.Value(0)).current;
  const captionAnim = useRef(new Animated.Value(1)).current;

  const resolved = resolveCountry(trip);
  const country = resolved?.country ?? '';
  const countryCode = resolved?.countryCode ?? '';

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

  useEffect(() => {
    if (!country || !countryCode) {
      setLoading(false);
      setFailed(true);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setFailed(false);
        const result = await fetchCountryImagesWithLabels(country, countryCode);
        if (cancelled) return;
        if (result.length === 0) {
          setFailed(true);
        } else {
          opacitiesRef.current = result.map((_, i) => new Animated.Value(i === 0 ? 1 : 0));
          slidesRef.current = result;
          activeRef.current = 0;
          setActiveIndex(0);
          setCountryImages(result);

          result.forEach((img) => {
            if (img.url) {
              Image.prefetch(img.url).catch(() => undefined);
            }
          });
        }
      } catch (err) {
        console.warn('[DestinationCarousel] error:', err);
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [country, countryCode]);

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
    [barWidth],
  );

  const goToSlide = useCallback(
    (next: number, durationOverrideMs?: number) => {
      const total = slidesRef.current.length;
      if (total < 2) return;

      const target = ((next % total) + total) % total;
      if (target === activeRef.current) return;

      activeRef.current = target;
      dragTargetRef.current = null;
      setActiveIndex(target);

      activeAnimRef.current?.stop();

      const opacities = opacitiesRef.current;
      if (reduceMotion) {
        opacities.forEach((val, i) => val.setValue(i === target ? 1 : 0));
        captionAnim.setValue(1);
        return;
      }

      captionAnim.stopAnimation();
      captionAnim.setValue(0);

      const duration = durationOverrideMs ?? TRANSITION_MS;
      const easing = Easing.inOut(Easing.ease);

      const anim = Animated.parallel([
        ...opacities.map((val, i) =>
          Animated.timing(val, {
            toValue: i === target ? 1 : 0,
            duration,
            easing,
            useNativeDriver: true,
          }),
        ),
        Animated.timing(captionAnim, {
          toValue: 1,
          duration: Math.max(240, Math.round(duration * 0.55)),
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]);

      activeAnimRef.current = anim;
      anim.start(() => {
        if (activeAnimRef.current === anim) {
          activeAnimRef.current = null;
        }
      });
    },
    [captionAnim, reduceMotion],
  );

  // 100% native-driver story progress bar synced immediately to `activeIndex`
  useEffect(() => {
    if (countryImages.length < 2 || isDragging) return;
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
      if (finished && !isDraggingRef.current) {
        goToSlide(activeRef.current + 1);
      }
    });

    return () => anim.stop();
  }, [activeIndex, countryImages.length, isDragging, reduceMotion, progress, goToSlide]);

  useEffect(() => {
    return () => {
      activeAnimRef.current?.stop();
    };
  }, []);

  // Interactive horizontal swipe — dragging smoothly crossfades between current
  // and adjacent slide without sliding or zooming the image.
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        slidesRef.current.length > 1 &&
        Math.abs(g.dx) > 8 &&
        Math.abs(g.dx) > Math.abs(g.dy) * 1.15,
      onPanResponderGrant: () => {
        isDraggingRef.current = true;
        setIsDragging(true);
        activeAnimRef.current?.stop();
        dragTargetRef.current = null;
      },
      onPanResponderMove: (_, g) => {
        const total = slidesRef.current.length;
        if (total < 2) return;
        const w = widthRef.current;
        const current = activeRef.current;
        const dir: 1 | -1 = g.dx <= 0 ? 1 : -1;
        const target = ((current + dir) % total + total) % total;
        const opacities = opacitiesRef.current;
        const fromOpacity = opacities[current];
        const toOpacity = opacities[target];
        if (!fromOpacity || !toOpacity) return;

        if (dragTargetRef.current !== target) {
          if (dragTargetRef.current != null && dragTargetRef.current !== current) {
            opacities[dragTargetRef.current]?.setValue(0);
          }
          dragTargetRef.current = target;
        }

        const ratio = Math.min(1, Math.abs(g.dx) / (w * 0.65));
        fromOpacity.setValue(1 - ratio);
        toOpacity.setValue(ratio);
      },
      onPanResponderRelease: (_, g) => {
        isDraggingRef.current = false;
        setIsDragging(false);

        const total = slidesRef.current.length;
        const w = widthRef.current;
        const current = activeRef.current;
        const target = dragTargetRef.current;
        const opacities = opacitiesRef.current;

        if (total < 2 || target == null || target === current) {
          dragTargetRef.current = null;
          return;
        }

        const swipedEnough =
          Math.abs(g.dx) > w * 0.14 || Math.abs(g.vx) > 0.32;

        if (swipedEnough) {
          const remainingRatio = Math.max(0.2, 1 - Math.abs(g.dx) / (w * 0.65));
          const remainingMs = Math.round(Math.max(260, remainingRatio * TRANSITION_MS));
          goToSlide(target, remainingMs);
        } else {
          dragTargetRef.current = null;
          const anim = Animated.parallel(
            opacities.map((val, i) =>
              Animated.timing(val, {
                toValue: i === current ? 1 : 0,
                duration: 280,
                easing: Easing.inOut(Easing.ease),
                useNativeDriver: true,
              }),
            ),
          );
          activeAnimRef.current = anim;
          anim.start(() => {
            if (activeAnimRef.current === anim) {
              activeAnimRef.current = null;
            }
          });
        }
      },
      onPanResponderTerminate: () => {
        isDraggingRef.current = false;
        setIsDragging(false);
        const current = activeRef.current;
        const opacities = opacitiesRef.current;
        dragTargetRef.current = null;
        const anim = Animated.parallel(
          opacities.map((val, i) =>
            Animated.timing(val, {
              toValue: i === current ? 1 : 0,
              duration: 240,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
          ),
        );
        activeAnimRef.current = anim;
        anim.start(() => {
          if (activeAnimRef.current === anim) {
            activeAnimRef.current = null;
          }
        });
      },
    }),
  ).current;

  /* ── Error placeholder ────────────────────────────────────────────────────── */

  if (failed && !loading) {
    return (
      <View
        style={{
          minHeight: 120,
          borderRadius: IMAGE_BORDER_RADIUS,
          borderWidth: 1,
          borderColor: 'rgba(139,92,246,0.2)',
          backgroundColor: 'rgba(139,92,246,0.06)',
          padding: 20,
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: 12,
        }}
      >
        <SafeText
          className="text-tics-amber text-xl"
          style={{ fontFamily: 'ShareTech_400Regular', fontSize: 15, textAlign: 'center' }}
        >
          {country ? `Explore ${country}` : 'Destination images'}
        </SafeText>
        <SafeText
          style={{
            fontFamily: 'ShareTech_400Regular',
            color: '#64748b',
            fontSize: 12,
            marginTop: 6,
            textAlign: 'center',
          }}
        >
          Images unavailable at this time
        </SafeText>
      </View>
    );
  }

  /* ── Loading skeleton ─────────────────────────────────────────────────────── */

  if (loading) {
    return (
      <View style={{ marginBottom: 12 }}>
        <SafeText
          className="ml-2 text-tics-amber"
          style={{ fontFamily: 'ShareTech_400Regular', fontSize: 15, marginBottom: 8 }}
        >
          Explore {country || '...'}
        </SafeText>
        <SkeletonSlide />
      </View>
    );
  }

  /* ── Carousel render ──────────────────────────────────────────────────────── */

  const activeSlide = countryImages[activeIndex];
  const segmentWidth = Math.max(
    10,
    (barWidth - BAR_GAP * (countryImages.length - 1)) / Math.max(1, countryImages.length),
  );

  return (
    <View style={{ marginBottom: 12 }}>
      <SafeText
        className="ml-2 text-tics-amber"
        style={{ fontFamily: 'ShareTech_400Regular', fontSize: 15, marginBottom: 8 }}
      >
        Explore {country}
      </SafeText>

      <View
        onLayout={handleLayout}
        {...panResponder.panHandlers}
        style={{
          width: '100%',
          height: CAROUSEL_HEIGHT,
          borderRadius: IMAGE_BORDER_RADIUS,
          overflow: 'hidden',
          position: 'relative',
          backgroundColor: '#0d1028',
        }}
        className="border border-white/10"
      >
        {/* Permanently mounted destination layers — smooth AuthShell-style opacity crossfade */}
        {countryImages.map((slide, i) => {
          const opacity = opacitiesRef.current[i];
          if (!opacity) return null;
          return (
            <Animated.View
              key={`dest-slide-${i}-${slide.url}`}
              renderToHardwareTextureAndroid
              style={[
                StyleSheet.absoluteFill,
                {
                  opacity,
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
            top: 12,
            left: 12,
            right: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            zIndex: 12,
          }}
        >
          <View className="flex-row items-center gap-1.5 rounded-full bg-tics-amber/45 border border-tics-amber/30 px-3 py-1.5">
            <Ionicons name="compass-outline" size={13} color="#93C5FD" />
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-white/90 text-[11px] tracking-wide"
            >
              {activeIndex + 1} / {countryImages.length}
            </SafeText>
          </View>

          {countryImages.length > 1 && (
            <View className="flex-row items-center gap-1.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous destination photo"
                onPress={() => goToSlide(activeRef.current - 1)}
                className="w-8 h-8 rounded-full bg-tics-amber/45 border border-tics-amber/30 items-center justify-center active:opacity-75"
              >
                <Ionicons name="chevron-back" size={16} color="#F8FAFC" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next destination photo"
                onPress={() => goToSlide(activeRef.current + 1)}
                className="w-8 h-8 rounded-full bg-tics-amber/45 border border-tics-amber/30 items-center justify-center active:opacity-75"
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
            bottom: 12,
            left: 14,
            right: 14,
            zIndex: 12,
          }}
          className='p-3 rounded-2xl bg-tics-amber/35 border border-tics-amber/15'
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
                marginBottom: 8,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Ionicons name="location-outline" size={13} color="#60A5FA" />
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-white text-[14px] tracking-wide"
                numberOfLines={1}
              >
                {activeSlide.label}
              </SafeText>
            </Animated.View>
          ) : null}

          <View
            onLayout={handleBarLayout}
            style={{ flexDirection: 'row', gap: BAR_GAP, alignItems: 'center' }}
          >
            {countryImages.map((slide, i) => {
              const isActive = i === activeIndex;
              const isPast = i < activeIndex;
              return (
                <Pressable
                  key={`dest-seg-${i}-${slide.url}`}
                  onPress={() => goToSlide(i)}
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