# TICS — Data Flow Map (Current vs Target Architecture)

> **Document Status:** Living Engineering Document — Post-Remediation Flows (Locally & Emulator Verified; Not Deployed)  
> **Last Verified:** 2026-11-19
>
> **Remediation Highlights Implemented (2026-11-19):**
> - `RideTrackingScreen.tsx` now strictly gates all GPS writes (`assignments` & `travelerLocations`) behind `sharingEnabled || rideConsent === 'granted'`.
> - `useAuthStore.ts` no longer persists plaintext passwords and purges legacy stored credentials + unregisters push tokens on sign-out.
> - `firebase/functions/src/domain/` implements normalized flight status (`flightNormalizer.ts`), unified 5-tier risk assessment (`riskAssessment.ts`), and deduplicated preference-aware `notificationDispatcher.ts`.
> - `bridgeConfirmedTravelRequest` automatically syncs confirmed trip-linked `travelRequests` into canonical `travelerOperators/{travelerId}_{operatorId}` links.
> - `assistantChat` loads authorized live `trips`, `flight_monitoring`, `weather_monitoring`, `alerts`, `recoveryPlans`, accommodation, and Last Mile context; Explore AI runs through stateless `exploreDiscoverAI`.
> - Mobile `/saved` (`SavedPlacesScreen.tsx`) unifies `savedPlaces` + `users/{uid}/saved`; `AlertsCenterScreen` + `_layout.tsx` wire `NotificationService.listenToNotifications` + push deep links.

---

## 1. Authoritative Data Ownership Matrix

| Domain Entity | Primary Collection(s) | Current Writers (As-Built) | Target Authoritative Owner (Blueprint) | Consumers |
|---|---|---|---|---|
| **User Profile & Preferences** | `users/{uid}` | Mobile (`useAuthStore`, `EditProfile`, `NotificationsSettings`, `ExploreService`), Web (`authStore`, `OperatorProfilePage`, `GalleryManager`), Functions (`ensureUserDoc`, `registerPushToken`, `submitAppRating`) | **User-owned profile fields:** Mobile/Web (strict whitelist). **Server-owned fields (`role`, `premium`, `travel_behavior`, `totalXP`):** Cloud Functions only. | Mobile, Web Portal, Functions |
| **Trips** | `trips/{tripId}` | Mobile (`tripStore`, `TripInput`, `JourneyCoordinator`), Web (`AssignPickupPage`), Functions (`seedTripArtifactsOnCreate`, `autoCompleteTrips`, `onFlightMonitoringUpdate`, `syncFromEmail`, `importFromBooking`) | **User itinerary fields:** Mobile (validated) & Import Callables. **Lifecycle & monitoring fields (`status` auto-transitions, `monitoringStatus`, `lastMileStatus`, `lastSyncedAt`):** Cloud Functions only. | Mobile, Portal (scoped), Functions, AI Assistant |
| **Flight Intelligence** | `flight_monitoring/{tripId}` (+ transition subcollection `history`) | Functions (`writeFlightMonitoringForTrip`, `autoCompleteTrips`) | **Cloud Functions only** (`flightMonitorService` — AviationStack HTTPS + normalizer + arrival estimator) | Mobile, Portal (scoped), Risk Engine, Transport Reassessment, AI Assistant |
| **Weather & Environmental** | `weather_monitoring/{tripId}` | Functions (`writeWeatherForTrip`) — *plus uncached client calls in 3 mobile files* | **Cloud Functions only** (`weatherMonitorService` — OpenWeather current + forecast, cached) | Mobile, Portal (scoped), Risk Engine, Explore Context, AI Assistant |
| **Risks & Disruption Alerts** | `alerts/{alertId}` (+ proposed `risks/{riskId}` or structured `trips/{tripId}/risks`) | Functions (`generateWeatherAlerts`, `writeFlightMonitoringForTrip`, `aiInsights` — *which wipes prior alerts!*) | **Cloud Functions only** (`riskAssessmentEngine` — deduplicated, expiring, separated from AI tips) | Mobile (`alertStore`), Portal (scoped), Recovery Engine, Notifications, AI Assistant |
| **Recovery Plans** | `recoveryPlans/{tripId}` | Mobile (`RecoveryService`) + Web (`RecoveryPlansPage` writes `operatorResponse`) | **Shared domain rules:** Backend `tripReassessmentService` creates/refreshes plans; Traveler owns acceptance/actions; Assigned Operator owns `operatorResponse`. | Mobile (`RecoveryTripScreen`), Portal (`RecoveryPlansPage`), AI Assistant |
| **Destinations & Explore** | `destinations/{id}`, `exploreCategories`, `events` | Seed scripts, Mobile (`popularity` increment) | **Catalog:** Admin/Curated seed + Functions. **Client reads:** `FirestoreExploreRepository` (12h cache). | Mobile Explore, `destinationRecommendations`, AI Discovery |
| **Saved Items** | `savedPlaces` (Explore) **AND** `users/{uid}/saved` (Recs/Alerts/AI) *(SPLIT)* | Mobile (`ExploreService`, `saveStore` via `saveItem` callable) | **Unified:** `users/{uid}/saved/{itemKey}` (typed: `destination`, `recommendation`, `alert`, `event`) with backward-compatible read migration from `savedPlaces`. | Mobile (`/saved`), Explore Personalization, AI Context |
| **Operator Discovery & Travel Requests** | `users/{opId}` (+ `operators/{opId}` ratings), `travelRequests/{id}` | Mobile (`TravelRequestService`, `OperatorDetailsScreen`), Web (`OperatorProfilePage`, `GalleryManager`, `TravelRequestsPage`) | **Canonical Operator Profile:** `operators/{opId}` (public) separated from private `users/{opId}`. **Travel Requests:** Strict state machine across Traveler & Assigned Operator. | Mobile, Web Portal, Notifications |
| **Last Mile Pickups & Rides** | `travelerOperators`, `rideRequests`, `assignments`, `rides`, `drivers` | Mobile (`OperatorService`, `RideRequestService`, `RideStatusService`), Web (`RideRequestsPage`, `AssignPickupPage`, `LiveOperationsPage`, `TravelerManagementPage`, `DriversPage`) | **Atomic transitions** via Cloud Functions / transactional services enforcing single `AssignmentStatus` enum and syncing `rideRequests` + `assignments` + `rides` + `trips.lastMileStatus`. | Mobile, Web Portal (strictly tenant-scoped), Notifications |
| **Presence & Live Location** | RTDB `/presence/{uid}/{deviceId}` & Firestore `travelerLocations/{uid}` | Mobile (`PresenceService`, `LiveLocationService`) — *plus silent leak to `assignments` in `RideTrackingScreen`* | **Mobile opt-in only** (strict separation: RTDB presence ≠ Firestore opt-in foreground GPS). Read-scoped strictly to owner + active assigned operator. | Web Portal (`LiveMapPage`), Mobile (`PrivacyScreen`) |
| **Notifications** | `notifications/{id}` + FCM push | Mobile (`NotificationService`), Web (`TravelRequestsPage`, `RecoveryPlansPage`), Functions (`notifyOnNewAlert`, broken `assignmentNotifications`) | **Cloud Functions `notificationDispatcher`** (single deduplicated pipeline honoring `notificationPreferences`, writing inbox + sending FCM with deep-link payload). | Mobile Inbox & Push, Web Portal |
| **AI Conversations** | `users/{uid}/conversations/{cid}/messages` (+ legacy `assistant_conversations`) | Functions (`assistantChat`) | **Single canonical path** `users/{uid}/conversations/{cid}/messages` for user chat only; stateless `exploreDiscoverAI` for Explore JSON calls. | Mobile (`AssistantChatScreen`) |

