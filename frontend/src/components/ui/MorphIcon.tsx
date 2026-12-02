/**
 * MorphIcon.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Principle 3: Crossfade Icons with Blur/Scale (Smooth Morphs).
 *
 * Replaces abrupt binary icon swaps (bookmark/unbookmark, chevron up/down,
 * outline/filled) with a fast UI-thread crossfade + spring scale morph so
 * state transitions feel organic rather than glitchy.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import type { IoniconName } from '@/src/components/ui/TicsPrimitives';
import { DURATION, EASE_OUT_CUBIC, SPRING_PULSE, SPRING_SNAPPY } from '@/src/motion/tokens';

export interface MorphIconProps {
  active: boolean;
  activeName: IoniconName;
  inactiveName: IoniconName;
  size?: number;
  activeColor?: string;
  inactiveColor?: string;
  /** Adds a subtle 1.0 -> 1.14 -> 1.0 pop on activation (great for Save/Like). */
  pulseOnActivate?: boolean;
}

export function MorphIcon({
  active,
  activeName,
  inactiveName,
  size = 20,
  activeColor = '#22C55E',
  inactiveColor = '#F8FAFC',
  pulseOnActivate = true,
}: MorphIconProps) {
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(active ? 1 : 0);
  const pulse = useSharedValue(1);
  const isFirstRender = useRef(true);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      progress.value = active ? 1 : 0;
      return;
    }

    if (reducedMotion) {
      progress.value = withTiming(active ? 1 : 0, { duration: DURATION.FAST });
      return;
    }

    progress.value = withTiming(active ? 1 : 0, {
      duration: DURATION.MICRO,
      easing: EASE_OUT_CUBIC,
    });

    if (active && pulseOnActivate) {
      pulse.value = withSequence(
        withSpring(1.16, SPRING_PULSE),
        withSpring(1, SPRING_SNAPPY),
      );
    } else {
      pulse.value = withSpring(1, SPRING_SNAPPY);
    }
  }, [active, pulse, pulseOnActivate, progress, reducedMotion]);

  const inactiveStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.55, 1], [1, 0.25, 0]),
    transform: [
      { scale: reducedMotion ? 1 : interpolate(progress.value, [0, 1], [1, 0.72]) },
    ],
  }));

  const activeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.45, 1], [0, 0.25, 1]),
    transform: [
      {
        scale: reducedMotion
          ? 1
          : interpolate(progress.value, [0, 1], [0.72, 1]) * pulse.value,
      },
    ],
  }));

  return (
    <View style={[styles.container, { width: size + 4, height: size + 4 }]}>
      <Animated.View style={[styles.layer, inactiveStyle]} pointerEvents="none">
        <Ionicons name={inactiveName} size={size} color={inactiveColor} />
      </Animated.View>
      <Animated.View style={[styles.layer, activeStyle]} pointerEvents="none">
        <Ionicons name={activeName} size={size} color={activeColor} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  layer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
