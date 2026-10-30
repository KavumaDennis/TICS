import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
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

/* ── Travel carousel with crossfade + Ken Burns animation ─────────────────── */

const SLIDE_DURATION = 6000;
const CROSSFADE_MS = 900;
const KEN_BURNS_MS = SLIDE_DURATION + 1200;
const DOT_SIZE = 5;
const DOT_SLOT = 18; // width of the sliding active pill
const DOT_GAP = 6;
const DOT_PITCH = DOT_SLOT + DOT_GAP;

function AssetCarousel() {
  const [slides, setSlides] = useState<TravelImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [outgoingIndex, setOutgoingIndex] = useState<number | null>(null);
  const fade = useRef(new Animated.Value(1)).current;
  const dotOffset = useRef(new Animated.Value(0)).current;
  const activeIndexRef = useRef(0);
  const slidesRef = useRef<TravelImage[]>([]);
  const outgoingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { activeIndexRef.current = activeIndex; }, [activeIndex]);
  useEffect(() => { slidesRef.current = slides; }, [slides]);

  // Fetch travel images from Pexels API on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        const images = await fetchTravelCarouselImages();
        if (!cancelled && images.length > 0) {
          setSlides(images);
        }
      } catch (err) {
        console.warn('[AddYourTrip] carousel fetch error:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Crossfade to a slide: the previous image fades out while the next
  // fades in, so there is never a blank frame between transitions.
  const goToSlide = useCallback((next: number) => {
    const total = slidesRef.current.length;
    if (total < 2) return;

    const target = ((next % total) + total) % total;
    if (target === activeIndexRef.current) return;

    setOutgoingIndex(activeIndexRef.current);
    setActiveIndex(target);

    fade.stopAnimation();
    fade.setValue(0);
    Animated.timing(fade, {
      toValue: 1,
      duration: CROSSFADE_MS,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: true,
    }).start();

    Animated.spring(dotOffset, {
      toValue: target * DOT_PITCH,
      useNativeDriver: true,
      friction: 9,
      tension: 70,
    }).start();

    if (outgoingTimer.current) clearTimeout(outgoingTimer.current);
    outgoingTimer.current = setTimeout(() => setOutgoingIndex(null), CROSSFADE_MS + 60);
  }, [fade, dotOffset]);

  // Auto-advance; the timer restarts after every slide change (including taps)
  useEffect(() => {
    if (slides.length < 2) return;
    const timer = setTimeout(() => goToSlide(activeIndexRef.current + 1), SLIDE_DURATION);
    return () => clearTimeout(timer);
  }, [activeIndex, slides.length, goToSlide]);

  // Keep the index valid if the slide list ever changes underneath us
  useEffect(() => {
    if (slides.length > 0 && activeIndex >= slides.length) {
      setActiveIndex(0);
      setOutgoingIndex(null);
      fade.setValue(1);
      dotOffset.setValue(0);
    }
  }, [slides.length, activeIndex, fade, dotOffset]);

  useEffect(() => () => {
    if (outgoingTimer.current) clearTimeout(outgoingTimer.current);
  }, []);

  // Loading skeleton
  if (loading || slides.length === 0) {
    return (
      <View style={{ flex: 1, borderRadius: 32, overflow: 'hidden' }}>
        <View style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.06)' }} />
      </View>
    );
  }

  const outgoingSlide = outgoingIndex != null ? slides[outgoingIndex] : null;

  return (
    <View style={{ marginBottom: 12, flex: 1 }}>
      <View
        style={{
          flex: 1,
          overflow: 'hidden',
          position: 'relative',
        }}
        className='rounded-4xl'
      >
        {/* Outgoing layer: fades away while the new slide fades in */}
        {outgoingSlide ? (
          <SlideLayer
            key={`slide-${outgoingIndex}`}
            uri={outgoingSlide.url}
            style={{
              opacity: fade.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
            }}
          />
        ) : null}

        {/* Active layer */}
        <SlideLayer
          key={`slide-${activeIndex}`}
          uri={slides[activeIndex].url}
          style={{ opacity: fade }}
        />

        {/* Tap anywhere on the image to advance */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next travel image"
          onPress={() => goToSlide(activeIndexRef.current + 1)}
          style={StyleSheet.absoluteFill}
        />

        {/* Overlaid dot indicators with a sliding pill */}
        <View
          style={{
            position: 'absolute',
            bottom: 0, left: 0, right: 0,
            height: 40,
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 10,
          }}
        >
          <View style={{ flexDirection: 'row', gap: DOT_GAP, alignItems: 'center' }}>
            {slides.map((_, i) => (
              <View
                key={i}
                style={{
                  width: DOT_SLOT,
                  height: DOT_SIZE,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <View
                  style={{
                    width: DOT_SIZE,
                    height: DOT_SIZE,
                    borderRadius: DOT_SIZE / 2,
                    backgroundColor: 'rgba(255,255,255,0.45)',
                    opacity: i === activeIndex ? 0 : 1,
                  }}
                />
              </View>
            ))}
            <Animated.View
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: DOT_SLOT,
                height: DOT_SIZE,
                borderRadius: DOT_SIZE / 2,
                backgroundColor: '#ffffff',
                transform: [{ translateX: dotOffset }],
              }}
            />
          </View>
        </View>

        {/* Gradient overlay for carousel */}
        <LinearGradient
          colors={['transparent', 'rgba(59,130,246,0.25)', 'rgba(139,92,246,0.15)', 'rgba(10,11,30,0.55)']}
          style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 100 }}
          pointerEvents="none"
        />
        <LinearGradient
          colors={['rgba(59,130,246,0.15)', 'transparent']}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 60 }}
          pointerEvents="none"
        />
      </View>
    </View>
  );
}

/** One carousel image with a slow Ken Burns zoom that runs while mounted. */
function SlideLayer({
  uri,
  style,
}: {
  uri: string;
  style: { opacity: Animated.Value | Animated.AnimatedInterpolation<number> };
}) {
  const zoom = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.timing(zoom, {
      toValue: 1,
      duration: KEN_BURNS_MS,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [zoom]);

  const animatedStyle: Animated.WithAnimatedValue<ViewStyle> = {
    ...style,
    transform: [
      {
        scale: zoom.interpolate({ inputRange: [0, 1], outputRange: [1.05, 1.16] }),
      },
    ],
  };

  return (
    <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]}>
      <Image
        source={{ uri }}
        contentFit="cover"
        transition={300}
        style={{ width: '100%', height: '100%' }}
      />
    </Animated.View>
  );
}