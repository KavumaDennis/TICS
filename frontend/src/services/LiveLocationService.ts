/**
 * LiveLocationService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Single publisher for the traveller's location document
 * (`travelerLocations/{uid}`). Two authorization reasons can enable it:
 *
 *  • `general` — the persistent "Share live location" preference.
 *  • `ride`    — an explicit, per-ride authorization shown on the ride screen.
 *
 * Foreground only: backgrounding stops the GPS subscription and publishes
 * `status: 'background'`. No background permission or silent tracking.
 *
 * All writes are serialized through one queue so a late GPS fix can never
 * overwrite a newer "background" / "disabled" state.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import * as Location from 'expo-location';
import { AppState, Platform, type AppStateStatus, type NativeEventSubscription } from 'react-native';
import {
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

export type LocationPublishStatus =
  | 'live'
  | 'background'
  | 'permission_denied'
  | 'gps_disabled'
  | 'unavailable'
  | 'disabled';

export type LocationSource = 'foreground' | 'ride';

const WRITE_INTERVAL_MS = 10_000;
const MIN_DISTANCE_M = 25;
const GPS_CHECK_MS = 20_000;

let _token = 0;
let _uid: string | null = null;
let _generalAuthorized = false;
let _rideAuthorized = false;
let _sub: Location.LocationSubscription | null = null;
let _appStateSub: NativeEventSubscription | null = null;
let _gpsTimer: ReturnType<typeof setInterval> | null = null;
let _startingWatcher = false;
let _appActive = true;
let _lastWriteAt = 0;
let _lastLat: number | null = null;
let _lastLng: number | null = null;

/**
 * Serializes every document write. A rejection is logged by the queued op and
 * does not break the chain.
 */
let _pendingWrite: Promise<void> = Promise.resolve();

function hasAuthorization(): boolean {
  return _generalAuthorized || _rideAuthorized;
}

function currentSource(): LocationSource {
  return _rideAuthorized ? 'ride' : 'foreground';
}

function enqueueWrite(op: () => Promise<void>): Promise<void> {
  const run = () =>
    op().catch((err: any) => {
      console.warn('[LiveLocation] write failed:', err?.code || err?.message || err);
    });
  _pendingWrite = _pendingWrite.then(run, run);
  return _pendingWrite;
}

