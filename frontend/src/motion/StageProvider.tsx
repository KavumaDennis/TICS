/**
 * motion/StageProvider.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Principle 6: Stage the Focus (Modal & Sheet Hierarchy).
 *
 * Wraps the root navigation stack inside `app/_layout.tsx`. Whenever any
 * BottomSheet, AlertModal, or full-screen overlay opens, it calls
 * `stageFocus.push()` (and `stageFocus.pop()` on close). The background stage
 * smoothly scales down to 0.96 with rounded corners on the native UI thread so
 * the active surface unmistakably owns user focus.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { create } from 'zustand';

import { DURATION, EASE_OUT_CUBIC, SPRING_SHEET } from './tokens';

type StageStore = {
  depth: number;
  push: () => void;
  pop: () => void;
};

const useStageStore = create<StageStore>((set) => ({
  depth: 0,
  push: () => set((s) => ({ depth: s.depth + 1 })),
  pop: () => set((s) => ({ depth: Math.max(0, s.depth - 1) })),
}));

/** Imperative API usable from any modal/sheet component. */
export const stageFocus = {
  push: () => useStageStore.getState().push(),
  pop: () => useStageStore.getState().pop(),
};

/**
 * Hook for modal/sheet components: automatically increments/decrements the
 * focus stage depth when `active` toggles, with clean unmount cleanup.
 */
export function useStageFocus(active: boolean) {
  useEffect(() => {
    if (!active) return;
    stageFocus.push();
    return () => {
      stageFocus.pop();
    };
  }, [active]);
}

export function StageProvider({ children }: { children: React.ReactNode }) {
  const depth = useStageStore((s) => s.depth);
  const reducedMotion = useReducedMotion();
  const progress = useSharedValue(0);

  useEffect(() => {
    const target = depth > 0 ? 1 : 0;
    if (reducedMotion) {
      progress.value = withTiming(target, { duration: DURATION.FAST, easing: EASE_OUT_CUBIC });
    } else if (target === 1) {
      progress.value = withSpring(1, SPRING_SHEET);
    } else {
      progress.value = withTiming(0, { duration: DURATION.STANDARD, easing: EASE_OUT_CUBIC });
    }
  }, [depth, reducedMotion, progress]);

  const stageStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return {
        opacity: interpolate(progress.value, [0, 1], [1, 0.88]),
      };
    }
    return {
      transform: [{ scale: interpolate(progress.value, [0, 1], [1, 0.96]) }],
      borderRadius: interpolate(progress.value, [0, 1], [0, 20]),
      opacity: interpolate(progress.value, [0, 1], [1, 0.9]),
    };
  });

  return (
    <View style={styles.backdrop}>
      <Animated.View style={[styles.stage, stageStyle]}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#050611',
  },
  stage: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
});
