/**
 * SearchField.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Shared search input used across the app.
 * Visual source of truth: the "Discover Your Next Adventure" hero search bar
 * on ExploreHomeScreen (dark pill, blue hairline border, amber circular action).
 * Every in-app search field renders this component so the treatment stays
 * identical wherever the user searches.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Keyboard, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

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

export function SearchField({
  value,
  onChangeText,
  placeholder = 'Where do you want to go?',
  onSubmit,
  onClear,
  onFocus,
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
  const submitDisabled = disabled || loading || (Boolean(onSubmit) && !value.trim());
  const handleSubmit = () => {
    if (onSubmit) {
      if (value.trim()) onSubmit();
    } else {
      Keyboard.dismiss();
    }
  };

  return (
    <View
      className={`flex-row items-center gap-2.5 bg-[#121332] rounded-full px-1.5 py-1.5 border border-[#3B82F6]/30 ${containerClassName}`}
    >
      <TextInput
        testID={testID}
        className="flex-1 text-[#F8FAFC] text-[15px] placeholder:font-sharetech pl-2"
        placeholder={placeholder}
        placeholderTextColor="#6B7280"
        value={value}
        onChangeText={onChangeText}
        onFocus={onFocus}
        onSubmitEditing={handleSubmit}
        returnKeyType={returnKeyType}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        editable={editable && !loading}
      />
      {value.length > 0 && (
        <TouchableOpacity onPress={() => (onClear ? onClear() : onChangeText(''))} className="p-1">
          <Ionicons name="close-circle" size={20} color="#9CA3AF" />
        </TouchableOpacity>
      )}
      {accessory}
      <TouchableOpacity
        onPress={handleSubmit}
        disabled={submitDisabled}
        style={{ width: 46, height: 46 }}
        className={`flex items-center justify-center bg-tics-amber/25 rounded-full ${submitDisabled ? 'opacity-60' : 'active:opacity-80'}`}
      >
        {loading ? (
          <ActivityIndicator size="small" color={submitIconColor} />
        ) : (
          <Ionicons name={submitIcon} size={20} color={submitIconColor} />
        )}
      </TouchableOpacity>
    </View>
  );
}

export default SearchField;
