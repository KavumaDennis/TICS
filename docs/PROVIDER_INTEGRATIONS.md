# TICS — External Provider Integrations Inventory

> **Document Status:** Living Engineering Document — Post-Remediation Verified Inventory (Phases 3–6 Local Implementation Complete)  
> **Last Verified Against Repository:** 2026-11-19  
> **Verification Rule:** Operational status reflects verified code configuration, unit/build checks, and Firebase Emulator test execution. Live third-party HTTP APIs (AviationStack, OpenWeather, Gemini, Google Maps, Pexels, Ticketmaster, REST Countries) were **not** externally probed from the sandbox and remain `Externally Unverified` until tested with valid non-production keys. **Nothing has been deployed to production.**

---

## 1. Status Classification Summary

| # | Provider | Classification | Execution Layer | Post-Remediation Status & Remaining Risk |
|---|---|---|---|---|
| 1 | **Firebase (Auth, Firestore, Functions, RTDB, Storage, FCM)** | **Implemented, Hardened & Emulator-Tested** *(Not yet deployed)* | Mobile + Web + Backend | Hardened `firestore.rules`, `database.rules.json`, `storage.rules` (100/100 Firestore rules, 21/21 Recovery E2E, 24/24 RTDB/Storage emulator tests passing); custom claims onboarding (`operatorAuth.ts`); fixed `assignmentNotifications.ts`; added 7 composite indexes + `emulators.storage`; wired `VITE_USE_EMULATORS`. **Pending owner action:** `git rm --cached Web_portal/.env` + key rotation + explicit deployment approval. |
| 2 | **AviationStack** | **Hardened in Code / Externally Unverified** | Cloud Functions (`index.ts`, `domain/flightNormalizer.ts`) | Uses HTTPS by default with explicit code `105` (HTTPS plan restriction) detection & configurable fallback; bound `AVIATIONSTACK_API_KEY` on all monitoring functions including `syncTripOnUpdate`; 10-state normalization, adaptive polling, material change detection (unit-tested in `domain.test.mjs`). Live HTTP API not probed. |
| 3 | **OpenWeatherMap** | **Hardened in Backend / Externally Unverified** | Cloud Functions + legacy mobile helpers | Bound `OPENWEATHER_API_KEY` on `destinationRecommendations` & `syncTripOnUpdate`; unified 5-tier risk scoring (`domain/riskAssessment.ts`, unit-tested); fixed Hermes `AbortSignal.timeout()` in `JourneyFeedGenerator.ts`. Remaining client `EXPO_PUBLIC_OPENWEATHER_API_KEY` calls should be rotated and migrated behind backend proxies when ready. |
| 4 | **Google Gemini AI** | **Hardened in Backend / Externally Unverified** | Cloud Functions (`assistantChat`, `exploreDiscoverAI`, `aiInsights`, `destinationRecommendations`, `operatorTripBriefing`) | Bound `GEMINI_API_KEY` on all monitoring & AI functions; removed client `EXPO_PUBLIC_GEMINI_API_KEY` & deprecated `gemini-pro` from `GeminiService.ts`; separated stateless `exploreDiscoverAI` from conversational `assistantChat`; fixed HTTP 429 fallback to `gemini-2.5-flash-lite`; parallelized `destinationRecommendations` insights; replaced Web Portal fake "Ask AI" with `operatorTripBriefing`. Live API not probed. |
| 5 | **Google Maps & Directions API** | **Implemented but unverified** | Mobile (`app.config.ts`, `DirectionsService.ts`) | Native key injected at build time; direct client REST to `directions/json` (driving only, no traffic); no server-side caching; billing/key restrictions unverified. |
| 6 | **Google Places API** | **Billing-blocked / Disabled** | Mobile Explore (`exploreConfig.ts:92-95`) | Explicitly disabled in default `firestore` mode (`googlePlacesEnabled: false`); legacy v1 endpoints contain query param bugs (`includedTypes`, `components=country:${types}`). |
| 7 | **Pexels API** | **Configured but degraded** | Mobile (`PexelsService.ts`) + Cloud Functions (`destinationRecommendations.ts:346`) | Client exposes `EXPO_PUBLIC_PEXELS_API_KEY`; backend reads frontend env var name `EXPO_PUBLIC_PEXELS_API_KEY` (not a bound Firebase secret); zero fetch timeouts. |
| 8 | **Ticketmaster Discovery API** | **Implemented but unverified** | Mobile Explore (`EventsProvider.ts`) | Runs live **even in default Firestore mode**; client exposes `EXPO_PUBLIC_TICKETMASTER_API_KEY`; no response cache (despite docs claiming 15m TTL); hardcoded fallback rating/popularity. |
| 9 | **REST Countries API v5** | **Implemented but unverified** | Mobile (`DestinationInsightsService.ts:42-65`) | Client exposes `EXPO_PUBLIC_RESTCOUNTRIES_API_KEY` as `Bearer` token; zero timeout; zero caching. |
| 10 | **OpenStreetMap (Overpass, Nominatim, Leaflet Tiles)** | **Partially operational / Disabled in Explore** | Web Portal (Leaflet tiles) + Mobile Explore (disabled) | OSM tiles active on Web Portal Leaflet maps (`LiveMapPage`, `TravelerDetailPage`); Overpass/Nominatim disabled in default Explore `firestore` mode (`openStreetMapEnabled: false`). |
| 11 | **GeoNames / Wikidata / Wikimedia / Openverse** | **Disabled (Providers-mode only)** | Mobile Explore (`providers/`, `DestinationImageService.ts`) | All guarded off when `dataSource === 'firestore'` and `remoteImageEnrichmentEnabled === false`. |
| 12 | **Eventbrite** | **Not implemented** | Referenced only in `EXPLORE_ARCHITECTURE.md`, `EventsProvider.ts:40`, `frontend/.env` | No HTTP client or integration code exists. |
| 13 | **IQAir (Air Quality / Environmental)** | **Not implemented** | None (0 matches across entire repo) | Proposed integration only; evaluated in Section 3 below. |

