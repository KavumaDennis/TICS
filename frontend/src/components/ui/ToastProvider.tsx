/**
 * ToastProvider.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Principles 5 & 10: Clipped Mask Reveal + Non-blocking Optimistic Rollback
 * Feedback.
 *
 * Exposes an imperative `toast` controller usable from Zustand stores, hooks,
 * and components alike (`toast.success(...)`, `toast.error(...)`, `toast.info(...)`).
 * Renders inside `<ToastHost />` mounted once in `app/_layout.tsx`.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { create } from 'zustand';

import { SafeText } from '@/src/components/responsive/SafeText';
import { haptics } from '@/src/motion/haptics';
import { DURATION, EASE_OUT_CUBIC, SPRING_SNAPPY } from '@/src/motion/tokens';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

export interface ToastPayload {
  id: number;
  message: string;
  tone: ToastTone;
  durationMs: number;
  actionLabel?: string;
  onAction?: () => void;
}

type ToastStore = {
  current: ToastPayload | null;
  show: (opts: Omit<ToastPayload, 'id' | 'durationMs'> & { durationMs?: number }) => void;
  dismiss: () => void;
};

let nextId = 1;

const useToastStore = create<ToastStore>((set) => ({
  current: null,
  show: (opts) =>
    set({
      current: {
        id: nextId++,
        message: opts.message,
        tone: opts.tone,
        durationMs: opts.durationMs ?? (opts.tone === 'error' ? 3600 : 2400),
        actionLabel: opts.actionLabel,
        onAction: opts.onAction,
      },
    }),
  dismiss: () => set({ current: null }),
}));

/** Imperative global toast API — safe to invoke from stores and async rollbacks. */
export const toast = {
  show: (
    message: string,
    opts?: { tone?: ToastTone; durationMs?: number; actionLabel?: string; onAction?: () => void },
  ) => {
    const tone = opts?.tone ?? 'info';
    if (tone === 'error') haptics.error();
    else if (tone === 'success') haptics.success();
    else if (tone === 'warning') haptics.warning();
    useToastStore.getState().show({
      message,
      tone,
      durationMs: opts?.durationMs,
      actionLabel: opts?.actionLabel,
      onAction: opts?.onAction,
    });
  },
  success: (message: string, durationMs?: number) => toast.show(message, { tone: 'success', durationMs }),
  error: (message: string, durationMs?: number) => toast.show(message, { tone: 'error', durationMs }),
  info: (message: string, durationMs?: number) => toast.show(message, { tone: 'info', durationMs }),
  warning: (message: string, durationMs?: number) => toast.show(message, { tone: 'warning', durationMs }),
  dismiss: () => useToastStore.getState().dismiss(),
};

const TONE_META: Record<
  ToastTone,
  { icon: keyof typeof Ionicons.glyphMap; accent: string; bg: string; border: string }
> = {
  success: {
    icon: 'checkmark-circle',
    accent: '#22C55E',
    bg: 'rgba(13, 24, 34, 0.96)',
    border: 'rgba(34, 197, 94, 0.45)',
  },
  error: {
    icon: 'alert-circle',
    accent: '#EF4444',
    bg: 'rgba(28, 12, 22, 0.96)',
    border: 'rgba(239, 68, 68, 0.48)',
  },
  warning: {
    icon: 'warning',
    accent: '#F59E0B',
    bg: 'rgba(26, 20, 14, 0.96)',
    border: 'rgba(245, 158, 11, 0.45)',
  },
  info: {
    icon: 'information-circle',
    accent: '#60A5FA',
    bg: 'rgba(13, 16, 40, 0.96)',
    border: 'rgba(96, 165, 250, 0.4)',
  },
};

export function ToastHost() {
  const current = useToastStore((s) => s.current);
  const dismiss = useToastStore((s) => s.dismiss);
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const translateY = useSharedValue(-84);
  const opacity = useSharedValue(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!current) return;

    if (reducedMotion) {
      translateY.value = 0;
      opacity.value = withTiming(1, { duration: DURATION.FAST });
    } else {
      translateY.value = -72;
      opacity.value = 1;
      translateY.value = withSpring(0, SPRING_SNAPPY);
    }

    timerRef.current = setTimeout(() => {
      if (reducedMotion) {
        opacity.value = withTiming(0, { duration: DURATION.FAST }, (done) => {
          if (done) runOnJS(dismiss)();
        });
      } else {
        translateY.value = withTiming(-84, { duration: DURATION.MICRO, easing: EASE_OUT_CUBIC }, (done) => {
          if (done) runOnJS(dismiss)();
        });
        opacity.value = withTiming(0, { duration: DURATION.MICRO });
      }
    }, current.durationMs);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [current, dismiss, opacity, reducedMotion, translateY]);

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (e.translationY < 0) {
        translateY.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (e.translationY < -24 || e.velocityY < -350) {
        translateY.value = withTiming(-84, { duration: DURATION.FAST }, (done) => {
          if (done) runOnJS(dismiss)();
        });
      } else {
        translateY.value = withSpring(0, SPRING_SNAPPY);
      }
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
    opacity: opacity.value,
  }));

  if (!current) return null;

  const meta = TONE_META[current.tone];

  return (
    <View
      pointerEvents="box-none"
      style={[styles.maskContainer, { top: Math.max(insets.top + 8, 16) }]}
    >
      <GestureDetector gesture={pan}>
        <Animated.View
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[
            styles.toast,
            { backgroundColor: meta.bg, borderColor: meta.border },
            animatedStyle,
          ]}
        >
          <Ionicons name={meta.icon} size={20} color={meta.accent} />
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular', color: '#F8FAFC', fontSize: 13 }}
            className="flex-1 leading-5"
            numberOfLines={2}
          >
            {current.message}
          </SafeText>
          {current.actionLabel && current.onAction ? (
            <Pressable
              onPress={() => {
                current.onAction?.();
                dismiss();
              }}
              hitSlop={10}
              style={styles.actionBtn}
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular', color: meta.accent, fontSize: 12 }}
              >
                {current.actionLabel}
              </SafeText>
            </Pressable>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  maskContainer: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 10000,
    overflow: 'hidden',
    borderRadius: 20,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 20,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 10,
  },
  actionBtn: {
    minHeight: 32,
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
});
