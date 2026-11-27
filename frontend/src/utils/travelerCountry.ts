/**
 * travelerCountry.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Resolves the traveler's current or active-trip destination country for
 * country-aware operator discovery across every operator retrieval surface.
 *
 * Priority:
 *  1. Linked / active trip destination country or airport countryCode
 *  2. Current device GPS country (ONLY when foreground permission is already
 *     granted — never triggers an unsolicited permission dialog)
 *  3. User profile country (if stored on the user record)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as Location from 'expo-location';
import {
  inferCountryFromText,
  normalizeCountryName,
} from '@/src/services/OperatorMatchingService';

export const QUICK_OPERATING_COUNTRIES = [
  'Uganda',
  'Kenya',
  'Tanzania',
  'Rwanda',
  'South Africa',
] as const;

export function formatCountryDisplay(raw?: string | null): string {
  const normalized = normalizeCountryName(raw);
  if (!normalized) return '';
  return normalized.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function extractCountryFromTrip(trip: any): string {
  if (!trip) return '';
  const candidates = [
    trip.destinationAirport?.country,
    trip.destinationAirport?.countryCode,
    trip.destinationCountry,
    inferCountryFromText(trip.to),
    inferCountryFromText(trip.destination),
    inferCountryFromText(trip.title),
  ];
  for (const c of candidates) {
    const formatted = formatCountryDisplay(c);
    if (formatted) return formatted;
  }
  return '';
}

export async function detectTravelerCountry(options: {
  trip?: any;
  userCountry?: string | null;
}): Promise<string> {
  const fromTrip = extractCountryFromTrip(options.trip);
  if (fromTrip) return fromTrip;

  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status === 'granted') {
      const pos =
        (await Location.getLastKnownPositionAsync()) ||
        (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }));
      if (pos?.coords) {
        const places = await Location.reverseGeocodeAsync({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
        const detected = places[0]?.country || places[0]?.isoCountryCode;
        const formatted = formatCountryDisplay(detected);
        if (formatted) return formatted;
      }
    }
  } catch {
    // Non-fatal: fall through to profile country
  }

  return formatCountryDisplay(options.userCountry);
}
