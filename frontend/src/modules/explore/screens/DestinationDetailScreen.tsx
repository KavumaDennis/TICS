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
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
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
  DestinationPhotoLightbox,
  type LightboxPhoto,
} from '@/src/modules/explore/components/DestinationPhotoLightbox';
import { DestinationMapCard } from '@/src/modules/explore/components/DestinationMapCard';
import { DestinationReviewSheet } from '@/src/modules/explore/components/DestinationReviewSheet';
import {
  DESTINATION_FALLBACK_IMAGE,
  isValidImageUrl,
  resolveDestinationImage,
} from '@/src/modules/explore/utils';
import type { Destination } from '@/src/modules/explore/types';
import { useAlertModal } from '@/src/components/AlertModal';
import {
  FilterChip,
  ScreenHeader,
  StateView,
  StatusBadge,
  type IoniconName,
} from '@/src/components/ui/TicsPrimitives';
import { MorphIcon } from '@/src/components/ui/MorphIcon';
import { heroOriginStore } from '@/src/motion/heroOriginStore';
import { haptics } from '@/src/motion/haptics';
import { DURATION, SPRING_SNAPPY } from '@/src/motion/tokens';
import { startOperatorMatchForDestination } from '@/src/utils/operatorMatchBridge';
import { useAssistantStore } from '@/src/store/assistantStore';
import { getCurrentPosition } from '@/src/services/LocationService';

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

    // Canonical DestinationWeatherSummary shape: { current: { temp, condition, humidity, windSpeed }, forecast }
    if (obj.current && typeof obj.current === 'object') {
      const cur = obj.current;
      if (cur.condition || cur.description) parts.push(String(cur.condition || cur.description));
      if (cur.temp != null || cur.tempC != null) {
        parts.push(`${Math.round(Number(cur.temp ?? cur.tempC))}°C`);
      }
      if (typeof cur.humidity === 'number' && cur.humidity > 0) {
        parts.push(`Humidity ${Math.round(cur.humidity)}%`);
      }
      if (typeof cur.windSpeed === 'number' && cur.windSpeed > 0) {
        parts.push(`Wind ${Math.round(cur.windSpeed)} km/h`);
      }
      if (parts.length > 0) return parts.join(' · ');
    }

    // Flat weather object shape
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
    reviews,
    loading,
    refreshing,
    enriching,
    error,
    saving,
    isSaved,
    saveDestination,
    unsaveDestination,
    refresh,
    submitReview,
  } = useDestinationDetail(destinationId);

  const analytics = useExploreAnalytics();
  const { modal: alertModal } = useAlertModal();
  const scrollRef = useRef<ScrollView>(null);
  const sectionOffsetsRef = useRef<Record<string, number>>({});
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [showFullDescription, setShowFullDescription] = useState(false);
  const [failedHeroUrls, setFailedHeroUrls] = useState<string[]>([]);
  const [headerSticky, setHeaderSticky] = useState(false);
  const [activeSection, setActiveSection] = useState<string>('overview');
  const [lightboxVisible, setLightboxVisible] = useState(false);
  const [reviewSheetVisible, setReviewSheetVisible] = useState(false);
  const [showAllReviews, setShowAllReviews] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);

  // Resolve user GPS non-blockingly for distance display on DestinationMapCard
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (cancelled || status !== 'granted') return;
        const pos = await getCurrentPosition();
        if (!cancelled && pos) {
          setUserLocation({ lat: pos.latitude, lng: pos.longitude });
          return;
        }
        const last = await Location.getLastKnownPositionAsync();
        if (!cancelled && last) {
          setUserLocation({ lat: last.coords.latitude, lng: last.coords.longitude });
        }
      } catch {
        // Non-fatal — map still renders without distance badge
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const recordSectionOffset = useCallback((key: string, y: number) => {
    sectionOffsetsRef.current[key] = y;
  }, []);

  const scrollToSection = useCallback((key: string) => {
    setActiveSection(key);
    if (key === 'overview') {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    const targetY = sectionOffsetsRef.current[key];
    if (typeof targetY === 'number') {
      scrollRef.current?.scrollTo({ y: Math.max(0, targetY - 88), animated: true });
    }
  }, []);

  const handleAskAI = useCallback(
    (prompt: string) => {
      haptics.light();
      useAssistantStore.getState().setPendingMessage(prompt, null);
      router.push('/(tabs)/assistant' as any);
    },
    [router]
  );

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
      <View className="flex-1">
        <ScreenHeader title="Destination" onBack={onBack} />
        <ExploreScreenSkeleton />
      </View>
    );
  }

  if (error || !destination) {
    return (
      <View className="flex-1">
        <ScreenHeader title="Destination" onBack={onBack} />
        <StateView
          variant="error"
          icon="compass-outline"
          title="Destination not found"
          message={error || 'We could not load details for this destination.'}
          actionLabel="Try Again"
          onAction={() => void refresh(false)}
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

  const lightboxPhotos: LightboxPhoto[] = (() => {
    const imgMetaByUrl = new Map<string, { caption?: string; credit?: string }>();
    for (const img of destination.images ?? []) {
      if (img?.url) {
        imgMetaByUrl.set(img.url, { caption: img.caption, credit: img.credit });
      }
    }
    return validHeroUrls.map((url) => ({
      url,
      caption: imgMetaByUrl.get(url)?.caption,
      credit: imgMetaByUrl.get(url)?.credit,
    }));
  })();

  const locationLine = [
    destination.city && destination.city !== destination.name ? destination.city : null,
    destination.country,
  ]
    .filter(Boolean)
    .join(', ');

  const hasValidCoords = Boolean(
    destination.coordinates &&
      Number.isFinite(destination.coordinates.lat) &&
      Number.isFinite(destination.coordinates.lng) &&
      (Math.abs(destination.coordinates.lat) > 0.001 || Math.abs(destination.coordinates.lng) > 0.001)
  );

  const quickJumpTabs: Array<{ key: string; label: string; icon: IoniconName }> = (() => {
    const tabs: Array<{ key: string; label: string; icon: IoniconName }> = [
      { key: 'overview', label: 'Overview', icon: 'compass-outline' },
    ];
    if (destination.budgetTiers || destination.recommendedDuration || destination.nearbyAirport) {
      tabs.push({ key: 'budget', label: 'Budget', icon: 'wallet-outline' });
    }
    if (hasValidCoords) {
      tabs.push({ key: 'map', label: 'Map', icon: 'map-outline' });
    }
    if ((destination.travelTips?.length ?? 0) > 0) {
      tabs.push({ key: 'tips', label: 'Tips', icon: 'bulb-outline' });
    }
    if (
      (destination.travelRequirements?.length ?? 0) > 0 ||
      (destination.emergencyContacts?.length ?? 0) > 0
    ) {
      tabs.push({ key: 'practical', label: 'Practical', icon: 'shield-checkmark-outline' });
    }
    tabs.push({ key: 'reviews', label: 'Reviews', icon: 'star-outline' });
    if (events.length > 0) {
      tabs.push({ key: 'events', label: 'Events', icon: 'calendar-outline' });
    }
    return tabs;
  })();

  const averageReviewRating =
    reviews.length > 0
      ? reviews.reduce((acc, r) => acc + (r.rating || 0), 0) / reviews.length
      : destination.rating ?? 0;

  return (
    <View className="flex-1 p-1">
      <ScrollView
        ref={scrollRef}
        bounces
        overScrollMode="always"
        showsVerticalScrollIndicator={false}
        stickyHeaderIndices={[0]}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh(true)}
            tintColor="#60A5FA"
            colors={['#60A5FA']}
          />
        }
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          const nextSticky = y > 24;
          if (nextSticky !== headerSticky) {
            setHeaderSticky(nextSticky);
          }
        }}
        contentContainerStyle={{ paddingBottom: 32 }}
        className="px-1"
      >
        {/* Top Navigation Bar — positioned above the hero image, sticks to the top on scroll */}
        <View
          style={{
            paddingTop: Math.max(insets.top, 8),
            paddingBottom: 8,
            backgroundColor: headerSticky ? 'rgba(10, 11, 30, 0.94)' : 'transparent',
            zIndex: 20,
          }}
        >
          <View
            className={`flex-row justify-between items-center p-2 border rounded-full ${
              headerSticky
                ? 'bg-[#0a0b1e]/95 border-white/15'
                : 'bg-[#0a0b1e]/75 border-white/10'
            }`}
          >
            <TouchableOpacity
              onPress={onBack}
              accessibilityLabel="Go back"
              className="w-11 h-11 justify-center items-center rounded-full bg-tics-amber/70"
            >
              <Ionicons name="chevron-back" size={22} color="#F8FAFC" />
            </TouchableOpacity>

            <View className="flex-1 px-3 items-center">
              <Text
                className="text-sm font-sharetech text-tics-text"
                numberOfLines={1}
              >
                {destination.name}
              </Text>
              {headerSticky && locationLine ? (
                <Text
                  className="text-[11px] font-sharetech text-tics-muted"
                  numberOfLines={1}
                >
                  {locationLine}
                </Text>
              ) : null}
            </View>

            <View className="flex-row gap-2">
              <TouchableOpacity
                onPress={handleSaveToggle}
                disabled={saving}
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
        </View>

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
                renderItem={({ item, index }) => (
                  <TouchableOpacity
                    activeOpacity={0.92}
                    onPress={() => {
                      haptics.light();
                      setActiveImageIndex(index);
                      setLightboxVisible(true);
                    }}
                  >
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
                  </TouchableOpacity>
                )}
              />
              <View className="absolute bottom-3 left-0 right-0 flex-row justify-center gap-1.5" pointerEvents="none">
                {validHeroUrls.map((url, i) => (
                  <View
                    key={url}
                    className={`h-1.5 rounded-full ${i === clampedActiveIndex ? 'w-5 bg-white' : 'w-1.5 bg-white/45'}`}
                  />
                ))}
              </View>
              <TouchableOpacity
                onPress={() => {
                  haptics.light();
                  setLightboxVisible(true);
                }}
                accessibilityLabel="Open full-screen photo gallery"
                className="absolute top-3 right-3 flex-row items-center gap-1.5 bg-[#0a0b1e]/75 border border-white/15 rounded-full px-3 py-1.5"
              >
                <Ionicons name="expand-outline" size={13} color="#F8FAFC" />
                <Text className="text-[11px] font-sharetech text-tics-text">
                  {clampedActiveIndex + 1}/{validHeroUrls.length}
                </Text>
              </TouchableOpacity>
            </>
          ) : validHeroUrls.length === 1 ? (
            <TouchableOpacity
              activeOpacity={0.92}
              onPress={() => {
                haptics.light();
                setLightboxVisible(true);
              }}
            >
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
              <View className="absolute top-3 right-3 flex-row items-center gap-1 bg-[#0a0b1e]/75 border border-white/15 rounded-full px-2.5 py-1">
                <Ionicons name="expand-outline" size={13} color="#F8FAFC" />
                <Text className="text-[11px] font-sharetech text-tics-text">View</Text>
              </View>
            </TouchableOpacity>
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
        <View className="px-1 mt-4">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-2xl font-sharetech text-tics-text flex-1">
              {destination.name}
            </Text>
            {enriching ? (
              <View className="flex-row items-center gap-1.5 bg-tics-purple/15 border border-tics-purple/30 rounded-full px-2.5 py-1">
                <ActivityIndicator size="small" color="#C4B5FD" />
                <Text className="text-[10px] font-sharetech text-purple-200">AI Enriching</Text>
              </View>
            ) : destination.enrichmentSource === 'ai' ? (
              <View className="flex-row items-center gap-1 bg-tics-purple/15 border border-tics-purple/30 rounded-full px-2.5 py-1">
                <Ionicons name="sparkles" size={11} color="#C4B5FD" />
                <Text className="text-[10px] font-sharetech text-purple-200">AI Guide</Text>
              </View>
            ) : null}
          </View>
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

        {/* Categories */}
        {destination.categories && destination.categories.length > 0 && (
          <View className="px-1 mt-3 flex-row flex-wrap gap-2">
            {destination.categories.map((cat, i) => (
              <StatusBadge key={i} label={String(cat).toUpperCase()} tone="info" />
            ))}
          </View>
        )}

        {/* Quick-Jump Section Tabs */}
        {quickJumpTabs.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingVertical: 12, paddingHorizontal: 4, gap: 8 }}
          >
            {quickJumpTabs.map((tab) => (
              <FilterChip
                key={tab.key}
                label={tab.label}
                icon={tab.icon}
                active={activeSection === tab.key}
                onPress={() => scrollToSection(tab.key)}
              />
            ))}
          </ScrollView>
        )}

        {/* Ask TICS AI Contextual Prompt Card */}
        <View className="px-1 mt-2">
          <View className="bg-tics-purple/15 border border-tics-purple/30 rounded-3xl p-4 gap-3">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-row items-center gap-2.5 flex-1">
                <View className="w-9 h-9 rounded-full bg-tics-purple/25 items-center justify-center">
                  <Ionicons name="sparkles" size={17} color="#C4B5FD" />
                </View>
                <View className="flex-1">
                  <Text className="text-sm font-sharetech text-tics-text" numberOfLines={1}>
                    Ask TICS AI about {destination.name}
                  </Text>
                  <Text className="text-[11px] font-sharetech text-tics-muted">
                    Instant itineraries, safety, and local picks
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                onPress={() =>
                  handleAskAI(
                    `Tell me everything I should know before visiting ${destination.name}${locationLine ? ` (${locationLine})` : ''}.`
                  )
                }
                className="px-3.5 py-2 rounded-full bg-tics-purple/35 border border-tics-purple/50"
              >
                <Text className="text-xs font-sharetech text-tics-text">Ask AI</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8 }}
            >
              {[
                {
                  label: '3-day itinerary',
                  prompt: `Build a realistic 3-day itinerary for ${destination.name}${locationLine ? ` in ${locationLine}` : ''} with timing and transport tips.`,
                },
                {
                  label: 'Food & stays',
                  prompt: `Recommend the best local food spots and areas to stay near ${destination.name}${locationLine ? ` (${locationLine})` : ''}.`,
                },
                {
                  label: 'Safety & road tips',
                  prompt: `What safety, weather, and road or transit tips should I know when traveling to ${destination.name}${locationLine ? ` (${locationLine})` : ''}?`,
                },
              ].map((item) => (
                <TouchableOpacity
                  key={item.label}
                  onPress={() => handleAskAI(item.prompt)}
                  className="flex-row items-center gap-1.5 bg-[#0a0b1e]/75 border border-white/12 rounded-full px-3 py-1.5"
                >
                  <Ionicons name="chatbubble-ellipses-outline" size={12} color="#C4B5FD" />
                  <Text className="text-xs font-sharetech text-purple-200">{item.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>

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
        {Boolean(destination.currency || destination.language || destination.timezone) && (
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
            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-base font-sharetech text-tics-text">Weather Overview</Text>
              {destination.weatherLive ? (
                <Text className="text-[11px] font-sharetech text-blue-300">Live</Text>
              ) : null}
            </View>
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

        {/* Destination Highlights & AI Traveler Summary */}
        {Boolean(
          destination.aiSummary ||
            destination.bestSeason ||
            (destination.rating ?? 0) > 0 ||
            destination.estimatedBudget
        ) && (
          <View className="mt-5">
            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-base font-sharetech text-tics-text">Traveler Summary</Text>
              <View className="flex-row items-center gap-2">
                {destination.enrichmentSource === 'ai' ? (
                  <Text className="text-[11px] font-sharetech text-purple-300">Powered by TICS AI</Text>
                ) : null}
                <TouchableOpacity
                  onPress={() => {
                    haptics.light();
                    void refresh(true);
                  }}
                  disabled={enriching || refreshing}
                  accessibilityLabel="Refresh AI insights"
                  className="flex-row items-center gap-1 bg-white/[0.06] border border-white/12 rounded-full px-2.5 py-1"
                >
                  <Ionicons name="refresh-outline" size={12} color="#93C5FD" />
                  <Text className="text-[10px] font-sharetech text-blue-200">
                    {enriching ? 'Updating…' : 'Refresh AI'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
            <View className="bg-tics-amber/25 border border-tics-amber/15 rounded-2xl p-4 flex-row items-start gap-3">
              <View className="w-9 h-9 rounded-full bg-tics-purple/20 justify-center items-center">
                <Ionicons
                  name={destination.enrichmentSource === 'ai' ? 'sparkles-outline' : 'bulb-outline'}
                  size={17}
                  color="#C4B5FD"
                />
              </View>
              <View className="flex-1 gap-1.5">
                {destination.aiSummary ? (
                  <Text className="text-sm text-tics-text font-sharetech leading-5">
                    {destination.aiSummary}
                  </Text>
                ) : null}
                <Text className="text-sm text-tics-muted font-sharetech leading-5">
                  {destination.name}
                  {(destination.rating ?? 0) > 0 ? ` is rated ${destination.rating.toFixed(1)}/5.` : '.'}
                  {destination.bestSeason ? ` Ideal season: ${destination.bestSeason}.` : ''}
                  {destination.estimatedBudget && (destination.estimatedBudget.min > 0 || destination.estimatedBudget.max > 0)
                    ? ` Typical daily budget: ${destination.estimatedBudget.currency || 'USD'} ${destination.estimatedBudget.min}–${destination.estimatedBudget.max}.`
                    : ''}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Budget Breakdown, Recommended Duration & Nearest Airport */}
        {Boolean(
          destination.budgetTiers || destination.recommendedDuration || destination.nearbyAirport
        ) && (
          <View
            className="px-1 mt-5"
            onLayout={(e) => recordSectionOffset('budget', e.nativeEvent.layout.y)}
          >
            <View className="flex-row items-center justify-between mb-2.5">
              <Text className="text-base font-sharetech text-tics-text">Budget & Trip Planning</Text>
              {destination.recommendedDuration ? (
                <View className="flex-row items-center gap-1 bg-tics-amber/25 border border-tics-amber/30 rounded-full px-2.5 py-0.5">
                  <Ionicons name="hourglass-outline" size={11} color="#FBBF24" />
                  <Text className="text-[11px] font-sharetech text-amber-200">
                    {destination.recommendedDuration}
                  </Text>
                </View>
              ) : null}
            </View>

            {destination.budgetTiers && (
              <View className="flex-row gap-2">
                {[
                  {
                    label: 'Budget',
                    amount: destination.budgetTiers.budget,
                    icon: 'leaf-outline' as IoniconName,
                    color: '#22C55E',
                  },
                  {
                    label: 'Mid-Range',
                    amount: destination.budgetTiers.midRange,
                    icon: 'briefcase-outline' as IoniconName,
                    color: '#60A5FA',
                  },
                  {
                    label: 'Luxury',
                    amount: destination.budgetTiers.luxury,
                    icon: 'diamond-outline' as IoniconName,
                    color: '#FBBF24',
                  },
                ].map((tier) => (
                  <View
                    key={tier.label}
                    className="flex-1 bg-white/[0.05] border border-white/12 rounded-2xl p-3 items-center gap-1"
                  >
                    <Ionicons name={tier.icon} size={16} color={tier.color} />
                    <Text className="text-[11px] font-sharetech text-tics-muted">{tier.label}</Text>
                    <Text className="text-sm font-sharetech text-tics-text">
                      {destination.budgetTiers?.currency || 'USD'} {tier.amount}
                    </Text>
                    <Text className="text-[10px] font-sharetech text-slate-400">per day</Text>
                  </View>
                ))}
              </View>
            )}

            {destination.nearbyAirport && (
              <View className="mt-2.5 flex-row items-center gap-3 bg-white/[0.05] border border-white/12 rounded-2xl p-3.5">
                <View className="w-9 h-9 rounded-full bg-tics-blue/20 items-center justify-center">
                  <Ionicons name="airplane-outline" size={17} color="#60A5FA" />
                </View>
                <View className="flex-1">
                  <Text className="text-xs font-sharetech text-slate-400">Nearest Airport</Text>
                  <Text className="text-sm font-sharetech text-tics-text" numberOfLines={1}>
                    {destination.nearbyAirport.name}
                  </Text>
                </View>
                {destination.nearbyAirport.distance > 0 ? (
                  <Text className="text-xs font-sharetech text-blue-300">
                    {Math.round(destination.nearbyAirport.distance)} km
                  </Text>
                ) : null}
              </View>
            )}
          </View>
        )}

        {/* Interactive Mini-Map & Directions */}
        {hasValidCoords && (
          <View onLayout={(e) => recordSectionOffset('map', e.nativeEvent.layout.y)}>
            <DestinationMapCard
              name={destination.name}
              locationLabel={locationLine}
              coordinates={destination.coordinates}
              userLocation={userLocation}
            />
          </View>
        )}

        {/* Highlights */}
        {destination.highlights && destination.highlights.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Highlights</Text>
            <View className="flex-row flex-wrap gap-2">
              {destination.highlights.map((item, i) => (
                <View
                  key={`hl-${i}`}
                  className="flex-row items-center gap-1.5 bg-white/[0.06] border border-white/10 rounded-full px-3 py-1.5"
                >
                  <Ionicons name="checkmark-circle" size={13} color="#60A5FA" />
                  <Text className="text-xs font-sharetech text-tics-text">{item}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Top Attractions */}
        {destination.topAttractions && destination.topAttractions.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Top Attractions</Text>
            <View className="bg-white/[0.05] border border-white/10 rounded-2xl p-4 gap-2.5">
              {destination.topAttractions.map((attr, i) => (
                <View key={`top-attr-${i}`} className="flex-row items-start gap-2.5">
                  <Ionicons name="compass-outline" size={16} color="#FBBF24" style={{ marginTop: 2 }} />
                  <Text className="flex-1 text-sm font-sharetech text-tics-muted leading-5">
                    {attr}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Practical Visitor Info (Address / Entry Fee / Opening Hours) */}
        {Boolean(destination.address || destination.entryFee || destination.openingHours) && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Visitor Info</Text>
            <View className="bg-white/[0.05] border border-white/10 rounded-2xl p-4 gap-2.5">
              {destination.address ? (
                <View className="flex-row items-start gap-2.5">
                  <Ionicons name="map-outline" size={16} color="#60A5FA" style={{ marginTop: 2 }} />
                  <Text className="flex-1 text-sm font-sharetech text-tics-muted leading-5">
                    {destination.address}
                  </Text>
                </View>
              ) : null}
              {destination.entryFee ? (
                <View className="flex-row items-start gap-2.5">
                  <Ionicons name="ticket-outline" size={16} color="#FBBF24" style={{ marginTop: 2 }} />
                  <Text className="flex-1 text-sm font-sharetech text-tics-muted leading-5">
                    Entry: {typeof destination.entryFee === 'string' ? destination.entryFee : JSON.stringify(destination.entryFee)}
                  </Text>
                </View>
              ) : null}
              {typeof destination.openingHours === 'string' && destination.openingHours ? (
                <View className="flex-row items-start gap-2.5">
                  <Ionicons name="time-outline" size={16} color="#22C55E" style={{ marginTop: 2 }} />
                  <Text className="flex-1 text-sm font-sharetech text-tics-muted leading-5">
                    Hours: {destination.openingHours}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        )}

        {/* Travel Tips */}
        {destination.travelTips && destination.travelTips.length > 0 && (
          <View
            className="mt-5"
            onLayout={(e) => recordSectionOffset('tips', e.nativeEvent.layout.y)}
          >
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
          <View
            className="px-1 mt-5"
            onLayout={(e) => recordSectionOffset('practical', e.nativeEvent.layout.y)}
          >
            <Text className="text-base font-sharetech text-tics-text mb-2.5">Travel Requirements</Text>
            <View className="bg-white/[0.05] border border-white/10 rounded-2xl p-4 gap-2.5">
              {destination.travelRequirements.map((req, i) => {
                if (typeof req === 'string') {
                  return (
                    <View key={i} className="flex-row items-start gap-2.5">
                      <Ionicons name="checkmark-circle-outline" size={17} color="#22C55E" style={{ marginTop: 2 }} />
                      <Text className="flex-1 text-sm font-sharetech text-tics-muted leading-5">{req}</Text>
                    </View>
                  );
                }
                const title = (req as any)?.title;
                const desc = (req as any)?.description;
                return (
                  <View key={i} className="flex-row items-start gap-2.5">
                    <Ionicons
                      name={(req as any)?.required ? 'shield-checkmark-outline' : 'checkmark-circle-outline'}
                      size={17}
                      color={(req as any)?.required ? '#FBBF24' : '#22C55E'}
                      style={{ marginTop: 2 }}
                    />
                    <View className="flex-1">
                      {title ? (
                        <Text className="text-sm font-sharetech text-tics-text leading-5">{title}</Text>
                      ) : null}
                      {desc && desc !== title ? (
                        <Text className="text-xs font-sharetech text-tics-muted leading-5 mt-0.5">{desc}</Text>
                      ) : null}
                    </View>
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
                      subject={{
                        name: rel.name,
                        city: rel.city,
                        country: rel.country,
                        categories: rel.categories,
                        coordinates: rel.coordinates,
                      }}
                      category={rel.categories?.[0]}
                      seed={rel.name}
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

        {/* Traveler Reviews & Rating Summary */}
        <View
          className="px-1 mt-5"
          onLayout={(e) => recordSectionOffset('reviews', e.nativeEvent.layout.y)}
        >
          <View className="flex-row items-center justify-between mb-2.5">
            <View className="flex-row items-center gap-2">
              <Text className="text-base font-sharetech text-tics-text">Traveler Reviews</Text>
              {averageReviewRating > 0 ? (
                <View className="flex-row items-center gap-1 bg-amber-500/15 border border-amber-400/30 rounded-full px-2 py-0.5">
                  <Ionicons name="star" size={11} color="#FBBF24" />
                  <Text className="text-[11px] font-sharetech text-amber-300">
                    {averageReviewRating.toFixed(1)}
                  </Text>
                </View>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={() => {
                haptics.light();
                setReviewSheetVisible(true);
              }}
              className="flex-row items-center gap-1 bg-tics-amber/30 border border-tics-amber/40 rounded-full px-3 py-1.5"
            >
              <Ionicons name="create-outline" size={13} color="#F8FAFC" />
              <Text className="text-xs font-sharetech text-tics-text">Write Review</Text>
            </TouchableOpacity>
          </View>

          {reviews.length > 0 ? (
            <View className="gap-2.5">
              {(showAllReviews ? reviews : reviews.slice(0, 3)).map((rev) => (
                <View
                  key={rev.id}
                  className="bg-white/[0.05] border border-white/12 rounded-2xl p-4 gap-2"
                >
                  <View className="flex-row items-center justify-between">
                    <View className="flex-row items-center gap-2 flex-1">
                      <View className="w-8 h-8 rounded-full bg-tics-blue/20 items-center justify-center">
                        <Text className="text-xs font-sharetech text-blue-200">
                          {(rev.userName || 'T').charAt(0).toUpperCase()}
                        </Text>
                      </View>
                      <View className="flex-1">
                        <Text className="text-sm font-sharetech text-tics-text" numberOfLines={1}>
                          {rev.userName || 'TICS Traveler'}
                        </Text>
                        <Text className="text-[10px] font-sharetech text-slate-400">
                          {new Date(rev.date).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </Text>
                      </View>
                    </View>
                    <View className="flex-row items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Ionicons
                          key={s}
                          name={s <= rev.rating ? 'star' : 'star-outline'}
                          size={12}
                          color={s <= rev.rating ? '#FBBF24' : '#475569'}
                        />
                      ))}
                    </View>
                  </View>
                  <Text className="text-sm font-sharetech text-tics-muted leading-5">
                    {rev.text}
                  </Text>
                </View>
              ))}

              {reviews.length > 3 && (
                <TouchableOpacity
                  onPress={() => setShowAllReviews((prev) => !prev)}
                  className="py-2.5 rounded-full bg-white/[0.05] border border-white/10 items-center"
                >
                  <Text className="text-xs font-sharetech text-tics-blue">
                    {showAllReviews ? 'Show fewer reviews' : `View all ${reviews.length} reviews`}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <View className="bg-white/[0.04] border border-white/10 rounded-2xl p-4 flex-row items-center justify-between gap-3">
              <View className="flex-1">
                <Text className="text-sm font-sharetech text-tics-text">
                  Been to {destination.name}?
                </Text>
                <Text className="text-xs font-sharetech text-tics-muted mt-0.5">
                  Be the first TICS traveler to share tips and rate this spot.
                </Text>
              </View>
              <Ionicons name="chatbubble-outline" size={20} color="#64748B" />
            </View>
          )}
        </View>

        {/* Upcoming Events (Tappable Navigation) */}
        {events.length > 0 && (
          <View
            className="px-1 mt-5"
            onLayout={(e) => recordSectionOffset('events', e.nativeEvent.layout.y)}
          >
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

      {/* Full-Screen Photo Lightbox */}
      <DestinationPhotoLightbox
        visible={lightboxVisible}
        photos={lightboxPhotos}
        initialIndex={clampedActiveIndex}
        title={destination.name}
        onClose={() => setLightboxVisible(false)}
      />

      {/* Traveler Review Sheet */}
      <DestinationReviewSheet
        visible={reviewSheetVisible}
        destinationName={destination.name}
        onClose={() => setReviewSheetVisible(false)}
        onSubmit={submitReview}
      />
    </View>
  );
}
