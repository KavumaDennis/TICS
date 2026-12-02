/**
 * motion/useMotionConfig.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Respects OS Reduce Motion everywhere via Reanimated's `useReducedMotion()`.
 * When enabled, springs collapse to instant / minimal opacity transitions.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { useCallback } from 'react';
import {
  useReducedMotion,
  withSpring,
  withTiming,
  type WithSpringConfig,
  type WithTimingConfig,
} from 'react-native-reanimated';

import { DURATION, SPRING_SNAPPY, TIMING_MICRO } from './tokens';

export function useMotionConfig() {
  const reducedMotion = useReducedMotion();

  const spring = useCallback(
    (toValue: number, config: WithSpringConfig = SPRING_SNAPPY) => {
      if (reducedMotion) {
        return withTiming(toValue, { duration: DURATION.INSTANT });
      }
      return withSpring(toValue, config);
    },
    [reducedMotion],
  );

  const timing = useCallback(
    (toValue: number, config: WithTimingConfig = TIMING_MICRO) => {
      if (reducedMotion) {
        return withTiming(toValue, { duration: Math.min(config.duration ?? 80, 60) });
      }
      return withTiming(toValue, config);
    },
    [reducedMotion],
  );

  return {
    reducedMotion,
    spring,
    timing,
  };
}
