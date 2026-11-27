# TICS — System Architecture (As-Built & Target Blueprint)

> **Document Status:** Living Engineering Document — Post-Remediation As-Built Architecture  
> **Last Verified Against Repository:** 2026-11-20  
> **Source of Truth:** `c:\TICS` workspace (`frontend/`, `Web_portal/`, `firebase/`, `firebase.json`)  
> **Deployment Boundary:** Core P0–P4 security, backend intelligence, mobile integration, Web Portal tenant-isolation, and Explore/Alerts/Recommendations/Trip Recovery UI/UX + functional-accuracy remediations are **Implemented & Locally/Emulator Tested** — **NOTHING has been deployed to production** (`firebase deploy`, Vercel, or app store builds).

> **Post-Remediation Summary (2026-11-20):**
> - **Implemented & Emulator Tested (2026-11-19):** Hardened `firebase/firestore.rules` (duplicate match blocks removed, `users/{uid}.role`/`premium` locked server-only, Auth Custom Claims + `hasActiveOperatorLink()` tenant isolation), `database.rules.json` (`/presence` privacy), `storage.rules` (`/profile_photos` & gallery bounds), `firestore.indexes.json` (+7 composite indexes + fixed `destinations.categories`), `firebase.json` (`emulators.storage`), and `firebase/functions/src/domain/` (`flightNormalizer.ts`, `riskAssessment.ts`, `notificationDispatcher.ts`) plus `operatorAuth.ts`, `exploreAI.ts`, fixed `assignmentNotifications.ts` + `bridgeConfirmedTravelRequest`, hardened `assistantChat` & `aiInsights.ts` & `destinationRecommendations.ts`.
> - **Implemented & Locally Verified (2026-11-19 – 2026-11-20):** Mobile GPS consent enforcement (`RideTrackingScreen.tsx`), plaintext password removal (`useAuthStore.ts`), cleartext traffic disabled (`app.config.ts`/`app.json`), unified `/saved` screen with search/unsave/deep-linking, `NotificationService` & push deep-link wiring, `TripDetailsScreen` Hooks fix + Edit/Delete, `useAIHub`/`AIHubBottomSheet` render-loop fix, shared design primitives (`src/components/ui/TicsPrimitives.tsx`) and deterministic pure filter/accuracy engine (`src/utils/moduleFilters.ts`) unifying Explore, Alerts, Recommendations, and Trip Recovery with zero UI emojis, consistent dark-mode TICS styling, safe-area headers, alert deduplication/expiry/staleness, normalized recommendation match scores, live-telemetry conflict detection in Recovery, and 15 new pure-logic regression tests (`firebase/tests/module-filters.entry.ts`).
> - **Externally Unverified / Pending Owner Action:** Live third-party HTTP APIs and on-device visual QA were not executed from sandbox; `git rm --cached Web_portal/.env` + exposed key rotation must be executed locally by owner; production deployment requires separate explicit authorization.

---

## 1. Repository Structure Map (As-Built)

