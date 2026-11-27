# TICS — Feature Dependency Map

> **Document Status:** Living Engineering Document — Post-Remediation Connected Architecture (Locally & Emulator Verified; Not Deployed)  
> **Last Verified:** 2026-11-19
>
> **Key Connections Repaired (2026-11-19):**
> - **Profile Preferences -> Notifications:** `notificationDispatcher.ts` enforces `users/{uid}.notificationPreferences` and prunes invalid FCM tokens.
> - **Trips -> Monitoring:** `monitorTrips` query fixed against historical starvation; `syncTripOnUpdate` binds all secrets and prevents `monitoringStatus` cascade loops; `RootLayout` skips completed/cancelled trips and unused `mobility`/`transport_options`.
> - **Flights -> Weather/Risk -> Alerts -> Recovery -> AI:** `flightNormalizer.ts` + `riskAssessment.ts` + `writeAIAlerts` (preserving deterministic alerts) + `assistant/context.ts` (live trip/flight/weather/risk/recovery/Last Mile grounding).
> - **Operator Discovery (`travelRequests`) <-> Last Mile (`travelerOperators` / `assignments` / `rides`):** `bridgeConfirmedTravelRequest` syncs confirmed trip-linked requests into deterministic `travelerOperators/{travelerId}_{operatorId}`; canonical `AssignmentStatus` aligned across Mobile & Web Portal; `assignmentNotifications.ts` `.data()` defect fixed.
> - **Preserved Independent Boundaries:** Trip-free operator discovery (`/operator/discover`, `tripId: null`), RTDB presence vs opt-in foreground GPS separation, Firestore-first Explore fallback, and failure-isolated notifications all remain strictly preserved and verified.

---

## 1. Cross-Subsystem Dependency Graph (Target Connected Architecture)

```mermaid
flowchart TB
    Profile["User Profile & Preferences\n(users/{uid})"]
    Trips["Trips & Schedules\n(trips/{tripId})"]
    Flights["Flight Intelligence\n(flight_monitoring/{tripId})"]
    Weather["Weather & Environmental\n(weather_monitoring/{tripId})"]
    Accom["Accommodation\n(trips.hotels[])"]
    Risks["Unified Risk Engine\n(alerts / risks)"]
    Recovery["Recovery Management\n(recoveryPlans/{tripId})"]
    LastMile["Last Mile & Transportation\n(rideRequests, assignments, rides)"]
    Operators["Operator Discovery & Portal\n(operators, travelRequests, drivers)"]
    Presence["Presence & Opt-In Live GPS\n(RTDB /presence, travelerLocations)"]
    Explore["Explore & Recommendations\n(destinations, ExploreRepo)"]
    Notify["Unified Notification System\n(notifications + FCM)"]
    AI["Context-Aware Gemini Assistant\n(assistantChat)"]
    Analytics["Travel & Operational Analytics"]

    Profile --> Trips
    Profile --> Explore
    Profile --> Notify
    Profile --> AI

    Trips --> Flights
    Trips --> Weather
    Trips --> Accom
    Trips --> Explore
    Trips --> LastMile
    Trips --> AI
    Trips --> Analytics

    Flights -->|"Delay / Cancel / Gate / ETA"| Risks
    Flights -->|"Arrival ETA & Terminal"| LastMile
    Flights -->|"Material Transition"| Trips
    Flights --> AI

    Weather -->|"Severe / Forecast"| Risks
    Weather -->|"Conditions"| Explore
    Weather --> AI

    Accom -->|"Drop-off Coords & Check-in"| LastMile
    Accom -->|"Check-in Impact"| Recovery
    Accom --> AI

    Risks --> Recovery
    Risks --> Notify
    Risks --> Explore
    Risks --> AI
    Risks --> Analytics

    Recovery -->|"Operator Assistance / Plan"| Operators
    Recovery -->|"Pickup Time Update"| LastMile
    Recovery --> Notify
    Recovery --> AI

    Operators <-->|"Confirmed Booking <-> Assigned Operator"| LastMile
    Operators --> Notify
    Operators --> Analytics

    Presence -->|"Scoped to Active Linked Operator"| Operators
    LastMile -->|"Optional Ride Consent Only"| Presence
    LastMile --> Notify
    LastMile --> AI

    Explore --> AI
    Notify --> Analytics
```

---

## 2. Subsystem Dependency & Gap Matrix (As-Built vs Target)

