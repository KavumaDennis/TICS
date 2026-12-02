/**
 * ExpandableOverlay.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Principle 2: Expand the Same Element (Spatial Continuity).
 *
 * Animates a full-screen overlay/viewer directly from the tapped thumbnail or
 * card's `HeroOriginRect` (measured via `captureViewOrigin`) into full-screen
 * bounds using UI-thread transform (translateX, translateY, scaleX, scaleY)
 * — never animating width/height layout props. Supports interactive
 * swipe-down-to-dismiss with rubber-band feel.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect } from 'react';
import {
  Modal,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import type { HeroOriginRect } from '@/src/motion/heroOriginStore';
import { useStageFocus } from '@/src/motion/StageProvider';
import {
  DURATION,
  EASE_OUT_CUBIC,
  SPRING_RUBBER,
  SPRING_SNAPPY,
  rubberBandClamp,
} from '@/src/motion/tokens';

export interface ExpandableOverlayProps {
  visible: boolean;
  originRect?: HeroOriginRect | null;
  onClose: () => void;
  /** Enables interactive vertical drag-to-dismiss on the expanded surface. */
  swipeToDismiss?: boolean;
  /** Renders blurred dark backdrop behind the expanded surface. */
  blurBackdrop?: boolean;
  children: React.ReactNode;
}

export function ExpandableOverlay({
  visible,
  originRect,
  onClose,
  swipeToDismiss = true,
  blurBackdrop = true,
  children,
}: ExpandableOverlayProps) {
  const { width: winW, height: winH } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  useStageFocus(visible);

  const progress = useSharedValue(0);
  const dragY = useSharedValue(0);

  // Precompute transform delta from screen center to origin card center
  const hasOrigin = Boolean(originRect && originRect.width > 0 && originRect.height > 0);
  const startDx = hasOrigin ? originRect!.x + originRect!.width / 2 - winW / 2 : 0;
  const startDy = hasOrigin ? originRect!.y + originRect!.height / 2 - winH / 2 : 36;
  const startScaleX = hasOrigin ? Math.max(0.25, Math.min(1, originRect!.width / Math.max(1, winW))) : 0.92;
  const startScaleY = hasOrigin ? Math.max(0.2, Math.min(1, originRect!.height / Math.max(1, winH))) : 0.92;
  const startRadius = originRect?.borderRadius ?? 24;

  useEffect(() => {
    if (!visible) return;
    dragY.value = 0;
    if (reducedMotion) {
      progress.value = withTiming(1, { duration: DURATION.FAST });
    } else {
      progress.value = 0;
      progress.value = withSpring(1, SPRING_SNAPPY);
    }
  }, [visible, reducedMotion, progress, dragY]);

  const animateClose = useCallback(() => {
    if (reducedMotion) {
      progress.value = withTiming(0, { duration: DURATION.FAST }, (done) => {
        if (done) runOnJS(onClose)();
      });
      return;
    }
    progress.value = withTiming(
      0,
      { duration: DURATION.MICRO, easing: EASE_OUT_CUBIC },
      (done) => {
        if (done) runOnJS(onClose)();
      },
    );
  }, [onClose, progress, reducedMotion]);

  const pan = Gesture.Pan()
    .enabled(swipeToDismiss)
    .activeOffsetY([-12, 12])
    .failOffsetX([-20, 20])
    .onUpdate((e) => {
      if (e.translationY >= 0) {
        dragY.value = e.translationY;
      } else {
        // Rubber band when pulling upward past top boundary
        dragY.value = rubberBandClamp(e.translationY, 90, 0.45);
      }
    })
    .onEnd((e) => {
      if (e.translationY > 110 || e.velocityY > 700) {
        runOnJS(animateClose)();
      } else {
        dragY.value = withSpring(0, SPRING_RUBBER);
      }
    });

  const backdropStyle = useAnimatedStyle(() => {
    const dragFade = interpolate(Math.max(0, dragY.value), [0, 260], [1, 0.25]);
    return {
      opacity: progress.value * dragFade,
    };
  });

  const contentStyle = useAnimatedStyle(() => {
    if (reducedMotion) {
      return { opacity: progress.value };
    }
    const dragScale = interpolate(Math.max(0, dragY.value), [0, 300], [1, 0.88]);
    const tx = interpolate(progress.value, [0, 1], [startDx, 0]);
    const ty = interpolate(progress.value, [0, 1], [startDy, 0]) + dragY.value;
    const sx = interpolate(progress.value, [0, 1], [startScaleX, 1]) * dragScale;
    const sy = interpolate(progress.value, [0, 1], [startScaleY, 1]) * dragScale;
    const radius = interpolate(progress.value, [0, 1], [startRadius, dragY.value > 4 ? 20 : 0]);

    return {
      opacity: interpolate(progress.value, [0, 0.25, 1], [0.4, 1, 1]),
      borderRadius: radius,
      transform: [{ translateX: tx }, { translateY: ty }, { scaleX: sx }, { scaleY: sy }],
    };
  });

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={animateClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]} pointerEvents="none">
          {blurBackdrop && Platform.OS === 'ios' ? (
            <BlurView intensity={36} tint="dark" style={StyleSheet.absoluteFill} />
          ) : null}
          <View style={[StyleSheet.absoluteFill, styles.scrim]} />
        </Animated.View>

        <GestureDetector gesture={pan}>
          <Animated.View style={[styles.surface, contentStyle]}>
            {children}
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrim: {
    backgroundColor: 'rgba(4, 5, 14, 0.88)',
  },
  surface: {
    flex: 1,
    overflow: 'hidden',
  },
});
