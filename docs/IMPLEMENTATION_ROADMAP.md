# TICS — Implementation Roadmap & Change Management

> **Document Status:** Living Engineering Document — Post-Remediation Tracker  
> **Last Updated:** 2026-11-20  
> **Execution Status:**
> - **Phase 1 — Complete Application Audit:** COMPLETED
> - **Phase 2 — System Blueprint & Documentation:** COMPLETED
> - **Phases 3–6 — P0–P4 Remediation Implementation & Verification:** IMPLEMENTED, LOCALLY TESTED & EMULATOR TESTED
> - **Phase 7 — Explore, Alerts, Recommendations & Trip Recovery UI/UX & Functional Accuracy Remediation:** COMPLETED & LOCALLY VERIFIED (0 TS/ESLint errors; 0 UI emojis; 78/78 pure unit tests + 145/145 emulator tests = **223/223 passing**)
> - **External Third-Party API Live Probing & On-Device Visual QA:** NOT EXECUTED
> - **Production Deployment (`firebase deploy`, Vercel, Mobile Store Release):** **NOT DEPLOYED** (Pending explicit owner deployment sign-off, `git rm --cached Web_portal/.env`, and exposed credential rotation)

---

## 1. Approval Gate Checklist (Required Before Starting Phase 3)

Per Section 20 (Autonomy, Approval & Change Management), the following architectural & security actions require explicit user sign-off before execution:

| # | Decision / Change Requiring Approval | Scope & Impact | Risk Mitigation / Rollback |
|---|---|---|---|
| **A1** | **Security Model Hardening (`ADR-001` & `ADR-002`)**: Lock `users/{uid}.role` & `premium` in `firestore.rules`, adopt Firebase Auth Custom Claims for `operator`/`admin`, disable open public operator self-registration in `Web_portal/src/pages/RegisterPage.tsx`, and enforce strict per-operator tenant isolation across Firestore/RTDB/Storage rules. | Prevents privilege escalation & cross-operator data leaks. Existing operator accounts will need custom claims set (with backward-compatible server-only `users.role` fallback during transition). | Rules tested first against Firebase Emulator suites; additive fallback prevents locking out existing seeded operators; rules are versioned in git for instant rollback. |
| **A2** | **Secret Hygiene & Credential Rotation (`ADR-007`)**: Untrack `Web_portal/.env` from git (`git rm --cached`), remove client-exposed `EXPO_PUBLIC_*` private API keys (`GEMINI`, `OPENWEATHER`, `PEXELS`, `RESTCOUNTRIES`, `TICKETMASTER`) in favor of backend Cloud Function proxies, and have the owner rotate exposed keys in provider consoles. | Eliminates key leakage from git history and mobile bundles. | Deploy backend proxy callables before removing client fallback env usage. |
| **A3** | **Dead Code & Stray Root Artifact Cleanup**: Remove verified 100%-dead/orphaned code (`frontend/src/services/ai/intelligence/*`, legacy `RecommendationEngine.ts`/`RecommendationCacheService.ts`, `ExploreLoadingOrchestrator.ts`, `RideRequestScreen.tsx`, `operator/TripTimelineScreen.tsx`, root `.txt`/`.log`/patch scripts, `Web_portal` empty patch scripts). | Reduces codebase bloat by ~4,500+ LOC and removes competing engines. | Pure git removal of zero-caller files (reversible via git revert); executed incrementally after Phase 3–4 verification. |
| **A4** | **Save Collection & Operator Profile Consolidation (`ADR-006`)**: Standardize saves on `users/{uid}/saved` (with read fallback to `savedPlaces`) and separate public `operators/{uid}` profile catalog from private `users/{uid}` (protecting `devicePushTokens` & email). | Fixes orphaned saved recommendations and stops leaking operator PII/tokens. | Non-destructive dual-read compatibility; zero destructive Firestore migrations without separate migration plan & backup. |
| **A5** | **Firebase Deployment**: Note that all code changes in Phases 3–6 will be implemented and verified locally/in emulators ONLY — **no `firebase deploy` (rules, indexes, functions) or production builds will be pushed without explicit separate deployment approval.** | Prevents unintended production disruption. | All changes verified via TypeScript, ESLint, unit tests, and emulator rules/E2E suites first. |

