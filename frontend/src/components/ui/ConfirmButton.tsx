/**
 * ConfirmButton.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Principle 1: Pulse to Confirm (Tangible Success States).
 *
 * Upgraded with choreographed downward label cascade, bouncing 3-dot wave
 * loader, checkmark draw-in, spring scale pulse, and micro-spark / confetti
 * burst via `InteractiveActionButton` while preserving exact visual appearance.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import {
  AnimatedCheckmark,
  InteractiveActionButton,
  type ButtonEffect,
} from '@/src/components/ui/InteractiveActionButton';

export { AnimatedCheckmark };

export interface ConfirmButtonProps {
  label: string;
  confirmedLabel?: string;
  confirmed?: boolean;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
  icon?: React.ReactNode;
  className?: string;
  style?: StyleProp<ViewStyle>;
  textClassName?: string;
  textColor?: string;
  confirmedColor?: string;
  spinnerColor?: string;
  accessibilityLabel?: string;
  effect?: ButtonEffect;
}

export function ConfirmButton({
  label,
  confirmedLabel = 'Saved',
  confirmed = false,
  loading = false,
  disabled = false,
  onPress,
  icon,
  className = '',
  style,
  textClassName = '',
  textColor = '#FFFFFF',
  confirmedColor = '#22C55E',
  spinnerColor = '#93C5FD',
  accessibilityLabel,
  effect = 'spark',
}: ConfirmButtonProps) {
  return (
    <InteractiveActionButton
      label={label}
      confirmedLabel={confirmedLabel}
      confirmed={confirmed}
      loading={loading}
      disabled={disabled}
      onPress={onPress}
      icon={icon}
      effect={effect}
      preserveSurfaceOnConfirm={false}
      containerStyle={style}
      className={`rounded-full ${className}`}
      textClassName={`text-[14px] font-semibold ${textClassName}`}
      textColor={textColor}
      confirmedColor={confirmedColor}
      dotColor={spinnerColor}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
