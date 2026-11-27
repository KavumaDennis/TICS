/**
 * WeekendEscapeCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Card component for displaying weekend escape destinations.
 * Uses NativeWind classes matching the TICS dark theme.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useState } from 'react';
import { View, Image, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { WeekendEscape } from '@/src/modules/explore/types';
import {
  formatRating,
  toImageSource,
  resolveDestinationImage,
} from '@/src/modules/explore/utils';
import { SafeText } from '@/src/components/responsive/SafeText';

interface WeekendEscapeCardProps {
  escape: WeekendEscape;
  onPress: (escape: WeekendEscape) => void;
  onCoordinatePress?: (escape: WeekendEscape) => void;
}

export function WeekendEscapeCard({ escape, onPress }: WeekendEscapeCardProps) {
  const [failed, setFailed] = useState(false);
  const rawUrl =
    escape.destination.images?.[0]?.url ||
    resolveDestinationImage(escape.destination as unknown as Record<string, unknown>) ||
    null;

  useEffect(() => {
    setFailed(false);
  }, [rawUrl]);

  const source = toImageSource(failed ? null : rawUrl);

  return (
    <TouchableOpacity
      className="w-[160] h-[200] rounded-[17px] overflow-hidden mr-2.5 bg-[#121332]"
      onPress={() => onPress(escape)}
      activeOpacity={0.85}
    >
      <Image
        source={source}
        className="w-full h-full"
        onError={() => {
          if (!failed) setFailed(true);
        }}
      />
      <View className="absolute bottom-1 left-1 right-1 p-2.5 bg-[#0a0b1e]/85 border border-tics-amber/40 rounded-2xl">
        <SafeText className="text-tics-text text-sm font-sharetech" numberOfLines={1}>
          {escape.destination.name}
        </SafeText>
        <SafeText className="text-tics-muted text-[11px] font-sharetech mt-0.5" numberOfLines={1}>
          {escape.destination.country}
        </SafeText>
        <View className="flex-row items-center gap-2 mt-1">
          <View className="flex-row items-center gap-0.5">
            <Ionicons name="location-outline" size={12} color="#93C5FD" />
            <SafeText className="text-tics-text text-[10px] font-sharetech">
              {escape.distance.toFixed(1)} km
            </SafeText>
          </View>
          <View className="flex-row items-center gap-0.5">
            <Ionicons name="time-outline" size={12} color="#93C5FD" />
            <SafeText className="text-tics-text text-[10px] font-sharetech">
              {escape.travelTime}
            </SafeText>
          </View>
        </View>
      </View>
      {escape.destination.rating > 0 && (
        <View className="absolute top-2 right-2 bg-black/70 rounded-full px-2 py-1 flex-row items-center gap-1">
          <Ionicons name="star" size={10} color="#FBBF24" />
          <SafeText className="text-amber-300 text-[10px] font-sharetech">
            {formatRating(escape.destination.rating)}
          </SafeText>
        </View>
      )}
    </TouchableOpacity>
  );
}