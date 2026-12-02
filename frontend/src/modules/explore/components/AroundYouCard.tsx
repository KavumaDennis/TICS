/**
 * AroundYouCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Card component for displaying nearby places with distance and rating.
 * Uses NativeWind classes matching the TICS dark theme.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useMemo } from 'react';
import { View, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NearbyItem } from '@/src/modules/explore/types';
import {
  formatRating,
  formatDistance,
  resolveDestinationImages,
} from '@/src/modules/explore/utils';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { SafeText } from '@/src/components/responsive/SafeText';

interface AroundYouCardProps {
  place: NearbyItem;
  onPress: (item: NearbyItem) => void;
  onCoordinatePress?: (item: NearbyItem) => void;
}

export function AroundYouCard({ place, onPress }: AroundYouCardProps) {
  const urls = useMemo(
    () => resolveDestinationImages(place as unknown as Record<string, unknown>),
    [place],
  );
  const subject = useMemo(() => {
    const p = place as any;
    return {
      name: place.name,
      country: place.country,
      type: place.type,
      category: place.type,
      categories: place.tags,
      website: place.website,
      wikidata: p.metadata?.wikidata,
      wikipedia: p.metadata?.wikipedia,
      wikimediaCommons: p.metadata?.wikimediaCommons,
      directImage: p.metadata?.directImage,
      coordinates: place.coordinates,
    };
  }, [place]);

  return (
    <TouchableOpacity
      className="w-[150] h-[190] rounded-[17px] overflow-hidden mr-2.5 bg-[#121332]"
      onPress={() => onPress(place)}
      activeOpacity={0.85}
    >
      <FallbackImage
        uri={urls[0] ?? null}
        fallbackUris={urls.slice(1)}
        subject={subject}
        category={place.type}
        seed={place.name}
        className="w-full h-full"
        resizeMode="cover"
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