/**
 * AroundYouCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Card component for displaying nearby places with distance and rating.
 * Uses NativeWind classes matching the TICS dark theme.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useState } from 'react';
import { View, Image, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NearbyItem } from '@/src/modules/explore/types';
import {
  formatRating,
  formatDistance,
  toImageSource,
  resolveDestinationImage,
} from '@/src/modules/explore/utils';
import { SafeText } from '@/src/components/responsive/SafeText';

interface AroundYouCardProps {
  place: NearbyItem;
  onPress: (item: NearbyItem) => void;
  onCoordinatePress?: (item: NearbyItem) => void;
}

export function AroundYouCard({ place, onPress }: AroundYouCardProps) {
  const [failed, setFailed] = useState(false);
  const rawUrl = place.imageUrl || resolveDestinationImage(place as any) || null;
  useEffect(() => {
    setFailed(false);
  }, [rawUrl]);
  const source = toImageSource(failed ? null : rawUrl);

  return (
    <TouchableOpacity
      className="w-[150] h-[190] rounded-[17px] overflow-hidden mr-2.5 bg-[#121332]"
      onPress={() => onPress(place)}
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
          {place.name}
        </SafeText>
        <SafeText className="text-tics-text text-[11px] font-sharetech mt-0.5" numberOfLines={1}>
          {place.type.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase())}
        </SafeText>
        <View className="flex-row items-center gap-2 mt-1">
          <View className="flex-row items-center gap-0.5">
            <Ionicons name="location-outline" size={12} color="#FFF" />
            <SafeText className="text-tics-text text-[10px] font-sharetech">
              {formatDistance(place.distance)}
            </SafeText>
          </View>
          <View className="flex-row items-center gap-0.5">
            <Ionicons name="star" size={12} color="#FBBF24" />
            <SafeText className="text-tics-text text-[10px] font-sharetech">
              {formatRating(place.rating)}
            </SafeText>
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}