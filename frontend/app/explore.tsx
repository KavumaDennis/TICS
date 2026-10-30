/**
 * Explore shell
 * ─────────────────────────────────────────────────────────────────────────────
 * Wraps the Explore module with the app theme and persistent tab bar.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { ThemeProvider } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import PersistentTabBar from '@/src/components/PersistentTabBar';
import { darkNavTheme } from '@/src/constants/theme';
import AIHubTab from '@/src/components/AIHubButton';
import AIHubBottomSheet from '@/src/components/AIHubBottomSheet';
import { ExploreHomeScreen } from '@/src/modules/explore/screens/ExploreHomeScreen';
import { logExploreDestinationNavigation } from '@/src/modules/explore/navigation/logExploreNavigation';
import { getCurrentPosition } from '@/src/services/LocationService';
import * as Location from 'expo-location';
import { JourneyCoordinatorService } from '@/src/services/JourneyCoordinatorService';
import { ExploreService } from '@/src/modules/explore/services/ExploreService';
import { resolveCountryCode } from '@/src/utils/countryCodes';

export default function ExploreScreen() {
  const router = require('expo-router').useRouter();
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | undefined>(undefined);

  const navigateToSearch = (initialQuery?: string) => {
    router.push(`/explore/search${initialQuery ? `?q=${encodeURIComponent(initialQuery)}` : ''}`);
  };
  const navigateToCategory = (category: any) => {
    if (category?.id) router.push(`/explore/category/${category.id}`);
  };
  const navigateToDestination = (destination: any) => {
    logExploreDestinationNavigation(destination?.id, destination?.name);
    if (destination?.id) router.push(`/explore/destination/${destination.id}`);
  };
  const navigateToEvent = (eventId: string) => {
    if (eventId) router.push(`/explore/event/${eventId}`);
  };
  const navigateToJourneyFeed = () => router.push('/explore/journey-feed');
  const navigateToNearby = () => router.push('/explore/nearby');
  const navigateToAIDiscovery = () =>
    // Pass the validated session location through so AI discovery never falls
    // back to a hardcoded default while fresh GPS exists.
    router.push(`/explore/discovery${userLocation ? `?lat=${userLocation.lat}&lng=${userLocation.lng}` : ''}`);
  const navigateToAIDiscoveryFeed = () => router.push(`/explore/discovery${userLocation ? `?lat=${userLocation.lat}&lng=${userLocation.lng}` : ''}`);
  const navigateToWeekendEscapes = () => router.push('/explore/weekend-escapes');
  const navigateToEvents = () => router.push('/explore/events');
  const coordinateJourney = async (item: any) => {
    if (!item?.id) return;

    // Partial items (journey-feed cards, nearby places) only carry an id and a
    // destinationId. Load the full destination so the classifier gets a real
    // country code and coordinates instead of placeholders.
    let source = item;
    let countryName = item.country || item.destination?.country || '';
    let countryCode = resolveCountryCode(
      item.countryCode || item.destination?.countryCode,
      countryName,
    );
    if (!countryCode && item.destinationId) {
      try {
        const result = await ExploreService.getDestinationById(item.destinationId);
        if (result.data) {
          source = result.data;
          countryName = result.data.country || countryName;
          countryCode = resolveCountryCode(result.data.countryCode, result.data.country);
        }
      } catch (err) {
        console.warn('[ExploreScreen] Failed to load destination for coordination:', err);
      }
    }

    const rawCoordinates = source.coordinates || source.destination?.coordinates || null;
    const coordinates =
      rawCoordinates &&
      Number.isFinite(rawCoordinates.lat) &&
      Number.isFinite(rawCoordinates.lng)
        ? rawCoordinates
        : undefined;

    // Build a destination-shaped object from various item types
    const destination: any = {
      id: source.id || item.id,
      name: source.name || source.title || source.venue?.name || source.city || '',
      country: countryName,
      countryCode: countryCode || '',
      city: source.city || '',
      coordinates,
      images: source.images || [],
      categories: source.categories || [],
      description: source.description || '',
      slug: source.slug || '',
      travelTips: source.travelTips || [],
      nearbyAirport: source.nearbyAirport || null,
      nearbyHotels: source.nearbyHotels || [],
      nearbyAttractions: source.nearbyAttractions || [],
      weatherSummary: source.weatherSummary || null,
      bestSeason: source.bestSeason || '',
      bestTimeToVisit: source.bestTimeToVisit || '',
      popularity: source.popularity || 0,
      rating: source.rating || 0,
      reviewCount: source.reviewCount || 0,
      reviews: source.reviews || [],
      travelRequirements: source.travelRequirements || [],
      emergencyContacts: source.emergencyContacts || [],
      currency: source.currency || '',
      language: source.language || '',
      timezone: source.timezone || '',
      timezoneOffset: source.timezoneOffset || '',
      estimatedBudget: source.estimatedBudget || null,
      topAttractions: source.topAttractions || [],
      relatedDestinationIds: source.relatedDestinationIds || [],
      featured: source.featured || false,
      trending: source.trending || false,
      active: source.active ?? true,
      createdAt: source.createdAt || new Date(),
      updatedAt: source.updatedAt || new Date(),
    };

    // Use the JourneyCoordinatorService which properly classifies, decides,
    // and creates trips (local trips are created immediately, international
    // trips open the planner with prefill data)
    JourneyCoordinatorService.coordinateJourney(destination, {
      navigateToMonitoring: (tripId: string) => router.push(`/trips/${tripId}`),
      navigateToTripSetup: (prefillData: Record<string, any>) => {
        router.push({
          pathname: '/trip-input',
          params: { prefill: JSON.stringify(prefillData) },
        });
      },
      navigateToTrips: () => router.push('/trips'),
    });
  };

  // Get user location on mount so it can be passed to ExploreHomeScreen.
  // Permission is requested FIRST: getCurrentPositionAsync fails while the
  // permission is still 'undetermined' (only the Near Me screen requested it),
  // which left userLocation undefined and the "Around You" section hidden
  // even when the device GPS was working.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let { status } = await Location.getForegroundPermissionsAsync();
        if (status === 'undetermined') {
          ({ status } = await Location.requestForegroundPermissionsAsync());
        }
        if (cancelled) return;
        if (status !== 'granted') {
          console.warn(
            `[ExploreScreen] location permission not granted (${status}) — Around You stays hidden until location access is enabled`
          );
          return;
        }

        let pos = await getCurrentPosition();
        if (!pos) {
          // GPS cold-start can fail — the last known fix keeps Around You usable.
          const last = await Location.getLastKnownPositionAsync();
          if (last) {
            pos = {
              latitude: last.coords.latitude,
              longitude: last.coords.longitude,
              accuracy: last.coords.accuracy,
              heading: last.coords.heading,
              speed: last.coords.speed ?? undefined,
              timestamp: last.timestamp ?? Date.now(),
            };
          }
        }
        if (!cancelled && pos) {
          console.log(
            `[LOCATION TRACE]\nsource: device GPS (LocationService.getCurrentPosition — authoritative for this Explore session)\nlatitude: ${pos.latitude}\nlongitude: ${pos.longitude}\naccuracy: ${(pos as any).accuracy ?? 'n/a'}\ntimestamp: ${new Date().toISOString()}\nconsumer: ExploreHomeScreen → useExplore → DiscoveryOrchestrator (OSM, Firestore, Events)`
          );
          setUserLocation({ lat: pos.latitude, lng: pos.longitude });
        }
      } catch (err) {
        console.warn('[ExploreScreen] location fetch failed:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider value={darkNavTheme}>
        <View style={{ flex: 1, backgroundColor: '#0a0b1e' }}>
          <ExploreHomeScreen
            onNavigateToSearch={navigateToSearch}
            onNavigateToCategory={navigateToCategory}
            onNavigateToDestination={navigateToDestination}
            onNavigateToEvent={navigateToEvent}
            onNavigateToJourneyFeed={navigateToJourneyFeed}
            onNavigateToNearby={navigateToNearby}
            onNavigateToAIDiscovery={navigateToAIDiscovery}
            onNavigateToWeekendEscapes={navigateToWeekendEscapes}
            onNavigateToEvents={navigateToEvents}
            onCoordinateJourney={coordinateJourney}
            userLocation={userLocation}
          />

          <PersistentTabBar />
          <AIHubTab />
        </View>

        <AIHubBottomSheet />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
