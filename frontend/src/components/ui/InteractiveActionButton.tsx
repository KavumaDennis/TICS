/**
 * InteractiveActionButton.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Silky-smooth, single-clock UI-thread choreographed button system for TICS:
 *
 *   1. Cushioned spring press-in & release (no twitchy timing jumps)
 *   2. Single-SharedValue staggered wave exit of icon & label (zero timer drift)
 *   3. Continuous sine-wave 3-dot loader dropping in from above & gliding out
 *      downward (never snaps on exit)
 *   4. Single-SharedValue ballistic confetti / micro-spark burst + continuous
 *      two-stroke AnimatedCheckmark draw-in + spring success reveal
 *
 * Preserves each button's existing visual appearance (`className`, `style`,
 * `textClassName`, `textColor`, `icon`) — only upgrading how it interacts.
 * Respects OS Reduce Motion and triggers TICS haptics.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { SafeText } from '@/src/components/responsive/SafeText';
import { haptics } from '@/src/motion/haptics';

export type ButtonEffect = 'celebrate' | 'spark' | 'pulse';

/* ── Smooth Motion Curves ──────────────────────────────────────────────────── */

const EASE_SMOOTH_OUT = Easing.bezier(0.22, 1, 0.36, 1);
const EASE_SMOOTH_IN_OUT = Easing.bezier(0.4, 0, 0.2, 1);

const SPRING_PRESS_IN = { damping: 24, stiffness: 360, mass: 0.65 };
const SPRING_RELEASE = { damping: 18, stiffness: 260, mass: 0.75 };
const SPRING_REVEAL = { damping: 20, stiffness: 280, mass: 0.72 };
const SPRING_CELEBRATE = { damping: 14, stiffness: 290, mass: 0.68 };

/* ── Pure-Reanimated Checkmark Draw-In ─────────────────────────────────────── */

export function AnimatedCheckmark({
  size = 18,
  color = '#22C55E',
  strokeWidth = 2.4,
  active = true,
}: {
  size?: number;
  color?: string;
  strokeWidth?: number;
  active?: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const drawProgress = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    if (!active) {
      drawProgress.value = withTiming(0, { duration: 120, easing: EASE_SMOOTH_OUT });
      return;
    }
    if (reducedMotion) {
      drawProgress.value = 1;
      return;
    }
    drawProgress.value = 0;
    drawProgress.value = withDelay(
      60,
      withTiming(1, { duration: 310, easing: EASE_SMOOTH_OUT }),
    );
  }, [active, drawProgress, reducedMotion]);

  const shortLen = size * 0.36;
  const longLen = size * 0.68;

  // One continuous stroke timeline: [0..0.38] draws short leg, [0.32..1.0] draws long leg
  const shortStyle = useAnimatedStyle(() => {
    const t = interpolate(drawProgress.value, [0, 0.38], [0, 1], Extrapolation.CLAMP);
    return {
      width: t * shortLen,
      opacity: interpolate(t, [0, 0.08], [0, 1], Extrapolation.CLAMP),
    };
  });

  const longStyle = useAnimatedStyle(() => {
    const t = interpolate(drawProgress.value, [0.32, 1], [0, 1], Extrapolation.CLAMP);
    return {
      width: t * longLen,
      opacity: interpolate(t, [0, 0.08], [0, 1], Extrapolation.CLAMP),
    };
  });

  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      <View
        style={{
          position: 'absolute',
          left: size * 0.14,
          top: size * 0.46,
          width: shortLen,
          height: strokeWidth,
          transform: [{ rotate: '45deg' }],
          overflow: 'hidden',
        }}
      >
        <Animated.View
          style={[
            {
              height: strokeWidth,
              borderRadius: strokeWidth / 2,
              backgroundColor: color,
            },
            shortStyle,
          ]}
        />
      </View>

      <View
        style={{
          position: 'absolute',
          left: size * 0.32,
          top: size * 0.45,
          width: longLen,
          height: strokeWidth,
          transform: [{ rotate: '-45deg' }],
          overflow: 'hidden',
        }}
      >
        <Animated.View
          style={[
            {
              height: strokeWidth,
              borderRadius: strokeWidth / 2,
              backgroundColor: color,
            },
            longStyle,
          ]}
        />
      </View>
    </View>
  );
}

/* ── Single-Clock Ballistic Particle Burst (Confetti / Spark) ──────────────── */