| Upstream Subsystem | Downstream Consumer | Current Connection (As-Built) | Target Connection (Blueprint) | Change-Detection Rule (Avoid Churn) |
|---|---|---|---|---|
| **User Profile & Preferences** | Notifications | **DISCONNECTED** — `notificationPreferences` written in UI, never read by backend or mobile. | Backend `notificationDispatcher` filters non-critical pushes by user preferences. | Read on dispatch; no cascade writes. |
| **User Profile & Preferences** | Explore & AI | **PARTIAL** — `destinationRecommendations` reads home country/history; `assistantChat` reads name/email only (`saveUserMemory` never called). | Inject travel style, budget, saved items (`users/{uid}/saved`), and preferences into Explore ranking & AI context. | Invalidate user recommendation cache on preference/save change. |
| **Trips** | Flight & Weather Monitoring | **DEGRADED** — `monitorTrips` runs every 15m but starves past 500 trips and monitors completed/disabled trips; `syncTripOnUpdate` lacks secrets. | Trigger monitoring on trip create/material edit (`flightNumber`, `departureTime`, `arrivalTime`, `from`, `to`); stop monitoring on `completed`/`cancelled`/`monitoringEnabled: false`. | Adaptive polling cadence; skip if trip is terminal (`completed`/`cancelled`). |
| **Trips** | Last Mile & Operator Portal | **PARTIAL / UNSCOPED** — Portal reads all trips globally; `trips.lastMileStatus` vocabulary conflicts (`pending`/`assigned` vs `scheduled`/`in_progress`). | Sync canonical `lastMileStatus` atomically from `travelRequests`/`rideRequests`/`assignments`; enforce operator scoping via active link. | Update trip summary only on lifecycle transitions. |
| **Flight Intelligence** | Trip Overview & Timeline | **PARTIAL** — `onFlightMonitoringUpdate` sets `monitoringStatus`, but triggers cascade loop into `syncTripOnUpdate`; `TravelMonitoringScreen` ignores `arrivalActual`. | Update `trips.monitoringStatus` & `estimatedArrivalTime` without re-triggering external API fetch (guarded by change hash). | Trigger downstream only on status change, gate/terminal change, or delay delta `>= 15m`. |
| **Flight Intelligence** | Last Mile & Airport Transport | **DISCONNECTED** — `LastMileCoordinationScreen` & `DestinationSelectScreen` never read `flightMonitoringStore` or `trip.destinationAirport`; `mobility` & `transport_options` are empty. | Pre-populate airport pickup from `destinationAirport` + terminal + revised arrival ETA; notify assigned operator/traveler if delay shifts pickup window by `>= 15m`; recalculate suggested route ETA. | Reassess only when revised arrival shifts by `>= 15m` or flight cancels/diverts. |
| **Flight Intelligence** | Recovery Plans | **PARTIAL (CLIENT-ONLY)** — `RecoveryService` runs only when user opens `RecoveryTripScreen`; blocked if `trip.status === 'canceled'`. | Backend `tripReassessmentService` creates/updates `recoveryPlans/{tripId}` automatically on delay `> 30m` or cancellation (even if flight status is `cancelled`), preserving `history[]`. | Content-stable refresh (`shouldRefreshPlan` by disruption type & severity). |
| **Flight Intelligence** | Gemini AI Assistant | **DISCONNECTED** — `assistantChat` never reads `flight_monitoring/{tripId}`. | Inject normalized flight status, raw provider status, scheduled/estimated/actual times, gate, terminal, freshness into `assistantContextBuilder`. | Read live snapshot on every `assistantChat` call (no precompute needed). |
| **Weather Intelligence** | Risk Assessment & Recovery | **FRAGMENTED** — 4 conflicting risk threshold scales across backend, `TravelMonitoringScreen`, `RecoveryService`, `DisruptionAlertScreen`; forecast unused. | Single backend `riskAssessmentEngine` using OpenWeather current + forecast (distinguished), mapping to canonical 5-tier scale (`Informational | Low | Moderate | High | Critical`). | Emit/update risk only on tier crossing or severe condition start/resolution. |
| **Weather Intelligence** | Explore Recommendations | **BROKEN/PARTIAL** — `FirestoreExploreRepository` ignores weather; `AIDiscoveryEngine` never populates `weatherSuitability`; `destinationRecommendations` lacks `OPENWEATHER_API_KEY` secret binding. | Supply cached destination weather summary & severe-weather flag to Explore contextual cards and recommendations. | Destination-level weather cache (30–60m TTL). |
| **Accommodation (`trips.hotels`)** | Last Mile & Recovery | **DISCONNECTED** — `TripInputScreen` never captures accommodation; `BookingsDetailsScreen` has dead `hotel` variable; `DestinationSelectScreen` never suggests hotel drop-off. | Allow optional accommodation entry/editing on Trip; pre-suggest as Last Mile drop-off; check hotel check-in impact on late arrival in Recovery & AI Assistant. | Reassess road ETA only if accommodation coordinates or arrival ETA change. |
| **Operator Discovery (`travelRequests`)** | Last Mile (`travelerOperators` / `assignments`) | **DISCONNECTED / COLLIDING** — Confirming a trip-linked `travelRequest` never creates `travelerOperators`; `OperatorSelectScreen` forces `describe-trip` flow. | Confirming or attaching a trip-linked `travelRequest` auto-syncs `travelerOperators` so Last Mile pickup & scoped portal visibility work seamlessly. Standalone requests remain trip-free (`tripId: null`). | Trigger on `travelRequests` transition to `confirmed` or `tripId` attach. |
| **Last Mile (`assignments` / `rides`)** | Mobile & Portal Sync | **BROKEN** — `notifyAssignmentCreated`/`Updated` are dead no-ops; `LiveOperationsPage` & mobile use different status names; completing a ride in Portal doesn't create `rides` doc; completing in Mobile doesn't update `rideRequests` or `trips`. | Single canonical `AssignmentStatus` + shared transition helper syncing `assignments`, `rideRequests`, `rides`, `trips.lastMileStatus`, and `notifications`. | Emit notifications on status transitions only (`assigned`, `driver_en_route`, `driver_arrived`, `in_progress`, `completed`, `cancelled`). |
| **Presence & Live Location** | Operator Portal & Background Monitoring | **MOSTLY CLEAN (1 PRIVACY LEAK)** — RTDB presence and opt-in foreground GPS are properly decoupled from backend monitoring; broken by `RideTrackingScreen.tsx:226-231` unconditional GPS write to `assignments` and global `isOperator()` read rules. | Strictly gate ALL GPS writes (both `travelerLocations` and `assignments`) by explicit opt-in consent; scope operator reads to linked travelers; keep backend flight/weather monitoring 100% independent. | Foreground GPS throttled (`>= 10s` or `>= 25m`); RTDB heartbeat 30s. |
| **All Subsystems** | Unified Notifications | **BROKEN / SPLIT** — `alerts` sends FCM spam every 15m; `notifications` never listened to on mobile; `assignmentNotifications` dead; no deep linking. | All domain events flow into `notificationDispatcher` with deterministic dedup keys, priority levels, expiry, user preference checks, and deep-link routes. | Deduplicate per `(eventType, entityId, changeFingerprint)`. |

