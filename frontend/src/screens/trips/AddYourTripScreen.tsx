import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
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

/* ── Calm crossfade travel carousel (matching web portal AuthShell) ── */

const SLIDE_DURATION = 7000;
const TRANSITION_MS = 1000;
const BAR_GAP = 5;

function AssetCarousel() {
  const [slides, setSlides] = useState<TravelImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [barWidth, setBarWidth] = useState(300);
  const [isDragging, setIsDragging] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);

  const widthRef = useRef(360);
  const activeRef = useRef(0);
  const slidesRef = useRef<TravelImage[]>([]);
  const opacitiesRef = useRef<Animated.Value[]>([]);
  const isDraggingRef = useRef(false);
  const dragTargetRef = useRef<number | null>(null);
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const progress = useRef(new Animated.Value(0)).current;
  const captionAnim = useRef(new Animated.Value(1)).current;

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

  // Fetch the same Pexels travel images on mount and prefetch all of them
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const images = await fetchTravelCarouselImages();
        if (!cancelled && images.length > 0) {
          opacitiesRef.current = images.map((_, i) => new Animated.Value(i === 0 ? 1 : 0));
          slidesRef.current = images;
          activeRef.current = 0;
          setActiveIndex(0);
          setSlides(images);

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
  }, []);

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
          })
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
    [captionAnim, reduceMotion]
  );

  // 100% native-driver story progress bar synced immediately to `activeIndex`
  useEffect(() => {
    if (slides.length < 2 || isDragging) return;
    progress.stopAnimation();
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }

    progress.setValue(0);

    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: SLIDE_DURATION,
      easing: Easing.linear,
      useNativeDriver: true,
    });

    anim.start(({ finished }) => {
      if (finished && !isDraggingRef.current) {
        goToSlide(activeRef.current + 1);
      }
    });

    return () => anim.stop();
  }, [activeIndex, slides.length, isDragging, reduceMotion, progress, goToSlide]);

  useEffect(() => {
    return () => {
      activeAnimRef.current?.stop();
    };
  }, []);

  // Interactive horizontal swipe — dragging smoothly crossfades between current
  // and adjacent slide without sliding/zooming the image.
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
              })
            )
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
            })
          )
        );
        activeAnimRef.current = anim;
        anim.start(() => {
          if (activeAnimRef.current === anim) {
            activeAnimRef.current = null;
          }
        });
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

  const activeSlide = slides[activeIndex];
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
        {/* Permanently mounted travel images — smooth AuthShell-style opacity crossfade */}
        {slides.map((slide, i) => {
          const opacity = opacitiesRef.current[i];
          if (!opacity) return null;
          return (
            <Animated.View
              key={`travel-slide-${i}-${slide.url}`}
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
              {activeIndex + 1} / {slides.length}
            </SafeText>
          </View>

          {slides.length > 1 && (
            <View className="flex-row items-center gap-1.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous travel destination"
                onPress={() => goToSlide(activeRef.current - 1)}
                className="w-8 h-8 rounded-full bg-black/45 border border-white/15 items-center justify-center active:opacity-75"
              >
                <Ionicons name="chevron-back" size={16} color="#F8FAFC" />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next travel destination"
                onPress={() => goToSlide(activeRef.current + 1)}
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
              const isActive = i === activeIndex;
              const isPast = i < activeIndex;
              return (
                <Pressable
                  key={`seg-${i}-${slide.url}`}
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