interface ParticleSpec {
  dx: number;
  dy: number;
  gravity: number;
  rotate: number;
  w: number;
  h: number;
  color: string;
  /** Normalized start delay [0..0.18] within the master burst timeline. */
  startOffset: number;
}

const CELEBRATE_COLORS = ['#60A5FA', '#818CF8', '#A78BFA', '#34D399', '#38BDF8', '#FBBF24'];
const SPARK_COLORS = ['#60A5FA', '#93C5FD', '#34D399', '#F8FAFC'];

const CELEBRATE_PARTICLES: ParticleSpec[] = [
  { dx: -94, dy: -68, gravity: 108, rotate: -230, w: 7, h: 11, color: CELEBRATE_COLORS[0], startOffset: 0.0 },
  { dx: -68, dy: -90, gravity: 122, rotate: 195, w: 6, h: 9, color: CELEBRATE_COLORS[1], startOffset: 0.02 },
  { dx: -44, dy: -76, gravity: 114, rotate: -165, w: 8, h: 6, color: CELEBRATE_COLORS[2], startOffset: 0.01 },
  { dx: -18, dy: -96, gravity: 128, rotate: 245, w: 6, h: 10, color: CELEBRATE_COLORS[3], startOffset: 0.04 },
  { dx: 18, dy: -92, gravity: 124, rotate: -215, w: 7, h: 8, color: CELEBRATE_COLORS[4], startOffset: 0.02 },
  { dx: 48, dy: -80, gravity: 112, rotate: 180, w: 6, h: 11, color: CELEBRATE_COLORS[5], startOffset: 0.03 },
  { dx: 74, dy: -84, gravity: 118, rotate: -200, w: 8, h: 6, color: CELEBRATE_COLORS[1], startOffset: 0.01 },
  { dx: 96, dy: -62, gravity: 104, rotate: 235, w: 7, h: 10, color: CELEBRATE_COLORS[0], startOffset: 0.04 },
  { dx: -82, dy: -28, gravity: 96, rotate: 155, w: 6, h: 6, color: CELEBRATE_COLORS[2], startOffset: 0.05 },
  { dx: 84, dy: -26, gravity: 98, rotate: -170, w: 6, h: 6, color: CELEBRATE_COLORS[3], startOffset: 0.04 },
  { dx: -52, dy: -48, gravity: 124, rotate: 265, w: 5, h: 9, color: CELEBRATE_COLORS[4], startOffset: 0.06 },
  { dx: 54, dy: -44, gravity: 120, rotate: -250, w: 5, h: 9, color: CELEBRATE_COLORS[5], startOffset: 0.03 },
  { dx: -14, dy: -58, gravity: 130, rotate: 185, w: 6, h: 6, color: CELEBRATE_COLORS[0], startOffset: 0.06 },
  { dx: 24, dy: -60, gravity: 132, rotate: -185, w: 6, h: 6, color: CELEBRATE_COLORS[2], startOffset: 0.05 },
];

const SPARK_PARTICLES: ParticleSpec[] = [
  { dx: -64, dy: -40, gravity: 42, rotate: -120, w: 5, h: 5, color: SPARK_COLORS[0], startOffset: 0.0 },
  { dx: -36, dy: -58, gravity: 46, rotate: 95, w: 4, h: 7, color: SPARK_COLORS[1], startOffset: 0.02 },
  { dx: 0, dy: -64, gravity: 48, rotate: 140, w: 5, h: 5, color: SPARK_COLORS[2], startOffset: 0.01 },
  { dx: 38, dy: -56, gravity: 46, rotate: -105, w: 4, h: 7, color: SPARK_COLORS[3], startOffset: 0.03 },
  { dx: 66, dy: -38, gravity: 40, rotate: 125, w: 5, h: 5, color: SPARK_COLORS[0], startOffset: 0.01 },
  { dx: -54, dy: 24, gravity: 24, rotate: -90, w: 4, h: 4, color: SPARK_COLORS[2], startOffset: 0.04 },
  { dx: 54, dy: 24, gravity: 24, rotate: 90, w: 4, h: 4, color: SPARK_COLORS[1], startOffset: 0.04 },
  { dx: 0, dy: 34, gravity: 26, rotate: 180, w: 4, h: 4, color: SPARK_COLORS[3], startOffset: 0.05 },
];

