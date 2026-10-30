/**
 * DestinationDetailScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Rich destination detail screen with image gallery, overview, weather,
 * best time, travel tips, nearby places, events, map, reviews, related
 * destinations, emergency contacts, travel requirements, packing suggestions,
 * AI insights, and a bottom sticky "Coordinate My Journey" button.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  FlatList,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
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
// import { Text } from '@/src/components/responsive/Text';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const IMAGE_HEIGHT = 300;
/* Gallery pages must size explicitly: horizontal FlatList items receive no
   width from the parent, so `w-full` collapses to zero and even the bundled
   fallback cannot paint. 32 = px-4 ScrollView padding on both sides. */
const GALLERY_WIDTH = SCREEN_WIDTH - 12;

/** Visual treatment for each travel-tip priority level. */
const PRIORITY_BADGES: Record<string, { label: string; wrapper: string; text: string }> = {
  essential: { label: 'Essential', wrapper: 'bg-red-500/15', text: 'text-red-500' },
  recommended: { label: 'Recommended', wrapper: 'bg-[#0984E3]/15', text: 'text-[#0984E3]' },
  optional: { label: 'Optional', wrapper: 'bg-white/10', text: 'text-gray-400' },
};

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
  const { modal: alertModal, showAlert } = useAlertModal();
  const scrollRef = useRef<ScrollView>(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [showFullDescription, setShowFullDescription] = useState(false);
  const [galleryFailedCount, setGalleryFailedCount] = useState(0);

  // Reset gallery state when navigating between destinations.
  useEffect(() => {
    setGalleryFailedCount(0);
    setActiveImageIndex(0);
  }, [destinationId]);

  const handleCoordinateJourney = useCallback(() => {
    if (!destination) return;
    analytics.trackCoordinateJourney(destination.id, destination.name);
    onCoordinateJourney(destination);
  }, [destination, analytics, onCoordinateJourney]);

  const handleSaveToggle = useCallback(async () => {
    if (!destination) return;
    const success = isSaved
      ? await unsaveDestination()
      : await saveDestination();
    if (!success) {
      showAlert(
        'Could not update saved places',
        'Your saved places were not changed. Sign in and try again.',
        [{ text: 'OK', style: 'primary' }],
      );
    }
  }, [destination, isSaved, saveDestination, unsaveDestination, showAlert]);

  if (loading && !destination) {
    return (
      <View className="flex-1">
        {/* <View className="absolute top-0 left-0 right-0 z-10 flex-row justify-between px-4 py-2">
          <TouchableOpacity onPress={onBack} className="w-10 h-10 justify-center items-center rounded-full bg-black/30">
            <Ionicons name="arrow-back" size={24} color="#FFF" />
          </TouchableOpacity>
          <View className="w-10" />
        </View> */}
        <ExploreScreenSkeleton />
      </View>
    );
  }

  if (error || !destination) {
    return (
      <View className="flex-1 bg-[#0a0b1e] p-1">
        <View className="absolute top-1 left-1 right-1 z-10 p-2 flex-row items-center gap-3 bg-tics-amber/25 border border-tics-amber/10 rounded-full mb-3">
          <TouchableOpacity
            onPress={onBack}
            style={{ height: 46, width: 46 }}
            className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/20">
            <Ionicons name="arrow-back" size={24} color="#FFF" />
          </TouchableOpacity>
          <Text className="text-lg font-sharetech text-white">Destination</Text>
          <View className="w-10" />
        </View>
        <View className="flex-1 justify-center items-center p-8">
          <Text className="text-lg font-sharetech text-gray-400 mb-4">{error || 'Destination not found'}</Text>
          <TouchableOpacity className="bg-tics-amber/35 border border-tics-amber/20 rounded-full px-8 py-6" onPress={refresh}>
            <Text className="text-white font-sharetech">Try Again</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  // Hero gallery — real image URLs only (images[] + coverImage via the central
  // resolver). The known REMOTE placeholder is excluded so a destination
  // without its own image renders the bundled LOCAL fallback instantly (zero
  // network wait), and a broken/hanging URL keeps the fallback visible beneath
  // the remote layer — the hero NEVER renders blank.
  const resolvedCover = resolveDestinationImage(
    destination as unknown as Record<string, unknown>
  );
  const heroUrls = Array.from(
    new Set(
      [
        ...(destination.images ?? [])
          .map((img) => img?.url)
          .filter((url): url is string => isValidImageUrl(url)),
        ...(isValidImageUrl(resolvedCover) ? [resolvedCover] : []),
      ].filter((url) => url !== DESTINATION_FALLBACK_IMAGE)
    )
  );

  return (
    <View className="flex-1 bg-[#0a0b1e] p-1">
      <View className="absolute top-1 left-1 right-3 z-10 flex-row justify-between p-2 bg-tics-amber/50 border border-white/30 rounded-full">
        <TouchableOpacity onPress={onBack} className="w-12 h-12 justify-center items-center rounded-full border border-white/30 bg-tics-amber/50">
          <Ionicons name="chevron-back" size={24} color="#FFF" />
        </TouchableOpacity>
        <View className="flex-row gap-2">
          <TouchableOpacity className="w-12 h-12 justify-center items-center rounded-full bg-tics-amber/70 border border-white/30">
            <Ionicons name="bookmark-outline" size={22} color="#FFF" />
          </TouchableOpacity>
          <TouchableOpacity className="w-12 h-12 justify-center items-center rounded-full bg-tics-amber/70 border border-white/30">
            <Ionicons name="share-outline" size={22} color="#FFF" />
          </TouchableOpacity>
        </View>
      </View>
      {/* Hero Image Gallery — always renders an image (bundled fallback when none) */}
      <View className="relative">
        {/* Carousel while at least one gallery image is usable; collapses to a
            single static fallback when every image fails — never a pager of
            duplicate fallbacks. */}
        {heroUrls.length > 0 && galleryFailedCount < heroUrls.length ? (
          <>
            <FlatList
              data={heroUrls}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => {
                const index = Math.round(e.nativeEvent.contentOffset.x / GALLERY_WIDTH);
                setActiveImageIndex(index);
              }}
              contentContainerStyle={{ paddingBottom: 0 }}
              keyExtractor={(url, i) => `img-${i}-${url}`}
              renderItem={({ item }) => (
                <FallbackImage
                  uri={item}
                  style={{ width: GALLERY_WIDTH, height: 288 }}
                  className='rounded-3xl'
                  resizeMode="cover"
                  onError={() => setGalleryFailedCount((c) => c + 1)}
                />
              )}
            />
            <View className="absolute bottom-4 left-0 right-0 flex-row justify-center gap-2">
              {heroUrls.map((_, i) => (
                <View key={i} className={`w-2 h-2 rounded-full ${i === activeImageIndex ? 'bg-white' : 'bg-white/50'}`} />
              ))}
            </View>
          </>
        ) : (
          <FallbackImage
            uri={null}
            className="w-full h-72 rounded-2xl"
            resizeMode="cover"
          />
        )}
      </View>

      {/* Main Content */}
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerClassName="pb-"
      >
        {/* Title & Actions */}
        <View className="px-1 mt-4 flex-row items-start justify-between">
          <View className="flex-1">
            <Text className="text-2xl font-sharetech text-tics-text">{destination.name}</Text>
            <View className="flex-row items-center gap-2 mt-2">
              <View className="flex-row items-center gap-1">
                <Ionicons name="star" size={16} color="#F59E0B" />
                <Text className="text-sm font-sharetech text-gray-700">{destination.rating?.toFixed(1) || 'N/A'}</Text>
              </View>
              {(destination.reviewCount || 0) > 0 && (
                <Text className="text-sm font-sharetech text-tics-muted">({destination.reviewCount} reviews)</Text>
              )}
            </View>
          </View>
          <TouchableOpacity
            onPress={handleSaveToggle}
            className="w-12 h-12 rounded-full bg-tics-amber/20 border border-tics-amber/10 justify-center items-center"
          >
            <Ionicons
              name={isSaved ? 'bookmark' : 'bookmark-outline'}
              size={24}
              color={isSaved ? '#0984E3' : '#666'}
            />
          </TouchableOpacity>
        </View>

        {/* Categories */}
        {destination.categories && destination.categories.length > 0 && (
          <View className="px-1 mt-4 flex-row flex-wrap gap-2">
            {destination.categories.map((cat, i) => (
              <View key={i} className="bg-[#0984E3]/10 rounded-full px-3 py-1">
                <Text className="text-xs font-sharetech text-[#0984E3]">{cat}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Description */}
        {destination.description && (
          <View className="px-1 mt-5">
            <Text className="text-base font-sharetech text-gray-700 leading-6">
              {showFullDescription ? destination.description : `${destination.description.slice(0, 200)}${destination.description.length > 200 ? '...' : ''}`}
            </Text>
            {destination.description.length > 200 && (
              <TouchableOpacity onPress={() => setShowFullDescription(!showFullDescription)}>
                <Text className="text-[#0984E3] font-semibold mt-2">
                  {showFullDescription ? 'Show less' : 'Read more'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Best Time to Visit */}
        {destination.bestTimeToVisit && (
          <View className="px-1 mt-5">
            <Text className="text-lg font-sharetech text-tics-text mb-2">Best Time to Visit</Text>
            <View className="flex-row items-center gap-3 bg-tics-amber/20 rounded-2xl p-4">
              <View className="w-10 h-10 rounded-full bg-amber-100 justify-center items-center">
                <Ionicons name="sunny-outline" size={20} color="#F59E0B" />
              </View>
              <Text className="text-base font-sharetech text-tics-muted flex-1">{destination.bestTimeToVisit}</Text>
            </View>
          </View>
        )}

        {/* Weather */}
        {destination.weatherSummary && (
          <View className="px-1 mt-5">
            <Text className="text-lg font-sharetech text-tics-text mb-2">Weather</Text>
            <View className="flex-row items-center gap-3 bg-blue-50 rounded-xl p-4">
              <View className="w-10 h-10 rounded-full bg-blue-100 justify-center items-center">
                <Ionicons name="partly-sunny-outline" size={20} color="#0984E3" />
              </View>
              <Text className="text-base text-gray-700 flex-1">
                {typeof destination.weatherSummary === 'string'
                  ? destination.weatherSummary
                  : JSON.stringify(destination.weatherSummary)}
              </Text>
            </View>
          </View>
        )}

        {/* Travel Tips */}
        {destination.travelTips && destination.travelTips.length > 0 && (
          <View className="px-1 mt-5">
            <Text className="text-lg font-sharetech text-tics-text mb-3">Travel Tips</Text>
            <View className="gap-3">
              {destination.travelTips.map((tip, i) => {
                // Legacy destinations stored tips as plain strings.
                if (typeof tip === 'string') {
                  return (
                    <View key={`tip-${i}`} className="flex-row items-start gap-3 bg-tics-amber/20 rounded-xl p-4">
                      <View className="w-6 h-6 rounded-full bg-[#0984E3]/20 justify-center items-center mt-0.5">
                        <Text className="text-xs font-sharetech text-[#0984E3]">{i + 1}</Text>
                      </View>
                      <Text className="flex-1 text-base font-sharetech text-tics-muted leading-6">{tip}</Text>
                    </View>
                  );
                }

                const priorityKey = tip.priority || 'recommended';
                const badge = PRIORITY_BADGES[priorityKey] || PRIORITY_BADGES.recommended;
                const category = tip.category
                  ? tip.category.charAt(0).toUpperCase() + tip.category.slice(1)
                  : 'General';

                return (
                  <View key={`tip-${i}`} className="bg-tics-amber/20 rounded-xl p-4 gap-2">
                    <View className="flex-row items-center justify-between">
                      <View className="flex-row items-center gap-2 flex-1 mr-2">
                        <Ionicons name="pricetag-outline" size={14} color="#F59E0B" />
                        <Text
                          className="text-xs font-sharetech uppercase tracking-wider text-[#F59E0B] flex-1"
                          numberOfLines={1}
                        >
                          {category}
                        </Text>
                      </View>
                      <View className={`px-2 py-1 rounded-full ${badge.wrapper}`}>
                        <Text className={`text-[11px] font-sharetech ${badge.text}`}>{badge.label}</Text>
                      </View>
                    </View>
                    <Text className="text-base font-sharetech text-tics-muted leading-6">{tip.tip}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* AI Insights */}
        <View className="px-1 mt-5">
          <Text className="text-lg font-sharetech text-tics-text mb-3">AI Insights</Text>
          <View className="bg-tics-amber/20 rounded-2xl p-4 flex-row items-start gap-3">
            <View className="w-8 h-8 rounded-full bg-[#6C5CE7]/20 justify-center items-center">
              <Ionicons name="sparkles-outline" size={18} color="#fff" />
            </View>
            <Text className="flex-1 text-base text-tics-muted font-sharetech leading-6">
              {destination.name} is a popular destination with a rating of {destination.rating?.toFixed(1) || 'N/A'}/5.
              {destination.bestSeason ? ` Best visited during ${destination.bestSeason}.` : ''}
              {destination.popularity ? ` Ranked #${Math.round(destination.popularity)} in popularity.` : ''}
            </Text>
          </View>
        </View>

        {/* Nearby Attractions */}
        {destination.nearbyAttractions && destination.nearbyAttractions.length > 0 && (
          <View className="px-4 mt-5">
            <Text className="text-lg font-bold text-gray-900 mb-3">Nearby Attractions</Text>
            <View className="gap-3">
              {destination.nearbyAttractions.map((attr, i) => (
                <View key={i} className="flex-row items-center gap-3 bg-tics-amber/20 rounded-xl p-4">
                  <View className="w-10 h-10 rounded-full bg-[#0984E3]/10 justify-center items-center">
                    <Ionicons name="location-outline" size={20} color="#0984E3" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-base font-sharetech text-tics-text">{attr.name}</Text>
                    {attr.distance && <Text className="text-sm text-gray-500">{attr.distance} km away</Text>}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Nearby Hotels */}
        {destination.nearbyHotels && destination.nearbyHotels.length > 0 && (
          <View className="px-4 mt-5">
            <Text className="text-lg font-bold text-gray-900 mb-3">Nearby Hotels</Text>
            <View className="gap-3">
              {destination.nearbyHotels.map((hotel, i) => (
                <View key={i} className="flex-row items-center gap-3 bg-tics-amber/20 rounded-xl p-4">
                  <View className="w-10 h-10 rounded-full bg-[#00B894]/10 justify-center items-center">
                    <Ionicons name="bed-outline" size={20} color="#00B894" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-base font-sharetech text-tics-text">{hotel.name}</Text>
                    {hotel.rating && (
                      <View className="flex-row items-center gap-1 mt-1">
                        <Ionicons name="star" size={14} color="#F59E0B" />
                        <Text className="text-sm text-gray-600">{hotel.rating}</Text>
                      </View>
                    )}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Travel Requirements */}
        {destination.travelRequirements && destination.travelRequirements.length > 0 && (
          <View className="px-4 mt-5">
            <Text className="text-lg font-sharetech text-tics-text mb-3">Travel Requirements</Text>
            <View className="bg-tics-amber/20 rounded-xl p-4 gap-2">
              {destination.travelRequirements.map((req, i) => {
                const reqText = typeof req === 'string' ? req : JSON.stringify(req);
                return (
                  <View key={i} className="flex-row items-start gap-2">
                    <Ionicons name="checkmark-circle-outline" size={20} color="#00B894" />
                    <Text className="flex-1 text-base font-sharetech text-tics-text">{reqText}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Emergency Contacts */}
        {destination.emergencyContacts && destination.emergencyContacts.length > 0 && (
          <View className="px-4 mt-5">
            <Text className="text-lg font-bold text-gray-900 mb-3">Emergency Contacts</Text>
            <View className="bg-red-50 rounded-xl p-4 gap-3">
              {destination.emergencyContacts.map((contact, i) => (
                <View key={i} className="flex-row items-center gap-3">
                  <View className="w-10 h-10 rounded-full bg-red-100 justify-center items-center">
                    <Ionicons name="call-outline" size={20} color="#EF4444" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-base font-sharetech text-tics-text">{contact.name}</Text>
                    {contact.phone && <Text className="text-sm font-sharetech text-tics-muted">{contact.phone}</Text>}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Related Destinations */}
        {relatedDestinations.length > 0 && (
          <View className="px-4 mt-5">
            <Text className="text-lg font-sharetech text-tics-text mb-3">Related Destinations</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-3">
                {relatedDestinations.map((rel) => (
                  <TouchableOpacity
                    key={rel.id}
                    className="w-40 bg-tics-amber/20 rounded-2xl overflow-hidden"
                  >
                    <FallbackImage
                      uri={resolveDestinationImage(rel as unknown as Record<string, unknown>) ?? undefined}
                      className="w-full h-32"
                      resizeMode="cover"
                    />
                    <View className="p-3">
                      <Text className="text-sm font-semibold text-gray-900" numberOfLines={2}>{rel.name}</Text>
                      {rel.rating && (
                        <View className="flex-row items-center gap-1 mt-1">
                          <Ionicons name="star" size={12} color="#F59E0B" />
                          <Text className="text-xs text-gray-600">{rel.rating.toFixed(1)}</Text>
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>
        )}

        {/* Upcoming Events */}
        {events.length > 0 && (
          <View className="px-4 mt-5">
            <Text className="text-lg font-sharetech text-tics-text mb-3">Upcoming Events</Text>
            <View className="gap-3">
              {events.slice(0, 5).map((event) => (
                <View key={event.id} className="bg-tics-amber/25 rounded-xl p-4">
                  <Text className="text-base font-sharetech text-tics-text">{event.title}</Text>
                  <View className="flex-row items-center gap-2 mt-2">
                    <Ionicons name="calendar-outline" size={16} color="#0984E3" />
                    <Text className="text-sm text-gray-600">
                      {new Date(event.startDate).toLocaleDateString('en-US', {
                        month: 'short', day: 'numeric', year: 'numeric'
                      })}
                    </Text>
                  </View>
                  {event.venue && (
                    <View className="flex-row items-center gap-2 mt-1">
                      <Ionicons name="location-outline" size={16} color="#6C5CE7" />
                      <Text className="text-sm text-gray-600">{event.venue.name}</Text>
                    </View>
                  )}
                </View>
              ))}
            </View>
          </View>
        )}

        <View className="h-10" />
      </ScrollView>

      {/* Bottom CTA */}
      <View className="pt-2">
        <TouchableOpacity
          className="bg-tics-amber/35 border border-tics-amber/20 rounded-full py-6 flex-row justify-center items-center gap-2"
          onPress={handleCoordinateJourney}
        >
          <Ionicons name="navigate-outline" size={20} color="#FFF" />
          <Text className="text-base font-sharetech text-tics-text">Coordinate My Journey</Text>
        </TouchableOpacity>
      </View>
      {alertModal}
    </View>
  );
}