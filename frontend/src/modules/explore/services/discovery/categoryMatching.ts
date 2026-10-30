/**
 * categoryMatching.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Shared category vocabulary + matching used by:
 *   • CategoryDiscoveryEngine      (dynamic category counts)
 *   • CategoryScreen / View All    (category filtering)
 *   • FirestoreExploreRepository   (Firestore-only category results + counts)
 *
 * Extracted from CategoryDiscoveryEngine so the Firestore repository can use the
 * EXACT same category semantics without importing a Firebase-backed module.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/**
 * Keyword map from category slug → vocabulary.
 *
 * Two vocabularies are matched:
 *   • dynamic place vocabulary (`type` / `travelCategory` / `tags`) — the OSM
 *     and Google place types ("museum", "beach", "national_park", …)
 *   • the Firestore `destinations.travelCategories` editorial vocabulary the
 *     curated dataset actually stores ("culture", "history", "food", "safari",
 *     "luxury", "spa", "desert", …)
 *
 * Both MUST be listed here: without the editorial terms a Firestore-only
 * category screen (e.g. "Wildlife", "Historical", "Luxury") would filter the
 * dataset down to nothing even though matching destinations exist.
 */
export const CATEGORY_OSM_KEYWORDS: Record<string, string[]> = {
  beach: ['beach', 'island', 'coast', 'shore', 'lagoon', 'resort'],
  nature: ['nature', 'park', 'forest', 'waterfall', 'lake', 'mountain', 'viewpoint', 'island', 'nature_reserve', 'national_park', 'parks & outdoors', 'peak', 'river', 'outdoor', 'glacier', 'volcano'],
  cultural: ['culture', 'museum', 'art_gallery', 'artwork', 'castle', 'monument', 'historic_site', 'archaeological_site', 'place_of_worship', 'art', 'gallery', 'theatre', 'music', 'festival', 'photography', 'heritage'],
  historical: ['historic', 'history', 'monument', 'castle', 'ruins', 'memorial', 'fort', 'archaeological_site', 'historic_site', 'heritage'],
  food: ['food', 'restaurant', 'cafe', 'bar', 'fast_food', 'bakery', 'pub', 'ice_cream', 'culinary', 'cuisine', 'wine', 'dining'],
  adventure: ['adventure', 'theme_park', 'amusement_park', 'hiking', 'climbing', 'water_park', 'entertainment', 'diving', 'snorkeling', 'surf', 'surfing', 'trekking', 'desert', 'zip_line', 'rafting'],
  wildlife: ['wildlife', 'zoo', 'aquarium', 'safari', 'animal', 'game_reserve', 'national_park', 'birdwatching'],
  city: ['attraction', 'city', 'town', 'square', 'pedestrian', 'shopping', 'market', 'night_club', 'movie_theater', 'cinema', 'fountain', 'mall', 'business', 'modern', 'skyline', 'technology'],
  luxury: ['accommodation', 'lodging', 'hotel', 'spa', 'guest_house', 'resort', 'luxury', 'premium', 'fine_dining'],
  family: ['family', 'kids', 'zoo', 'aquarium', 'theme_park', 'amusement_park', 'playground', 'park', 'museum'],
  wellness: ['wellness', 'spa', 'fitness', 'sports_centre', 'hot_spring', 'sauna', 'yoga', 'retreat', 'meditation'],
  romantic: ['romantic', 'honeymoon', 'couple', 'sunset', 'cruise', 'art'],
  shopping: ['shopping', 'market', 'mall', 'bazaar', 'souvenir', 'boutique'],
  nightlife: ['nightlife', 'bar', 'club', 'night_club', 'pub', 'live_music'],
  diving: ['diving', 'snorkeling', 'reef', 'scuba'],
  outdoor: ['outdoor', 'hiking', 'trail', 'camping', 'trekking', 'safari'],
};

/**
 * Check whether a haystack (name/type/travelCategory/tags/categories joined)
 * belongs to a category. Falls back to simple stem matching for unknown slugs.
 */
export function categoryMatchesKeywords(slug: string, haystack: string): boolean {
  const text = (haystack || '').toLowerCase();
  if (!text) return false;
  const keywords = CATEGORY_OSM_KEYWORDS[slug];
  if (keywords && keywords.length > 0) {
    if (keywords.some((k) => text.includes(k))) return true;
  }
  // Fallback: stem-based matching for categories without a keyword map.
  const stems = slug
    .toLowerCase()
    .split(/[-_\s]+/)
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
    .filter(Boolean);
  return stems.some((s) => text.includes(s) || text.includes(s + 's') || text.includes(s + 'e'));
}

/**
 * Build the matching haystack for a Firestore destination record.
 * The Firestore `destinations` schema stores editorial categories in
 * `travelCategories` (and sometimes `categories` / `category`).
 */
export function buildCategoryHaystack(place: Record<string, any>): string {
  return [
    place?.name,
    place?.type,
    place?.travelCategory,
    place?.primaryCategory,
    place?.region,
    place?.country,
    place?.city,
    ...(Array.isArray(place?.travelCategories) ? place.travelCategories : []),
    ...(Array.isArray(place?.categories) ? place.categories : []),
    ...(Array.isArray(place?.rawCategories) ? place.rawCategories : []),
    ...(Array.isArray(place?.tags) ? place.tags : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/**
 * SINGLE category-membership predicate.
 *
 * Every place that answers "does this destination belong to this category?"
 * MUST use this function, so the Categories grid, the Category screen, its
 * View All screen and the destination counts can never disagree:
 *
 *   • FirestoreExploreRepository.getDestinationsByCategory / getCategoryCounts
 *   • ExploreService.loadDestinationsByCategory (Firestore mode)
 *   • CategoryScreen (cached + Firestore results)
 *
 * Matching order:
 *   1. keyword vocabulary (CATEGORY_OSM_KEYWORDS, with stem fallback)
 *   2. exact / prefix editorial category name ("Beaches" → "beaches")
 */
export function matchesCategorySlug(
  destination: Record<string, any>,
  category: string
): boolean {
  if (!category) return false;
  const slug = String(category).toLowerCase().trim();
  if (!slug) return false;
  if (slug === 'all' || slug === 'all destinations' || slug === 'everything') return true;

  if (categoryMatchesKeywords(slug, buildCategoryHaystack(destination))) return true;

  const normalized = slug.replace(/-/g, ' ');
  const declared: string[] = [
    ...(Array.isArray(destination?.categories) ? destination.categories : []),
    ...(Array.isArray(destination?.rawCategories) ? destination.rawCategories : []),
    ...(Array.isArray(destination?.travelCategories) ? destination.travelCategories : []),
    ...(typeof destination?.primaryCategory === 'string' ? [destination.primaryCategory] : []),
    ...(typeof destination?.travelCategory === 'string' ? [destination.travelCategory] : []),
    ...(typeof destination?.category === 'string' ? [destination.category] : []),
  ]
    .map((c) => String(c ?? '').toLowerCase().trim())
    .filter(Boolean);

  return declared.some(
    (c) =>
      c === normalized ||
      c === slug ||
      c.replace(/\s+/g, '-') === slug ||
      c.startsWith(normalized)
  );
}
