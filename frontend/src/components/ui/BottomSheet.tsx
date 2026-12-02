/**
 * BottomSheet — the single sheet primitive for TICS.
 * ─────────────────────────────────────────────────────────────────────────────
 * Upgraded with:
 *  - Stage the Focus: scales down background viewport (`0.96`) + blurred scrim
 *  - Rubber Band Past the Edge: UI-thread `Gesture.Pan()` with hyperbolic
 *    upward resistance and spring snap-back
 *  - Fitts's Law: ≥44pt targets, generous drag handle, and thumb-zone dismiss
 *  - Hick's Law: separated `secondaryActions` section for secondary/destructive
 *  - Pulse to Confirm: optional `confirmed` state with animated checkmark pulse
 *  - OS Reduce Motion compliance
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { SafeText } from '@/src/components/responsive/SafeText';
import { AnimatedCheckmark } from '@/src/components/ui/ConfirmButton';
import { haptics } from '@/src/motion/haptics';
import { useStageFocus } from '@/src/motion/StageProvider';
import {
  DURATION,
  EASE_OUT_CUBIC,
  SPRING_PULSE,
  SPRING_RUBBER,
  SPRING_SHEET,
  SPRING_SNAPPY,
  rubberBandClamp,
} from '@/src/motion/tokens';

const MAX_DRAG_OFFSET = 120;

export type BottomSheetActionVariant = 'primary' | 'secondary' | 'destructive' | 'ghost';

export interface BottomSheetAction {
  label: string;
  onPress: () => void;
  variant?: BottomSheetActionVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  /** Shows animated checkmark draw-in + spring pulse when true. */
  confirmed?: boolean;
  confirmedLabel?: string;
}

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children?: React.ReactNode;
  /** Fixed action area rendered below the scrollable content. */
  footer?: React.ReactNode;
  /** Primary sheet actions. */
  actions?: BottomSheetAction[];
  /** Secondary or destructive actions rendered below a subtle divider (Hick's Law). */
  secondaryActions?: BottomSheetAction[];
  actionsLayout?: 'row' | 'stack';
  /** Fraction of the window height the sheet may occupy. */
  maxHeightRatio?: number;
  /** Defaults to true. Set false when children bring their own ScrollView. */
  scrollable?: boolean;
  /** Hide the title header while keeping the handle (e.g. media-first sheets). */
  showHeader?: boolean;
  showHandle?: boolean;
  /**
   * Top-corner X button. Defaults to false when a thumb-zone footer action or
   * `thumbDismissLabel` is present so dismissal favors thumb reach + swipe.
   */
  showCloseButton?: boolean;
  /** Renders a large thumb-zone dismiss button (e.g. "Done", "Got it") in the footer. */
  thumbDismissLabel?: string;
  dismissible?: boolean;
  paddedContent?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
  sheetStyle?: StyleProp<ViewStyle>;
  zIndex?: number;
  /** Fired after the closing animation completes. */
  onClosed?: () => void;
}

function ActionButton({ action }: { action: BottomSheetAction }) {
  const {
    label,
    onPress,
    variant = 'primary',
    loading,
    disabled,
    confirmed = false,
    confirmedLabel = 'Done',
  } = action;
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const busy = !!loading;
  const isDisabled = !!disabled || busy;

  useEffect(() => {
    if (!confirmed) return;
    haptics.success();
    if (reducedMotion) return;
    scale.value = withSequence(
      withSpring(1.06, SPRING_PULSE),
      withSpring(1, SPRING_SNAPPY),
    );
  }, [confirmed, reducedMotion, scale]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const base =
    'w-full flex-row items-center justify-center gap-2 rounded-full border px-5 py-4';
  const variants: Record<BottomSheetActionVariant, string> = {
    primary: 'border-tics-amber/20 bg-tics-amber',
    secondary: 'border-tics-amber/30 bg-white/[0.05]',
    destructive: 'border-tics-red/20 bg-tics-red',
    ghost: 'border-white/15 bg-transparent',
  };
  const labels: Record<BottomSheetActionVariant, string> = {
    primary: 'text-[#05210f]',
    secondary: 'text-tics-text',
    destructive: 'text-black',
    ghost: 'text-tics-muted',
  };
  const spinner: Record<BottomSheetActionVariant, string> = {
    primary: '#05210f',
    secondary: '#F8FAFC',
    destructive: '#000000',
    ghost: '#94a3b8',
  };

  return (
    <Animated.View style={animStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: isDisabled, busy }}
        disabled={isDisabled}
        onPress={() => {
          if (variant === 'destructive') haptics.warning();
          else haptics.light();
          onPress();
        }}
        onPressIn={() => {
          if (!reducedMotion && !isDisabled) {
            scale.value = withTiming(0.97, { duration: DURATION.FAST });
          }
        }}
        onPressOut={() => {
          if (!reducedMotion && !isDisabled && !confirmed) {
            scale.value = withSpring(1, SPRING_SNAPPY);
          }
        }}
        style={[
          { minHeight: 50 },
          confirmed
            ? { backgroundColor: 'rgba(34,197,94,0.22)', borderColor: 'rgba(34,197,94,0.5)' }
            : null,
        ]}
        className={`${base} ${variants[variant]} ${isDisabled ? 'opacity-50' : ''}`}
      >
        {busy ? (
          <ActivityIndicator size="small" color={spinner[variant]} />
        ) : confirmed ? (
          <>
            <AnimatedCheckmark size={18} color="#22C55E" active />
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular', color: '#22C55E' }}
              className="text-center text-[14px] font-semibold"
            >
              {confirmedLabel}
            </SafeText>
          </>
        ) : (
          <>
            {action.icon}
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className={`text-center text-[14px] font-semibold ${labels[variant]}`}
            >
              {label}
            </SafeText>
          </>
        )}
      </Pressable>
    </Animated.View>
  );
}