---

## 2. Detailed Provider Inventory

### 2.1 Firebase Platform
- **Existing Implementation:**
  - Mobile: `frontend/src/firebase/firebaseApp.ts` (`firebase@^12.2.0`), `callables.ts`, `collections.ts`, `PresenceService.ts`, `LiveLocationService.ts`, `usePushNotifications.ts`.
  - Web Portal: `Web_portal/src/lib/firebase.ts` (`firebase@^11.0.0`), `authStore.ts`, `GalleryManager.tsx`, `livePresence.ts`.
  - Backend: `firebase/functions/src/*.ts` (`firebase-admin@^13.5.0`, `firebase-functions@^6.4.0`, Node 20), `firestore.rules`, `database.rules.json`, `storage.rules`, `firestore.indexes.json`.
- **Configuration & Credentials:** `EXPO_PUBLIC_FIREBASE_*` (mobile), `VITE_FIREBASE_*` (web — **`Web_portal/.env` is tracked in git**), `google-services.json` (duplicated at root and `frontend/`), `frontend/serviceAccountKey.json` & `Web_portal/scripts/service-account.json` (untracked on disk).
- **Known Limitations:** `firebase.json` lacks `emulators.storage`; `Web_portal/src/lib/firebase.ts` ignores `VITE_USE_EMULATORS`; no App Check; no region pinning (defaults to `us-central1`).

### 2.2 AviationStack
- **Existing Implementation:** `firebase/functions/src/index.ts:421-546` (`writeFlightMonitoringForTrip`), invoked by `monitorTrips`, `seedTripArtifactsOnCreate`, `syncTripOnUpdate`, `refreshTripMonitoring`.
- **Service Responsibilities:** Fetch live flight status, departure/arrival gate & terminal, delay minutes, actual times, and cancellation status for trips with `flightNumber`.
- **Configuration & Credential Handling:** Firebase secret `AVIATIONSTACK_API_KEY` (`defineSecret`). **Defect:** Omitted from `syncTripOnUpdate` (`index.ts:711`).
- **API Capabilities & Protocol:** Calls `http://api.aviationstack.com/v1/flights?access_key=...&flight_iata=...` — **uses plaintext `http://`** (free-tier AviationStack restricts HTTPS, exposing the API key in transit; paid plan or documented transport constraint must be verified).
- **Quotas & Billing:** Free tier is severely limited (100 req/month, HTTP-only, no historical/advanced endpoints); paid tiers start at 10,000 req/month with HTTPS. Running `monitorTrips` every 15 minutes across all trips within 48h pre-departure to 24h post-arrival (~288 calls/trip!) will rapidly exhaust free/low tiers without adaptive polling (e.g., 6h >24h out, 60m 6–24h out, 15m <6h out, 0 after landed/cancelled).
- **Response Model, Error Handling & Caching:** Parses only `flight_status`, `departure.{gate,terminal,delay,actual}`, `arrival.{gate,terminal,delay,actual}` — drops `airline`, `estimated` times, `scheduled` times, `baggage`, `live` telemetry, and original raw status. No HTTP timeout, no retry/backoff, no 429/quota error classification, no per-flight cache/deduplication across travelers on the same flight.