---

## 2. Phase 3 — Foundation Corrections (Priority: Immediate)

**Goal:** Eliminate P0 security/privacy vulnerabilities, fix actively broken backend functions and mobile runtime bugs, restore green typecheck/lint baselines, and add missing Firestore indexes.

### Workstream 3A: Security, Privacy & Secret Hygiene
- [x] **3A.1** Fixed `RideTrackingScreen.tsx` silent GPS privacy bypass (`canShareGps = sharingEnabled || rideConsent === 'granted'`). *(Implemented + TS/ESLint Verified)*
- [x] **3A.2** Removed plaintext password persistence in `frontend/src/store/useAuthStore.ts`, added legacy credential purge, `GoogleSignin.signOut()`, push token removal on sign-out, and fixed `fallbackName` email bug. *(Implemented + TS/ESLint Verified)*
- [x] **3A.3** Disabled `usesCleartextTraffic` (`false`) in `frontend/app.config.ts` & `app.json` and aligned `slug: "TICS"`. *(Implemented)*
- [x] **3A.4** Rewrote `firebase/firestore.rules`: removed all 3 duplicate `match` blocks (`recommendations`, `rides`, `destinations`), locked `users/{uid}.role` & `premium` server-only, added Auth Custom Claims + `hasActiveOperatorLink()` tenant isolation, locked unscoped writes (`mobility`, `driverLocations`, `notifications`, `exploreAnalytics`, `operators`, `country_images`, `operatorApplications`), scoped `weather_monitoring`/`flight_monitoring`, fixed `assistant_conversations` ID rule. *(Implemented + Emulator Tested: 100/100 rules + 21/21 E2E)*
- [x] **3A.5** Hardened `firebase/storage.rules` (`/profile_photos/{userId}/**` auth + 5 MB + MIME, operator gallery `<= 5 MB`) and `firebase/database.rules.json` (scoped `/presence/$uid` reads away from unrelated travelers). *(Implemented + Emulator Tested: 24/24)*
- [x] **3A.6** Hardened `Web_portal/src/store/authStore.ts` & `RegisterPage.tsx` (replaced open self-registration with approval-gated `requestOperatorOnboarding`, added `signOut` on non-operator login, fixed `onAuthStateChanged` leak, synced custom claims). *(Implemented + Build/Lint Verified)*
- [ ] **3A.7 (Owner Action Required):** Run `git rm --cached Web_portal/.env` locally (sandbox blocked `.git/index.lock`; `.gitignore` already updated) and rotate exposed credentials per `docs/PROVIDER_INTEGRATIONS.md` Section 5.

### Workstream 3B: Critical Backend Function & Index Repairs
- [x] **3B.1** Fixed `firebase/functions/src/assignmentNotifications.ts` (added `.data()` on v2 snapshots, wired `notificationDispatcher`, added `bridgeConfirmedTravelRequest`). *(Implemented + Build/Unit Tested)*
- [x] **3B.2** Bound all missing secrets across Cloud Functions (`GEMINI_API_KEY`, `OPENWEATHER_API_KEY`, `AVIATIONSTACK_API_KEY`, `PEXELS_API_KEY`; removed unused secret on `generateShareUpdate`; stopped reading `EXPO_PUBLIC_PEXELS_API_KEY` on backend). *(Implemented + Build Verified)*
- [x] **3B.3** Fixed `monitorTrips` starvation query (`arrivalTime >= pastIso`), broke `syncTripOnUpdate` cascade loop, chunked batches in `autoCompleteTrips` & `cleanupTripArtifacts`, and repaired `writeAIAlerts` (`aiInsights.ts`) to touch only `source == 'ai'` alerts with deterministic IDs (preserving verified flight/weather alerts & stopping FCM spam). *(Implemented + Build/Unit Tested)*
- [x] **3B.4** Fixed `submitAppRating` transaction & nested `travel_behavior.rating`. *(Implemented + Build Verified)*
- [x] **3B.5** Added 7 missing composite indexes + fixed `destinations.categories` (`arrayConfig: CONTAINS`) in `firebase/firestore.indexes.json`; added `emulators.storage` to `firebase.json`. *(Implemented + Emulator Verified)*