export default function BottomSheet({
  visible,
  onClose,
  title,
  description,
  children,
  footer,
  actions,
  secondaryActions,
  actionsLayout = 'stack',
  maxHeightRatio = 0.9,
  scrollable = true,
  showHeader = true,
  showHandle = true,
  showCloseButton,
  thumbDismissLabel,
  dismissible = true,
  paddedContent = true,
  contentContainerStyle,
  sheetStyle,
  zIndex = 9999,
  onClosed,
}: BottomSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const [rendered, setRendered] = useState(visible);
  const translateY = useSharedValue(windowHeight);
  const backdropOpacity = useSharedValue(0);
  const closingRef = useRef(false);

  // Stage the Focus: scale down background app viewport while sheet is open
  useStageFocus(visible);

  const finishClose = useCallback(() => {
    setRendered(false);
    onClosed?.();
  }, [onClosed]);

  const requestClose = useCallback(() => {
    if (!dismissible || closingRef.current) return;
    haptics.light();
    onClose();
  }, [dismissible, onClose]);

  useEffect(() => {
    if (visible) {
      closingRef.current = false;
      setRendered(true);
      if (reducedMotion) {
        translateY.value = withTiming(0, { duration: DURATION.FAST });
        backdropOpacity.value = withTiming(1, { duration: DURATION.FAST });
      } else {
        translateY.value = withSpring(0, SPRING_SHEET);
        backdropOpacity.value = withTiming(1, {
          duration: DURATION.MICRO,
          easing: EASE_OUT_CUBIC,
        });
      }
      return;
    }

    if (!rendered) return;
    closingRef.current = true;
    const closeDuration = reducedMotion ? DURATION.FAST : DURATION.STANDARD;
    backdropOpacity.value = withTiming(0, { duration: DURATION.MICRO });
    translateY.value = withTiming(
      windowHeight,
      { duration: closeDuration, easing: EASE_OUT_CUBIC },
      (finished) => {
        if (finished) runOnJS(finishClose)();
      },
    );
  }, [visible, rendered, windowHeight, finishClose, translateY, backdropOpacity, reducedMotion]);

  // UI-thread Gesture.Pan with hyperbolic rubber-band upward pull + swipe-down dismiss
  const panGesture = Gesture.Pan()
    .enabled(dismissible)
    .activeOffsetY([-8, 8])
    .failOffsetX([-24, 24])
    .onUpdate((e) => {
      if (e.translationY >= 0) {
        translateY.value = e.translationY;
      } else {
        // Rubber-band resistance when dragging past top boundary
        translateY.value = rubberBandClamp(e.translationY, 100, 0.45);
      }
    })
    .onEnd((e) => {
      if (e.translationY > MAX_DRAG_OFFSET || e.velocityY > 850) {
        runOnJS(requestClose)();
      } else {
        translateY.value = withSpring(0, SPRING_RUBBER);
      }
    });

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropAnimatedStyle = useAnimatedStyle(() => {
    const dragFade = interpolate(Math.max(0, translateY.value), [0, windowHeight * 0.45], [1, 0.2]);
    return {
      opacity: backdropOpacity.value * dragFade,
    };
  });

  if (!rendered) return null;

  const actionsInFooter = Boolean(actions && actions.length > 0);
  const secondaryInFooter = Boolean(secondaryActions && secondaryActions.length > 0);
  const hasThumbDismiss = Boolean(thumbDismissLabel && dismissible);
  const hasFooter = Boolean(footer) || actionsInFooter || secondaryInFooter || hasThumbDismiss;

  // Fitts's Law: omit corner X by default when thumb-zone footer dismiss exists
  const resolvedShowClose =
    showCloseButton !== undefined ? showCloseButton : !hasFooter && dismissible;

  const resolvedContentStyle: StyleProp<ViewStyle> = [
    paddedContent ? { paddingHorizontal: 20 } : null,
    { paddingBottom: hasFooter ? 20 : Math.max(insets.bottom + 20, 24) },
    contentContainerStyle,
  ];

  return (
    <Modal
      transparent
      visible={rendered}
      animationType="none"
      statusBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={requestClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View
          style={{ flex: 1, justifyContent: 'flex-end', zIndex }}
          accessibilityViewIsModal
          importantForAccessibility="yes"
        >
          {/* Blurred + dimmed backdrop (Stage the Focus) */}
          <Animated.View style={[StyleSheet.absoluteFill, backdropAnimatedStyle]}>
            {Platform.OS === 'ios' && !reducedMotion ? (
              <BlurView intensity={24} tint="dark" style={StyleSheet.absoluteFill} />
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close sheet"
              onPress={requestClose}
              style={{ flex: 1, backgroundColor: 'rgba(5, 6, 17, 0.68)' }}
            />
          </Animated.View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={{ justifyContent: 'flex-end' }}
            pointerEvents="box-none"
          >
            <Animated.View
              style={[
                {
                  maxHeight: windowHeight * maxHeightRatio,
                  borderTopLeftRadius: 24,
                  borderTopRightRadius: 24,
                },
                sheetAnimatedStyle,
                sheetStyle,
              ]}
              className="overflow-hidden bg-[#0d1028]"
            >
              {/* Draggable handle + header area */}
              <GestureDetector gesture={panGesture}>
                <View>
                  {showHandle && (
                    <Pressable
                      onPress={requestClose}
                      accessibilityRole="button"
                      accessibilityLabel="Swipe down to close sheet"
                      hitSlop={8}
                      className="items-center pt-3.5 pb-2"
                    >
                      <View
                        style={{
                          width: 44,
                          height: 4,
                          borderRadius: 2,
                          backgroundColor: 'rgba(148,163,184,0.38)',
                        }}
                      />
                    </Pressable>
                  )}

                  {showHeader && (title || description) && (
                    <View className="flex-row items-start justify-between gap-4 px-5 pb-3 pt-1">
                      <View className="min-w-0 flex-1">
                        {title && (
                          <SafeText
                            style={{ fontFamily: 'ShareTech_400Regular' }}
                            className="text-tics-text text-[19px]"
                            accessibilityRole="header"
                          >
                            {title}
                          </SafeText>
                        )}
                        {description && (
                          <SafeText
                            allowUnlimited
                            style={{ fontFamily: 'ShareTech_400Regular' }}
                            className="mt-1 text-tics-muted text-[12px] leading-5"
                          >
                            {description}
                          </SafeText>
                        )}
                      </View>
                      {resolvedShowClose && (
                        <Pressable
                          onPress={requestClose}
                          hitSlop={6}
                          accessibilityRole="button"
                          accessibilityLabel="Close"
                          style={{ width: 44, height: 44 }}
                          className="items-center justify-center rounded-full bg-white/[0.08] active:opacity-75"
                        >
                          <Ionicons name="close" size={20} color="rgba(255,255,255,0.8)" />
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              </GestureDetector>

              {scrollable ? (
                <ScrollView
                  style={{ flexShrink: 1 }}
                  contentContainerStyle={resolvedContentStyle}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  bounces
                  overScrollMode="always"
                >
                  {children}
                </ScrollView>
              ) : (
                <View style={[{ flexShrink: 1 }, resolvedContentStyle]}>{children}</View>
              )}

              {hasFooter && (
                <View
                  className="border-t border-white/10 px-5 pt-3"
                  style={{ paddingBottom: Math.max(insets.bottom + 6, 16) }}
                >
                  {footer}
                  {actionsInFooter && (
                    <View
                      style={{
                        flexDirection: actionsLayout === 'row' ? 'row' : 'column',
                        gap: 10,
                      }}
                    >
                      {actions!.map((action) => (
                        <View
                          key={action.label}
                          style={{ flex: actionsLayout === 'row' ? 1 : undefined }}
                        >
                          <ActionButton action={action} />
                        </View>
                      ))}
                    </View>
                  )}

                  {secondaryInFooter && (
                    <View className="mt-3 pt-3 border-t border-white/10" style={{ gap: 10 }}>
                      {secondaryActions!.map((action) => (
                        <ActionButton key={action.label} action={action} />
                      ))}
                    </View>
                  )}

                  {hasThumbDismiss && (
                    <View style={{ marginTop: actionsInFooter || secondaryInFooter || footer ? 10 : 0 }}>
                      <ActionButton
                        action={{
                          label: thumbDismissLabel!,
                          variant: actionsInFooter || footer ? 'ghost' : 'secondary',
                          onPress: requestClose,
                        }}
                      />
                    </View>
                  )}
                </View>
              )}
            </Animated.View>
          </KeyboardAvoidingView>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
