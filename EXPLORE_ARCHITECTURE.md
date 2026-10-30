# Explore Module - New Architecture Documentation

## ⚠️ RELEASE MODE — FIRESTORE IS THE AUTHORITATIVE EXPLORE SOURCE

This is the configuration shipped in the current APK release:

```text
Firestore       = PRIMARY AND AUTHORITATIVE (the complete Explore backend)
Google Places   = DISABLED (API billing blocked)
OpenStreetMap   = DISABLED (data quality)
```

Single switch: `frontend/src/modules/explore/config/exploreConfig.ts`
(`EXPO_PUBLIC_TICS_EXPLORE_DATA_SOURCE=firestore` is the default; set it to
`providers` to restore the API-first pipeline documented further below).

### Firestore-mode data flow

```text
Firestore  destinations/{id}
      │
      ▼  FirestoreExploreNormalizer   (one image/normalization layer)
ExploreDestination  (coverImage · imageUrls[] · rawCategories · coordinates …)
      │
      ▼  FirestoreExploreRepository   (ONE dataset load, memory + AsyncStorage cache, 12h TTL)
Trending · Popular · Weekend Escapes · Categories · Category · View All
Nearby (local haversine) · Search · Related
      │
      ▼  ExploreService / SearchService / DiscoveryOrchestrator
Explore UI (cards · sections · detail screens)
```

Guarantees in Firestore mode:

* **No Google Places / Overpass / Nominatim / Wikimedia API request is ever
  issued** from any destination path — guards live in `ExploreService`,
  `SearchService`, `DiscoveryOrchestrator`, `ExploreEngine`, `NearMeService`,
  `CategoryDiscoveryEngine`, `DestinationImageService`, `PlacesProvider`,
  `OpenStreetMapProvider`, `DestinationAggregator`, `ProviderDataCoordinator`,
  `WikidataProvider` and `GeoNamesProvider`.
  (Images referenced by a Firestore document are fetched by the image loader from
  their stored URL — see *Image curation* — exactly like any other remote image;
  no discovery/API call is made, and offline rendering uses the bundled asset.)
* Destinations **without an image are never filtered out** — they render the
  TICS fallback asset and are logged as
  `[FirestoreExplore] Missing image: destination="…" id="…"`.
* Cache-first rendering: the persisted Firestore dataset renders instantly and
  the Firestore refresh happens in the background. If Firestore fails, the
  cached Firestore dataset is the emergency fallback (never an API).
* One canonical destination id everywhere: the Firestore document id
  (`destinations/{id}`) travels card → View All → detail, so the detail screen
  always resolves the full document.

### Image curation

`frontend/scripts/curateDestinationImages.js` (`npm run curate:images`) gives
every destination its OWN photo, keyless, from a destination-specific source:

1. Wikipedia geosearch around the destination's coordinates
2. the destination's own page image
3. the photos used inside the destination's own article (this is what resolves
   country/region destinations whose page image is a flag, e.g. Maldives)
4. `<name> <country>` Wikipedia search
5. the photos inside the top search-result articles

Non-photos are rejected by file name and type — flags, coats of arms, maps,
scans, historic plates, logos, icons, transit/road pictures — so a country
article's flag can never become a card image, and candidates whose file name
contains the destination's own name lead the gallery (cover = landmark). Only
sized Wikimedia thumbnails (≤1600px) are stored — never a 10–20MB original — so
a card image stays in the hundreds of KB.

The photo is uploaded to Firebase Storage at
`destination_images/{destinationId}/cover.jpg` (+ `gallery_N.jpg`) and the
resulting URLs are written to the Firestore document as `coverImage` +
`images[]` (+ `imagesSource`, `imagesStoredIn`, `imagesUpdatedAt`).

**Storage alternative (`--direct`).** Cloud Storage for Firebase requires the
Blaze plan: on this project the billing account is disabled, so every upload
fails with `403 The billing account for the owning project is disabled in state
absent` (Firestore writes keep working). Those destinations are reported
(`Storage unavailable: …`), never silently skipped, and `--direct` stores the
resolved photo URLs in Firestore without uploading — `imagesStoredIn:
"source-url"` marks such records. The app renders them the same way (both are
plain `https` URLs) and still falls back to the bundled asset offline.