function BurstParticle({
  spec,
  masterProgress,
}: {
  spec: ParticleSpec;
  masterProgress: SharedValue<number>;
}) {
  const animStyle = useAnimatedStyle(() => {
    const raw = masterProgress.value;
    if (raw <= spec.startOffset || raw >= 0.998) {
      return { opacity: 0, transform: [{ scale: 0 }] };
    }
    const t = Math.min(1, (raw - spec.startOffset) / (1 - spec.startOffset));
    // Smooth air-drag deceleration horizontally, graceful ballistic gravity arc vertically
    const drag = 1 - Math.pow(1 - t, 2.5);
    const x = spec.dx * drag;
    const y = spec.dy * drag + spec.gravity * t * t;
    const rot = `${spec.rotate * drag}deg`;
    const opacity =
      t < 0.1
        ? interpolate(t, [0, 0.1], [0, 1], Extrapolation.CLAMP)
        : interpolate(t, [0.58, 1], [1, 0], Extrapolation.CLAMP);
    const scale =
      t < 0.16
        ? interpolate(t, [0, 0.16], [0.35, 1.08], Extrapolation.CLAMP)
        : interpolate(t, [0.16, 1], [1.08, 0.45], Extrapolation.CLAMP);

    return {
      opacity,
      transform: [{ translateX: x }, { translateY: y }, { rotate: rot }, { scale }],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          width: spec.w,
          height: spec.h,
          borderRadius: spec.w === spec.h ? spec.w / 2 : 2,
          backgroundColor: spec.color,
        },
        animStyle,
      ]}
    />
  );
}

export function ParticleBurst({
  trigger,
  variant = 'celebrate',
}: {
  trigger: number;
  variant?: 'celebrate' | 'spark';
}) {
  const reducedMotion = useReducedMotion();
  const masterProgress = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion || trigger === 0) return;
    masterProgress.value = 0;
    masterProgress.value = withTiming(1, {
      duration: variant === 'celebrate' ? 960 : 760,
      easing: Easing.linear,
    });
  }, [masterProgress, reducedMotion, trigger, variant]);

  if (reducedMotion || trigger === 0) return null;
  const specs = variant === 'celebrate' ? CELEBRATE_PARTICLES : SPARK_PARTICLES;

  return (
    <View pointerEvents="none" style={styles.burstLayer}>
      {specs.map((spec, idx) => (
        <BurstParticle key={idx} spec={spec} masterProgress={masterProgress} />
      ))}
    </View>
  );
}

/* ── Continuous Sine-Wave 3-Dot Loader ─────────────────────────────────────── */

function WaveDot({
  index,
  presence,
  exitDir,
  phase,
  color,
}: {
  index: number;
  presence: SharedValue<number>;
  exitDir: SharedValue<number>;
  phase: SharedValue<number>;
  color: string;
}) {
  const dotStyle = useAnimatedStyle(() => {
    const p = presence.value;
    if (p <= 0.005) {
      return { opacity: 0, transform: [{ translateY: -10 }, { scale: 0.4 }] };
    }
    // Smooth sine-wave lift with phase offset per dot
    const sinVal = Math.sin(phase.value - index * 0.95);
    const wave = sinVal > 0 ? Math.pow(sinVal, 1.5) : 0;
    const bounceY = -6 * wave * p;
    // Enter from above (-12 -> 0); exit downward (0 -> +12) just like the reference
    const slideY =
      exitDir.value > 0.5
        ? interpolate(p, [0, 1], [12, 0], Extrapolation.CLAMP)
        : interpolate(p, [0, 1], [-12, 0], Extrapolation.CLAMP);
    const scale = interpolate(p, [0, 1], [0.45, 1], Extrapolation.CLAMP) * (1 + wave * 0.16);
    const opacity = p * (0.62 + wave * 0.38);

    return {
      opacity,
      transform: [{ translateY: slideY + bounceY }, { scale }],
    };
  });

  return (
    <Animated.View
      style={[
        {
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: color,
        },
        dotStyle,
      ]}
    />
  );
}

