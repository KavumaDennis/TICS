/**
 * BottomSheet — the single sheet primitive for TICS.
 * ─────────────────────────────────────────────────────────────────────────────
 * Portals its content above navigation via a transparent Modal, slides up with
 * a reanimated spring, supports drag-to-dismiss, Android back dismissal,
 * safe-area padding, keyboard avoidance and an optional fixed action footer.
 *
 * Every sheet in the app should use this component so behaviour and styling
 * stay identical.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { SafeText } from '@/src/components/responsive/SafeText';

const SPRING = { damping: 22, stiffness: 220, mass: 0.7 };
const MAX_DRAG_OFFSET = 140;

export type BottomSheetActionVariant = 'primary' | 'secondary' | 'destructive' | 'ghost';

export interface BottomSheetAction {
  label: string;
  onPress: () => void;
  variant?: BottomSheetActionVariant;
  loading?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export interface BottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children?: React.ReactNode;
  /** Fixed action area rendered below the scrollable content. */
  footer?: React.ReactNode;
  /** Convenience API for conventional sheet actions. */
  actions?: BottomSheetAction[];
  actionsLayout?: 'row' | 'stack';
  /** Fraction of the window height the sheet may occupy. */
  maxHeightRatio?: number;
  /** Defaults to true. Set false when children bring their own ScrollView. */
  scrollable?: boolean;
  /** Hide the title header while keeping the handle (e.g. media-first sheets). */
  showHeader?: boolean;
  showHandle?: boolean;
  showCloseButton?: boolean;
  dismissible?: boolean;
  paddedContent?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
  sheetStyle?: StyleProp<ViewStyle>;
  zIndex?: number;
  /** Fired after the closing animation completes. */
  onClosed?: () => void;
}

function ActionButton({ action }: { action: BottomSheetAction }) {
  const { label, onPress, variant = 'primary', loading, disabled } = action;
  const busy = !!loading;
  const isDisabled = !!disabled || busy;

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
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy }}
      disabled={isDisabled}
      onPress={onPress}
      className={`${base} ${variants[variant]} ${isDisabled ? 'opacity-50' : 'active:opacity-80'}`}
    >
      {busy ? (
        <ActivityIndicator size="small" color={spinner[variant]} />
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
  actionsLayout = 'stack',
  maxHeightRatio = 0.9,
  scrollable = true,
  showHeader = true,
  showHandle = true,
  showCloseButton = true,
  dismissible = true,
  paddedContent = true,
  contentContainerStyle,
  sheetStyle,
  zIndex = 9999,
  onClosed,
}: BottomSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const [rendered, setRendered] = useState(visible);
  const translateY = useSharedValue(windowHeight);
  const backdropOpacity = useSharedValue(0);
  const closingRef = useRef(false);

  const finishClose = useCallback(() => {
    setRendered(false);
    onClosed?.();
  }, [onClosed]);

  const requestClose = useCallback(() => {
    if (!dismissible || closingRef.current) return;
    onClose();
  }, [dismissible, onClose]);

  useEffect(() => {
    if (visible) {
      closingRef.current = false;
      setRendered(true);
      translateY.value = withSpring(0, SPRING);
      backdropOpacity.value = withTiming(1, { duration: 180 });
      return;
    }

    if (!rendered) return;
    closingRef.current = true;
    backdropOpacity.value = withTiming(0, { duration: 160 });
    translateY.value = withTiming(windowHeight, { duration: 220 }, (finished) => {
      if (finished) runOnJS(finishClose)();
    });
  }, [visible, rendered, windowHeight, finishClose, translateY, backdropOpacity]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          dismissible && gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_event, gesture) => {
          translateY.value = Math.max(0, gesture.dy);
        },
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dy > MAX_DRAG_OFFSET || gesture.vy > 0.9) {
            requestClose();
          } else {
            translateY.value = withSpring(0, SPRING);
          }
        },
        onPanResponderTerminate: () => {
          translateY.value = withSpring(0, SPRING);
        },
      }),
    [dismissible, requestClose, translateY],
  );

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const backdropAnimatedStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  if (!rendered) return null;

  const actionsInFooter = actions && actions.length > 0;
  const hasFooter = !!footer || actionsInFooter;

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
      <View
        style={{ flex: 1, justifyContent: 'flex-end', zIndex }}
        accessibilityViewIsModal
        importantForAccessibility="yes"
      >
        <Animated.View style={[StyleSheet.absoluteFill, backdropAnimatedStyle]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close sheet"
            onPress={requestClose}
            style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' }}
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
                borderTopLeftRadius: 34,
                borderTopRightRadius: 34,
              },
              sheetAnimatedStyle,
              sheetStyle,
            ]}
            className="overflow-hidden border-t border-tics-amber/10 bg-[#0d1028]"
          >
            {showHandle && (
              <View {...panResponder.panHandlers}>
                <Pressable
                  onPress={requestClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close sheet"
                  className="items-center pt-3 pb-1"
                >
                  <View
                    style={{
                      width: 40,
                      height: 4,
                      borderRadius: 2,
                      backgroundColor: 'rgba(148,163,184,0.3)',
                    }}
                  />
                </Pressable>
              </View>
            )}

            {showHeader && (title || description) && (
              <View className="flex-row items-start justify-between gap-4 px-5 pb-3 pt-2">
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
                {showCloseButton && (
                  <Pressable
                    onPress={requestClose}
                    accessibilityRole="button"
                    accessibilityLabel="Close"
                    className="h-9 w-9 items-center justify-center rounded-full bg-white/[0.06]"
                  >
                    <Ionicons name="close" size={18} color="rgba(255,255,255,0.7)" />
                  </Pressable>
                )}
              </View>
            )}

            {scrollable ? (
              <ScrollView
                style={{ flexShrink: 1 }}
                contentContainerStyle={resolvedContentStyle}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {children}
              </ScrollView>
            ) : (
              <View style={[{ flexShrink: 1 }, resolvedContentStyle]}>{children}</View>
            )}

            {hasFooter && (
              <View
                className="border-t border-white/10 px-5 pt-3"
                style={{ paddingBottom: Math.max(insets.bottom, 12) }}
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
              </View>
            )}
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}
