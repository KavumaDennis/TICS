/**
 * ConfirmButton.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Principle 1: Pulse to Confirm (Tangible Success States).
 *
 * Provides:
 *  - `AnimatedCheckmark`: pure Reanimated two-stroke checkmark draw-in
 *    (zero SVG dependency) running strictly on the native UI thread.
 *  - `ConfirmButton`: tactile button that transitions from idle -> loading ->
 *    confirmed with checkmark draw-in, spring scale pulse (1.0 -> 1.08 -> 1.0),
 *    and subtle success haptic.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { SafeText } from '@/src/components/responsive/SafeText';
import { haptics } from '@/src/motion/haptics';
import { DURATION, EASE_OUT_CUBIC, SPRING_PULSE, SPRING_SNAPPY } from '@/src/motion/tokens';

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
  const shortStroke = useSharedValue(active ? 1 : 0);
  const longStroke = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    if (!active) {
      shortStroke.value = 0;
      longStroke.value = 0;
      return;
    }
    if (reducedMotion) {
      shortStroke.value = 1;
      longStroke.value = 1;
      return;
    }
    shortStroke.value = 0;
    longStroke.value = 0;
    shortStroke.value = withTiming(1, { duration: 100, easing: EASE_OUT_CUBIC });
    longStroke.value = withDelay(85, withTiming(1, { duration: 140, easing: EASE_OUT_CUBIC }));
  }, [active, longStroke, reducedMotion, shortStroke]);

  const shortLen = size * 0.36;
  const longLen = size * 0.68;

  const shortStyle = useAnimatedStyle(() => {
    const w = interpolate(shortStroke.value, [0, 1], [0, shortLen]);
    return {
      width: w,
      opacity: shortStroke.value > 0.05 ? 1 : 0,
    };
  });

  const longStyle = useAnimatedStyle(() => {
    const w = interpolate(longStroke.value, [0, 1], [0, longLen]);
    return {
      width: w,
      opacity: longStroke.value > 0.05 ? 1 : 0,
    };
  });

  return (
    <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
      {/* Short descending leg */}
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

      {/* Long ascending leg */}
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

/* ── ConfirmButton ─────────────────────────────────────────────────────────── */

export interface ConfirmButtonProps {
  label: string;
  confirmedLabel?: string;
  confirmed?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
  icon?: React.ReactNode;
  className?: string;
  style?: StyleProp<ViewStyle>;
  textClassName?: string;
  textColor?: string;
  confirmedColor?: string;
  spinnerColor?: string;
  accessibilityLabel?: string;
}

export function ConfirmButton({
  label,
  confirmedLabel = 'Saved',
  confirmed = false,
  loading = false,
  disabled = false,
  onPress,
  icon,
  className = '',
  style,
  textClassName = '',
  textColor = '#FFFFFF',
  confirmedColor = '#22C55E',
  spinnerColor = '#FFFFFF',
  accessibilityLabel,
}: ConfirmButtonProps) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const isDisabled = disabled || loading;

  useEffect(() => {
    if (!confirmed) return;
    haptics.success();
    if (reducedMotion) return;
    scale.value = withSequence(
      withSpring(1.08, SPRING_PULSE),
      withSpring(1, SPRING_SNAPPY),
    );
  }, [confirmed, reducedMotion, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const handlePressIn = () => {
    if (reducedMotion || isDisabled) return;
    scale.value = withTiming(0.96, { duration: DURATION.FAST });
  };

  const handlePressOut = () => {
    if (reducedMotion || isDisabled) return;
    if (!confirmed) {
      scale.value = withSpring(1, SPRING_SNAPPY);
    }
  };

  return (
    <Animated.View style={[animatedStyle, style]}>
      <Pressable
        onPress={onPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={isDisabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? (confirmed ? confirmedLabel : label)}
        accessibilityState={{ disabled: isDisabled, busy: loading }}
        style={[
          styles.minHit,
          confirmed
            ? {
                borderColor: 'rgba(34,197,94,0.55)',
                backgroundColor: 'rgba(34,197,94,0.20)',
              }
            : null,
        ]}
        className={`flex-row items-center justify-center gap-2 rounded-full ${className} ${isDisabled ? 'opacity-55' : ''}`}
      >
        {loading ? (
          <ActivityIndicator size="small" color={spinnerColor} />
        ) : confirmed ? (
          <>
            <AnimatedCheckmark size={18} color={confirmedColor} active />
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: confirmedColor }}
              className={`text-[14px] font-semibold ${textClassName}`}
            >
              {confirmedLabel}
            </SafeText>
          </>
        ) : (
          <>
            {icon}
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: textColor }}
              className={`text-[14px] font-semibold ${textClassName}`}
            >
              {label}
            </SafeText>
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  minHit: {
    minHeight: 48,
  },
});
