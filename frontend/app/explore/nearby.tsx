/**
 * Explore Nearby route
 * Matches expo-router file-based route: /explore/nearby
 */

import React from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { ThemeProvider } from '@react-navigation/native';
import * as Location from 'expo-location';
import { darkNavTheme } from '@/src/constants/theme';
import { NearMeScreen } from '@/src/modules/explore/screens/NearMeScreen';
import { JourneyCoordinatorService } from '@/src/services/JourneyCoordinatorService';
import { resolveCountryCode } from '@/src/utils/countryCodes';

export default function ExploreNearbyRoute() {
  const router = useRouter();

  const coordinateJourney = async (place: any) => {
    if (!place?.id) return;

    // Google Places results carry coordinates but no country. Resolve it from
    // the place itself so the classifier does not reject the journey.
    let countryCode = resolveCountryCode(place.countryCode, place.country);
    let country = place.country || '';
    if (!countryCode && place.coordinates) {
      try {
        const geocode = await Location.reverseGeocodeAsync({
          latitude: place.coordinates.lat,
          longitude: place.coordinates.lng,
        });
        const first = geocode[0];
        if (first?.isoCountryCode) {
          countryCode = first.isoCountryCode.toUpperCase();
          country = first.country || country;
        }
      } catch (err) {
        console.warn('[ExploreNearby] Reverse geocode failed:', err);
      }
    }

    JourneyCoordinatorService.coordinateJourney(
      {
        id: place.id,
        name: place.name || '',
        country,
        countryCode: countryCode || '',
        city: place.city || '',
        coordinates: place.coordinates,
        description: place.description || '',
      } as any,
      {
        navigateToMonitoring: (tripId: string) => router.push(`/trips/${tripId}`),
        navigateToTripSetup: (prefillData: Record<string, any>) => {
          router.push({
            pathname: '/trip-input',
            params: { prefill: JSON.stringify(prefillData) },
          });
        },
        navigateToTrips: () => router.push('/trips'),
      },
    );
  };

  return (
    <ThemeProvider value={darkNavTheme}>
      <View style={{ flex: 1, backgroundColor: 'transparent' }}>
        <NearMeScreen
          onCoordinateJourney={coordinateJourney}
          onBack={() => router.back()}
        />
      </View>
    </ThemeProvider>
  );
}
