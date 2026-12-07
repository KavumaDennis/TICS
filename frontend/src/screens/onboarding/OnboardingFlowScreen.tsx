import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewToken,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  interpolateColor,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { useAppStore } from '@/src/store/appStore';
import { haptics } from '@/src/motion/haptics';
import { SPRING_SNAPPY } from '@/src/motion/tokens';
import {
  CoordinationVisual,
  JourneyHeroVisual,
  MonitoringVisual,
  ParallaxVisualContainer,
  RecoveryVisual,
} from './OnboardingVisuals';

/* ============================================================================
   TICS SIGNATURE BLUE PALETTE
============================================================================ */

const TICS_BLUE = '#1e56cd';
const TICS_BLUE_BRIGHT = '#3B82F6';

/* ============================================================================
   SLIDE DEFINITIONS
============================================================================ */

type SlideItem = {
  id: string;
  eyebrow: string;
  accent: string;
  title: string;
  subtitle: string;
  image: number;
};

const SLIDES: SlideItem[] = [
  {
    id: 'journey',
    eyebrow: '01 · JOURNEY INTELLIGENCE',
    accent: '#60A5FA',
    title: 'Travel Without\nthe Chaos',
    subtitle:
      'Flights, weather, operators, and last-mile pickups unified in one live travel command center.',
    image: require('../../../assets/images/slide1.jpg'),
  },
  {
    id: 'monitoring',
    eyebrow: '02 · PROACTIVE RADAR',
    accent: '#38BDF8',
    title: 'Stay Ahead of\nDisruptions',
    subtitle:
      'Real-time alerts on flight delays, weather shifts, and itinerary changes—before they impact your trip.',
    image: require('../../../assets/images/slide3.jpg'),
  },
  {
    id: 'recovery',
    eyebrow: '03 · SMART RECOVERY',
    accent: '#818CF8',
    title: 'Recover Faster\nin One Tap',
    subtitle:
      'When plans shift, TICS surfaces smarter alternatives and keeps your ground crew updated automatically.',
    image: require('../../../assets/images/slide7.jpg'),
  },
  {
    id: 'coordination',
    eyebrow: '04 · LIVE COORDINATION',
    accent: '#34D399',
    title: 'Every Mile,\nEveryone in Sync',
    subtitle:
      'Share live ETAs with your tour operator and driver so every handoff from runway to destination feels effortless.',
    image: require('../../../assets/images/slide5.jpg'),
  },
];

const AnimatedFlatList = Animated.createAnimatedComponent(FlatList<SlideItem>);

/* ============================================================================
   CROSSFADING PARALLAX + KEN BURNS BACKGROUND LAYER
============================================================================ */

function BackgroundLayer({
  image,
  index,
  scrollX,
  width,
  breathe,
}: {
  image: number;
  index: number;
  scrollX: SharedValue<number>;
  width: number;
  breathe: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
    const opacity = interpolate(scrollX.value, inputRange, [0, 1, 0], Extrapolation.CLAMP);
    const baseScale = interpolate(scrollX.value, inputRange, [1.1, 1.02, 1.1], Extrapolation.CLAMP);
    const kenBurns = interpolate(breathe.value, [0, 1], [0, 0.045]);
    const translateX = interpolate(scrollX.value, inputRange, [24, 0, -24], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ scale: baseScale + kenBurns }, { translateX }],
    };
  });

  return (
    <Animated.View className="absolute inset-0" style={style}>
      <Image
        source={image}
        contentFit="cover"
        cachePolicy="memory-disk"
        style={{ width: '100%', height: '100%' }}
      />
    </Animated.View>
  );
}

/* ============================================================================
   MORPHING PROGRESS DOT (TICS BLUE)
============================================================================ */

function ProgressDot({
  index,
  scrollX,
  width,
  onPress,
}: {
  index: number;
  scrollX: SharedValue<number>;
  width: number;
  onPress: () => void;
}) {
  const dotStyle = useAnimatedStyle(() => {
    const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
    const dotWidth = interpolate(scrollX.value, inputRange, [8, 28, 8], Extrapolation.CLAMP);
    const backgroundColor = interpolateColor(scrollX.value, inputRange, [
      'rgba(147, 197, 253, 0.28)',
      TICS_BLUE_BRIGHT,
      'rgba(147, 197, 253, 0.28)',
    ]);
    return {
      width: dotWidth,
      backgroundColor,
    };
  });

  return (
    <Pressable onPress={onPress} hitSlop={10}>
      <Animated.View className="h-[7px] rounded-full" style={dotStyle} />
    </Pressable>
  );
}

