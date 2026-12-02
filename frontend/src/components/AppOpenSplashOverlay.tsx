import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as SplashScreen from 'expo-splash-screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

const WING_IMAGE = require('../../assets/images/app-open-wing.jpg');

/** Minimum time (ms) the launch screen stays visible before beginning its smooth fade-out. */
const MIN_DISPLAY_MS = 1650;
/** Smooth fade-out duration (ms) revealing the app contents underneath. */
const FADE_OUT_MS = 700;

interface AppOpenSplashOverlayProps {
  /** True once fonts and core app/auth stores have hydrated and the app tree underneath is ready. */
  ready: boolean;
}

/**
 * Full-screen cinematic launch overlay displayed every time the user opens TICS.
 * Shows the sunset airplane wing above clouds with TICS branding, holds smoothly
 * while the app initializes underneath, then dissolves cleanly into the live UI.
 */
export default function AppOpenSplashOverlay({ ready }: AppOpenSplashOverlayProps) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const [mounted, setMounted] = useState(true);
  const [fadingOut, setFadingOut] = useState(false);

  const mountedAtRef = useRef<number>(Date.now());
  const fadeStartedRef = useRef<boolean>(false);

  const containerOpacity = useSharedValue(1);
  const containerScale = useSharedValue(1);
  const bgScale = useSharedValue(reducedMotion ? 1 : 1.06);
  const brandOpacity = useSharedValue(0);
  const brandTranslateY = useSharedValue(reducedMotion ? 0 : 18);
  const taglineOpacity = useSharedValue(0);
  const taglineTranslateY = useSharedValue(reducedMotion ? 0 : 10);

  // Entrance animations on mount
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});

    const enterDuration = reducedMotion ? 220 : 720;
    brandOpacity.value = withDelay(
      80,
      withTiming(1, { duration: enterDuration, easing: Easing.out(Easing.cubic) })
    );
    brandTranslateY.value = withDelay(
      80,
      withTiming(0, { duration: enterDuration, easing: Easing.out(Easing.cubic) })
    );

    taglineOpacity.value = withDelay(
      260,
      withTiming(1, { duration: reducedMotion ? 220 : 620, easing: Easing.out(Easing.cubic) })
    );
    taglineTranslateY.value = withDelay(
      260,
      withTiming(0, { duration: reducedMotion ? 220 : 620, easing: Easing.out(Easing.cubic) })
    );

    if (!reducedMotion) {
      bgScale.value = withTiming(1, {
        duration: MIN_DISPLAY_MS + FADE_OUT_MS,
        easing: Easing.out(Easing.quad),
      });
    }
  }, [bgScale, brandOpacity, brandTranslateY, reducedMotion, taglineOpacity, taglineTranslateY]);

  // Trigger smooth fade-out once app underneath is ready AND minimum display time has elapsed
  useEffect(() => {
    if (!ready || fadeStartedRef.current) return;

    const elapsed = Date.now() - mountedAtRef.current;
    const remaining = Math.max(0, MIN_DISPLAY_MS - elapsed);

    const timer = setTimeout(() => {
      if (fadeStartedRef.current) return;
      fadeStartedRef.current = true;
      setFadingOut(true);

      const duration = reducedMotion ? 320 : FADE_OUT_MS;
      if (!reducedMotion) {
        containerScale.value = withTiming(1.045, {
          duration,
          easing: Easing.inOut(Easing.cubic),
        });
      }
      containerOpacity.value = withTiming(
        0,
        { duration, easing: Easing.inOut(Easing.cubic) },
        (finished) => {
          if (finished) {
            runOnJS(setMounted)(false);
          }
        }
      );
    }, remaining);

    return () => clearTimeout(timer);
  }, [containerOpacity, containerScale, ready, reducedMotion]);

  const containerStyle = useAnimatedStyle(() => ({
    opacity: containerOpacity.value,
    transform: [{ scale: containerScale.value }],
  }));

  const bgStyle = useAnimatedStyle(() => ({
    transform: [{ scale: bgScale.value }],
  }));

  const brandStyle = useAnimatedStyle(() => ({
    opacity: brandOpacity.value,
    transform: [{ translateY: brandTranslateY.value }],
  }));

  const taglineStyle = useAnimatedStyle(() => ({
    opacity: taglineOpacity.value,
    transform: [{ translateY: taglineTranslateY.value }],
  }));

  if (!mounted) return null;

  return (
    <Animated.View
      pointerEvents={fadingOut ? 'none' : 'auto'}
      style={[styles.overlay, containerStyle]}
      accessibilityElementsHidden={fadingOut}
      importantForAccessibility={fadingOut ? 'no-hide-descendants' : 'auto'}
    >
      {/* Full-bleed airplane wing photo with gentle cinematic drift */}
      <Animated.View style={[StyleSheet.absoluteFillObject, bgStyle]}>
        <Image
          source={WING_IMAGE}
          contentFit="cover"
          contentPosition="center"
          priority="high"
          cachePolicy="memory-disk"
          style={StyleSheet.absoluteFillObject}
        />
      </Animated.View>

      {/* Subtle atmospheric veil preserving crisp white logo & bottom tagline legibility */}
      <LinearGradient
        colors={[
          'rgba(46, 67, 94, 0.24)',
          'rgba(58, 78, 108, 0.08)',
          'rgba(18, 24, 38, 0.06)',
          'rgba(12, 17, 30, 0.56)',
        ]}
        locations={[0, 0.35, 0.62, 1]}
        style={StyleSheet.absoluteFillObject}
      />

      {/* Centered upper-sky emblem + TICS wordmark */}
      <Animated.View style={[styles.brandLockup, { top: Math.max(insets.top, 20) + 148 }, brandStyle]}>
        <View style={styles.iconShadow}>
          <Ionicons name="paper-plane" size={58} color="#FFFFFF" />
        </View>
        <Text className='font-sharetech' style={styles.brandText}>TICS</Text>
      </Animated.View>

      {/* Bottom tagline */}
      <Animated.View
        style={[
          styles.taglineWrap,
          { bottom: Math.max(insets.bottom, 18) + 34 },
          taglineStyle,
        ]}
      >
        <Text className='font-sharetech' style={styles.taglineText}>Travel Intelligence &amp; Coordination System</Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: '#1F2A3C',
    overflow: 'hidden',
  },
  brandLockup: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 12,
  },
  iconShadow: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.32,
    shadowRadius: 14,
  },
  brandText: {
    fontSize: 44,
    // fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 3,
    textShadowColor: 'rgba(15, 23, 42, 0.35)',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 16,
  },
  taglineWrap: {
    position: 'absolute',
    left: 28,
    right: 28,
    alignItems: 'center',
  },
  taglineText: {
    fontSize: 13.5,
    // fontWeight: '500',
    letterSpacing: 0.6,
    textAlign: 'center',
    color: 'rgba(255, 255, 255, 0.92)',
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 10,
  },
});