export function BouncingWaveDots({
  active,
  color = '#93C5FD',
}: {
  active: boolean;
  color?: string;
}) {
  const reducedMotion = useReducedMotion();
  const presence = useSharedValue(active ? 1 : 0);
  const exitDir = useSharedValue(0);
  const phase = useSharedValue(0);

  useEffect(() => {
    if (active) {
      exitDir.value = 0;
      presence.value = reducedMotion
        ? 1
        : withDelay(95, withSpring(1, SPRING_REVEAL));
      if (!reducedMotion) {
        phase.value = 0;
        phase.value = withRepeat(
          withTiming(Math.PI * 2, { duration: 1050, easing: Easing.linear }),
          -1,
          false,
        );
      }
    } else {
      exitDir.value = 1;
      presence.value = reducedMotion
        ? 0
        : withTiming(0, { duration: 190, easing: EASE_SMOOTH_IN_OUT });
    }
    return () => {
      if (!active) cancelAnimation(phase);
    };
  }, [active, exitDir, phase, presence, reducedMotion]);

  return (
    <View style={styles.dotsRow} pointerEvents="none">
      <WaveDot index={0} presence={presence} exitDir={exitDir} phase={phase} color={color} />
      <WaveDot index={1} presence={presence} exitDir={exitDir} phase={phase} color={color} />
      <WaveDot index={2} presence={presence} exitDir={exitDir} phase={phase} color={color} />
    </View>
  );
}

/* ── Single-Clock Staggered Wave Label ─────────────────────────────────────── */

function StaggeredToken({
  text,
  index,
  total,
  exitProgress,
  textClassName,
  textStyle,
  textColor,
}: {
  text: string;
  index: number;
  total: number;
  exitProgress: SharedValue<number>;
  textClassName?: string;
  textStyle?: StyleProp<TextStyle>;
  textColor?: string;
}) {
  const animStyle = useAnimatedStyle(() => {
    // Map each token to a smoothly overlapping slice of the single master timeline [0..1]
    const span = 0.56;
    const maxOffset = 1 - span;
    const start = total > 1 ? (index / (total - 1)) * maxOffset : 0;
    const end = start + span;
    const local = interpolate(exitProgress.value, [start, end], [0, 1], Extrapolation.CLAMP);
    // Smoothstep ease inside the worklet for silky acceleration/deceleration
    const eased = local * local * (3 - 2 * local);

    return {
      opacity: interpolate(eased, [0, 0.72, 1], [1, 0.2, 0], Extrapolation.CLAMP),
      transform: [{ translateY: eased * 18 }],
    };
  });

  return (
    <Animated.View style={animStyle}>
      <SafeText
        style={[
          { fontFamily: 'ShareTech_400Regular' },
          textColor ? { color: textColor } : null,
          textStyle,
        ]}
        className={textClassName}
      >
        {text}
      </SafeText>
    </Animated.View>
  );
}

/* ── InteractiveActionButton ───────────────────────────────────────────────── */

export interface InteractiveActionButtonProps {
  label: string;
  confirmedLabel?: string;
  /** Controlled loading state. */
  loading?: boolean;
  /** Controlled confirmed/success state. */
  confirmed?: boolean;
  disabled?: boolean;
  /**
   * Action handler. If `autoConfirm` is true and `onPress` returns a Promise,
   * the button automatically choreographs exit -> wave dots -> burst/checkmark
   * (unless the promise resolves to `false` or throws).
   */
  onPress: () => void | boolean | Promise<void | boolean>;
  /** Visual interaction personality. Defaults to 'celebrate'. */
  effect?: ButtonEffect;
  /** Automatically drive loading -> confirmed animation from an async onPress. */
  autoConfirm?: boolean;
  /** Optional delay (ms) to hold the success state before resetting to idle in autoConfirm mode. */
  resetAfterMs?: number;
  icon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  className?: string;
  style?: StyleProp<ViewStyle>;
  containerClassName?: string;
  containerStyle?: StyleProp<ViewStyle>;
  textClassName?: string;
  textStyle?: StyleProp<TextStyle>;
  textColor?: string;
  confirmedColor?: string;
  dotColor?: string;
  /** Keep existing visual background/border even on confirmed state (default true). */
  preserveSurfaceOnConfirm?: boolean;
  accessibilityLabel?: string;
  hapticStyle?: 'light' | 'medium' | 'warning';
}