### 2.3 OpenWeatherMap
- **Existing Implementation:**
  - Backend: `firebase/functions/src/index.ts:254-379` (`writeWeatherForTrip` — current weather only) and `destinationRecommendations.ts:311-328` (up to 25 concurrent destination weather fetches).
  - Mobile Client (direct): `DestinationInsightsService.ts:9,125-127`, `RecommendationEngine.ts:145-150` (dead), `DiscoveryContextBuilder.ts:409-428` (active even in Firestore mode).
- **Configuration & Credential Handling:** Backend secret `OPENWEATHER_API_KEY` (missing from `syncTripOnUpdate` and `destinationRecommendations`); client exposes `EXPO_PUBLIC_OPENWEATHER_API_KEY` (hardcoded fallback `'YOUR_OPENWEATHER_API_KEY'` in `DestinationInsightsService.ts:9`).
- **Capabilities & Gaps:** Only calls `/data/2.5/weather` (current observations). Never calls `/data/2.5/forecast` or One Call 3.0 despite `WeatherDoc.forecast` existing in `index.ts:120` and `weatherStore.ts:18`. Only checks destination weather, ignoring `weatherLocationFrom`.
- **Quotas, Caching & Timeouts:** Free tier allows 60 calls/min, 1,000,000/month. Zero caching in `DestinationInsightsService` and `DiscoveryContextBuilder`; zero fetch timeouts in backend or `DestinationInsightsService`; `JourneyFeedGenerator:62` & `WeekendEscapeEngine:79` use `AbortSignal.timeout()` which throws in React Native Hermes.

### 2.4 Google Gemini AI
- **Existing Implementation:**
  - Backend: `index.ts:1111-1290` (`assistantChat` — `gemini-2.5-flash` + `gemini-2.5-flash-lite`), `aiInsights.ts:80-121` (trip monitoring alerts/recs), `destinationRecommendations.ts:442-565` (ranking + 10 sequential insights).
  - Mobile Client (direct fallback): `frontend/src/modules/explore/services/ai/GeminiService.ts:37-58,82-124`.
