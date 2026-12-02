/**
 * DestinationDetailScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Rich destination detail screen in consistent TICS dark theme:
 *  - Wired header Bookmark & Share buttons with safe-area top padding
 *  - Reliable FallbackImage hero carousel
 *  - Structured weather summary formatting (never raw JSON.stringify)
 *  - Honest destination highlights (no fabricated popularity rank)
 *  - Tappable Related Destinations, Upcoming Events, and Emergency Contacts
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  FlatList,
  Linking,
  Share,
  Text,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useDestinationDetail } from '@/src/modules/explore/hooks/useDestinationDetail';
import { useExploreAnalytics } from '@/src/modules/explore/hooks/useExploreAnalytics';
import { ExploreScreenSkeleton } from '@/src/modules/explore/components/LoadingSkeleton';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import {
  DESTINATION_FALLBACK_IMAGE,
  isValidImageUrl,
  resolveDestinationImage,
} from '@/src/modules/explore/utils';
import type { Destination } from '@/src/modules/explore/types';
import { useAlertModal } from '@/src/components/AlertModal';
import { ScreenHeader, StateView, StatusBadge } from '@/src/components/ui/TicsPrimitives';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { heroOriginStore } from '@/src/motion/heroOriginStore';
import { DURATION, SPRING_SNAPPY } from '@/src/motion/tokens';
import { startOperatorMatchForDestination } from '@/src/utils/operatorMatchBridge';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const GALLERY_WIDTH = SCREEN_WIDTH - 16;

const PRIORITY_TONES: Record<string, { label: string; tone: 'critical' | 'info' | 'neutral' }> = {
  essential: { label: 'ESSENTIAL', tone: 'critical' },
  recommended: { label: 'RECOMMENDED', tone: 'info' },
  optional: { label: 'OPTIONAL', tone: 'neutral' },
};

function formatWeatherSummary(summary: unknown): string {
  if (!summary) return '';
  if (typeof summary === 'string') return summary;
  if (typeof summary === 'object') {
    const obj = summary as Record<string, any>;
    const parts: string[] = [];
    if (obj.condition || obj.description) parts.push(String(obj.condition || obj.description));
    if (obj.temp != null || obj.avgTemp != null || obj.tempC != null) {
      parts.push(`${Math.round(Number(obj.temp ?? obj.avgTemp ?? obj.tempC))}°C`);
    }
    if (obj.bestSeason) parts.push(`Best season: ${obj.bestSeason}`);
    if (obj.summary && typeof obj.summary === 'string') parts.push(obj.summary);
    if (parts.length > 0) return parts.join(' · ');
  }
  return 'Seasonal weather conditions vary — check live forecast closer to departure.';
}

interface DestinationDetailScreenProps {
  destinationId: string;
  onCoordinateJourney: (destination: Destination) => void;
  onBack: () => void;
}

export function DestinationDetailScreen({
  destinationId,
  onCoordinateJourney,
  onBack,
}: DestinationDetailScreenProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const {
    destination,
    events,
    relatedDestinations,
    loading,
    error,
    saving,
    isSaved,
    saveDestination,
    unsaveDestination,
    refresh,
  } = useDestinationDetail(destinationId);

  const analytics = useExploreAnalytics();
  const { modal: alertModal } = useAlertModal();
  const scrollRef = useRef<ScrollView>(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [showFullDescription, setShowFullDescription] = useState(false);
  const [failedHeroUrls, setFailedHeroUrls] = useState<string[]>([]);

  // Principle 2: Expand the Same Element — spatial entry from tapped DestinationCard
  const reducedMotion = useReducedMotion();
  const heroProgress = useSharedValue(1);
  const originStartY = useSharedValue(0);
  const originStartScale = useSharedValue(1);

  useEffect(() => {
    setFailedHeroUrls([]);
    setActiveImageIndex(0);
    setShowFullDescription(false);

    const origin = heroOriginStore.consume(destinationId);
    if (origin && !reducedMotion) {
      originStartY.value = Math.max(-160, Math.min(240, origin.y - 40));
      originStartScale.value = Math.max(0.55, Math.min(0.95, origin.width / Math.max(1, GALLERY_WIDTH)));
      heroProgress.value = 0;
      heroProgress.value = withSpring(1, SPRING_SNAPPY);
    } else if (reducedMotion) {
      heroProgress.value = withTiming(1, { duration: DURATION.FAST });
    } else {
      heroProgress.value = 1;
    }
  }, [destinationId, heroProgress, originStartScale, originStartY, reducedMotion]);

  const heroContainerStyle = useAnimatedStyle(() => {
    if (reducedMotion) return {};
    return {
      transform: [
        { translateY: interpolate(heroProgress.value, [0, 1], [originStartY.value, 0]) },
        { scale: interpolate(heroProgress.value, [0, 1], [originStartScale.value, 1]) },
      ],
    };
  });

  const markHeroUrlFailed = useCallback((url: string) => {
    setFailedHeroUrls((prev) => (prev.includes(url) ? prev : [...prev, url]));
  }, []);

  const handleCoordinateJourney = useCallback(() => {
    if (!destination) return;
    analytics.trackCoordinateJourney(destination.id, destination.name);
    onCoordinateJourney(destination);
  }, [destination, analytics, onCoordinateJourney]);

  const handleFindOperators = useCallback(() => {
    if (!destination) return;
    const rawCategories = Array.isArray((destination as any).categories)
      ? ((destination as any).categories as string[])
      : [];
    startOperatorMatchForDestination(router, {
      name: destination.name,
      country: destination.country,
      destinationId: destination.id,
      category: rawCategories[0] ?? (destination as any).category,
      tags: rawCategories,
    });
  }, [destination, router]);

  const handleSaveToggle = useCallback(async () => {
    if (!destination) return;
    // Optimistic UI + rollback toast handled inside useDestinationDetail
    if (isSaved) {
      await unsaveDestination();
    } else {
      await saveDestination();
    }
  }, [destination, isSaved, saveDestination, unsaveDestination]);

  const handleShare = useCallback(async () => {
    if (!destination) return;
    const location = [destination.city, destination.country].filter(Boolean).join(', ');
    const message = [
      `${destination.name}${location ? ` (${location})` : ''}`,
      destination.description ? destination.description.slice(0, 180) : '',
      'Discovered on TICS',
    ]
      .filter(Boolean)
      .join('\n\n');
    await Share.share({ title: destination.name, message }).catch(() => undefined);
  }, [destination]);

  if (loading && !destination) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="Destination" onBack={onBack} />
        <ExploreScreenSkeleton />
      </View>
    );
  }

  if (error || !destination) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="Destination" onBack={onBack} />
        <StateView
          variant="error"
          icon="compass-outline"
          title="Destination not found"
          message={error || 'We could not load details for this destination.'}
          actionLabel="Try Again"
          onAction={refresh}
          secondaryLabel="Go Back"
          onSecondaryAction={onBack}
        />
      </View>
    );
  }

  const resolvedCover = resolveDestinationImage(destination as unknown as Record<string, unknown>);
  const heroUrls = Array.from(
    new Set(
      [
        ...(destination.images ?? [])
          .map((img) => img?.url)
          .filter((url): url is string => isValidImageUrl(url)),
        ...(isValidImageUrl(resolvedCover) ? [resolvedCover] : []),
      ].filter((url) => url !== DESTINATION_FALLBACK_IMAGE),
    ),
  );
  const validHeroUrls = heroUrls.filter((url) => !failedHeroUrls.includes(url));
  const clampedActiveIndex = Math.min(activeImageIndex, Math.max(validHeroUrls.length - 1, 0));

  const locationLine = [
    destination.city && destination.city !== destination.name ? destination.city : null,
    destination.country,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <View className="flex-1 bg-[#0a0b1e] p-1">
      {/* Floating Header with Safe-Area Top Padding */}
      <View
        className="absolute left-1 right-1 top-2 z-10 flex-row justify-between items-center p-2 bg-[#0a0b1e]/75 border border-white/5 rounded-full"
      >
        <TouchableOpacity
          onPress={onBack}
          accessibilityLabel="Go back"
          className="w-11 h-11 justify-center items-center rounded-full bg-tics-amber/70"
        >
          <Ionicons name="chevron-back" size={22} color="#F8FAFC" />
        </TouchableOpacity>
        <View className="flex-row gap-2">
          <TouchableOpacity
            onPress={handleSaveToggle}
            accessibilityLabel={isSaved ? 'Remove saved destination' : 'Save destination'}
            className="w-11 h-11 justify-center items-center rounded-full bg-tics-amber/70"
          >
            <MorphIcon
              active={isSaved}
              activeName="bookmark"
              inactiveName="bookmark-outline"
              size={20}
              activeColor="#22C55E"
              inactiveColor="#F8FAFC"
            />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleShare}
            accessibilityLabel="Share destination"
            className="w-11 h-11 justify-center items-center rounded-full bg-tics-amber/70"
          >
            <Ionicons name="share-social-outline" size={20} color="#F8FAFC" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        bounces
        overScrollMode="always"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32, paddingTop: Math.max(insets.top, 8) }}
        className='px-1'
      >
        {/* Hero Image Gallery — expands smoothly from tapped DestinationCard */}
        <Animated.View style={heroContainerStyle} className="relative">
          {validHeroUrls.length > 1 ? (
            <>
              <FlatList
                data={validHeroUrls}
                horizontal
                pagingEnabled
                bounces
                overScrollMode="always"
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={(e) => {
                  const index = Math.round(e.nativeEvent.contentOffset.x / GALLERY_WIDTH);
                  setActiveImageIndex(index);
                }}
                keyExtractor={(url) => url}
                renderItem={({ item }) => (
                  <FallbackImage
                    uri={item}
                    subject={{
                      name: destination.name,
                      city: destination.city,
                      country: destination.country,
                      categories: destination.categories,
                      coordinates: destination.coordinates,
                    }}
                    category={destination.categories?.[0]}
                    seed={destination.name}
                    style={{ width: GALLERY_WIDTH, height: 288 }}
                    className="rounded-3xl"
                    resizeMode="cover"
                    onError={() => markHeroUrlFailed(item)}
                  />
                )}
              />
              <View className="absolute bottom-3 left-0 right-0 flex-row justify-center gap-1.5">
                {validHeroUrls.map((url, i) => (
                  <View
                    key={url}
                    className={`h-1.5 rounded-full ${i === clampedActiveIndex ? 'w-5 bg-white' : 'w-1.5 bg-white/45'}`}
                  />
                ))}
              </View>
            </>
          ) : validHeroUrls.length === 1 ? (
            <FallbackImage
              uri={validHeroUrls[0]}
              subject={{
                name: destination.name,
                city: destination.city,
                country: destination.country,
                categories: destination.categories,
                coordinates: destination.coordinates,
              }}
              category={destination.categories?.[0]}
              seed={destination.name}
              style={{ width: GALLERY_WIDTH, height: 288 }}
              className="rounded-3xl"
              resizeMode="cover"
              onError={() => markHeroUrlFailed(validHeroUrls[0])}
            />
          ) : (
            <FallbackImage
              uri={null}
              subject={{
                name: destination.name,
                city: destination.city,
                country: destination.country,
                categories: destination.categories,
                coordinates: destination.coordinates,
              }}
              category={destination.categories?.[0]}
              seed={destination.name}
              style={{ width: GALLERY_WIDTH, height: 288 }}
              className="rounded-3xl"
              resizeMode="cover"
            />
          )}
        </Animated.View>

        {/* Title, Location & Rating */}
        <View className="px-1 mt-4 flex-row items-start justify-between gap-3">
          <View className="flex-1">
            <Text className="text-2xl font-sharetech text-tics-text">{destination.name}</Text>
            {locationLine ? (
              <View className="flex-row items-center gap-1.5 mt-1">
                <Ionicons name="location-outline" size={14} color="#60A5FA" />
                <Text className="text-sm font-sharetech text-tics-muted">{locationLine}</Text>
              </View>
            ) : null}
            <View className="flex-row items-center gap-2 mt-2">
              {(destination.rating ?? 0) > 0 && (
                <View className="flex-row items-center gap-1 bg-amber-500/15 border border-amber-400/30 rounded-full px-2.5 py-0.5">
                  <Ionicons name="star" size={13} color="#FBBF24" />
                  <Text className="text-xs font-sharetech text-amber-300">
                    {destination.rating.toFixed(1)}
                  </Text>
                </View>
              )}
              {(destination.reviewCount || 0) > 0 && (
                <Text className="text-xs font-sharetech text-slate-400">
                  ({destination.reviewCount} reviews)
                </Text>
              )}
            </View>
          </View>

          <TouchableOpacity
            onPress={handleSaveToggle}
            disabled={saving}
            className={`w-11 h-11 rounded-full border justify-center items-center ${
              isSaved ? 'bg-tics-green/15 border-tics-green/35' : 'bg-white/[0.06] border-white/15'
            }`}
          >
            <Ionicons
              name={isSaved ? 'bookmark' : 'bookmark-outline'}
              size={20}
              color={isSaved ? '#22C55E' : '#CBD5E1'}
            />
          </TouchableOpacity>
        </View>

        {/* Categories */}
        {destination.categories && destination.categories.length > 0 && (
          <View className="px-1 mt-3 flex-row flex-wrap gap-2">
            {destination.categories.map((cat, i) => (
              <StatusBadge key={i} label={String(cat).toUpperCase()} tone="info" />
            ))}
          </View>
        )}

        {/* Description */}
        {destination.description ? (
          <View className="px-1 mt-4">
            <Text className="text-sm font-sharetech text-tics-muted leading-6">
              {showFullDescription || destination.description.length <= 220
                ? destination.description
                : `${destination.description.slice(0, 220)}…`}
            </Text>
            {destination.description.length > 220 && (
              <TouchableOpacity onPress={() => setShowFullDescription(!showFullDescription)} className="mt-1.5">
                <Text className="text-tics-blue text-xs font-sharetech">
                  {showFullDescription ? 'Show less' : 'Read more'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {/* Quick Facts Row (Currency / Language / Timezone) */}
        {(destination.currency || destination.language || destination.timezone) && (
          <View className="px-1 mt-4 flex-row flex-wrap gap-2">
            {destination.currency ? <StatusBadge label={destination.currency} tone="accent" icon="cash-outline" /> : null}
            {destination.language ? <StatusBadge label={destination.language} tone="success" icon="chatbubble-outline" /> : null}
            {destination.timezone ? <StatusBadge label={destination.timezone} tone="neutral" icon="time-outline" /> : null}
          </View>
        )}

        {/* Best Time to Visit */}
        {destination.bestTimeToVisit ? (
          <View className="mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2">Best Time to Visit</Text>
            <View className="flex-row items-center gap-3 bg-tics-amber/25 border border-tics-amber/15 rounded-2xl p-4">
              <View className="w-10 h-10 rounded-full bg-amber-500/25 justify-center items-center">
                <Ionicons name="sunny-outline" size={19} color="#FBBF24" />
              </View>
              <Text className="text-sm font-sharetech text-tics-muted flex-1 leading-5">
                {destination.bestTimeToVisit}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Weather Overview */}
        {destination.weatherSummary ? (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2">Weather Overview</Text>
            <View className="flex-row items-center gap-3 bg-tics-blue/10 border border-tics-blue/25 rounded-2xl p-4">
              <View className="w-10 h-10 rounded-full bg-tics-blue/20 justify-center items-center">
                <Ionicons name="partly-sunny-outline" size={19} color="#60A5FA" />
              </View>
              <Text className="text-sm font-sharetech text-tics-muted flex-1 leading-5">
                {formatWeatherSummary(destination.weatherSummary)}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Destination Highlights (accurate, non-fabricated) */}
        {(destination.bestSeason || (destination.rating ?? 0) > 0 || destination.estimatedBudget) && (
          <View className="mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2">Traveler Summary</Text>
            <View className="bg-tics-amber/25 border border-tics-amber/15 rounded-2xl p-4 flex-row items-start gap-3">
              <View className="w-9 h-9 rounded-full bg-tics-purple/20 justify-center items-center">
                <Ionicons name="sparkles-outline" size={17} color="#C4B5FD" />
              </View>
              <Text className="flex-1 text-sm text-tics-muted font-sharetech leading-5">
                {destination.name}
                {(destination.rating ?? 0) > 0 ? ` is rated ${destination.rating.toFixed(1)}/5.` : '.'}
                {destination.bestSeason ? ` Ideal season: ${destination.bestSeason}.` : ''}
                {destination.estimatedBudget && (destination.estimatedBudget.min > 0 || destination.estimatedBudget.max > 0)
                  ? ` Typical budget: ${destination.estimatedBudget.currency || 'USD'} ${destination.estimatedBudget.min}–${destination.estimatedBudget.max}.`
                  : ''}
              </Text>
            </View>
          </View>
        )}

        {/* Travel Tips */}
        {destination.travelTips && destination.travelTips.length > 0 && (
          <View className="mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Travel Tips</Text>
            <View className="gap-2.5">
              {destination.travelTips.map((tip, i) => {
                if (typeof tip === 'string') {
                  return (
                    <View key={`tip-${i}`} className="flex-row items-start gap-3 bg-tics-amber/25 border border-tics-amber/15 rounded-2xl p-4">
                      <Ionicons name="bulb-outline" size={16} color="#60A5FA" style={{ marginTop: 2 }} />
                      <Text className="flex-1 text-sm font-sharetech text-tics-muted leading-5">{tip}</Text>
                    </View>
                  );
                }
                const badge = PRIORITY_TONES[tip.priority || 'recommended'] ?? PRIORITY_TONES.recommended;
                const category = tip.category
                  ? tip.category.charAt(0).toUpperCase() + tip.category.slice(1)
                  : 'General';
                return (
                  <View key={`tip-${i}`} className="bg-tics-amber/25 border border-tics-amber/15 rounded-2xl p-4 gap-2">
                    <View className="flex-row items-center justify-between gap-2">
                      <View className="flex-row items-center gap-1.5 flex-1">
                        <Ionicons name="pricetag-outline" size={13} color="#FBBF24" />
                        <Text className="text-xs font-sharetech uppercase text-amber-300" numberOfLines={1}>
                          {category}
                        </Text>
                      </View>
                      <StatusBadge label={badge.label} tone={badge.tone} />
                    </View>
                    <Text className="text-sm font-sharetech text-tics-muted leading-5">{tip.tip}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Nearby Attractions */}
        {destination.nearbyAttractions && destination.nearbyAttractions.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Nearby Attractions</Text>
            <View className="gap-2.5">
              {destination.nearbyAttractions.map((attr, i) => (
                <View key={i} className="flex-row items-center gap-3 bg-white/[0.05] border border-white/10 rounded-2xl p-3.5">
                  <View className="w-9 h-9 rounded-full bg-tics-blue/15 justify-center items-center">
                    <Ionicons name="location-outline" size={18} color="#60A5FA" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-sharetech text-tics-text">{attr.name}</Text>
                    {attr.distance ? (
                      <Text className="text-xs font-sharetech text-slate-400 mt-0.5">
                        {attr.distance} km away
                      </Text>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Nearby Hotels */}
        {destination.nearbyHotels && destination.nearbyHotels.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Nearby Hotels</Text>
            <View className="gap-2.5">
              {destination.nearbyHotels.map((hotel, i) => (
                <View key={i} className="flex-row items-center gap-3 bg-white/[0.05] border border-white/10 rounded-2xl p-3.5">
                  <View className="w-9 h-9 rounded-full bg-tics-green/15 justify-center items-center">
                    <Ionicons name="bed-outline" size={18} color="#22C55E" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-sharetech text-tics-text">{hotel.name}</Text>
                    {hotel.rating ? (
                      <View className="flex-row items-center gap-1 mt-0.5">
                        <Ionicons name="star" size={12} color="#FBBF24" />
                        <Text className="text-xs font-sharetech text-amber-300">{hotel.rating}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Travel Requirements */}
        {destination.travelRequirements && destination.travelRequirements.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Travel Requirements</Text>
            <View className="bg-white/[0.05] border border-white/10 rounded-2xl p-4 gap-2.5">
              {destination.travelRequirements.map((req, i) => {
                const reqText = typeof req === 'string' ? req : (req as any)?.title || (req as any)?.description || String(req);
                return (
                  <View key={i} className="flex-row items-start gap-2.5">
                    <Ionicons name="checkmark-circle-outline" size={17} color="#22C55E" style={{ marginTop: 2 }} />
                    <Text className="flex-1 text-sm font-sharetech text-tics-muted leading-5">{reqText}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Emergency Contacts (Tappable Dial) */}
        {destination.emergencyContacts && destination.emergencyContacts.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Emergency Contacts</Text>
            <View className="bg-tics-red/10 border border-tics-red/25 rounded-2xl p-4 gap-3">
              {destination.emergencyContacts.map((contact, i) => (
                <TouchableOpacity
                  key={i}
                  disabled={!contact.phone}
                  onPress={() => contact.phone && Linking.openURL(`tel:${contact.phone}`).catch(() => undefined)}
                  className="flex-row items-center gap-3"
                >
                  <View className="w-9 h-9 rounded-full bg-tics-red/20 justify-center items-center">
                    <Ionicons name="call-outline" size={17} color="#EF4444" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-sm font-sharetech text-tics-text">{contact.name}</Text>
                    {contact.phone ? (
                      <Text className="text-xs font-sharetech text-red-300 mt-0.5">{contact.phone}</Text>
                    ) : null}
                  </View>
                  {contact.phone && <Ionicons name="chevron-forward" size={16} color="#94A3B8" />}
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Related Destinations (Tappable Navigation) */}
        {relatedDestinations.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Related Destinations</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-3">
                {relatedDestinations.map((rel) => (
                  <TouchableOpacity
                    key={rel.id}
                    onPress={() => router.push(`/explore/destination/${rel.id}` as any)}
                    className="w-40 bg-white/[0.05] border border-white/12 rounded-2xl overflow-hidden"
                  >
                    <FallbackImage
                      uri={resolveDestinationImage(rel as unknown as Record<string, unknown>) ?? null}
                      className="w-full h-28"
                      resizeMode="cover"
                    />
                    <View className="p-3">
                      <Text className="text-sm font-sharetech text-tics-text" numberOfLines={1}>
                        {rel.name}
                      </Text>
                      {(rel.rating ?? 0) > 0 && (
                        <View className="flex-row items-center gap-1 mt-1">
                          <Ionicons name="star" size={12} color="#FBBF24" />
                          <Text className="text-xs font-sharetech text-amber-300">
                            {rel.rating.toFixed(1)}
                          </Text>
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        )}

        {/* Upcoming Events (Tappable Navigation) */}
        {events.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Upcoming Events</Text>
            <View className="gap-2.5">
              {events.slice(0, 5).map((event) => (
                <TouchableOpacity
                  key={event.id}
                  onPress={() => router.push(`/explore/event/${event.id}` as any)}
                  className="bg-white/[0.05] border border-white/12 rounded-2xl p-4"
                >
                  <Text className="text-sm font-sharetech text-tics-text">{event.title}</Text>
                  <View className="flex-row items-center gap-2 mt-2">
                    <Ionicons name="calendar-outline" size={14} color="#60A5FA" />
                    <Text className="text-xs font-sharetech text-tics-muted">
                      {new Date(event.startDate).toLocaleDateString('en-US', {
                        month: 'short', day: 'numeric', year: 'numeric',
                      })}
                    </Text>
                  </View>
                  {event.venue?.name ? (
                    <View className="flex-row items-center gap-2 mt-1">
                      <Ionicons name="location-outline" size={14} color="#94A3B8" />
                      <Text className="text-xs font-sharetech text-slate-400">{event.venue.name}</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Bottom Sticky CTA */}
      <View
        className="p-2 bg-tics-amber/25 border border-tics-amber/15 rounded-full flex-row gap-2"
      >
        <TouchableOpacity
          className="flex-1 bg-white/[0.06] border border-white/15 rounded-full py-6 flex-row justify-center items-center gap-1.5 active:opacity-85"
          onPress={handleFindOperators}
        >
          <Ionicons name="business-outline" size={17} color="#60A5FA" />
          <Text className="text-xs font-sharetech text-tics-text">Find Operators</Text>
        </TouchableOpacity>
        <TouchableOpacity
          className="flex-1 bg-tics-amber/40 border border-tics-amber/45 rounded-full py-6 flex-row justify-center items-center gap-1.5 active:opacity-85"
          onPress={handleCoordinateJourney}
        >
          <Ionicons name="navigate-outline" size={17} color="#F8FAFC" />
          <Text className="text-xs font-sharetech text-tics-text">Plan Journey</Text>
        </TouchableOpacity>
      </View>
      {alertModal}
    </View>
  );
}