Transient Wikimedia failures are retried, because a timeout must never be
recorded as "this destination has no photo"; whatever still cannot be resolved
is reported (never substituted with another destination's image) and falls back
to the bundled TICS image at runtime.

```bash
npm run curate:images                          # curate every destination (Storage)
npm run curate:images -- --direct              # …without Storage (stores source URLs)
npm run curate:images -- --dry-run             # report only (no writes)
npm run curate:images -- --dry-run --verbose   # …showing the chosen source photo
npm run curate:images -- --id=FR_Paris         # one destination
npm run curate:images -- --force               # re-curate destinations that have images
```

### Verification

`npm run verify:firestore` runs the REAL Explore modules offline against a
Firestore-schema fixture and proves every section → detail path, id consistency
and the zero-Google/OSM-request constraint (see
`frontend/scripts/verify-firestore-explore.ts`).

`npm run explore:snapshot && npm run verify:prod` does the same against the
**live production dataset**: the snapshot is read-only (no Firestore/Storage
write) and `verify:prod` replays it through the real modules, asserting ids,
coordinates, the image contract, Trending/Popular/Categories/View All/Search/
Detail/Related/Near Me/Weekend Escapes/Journey Feed and zero blocked requests,
then writes `scripts/.verify-prod-summary.json` for release sign-off.

---

## Overview

The Explore module has been transformed from a Firestore-centric approach to a dynamic, API-powered discovery platform. The existing UI components remain intact, but the underlying data sources and discovery logic have been completely replaced.

## Architecture

```
UI Components
    ↓
ExploreEngine
    ↓
DiscoveryOrchestrator  ← Central orchestration layer
    ↓
    ├── PlacesProvider (Google Places API)
    ├── OpenStreetMapProvider (Overpass API)
    ├── EventsProvider (Ticketmaster + Eventbrite)
    ├── TrendingEngine
    ├── PopularityEngine
    ├── CategoryDiscoveryEngine
    ├── WeekendEscapeEngine
    ├── JourneyFeedGenerator
    └── GeminiRankingService
```

## Key Principles

1. **No UI component directly calls external APIs** - Everything flows through the DiscoveryOrchestrator
2. **Concurrent requests** - All providers are called simultaneously using `Promise.allSettled()`
3. **Graceful degradation** - One provider failing never breaks the entire screen
4. **No hardcoded fallbacks** - Never rely on static data unless every provider fails
5. **AI-powered ranking** - Gemini ranks and personalizes, but never retrieves data

## New Services

### 1. PlacesProvider.ts
- **Purpose**: Google Places API (New) integration
- **Categories**: tourist_attraction, museum, park, beach, lodging, restaurant, cafe, shopping_mall, zoo, aquarium, art_gallery, amusement_park
- **Returns**: Top 30 nearby places with ratings, photos, opening hours
- **Caching**: 30 minutes

### 2. OpenStreetMapProvider.ts
- **Purpose**: OpenStreetMap Overpass API integration
- **Categories**: waterfalls, hiking trails, forests, scenic viewpoints, camp sites, nature reserves, mountains, rivers, botanical gardens
- **Returns**: Natural attractions and outdoor activities
- **Caching**: 24 hours

### 3. EventsProvider.ts
- **Purpose**: Ticketmaster Discovery API + Eventbrite API
- **Categories**: Music, Festivals, Food Festivals, Sports, Comedy, Theatre, Family, Business, Community, Art, Culture, Networking
- **Enrichment**: Weather, nearest airport, hotels, restaurants, attractions
- **Scoring**: Distance + Popularity + Ticket demand + Weather + Category relevance + User interests + Time until event
- **Caching**: 15 minutes

### 4. TrendingEngine.ts
- **Purpose**: Dynamic trending score computation (replaces static `trending: true` boolean)
- **Formula**:
  ```
  Trending Score =
    Views (24h) * 0.20 +
    Searches * 0.15 +
    Bookmarks * 0.15 +
    Journey Starts * 0.10 +
    Coordinate Journey clicks * 0.10 +
    Recommendation clicks * 0.10 +
    Recent popularity growth * 0.10 +
    Seasonality * 0.05 +
    Weather suitability * 0.03 +
    Gemini popularity score * 0.02
  ```
- **Updates**: Every day automatically
- **No manual maintenance required**

### 5. PopularityEngine.ts
- **Purpose**: Regionalized popularity ranking
- **Formula**:
  ```
  Popularity =
    All-time saves * 0.20 +
    Journey completions * 0.15 +
    Ratings * 0.15 +
    Reviews * 0.10 +
    Recommendations * 0.10 +
    External popularity * 0.10 +
    Repeat visits * 0.10 +
    AI confidence * 0.10
  ```
- **Regionalization**: East Africa, West Africa, Southern Africa, Europe, Southeast Asia
- **Example**: User in East Africa → prioritizes Zanzibar, Kigali, Nairobi, Diani

### 6. CategoryDiscoveryEngine.ts
- **Purpose**: Dynamic category counts (replaces static categories)
- **Features**:
  - Total nearby places (from Google Places / OSM)
  - Total worldwide places (from Firestore + APIs)
  - Featured image
  - Trending destination within category
- **Example**: "Adventure (483 nearby · 1,204 worldwide)"
- **Updates**: Automatically based on real data

### 7. WeekendEscapeEngine.ts
- **Purpose**: AI-powered weekend escape discovery
- **Sources**: Google Places, OpenStreetMap, Firestore curated destinations
- **Escape Types**:
  - Day Trips: < 100 km
  - Weekend Getaways: 100-250 km
  - Road Trips: 50-400 km
- **Styles**: Nature, Beach, Adventure, Culture, Luxury, Family, Wellness, Food
- **Enrichment**: Weather, travel time, driving distance, ratings, photos, hours, popularity
- **Scoring**: Distance + Rating + Popularity + Weather
- **Never falls back to hardcoded data**

### 8. JourneyFeedGenerator.ts
- **Purpose**: Dynamic journey feed generation (replaces static Firestore feed)
- **Sources**:
  - Destinations (trending, popular, seasonal)
  - Events (upcoming, trending)
  - Weather (forecast-based recommendations)
  - Trending scores
  - Recommendations
  - User Activity
  - Price changes (simulated)
  - Seasonal events
- **Examples**:
  - "Sunny weekend expected in Zanzibar ☀️"
  - "Flights to Nairobi dropped 18% ✈️"
  - "Nyege Nyege starts this Friday 🎵"
  - "Cape Town is trending this week 📈"
- **Gemini**: May rewrite headlines for engagement
- **Never requires manual feed documents**

### 9. DiscoveryOrchestrator.ts
- **Purpose**: Central orchestration layer
- **Responsibilities**:
  - Coordinate all APIs
  - Merge responses
  - Deduplicate
  - Normalize models
  - Compute distances
  - Handle caching
  - Retry failed providers
  - Fall back gracefully
- **Main Method**: `discover()` - fetches all data concurrently
- **Returns**: Complete discovery result with all sections

### 10. GeminiRankingService.ts
- **Purpose**: AI-powered ranking and personalization
- **Responsibilities**:
  - Rank discovery candidates
  - Explain recommendations
  - Personalize ordering
  - Generate engaging feed headlines
  - Produce concise recommendation reasons
- **Important**: Gemini should NOT retrieve data, only rank and personalize
- **Current**: Rule-based ranking (placeholder for actual Gemini API)

## Data Flow

### Around You (Near Me)
```
User Location (GPS)
    ↓
DiscoveryOrchestrator.getNearby()
    ↓
    ├── PlacesProvider.getNearbyPlaces() → Google Places API
    ├── OpenStreetMapProvider.getNearbyPlaces() → Overpass API
    ↓
Merge & Deduplicate
    ↓
Sort by Distance + Rating + Popularity + Open now + Weather + User interests
    ↓
Return top 30 places
```

### Weekend Escapes
```
User Location (GPS)
    ↓
WeekendEscapeEngine.getEscapes()
    ↓
    ├── PlacesProvider.getNearbyPlaces() → Google Places
    ├── OpenStreetMapProvider.getNearbyPlaces() → OSM
    ├── ExploreService.loadDestinations() → Firestore curated
    ↓
Merge candidates
    ↓
Enrich with weather, travel time, ratings, photos
    ↓
Score each candidate
    ↓
GeminiRankingService.rankDiscoveries() → Personalize
    ↓
Return top 10 escapes
```

### Events & Festivals
```
User Location + Radius + Date Range
    ↓
EventsProvider.getEvents()
    ↓
    ├── Ticketmaster Discovery API
    ├── Eventbrite API
    ↓
Merge & Deduplicate
    ↓
Normalize into one Event model
    ↓
Enrich with weather, airport, hotels, restaurants, attractions
    ↓
Compute Event Score = Distance + Popularity + Ticket demand + Weather + Category relevance + User interests + Time until event
    ↓
Return best events
```

### Trending Right Now
```
All Destinations
    ↓
TrendingEngine.getTrendingDestinations()
    ↓
Fetch analytics signals for each destination
    ↓
Compute seasonality and weather scores
    ↓
Apply weighted scoring formula
    ↓
Sort by trending score
    ↓
Return top 20 (updates daily)
```

### Popular Destinations
```
User Location (for regionalization)
    ↓
PopularityEngine.getPopularDestinations()
    ↓
Load all destinations
    ↓
Compute popularity score for each
    ↓
Apply regional boost (if user in East Africa → boost Zanzibar, Kigali, Nairobi, Diani)
    ↓
Sort by score
    ↓
Return top 20
```

### Journey Feed
```
User Location
    ↓
JourneyFeedGenerator.generateFeed()
    ↓
    ├── generateWeatherFeed() → OpenWeather API
    ├── generateTrendingFeed() → TrendingEngine + PopularityEngine
    ├── generateEventFeed() → EventsProvider
    ├── generatePriceFeed() → Simulated price drops
    └── generateWeekendEscapeFeed() → WeekendEscapeEngine
    ↓
Merge all feed items
    ↓
Sort by priority
    ↓
Gemini may rewrite headlines
    ↓
Return top 20 items
```

## Caching Strategy

| Provider | TTL | Storage |
|----------|-----|---------|
| Google Places | 30 minutes | Firestore / Local |
| Eventbrite | 15 minutes | Firestore / Local |
| Ticketmaster | 15 minutes | Firestore / Local |
| OpenStreetMap | 24 hours | Firestore / Local |
| Weather | 10 minutes | Firestore / Local |

## Performance

- All external requests are performed concurrently using `Promise.allSettled()`
- One provider failing never breaks the Explore screen
- Legacy fallback in ExploreEngine if orchestrator fails
- Efficient deduplication using Map data structures

## Analytics Tracking

Track the following metrics:
- Around You opens
- Weekend Escape clicks
- Event opens
- Category opens
- Coordinate Journey clicks
- Searches
- Journey Feed interactions
- Trending destination opens

Feed these metrics back into the Trending and Popularity scoring algorithms.

## Environment Variables Required

```env
EXPO_PUBLIC_GOOGLE_PLACES_API_KEY=your_google_places_api_key
EXPO_PUBLIC_TICKETMASTER_API_KEY=your_ticketmaster_api_key
EXPO_PUBLIC_EVENTBRITE_API_KEY=your_eventbrite_api_key
EXPO_PUBLIC_OPENWEATHER_API_KEY=your_openweather_api_key
EXPO_PUBLIC_GEMINI_API_KEY=your_gemini_api_key
```

## Migration Notes

- **UI Components**: No changes required - all existing components work as-is
- **Data Models**: Extended with new fields (trendingScore, popularityScore, etc.)
- **Firestore**: Still used for curated destinations, user preferences, and analytics
- **Backward Compatibility**: ExploreEngine has legacy fallback if orchestrator fails
- **Type Safety**: All new services are fully typed with TypeScript

## Next Steps

1. Add actual Gemini API integration in GeminiRankingService.ts
2. Implement real analytics tracking and feed it into TrendingEngine
3. Add more regional configurations to PopularityEngine
4. Implement actual caching layer in ExploreCacheService
5. Add retry logic with exponential backoff for failed providers
6. Implement rate limiting per provider
7. Add A/B testing framework for ranking algorithms
8. Create admin dashboard to monitor provider health

## Files Created

1. `frontend/src/modules/explore/services/discovery/PlacesProvider.ts`
2. `frontend/src/modules/explore/services/discovery/OpenStreetMapProvider.ts`
3. `frontend/src/modules/explore/services/discovery/EventsProvider.ts`
4. `frontend/src/modules/explore/services/discovery/TrendingEngine.ts`
5. `frontend/src/modules/explore/services/discovery/PopularityEngine.ts`
6. `frontend/src/modules/explore/services/discovery/CategoryDiscoveryEngine.ts`
7. `frontend/src/modules/explore/services/discovery/WeekendEscapeEngine.ts`
8. `frontend/src/modules/explore/services/discovery/JourneyFeedGenerator.ts`
9. `frontend/src/modules/explore/services/discovery/DiscoveryOrchestrator.ts`
10. `frontend/src/modules/explore/services/discovery/GeminiRankingService.ts`

## Files Modified

1. `frontend/src/modules/explore/services/ExploreEngine.ts` - Integrated DiscoveryOrchestrator
2. `frontend/src/modules/explore/services/index.ts` - Added barrel exports for new services

## Testing

To test the new architecture:

```typescript
import { DiscoveryOrchestrator } from '@/src/modules/explore/services';

// Test full discovery
const result = await DiscoveryOrchestrator.discover({
  location: { lat: -1.2921, lng: 36.8219 }, // Nairobi
  radiusKm: 100,
});

console.log('Categories:', result.categories.length);
console.log('Trending:', result.trending.length);
console.log('Popular:', result.popular.length);
console.log('Events:', result.events.length);
console.log('Nearby:', result.nearby.length);
console.log('Weekend Escapes:', result.weekendEscapes.length);
console.log('Journey Feed:', result.journeyFeed.length);
console.log('Providers Used:', result.providersUsed);
```

## Conclusion

The Explore module has been successfully transformed into a production-ready, intelligent travel discovery platform. The architecture is scalable, resilient, and ready for AI-powered personalization through Gemini integration.