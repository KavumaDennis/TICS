/**
 * EventDetailScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Event detail screen in consistent TICS dark theme:
 *  - Wired header Bookmark (useSaveStore) & Share buttons
 *  - Dark-theme loading & error states (no white flashes)
 *  - No fabricated transport/trending claims or decorative emojis
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, TouchableOpacity, Linking, Share } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useExploreAnalytics } from '@/src/modules/explore/hooks/useExploreAnalytics';
import { ExploreService } from '@/src/modules/explore/services';
import { EventCache } from '@/src/modules/explore/services/discovery/EventCache';
import { ExploreScreenSkeleton } from '@/src/modules/explore/components/LoadingSkeleton';
import { FallbackImage } from '@/src/modules/explore/components/FallbackImage';
import { resolveCountryCode } from '@/src/utils/countryCodes';
import type { Event, Destination } from '@/src/modules/explore/types';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useSaveStore } from '@/src/store/saveStore';
import { useTripStore } from '@/src/store/tripStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useAlertModal } from '@/src/components/AlertModal';
import { ScreenHeader, StateView, StatusBadge } from '@/src/components/ui/TicsPrimitives';

interface EventDetailScreenProps {
  eventId: string;
  onCoordinateJourney: (destination: Destination) => void;
  onBack: () => void;
}

export function EventDetailScreen({
  eventId,
  onCoordinateJourney,
  onBack,
}: EventDetailScreenProps) {
  const insets = useSafeAreaInsets();
  const [event, setEvent] = useState<Event | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const analytics = useExploreAnalytics();
  const uid = useAuthStore((s) => s.token);
  const { isSaved, toggleSave } = useSaveStore();
  const { modal: alertModal, showAlert } = useAlertModal();

  const loadEvent = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const cached = EventCache.get(eventId);
      if (cached) {
        setEvent(cached);
        analytics.trackEventOpened(eventId, cached.title);
        setLoading(false);
        return;
      }

      const result = await ExploreService.getEventById(eventId);
      if (result.data) {
        setEvent(result.data);
        analytics.trackEventOpened(eventId, result.data.title);
      } else {
        setError('Event not found');
      }
    } catch (err) {
      console.error('[EventDetailScreen] Error loading event:', err);
      setError('Failed to load event');
    } finally {
      setLoading(false);
    }
  }, [eventId, analytics]);

  useEffect(() => {
    void loadEvent();
  }, [loadEvent]);

  const saved = event ? isSaved(event.id) : false;

  const handleToggleSave = useCallback(async () => {
    if (!event) return;
    if (!uid) {
      showAlert('Sign in required', 'Sign in to save events for later.', [{ text: 'OK', style: 'primary' }]);
      return;
    }
    try {
      await toggleSave({
        itemId: event.id,
        itemType: 'recommendation',
        tripId: useTripStore.getState().activeTripId ?? 'explore',
        data: {
          title: event.title,
          message: event.shortDescription || event.description || '',
          city: event.city || '',
          country: event.country || '',
          eventId: event.id,
        },
      });
    } catch {
      showAlert('Could not save', 'Failed to update saved status.', [{ text: 'OK', style: 'primary' }]);
    }
  }, [event, uid, toggleSave, showAlert]);

  const handleShare = useCallback(async () => {
    if (!event) return;
    const message = [
      event.title,
      [event.venue?.name, event.city, event.country].filter(Boolean).join(', '),
      event.startDate ? new Date(event.startDate).toLocaleDateString() : '',
      'Shared via TICS',
    ]
      .filter(Boolean)
      .join('\n');
    await Share.share({ title: event.title, message }).catch(() => undefined);
  }, [event]);

  const handleCoordinateJourney = useCallback(() => {
    if (!event) return;
    analytics.trackCoordinateJourney(event.id, event.title);
    const destinationName = event.venue?.name || event.city || event.country || 'Event Location';
    const dest: Destination = {
      id: event.destinationId || event.id,
      name: destinationName,
      slug: event.slug || '',
      description: `${event.title}\n\n${event.description || event.shortDescription || ''}`.trim(),
      country: event.country || '',
      countryCode: resolveCountryCode(undefined, event.country || '') || '',
      city: event.city || '',
      coordinates: event.coordinates || event.venue?.coordinates || { lat: 0, lng: 0 },
      images: event.images || [],
      categories: [event.category || 'event'],
      travelTips: [],
      nearbyAirport: null,
      nearbyHotels: [],
      nearbyAttractions: [],
      weatherSummary: null,
      bestSeason: '',
      bestTimeToVisit: '',
      popularity: event.popularity || 0,
      rating: event.rating || 0,
      reviewCount: 0,
      reviews: [],
      travelRequirements: [],
      emergencyContacts: [],
      currency: '',
      language: '',
      timezone: '',
      timezoneOffset: '',
      estimatedBudget: null,
      topAttractions: [],
      relatedDestinationIds: [],
      featured: event.featured || false,
      trending: event.trending || false,
      active: event.active ?? true,
      createdAt: event.createdAt || new Date(),
      updatedAt: event.updatedAt || new Date(),
    };
    onCoordinateJourney(dest);
  }, [event, analytics, onCoordinateJourney]);

  if (loading && !event) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="Event Details" onBack={onBack} />
        <ExploreScreenSkeleton />
      </View>
    );
  }

  if (error || !event) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="Event Details" onBack={onBack} />
        <StateView
          variant="error"
          icon="calendar-outline"
          title="Event unavailable"
          message={error || 'This event could not be loaded.'}
          actionLabel="Try Again"
          onAction={loadEvent}
          secondaryLabel="Go Back"
          onSecondaryAction={onBack}
        />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      <View
        style={{ top: Math.max(insets.top, 8) }}
        className="absolute left-2 right-2 z-10 flex-row justify-between items-center p-2 bg-[#0a0b1e]/75 border border-white/15 rounded-full"
      >
        <TouchableOpacity
          onPress={onBack}
          accessibilityLabel="Go back"
          className="w-11 h-11 justify-center items-center rounded-full bg-tics-amber/40 border border-white/20"
        >
          <Ionicons name="chevron-back" size={22} color="#F8FAFC" />
        </TouchableOpacity>
        <View className="flex-row gap-2">
          <TouchableOpacity
            onPress={handleToggleSave}
            accessibilityLabel={saved ? 'Remove saved event' : 'Save event'}
            className="w-11 h-11 justify-center items-center rounded-full bg-tics-amber/40 border border-white/20"
          >
            <Ionicons name={saved ? 'bookmark' : 'bookmark-outline'} size={20} color={saved ? '#22C55E' : '#F8FAFC'} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleShare}
            accessibilityLabel="Share event"
            className="w-11 h-11 justify-center items-center rounded-full bg-tics-amber/40 border border-white/20"
          >
            <Ionicons name="share-social-outline" size={20} color="#F8FAFC" />
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: Math.max(insets.top, 8), paddingHorizontal: 10, paddingBottom: 32 }}
      >
        <FallbackImage
          uri={event.images?.[0]?.url || null}
          className="w-full h-64 rounded-3xl"
          resizeMode="cover"
        />

        <View className="mt-4">
          <View className="flex-row items-center gap-2 mb-2">
            {event.category ? <StatusBadge label={event.category.toUpperCase()} tone="accent" /> : null}
            {event.trending && <StatusBadge label="TRENDING" tone="warning" icon="flame-outline" />}
          </View>
          <SafeText className="text-2xl text-tics-text font-sharetech mb-2">{event.title}</SafeText>
          {event.description ? (
            <SafeText allowUnlimited className="text-sm text-tics-muted font-sharetech leading-6">
              {event.description}
            </SafeText>
          ) : null}
        </View>

        {/* Date & Time */}
        <View className="mt-5">
          <SafeText className="text-base text-tics-text font-sharetech mb-2">Date & Schedule</SafeText>
          <View className="bg-white/[0.05] border border-white/10 rounded-2xl p-4 gap-3">
            <View className="flex-row items-center gap-3">
              <View className="w-9 h-9 rounded-full bg-tics-blue/15 justify-center items-center">
                <Ionicons name="calendar-outline" size={18} color="#60A5FA" />
              </View>
              <SafeText className="text-sm text-tics-text font-sharetech flex-1">
                {new Date(event.startDate).toLocaleDateString('en-US', {
                  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
                })}
                {event.endDate
                  ? ` – ${new Date(event.endDate).toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: 'numeric',
                    })}`
                  : ''}
              </SafeText>
            </View>
            <View className="flex-row justify-between pt-2.5 border-t border-white/10">
              <SafeText className="text-xs text-slate-400 font-sharetech">Start time</SafeText>
              <SafeText className="text-xs text-blue-300 font-sharetech">
                {new Date(event.startDate).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
              </SafeText>
            </View>
          </View>
        </View>

        {/* Venue */}
        {event.venue && (
          <View className="mt-5">
            <SafeText className="text-base text-tics-text font-sharetech mb-2">Venue</SafeText>
            <View className="bg-white/[0.05] border border-white/10 rounded-2xl p-4">
              <View className="flex-row items-center gap-3">
                <View className="w-9 h-9 rounded-full bg-tics-purple/20 justify-center items-center">
                  <Ionicons name="location-outline" size={18} color="#C4B5FD" />
                </View>
                <View className="flex-1">
                  <SafeText className="text-sm text-tics-text font-sharetech">{event.venue.name}</SafeText>
                  {event.venue.address ? (
                    <SafeText className="text-xs text-tics-muted font-sharetech mt-0.5">{event.venue.address}</SafeText>
                  ) : null}
                </View>
              </View>
              {event.venue.coordinates && (
                <TouchableOpacity
                  className="mt-3 flex-row bg-tics-amber/30 border border-tics-amber/35 rounded-full py-3 justify-center items-center gap-2"
                  onPress={() => {
                    const { lat, lng } = event.venue!.coordinates;
                    Linking.openURL(`https://maps.google.com/?q=${lat},${lng}`).catch(() => undefined);
                  }}
                >
                  <Ionicons name="map-outline" size={16} color="#F8FAFC" />
                  <SafeText className="text-tics-text text-xs font-sharetech">Open Venue in Maps</SafeText>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {/* Tickets */}
        {event.ticketUrl && (
          <View className="mt-5">
            <SafeText className="text-base text-tics-text font-sharetech mb-2">Tickets</SafeText>
            <View className="bg-white/[0.05] border border-white/10 rounded-2xl p-4 flex-row justify-between items-center gap-3">
              <View className="flex-1">
                <SafeText className="text-base font-sharetech text-tics-text">
                  {event.ticketPrice || 'Check official listing'}
                </SafeText>
                {event.organizer ? (
                  <SafeText className="text-xs text-tics-muted font-sharetech mt-0.5">
                    Organized by {event.organizer}
                  </SafeText>
                ) : null}
              </View>
              <TouchableOpacity
                className="bg-tics-green/25 border border-tics-green/40 rounded-full px-4 py-2.5 flex-row items-center gap-1.5"
                onPress={() => Linking.openURL(event.ticketUrl!).catch(() => undefined)}
              >
                <Ionicons name="ticket-outline" size={15} color="#22C55E" />
                <SafeText className="text-tics-green text-xs font-sharetech">Get Tickets</SafeText>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Tags */}
        {event.tags && event.tags.length > 0 && (
          <View className="mt-5">
            <SafeText className="text-base font-sharetech text-tics-text mb-2">Tags</SafeText>
            <View className="flex-row flex-wrap gap-2">
              {event.tags.map((tag, index) => (
                <StatusBadge key={index} label={tag} tone="neutral" />
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      <View
        style={{ paddingBottom: Math.max(insets.bottom, 12) }}
        className="px-3 pt-2 bg-[#0a0b1e] border-t border-white/10"
      >
        <TouchableOpacity
          className="bg-tics-amber/40 border border-tics-amber/45 rounded-full py-4 flex-row justify-center items-center gap-2 active:opacity-85"
          onPress={handleCoordinateJourney}
        >
          <Ionicons name="navigate-outline" size={19} color="#F8FAFC" />
          <SafeText className="text-sm font-sharetech text-tics-text">Coordinate My Journey</SafeText>
        </TouchableOpacity>
      </View>
      {alertModal}
    </View>
  );
}
