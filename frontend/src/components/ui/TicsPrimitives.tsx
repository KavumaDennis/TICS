/**
 * TicsPrimitives.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Shared TICS UI building blocks used across Explore, Alerts, Recommendations,
 * and Trip Recovery so headers, chips, badges, and empty/error/loading states
 * share one cohesive visual identity using existing TICS NativeWind tokens and
 * @expo/vector-icons (Ionicons) — zero emojis, zero extra dependencies.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeText } from '@/src/components/responsive/SafeText';
import { haptics } from '@/src/motion/haptics';
import { DURATION, MIN_TOUCH_TARGET, SPRING_SNAPPY } from '@/src/motion/tokens';

export type IoniconName = ComponentProps<typeof Ionicons>['name'];

export type SemanticTone = 'critical' | 'warning' | 'info' | 'success' | 'accent' | 'neutral';

export const TONE_STYLES: Record<
  SemanticTone,
  { color: string; bg: string; icon: IoniconName }
> = {
  critical: {
    color: '#EF4444',
    bg: 'rgba(239,68,68,0.16)',
    icon: 'alert-circle-outline',
  },
  warning: {
    color: '#F59E0B',
    bg: 'rgba(245,158,11,0.16)',
    icon: 'warning-outline',
  },
  info: {
    color: '#3B82F6',
    bg: 'rgba(59,130,246,0.16)',
    icon: 'information-circle-outline',
  },
  success: {
    color: '#22C55E',
    bg: 'rgba(34,197,94,0.16)',
    icon: 'checkmark-circle-outline',
  },
  accent: {
    color: '#93C5FD',
    bg: 'rgba(30,86,205,0.28)',
    icon: 'sparkles-outline',
  },
  neutral: {
    color: '#94A3B8',
    bg: 'rgba(255,255,255,0.06)',
    icon: 'ellipse-outline',
  },
};

/* ── ScreenHeader ──────────────────────────────────────────────────────────── */

interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  rightActions?: ReactNode;
  leadingBadge?: ReactNode;
  respectSafeArea?: boolean;
}

export function ScreenHeader({
  title,
  subtitle,
  onBack,
  rightActions,
  leadingBadge,
  respectSafeArea = true,
}: ScreenHeaderProps) {
  const insets = useSafeAreaInsets();
  const topPad = respectSafeArea ? Math.max(insets.top, 8) : 0;

  return (
    <View className="p-1 pb-2">
      <View className="p-2 flex-row items-center gap-2.5 bg-tics-amber/25 border border-tics-amber/15 rounded-full">
        {onBack && (
          <Pressable
            onPress={() => {
              haptics.light();
              onBack();
            }}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={{ height: MIN_TOUCH_TARGET, width: MIN_TOUCH_TARGET }}
            className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/25 active:opacity-80"
          >
            <Ionicons name="chevron-back" size={20} color="#F8FAFC" />
          </Pressable>
        )}
        {leadingBadge}
        <View className="flex-1 px-1">
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular' }}
            className="text-tics-text text-[17px]"
            numberOfLines={1}
          >
            {title}
          </SafeText>
          {subtitle ? (
            <SafeText
              style={{ fontFamily: 'ShareTech_400Regular' }}
              className="text-tics-muted text-[12px] mt-0.5"
              numberOfLines={1}
            >
              {subtitle}
            </SafeText>
          ) : null}
        </View>
        {rightActions ? (
          <View className="flex-row items-center gap-2">{rightActions}</View>
        ) : null}
      </View>
    </View>
  );
}

/* ── HeaderIconButton ──────────────────────────────────────────────────────── */

export function HeaderIconButton({
  icon,
  onPress,
  loading = false,
  disabled = false,
  color = '#F8FAFC',
  accessibilityLabel,
}: {
  icon: IoniconName;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  color?: string;
  accessibilityLabel: string;
}) {
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);
  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={animStyle}>
      <Pressable
        onPress={() => {
          haptics.light();
          onPress();
        }}
        onPressIn={() => {
          if (!reducedMotion && !disabled && !loading) {
            scale.value = withTiming(0.92, { duration: DURATION.FAST });
          }
        }}
        onPressOut={() => {
          if (!reducedMotion) {
            scale.value = withSpring(1, SPRING_SNAPPY);
          }
        }}
        hitSlop={4}
        disabled={disabled || loading}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={{ height: MIN_TOUCH_TARGET, width: MIN_TOUCH_TARGET }}
        className={`items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/25 ${disabled ? 'opacity-50' : ''}`}
      >
        {loading ? (
          <ActivityIndicator size={16} color={color} />
        ) : (
          <Ionicons name={icon} size={18} color={color} />
        )}
      </Pressable>
    </Animated.View>
  );
}

/* ── FilterChip ────────────────────────────────────────────────────────────── */

interface FilterChipProps {
  label: string;
  active: boolean;
  onPress: () => void;
  count?: number;
  icon?: IoniconName;
  tone?: SemanticTone;
}

