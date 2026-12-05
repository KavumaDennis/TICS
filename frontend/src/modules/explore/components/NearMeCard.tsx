/**
 * NearMeCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Card component for displaying a nearby place in the Near Me experience.
 * Features large image, place name, category, distance, travel time,
 * Google Rating, open/closed status, and action buttons.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { memo, useCallback, useMemo, useRef } from 'react';
import {
  View,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { NearbyPlace } from '@/src/modules/explore/types/nearme';
import { resolveDestinationImages } from '@/src/modules/explore/utils';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { SafeText } from '@/src/components/responsive/SafeText';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { captureViewOrigin } from '@/src/motion/heroOriginStore';
import { haptics } from '@/src/motion/haptics';

function NearMeCardImage({ place }: { place: NearbyPlace }) {
  const urls = useMemo(
    () => resolveDestinationImages(place as unknown as Record<string, unknown>),
    [place],
  );
  const subject = useMemo(
    () => ({
      name: place.name,
      category: place.category,
      categories: place.tags,
      website: place.website,
      coordinates: place.coordinates,
    }),
    [place],
  );
  return (
    <FallbackImage
      uri={urls[0] ?? null}
      fallbackUris={urls.slice(1)}
      subject={subject}
      category={place.category}
      seed={place.name}
      className="w-full h-full rounded-[24px]"
      resizeMode="cover"
    />
  );
}

/* ── Props ──────────────────────────────────────────────────────────────────── */

interface NearMeCardProps {
  place: NearbyPlace;
  onPress: (place: NearbyPlace) => void;
  onCoordinateJourney: (place: NearbyPlace) => void;
  onSave: (place: NearbyPlace) => void;
  onShare: (place: NearbyPlace) => void;
  isSaved?: boolean;
}

/* ── Category Icon Map ──────────────────────────────────────────────────────── */

const CATEGORY_ICONS: Record<string, string> = {
  all: 'apps-outline',
  attractions: 'compass-outline',
  museums: 'color-palette-outline',
  parks: 'leaf-outline',
  wildlife: 'paw-outline',
  historical_sites: 'business-outline',
  beaches: 'water-outline',
  restaurants: 'restaurant-outline',
  cafes: 'cafe-outline',
  shopping: 'cart-outline',
  hotels: 'bed-outline',
  religious_sites: 'business-outline',
  entertainment: 'film-outline',
};

const CATEGORY_LABELS: Record<string, string> = {
  all: 'All',
  attractions: 'Attraction',
  museums: 'Museum',
  parks: 'Park',
  wildlife: 'Wildlife',
  historical_sites: 'History',
  beaches: 'Beach',
  restaurants: 'Restaurant',
  cafes: 'Cafe',
  shopping: 'Shopping',
  hotels: 'Hotel',
  religious_sites: 'Religious',
  entertainment: 'Entertainment',
};

/* ── Component ──────────────────────────────────────────────────────────────── */

