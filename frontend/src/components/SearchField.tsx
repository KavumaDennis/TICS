/**
 * SearchField.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Shared search input upgraded with:
 *  - Frequency of Use (Principle 7): instant 65ms focus glow ring
 *  - Fitts's Law (Principle 8): ≥44×44pt hit targets on clear & submit controls
 *  - Subtle haptic confirmation on clear / submit
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, TextInput, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { haptics } from '@/src/motion/haptics';
import { DURATION, makeHitSlop } from '@/src/motion/tokens';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

interface SearchFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  /** Fired by the action button and the keyboard submit key. When omitted,
   *  the action button simply dismisses the keyboard (live-filter searches). */
  onSubmit?: () => void;
  /** Fired when the clear button is pressed. Defaults to clearing the text. */
  onClear?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  autoFocus?: boolean;
  editable?: boolean;
  loading?: boolean;
  disabled?: boolean;
  submitIcon?: IoniconName;
  submitIconColor?: string;
  returnKeyType?: 'search' | 'send' | 'done' | 'go';
  /** Optional element rendered inside the pill, before the action button. */
  accessory?: ReactNode;
  containerClassName?: string;
  testID?: string;
}

const CLEAR_HIT_SLOP = makeHitSlop(28, 28);

export function SearchField({
  value,
  onChangeText,
  placeholder = 'Where do you want to go?',
  onSubmit,
  onClear,
  onFocus,
  onBlur,
  autoFocus = false,
  editable = true,
  loading = false,
  disabled = false,
  submitIcon = 'search-outline',
  submitIconColor = '#3B82F6',
  returnKeyType = 'search',
  accessory,
  containerClassName = '',
  testID,
}: SearchFieldProps) {
  const reducedMotion = useReducedMotion();
  const focusProgress = useSharedValue(0);

  const submitDisabled = disabled || loading || (Boolean(onSubmit) && !value.trim());
  const handleSubmit = () => {
    haptics.light();
    if (onSubmit) {
      if (value.trim()) onSubmit();
    } else {
      Keyboard.dismiss();
    }
  };

  const containerStyle = useAnimatedStyle(() => ({
    borderColor: interpolateColor(
      focusProgress.value,
      [0, 1],
      ['rgba(59, 130, 246, 0.50)', 'rgba(96, 165, 250, 0.85)'],
    ),
  }));

  return (
    <Animated.View
      style={containerStyle}
      className={`flex-row items-center gap-2.5 rounded-full px-1 py-1.5 border ${containerClassName}`}
    >
      <TextInput
        testID={testID}
        style={{ fontFamily: 'ShareTech_400Regular' }}
        className="flex-1 text-[#F8FAFC] text-[15px] pl-2"
        placeholder={placeholder}
        placeholderTextColor="rgba(226,232,240,0.5)"
        value={value}
        onChangeText={onChangeText}
        onFocus={() => {
          focusProgress.value = withTiming(1, {
            duration: reducedMotion ? 0 : DURATION.FAST,
          });
          onFocus?.();
        }}
        onBlur={() => {
          focusProgress.value = withTiming(0, {
            duration: reducedMotion ? 0 : DURATION.FAST,
          });
          onBlur?.();
        }}
        onSubmitEditing={handleSubmit}
        returnKeyType={returnKeyType}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        editable={editable && !loading}
      />
      {value.length > 0 && (
        <TouchableOpacity
          onPress={() => {
            haptics.selection();
            if (onClear) onClear();
            else onChangeText('');
          }}
          hitSlop={CLEAR_HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          className="p-1.5"
        >
          <Ionicons name="close-circle" size={20} color="#9CA3AF" />
        </TouchableOpacity>
      )}
      {accessory}
      <TouchableOpacity
        onPress={handleSubmit}
        disabled={submitDisabled}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel="Submit search"
        style={{ width: 40, height: 40 }}
        className={`flex items-center justify-center bg-tics-amber/35 border border-tics-amber/20 rounded-full ${submitDisabled ? 'opacity-60' : 'active:opacity-80'}`}
      >
        {loading ? (
          <ActivityIndicator size="small" color={submitIconColor} />
        ) : (
          <Ionicons name={submitIcon} size={20} color={submitIconColor} />
        )}
      </TouchableOpacity>
    </Animated.View>
  );
}

export default SearchField;