export function FilterChip({
  label,
  active,
  onPress,
  count,
  icon,
  tone = 'accent',
}: FilterChipProps) {
  const toneCfg = TONE_STYLES[tone];
  const reducedMotion = useReducedMotion();
  const scale = useSharedValue(1);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={animStyle}>
      <Pressable
        onPress={() => {
          haptics.selection();
          onPress();
        }}
        onPressIn={() => {
          if (!reducedMotion) {
            scale.value = withTiming(0.95, { duration: DURATION.FAST });
          }
        }}
        onPressOut={() => {
          if (!reducedMotion) {
            scale.value = withSpring(1, SPRING_SNAPPY);
          }
        }}
        hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        style={{
          minHeight: MIN_TOUCH_TARGET,
          backgroundColor: active ? toneCfg.bg : 'rgba(255,255,255,0.05)',
        }}
        className="flex-row items-center gap-1.5 rounded-full px-3.5 py-2.5"
      >
        {icon && (
          <Ionicons
            name={icon}
            size={14}
            color={active ? toneCfg.color : '#94A3B8'}
          />
        )}
        <SafeText
          style={{
            fontFamily: 'ShareTech_400Regular',
            color: active ? '#F8FAFC' : 'rgba(226,232,240,0.72)',
          }}
          className="text-[12px]"
        >
          {label}
          {typeof count === 'number' && count > 0 ? ` (${count})` : ''}
        </SafeText>
      </Pressable>
    </Animated.View>
  );
}

/* ── StatusBadge ───────────────────────────────────────────────────────────── */

interface StatusBadgeProps {
  label: string;
  tone?: SemanticTone;
  icon?: IoniconName;
  size?: 'sm' | 'md';
}

export function StatusBadge({
  label,
  tone = 'neutral',
  icon,
  size = 'sm',
}: StatusBadgeProps) {
  const cfg = TONE_STYLES[tone];
  const isSm = size === 'sm';
  return (
    <View
      style={{
        backgroundColor: cfg.bg,
      }}
      className={`flex-row items-center gap-1 rounded-full self-start ${isSm ? 'px-2.5 py-1.5' : 'px-3 py-1'}`}
    >
      {icon && <Ionicons name={icon} size={isSm ? 11 : 13} color={cfg.color} />}
      <SafeText
        style={{ fontFamily: 'ShareTech_400Regular', color: cfg.color }}
        className={isSm ? 'text-[10px] tracking-wider' : 'text-[11px] tracking-wider'}
      >
        {label}
      </SafeText>
    </View>
  );
}

/* ── StateView (Empty / Error / Loading) ───────────────────────────────────── */

interface StateViewProps {
  variant?: 'empty' | 'error' | 'loading';
  icon?: IoniconName;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
}

export function StateView({
  variant = 'empty',
  icon,
  title,
  message,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondaryAction,
}: StateViewProps) {
  const tone: SemanticTone =
    variant === 'error' ? 'critical' : variant === 'loading' ? 'info' : 'accent';
  const cfg = TONE_STYLES[tone];
  const resolvedIcon: IoniconName =
    icon ?? (variant === 'error' ? 'cloud-offline-outline' : 'compass-outline');

  return (
    <View className="items-center justify-center px-6 py-12">
      <View
        style={{
          width: 68,
          height: 68,
          borderRadius: 34,
          backgroundColor: cfg.bg,
        }}
        className="items-center justify-center mb-4"
      >
        {variant === 'loading' ? (
          <ActivityIndicator size="small" color={cfg.color} />
        ) : (
          <Ionicons name={resolvedIcon} size={30} color={cfg.color} />
        )}
      </View>

      <SafeText
        style={{ fontFamily: 'ShareTech_400Regular' }}
        className="text-tics-text text-[16px] text-center"
      >
        {title}
      </SafeText>

      {message ? (
        <SafeText
          allowUnlimited
          style={{ fontFamily: 'ShareTech_400Regular' }}
          className="text-tics-muted text-[13px] leading-5 text-center mt-2 max-w-[300px]"
        >
          {message}
        </SafeText>
      ) : null}

      {(actionLabel && onAction) || (secondaryLabel && onSecondaryAction) ? (
        <View className="flex-row items-center gap-3 mt-5">
          {actionLabel && onAction && (
            <Pressable
              onPress={onAction}
              className="rounded-full bg-tics-amber/35 border border-tics-amber/40 px-12 py-4 active:opacity-80"
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-tics-text text-[13px]"
              >
                {actionLabel}
              </SafeText>
            </Pressable>
          )}
          {secondaryLabel && onSecondaryAction && (
            <Pressable
              onPress={onSecondaryAction}
              className="rounded-full bg-white/[0.06] border border-white/15 px-5 py-3 active:opacity-80"
            >
              <SafeText
                style={{ fontFamily: 'ShareTech_400Regular' }}
                className="text-tics-muted text-[13px]"
              >
                {secondaryLabel}
              </SafeText>
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );
}
