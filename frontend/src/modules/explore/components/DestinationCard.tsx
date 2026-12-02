/**
 * DestinationCard.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Upgraded with:
 *  - Expand the Same Element (Principle 2): captures card image bounds before
 *    navigating so DestinationDetailScreen expands seamlessly from the card.
 *  - Crossfade Icons (Principle 3): MorphIcon bookmark toggle.
 *  - Fitts's Law (Principle 8): ≥44×44pt effective touch target on bookmark.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useMemo, useRef } from 'react';
import { View, TouchableOpacity } from 'react-native';
import type { Destination } from '@/src/modules/explore/types';
import {
  formatRating,
  getDestinationPrimaryImage,
  resolveDestinationImages,
} from '@/src/modules/explore/utils';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { Ionicons } from '@expo/vector-icons';
import { SafeText } from '@/src/components/responsive/SafeText';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { captureViewOrigin } from '@/src/motion/heroOriginStore';
import { haptics } from '@/src/motion/haptics';
import { makeHitSlop } from '@/src/motion/tokens';

function CardImage({ destination, className }: { destination: Destination; className?: string }) {
  const allUrls = useMemo(
    () => resolveDestinationImages(destination as unknown as Record<string, unknown>),
    [destination],
  );
  const subject = useMemo(() => {
    const d = destination as any;
    return {
      name: destination.name,
      city: destination.city,
      country: destination.country,
      categories: destination.categories,
      category: d.primaryCategory || destination.categories?.[0],
      website: d.website,
      wikidata: d.metadata?.wikidata,
      wikipedia: d.metadata?.wikipedia,
      wikimediaCommons: d.metadata?.wikimediaCommons,
      directImage: d.metadata?.directImage,
      coordinates: destination.coordinates,
    };
  }, [destination]);

  return (
    <FallbackImage
      uri={allUrls[0] ?? null}
      fallbackUris={allUrls.slice(1)}
      subject={subject}
      category={destination.categories?.[0]}
      seed={destination.name}
      className={className}
      resizeMode="cover"
    />
  );
}

interface DestinationCardProps {
  destination: Destination;
  onPress: (destination: Destination) => void;
  onCoordinatePress?: (destination: Destination) => void;
  onSavePress?: (destination: Destination) => void;
  isSaved?: boolean;
  compact?: boolean;
  /** Optional top-left tag/badge rendered in a non-overlapping row beside the save button. */
  badge?: React.ReactNode;
}

const COMPACT_SAVE_SLOP = makeHitSlop(34, 34);
const FULL_SAVE_SLOP = makeHitSlop(40, 40);

export function DestinationCard({
  destination,
  onPress,
  onCoordinatePress,
  onSavePress,
  isSaved = false,
  compact = false,
  badge,
}: DestinationCardProps) {
  const heroRef = useRef<View | null>(null);

  const handleOpen = () => {
    haptics.light();
    captureViewOrigin(
      heroRef,
      {
        key: destination.id,
        borderRadius: compact ? 17 : 28,
        imageUri: getDestinationPrimaryImage(destination),
      },
      () => onPress(destination),
    );
  };

  if (compact) {
    return (
      <View ref={heroRef} collapsable={false}>
        <TouchableOpacity
          className="w-[140] h-[180] rounded-[17px] overflow-hidden mr-2.5"
          onPress={handleOpen}
          activeOpacity={0.85}
        >
          <CardImage destination={destination} className="w-full h-full" />
          {(badge || onSavePress) && (
            <View
              pointerEvents="box-none"
              className="absolute top-2 left-2 right-2 flex-row items-center justify-between gap-1.5"
            >
              <View pointerEvents="none" className="flex-1 items-start min-w-0">
                {badge}
              </View>
              {onSavePress && (
                <TouchableOpacity
                  className="w-[34px] h-[34px] shrink-0 rounded-full bg-tics-amber/65 border border-tics-amber/60 items-center justify-center"
                  onPress={() => onSavePress(destination)}
                  hitSlop={COMPACT_SAVE_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel={isSaved ? 'Remove saved destination' : 'Save destination'}
                >
                  <MorphIcon
                    active={isSaved}
                    activeName="bookmark"
                    inactiveName="bookmark-outline"
                    size={16}
                    activeColor="#F59E0B"
                    inactiveColor="#FFF"
                  />
                </TouchableOpacity>
              )}
            </View>
          )}
          <View className="absolute bottom-1 left-1 right-1 p-2.5 bg-[#0a0b1e]/85 border border-tics-amber/40 rounded-2xl">
            <SafeText className="text-tics-text text-sm font-sharetech" numberOfLines={1}>
              {destination.name}
            </SafeText>
            <SafeText className="text-tics-muted text-[11px] font-sharetech mt-0.5" numberOfLines={1}>
              {[destination.city && destination.city !== destination.name ? destination.city : null, destination.country]
                .filter(Boolean)
                .join(', ') || destination.country}
            </SafeText>
          </View>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <TouchableOpacity
      className="mx-1 p-2 mb-4 rounded-4xl overflow-hidden bg-tics-amber/25 border border-tics-amber/10"
      onPress={handleOpen}
      activeOpacity={0.9}
    >
      <View ref={heroRef} collapsable={false}>
        <CardImage destination={destination} className="w-full h-[180] rounded-[28px]" />
      </View>
      {(destination.rating ?? 0) > 0 && (
        <View className="absolute top-5 right-5 bg-black/70 rounded-full px-2.5 py-1 flex-row items-center gap-1">
          <Ionicons name="star" size={12} color="#FBBF24" />
          <SafeText className="text-amber-300 text-xs font-sharetech">
            {formatRating(destination.rating)}
          </SafeText>
        </View>
      )}
      {onSavePress && (
        <TouchableOpacity
          className="absolute top-5 left-5 w-11 h-11 rounded-full bg-black/70 items-center justify-center"
          onPress={() => onSavePress(destination)}
          hitSlop={FULL_SAVE_SLOP}
          accessibilityRole="button"
          accessibilityLabel={isSaved ? 'Remove saved destination' : 'Save destination'}
        >
          <MorphIcon
            active={isSaved}
            activeName="bookmark"
            inactiveName="bookmark-outline"
            size={20}
            activeColor="#F59E0B"
            inactiveColor="#FFF"
          />
        </TouchableOpacity>
      )}
      <View>
        <View className="mt-1 px-1 flex-row items-center">
          <Ionicons name="location-outline" size={15} color="#FFF" />
          <SafeText className="ml-1 flex-1 text-tics-text text-lg font-sharetech mt-1 px-1" numberOfLines={1}>
            {[destination.name, destination.country].filter(Boolean).join(', ')}
          </SafeText>
        </View>
        {destination.description ? (
          <SafeText className="text-tics-muted px-1 text-[13px] font-sharetech mt-2 leading-[18px]" numberOfLines={2}>
            {destination.description}
          </SafeText>
        ) : null}
        {onCoordinatePress && (
          <TouchableOpacity
            className="bg-tics-amber/35 border border-tics-amber/20 py-5 rounded-full items-center mt-3"
            onPress={() => {
              haptics.light();
              onCoordinatePress(destination);
            }}
          >
            <SafeText className="text-white font-sharetech">Coordinate My Journey</SafeText>
          </TouchableOpacity>
        )}
      </View>
    </TouchableOpacity>
  );
}