```text
c:\TICS\
├── firebase.json                     # Firebase config (functions, firestore, storage, database, emulators — missing storage emulator block)
├── package.json                      # Root helper script (`emulators`)
├── .gitignore                        # Ignores frontend/.env & serviceAccountKey.json (NOTE: Web_portal/.env is currently tracked in git)
├── google-services.json              # Duplicate root copy (active copy is frontend/google-services.json)
├── README.md                         # v1 MVP docs (partially outdated)
├── EXPLORE_ARCHITECTURE.md           # Existing Explore subsystem documentation
├── GOOGLE_AUTH_FIX.md                # OAuth setup guide
├── task_progress.md                  # AI Discovery implementation notes
├── docs/                             # Living engineering documentation suite (this directory)
├── [stray root artifacts]            # explore*.txt, read_output.txt, return_structure.txt, useExplore_read.txt,
│                                     # fix_operator.js, fix_router.py, trip_description_jsx_part1-4.tsx,
│                                     # hs_err_pid23156.log, replay_pid23156.log, firestore-debug.log
│
├── frontend/                         # Traveler Mobile Application (Expo SDK 54 / React Native 0.81.5 / TypeScript)
│   ├── app/                          # Expo Router v6 file-based routes (~65 route files)
│   │   ├── _layout.tsx               # Root Stack + auth bootstrap + presence/location + per-trip Firestore listeners
│   │   ├── (tabs)/                   # Tab group (home, trips, assistant, alerts, profile + orphaned my-pickup)
│   │   ├── explore/                  # Explore routes (discovery, events, journey-feed, nearby, search, weekend-escapes, [id])
│   │   ├── last-mile/                # Last Mile ride routes ([tripId], destination-select, operator-details, tracking, ride-complete)
│   │   ├── operator/                 # Operator discovery & travel request routes (discover, describe-trip, matching, request-confirm, select, trip-requests, details/[operatorId], recovery-trip/[tripId])
│   │   ├── trips/, trip/, bookings/, monitoring/, timeline/, alerts/, recommendations/, account/, auth/, onboarding/, premium/
│   ├── src/
│   │   ├── firebase/                 # Firebase JS SDK v12 init, collection helpers, callable wrappers, domain types
│   │   ├── store/                    # 20 Zustand stores (auth, userDoc, trip, flightMonitoring, weather, alert, assistant, aiHub, recommendation, personalizedRecommendation, mobility, transport, rideTracking, tripRequest, locationSharing, pushToken, save, rating, app)
│   │   ├── services/                 # Core services (Recovery, JourneyCoordinator, Operator, OperatorMatching, TravelRequest, RideRequest, RideStatus, Notification, Directions, LiveLocation, Presence, Location, Destinations, DestinationInsights, Pexels, Airport, Airline, trip/*, profile/*, ai/intelligence/* [dead])
│   │   ├── modules/explore/          # Modular Explore stack (firestore repo/normalizer, discovery orchestrator, providers, ai, ai-discovery, nearme, hooks, screens, components)
│   │   ├── screens/                  # Screen implementations (~55 screens)
│   │   ├── components/               # Reusable UI components + operator gallery components
│   │   ├── hooks/                    # useAIHub, usePushNotifications, useTripStatus, useTripType
│   │   ├── utils/                    # tripStatus, operatorGallery, tripDescriptionValidation, polyline, airlineDisplay, etc.
│   │   └── data/ & models/           # Bundled airports.json & airlines.json datasets
│   └── scripts/                      # Verification, seeding, and image curation scripts (plus generated .*.cjs artifacts)
│
├── Web_portal/                       # Operator Web Portal (React 18 / Vite 6 / TypeScript / Tailwind / Leaflet)
│   ├── src/
│   │   ├── App.tsx                   # React Router v6 (public: /login, /register; protected: 13 operator routes)
│   │   ├── lib/                      # firebase.ts (Firebase JS SDK v11), livePresence.ts (RTDB + Firestore freshness logic)
│   │   ├── store/authStore.ts        # Operator auth & role state
│   │   ├── types/index.ts            # Web portal TypeScript interfaces
│   │   ├── components/               # Layout, navigation, ProtectedRoute, CommandPalette, GalleryManager, ui/*
│   │   └── pages/                    # 15 pages (Dashboard, LiveMap, LiveOperations, TravelRequests, RideRequests, AssignPickup, Drivers, DriverDetail, TravelerManagement, TravelerDetail, RecoveryPlans, RideHistory, OperatorProfile, Login, Register)
│   └── scripts/                      # live-presence.test.mjs, seed-emulator.mjs, seed-operator.mjs (+ untracked service-account.json)
│
└── firebase/                         # Shared Firebase Backend Infrastructure
    ├── firestore.rules               # 759-line Firestore security rules
    ├── database.rules.json           # RTDB rules for /presence/{uid}/{deviceId}
    ├── storage.rules                 # Cloud Storage rules for /profile_photos & /operators/{id}/gallery
    ├── firestore.indexes.json        # 31 composite indexes
    ├── functions/src/                # Firebase Cloud Functions v2 (Node 20, TypeScript) — 22 exported functions
    │   ├── index.ts                  # Scheduled monitors (monitorTrips, autoCompleteTrips), trip triggers, callables, assistantChat
    │   ├── assistant/context.ts      # Assistant context builder & prompt assembly
    │   ├── aiInsights.ts             # Gemini-powered monitoring alerts & recommendations writer
    │   ├── destinationRecommendations.ts # Personalized destination recommendation engine & interaction logging
    │   ├── assignmentNotifications.ts # Assignment create/update FCM triggers (currently broken — missing .data())
    │   ├── emailSync.ts              # Regex parser for pasted travel confirmation emails
    │   └── bookingImport.ts          # Regex parser for pasted booking confirmations
    └── tests/                        # Rules tests (6 suites), recovery pure logic tests, recovery E2E harness
```