---

## 3. Non-Dependencies (Explicit Architectural Boundaries to Preserve)

To avoid over-coupling and regressions, the following boundaries **must remain independent**:

1. **Trip-Free Operator Discovery & Travel Requests:** A traveler MUST be able to discover operators, inspect galleries, and create/confirm/complete a `travelRequest` without creating a `Trip` first (`tripId: null`).
2. **Backend Monitoring vs Foreground Presence/GPS:** `monitorTrips`, `autoCompleteTrips`, risk assessment, and push alerts MUST operate purely in Firebase Cloud Functions without requiring the traveler to open TICS or enable location sharing.
3. **RTDB Presence vs Live GPS Sharing:** Being `online` in RTDB `/presence` MUST NEVER imply or fabricate live GPS coordinates. Destination/airport coordinates MUST NEVER be plotted as live traveler GPS.
4. **Explore Fallback vs Google Places:** Explore (`ExploreHome`, `Search`, `NearMe`, `Categories`, `Weekend Escapes`) MUST remain fully functional on `FirestoreExploreRepository` with Google Places disabled or unavailable.
5. **Notification Failure Isolation:** Any FCM or in-app notification failure MUST be logged and isolated so it never aborts flight monitoring, trip updates, recovery updates, or operator request transitions.
6. **Deterministic Operations vs LLM Availability:** Flight status normalization, risk severity classification, trip lifecycle transitions, and Last Mile state machines MUST NEVER depend on Gemini being online or returning valid JSON.

---

## 4. Shared Mobile ↔ Web Portal Contract Surfaces

Changes to any of the following schemas or state machines **affect both `frontend/` and `Web_portal/` (plus `firebase/firestore.rules`)** and must always be updated together:

1. `travelRequests` schema & 6-state machine (`pending | accepted | confirmed | completed | declined | cancelled`).
2. `assignments` schema & canonical status vocabulary (`assigned | driver_en_route | driver_arrived | in_progress | near_destination | completed | cancelled` + legacy read adapters).
3. `rideRequests` & `rides` schemas and completion synchronization.
4. `trips` shared fields (`status`, `monitoringStatus`, `lastMileStatus`, `assignmentId`, `departureTime`, `arrivalTime`, `destinationAirport`, `hotels`).
5. `recoveryPlans/{tripId}` schema & 5-state machine (`active | accepted | completed | dismissed | assistance_requested`).
6. `travelerLocations/{uid}` schema + RTDB `/presence/{uid}/{deviceId}` schema (`livePresence.ts` invariants).
7. Operator profile & gallery structure (`users/{uid}` / `operators/{uid}` + Storage `operators/{operatorId}/gallery/{imageId}`).
8. `notifications` schema & type enum (including deep-link target metadata).
