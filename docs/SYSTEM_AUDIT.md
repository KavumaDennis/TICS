# TICS — Comprehensive System Audit (Phase 1 Report)

> **Audit Date:** 2026-11-19  
> **Remediation Status (2026-11-19):** All P0, P1, and core P2/P3 defects identified below have been **remediated locally and verified across TypeScript, ESLint, Vite/Functions builds, unit tests, and Firebase Emulator security/E2E suites (208/208 passing)**. Live third-party external APIs were not externally probed, `Web_portal/.env` git untracking + credential rotation require local owner action, and **nothing has been deployed to production**. See `docs/TESTING_AND_QUALITY.md` and `docs/IMPLEMENTATION_ROADMAP.md` for itemized completion and verification status.  
> **Secret Handling:** `.env`, `.env.local`, `.secret.local`, and `serviceAccountKey.json` / `service-account.json` values were **never read or exposed**; only file existence, git tracking status, and referenced variable names were audited.

---

## 1. Executive Summary

TICS has substantial real engineering work already in place across mobile, web, and Firebase — including a functioning Firestore-first Explore pipeline (`FirestoreExploreRepository`), a privacy-conscious RTDB presence + opt-in foreground live-location model (`PresenceService`, `LiveLocationService`, `livePresence.ts` with 20/20 passing tests), a well-structured `travelRequests` operator marketplace + gallery system, a deterministic `RecoveryService` (34/34 passing unit tests), and 22 Firebase Cloud Functions including scheduled 15-minute `monitorTrips` and `autoCompleteTrips`.

However, the audit uncovered **critical security, privacy, data-integrity, and subsystem-disconnection failures** that prevent TICS from operating as a reliable, coherent, interconnected platform today:

1. **Critical Security Vulnerabilities:**
   - Any signed-in user can self-escalate to `role: 'operator'` or `'admin'` via `users/{uid}` (`firebase/firestore.rules:50-68`), and `Web_portal/src/pages/RegisterPage.tsx` publicly registers anyone as `role: 'operator'`.
   - Three duplicate `match` blocks in `firebase/firestore.rules` (`recommendations` L227 vs L592, `rides` L406 vs L672, `destinations` L317 vs L553) OR-combine and leak private user recommendations + bypass operator tenant scoping on `rides`.
   - Cross-operator tenant leaks across both `firestore.rules` and `Web_portal` allow any operator to read/mutate all trips, assignments, drivers, rides, ride requests, and live traveler locations globally.
   - `Web_portal/.env` is committed and tracked in git (`git ls-files`); mobile stores plaintext passwords in `SecureStore` (`useAuthStore.ts:210-217`), enables `usesCleartextTraffic: true` globally (`app.config.ts:58`), and exposes 7 third-party API keys via `EXPO_PUBLIC_*`.
2. **Critical Privacy Leak:**
   - `RideTrackingScreen.tsx:221-231` unconditionally writes live traveler GPS coordinates to `assignments/{id}` every 4 seconds **even when app-wide sharing is OFF and per-ride consent is explicitly denied**.
3. **Severely Broken Backend Monitoring & Notifications:**
   - `notifyAssignmentCreated` & `notifyAssignmentUpdated` (`assignmentNotifications.ts:40,142-143`) omit `.data()` on Firestore v2 snapshots → **100% dead no-ops**.
   - `monitorTrips` (`index.ts:684-692`) queries `departureTime <= futureIso` ordered `asc` with `limit(500)` and no lower bound → **starves all active trips once 500 historical trips exist**.
   - `GEMINI_API_KEY` is missing from `secrets` in `monitorTrips`, `seedTripArtifactsOnCreate`, `refreshTripMonitoring`; `syncTripOnUpdate` binds **zero** secrets.
   - `writeAIAlerts` (`aiInsights.ts:346-352`) deletes all deterministic flight/weather alerts immediately after creation and writes new `Date.now()`-ID docs every 15m → wiping verified alerts and triggering **FCM push spam**.
   - `NotificationService.listenToNotifications` is never called in mobile, so operator responses written to `notifications` never appear in-app; `usePushNotifications.ts:24-96` lacks a `uid` dependency so tokens aren't synced post-login.