---

## 2. As-Built System Architecture

### 2.1 High-Level Component Topology (Actual State)

```mermaid
flowchart TB
    subgraph Mobile["Traveler Mobile App (Expo 54 / RN / Zustand)"]
        MUI["Expo Router Screens (~65 routes)"]
        MStore["20 Zustand Stores + React Query"]
        MServices["Client Services & Explore Module"]
        MPresence["PresenceService (RTDB)"]
        MLiveLoc["LiveLocationService (Opt-In Foreground GPS)"]
    end

    subgraph Portal["Operator Web Portal (React 18 / Vite / Leaflet)"]
        PUI["15 Operator Pages + Leaflet Maps"]
        PLive["livePresence.ts (RTDB + Firestore Freshness)"]
        PAuth["authStore.ts (users.role check)"]
    end

    subgraph Firebase["Firebase Backend (Project: tics-455d5)"]
        Auth["Firebase Auth"]
        FS["Cloud Firestore (~30 collections)"]
        RTDB["Firebase RTDB (/presence)"]
        Storage["Cloud Storage (profile_photos, operator gallery)"]
        CF["Cloud Functions v2 (22 functions, us-central1)"]
        FCM["Firebase Cloud Messaging"]
    end

    subgraph Providers["External APIs"]
        AvStack["AviationStack (HTTP!)"]
        OWM["OpenWeatherMap"]
        Gemini["Google Gemini 2.5 / gemini-pro"]
        GMaps["Google Maps / Directions"]
        TM["Ticketmaster"]
        Pexels["Pexels"]
        RestC["REST Countries v5"]
    end

    MUI --> MStore --> MServices
    MServices <--> FS
    MPresence <--> RTDB
    MLiveLoc --> FS
    MServices -->|"Callables"| CF
    MServices -->|"Direct Client Keys (EXPO_PUBLIC_*)"| OWM
    MServices -->|"Direct Fallback (gemini-pro)"| Gemini
    MServices -->|"Direct Client Key"| GMaps
    MServices -->|"Direct Client Key"| TM
    MServices -->|"Direct Client Key"| Pexels
    MServices -->|"Direct Client Key"| RestC

    PUI <-->|"Direct Firestore R/W (0 Callables)"| FS
    PLive <--> RTDB
    PUI <--> Storage
    PAuth <--> Auth

    CF <--> FS
    CF --> AvStack
    CF --> OWM
    CF --> Gemini
    CF --> Pexels
    CF --> FCM
```

### 2.2 Existing Subsystems & Actual Status