/* ============================================================================
   SLIDE PAGE COMPONENT
============================================================================ */

function SlidePage({
  item,
  index,
  width,
  scrollX,
  isActive,
}: {
  item: SlideItem;
  index: number;
  width: number;
  scrollX: SharedValue<number>;
  isActive: boolean;
}) {
  const textParallax = useAnimatedStyle(() => {
    const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
    const translateX = interpolate(scrollX.value, inputRange, [width * 0.22, 0, -width * 0.22]);
    const opacity = interpolate(scrollX.value, inputRange, [0, 1, 0], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ translateX }],
    };
  });

  const renderVisual = () => {
    switch (item.id) {
      case 'journey':
        return <JourneyHeroVisual isActive={isActive} />;
      case 'monitoring':
        return <MonitoringVisual isActive={isActive} />;
      case 'recovery':
        return <RecoveryVisual isActive={isActive} />;
      case 'coordination':
        return <CoordinationVisual isActive={isActive} />;
      default:
        return null;
    }
  };

  return (
    <View className="flex-1 items-center justify-end px-5 pb-3.5" style={{ width }}>
      <View className="w-full flex-1 items-center justify-center py-2">
        <ParallaxVisualContainer index={index} scrollX={scrollX} width={width}>
          {renderVisual()}
        </ParallaxVisualContainer>
      </View>

      <Animated.View className="w-full items-center gap-2.5 pb-1" style={textParallax}>
        <View
          className="self-center flex-row items-center justify-center gap-2 rounded-full border px-3 py-1.5"
          style={{ borderColor: `${item.accent}10`, backgroundColor: `${item.accent}25` }}
        >
          <View className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: item.accent }} />
          <Text
            className="text-center font-sharetech text-[11px] tracking-widest"
            style={{ color: item.accent }}
          >
            {item.eyebrow}
          </Text>
        </View>

        <Text
          className="text-center text-[31px] leading-[36px] tracking-tight text-tics-text"
          style={{ fontFamily: 'Syne_700Bold' }}
        >
          {item.title}
        </Text>
        <Text className="text-center text-[14.5px] leading-[22px] font-sharetech text-slate-200/80">
          {item.subtitle}
        </Text>
      </Animated.View>
    </View>
  );
}

/* ============================================================================
   MAIN ONBOARDING FLOW SCREEN
============================================================================ */