export function InteractiveActionButton({
  label,
  confirmedLabel = 'Success',
  loading = false,
  confirmed = false,
  disabled = false,
  onPress,
  effect = 'celebrate',
  autoConfirm = false,
  resetAfterMs = 1500,
  icon,
  trailingIcon,
  className = '',
  style,
  containerClassName = '',
  containerStyle,
  textClassName = 'text-[14px] text-tics-text',
  textStyle,
  textColor,
  confirmedColor = '#22C55E',
  dotColor = '#93C5FD',
  preserveSurfaceOnConfirm = true,
  accessibilityLabel,
  hapticStyle = 'light',
}: InteractiveActionButtonProps) {
  const reducedMotion = useReducedMotion();
  const [internalLoading, setInternalLoading] = useState(false);
  const [internalConfirmed, setInternalConfirmed] = useState(false);
  const [burstCount, setBurstCount] = useState(0);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  const isLoading = loading || internalLoading;
  const isConfirmed = confirmed || internalConfirmed;
  const isBusy = isLoading;
  const isDisabled = disabled || isBusy;
  const hideIdle = isLoading || isConfirmed;

  const scale = useSharedValue(1);
  const exitProgress = useSharedValue(hideIdle ? 1 : 0);
  const iconNudge = useSharedValue(0);
  const successReveal = useSharedValue(isConfirmed ? 1 : 0);
  const pulseRing = useSharedValue(0);

  // Single master timeline for icon + staggered label wave exit/re-entry
  useEffect(() => {
    if (reducedMotion) {
      exitProgress.value = hideIdle ? 1 : 0;
      return;
    }
    exitProgress.value = withTiming(hideIdle ? 1 : 0, {
      duration: hideIdle ? 320 : 280,
      easing: EASE_SMOOTH_IN_OUT,
    });
  }, [exitProgress, hideIdle, reducedMotion]);

  // Smooth success reveal + particle burst + gentle spring celebration
  const prevConfirmedRef = useRef(isConfirmed);
  useEffect(() => {
    const justConfirmed = isConfirmed && !prevConfirmedRef.current;
    prevConfirmedRef.current = isConfirmed;

    if (isConfirmed) {
      if (justConfirmed) {
        haptics.success();
        if (effect === 'celebrate' || effect === 'spark') {
          setBurstCount((c) => c + 1);
        }
        if (!reducedMotion) {
          scale.value = withSequence(
            withSpring(1.045, SPRING_CELEBRATE),
            withSpring(1, SPRING_RELEASE),
          );
        }
      }
      successReveal.value = reducedMotion
        ? 1
        : withDelay(85, withSpring(1, SPRING_REVEAL));
    } else {
      successReveal.value = reducedMotion
        ? 0
        : withTiming(0, { duration: 180, easing: EASE_SMOOTH_OUT });
    }
  }, [effect, isConfirmed, reducedMotion, scale, successReveal]);

  const handlePressIn = useCallback(() => {
    if (isDisabled) return;
    if (!reducedMotion) {
      scale.value = withSpring(0.965, SPRING_PRESS_IN);
      if (effect === 'pulse') {
        iconNudge.value = withSpring(3.5, SPRING_PRESS_IN);
      }
    }
  }, [effect, iconNudge, isDisabled, reducedMotion, scale]);

  const handlePressOut = useCallback(() => {
    if (!reducedMotion) {
      if (!isConfirmed) {
        scale.value = withSpring(1, SPRING_RELEASE);
      }
      iconNudge.value = withSpring(0, SPRING_RELEASE);
    }
  }, [iconNudge, isConfirmed, reducedMotion, scale]);

  const handlePress = useCallback(async () => {
    if (isDisabled) return;
    if (hapticStyle === 'warning') haptics.warning();
    else if (hapticStyle === 'medium') haptics.medium();
    else haptics.light();

    if (effect === 'pulse' && !reducedMotion) {
      pulseRing.value = 0;
      pulseRing.value = withTiming(1, { duration: 480, easing: EASE_SMOOTH_OUT });
    }

    if (!autoConfirm) {
      onPress();
      return;
    }

    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    setInternalLoading(true);
    try {
      const result = await onPress();
      if (!mountedRef.current) return;
      if (result === false) {
        setInternalLoading(false);
        return;
      }
      setInternalLoading(false);
      setInternalConfirmed(true);
      if (resetAfterMs > 0) {
        resetTimerRef.current = setTimeout(() => {
          if (mountedRef.current) {
            setInternalConfirmed(false);
          }
        }, resetAfterMs);
      }
    } catch {
      if (mountedRef.current) {
        setInternalLoading(false);
        setInternalConfirmed(false);
      }
    }
  }, [autoConfirm, effect, hapticStyle, isDisabled, onPress, pulseRing, reducedMotion, resetAfterMs]);

  // Split short labels into characters for the smooth wave cascade; longer labels into words
  const tokens = useMemo(() => {
    if (label.length <= 22) {
      return Array.from(label);
    }
    return label.split(/(\s+)/).filter((part) => part.length > 0);
  }, [label]);

  const wrapperAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const iconAnimStyle = useAnimatedStyle(() => {
    const local = interpolate(exitProgress.value, [0, 0.55], [0, 1], Extrapolation.CLAMP);
    const eased = local * local * (3 - 2 * local);
    return {
      opacity: interpolate(eased, [0, 0.72, 1], [1, 0.2, 0], Extrapolation.CLAMP),
      transform: [
        { translateY: eased * 18 },
        { translateX: iconNudge.value },
      ],
    };
  });

  const successAnimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(successReveal.value, [0, 0.35, 1], [0, 0.7, 1], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(successReveal.value, [0, 1], [14, 0], Extrapolation.CLAMP) },
      { scale: interpolate(successReveal.value, [0, 1], [0.92, 1], Extrapolation.CLAMP) },
    ],
  }));

  const pulseRingStyle = useAnimatedStyle(() => {
    const p = pulseRing.value;
    if (p <= 0.005 || p >= 0.995) {
      return { opacity: 0, transform: [{ scale: 1 }] };
    }
    return {
      opacity: interpolate(p, [0, 0.22, 1], [0, 0.42, 0], Extrapolation.CLAMP),
      transform: [{ scale: interpolate(p, [0, 1], [0.97, 1.075], Extrapolation.CLAMP) }],
    };
  });

  return (
    <Animated.View
      style={[styles.outerWrap, wrapperAnimStyle, containerStyle]}
      className={containerClassName}
    >
      {/* Overflowing particle burst layer (outside clipped content) */}
      {(effect === 'celebrate' || effect === 'spark') && (
        <ParticleBurst trigger={burstCount} variant={effect} />
      )}

      {/* Subtle outward pulse halo for 'pulse' variant */}
      {effect === 'pulse' && (
        <Animated.View
          pointerEvents="none"
          style={[styles.pulseHalo, pulseRingStyle]}
        />
      )}

      <Pressable
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? (isConfirmed ? confirmedLabel : label)}
        accessibilityState={{ disabled: isDisabled, busy: isBusy }}
        style={[
          styles.pressableBase,
          style,
          !preserveSurfaceOnConfirm && isConfirmed
            ? {
                borderColor: 'rgba(34,197,94,0.55)',
                backgroundColor: 'rgba(34,197,94,0.20)',
              }
            : null,
          isDisabled && !isBusy ? { opacity: 0.55 } : null,
        ]}
        className={`flex-row items-center justify-center ${className}`}
      >
        {/* Clipped content stage so downward drop-out and upward reveal glide cleanly */}
        <View style={styles.stage} renderToHardwareTextureAndroid>
          {/* Layer 1: Idle icon + single-clock staggered cascade label */}
          <View style={styles.idleRow} pointerEvents="none">
            {icon ? <Animated.View style={iconAnimStyle}>{icon}</Animated.View> : null}
            <View style={styles.tokenRow}>
              {tokens.map((tok, i) => (
                <StaggeredToken
                  key={`${i}-${tok}`}
                  text={tok}
                  index={i}
                  total={tokens.length}
                  exitProgress={exitProgress}
                  textClassName={textClassName}
                  textStyle={textStyle}
                  textColor={textColor}
                />
              ))}
            </View>
            {trailingIcon ? (
              <Animated.View style={iconAnimStyle}>{trailingIcon}</Animated.View>
            ) : null}
          </View>

          {/* Layer 2: Continuous sine-wave 3-dot loader */}
          <View style={styles.overlayCenter} pointerEvents="none">
            <BouncingWaveDots active={isLoading} color={dotColor} />
          </View>

          {/* Layer 3: Continuous checkmark draw-in + spring success label */}
          <Animated.View
            style={[styles.overlayCenter, styles.successRow, successAnimStyle]}
            pointerEvents="none"
          >
            <AnimatedCheckmark size={18} color={confirmedColor} active={isConfirmed} />
            <SafeText
              style={[
                { fontFamily: 'ShareTech_400Regular', color: confirmedColor },
                textStyle,
              ]}
              className={textClassName}
            >
              {confirmedLabel}
            </SafeText>
          </Animated.View>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  outerWrap: {
    overflow: 'visible',
    position: 'relative',
  },
  burstLayer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
    zIndex: 20,
  },
  pulseHalo: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: 'rgba(147,197,253,0.55)',
    zIndex: 0,
  },
  pressableBase: {
    minHeight: 48,
    overflow: 'hidden',
  },
  stage: {
    minHeight: 24,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  idleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'nowrap',
  },
  overlayCenter: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  successRow: {
    flexDirection: 'row',
    gap: 7,
  },
});

export default InteractiveActionButton;