---

## 2. Authentication, Presence & Opt-In Live Location Flow (Preserved Privacy Architecture)

```mermaid
sequenceDiagram
    participant U as Traveler Mobile App
    participant Auth as Firebase Auth
    participant RTDB as Firebase RTDB (/presence)
    participant FS as Cloud Firestore (travelerLocations)
    participant Portal as Operator Portal (LiveMapPage)

    U->>Auth: Sign In (Email / Google / Apple)
    Auth-->>U: Persistent Session Token (No plaintext password stored)

    par Independent Presence (No GPS permission needed)
        U->>RTDB: onDisconnect().remove() + set /presence/{uid}/{deviceId} {state:'online', lastSeen}
        loop Every 30s while active
            U->>RTDB: Heartbeat lastSeen (or state:'background' on AppState change)
        end
    and Opt-In Foreground Location (Default OFF)
        Note over U: User explicitly enables sharing in PrivacyScreen or Ride Consent
        U->>FS: set travelerLocations/{uid} {lat, lng, accuracy, sharing:true, status:'live', source}
        Note over U: App backgrounded -> stop GPS watch, set status:'background'
        Note over U: User revokes / denies -> deleteField() coords, sharing:false, status:'disabled'
    end

    Portal->>RTDB: onValue /presence/{linkedTravelerId}
    Portal->>FS: onSnapshot travelerLocations/{linkedTravelerId}
    Note over Portal: livePresence.ts evaluates presence & GPS freshness independently<br/>(online never fakes live GPS; destination coords never plotted as GPS)

    U->>FS: Sign-Out: stopSharingForSignOut() -> delete coords
    U->>RTDB: Sign-Out: stopPresence({removeNode:true})
    U->>Auth: Sign-Out (+ remove push token)
```