4. **Disconnected Intelligence & Broken Core UX Flows:**
   - `assistantChat` (`index.ts:1111-1290`) ignores `tripId`, `instruction`, and `history`, and **never loads** `flight_monitoring`, `weather_monitoring`, `alerts`, or Last Mile data — despite the mobile UI promising live gate/delay/weather access.
   - `useAIHub.ts` has 6 broken store/property accesses; `AIDiscoveryScreen.tsx` reads wrong response fields (`items` instead of `recommendations`), rendering blank Ask-AI cards.
   - `tripStore.ts:103-128` (`mapTripDoc`) silently strips 12 trip/booking fields; single-trip Edit & Delete are unimplemented.
   - `RecoveryTripScreen.tsx:120-147` permanently kills global root-layout flight/weather/alert listeners on unmount and links to non-existent `/trip-details/${id}`.
   - Two colliding Last Mile flows (`rideRequests`/`assignments` vs `travelRequests`) + inconsistent `AssignmentStatus` vocabularies between mobile and web + empty `mobility`/`transport_options` collections.
   - Dual save systems (`savedPlaces` vs `users/{uid}/saved`) with `SavedItemsScreen.tsx` completely unrouted/orphaned.

---

## 2. Subsystem-by-Subsystem Evidence Audit

### 2.1 Firebase Backend & Security Rules (`c:\TICS\firebase\`)

#### Cloud Functions Inventory (22 exported functions, Node 20, default `us-central1`, zero rate limiting / App Check)
| Function | Type | File:Lines | Verified Status & Key Defects |
|---|---|---|---|
| `monitorTrips` | `onSchedule('every 15 minutes')` | `index.ts:679-698` | **Degraded:** Missing `GEMINI_API_KEY` secret; `departureTime <= futureIso` + `limit(500)` starvation; monitors completed/disabled trips; triggers `writeAIAlerts` alert-wipe + FCM spam; AviationStack called over plaintext `http://` (`index.ts:426`). |
| `autoCompleteTrips` | `onSchedule('every 15 minutes')` | `index.ts:979-1029` | **Degraded:** Missing composite index (`arrivalTime` + `status not-in`); single unchunked `db.batch()` (fails >250 trips); no `.limit()`. |
| `seedTripArtifactsOnCreate` | `onDocumentCreated('trips/{tripId}')` | `index.ts:700-709` | **Degraded:** Missing `GEMINI_API_KEY` secret. |
| `syncTripOnUpdate` | `onDocumentUpdated('trips/{tripId}')` | `index.ts:711-732` | **Broken:** Declares **zero** secrets despite calling `runMonitoringCycle`; cascade-retriggers when `onFlightMonitoringUpdate` updates `monitoringStatus` (`index.ts:728`). |
| `cleanupOnTripDelete` | `onDocumentDeleted('trips/{tripId}')` | `index.ts:734-736` | **Incomplete:** Single unchunked batch; misses `monitoring`/`sharedUpdates` subcollections, `recoveryPlans`, `tripPickupPreferences`. |
| `notifyOnNewAlert` | `onDocumentCreated('alerts/{alertId}')` | `index.ts:738-758` | **Degraded:** Sends FCM multicast but ignores `notificationPreferences`, does not prune invalid tokens, and spams every 15m because `writeAIAlerts` creates new alert IDs. |
| `onTripUpdateAutoComplete` | `onDocumentUpdated('trips/{tripId}')` | `index.ts:1034-1056` | **Operational (duplicate trigger):** Runs alongside `syncTripOnUpdate` on every trip update; no error handling. |
| `onFlightMonitoringUpdate` | `onDocumentUpdated('flight_monitoring/{tripId}')` | `index.ts:1064-1107` | **Operational (causes cascade):** Updates `trips.monitoringStatus`, re-triggering `syncTripOnUpdate`. |
| `notifyAssignmentCreated` | `onDocumentCreated('assignments/{id}')` | `assignmentNotifications.ts:37-134` | **BROKEN (Dead no-op):** Line 40 casts `event.data` without `.data()` → `travelerId` always `undefined`. |
| `notifyAssignmentUpdated` | `onDocumentUpdated('assignments/{id}')` | `assignmentNotifications.ts:139-255` | **BROKEN (Dead no-op):** Lines 142-143 omit `.data()` on `before`/`after` → `before.status === after.status` always `true`. |
| `refreshTripMonitoring` | `onCall` | `index.ts:762-779` | **Degraded:** Verifies `trip.userId === uid`, but misses `GEMINI_API_KEY` secret and has no rate limit/cooldown. |
| `saveItem` / `unsaveItem` | `onCall` | `index.ts:783-815` | **Operational (minor gaps):** No `tripId` ownership check or `itemType`/payload size validation. |
| `submitAppRating` | `onCall` | `index.ts:819-862` | **BROKEN:** Writes `app_rating` (L831) *before* transaction checks `exists` (L846) → `app_ratings/aggregate` never increments; L834 creates literal dotted field `"travel_behavior.rating"`. |
| `generateShareUpdate` | `onCall` | `index.ts:866-931` | **Operational:** Declares unused `GEMINI_API_KEY`; builds text template from trip + flight + weather. |
| `ensureUserDoc` / `registerPushToken` | `onCall` | `index.ts:935-959` | **Operational (minor gaps):** No token cap or unregister/cleanup callable. |
| `generateDestinationRecommendations` | `onCall` | `destinationRecommendations.ts:587-752` | **Degraded:** Missing `OPENWEATHER_API_KEY` secret; reads `process.env.EXPO_PUBLIC_PEXELS_API_KEY` (L346); full `destinations` collection scan; up to 61 HTTP calls (10 sequential Gemini calls, timeout risk); cache hit omits `categorized` & `cached: true`; `hashContext` mutates input arrays. |
| `logDestinationInteraction` | `onCall` | `destinationRecommendations.ts:789-826` | **Partial:** Writes `destinationScores` which is never read anywhere. |
| `assistantChat` | `onCall` | `index.ts:1111-1290` | **Severely Broken:** Ignores `tripId`, `instruction`, `history`; omits flight/weather/alert/Last Mile context; duplicates user message to Gemini; `getConversationHistory` returns *oldest* 10 messages forever (`orderBy('timestamp','asc').limit(10)`); `break` on HTTP 429 skips fallback model; saves `⚠️` error strings to chat history; generated `conv_${uid}_*` ID violates `firestore.rules:357` (`uid + '_.*'`); summary triggers on `recentTrips.length % 5 === 0`; `getUserMemory`/`saveUserMemory`/`archiveConversation` imported and unused. |
| `syncFromEmail` / `importFromBooking` | `onCall` | `index.ts:1294-1378` | **Partial (regex-only):** Parses client-pasted text only (no Gmail/Outlook/OTA APIs); no duplicate trip detection; `bookingImport.ts:188` assumes `DD/MM/YYYY`. |