function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const lat1 = (aLat * Math.PI) / 180;
  const lat2 = (bLat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function writeStatus(
  uid: string,
  status: LocationPublishStatus,
  source?: LocationSource,
  token?: number,
): Promise<void> {
  return enqueueWrite(async () => {
    if (token != null && (token !== _token || uid !== _uid || !hasAuthorization())) return;

    const payload: Record<string, unknown> = {
      travelerId: uid,
      sharing: status !== 'disabled',
      status,
      updatedAt: serverTimestamp(),
    };
    if (source) payload.source = source;

    await setDoc(doc(getFirebaseFirestore(), 'travelerLocations', uid), payload, { merge: true });
  });
}

function publishFix(uid: string, token: number, loc: Location.LocationObject): Promise<void> {
  const source = currentSource();

  return enqueueWrite(async () => {
    // Drop a queued fix if sharing was revoked or the session changed.
    if (token !== _token || uid !== _uid || !hasAuthorization()) return;

    const { latitude, longitude, heading, speed, accuracy } = loc.coords;
    await setDoc(
      doc(getFirebaseFirestore(), 'travelerLocations', uid),
      {
        travelerId: uid,
        lat: latitude,
        lng: longitude,
        heading: heading ?? null,
        speed: speed ?? null,
        accuracy: accuracy ?? null,
        timestamp: serverTimestamp(),
        updatedAt: serverTimestamp(),
        sharing: true,
        status: 'live',
        platform: Platform.OS,
        source,
      },
      { merge: true },
    );
  });
}

/**
 * Re-label the sharing reason without touching coordinates or freshness. Used
 * when a ride ends but general sharing keeps the position visible.
 */
function relabelSource(uid: string, source: LocationSource, token: number): Promise<void> {
  return enqueueWrite(async () => {
    if (token !== _token || uid !== _uid || !hasAuthorization()) return;

    await setDoc(
      doc(getFirebaseFirestore(), 'travelerLocations', uid),
      { travelerId: uid, source, updatedAt: serverTimestamp() },
      { merge: true },
    );
  });
}

function handleFix(loc: Location.LocationObject): void {
  const uid = _uid;
  if (!uid || !_appActive || !hasAuthorization()) return;

  const now = Date.now();
  const moved =
    _lastLat == null || _lastLng == null
      ? Number.POSITIVE_INFINITY
      : distanceMeters(_lastLat, _lastLng, loc.coords.latitude, loc.coords.longitude);

  // Accept the first fix immediately, then throttle by time OR movement.
  if (_lastWriteAt > 0 && now - _lastWriteAt < WRITE_INTERVAL_MS && moved < MIN_DISTANCE_M) {
    return;
  }

  _lastWriteAt = now;
  _lastLat = loc.coords.latitude;
  _lastLng = loc.coords.longitude;

  void publishFix(uid, _token, loc);
}

function stopWatcher(): void {
  if (_sub) {
    _sub.remove();
    _sub = null;
  }
  _startingWatcher = false;
}

async function ensureWatcher(token: number): Promise<void> {
  if (_sub || _startingWatcher || token !== _token || !_appActive || !hasAuthorization()) return;

  _startingWatcher = true;
  try {
    const sub = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: WRITE_INTERVAL_MS,
        distanceInterval: MIN_DISTANCE_M,
        mayShowUserSettingsDialog: false,
      },
      handleFix,
    );

    // The app may have backgrounded or sharing may have stopped while the
    // subscription was being created.
    if (token !== _token || !_appActive || !hasAuthorization()) {
      sub.remove();
      return;
    }
    _sub = sub;
  } catch (err: any) {
    console.warn('[LiveLocation] watch failed:', err?.code || err?.message || err);
    if (token === _token && _uid) await writeStatus(_uid, 'unavailable', undefined, token);
  } finally {
    if (token === _token) _startingWatcher = false;
  }
}

async function evaluateGpsState(token: number): Promise<void> {
  const uid = _uid;
  if (!uid || token !== _token || !_appActive || !hasAuthorization()) return;

  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (token !== _token) return;

    if (permission.status !== 'granted') {
      stopWatcher();
      await writeStatus(uid, 'permission_denied', undefined, token);
      return;
    }

    const enabled = await Location.hasServicesEnabledAsync();
    if (token !== _token) return;

    if (!enabled) {
      stopWatcher();
      await writeStatus(uid, 'gps_disabled', undefined, token);
      return;
    }

    // Immediately publish the device's last known position if we have not yet
    // emitted a fix this session, so the operator sees a real location within
    // seconds instead of waiting for a full satellite lock indoors.
    if (_lastWriteAt === 0 && _lastLat == null) {
      try {
        const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 });
        if (lastKnown && token === _token && _appActive && hasAuthorization()) {
          handleFix(lastKnown);
        }
      } catch {
        // Non-fatal; watchPositionAsync below will still emit live fixes.
      }
    }

    await ensureWatcher(token);
  } catch (err: any) {
    console.warn('[LiveLocation] GPS check failed:', err?.message || err);
  }
}

function handleAppStateChange(next: AppStateStatus): void {
  const uid = _uid;
  if (!uid) return;

  if (next === 'active') {
    _appActive = true;
    _lastWriteAt = 0;
    void evaluateGpsState(_token);
  } else {
    // Foreground-only: stop the GPS subscription immediately. The last known
    // position stays in Firestore so the portal can show it as stale.
    _appActive = false;
    stopWatcher();
    void writeStatus(uid, 'background', undefined, _token);
  }
}

function hardStop(): void {
  _token++;
  _appActive = false;
  _lastWriteAt = 0;
  _lastLat = null;
  _lastLng = null;

  if (_appStateSub) {
    _appStateSub.remove();
    _appStateSub = null;
  }
  if (_gpsTimer) {
    clearInterval(_gpsTimer);
    _gpsTimer = null;
  }
  stopWatcher();
  _uid = null;
}