| Subsystem | Primary Location | Current Status | Key Architectural Reality |
|---|---|---|---|
| **Authentication & Profiles** | `frontend/src/store/useAuthStore.ts`, `Web_portal/src/store/authStore.ts`, `firebase/firestore.rules` | **Implemented with critical security flaws** | Firebase Auth (Email, Google, iOS Apple). Roles stored in `users/{uid}.role` (user-writable!). Mobile saves plaintext passwords in `SecureStore`. Portal allows public self-registration as `role: 'operator'`. |
| **Trip Management** | `frontend/src/store/tripStore.ts`, `TripInputScreen.tsx`, `firebase/functions/src/index.ts` | **Implemented, partial CRUD** | Create (manual + regex paste import) and bulk delete of completed trips work. No single-trip edit or delete. `mapTripDoc` drops 12 fields. Three conflicting status/stage calculators. |
| **Flight & Weather Monitoring** | `firebase/functions/src/index.ts` (`monitorTrips`, triggers), `flightMonitoringStore.ts`, `weatherStore.ts` | **Configured but degraded** | Backend scheduled monitoring exists (every 15m) using AviationStack (plaintext HTTP) + OpenWeather current weather. Degraded by missing secret bindings, `limit(500)` starvation bug, alert self-wiping by `aiInsights.ts`, and cascade re-triggering. |
| **Risk & Recovery** | `frontend/src/services/RecoveryService.ts`, `RecoveryTripScreen.tsx`, `Web_portal/src/pages/RecoveryPlansPage.tsx` | **Implemented, client-driven** | Strong deterministic recovery logic (34 passing unit tests) and strict Firestore rules for `recoveryPlans/{tripId}`. Runs client-side only; checklist actions are passive (do not update pickups/assignments); `RecoveryTripScreen` kills global listeners on unmount. |
| **Explore & Recommendations** | `frontend/src/modules/explore/**`, `firebase/functions/src/destinationRecommendations.ts` | **Implemented, fragmented (9 engines)** | Firestore-first `FirestoreExploreRepository` (12h cache) works cleanly without Google Places. Fragmented across 9 overlapping engines, 7 caches, and 2 incompatible save collections (`savedPlaces` vs `users/{uid}/saved` with orphaned `SavedItemsScreen`). |
| **Last Mile & Operator Coordination** | `frontend/src/screens/lastMile/*`, `frontend/src/screens/operator/*`, `Web_portal/src/pages/*` | **Implemented, split into 2 colliding flows** | Flow B (`travelRequests` + Operator Discovery + Gallery) is cleanly designed with optional trip association and strict rules. Flow A (`travelerOperators`, `rideRequests`, `assignments`, `rides`) has status vocabulary drift between web/mobile, cross-operator tenant leaks, and silent ride GPS leak. |
| **Maps, Presence & Live Location** | `PresenceService.ts`, `LiveLocationService.ts`, `Web_portal/src/lib/livePresence.ts`, `LiveMapPage.tsx` | **Implemented with 1 critical privacy leak** | RTDB presence vs opt-in foreground Firestore GPS separation is cleanly designed and unit-tested (20/20). Broken by `RideTrackingScreen.tsx:226-231` writing GPS to `assignments/{id}` even when sharing & per-ride consent are denied, plus overly broad `isOperator()` Firestore read rules. |
| **Gemini AI Assistant** | `firebase/functions/src/index.ts` (`assistantChat`), `assistant/context.ts`, `AssistantChatScreen.tsx`, `useAIHub.ts` | **Implemented, severely disconnected** | UI promises live flight/gate/weather/delay access, but `assistantChat` ignores `tripId`, never loads `flight_monitoring`, `weather_monitoring`, `alerts`, or Last Mile data, ignores `instruction`/`history`, and duplicates prompts. `useAIHub.ts` has 6 broken store reads. |
| **Notifications** | `firebase/functions/src/index.ts` (`notifyOnNewAlert`), `assignmentNotifications.ts`, `NotificationService.ts`, `usePushNotifications.ts` | **Broken / Fragmented** | `notifyAssignmentCreated`/`Updated` are dead no-ops (missing `.data()`). `usePushNotifications` misses `uid` dependency and has no deep-link listener. `NotificationService.listenToNotifications` is never called in mobile. User preferences are ignored everywhere. |
| **Analytics** | `TravelStatsService.ts`, `DashboardPage.tsx`, `exploreAnalytics` | **Partial / Unprotected** | Basic client-side counts exist; `TravelStatsService` scans all `users`; `exploreAnalytics` allows any user to delete all docs; no real platform operational health analytics. |

---

## 3. Target System Blueprint (Proposed Architecture for Phases 3–6)

> **Status:** PROPOSED — Do not implement broad structural changes until reviewed and approved.

### 3.1 Core Architectural Principles
1. **Single Authoritative Domain Logic:** Critical state transitions, flight normalization, arrival estimation, risk classification, disruption reassessment, and notification dispatch are owned by shared domain services in `firebase/functions/src/domain/` (trusted backend) with pure TypeScript shared contracts consumed by mobile and web.
2. **Strict Tenant & Ownership Isolation:** Role authorization moves from user-writable Firestore fields to verified Firebase Auth Custom Claims (`role: 'operator' | 'admin'`) plus immutable server-managed user fields. Every operator query and Firestore rule enforces `operatorId == request.auth.uid` or verified active `travelerOperators`/`travelRequests` relationship.
3. **Preserve & Strengthen Existing Subsystems:** Keep Expo Router, NativeWind, Zustand, React/Vite/Leaflet, `FirestoreExploreRepository`, `RecoveryService`, `PresenceService`, `LiveLocationService`, `travelRequests`, and existing Firebase collections wherever compatible — consolidating overlapping duplicates rather than rewriting from scratch.
4. **Meaningful Change Detection (Event-Driven, Not Poll-Storm Driven):** Monitoring writes normalized snapshots with deterministic hashes/fingerprints and status transition logs. Downstream reassessment (timeline, Last Mile ETA, weather/risk, notifications, Explore context, AI context) runs **only when a material state transition occurs**.
5. **Privacy-By-Construction:** Foreground live location remains strictly opt-in, scoped to the active relationship/operator, never silently mirrored to `assignments` on denied consent, and completely decoupled from RTDB presence and backend monitoring.