### Workstream 3C: Critical Mobile & Portal Bug Fixes + Tooling Baseline
- [x] **3C.1** Fixed `TripDetailsScreen.tsx` conditional `useMemo` (`react-hooks/rules-of-hooks`) and `exploreConfig.ts` dynamic `process.env` (`expo/no-dynamic-env-var`). *(Implemented + TS/ESLint Verified)*
- [x] **3C.2** Fixed `tripStore.ts` (`mapTripDoc` restored 12 dropped fields), added single-trip `deleteTrip`, wired Edit mode in `TripInputScreen.tsx`, and cleared stale `activeTripId` on deletion. *(Implemented + TS/ESLint Verified)*
- [x] **3C.3** Fixed `RecoveryTripScreen.tsx` (stopped killing global root-layout listeners on unmount, fixed `/trip-details/` -> `/trips/[id]`, gated `active -> completed`) and `RecoveryService.ts` (allowed cancelled-flight recovery, preserved `operatorId`). *(Implemented + 34/34 Logic + 21/21 E2E Tested)*
- [x] **3C.4** Fixed `AIDiscoveryScreen.tsx` response schema mapping and `useAIHub.ts` 6 broken store reads. *(Implemented + TS/ESLint Verified)*
- [x] **3C.5** Fixed `Web_portal/src/pages/TravelerDetailPage.tsx` 5-listener leak + replaced fake client "Ask AI" with real backend `operatorTripBriefing`, and scoped `DashboardPage`, `LiveOperationsPage`, `DriverDetailPage`, `AssignPickupPage` strictly to `operator.uid` (including `operatorId`/`driverId` on created assignments & canonical `AssignmentStatus` alignment). *(Implemented + Build/Lint Verified)*
- [x] **3C.6** Restored green TS/ESLint baselines across `frontend` (0 TS errors, 0 ESLint errors), `Web_portal` (`npm run build` & `npm run lint` clean), `firebase/functions` (`npm test` & `npm run lint` clean), and fixed `firebase/tests/recovery-logic.entry.ts` unawaited async checks. *(Implemented + Locally Verified)*

---

## 3. Phase 4–6 — Completed Core Milestones & Remaining Enhancements