/** Start (or join) the engine for this uid. */
function ensureEngine(uid: string): void {
  if (_uid === uid) return;
  if (_uid) hardStop();

  _uid = uid;
  const token = ++_token;
  _appActive = Platform.OS === 'web' || AppState.currentState === 'active';
  _lastWriteAt = 0;
  _lastLat = null;
  _lastLng = null;

  if (Platform.OS !== 'web') {
    _appStateSub = AppState.addEventListener('change', handleAppStateChange);
  }

  void evaluateGpsState(token);

  _gpsTimer = setInterval(() => {
    if (token === _token && (Platform.OS === 'web' || AppState.currentState === 'active')) {
      void evaluateGpsState(token);
    }
  }, GPS_CHECK_MS);
}

function reconcileAuthorization(uid: string): void {
  if (_uid !== uid) return;

  if (hasAuthorization()) {
    ensureEngine(uid);
    return;
  }

  hardStop();
  void revokeDocument(uid);
}

async function revokeDocument(uid: string): Promise<void> {
  // Let any already-accepted fix land first, then remove the coordinates so
  // the revoked state is the final state.
  await _pendingWrite.catch(() => {});
  try {
    await setDoc(
      doc(getFirebaseFirestore(), 'travelerLocations', uid),
      {
        travelerId: uid,
        sharing: false,
        status: 'disabled',
        updatedAt: serverTimestamp(),
        timestamp: deleteField(),
        lat: deleteField(),
        lng: deleteField(),
        heading: deleteField(),
        speed: deleteField(),
        accuracy: deleteField(),
        source: deleteField(),
        platform: deleteField(),
      },
      { merge: true },
    );
  } catch (err: any) {
    console.warn('[LiveLocation] revoke failed:', err?.code || err?.message || err);
  }
}

/**
 * Start general (preference-based) sharing. Caller must already own the
 * preference and permission; this function never prompts.
 */
export function startForegroundLocationBroadcast(uid: string): () => void {
  _generalAuthorized = true;
  ensureEngine(uid);

  return () => {
    _generalAuthorized = false;
    if (_uid === uid) reconcileAuthorization(uid);
  };
}

/**
 * Start location publishing for an active ride the traveller explicitly
 * authorized on the ride screen. Ends when the returned cleanup runs or
 * `stopRideLocationBroadcast` is called.
 */
export function startRideLocationBroadcast(uid: string): () => void {
  _rideAuthorized = true;
  ensureEngine(uid);

  return () => {
    void stopRideLocationBroadcast(uid);
  };
}

/**
 * End the ride authorization. If general sharing is still on, the document is
 * relabelled as app sharing; otherwise the coordinates are removed.
 */
export async function stopRideLocationBroadcast(uid: string): Promise<void> {
  _rideAuthorized = false;
  if (_uid !== uid) return;

  if (_generalAuthorized) {
    // Re-label the reason only: coordinates and their GPS timestamp stay
    // untouched, so the portal does not treat the ride end as a new fix.
    if (_lastLat != null) {
      await relabelSource(uid, 'foreground', _token);
    }
    return;
  }

  hardStop();
  await revokeDocument(uid);
}

/** Stop general sharing for the current session (ride sharing is unaffected). */
export function stopForegroundLocationBroadcast(): void {
  _generalAuthorized = false;
  if (_uid) reconcileAuthorization(_uid);
}

/**
 * Remove all coordinates from the traveller's location document and stop both
 * authorization reasons. Used when sharing is switched off or on sign-out.
 */
export async function revokeLocationSharing(uid: string): Promise<void> {
  _generalAuthorized = false;
  _rideAuthorized = false;
  if (_uid === uid) hardStop();
  await revokeDocument(uid);
}

/** Stop all publication and remove the shared position before sign-out. */
export async function stopSharingForSignOut(uid: string): Promise<void> {
  await revokeLocationSharing(uid);
}