### 3.2 Target Backend Domain Service Topology (Proposed)

```text
firebase/functions/src/
├── domain/
│   ├── flight/
│   │   ├── flightNormalizer.ts       # Canonical 10-state flight status + original provider status preservation
│   │   ├── arrivalEstimator.ts       # Separates scheduled / provider-estimated / actual / calculated ETA + confidence
│   │   └── flightMonitorService.ts   # Deduplicated AviationStack client (HTTPS), transition log, freshness & quota tracking
│   ├── trip/
│   │   ├── tripLifecycleService.ts   # Canonical Draft|Upcoming|Active|Completed|Cancelled state rules + timezone/date validation
│   │   └── tripReassessmentService.ts# Orchestrates downstream reactions to material trip/flight/weather changes
│   ├── weather/
│   │   ├── weatherMonitorService.ts  # OpenWeather current + forecast (distinguished), freshness timestamps, caching
│   │   └── riskAssessmentEngine.ts   # Unified 5-tier (Informational..Critical) multi-source risk engine with expiry & dedup
│   ├── coordination/
│   │   ├── transportReassessment.ts  # Connects flight arrival + airport/terminal + accommodation + operator/directions ETA
│   │   └── operatorBridgeService.ts  # Syncs confirmed travelRequests <-> assignments/rides & enforces canonical RideStatus
│   ├── notifications/
│   │   └── notificationDispatcher.ts # Unified deduplicated dispatcher (in-app notifications + FCM + preference checks + deep links)
│   ├── assistant/
│   │   ├── assistantContextBuilder.ts# Authorized aggregator: trip + flight + weather + risks + accommodation + transport + recs
│   │   └── assistantGuardrails.ts    # Fact/estimate/suggestion tagging, rate limiting, quota handling, fallback
│   └── analytics/
│       └── operationalMetrics.ts     # Real aggregated monitoring health, provider error rates, notification & AI usage metrics
├── triggers/                         # Thin Firestore/Scheduled entry points delegating to domain/
├── callables/                        # Validated, rate-limited, role-checked onCall endpoints
└── proxies/                          # Server-side wrappers removing client-exposed third-party keys (OpenWeather, Gemini, Pexels, Places/Directions where appropriate)
```

### 3.3 Preserve / Extend / Correct / Replace Matrix

| Existing Component | Decision | Rationale |
|---|---|---|
| Expo Router navigation, NativeWind styling, Zustand architecture | **PRESERVE** | Established mobile foundation; fix route mismatches, orphan screens, and hook errors. |
| React 18 / Vite / Tailwind / Leaflet Web Portal | **PRESERVE & CORRECT** | Solid operator UI; add strict tenant scoping, fix listener leaks, unify status vocabulary, wire backend callables/validators. |
| `PresenceService.ts` + `LiveLocationService.ts` + `Web_portal/src/lib/livePresence.ts` | **PRESERVE & HARDEN** | Privacy-first RTDB + opt-in foreground GPS architecture is strong (20/20 tests). Remove silent GPS write in `RideTrackingScreen.tsx:226-231` and restrict Firestore/RTDB read rules to active operator relationships. |
| `FirestoreExploreRepository` + `FirestoreExploreNormalizer` | **PRESERVE & EXTEND** | Clean Firestore-first fallback independent of Google Places. Extend with optional trip/weather/disruption context overlay and unify save collections. |
| `TravelRequestService` + `travelRequests` + Operator Discovery + Gallery | **PRESERVE & EXTEND** | Cleanest domain lifecycle and rules in the app; supports trip-free discovery. Bridge confirmed bookings to Last Mile coordination and add cancellation/completion notifications. |
| `RecoveryService.ts` + `recoveryPlans/{tripId}` | **EXTEND TO BACKEND** | Strong pure logic (34 tests) and rules. Share rules with backend `tripReassessmentService`, fix cancelled-flight deadlock and UI transition crash, make checklist actions trigger real updates. |
| `monitorTrips` & `autoCompleteTrips` | **CORRECT & STRENGTHEN** | Fix `limit(500)` starvation, missing secrets, HTTPS for AviationStack, alert self-wipe, cascade loop, and missing composite index. |
| `assignmentNotifications.ts` | **CORRECT** | Fix missing `.data()` on v2 snapshots and align with canonical `RideStatus` + unified notification dispatcher. |
| `assistantChat` + `assistant/context.ts` | **CORRECT & EXTEND** | Fix ignored `tripId`/`instruction`/`history`, duplicate user message, HTTP 429 fallback, and inject live flight/weather/risk/Last Mile/accommodation context. Separate structured Explore AI callable from conversational chat. |
| `frontend/src/services/ai/intelligence/*` (~3,900 LOC), legacy `RecommendationEngine.ts`, `RecommendationCacheService.ts`, `ExploreLoadingOrchestrator.ts`, `RideRequestScreen.tsx`, `operator/TripTimelineScreen.tsx` | **DEPRECATE / REMOVE (with approval)** | 100% dead or superseded competing implementations causing maintenance drag and confusion. |
| `frontend/src/modules/explore/services/ai/GeminiService.ts` direct `gemini-pro` client REST fallback | **REPLACE** | Remove client-exposed `EXPO_PUBLIC_GEMINI_API_KEY` and deprecated `gemini-pro`; route all AI through authenticated backend callable with rate limiting. |
| `Web_portal/src/pages/RegisterPage.tsx` open operator self-registration | **REPLACE (with approval)** | Replace unrestricted public `role: 'operator'` write with verified onboarding/approval workflow backed by Firebase Auth Custom Claims. |