> **Critical As-Built Deviation to Fix in Phase 3:** `RideTrackingScreen.tsx:221-231` currently bypasses the opt-in gate above and writes live GPS directly to `assignments/{id}` even when consent is denied.

---

## 3. Flight Delay & Disruption Cascade Flow (Target Connected Architecture)

This diagram shows the **Target Phase 4 Connected Flow** triggered when `monitorTrips` or `refreshTripMonitoring` detects a material flight change (compared to today's disconnected flow where `writeAIAlerts` wipes deterministic alerts and downstream Last Mile/AI/Explore are never notified):

```mermaid
flowchart TD
    Sched["monitorTrips (15m Schedule) / refreshTripMonitoring"] --> Fetch["1. Fetch AviationStack (HTTPS) + Validate Payload"]
    Fetch --> Norm["2. FlightStatusNormalizer (10 canonical states + raw provider status)"]
    Norm --> Diff{"3. Material Change Detected?\n(status, delay delta >=15m, gate/terminal, ETA shift)"}
    Diff -->|"No change"| Fresh["Update lastSyncedAt / freshness only (Stop)"]
    Diff -->|"Material change"| WriteF["4. Update flight_monitoring/{tripId} + append statusTransition"]
    WriteF --> ETA["5. ArrivalEstimator\n(scheduled vs provider-estimated vs actual vs calculated + confidence)"]
    ETA --> Reassess["6. tripReassessmentService (Idempotent per tripId + changeHash)"]

    Reassess --> Act["7. Assess Affected Trip Schedule / Activities / Check-in"]
    Reassess --> Trans["8. Reassess Airport-to-Accommodation Transport\n(destinationAirport + terminal + hotel + Directions ETA + active assignment/request)"]
    Reassess --> Risk["9. Reassess Weather & Unified Risk Engine\n(current + forecast + flight/transport severity)"]
    Reassess --> Recov["10. Create / Refresh recoveryPlans/{tripId}\n(preserve history, avoid duplicate churn)"]

    Act --> TripOv["11. Update trips/{tripId} Summary & monitoringStatus"]
    Trans --> TripOv
    Risk --> Notif["12. Unified NotificationDispatcher\n(deduped, preference-checked, prioritized, deep-linked)"]
    Recov --> Notif
    TripOv --> Context["13. Refresh Context Available to:\n- Mobile Dashboard / Monitoring / Last Mile\n- Operator Portal (assigned operator)\n- Explore Contextual Recommendations\n- Gemini Assistant Backend Context"]
```

---

## 4. Last Mile, Independent Operator Discovery & Portal Coordination Flow

### Current State (Split & Colliding)
```text
Flow A (Trip-Required):
  LastMileCoordination -> OperatorSelect (writes travelerOperators, ALSO jumps to DescribeTrip!)
  -> DestinationSelect (hardcodes 'Airport arrival', broken manual submit)
  -> rideRequests -> Portal RideRequestsPage/AssignPickupPage -> assignments (en_route/arrived)
  -> Mobile RideTrackingScreen (driver_arrived/ride_started) -> rides (never updates rideRequests or trip!)

Flow B (Trip-Optional — Cleanest Today):
  Dashboard -> OperatorDiscovery (/operator/discover) -> OperatorDetails -> DescribeTrip
  -> OperatorMatching -> RequestConfirm -> travelRequests (pending)
  -> Portal TravelRequestsPage (accepted w/ proposal OR declined)
  -> Mobile TravelRequestTracking (confirmed -> completed, attach to trip)
  [DISCONNECT: Confirmed travelRequest NEVER links travelerOperators or Last Mile pickup!]
```

### Target Unified Coordination Flow (Phase 4)
1. **Trip-Free Discovery Preserved:** Travelers browse `operators` (public catalog + gallery), view availability/services, and submit `travelRequests` with `tripId: null` or linked to a trip.
2. **Proposal & Confirmation Bridge:** When a traveler confirms a `travelRequest` that has a `tripId` (or later attaches a confirmed request to a trip), a backend trigger/callable automatically ensures the `travelerOperators/{travelerId}_{operatorId}` relationship doc exists so the operator gains scoped access to that trip's arrival status and the traveler immediately sees their confirmed operator in Last Mile Coordination.
3. **Airport-to-Accommodation Handoff:** `DestinationSelectScreen` pre-fills pickup from `trip.destinationAirport` (name, coordinates, terminal, flight ETA from `flight_monitoring/{tripId}`) and suggests `trip.hotels[0]` as drop-off, computing a real route estimate via Directions (clearly labeled as *Suggested Route Estimate*, never as a confirmed booking).
4. **Canonical Atomic Assignment Lifecycle:**
   - `Suggested Transport` → `Submitted Request (rideRequests/travelRequests: pending)` → `Operator Proposal (accepted)` → `Confirmed Arrangement (confirmed)` → `Driver Assigned (assignments: assigned → driver_en_route → driver_arrived → in_progress → near_destination)` → `Completed Journey (completed + rides record + trip.lastMileStatus synced)`.
   - All assignment status transitions run through a shared validated transition handler so Mobile and Web Portal never drift.

---

## 5. Explore & Context-Aware Recommendation Flow

### Current State
- **Dashboard `PopularDestinations`:** Calls `generateDestinationRecommendations` callable (full `destinations` scan + up to 25 OpenWeather + 25 Pexels + 11 Gemini calls; 24h cache in `users/{uid}/recommendationCache`, broken cache-hit shape).
- **Explore Home (`useExplore`):** Reads `destinations` once per 12h into `FirestoreExploreRepository` (AsyncStorage + memory) and computes Trending, Popular, Weekend Escapes, Categories, Nearby, Journey Feed locally — with **zero** trip/weather/disruption context. Meanwhile `useAIDiscoveryFeed` runs in parallel, calling `assistantChat` and direct client OpenWeather + Ticketmaster.
- **Ask AI (`useAIDiscovery`):** Bypasses `FirestoreExploreRepository`, loads all destinations uncached via `DestinationsService`, hits `assistantChat` (fails >2000 chars), falls back to client `gemini-pro` REST, drops to `FallbackEngine`, and renders blank cards due to UI field mismatch.

### Target Flow (Phase 4)
1. **Single Catalog Layer:** All Explore surfaces (`ExploreHome`, `Search`, `NearMe`, `Ask AI`, `AI Discovery Feed`) read from `FirestoreExploreRepository` (12h cached Firestore dataset) — zero redundant full collection scans.
2. **Contextual Overlay:** Inject active trip destination, travel dates, duration, backend `weather_monitoring`, active risks, budget, saved items, and preferences into ranking and explanation generation (every card carries explicit `reason`, `source`, `freshness`, and actionable next step).
3. **Dedicated Backend AI Callable (`exploreDiscoverAI`):** Replaces direct client `gemini-pro` and stops polluting `assistantChat` history; server-side `GEMINI_API_KEY` + candidate ID grounding + rule-based fallback when Gemini is unavailable.
4. **Unified Saved Items:** All bookmark buttons write to `users/{uid}/saved` (and display in unified `/saved` screen).

---

## 6. Context-Grounded Gemini Travel Assistant Flow

```mermaid
flowchart LR
    Q["Traveler Question\n(AssistantChatScreen)"] --> Validate["Callable: assistantChat\n(Auth + Input Validation + Rate Limit)"]
    Validate --> Agg["Authorized Backend Context Aggregator\n(Scoped strictly to req.auth.uid)"]

    Agg --> C1["trips/{tripId}\n(active/selected/upcoming)"]
    Agg --> C2["flight_monitoring/{tripId}\n(normalized status, gate, terminal, ETAs, freshness)"]
    Agg --> C3["weather_monitoring/{tripId}\n(current vs forecast, risk level)"]
    Agg --> C4["alerts & risks\n(active disruptions + severity)"]
    Agg --> C5["recoveryPlans/{tripId}\n(active plan & operator note)"]
    Agg --> C6["travelRequests & assignments\n(confirmed transport / driver ETA)"]
    Agg --> C7["users/{uid}\n(preferences, recent history — last N desc)"]

    C1 & C2 & C3 & C4 & C5 & C6 & C7 --> Prompt["Structured Fact-Tagged Prompt\n(Verified Facts vs Estimates vs Unavailable)"]
    Prompt --> Gemini["Gemini 2.5 Flash\n(429/5xx -> Flash-Lite -> Graceful Degradation)"]
    Gemini --> Guard["Response Validator\n(Never save raw error strings as chat history)"]
    Guard --> Persist["Save Turn to users/{uid}/conversations/{cid}/messages"]
    Persist --> Q
```

---

## 7. Unified Notification Flow (Target Phase 5)

```text
Domain Events (Flight status/delay/cancel, Severe weather/risk, Trip reminder,
               Transport/assignment update, Travel request proposal/confirm/cancel,
               Recovery assistance/operator response)
        │
        ▼
Backend notificationDispatcher(event)
  1. Check idempotency key (prevent duplicate alerts/pushes across 15m cycles)
  2. Check users/{uid}.notificationPreferences (always allow critical safety/cancellation unless muted)
  3. Write structured doc to notifications/{deterministicId} (priority, read:false, expiresAt, deepLink)
  4. Send FCM push to users/{uid}.devicePushTokens (with deepLink data payload)
  5. Prune invalid/unregistered FCM tokens on failure (never fail the parent travel workflow!)
        │
        ├──▶ Mobile App: In-app Notification Inbox + expo-notifications response listener -> deep link to route
        └──▶ Operator Portal: Real-time operator notification feed for assigned requests & recovery assistance
```