#### Security Rules Audit (`firestore.rules`, `database.rules.json`, `storage.rules`)
- **P0 — Privilege Escalation (`firestore.rules:50-68`):** `users/{userId}` `allow create` and `allow update` include `'role'` in allowed keys with zero value constraint, and `allow create` includes `'premium'`. Because `isOperator()` (L20-25) trusts `users/{uid}.role in ['operator','admin']`, any user can make themselves an admin.
- **P0 — Duplicate Match Blocks (`firestore.rules`):**
  1. `recommendations/{recId}` (L227-239 private owner read) vs `recommendations/{docId}` (L592-595 `allow read: if isSignedIn(); allow write: if isOperator()`).
  2. `rides/{docId}` (L406-414 global `isOperator()` R/W) vs `rides/{docId}` (L672-689 `operatorId == uid` scoped).
  3. `destinations/{id}` (L317-320) vs `destinations/{docId}` (L553-557 adds unvalidated `popularity` update by any user).
- **P0/P1 — Overly Permissive Collections:**
  - `mobility/{docId}` (L262-264): `allow read, write: if isSignedIn()`.
  - `driverLocations/{driverId}` (L493): `allow create, update: if isSignedIn()` (any traveler can spoof driver GPS).
  - `notifications/{docId}` (L501): `allow create: if isSignedIn()` (any user can spam any other user's inbox).
  - `exploreAnalytics/{docId}` (L576): `allow write: if isSignedIn()` (any user can delete/overwrite analytics).
  - `operators/{operatorId}` (L113-119): Any signed-in user can forge operator ratings; any `isOperator()` can delete ANY operator doc.
  - `weather_monitoring/{docId}` (L250-253) & `flight_monitoring/{docId}` (L255-258): Any signed-in user can read any other user's flight/weather records.
  - `travelerLocations/{travelerId}` (L421-424), `trips/{tripId}` (L129), `assignments/{id}` (L273-277), `drivers/{id}` (L298), `rideRequests/{id}` (L391), `travelerOperators/{id}` (L373): Global `isOperator()` access with no tenant/relationship scoping.
  - `users/{userId}` (L48): `role == 'operator'` makes the full user document (including `devicePushTokens` & private email/phone) readable by all signed-in users.
- **P1 — RTDB Rules (`database.rules.json:6-8`):** `/presence/$uid` sets `.read: "auth != null"` (any signed-in user can read any user's presence state & `lastSeen`). Write validation at `$deviceId` is solid.
- **P1 — Storage Rules (`storage.rules:6-9,17`):** `/profile_photos/{userId}/**` has no `request.auth != null` check, no file size limit, and no MIME type restriction. `/operators/{operatorId}/gallery/{imageId}` has solid MIME/size checks (`< 5 MB`, though off-by-1-byte vs `GalleryManager.tsx:87` `<= 5 MB`) but cannot verify operator role without custom claims.
- **Strong Rules to Preserve:** `travelRequests/{docId}` (L600-668), `recoveryPlans/{tripId}` (L697-752), and `travelerLocations/{travelerId}` write schema (L427-484).

#### Missing / Broken Firestore Indexes (`firestore.indexes.json` — 31 existing)
1. **MISSING:** `trips` (`arrivalTime ASC`, `status`) for `autoCompleteTrips` (`index.ts:987-990`).
2. **MISSING:** `assignments` (`status`, `assignedAt DESC`) for `Web_portal/src/pages/LiveOperationsPage.tsx:87-91`.
3. **MISSING:** `rides` (`operatorId ASC`, `createdAt DESC`) for `Web_portal/src/pages/RideHistoryPage.tsx:151-155`.
4. **MISSING:** `rides` (`travelerId ASC`, `tripId ASC`, `completedAt DESC`) for `Web_portal/src/pages/TravelerDetailPage.tsx:307-313`.
5. **MISSING:** `tripHistory` (`travelerId ASC`, `tripId ASC`, `order ASC`) for `Web_portal/src/pages/TravelerDetailPage.tsx:320-326`.
6. **BROKEN:** `destinations` index #9 (L74-81) indexes `categories` with `order: ASCENDING` instead of `arrayConfig: CONTAINS`, and disagrees with `travelCategories` field used in `destinationRecommendations.ts:67`.
7. **COLLISION:** `recommendations` (`active ASC`, `score DESC`) assumes Explore schema while `aiInsights.ts` writes `userId`/`tripId`/`confidenceScore`.

---

### 2.2 Mobile Core Subsystems (`c:\TICS\frontend\`)

- **Auth & Credentials:**
  - `useAuthStore.ts:210-217,247-254` persists plaintext email + password into `expo-secure-store` for custom `autoLogin()`.
  - `useAuthStore.ts:200` passes user email as `fallbackName` on login.
  - Sign-out (`useAuthStore.ts:290-318`) properly cleans up `LiveLocationService` and `PresenceService` (4s timeout) and Firestore listeners, **but does not remove `devicePushTokens` or call `GoogleSignin.signOut()`**.
  - `RegisterScreen.tsx:104` `<Redirect href="/home" />` races with `router.replace('/trip/add')`.
- **Trips & Lifecycle:**
  - `tripStore.ts:103-128` (`mapTripDoc`) drops 12 fields (`type`, `bookingReference`, `confirmationNumber`, `bookingProvider`, `bookingProviderType`, `hotelName`, `passengers`, `totalPrice`, `_bookingImport`, `_bookingImportSource`, `_emailSyncSource`, `_emailSyncId`).
  - `useTripStore.updateTrip` has **0 callers**; `TripInputScreen.tsx` ignores `existingTripId`/`editMode` params and has 11 unused state variables (L252-264); single-trip deletion does not exist; `activeTripId` is never cleared when its trip is deleted.
  - Multi-segment trips have no creation/editing UI despite `Trip.timeline` in schema.
  - Conflicting status engines: `tripStatus.ts` (callers inconsistently omit `alerts` and `flight`; `'cancelled'` vs `'canceled'` spelling drift), `RecoveryService.ts` (raw `trip.status` + `delayMinutes > 30` vs `>= 30`), `TripStageEngine.ts` (dead 7-stage enum).
  - Trip classification: `useTripType.ts:188` hardcodes `'UG'` fallback origin and ignores `departureAirport.countryCode`/`destinationAirport.countryCode`, misclassifying manually created trips as `INTERNATIONAL`. `JourneyCoordinatorService.ts:167-170` drops `REGIONAL`.
- **Flight, Weather, Environmental & Recovery:**
  - AviationStack is server-only (good), but `flightMonitoringStore.ts:30-34` collapses `'diverted'`/`'incident'`/`'cancelled'` to `'unknown'`, and `TravelMonitoringScreen.tsx:131-145` ignores `arrivalActual` and has no clock tick timer.
  - OpenWeather is called both server-side and directly from 3 mobile client files using `EXPO_PUBLIC_OPENWEATHER_API_KEY`; weather risk thresholds conflict across `TravelMonitoringScreen` (`>=7`/`>=4`/`>=2`), `RecoveryService` (`>=7`/`>=8`), `DisruptionAlertScreen` (`>=6`/`>=3`), and `RecommendationEngine` (string match).
  - **IQAir / AQI:** Zero implementation anywhere in the repository.
  - `RecoveryTripScreen.tsx:120-147` stops global root-layout listeners on unmount; L599 pushes broken route `/trip-details/${trip.id}`; L555-574 allows completing an `active` plan without accepting (throws); `RecoveryService.ts:775` skips `trip.status === 'canceled'`, blocking `flight_cancelled` recovery.
- **Notifications & Push:**
  - `usePushNotifications.ts:75` uses `getDevicePushTokenAsync()` (native FCM/APNs token) and omits `uid` from `useEffect` deps (token registration skipped on post-mount login). Zero `addNotificationResponseReceivedListener` (no deep linking). `notificationPreferences` written by `NotificationsSettingsScreen.tsx` are never read anywhere.
- **Maps, Location & Privacy:**
  - `RideTrackingScreen.tsx:221-231` **silently writes live GPS to `assignments/{id}` even when sharing is OFF and per-ride consent is denied**.
  - `MapScreen.tsx:32-140` uses a hardcoded 40-airport table instead of `trip.departureAirport`/`destinationAirport` or `AirportService` (8,803+ bundled airports).
- **Navigation, Code Quality & Dead Code:**
  - `TripDetailsScreen.tsx:288` calls `useMemo` after an early return (`react-hooks/rules-of-hooks` crash risk).
  - `app/_layout.tsx:281` sets `animationDuration: 4000` (4 seconds); `PersistentTabBar.tsx` hides `assistant` tab and `my-pickup` route; 5 `app/premium/*` screens are unlinked mocks; `TripsPreferencesScreen` and `PaymentMethodsScreen` are static placeholders; `XPService` and `ProfileService` have zero runtime callers; `TravelStatsService.ts:104` runs `getDocs(collection(db, 'users'))`.

---

### 2.3 Explore, Recommendations & AI Assistant (`c:\TICS\frontend\src\modules\explore\`, `src\services\`)

- **9 Competing Recommendation / Discovery Engines:**
  1. Active Cloud Function `destinationRecommendations.ts` → Dashboard `PopularDestinations.tsx` (cache hit drops `categorized`/`cached: true`; score math up to `145` displayed as `/110`).
  2. Dead client `RecommendationEngine.ts` + `RecommendationCacheService.ts`.
  3. Active backend `aiInsights.ts` → `SmartRecommendationsScreen.tsx` (`RecommendationDetailsScreen.tsx:342` unconditionally claims `"Generated from live AviationStack + OpenWeather data"`).
  4. Dead 12-file `src/services/ai/intelligence/*` (~3,900 LOC, 0 external imports).
  5. Active `ExploreEngine` → `DiscoveryOrchestrator` → `FirestoreExploreRepository` (12h cache; **zero weather/disruption/trip context**; Ticketmaster still called live in Firestore mode with no cache).
  6. Active `modules/explore/services/ai/*` (`AIDiscoveryService` — bypasses `FirestoreExploreRepository` via uncached `DestinationsService.getAllDestinations()`, falls back to direct client `gemini-pro` REST using `EXPO_PUBLIC_GEMINI_API_KEY`; **`AIDiscoveryScreen.tsx:357-533` reads wrong property names `items`/`name` instead of `recommendations`/`destination.name`, causing blank cards**).
  7. Active `modules/explore/services/ai-discovery/*` (`AIDiscoveryEngine` — runs concurrently with `useExplore` on `ExploreHomeScreen`; calls `assistantChat` polluting chat history; `weatherSuitability` is never populated; `DiscoveryPersonalizationService.ts:298,303` compares object array with `.includes(string)` so dismiss/like never works).
  8. Active `NearMeEngine` / `NearMeService`.
  9. Dead sub-engines (`ExploreLoadingOrchestrator`, `useProgressiveExplore`, `IntentDiscoveryService`, `ExperienceOrganizer`, `WeekendEscapeEngine`, `PopularityEngine`, `GeminiRankingService` [no Gemini call]).
- **Env Config Build Bug:** `exploreConfig.ts:56` uses dynamic `process.env[key]` (`expo/no-dynamic-env-var` ESLint error — Expo Metro cannot inline dynamic env lookups in production bundles).
- **Duplicate Save Systems & Orphaned Screen:** `SavedPlacesScreen.tsx` (`app/saved.tsx`) reads `savedPlaces`, while `saveStore.ts` writes `users/{uid}/saved`; `SavedItemsScreen.tsx` is completely unrouted, making all saved recommendations/alerts/AI-discovery items unreachable. `ExploreHomeScreen.tsx:172-174` logs analytics on save without saving anywhere.
- **Fabricated / Hardcoded Data:** `JourneyFeedGenerator.ts:39-48,222-261` (`SIMULATED_PRICE_CHANGES` fake flight deals), `DestinationInsightsService.ts:170-212` (generic continent attraction templates), `DiscoveryCandidateService.ts:261-262` (hardcoded Kampala fallback), `CategoryDiscoveryEngine.ts:137-150` (hardcoded fake counts), `EventsProvider.ts:328-329` (hardcoded `popularity: 50, rating: 4.2`).
- **Broken AI Hub:** `useAIHub.ts` reads 6 non-existent store properties (`activeTripWeather`, `activeFlight`, `a.type === 'event'`, `recommendations[].isNew`, `response.items`, `t.active`).

---

### 2.4 Last Mile & Operator Coordination (`c:\TICS\frontend\`, `c:\TICS\Web_portal\`)

- **Flow Collisions:**
  - Flow A (`travelerOperators`, `rideRequests`, `assignments`, `rides`) vs Flow B (`travelRequests`, Operator Discovery, Describe Your Trip, Matching) collide: `OperatorSelectScreen.tsx:101-117` forces `/operator/describe-trip` (and fires an `Alert` whose OK button calls `router.back()`, immediately popping the new screen!). Confirming a Flow B `travelRequest` never creates a `travelerOperators` link for Flow A.
- **Independent Discovery:** Verified working without an active trip via `/operator/discover` → `/operator/details/[id]` → `/operator/describe-trip` → `/operator/request-confirm` (`tripId: null`). Caveat: `/operator/discover?service=transport` hides legacy operators lacking a `services` array.
- **Airport-to-Accommodation Disconnects:**
  - `DestinationSelectScreen.tsx:136` hardcodes `pickupLocation: 'Airport arrival'` with `pickupLat: undefined` (ignores `trip.destinationAirport`, terminal, gate, flight ETA); L163 blocks manual address submit when `assignmentId` is empty.
  - `hotels[]` is never captured in `TripInputScreen` or suggested as drop-off.
  - `mobility/{tripId}` and `transport_options` are listened to globally for every trip in `RootLayout` yet **zero code writes to either collection**.
  - `OperatorMatchingService.ts:274-278` hardcodes availability score to neutral `0.5`.
- **Concrete Last Mile Bugs:**
  - `MyPickupScreen.tsx:354` passes `rideRequests` doc ID as `assignmentId` (and screen is orphaned).
  - `RideTrackingScreen.tsx:158` queries `where('tripId', '==', assignmentId)` when `tripId` is omitted; L560-565 fabricates a drop-off pin at `initialRegion + 0.01`; L180-193 skips `driver_arrived`; L496 allows reopening a completed assignment.
  - `TripDescriptionScreen.tsx:532` makes "Other service" text input unreachable; L209 leaks `selectedOperatorId`.
  - `TravelRequestTrackingScreen.tsx:344-370` omits Cancel button on `accepted` proposals; cancellation/completion never notify the operator despite UI copy claiming they do.
  - `RideRequestService.ts:200-229` (`listenToRideHistory`) queries `rideRequests` instead of `rides`.
  - `RideStatusService.completeRide` never updates `rideRequests` or `trips.lastMileStatus`; `trips.lastMileStatus` values (`'pending'`, `'assigned'`) display as `"Not arranged"` in `BookingsDetailsScreen.tsx:411`.

---

### 2.5 Operator Web Portal (`c:\TICS\Web_portal\`)

- **Clean Components:** `TravelRequestsPage.tsx`, `RecoveryPlansPage.tsx`, `livePresence.ts` (20/20 unit tests), `LiveMapPage.tsx` (strictly separates RTDB presence from Firestore GPS; never fakes destination coords as GPS).
- **Critical & High Defects:**
  - **Open operator self-registration (`RegisterPage.tsx` + `authStore.ts:54-58`)**; non-operator login leaves dangling Firebase Auth session (`authStore.ts:38-39`); `checkAuth()` leaks `onAuthStateChanged` listener under `StrictMode`.
  - **Zero Cloud Functions usage** (`getFirebaseFunctions()` unused); all writes go directly to Firestore from the browser.
  - **Cross-tenant reads/writes:** `DashboardPage.tsx:101,186` reads ALL `trips` and ALL `rides` globally; `LiveOperationsPage.tsx:87-107` shows & mutates ALL operators' `assignments` (and ignores mobile statuses `driver_arrived`/`ride_started`/`near_destination`, nor creates `rides` on completion); `DriverDetailPage.tsx:26,33,79` reads any driver + all global assignments matched by fragile `driverName && driverPhone`; `AssignPickupPage.tsx:111-125,144-158` omits `operatorId`/`operatorName`/`driverId` on `assignments` and can overwrite another operator's `rideRequests`.
  - **`TravelerDetailPage.tsx`:** L265-331 leaks 5 new `onSnapshot` listeners on every `trips/{id}` snapshot update; L344-372 `"Ask AI"` is a **fake client-side string template** (zero AI call); L112-197 destroys & recreates the Leaflet map on every GPS update.
  - **`TravelerManagementPage.tsx`:** N+1 one-shot fetches for `assignments` & `travelerLocations` (never live); picks arbitrary `assignSnap.docs[0]` (can show cancelled driver); ignores RTDB `presence`.
  - **`OperatorProfilePage.tsx:82-99`:** `setDoc(operators/{uid})` is rejected by `firestore.rules:113-115` and silently swallowed; `GalleryManager.tsx:144` uploads to Storage before Save (orphan files on abandon).
  - **Build / Hygiene:** `package.json:11` `"lint": "eslint ."` fails (`eslint` not installed); `firebase-admin` in production `dependencies`; `VITE_USE_EMULATORS` in `.env.example` never wired in `src/lib/firebase.ts`; 4 stray root scripts (`apply_all.js`, `apply_fixes.cjs`, `dofix.cjs`, `fix-all.cmd`); missing `public/vite.svg`.

---

## 3. Baseline Test & Build Status (Actual Execution Results)

| Check | Command | Result | Details |
|---|---|---|---|
| Firebase Functions TypeCheck | `cd firebase/functions && npx tsc --noEmit` | **PASS** | 0 errors |
| Firebase Functions Lint | `cd firebase/functions && npm run lint` | **FAIL** | `eslint` not installed / no config |
| Web Portal TypeCheck | `cd Web_portal && npx tsc --noEmit` | **PASS** | 0 errors (`noUnusedLocals` disabled) |
| Web Portal Presence Tests | `cd Web_portal && npm run test:presence` | **PASS** | **20 / 20 passed** |
| Web Portal Lint | `cd Web_portal && npm run lint` | **FAIL** | `eslint` not installed / no config |
| Frontend TypeCheck | `cd frontend && npx tsc --noEmit` | **FAIL** | **18 errors**: 16 in `scripts/cold-start-image-debug.ts`, 2 in `src/` (`useSearchHistory.ts:90`, `AirportService.ts:170`) |
| Frontend ESLint (`app/` + `src/`) | `cd frontend && npx eslint app src --ignore-pattern "src/scripts/**" --quiet` | **FAIL** | **9 errors** (incl. `react-hooks/rules-of-hooks` at `TripDetailsScreen.tsx:288` & `expo/no-dynamic-env-var` at `exploreConfig.ts:56`) |
| Frontend ESLint (full repo) | `cd frontend && npx eslint . --quiet` | **FAIL** | **7,158 errors** (mostly unignored generated `scripts/.*.cjs` & `tmp/`) |
| Recovery Logic Unit Tests | `cd firebase/tests && npm run test:logic` | **PASS** | **34 / 34 passed** *(caveat: 3 async `estimateRoadETA` checks are not awaited by sync `check()` helper)* |
| Firebase Emulator Suites (7 suites) | `firebase emulators:exec ...` | **NOT RUN** | Sandbox blocks `firebase-tools` reading `C:\Users\KAVUMMA DENNIS\.config\configstore\firebase-tools.json` (`EPERM`) |

---

## 4. Prioritized Issue Register

### P0 — Critical (Security, Privacy, Active Production Failures)
1. **Role & Premium privilege escalation** (`firebase/firestore.rules:50-68`, `Web_portal/src/pages/RegisterPage.tsx`).
2. **3 duplicate `match` blocks in `firestore.rules`** leaking private `recommendations` and bypassing `rides` tenant isolation.
3. **Cross-operator tenant isolation leaks** in `firestore.rules` (`trips`, `assignments`, `drivers`, `rideRequests`, `travelerOperators`, `travelerLocations`, `operators` delete) & `Web_portal` (`DashboardPage`, `LiveOperationsPage`, `DriverDetailPage`, `TravelerDetailPage`, `AssignPickupPage`).
4. **Silent ride GPS privacy bypass** (`RideTrackingScreen.tsx:221-231` writing GPS to `assignments/{id}` on denied consent).
5. **Committed `Web_portal/.env` in git** + **plaintext password storage** in mobile `SecureStore` (`useAuthStore.ts:210-217`) + `usesCleartextTraffic: true` + client-exposed `EXPO_PUBLIC_*` private API keys (`GEMINI`, `OPENWEATHER`, `PEXELS`, `RESTCOUNTRIES`, `TICKETMASTER`).
6. **Dead assignment notification Cloud Functions** (`assignmentNotifications.ts:40,142-143` missing `.data()`).
7. **Broken background trip monitoring** (`monitorTrips` `limit(500)` starvation, missing secret bindings on 4 functions, `writeAIAlerts` wiping deterministic alerts & spamming FCM every 15m, plaintext HTTP AviationStack).
8. **Unscoped Firestore write rules** (`mobility`, `driverLocations`, `notifications`, `exploreAnalytics`, `operators` ratings) & cross-user read leaks (`weather_monitoring`, `flight_monitoring`).

### P1 — High (Broken Core Workflows & Major Disconnections)
9. **`assistantChat` completely disconnected from live travel context** (ignores `tripId`, `instruction`, `history`; omits flight/weather/alert/Last Mile; duplicates prompt; returns oldest 10 msgs forever; pollutes chat history from Explore).
10. **Global listener destruction on recovery screen unmount** (`RecoveryTripScreen.tsx:120-147`) + broken `/trip-details/` route + `active → completed` crash + `canceled` trip deadlock.
11. **Silent trip data loss in `tripStore.ts:103-128`** (12 fields dropped) + missing Trip Edit & single-trip Delete + broken `useTripType` (`'UG'` hardcode).
12. **Ask-AI Discovery UI broken** (`AIDiscoveryScreen.tsx:357-533` schema mismatch) + `useAIHub.ts` 6 broken store reads + client `gemini-pro` fallback.
13. **Duplicate save collections & orphaned `SavedItemsScreen.tsx`** (saved recommendations/alerts unreachable).
14. **Notifications disconnected on mobile** (`NotificationService.listenToNotifications` never called; `usePushNotifications` missing `uid` dep & deep links; preferences ignored).
15. **Missing composite Firestore indexes** (5 missing + 1 broken array index) causing query failures in `autoCompleteTrips`, `LiveOperationsPage`, `RideHistoryPage`, `TravelerDetailPage`.
16. **Last Mile flow collisions & status vocabulary drift** (`AssignPickupPage` missing `operatorId`/`driverId`, web vs mobile `AssignmentStatus`, `DestinationSelectScreen` hardcoded pickup & broken manual submit, `MyPickupScreen`/`RideTrackingScreen` ID bugs, `TravelerDetailPage` 5-listener leak & fake "Ask AI").
17. **React Hooks crash risk (`TripDetailsScreen.tsx:288`) & dynamic `process.env` bug (`exploreConfig.ts:56`)** + `submitAppRating` broken transaction.

### P2 — Medium (Intelligence Depth, Consistency & Performance)
18. Flight status normalization (4 → 10 states, preserve raw provider status) & independent arrival estimation with confidence/freshness.
19. Unified 5-tier multi-source Risk Assessment Engine (OpenWeather current + forecast, flight/airport/transport disruptions, expiry & dedup).
20. Airport-to-accommodation Last Mile coordination (use `destinationAirport`, terminal, gate, accommodation, real route/ETA, flight delay reassessment).
21. Explore context awareness (trip/weather/disruption overlay, fix `DiscoveryPersonalizationService` dismiss/like bug, fix `destinationRecommendations` cache hit & 10 sequential Gemini calls, remove fabricated `SIMULATED_PRICE_CHANGES` & generic templates).
22. `LiveMapPage` listener re-subscription churn & `TravelerDetailPage` Leaflet recreate perf issue; `TravelerManagementPage` N+1 non-live fetches.
23. `OperatorProfilePage` rejected `operators/{uid}` `setDoc` & `GalleryManager` orphan storage uploads.
24. Unbounded `RootLayout` per-trip listeners (listening to completed trips and unused `mobility`/`transport_options`).

### P3 — Low (Hygiene, Tooling & Dead Code)
25. Remove ~4,500+ LOC of dead/orphaned code (`services/ai/intelligence/*`, legacy `RecommendationEngine`, `ExploreLoadingOrchestrator`, `RideRequestScreen`, `operator/TripTimelineScreen`, stray root `.txt`/`.log`/patch scripts, `Web_portal` stray scripts).
26. Repair `eslint` scripts in `Web_portal` & `firebase/functions`, fix `frontend/eslint.config.js` ignores and `scripts/cold-start-image-debug.ts` TS errors, wire `VITE_USE_EMULATORS` and `firebase.json` storage emulator port.
27. Fix `firebase/tests/recovery-logic.entry.ts` unawaited async checks and add Cloud Functions + missing rules test coverage.