---

## 4. Architectural Decision Records (ADRs)

### ADR-001: Move Role Authorization to Server-Managed Claims + Immutable `users.role`
- **Problem:** `firestore.rules:50-68` allows any signed-in user to create/update `users/{uid}.role` to `'operator'` or `'admin'`, and `RegisterPage.tsx` publicly creates `role: 'operator'` accounts.
- **Decision:** Lock `users/{uid}.role` and `users/{uid}.premium` as server-only in Firestore rules; issue Firebase Auth Custom Claims (`role: 'operator' | 'admin'`, `operatorId`) via an authenticated admin/onboarding Cloud Function, with a backward-compatible read fallback to `users/{uid}.role` during rollout.
- **Consequences:** Eliminates global privilege escalation and eliminates 3 Firestore `get()`/`exists()` calls per rule evaluation in `isOperator()`. Requires an approval-gated operator onboarding flow and one-time claim backfill for existing operators. *(Requires explicit user approval before deploying security model change.)*

### ADR-002: Enforce Strict Multi-Operator Tenant Isolation
- **Problem:** `isOperator()` currently grants global read/write across `trips`, `assignments`, `drivers`, `rides`, `rideRequests`, `travelerOperators`, `travelerLocations`, and `operators` (delete).
- **Decision:** Scope all operator reads/writes on operational collections (`drivers`, `assignments`, `rides`, `rideRequests`, `travelRequests`, `recoveryPlans`) to `operatorId == request.auth.uid`, and scope traveler reads (`trips`, `travelerLocations`, RTDB `presence`) to operators with an active `travelerOperators` or confirmed `travelRequests` link (via deterministic link doc `travelerOperators/{travelerId}_{operatorId}` enabling O(1) `exists()` checks in rules).
- **Consequences:** Prevents cross-operator data leakage and honors `PrivacyScreen.tsx:92`. Requires deterministic relationship doc IDs or mirrored `activeOperatorIds` array on `travelerLocations`/`trips` (non-destructive additive backfill). *(Requires explicit approval before rule/data migration.)*

### ADR-003: Single Authoritative Backend Intelligence & Event Reassessment Pipeline
- **Problem:** Flight status, trip lifecycle, weather risk thresholds, and recovery checks are duplicated inconsistently across mobile screens, `tripStatus.ts`, `RecoveryService.ts`, `Web_portal`, and Cloud Functions; `writeAIAlerts` wipes deterministic alerts every 15 minutes.
- **Decision:** Establish `firebase/functions/src/domain/` as the authoritative engine for flight normalization, arrival estimation, weather/risk assessment, trip status transitions, and change-driven downstream reassessment. Preserve deterministic provider alerts separately from optional AI enrichment so AI failures or cycles never wipe verified alerts.
- **Consequences:** Guarantees mobile app, operator portal, notifications, and Gemini assistant always see identical, verified travel state without keeping the mobile app open.

