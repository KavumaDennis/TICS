/**
 * AIHubTab — draggable side-mounted handle that opens the AI Hub bottom sheet.
 * ─────────────────────────────────────────────────────────────────────────────
 * Upgraded from JS-thread PanResponder + layout-animating RNAnimated (`top`)
 * to 60/120fps native UI-thread `Gesture.Pan()` + Reanimated `translateY` with
 * hyperbolic rubber-band edge resistance (Principle 4) and crisp haptics.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { usePathname } from 'expo-router';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { useAIHubStore } from '@/src/store/aiHubStore';
import { haptics } from '@/src/motion/haptics';
import { SPRING_RUBBER, SPRING_SNAPPY, rubberBandClamp } from '@/src/motion/tokens';

const HANDLE_HEIGHT = 54;
const HANDLE_WIDTH = 44; // Fitts's Law: ≥44pt hit width along screen edge
const VISIBLE_STRIP_WIDTH = 16;
const MARGIN_TOP = 80;
const MARGIN_BOTTOM = 120;

export default function AIHubTab() {
  const pathname = usePathname();
  const toggle = useAIHubStore((s) => s.toggle);
  const setOpen = useAIHubStore((s) => s.setOpen);
  const { height: screenHeight } = useWindowDimensions();

  const minY = MARGIN_TOP;
  const maxY = Math.max(minY + 40, screenHeight - HANDLE_HEIGHT - MARGIN_BOTTOM);

  const translateY = useSharedValue(screenHeight * 0.4);
  const startY = useSharedValue(screenHeight * 0.4);
  const activeScale = useSharedValue(1);

  const triggerOpen = (next: boolean) => {
    const isOpen = useAIHubStore.getState().open;
    if (next !== isOpen) {
      haptics.medium();
      setOpen(next);
    }
  };

  const triggerToggle = () => {
    haptics.light();
    toggle();
  };

  const tapGesture = Gesture.Tap().onEnd(() => {
    runOnJS(triggerToggle)();
  });

  const panGesture = Gesture.Pan()
    .activeOffsetY([-6, 6])
    .onBegin(() => {
      startY.value = translateY.value;
      activeScale.value = withSpring(1.08, SPRING_SNAPPY);
    })
    .onUpdate((e) => {
      const raw = startY.value + e.translationY;
      if (raw < minY) {
        // Rubber band past top edge
        translateY.value = minY + rubberBandClamp(raw - minY, 70, 0.45);
      } else if (raw > maxY) {
        // Rubber band past bottom edge
        translateY.value = maxY + rubberBandClamp(raw - maxY, 70, 0.45);
      } else {
        translateY.value = raw;
      }
    })
    .onEnd((e) => {
      activeScale.value = withSpring(1, SPRING_SNAPPY);

      if (e.translationY < -60 || e.velocityY < -420) {
        runOnJS(triggerOpen)(true);
      } else if (e.translationY > 60 || e.velocityY > 420) {
        runOnJS(triggerOpen)(false);
      }

      const clamped = Math.min(maxY, Math.max(minY, translateY.value));
      translateY.value = withSpring(clamped, SPRING_RUBBER);
    })
    .onFinalize(() => {
      activeScale.value = withSpring(1, SPRING_SNAPPY);
    });

  const composed = Gesture.Exclusive(panGesture, tapGesture);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }, { scaleY: activeScale.value }],
  }));

  // Keep onboarding and auth flows distraction-free.
  if (!pathname || pathname === '/' || pathname.startsWith('/onboarding') || pathname.startsWith('/auth')) {
    return null;
  }

  return (
    <GestureDetector gesture={composed}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel="Open TICS AI Hub"
        style={[
          {
            position: 'absolute',
            right: 0,
            top: 0,
            width: HANDLE_WIDTH,
            height: HANDLE_HEIGHT,
            zIndex: 999,
            alignItems: 'flex-end',
            justifyContent: 'center',
          },
          animatedStyle,
        ]}
      >
        <View
          style={{
            width: VISIBLE_STRIP_WIDTH,
            height: HANDLE_HEIGHT,
            borderTopLeftRadius: 12,
            borderBottomLeftRadius: 12,
            backgroundColor: '#3B82F6',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#3B82F6',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.35,
            shadowRadius: 6,
            elevation: 6,
          }}
        >
          <View
            style={{
              width: 3,
              height: 16,
              borderRadius: 1.5,
              backgroundColor: 'rgba(255,255,255,0.85)',
            }}
          />
        </View>
      </Animated.View>
    </GestureDetector>
  );
}