- **Configuration & Credential Handling:** Backend secret `GEMINI_API_KEY` (missing from `monitorTrips`, `seedTripArtifactsOnCreate`, `refreshTripMonitoring`, `syncTripOnUpdate`; declared unused on `generateShareUpdate`). Client bundles `EXPO_PUBLIC_GEMINI_API_KEY`.
- **Critical Defects:**
  - Client `GeminiService.ts:89` calls deprecated `v1beta/models/gemini-pro:generateContent` whenever `assistantChat` fails (which happens routinely due to `assistantChat`'s 2,000-char limit!).
  - `assistantChat` (`index.ts:1242`) breaks out of the model loop on HTTP 429 instead of falling back to `gemini-2.5-flash-lite`.
  - Zero per-user rate limiting, token budgeting, or usage telemetry.
  - `destinationRecommendations.ts:717-725` runs 10 sequential Gemini requests in a `for` loop (high latency / timeout risk).

### 2.5 Google Maps & Directions API
- **Existing Implementation:**
  - Native Map SDK keys: `frontend/app.config.ts:6-27` (`EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`).
  - Directions REST client: `frontend/src/services/DirectionsService.ts:27-51` (`maps.googleapis.com/maps/api/directions/json`), consumed by `RideTrackingScreen.tsx` and `RecoveryService.estimateRoadETA`.
- **Limitations & Risks:** Driving mode only (`mode=driving`, no `departure_time=now` live traffic); client-side REST calls expose the Maps key without server-side route caching or rate limiting; `MapScreen.tsx` ignores airport coordinates and falls back to a 40-airport hardcoded table; `RideTrackingScreen` falls back to Haversine at 30 km/h on API failure. Billing and platform key restrictions (Android SHA-1 / iOS bundle ID) must be verified in Google Cloud Console.

### 2.6 Google Places API
- **Existing Implementation:** `PlacesProvider.ts`, `providers/GooglePlacesProvider.ts`, `NearMeService.ts`, `SearchService.ts`, `DestinationImageService.ts`.
- **Status:** **Billing-blocked / Disabled by default** (`exploreConfig.ts:92-95` sets `googlePlacesEnabled: false` in `firestore` mode).
- **Known Bugs (if re-enabled):** Legacy v1 endpoints mix New Places API param `includedTypes` (`NearMeService.ts:75`), and `SearchService.ts:139` passes place types into `components=country:${types}`. `frontend/.env.example:21` still lists `TICS_ENABLE_GOOGLE_PLACES=true` (lacking `EXPO_PUBLIC_` prefix).

### 2.7 Pexels API
- **Existing Implementation:** `frontend/src/services/PexelsService.ts` (caches in Firestore `country_images/{CC}` 30d TTL + unbounded in-memory Map) and `firebase/functions/src/destinationRecommendations.ts:346-358`.
- **Status & Defects:** **Configured but degraded.** Client exposes `EXPO_PUBLIC_PEXELS_API_KEY`; backend erroneously reads `process.env.EXPO_PUBLIC_PEXELS_API_KEY` instead of a bound Firebase secret `PEXELS_API_KEY`; zero fetch timeouts; Firestore `country_images` rule (`firestore.rules:324-331`) lets any signed-in user overwrite shared country images.

### 2.8 Ticketmaster Discovery API (and Eventbrite)
- **Existing Implementation:** `frontend/src/modules/explore/services/discovery/EventsProvider.ts:99-283`, invoked by `DiscoveryOrchestrator.ts:320-331`, `DiscoveryCandidateService.ts:292-297`, `ExploreService.ts:454-468`.
- **Status & Defects:** Runs live **even in Firestore mode**; client exposes `EXPO_PUBLIC_TICKETMASTER_API_KEY`; 5s timeout + 1 retry; **no API response caching** (contradicting `EXPLORE_ARCHITECTURE.md`); hardcodes `popularity: 50` and `rating: 4.2`.
- **Eventbrite:** Referenced in docs and `frontend/.env` (`EXPO_PUBLIC_EVENTBRITE_API_KEY`), **not implemented anywhere in code**.

### 2.9 REST Countries API v5
- **Existing Implementation:** `frontend/src/services/DestinationInsightsService.ts:10,42-65`.
- **Status & Defects:** Direct client call sending `EXPO_PUBLIC_RESTCOUNTRIES_API_KEY` in `Authorization: Bearer` header; zero timeout; zero caching; logs raw URL/status. Note: Country metadata (currency, timezone, language, calling code) is mostly static and ideal for aggressive caching or bundled data.

### 2.10 OpenStreetMap / GeoNames / Wikidata / Wikimedia / Openverse
- **Web Portal Maps:** Leaflet (`Web_portal/src/pages/LiveMapPage.tsx`, `TravelerDetailPage.tsx`) loads public `tile.openstreetmap.org` tiles (subject to OSM Tile Usage Policy — production traffic should monitor tile usage or move to a commercial tile provider if scaling).
- **Explore Providers:** Overpass, Nominatim, GeoNames (`EXPO_PUBLIC_GEONAMES_USERNAME`), Wikidata, Wikimedia/Wikipedia/Openverse are all **disabled in default `firestore` mode** (`exploreConfig.ts:71-112`), preserving Firestore-first reliability.

---

## 3. Evaluation of Proposed Environmental Integration: IQAir

- **Current Repository Status:** **Not implemented** (0 references across `frontend/`, `Web_portal/`, `firebase/`).
- **Technical & Quota Evaluation:**
  - **API Capabilities:** IQAir AirVisual API provides nearest-city AQI (US/CN), main pollutant, and basic weather (`v2/nearest_city` / `v2/city`).
  - **Free Community Tier Limitations:** Strictly capped at **10,000 calls/month, 500 calls/day, 5 calls/minute**, non-commercial use only, and no hourly AQI forecasts. Commercial/production travel apps require paid Enterprise/Startup plans.
  - **Alternative Already Available Within Existing Provider:** **OpenWeather Air Pollution API** (`/data/2.5/air_pollution` and `/data/2.5/air_pollution/forecast`) is included on the existing OpenWeatherMap API key (no new vendor, no new billing contract, covers coordinates globally with current + 4-day hourly forecast + PM2.5/PM10/O3/NO2/CO).
- **Recommendation (Phase 2 Blueprint):** Do **not** introduce IQAir right now (avoids adding a new commercial-restricted paid provider). If air quality risk signals are desired in Phase 4, evaluate leveraging OpenWeather's existing Air Pollution endpoint behind `weatherMonitorService` with aggressive destination-level caching (3–6h TTL) — subject to user approval.

---

## 4. Target Provider Reliability Strategy (Phases 3–5)

1. **Secret & Key Hygiene:**
   - Remove `Web_portal/.env` from git tracking; rotate any exposed keys (user action).
   - Bind all required Firebase secrets (`GEMINI_API_KEY`, `OPENWEATHER_API_KEY`, `AVIATIONSTACK_API_KEY`, `PEXELS_API_KEY`) explicitly on every Cloud Function that uses them.
   - Eliminate client-bundled private keys (`EXPO_PUBLIC_GEMINI_API_KEY`, `EXPO_PUBLIC_OPENWEATHER_API_KEY`, `EXPO_PUBLIC_PEXELS_API_KEY`, `EXPO_PUBLIC_RESTCOUNTRIES_API_KEY`, `EXPO_PUBLIC_TICKETMASTER_API_KEY`) by routing through cached, rate-limited Cloud Function proxies.
2. **Quota & Cost Protection:**
   - **Adaptive Flight Polling:** Vary AviationStack check cadence by time-to-departure (`>48h`: skip; `24–48h`: every 6h; `6–24h`: every 60m; `<6h` through `arrival+1h`: every 15m; `landed/arrived/cancelled`: stop). Share one flight lookup per `(flightNumber, flightDate)` across travelers on the same flight.
   - **Destination-Level Weather Cache:** Cache OpenWeather responses by rounded `(lat, lng)` (or city) for 30–60 min in Firestore/memory so multiple trips/Explore requests to the same destination share one API call.
   - **Single-Call Gemini Batching:** Replace the 10-call sequential insight loop in `destinationRecommendations.ts` with 1 batched structured JSON Gemini call.
3. **Resilience & Observability:**
   - Enforce explicit `AbortController` timeouts (5–10s) and bounded exponential backoff on transient 5xx/network errors across all backend HTTP clients.
   - Classify errors consistently (`TIMEOUT`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `AUTH_INVALID`, `UPSTREAM_5XX`, `INVALID_PAYLOAD`) and record structured provider health telemetry for Platform Analytics.
   - Never fabricate provider outputs on failure; return explicit `unavailable` / `stale` metadata with `lastSyncedAt`.

---

## 5. Credential Hygiene & Rotation Runbook (Owner Action Required)

> **Security Note:** No secret values were read, printed, or modified in provider consoles during remediation. `Web_portal/.env` and `Web_portal/.env.local` have been added to `.gitignore`, but `Web_portal/.env` remains in the git index because `.git/index.lock` could not be written inside the sandbox.

Execute the following steps locally before the next push or production deployment:

1. **Untrack `Web_portal/.env` from git (keep local copy):**
   ```powershell
   git rm --cached Web_portal/.env
   git status
   ```
   *(If the repository was ever pushed to a shared/public remote, coordinate git history scrubbing separately with `git-filter-repo` only after team sign-off.)*
2. **Rotate Exposed Credentials in Provider Consoles:**
   - **Firebase Web API Key (`Web_portal/.env` `VITE_FIREBASE_API_KEY`):** Apply strict HTTP referrer restrictions in Google Cloud Console (`https://<your-portal-domain>/*`, `http://localhost:*`) and enable Firebase App Check.
   - **Google Gemini (`EXPO_PUBLIC_GEMINI_API_KEY`):** Rotate the key in Google AI Studio / Google Cloud Console; remove `EXPO_PUBLIC_GEMINI_API_KEY` from `frontend/.env` and update the server-side Firebase Secret (`firebase functions:secrets:set GEMINI_API_KEY`). Mobile now uses authenticated backend callables (`assistantChat`, `exploreDiscoverAI`) exclusively.
   - **OpenWeatherMap (`EXPO_PUBLIC_OPENWEATHER_API_KEY` / `OPENWEATHER_API_KEY`):** Rotate key in OpenWeather dashboard and update Firebase Secret `OPENWEATHER_API_KEY`.
   - **Pexels (`EXPO_PUBLIC_PEXELS_API_KEY` / `PEXELS_API_KEY`):** Rotate key in Pexels dashboard and set Firebase Secret `PEXELS_API_KEY` (backend `destinationRecommendations.ts` now binds `PEXELS_API_KEY` directly instead of reading `EXPO_PUBLIC_PEXELS_API_KEY`).
   - **Google Maps (`EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`):** Enforce Android package + SHA-1 fingerprint and iOS bundle ID restrictions + API allowlist (Maps SDK + Directions API) in Google Cloud Console.
   - **Ticketmaster & REST Countries (`EXPO_PUBLIC_TICKETMASTER_API_KEY`, `EXPO_PUBLIC_RESTCOUNTRIES_API_KEY`):** Rotate keys if exposed in prior builds and plan migration behind cached Cloud Function proxies.
   - **Service Accounts (`frontend/serviceAccountKey.json`, `Web_portal/scripts/service-account.json`):** Verify neither file is tracked in git (`git ls-files`) and rotate in IAM if ever shared outside local developer machines.
