/**
 * Explore Weekend Escapes route
 * Matches expo-router file-based route: /explore/weekend-escapes
 */

import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ThemeProvider } from '@react-navigation/native';
import * as Location from 'expo-location';
import { darkNavTheme } from '@/src/constants/theme';
import { WeekendEscapesScreen } from '@/src/modules/explore/screens/WeekendEscapesScreen';
import { logExploreDestinationNavigation } from '@/src/modules/explore/navigation/logExploreNavigation';
import { getCurrentPosition } from '@/src/services/LocationService';
import { JourneyCoordinatorService } from '@/src/services/JourneyCoordinatorService';

export default function ExploreWeekendEscapesRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ lat?: string; lng?: string }>();
  const initialLocation = React.useMemo(() => {
    const parsedLat = params.lat !== undefined ? Number(params.lat) : NaN;
    const parsedLng = params.lng !== undefined ? Number(params.lng) : NaN;
    if (Number.isFinite(parsedLat) && Number.isFinite(parsedLng)) {
      return { lat: parsedLat, lng: parsedLng };
    }
    return undefined;
  }, [params.lat, params.lng]);

  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | undefined>(
    initialLocation
  );

  useEffect(() => {
    if (initialLocation) {
      setUserLocation(initialLocation);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        let { status } = await Location.getForegroundPermissionsAsync();
        if (status === 'undetermined') {
          ({ status } = await Location.requestForegroundPermissionsAsync());
        }
        if (cancelled || status !== 'granted') return;

        let pos = await getCurrentPosition();
        if (!pos) {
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
          setUserLocation({ lat: pos.latitude, lng: pos.longitude });
        }
      } catch (err) {
        console.warn('[ExploreWeekendEscapes] location fetch failed:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialLocation]);

  const navigateToDestination = (destination: any) => {
    logExploreDestinationNavigation(destination?.id, destination?.name);
    if (destination?.id) router.push(`/explore/destination/${destination.id}`);
  };
  const coordinateJourney = (destination: any) => {
    if (!destination?.id) return;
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

  return (
    <ThemeProvider value={darkNavTheme}>
      <View style={{ flex: 1, backgroundColor: 'transparent' }}>
        <WeekendEscapesScreen
          onNavigateToDestination={navigateToDestination}
          onCoordinateJourney={coordinateJourney}
          onBack={() => router.back()}
          userLocation={userLocation}
        />
      </View>
    </ThemeProvider>
  );
}