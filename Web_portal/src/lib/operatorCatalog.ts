/**
 * Canonical operator service catalog & operating country helpers shared by
 * Web Portal registration and profile management.
 * Keys match `frontend/src/firebase/travelRequestTypes.ts` (`TRIP_SERVICES`).
 */

export const OPERATOR_SERVICES = [
  { key: 'transport', label: 'Transport & Fleet', hint: 'Chauffeur, private cars, vans' },
  { key: 'airport_transfer', label: 'Airport Transfers', hint: 'Meet & greet pickups / drop-offs' },
  { key: 'accommodation', label: 'Accommodation', hint: 'Lodges, hotels & stays' },
  { key: 'tour_guide', label: 'Tour Guiding', hint: 'Licensed local & safari guides' },
  { key: 'activities', label: 'Activities & Excursions', hint: 'Safaris, treks, day experiences' },
  { key: 'full_package', label: 'Complete Travel Package', hint: 'End-to-end itinerary management' },
] as const;

export type OperatorServiceKey = (typeof OPERATOR_SERVICES)[number]['key'];

export const COMMON_OPERATING_COUNTRIES = [
  'Uganda',
  'Kenya',
  'Tanzania',
  'Rwanda',
  'South Africa',
  'Ethiopia',
  'Egypt',
  'Morocco',
  'United Arab Emirates',
  'United Kingdom',
  'United States',
] as const;

export function normalizeCountryList(primaryCountry: string, countries: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [primaryCountry, ...countries]) {
    const cleaned = String(raw || '').trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}