- [x] **4A.1–4A.3** Created `firebase/functions/src/domain/flightNormalizer.ts` (10-state normalization, raw status preservation, `landed` vs `arrived`, scheduled/estimated/actual/calculated ETA, material change detection, adaptive polling) + AviationStack HTTPS handling with code `105` detection (`domain.test.mjs`: 9/9 passing).
- [x] **4B.2** Completed mobile Trip Edit & Delete (`TripDetailsScreen`, `TripInputScreen`, `tripStore`) and fixed `useTripType.ts` (`countryCode` instead of hardcoded `'UG'`).
- [x] **4C.2** Created `firebase/functions/src/domain/riskAssessment.ts` (5-tier unified multi-source risk assessment preventing ordinary weather escalation).
- [x] **4D.1–4D.4** Routed `AIDiscoveryService` through cached `FirestoreExploreRepository`, fixed `FallbackEngine` & `DiscoveryPersonalizationService` bugs, removed fabricated `SIMULATED_PRICE_CHANGES` deals & Hermes `AbortSignal.timeout()` in `JourneyFeedGenerator.ts`, fixed `destinationRecommendations.ts` cache-hit & parallelized insights, unified `/saved` (`SavedPlacesScreen.tsx`) across `savedPlaces` + `users/{uid}/saved`.
- [x] **4E.1–4E.3** Preserved trip-free `/operator/discover`, added `bridgeConfirmedTravelRequest` Cloud Function, fixed `DestinationSelectScreen`, `TripDescriptionScreen`, `TravelRequestTrackingScreen`, `OperatorDiscoveryScreen`, `OperatorSelectScreen`, `RideTrackingScreen`, `RideStatusService`, and unified canonical `AssignmentStatus` across Mobile & Web Portal.
- [x] **5A.1–5A.4** Upgraded `assistantChat` & `assistant/context.ts` (live trip/flight/weather/risk/recovery/accommodation/Last Mile context, `desc` + `.reverse()` recent history, 429 fallback, non-persisted error noise, rate limit), added stateless `exploreDiscoverAI` callable, removed client `EXPO_PUBLIC_GEMINI_API_KEY` & `gemini-pro`, and added `operatorTripBriefing` callable for Web Portal.
- [x] **5B.1–5B.3** Created `firebase/functions/src/domain/notificationDispatcher.ts` (dedup, preference gating, FCM multicast, invalid token pruning), wired `NotificationService.listenToNotifications` into `frontend/app/_layout.tsx` & `AlertsCenterScreen.tsx`, added `usePushNotifications.ts` `uid` dep & deep-link response listener, and added `unregisterPushToken`.
- [x] **5D.1** Fixed `TravelStatsService.ts` (eliminated full `users` collection scan).
- [x] **6.1–6.3** Optimized `RootLayout` listeners (skipped completed trips & unused `mobility`/`transport_options`, fixed `animationDuration: 4000` -> `250`), removed 4 broken stray patch scripts in `Web_portal`, and passed all 208/208 automated tests + builds + linters.
- [ ] **Remaining Follow-Up Backlog (Non-Blocking / Optional Future Sprints):**
  - OpenWeather `/data/2.5/forecast` & optional OpenWeather Air Pollution endpoint integration + server-side proxies for remaining client `EXPO_PUBLIC_OPENWEATHER_*` / `PEXELS` / `TICKETMASTER` / `RESTCOUNTRIES` keys.
  - Dead-code archive/deletion review (~4,500 LOC candidates in `frontend/src/services/ai/intelligence/*`, legacy `RecommendationEngine.ts`, stray root `.txt`/`.log` files) — intentionally preserved during remediation pending explicit confirmation.
  - Live external provider smoke testing with non-production keys & production deployment approval checklist.
- [x] **6.4** Updated living documentation in `docs/` (`TESTING_AND_QUALITY.md`, `SYSTEM_ARCHITECTURE.md`, `IMPLEMENTATION_ROADMAP.md`) with exact verified test counts.
- [x] **7.1 — Explore, Alerts, Recommendations & Trip Recovery UI/UX + Functional Accuracy Remediation (2026-11-20):**
  - Created shared design primitives ([TicsPrimitives.tsx](file:///c:/TICS/frontend/src/components/ui/TicsPrimitives.tsx)) and pure deterministic filter/scoring/consistency utilities ([moduleFilters.ts](file:///c:/TICS/frontend/src/utils/moduleFilters.ts)).
  - Eliminated 100% of decorative UI emojis across all 4 modules + Saved + AIHub (standardized on `@expo/vector-icons` `Ionicons`), removed all light-mode styling leaks (`bg-white`/`bg-gray-100`/`bg-blue-50`/`text-gray-900`), and enforced safe-area headers.
  - Fixed functional accuracy across Explore (Search race conditions & filters, Category filters/saves, Destination/Event bookmark+share+related nav, Journey Feed event routing, Near Me share & filter sync, AI Discovery dismiss & detail sheet, Saved Places search/unsave/deep-linking), Alerts (reactive notification store, dedup/expiry/staleness, multi-dimension filters, single-alert read persistence, Recovery links), Recommendations (priority/confidence/newest sort, expiry/dismiss, bounded `0–100%` match score, honest flight-option labels), and Trip Recovery (live telemetry + contradiction detection banner, confirmation dialogs, step filters, exposed Recovery History).
  - Added 15 regression tests in `firebase/tests/module-filters.entry.ts` (`npm run test:modules`: 15/15 passing).
