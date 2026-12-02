/**
 * MaskReveal.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Principle 5: Reveal with Masks (Deliberate Entrances).
 *
 * Wraps hero headlines, banners, cards, or resolved result blocks inside an
 * `overflow: 'hidden'` mask and slides content into view along the UI thread.
 * Automatically degrades to an instant/minimal opacity reveal when Reduce
 * Motion is enabled.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { DURATION, EASE_OUT_CUBIC } from '@/src/motion/tokens';

export type MaskDirection = 'up' | 'down' | 'left' | 'right';

export interface MaskRevealProps {
  children: React.ReactNode;
  direction?: MaskDirection;
  distance?: number;
  delay?: number;
  duration?: number;
  /** Change this key to replay the masked reveal (e.g., when a new result loads). */
  triggerKey?: string | number;
  style?: StyleProp<ViewStyle>;
  className?: string;
}

export function MaskReveal({
  children,
  direction = 'up',
  distance = 22,
  delay = 0,
  duration = DURATION.REVEAL,
  triggerKey,
  style,
  className,
}: MaskRevealProps) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion) {
      progress.value = withTiming(1, { duration: DURATION.FAST });
      return;
    }
    progress.value = 0;
    progress.value = withDelay(
      delay,
      withTiming(1, { duration, easing: EASE_OUT_CUBIC }),
    );
  }, [delay, duration, progress, reducedMotion, triggerKey]);

  const innerStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { opacity: progress.value };
    }
    const offset = (1 - progress.value) * distance;
    let translateX = 0;
    let translateY = 0;
    if (direction === 'up') translateY = offset;
    else if (direction === 'down') translateY = -offset;
    else if (direction === 'left') translateX = offset;
    else if (direction === 'right') translateX = -offset;

    return {
      opacity: Math.min(1, progress.value * 1.35),
      transform: [{ translateX }, { translateY }],
    };
  });

  return (
    <View style={[styles.mask, style]} className={className}>
      <Animated.View style={innerStyle}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  mask: {
    overflow: 'hidden',
  },
});