function NearMeCardComponent({
  place,
  onPress,
  onCoordinateJourney,
  onSave,
  onShare,
  isSaved = false,
}: NearMeCardProps) {
  const iconName = CATEGORY_ICONS[place.category] || 'location-outline';
  const label = CATEGORY_LABELS[place.category] || place.category;
  const distanceText = place.distance < 1
    ? `${Math.round(place.distance * 1000)}m`
    : `${place.distance.toFixed(1)}km`;

  const cardRef = useRef<View | null>(null);

  const handlePress = useCallback(() => {
    haptics.light();
    captureViewOrigin(
      cardRef,
      { key: place.id, borderRadius: 28, imageUri: place.imageUrl },
      () => onPress(place),
    );
  }, [onPress, place]);
  const handleCoordinate = useCallback(() => {
    haptics.light();
    onCoordinateJourney(place);
  }, [onCoordinateJourney, place]);
  const handleSave = useCallback(() => onSave(place), [onSave, place]);
  const handleShare = useCallback(() => {
    haptics.light();
    onShare(place);
  }, [onShare, place]);

  return (
    <View ref={cardRef} collapsable={false}>
      <TouchableOpacity
        className="mx-1 p-2 mb-4 rounded-4xl overflow-hidden bg-tics-amber/25 border border-tics-amber/10 "
        onPress={handlePress}
        activeOpacity={0.9}
      >
        {/* Hero Image — shared contract: remote → {uri}, missing/failed →
          deterministic LOCAL bundled asset (never a blank tile). */}
        <View className="relative h-44">
          <NearMeCardImage place={place} />
          {/* Gradient overlay */}
          <View className="absolute inset-0 bg-black/30 rounded-[24px]" />

          {/* Top badges */}
          <View className="absolute top-3 left-3 flex-row gap-2">
            {place.isOpen && (
              <View className="bg-green-500 rounded-full px-2.5 py-1">
                <SafeText className="text-white text-[11px] font-sharetech">Open</SafeText>
              </View>
            )}
            {!place.isOpen && place.openingHours && (
              <View className="bg-red-500 rounded-full px-2.5 py-1">
                <SafeText className="text-white text-[11px] font-sharetech">Closed</SafeText>
              </View>
            )}
            {place.isFree && (
              <View className="bg-[#3B82F6] rounded-full px-2.5 py-1">
                <SafeText className="text-white text-[11px] font-sharetech">Free</SafeText>
              </View>
            )}
          </View>

          {/* Rating badge */}
          <View className="absolute top-3 right-3 bg-black/70 rounded-full px-2.5 py-1 flex-row items-center">
            <Ionicons name="star" size={12} color="#FDCB6E" />
            <SafeText className="text-yellow-400 text-[12px] font-sharetech ml-1">
              {place.rating > 0 ? place.rating.toFixed(1) : 'New'}
            </SafeText>
          </View>

          {/* Bottom info overlay */}
          <View className="absolute bottom-2 left-3 rounded-full bg-tics-amber/40 px-3 border border-tics-amber/20 self-start">
            <SafeText className="text-white text-lg font-sharetech" numberOfLines={1}>
              {place.name}
            </SafeText>
          </View>
        </View>

        {/* Info section */}
        <View className="pt-2">
          {/* Category, distance, travel time */}
          <View className="flex-row items-center justify-between px-1">
            <View className="flex-row items-center gap-1.5">
              <View className="bg-tics-amber/35 border border-tics-amber/20 rounded-full w-9 h-7 items-center justify-center">
                <Ionicons name={iconName as any} size={14} color="#3B82F6" />
              </View>
              <SafeText className="text-tics-amber text-[12px] font-sharetech capitalize">{label}</SafeText>
            </View>
            <View className="flex-row items-center gap-3">
              <View className="flex-row items-center gap-1">
                <View className="bg-tics-amber/35 border border-tics-amber/20 rounded-full w-9 h-7 items-center justify-center">
                  <Ionicons name="location-outline" size={12} color="#3B82F6" />
                </View>
                <SafeText className="text-tics-amber text-[11px] font-sharetech">{distanceText}</SafeText>
              </View>
              <View className="flex-row items-center gap-1">
                <View className="bg-tics-amber/35 border border-tics-amber/20 rounded-full w-9 h-7 items-center justify-center">
                  <Ionicons name="car-outline" size={12} color="#3B82F6" />
                </View>
                <SafeText className="text-tics-amber text-[11px] font-sharetech">{place.travelTime.driving}min</SafeText>
              </View>
            </View>
            <View className='bg-tics-amber/35 border border-tics-amber/20 rounded-full p-1 px-3'>
              {/* Review count */}
              {place.reviewCount > 0 && (
                <SafeText className="text-tics-green text-[11px] font-sharetech mt-0.5 px-1">
                  Based on {place.reviewCount} reviews
                </SafeText>
              )}
            </View>
          </View>

          {/* Address */}
          <SafeText className="text-tics-muted text-[12px] font-sharetech mt-1.5 px-1" numberOfLines={1}>
            {place.vicinity || place.address}
          </SafeText>



          {/* Price level */}
          {place.priceLevel > 0 ? (
            <SafeText className="text-gray-400 text-[12px] font-sharetech mt-0.5 px-1">
              Price: {place.priceRange}
            </SafeText>
          ) : (<>
            <SafeText className='text-gray-400 text-[12px] font-sharetech mt-0.5 px-1'>
              Price: 0
            </SafeText>
          </>)}

          {/* Action buttons */}
          <View className="flex-row items-center gap-2 mt-3">
            <TouchableOpacity
              className="flex-1 bg-tics-amber/35  border border-tics-amber/20 rounded-full py-6 items-center flex-row justify-center gap-1.5"
              onPress={handleCoordinate}
            >
              <Ionicons name="navigate-outline" size={16} color="#FFF" />
              <SafeText className="text-white text-[13px] font-sharetech">Coordinate Journey</SafeText>
            </TouchableOpacity>

            <TouchableOpacity
              className="p-6 rounded-full bg-tics-amber/35  border border-tics-amber/20 items-center justify-center"
              onPress={handleSave}
              accessibilityRole="button"
              accessibilityLabel={isSaved ? 'Remove saved place' : 'Save place'}
            >
              <MorphIcon
                active={isSaved}
                activeName="bookmark"
                inactiveName="bookmark-outline"
                size={18}
                activeColor="#F59E0B"
                inactiveColor="#F8FAFC"
              />
            </TouchableOpacity>

            <TouchableOpacity
              className="p-6 rounded-full bg-tics-amber/35  border border-tics-amber/20 items-center justify-center"
              onPress={handleShare}
            >
              <Ionicons name="share-outline" size={18} color="#F8FAFC" />
            </TouchableOpacity>
          </View>

          {/* Events attached to this place */}
          {place.events && place.events.length > 0 && (
            <View className="mt-2 pt-2 border-t border-white/[0.06]">
              {place.events.slice(0, 2).map(event => (
                <View key={event.id} className="flex-row items-center gap-1.5 mt-1">
                  <View className="w-1.5 h-1.5 rounded-full bg-[#3B82F6]" />
                  <SafeText className="text-gray-400 text-[11px]" numberOfLines={1}>
                    {event.title}
                  </SafeText>
                </View>
              ))}
            </View>
          )}
        </View>
      </TouchableOpacity>
    </View>
  );
}

export const NearMeCard = memo(NearMeCardComponent);