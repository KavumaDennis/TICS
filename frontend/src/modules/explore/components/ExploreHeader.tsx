/**
 * ExploreHeader.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Reusable dark-theme header component for the Explore module using Ionicons.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import { View, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeText } from '@/src/components/responsive/SafeText';

interface ExploreHeaderProps {
  onSearchPress: () => void;
  onNotificationPress?: () => void;
  locationName?: string;
  searchQuery?: string;
}

export function ExploreHeader({
  onSearchPress,
  onNotificationPress,
  locationName,
  searchQuery,
}: ExploreHeaderProps) {
  return (
    <View className="bg-[#0a0b1e] px-4 pt-12 pb-3">
      <View className="flex-row items-center justify-between mb-3">
        <View className="flex-row items-center gap-2 flex-1">
          <SafeText className="text-2xl text-tics-text font-sharetech">Explore</SafeText>
          {locationName ? (
            <View className="flex-row items-center gap-1 bg-white/[0.06] rounded-full px-2.5 py-1">
              <Ionicons name="location-outline" size={12} color="#60A5FA" />
              <SafeText className="text-xs text-tics-muted font-sharetech" numberOfLines={1}>
                {locationName}
              </SafeText>
            </View>
          ) : null}
        </View>
        {onNotificationPress && (
          <TouchableOpacity
            onPress={onNotificationPress}
            className="w-10 h-10 rounded-full bg-white/[0.06] border border-white/10 items-center justify-center"
          >
            <Ionicons name="notifications-outline" size={18} color="#F8FAFC" />
          </TouchableOpacity>
        )}
      </View>

      <TouchableOpacity
        className="flex-row items-center bg-[#121332] border border-[#3B82F6]/30 rounded-full px-4 py-3.5 gap-2.5"
        onPress={onSearchPress}
        activeOpacity={0.8}
      >
        <Ionicons name="search-outline" size={18} color="#60A5FA" />
        <SafeText className="text-sm text-tics-muted font-sharetech flex-1" numberOfLines={1}>
          {searchQuery || 'Where do you want to go?'}
        </SafeText>
      </TouchableOpacity>
    </View>
  );
}