export default function OnboardingFlowScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const completeOnboarding = useAppStore((s) => s.completeOnboarding);

  const listRef = useRef<FlatList<SlideItem>>(null);
  const scrollX = useSharedValue(0);
  const breathe = useSharedValue(0);
  const primaryBtnScale = useSharedValue(1);
  const [activeIndex, setActiveIndex] = useState(0);

  const isLastSlide = activeIndex === SLIDES.length - 1;

  useEffect(() => {
    breathe.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 7500, easing: Easing.inOut(Easing.sin) }),
        withTiming(0, { duration: 7500, easing: Easing.inOut(Easing.sin) }),
      ),
      -1,
      false,
    );
  }, [breathe]);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollX.value = event.contentOffset.x;
    },
  });

  const onMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = Math.round(e.nativeEvent.contentOffset.x / Math.max(width, 1));
      if (next !== activeIndex && next >= 0 && next < SLIDES.length) {
        setActiveIndex(next);
        haptics.selection();
      }
    },
    [activeIndex, width],
  );

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken<SlideItem>[] }) => {
      const first = viewableItems[0]?.index;
      if (typeof first === 'number' && first >= 0 && first < SLIDES.length) {
        setActiveIndex(first);
      }
    },
  ).current;

  const viewabilityConfig = useRef({ viewAreaCoveragePercentThreshold: 55 }).current;

  const scrollToIndex = useCallback(
    (index: number) => {
      haptics.selection();
      listRef.current?.scrollToOffset({ offset: index * width, animated: true });
      setActiveIndex(index);
    },
    [width],
  );

  const handlePrimaryPress = useCallback(() => {
    haptics.medium();
    if (!isLastSlide) {
      scrollToIndex(activeIndex + 1);
      return;
    }
    completeOnboarding().catch(() => { });
    router.replace('/auth/register' as any);
  }, [activeIndex, completeOnboarding, isLastSlide, router, scrollToIndex]);

  const handleLogin = useCallback(() => {
    haptics.light();
    completeOnboarding().catch(() => { });
    router.replace('/auth/login' as any);
  }, [completeOnboarding, router]);

  const handleSkip = useCallback(() => {
    haptics.light();
    scrollToIndex(SLIDES.length - 1);
  }, [scrollToIndex]);

  const skipStyle = useAnimatedStyle(() => {
    const lastOffset = (SLIDES.length - 1) * width;
    const opacity = interpolate(
      scrollX.value,
      [lastOffset - width * 0.65, lastOffset],
      [1, 0],
      Extrapolation.CLAMP,
    );
    return { opacity };
  });

  const primaryBtnStyle = useAnimatedStyle(() => ({
    transform: [{ scale: primaryBtnScale.value }],
  }));

  return (
    <View className="flex-1 bg-tics-bg">
      {/* Smooth Crossfading Parallax + Ken Burns Photography */}
      {SLIDES.map((slide, idx) => (
        <BackgroundLayer
          key={slide.id}
          image={slide.image}
          index={idx}
          scrollX={scrollX}
          width={width}
          breathe={breathe}
        />
      ))}

      {/* Atmospheric Blue-Tinted Scrim */}
      <LinearGradient
        colors={[
          'rgba(10, 11, 30, 0.99)',
          'rgba(10, 13, 36, 0.66)',
          'rgba(10, 11, 30, 0.92)',
          'rgba(10, 11, 30, 0.99)',
        ]}
        locations={[0, 0.38, 0.72, 1]}
        className="absolute inset-0"
      />

      {/* Persistent Top Chrome */}
      <View
        className="z-10 mt-1 mx-1 flex-row items-center justify-between p-2 bg-tics-amber/35 border border-tics-amber/10 rounded-full"
      >
        <View className="flex-row items-center gap-2 rounded-full bg-tics-amber/35 border border-tics-amber/20  px-2.5 py-3">

          <Ionicons name="paper-plane" size={14} color="#F8FAFC" />

          <Text className="pr-1 font-sharetech text-[15px] tracking-widest text-tics-text">
            TICS
          </Text>
        </View>

        <Animated.View style={skipStyle} pointerEvents={isLastSlide ? 'none' : 'auto'}>
          <Pressable
            onPress={handleSkip}
            hitSlop={12}
            className="flex-row items-center gap-1 rounded-full bg-tics-amber/35 border border-tics-amber/20  px-5 py-3.5"
          >
            <Text className="font-sharetech text-[13px] text-sky-100">Skip</Text>
            <Ionicons name="chevron-forward" size={14} color="rgba(224,242,254,0.85)" />
          </Pressable>
        </Animated.View>
      </View>

      {/* Horizontal Swipeable Pager */}
      <AnimatedFlatList
        ref={listRef}
        data={SLIDES}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={onScroll}
        onMomentumScrollEnd={onMomentumScrollEnd}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        renderItem={({ item, index }) => (
          <SlidePage
            item={item}
            index={index}
            width={width}
            scrollX={scrollX}
            isActive={activeIndex === index}
          />
        )}
      />

      {/* Persistent Bottom Footer Controls */}
      <View
        className="gap-3.5 px-2 pt-2"
        style={{ paddingBottom: Math.max(insets.bottom, 18) }}
      >
        {/* Morphing Blue Step Dots */}
        <View className="mb-0.5 flex-row items-center justify-center gap-2">
          {SLIDES.map((s, idx) => (
            <ProgressDot
              key={s.id}
              index={idx}
              scrollX={scrollX}
              width={width}
              onPress={() => scrollToIndex(idx)}
            />
          ))}
        </View>

        {/* Signature TICS Blue Primary CTA */}
        <Pressable
          onPress={handlePrimaryPress}
          onPressIn={() => {
            primaryBtnScale.value = withSpring(0.96, SPRING_SNAPPY);
          }}
          onPressOut={() => {
            primaryBtnScale.value = withSpring(1, SPRING_SNAPPY);
          }}
        >
          <Animated.View
            className="flex-row items-center justify-center gap-2.5 overflow-hidden rounded-full border border-tics-amber/20 bg-tics-amber/35 px-6 py-6"
            style={primaryBtnStyle}
          >

            <Text className="font-sharetech tracking-wide text-tics-text">
              {isLastSlide ? 'Create an Account' : activeIndex === 0 ? 'Get Started' : 'Continue'}
            </Text>
          </Animated.View>
        </Pressable>


      </View>
    </View>
  );
}