### ADR-004: Unify `assignments` Status Vocabulary & Bridge `travelRequests` ↔ Last Mile
- **Problem:** Web portal writes `en_route`/`arrived` while mobile writes `driver_arrived`/`ride_started`/`near_destination`; confirming a `travelRequest` never creates a `travelerOperators` link; `trips.lastMileStatus` mixes `'pending'`, `'assigned'`, `'scheduled'`, `'in_progress'`, `'completed'`.
- **Decision:** Standardize a single canonical `AssignmentStatus` (`assigned | driver_en_route | driver_arrived | in_progress | near_destination | completed | cancelled`) with backward-compatible read mappers for legacy strings (`en_route`, `arrived`, `ride_started`), and route assignment transitions + completion (`assignments` → `rides` + `rideRequests` + `trips.lastMileStatus`) through an atomic backend callable or transactional service. Automatically establish/sync operator coordination context when a trip-linked `travelRequest` is confirmed.
- **Consequences:** Eliminates status drift and broken tabs between Web Portal and Mobile while preserving all existing documents.

### ADR-005: Separate Conversational Assistant (`assistantChat`) from Structured Explore AI (`exploreDiscoverAI`)
- **Problem:** `AIDiscoveryEngine` and `GeminiService` hijack `assistantChat` with internal JSON prompts, hitting its 2,000-char limit and polluting user conversation history in Firestore; `GeminiService` falls back to direct client `gemini-pro` with an exposed `EXPO_PUBLIC_GEMINI_API_KEY`.
- **Decision:** Keep `assistantChat` strictly for traveler conversations grounded in full authorized backend context (`trips`, `flight_monitoring`, `weather_monitoring`, `alerts`, `recoveryPlans`, `travelRequests`, `assignments`, `accommodation`, `preferences`), and create a dedicated stateless callable `exploreDiscoverAI` (server-side `GEMINI_API_KEY`, rate-limited, validated JSON schema) for Explore natural-language discovery and feed ranking. Remove direct client Gemini calls.
- **Consequences:** Eliminates chat history pollution, removes exposed client Gemini key, enforces server-side quotas/validation, and delivers genuinely context-aware travel assistance.

### ADR-006: Consolidate Dual Save Collections & Unified Notification Inbox
- **Problem:** Places save to `savedPlaces` while recommendations/alerts save to `users/{uid}/saved` (and `SavedItemsScreen` is orphaned). Meanwhile, `alerts` and `notifications` are disconnected, and `NotificationService.listenToNotifications` is never called on mobile.
- **Decision:** Preserve `users/{uid}/saved` as the canonical user-scoped saved-items collection (with item types `destination | recommendation | alert | event`) while maintaining backward-compatible read merge from `savedPlaces` until migrated, and expose a unified `/saved` screen with category tabs. Unify mobile inbox/push to consume both `alerts` and `notifications`, enforce `users/{uid}.notificationPreferences` in backend dispatch, and add `expo-notifications` deep-link response handling.
- **Consequences:** No saved items are lost or unreachable, and operator updates (`travel_request_response`, `recovery_response`, `driver_assigned`) actually reach travelers in-app and via push.

### ADR-007: Eliminate Plaintext Credential Storage & Client-Exposed Private API Keys
- **Problem:** Mobile stores plaintext passwords in `SecureStore` (`useAuthStore.ts:212-213`), enables `usesCleartextTraffic: true`, commits `Web_portal/.env` to git, and bundles `EXPO_PUBLIC_GEMINI_API_KEY`, `EXPO_PUBLIC_OPENWEATHER_API_KEY`, `EXPO_PUBLIC_PEXELS_API_KEY`, `EXPO_PUBLIC_RESTCOUNTRIES_API_KEY`, and `EXPO_PUBLIC_TICKETMASTER_API_KEY` into client binaries.
- **Decision:** Rely exclusively on Firebase Auth's native persistent session tokens (remove plaintext password storage); disable `usesCleartextTraffic` in release builds; remove `Web_portal/.env` from git tracking and rotate exposed credentials; route private third-party API calls (Gemini, OpenWeather, Pexels, Ticketmaster, REST Countries) through cached Cloud Function proxies while restricting client Google Maps keys by Android package+SHA1 / iOS bundle ID.
- **Consequences:** Significantly reduces credential theft, quota abuse, and compliance risk. *(Credential rotation & git history cleanup require explicit user action/approval.)*
