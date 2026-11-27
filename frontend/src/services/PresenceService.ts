/**
 * PresenceService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Live presence via Firebase Realtime Database.
 *
 * Each device owns its own node: /presence/{uid}/{deviceId}. A traveller with
 * two devices therefore has two independent nodes, so one device can never
 * overwrite another device's online state.
 *
 * Presence is driven by:
 *  • `.info/connected` — the RTDB connection state, not just app lifecycle.
 *  • `onDisconnect().remove()` — the node disappears automatically when the
 *    connection drops (app killed, network loss, device powered off).
 *  • A heartbeat — `lastSeen` keeps advancing while the connection is alive,
 *    so readers can also expire presence if onDisconnect never fired.
 *  • AppState / document visibility — ONLINE when the app is foregrounded,
 *    BACKGROUND when it is not.
 *
 * Location permission and location sharing are deliberately independent of
 * presence: a traveller can be online with location unavailable.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Platform, type AppStateStatus, type NativeEventSubscription } from 'react-native';
import {
  onDisconnect,
  onValue,
  ref,
  remove,
  serverTimestamp,
  set,
  type Database,
  type DatabaseReference,
} from 'firebase/database';
import { getFirebaseDatabase } from '@/src/firebase/firebaseApp';

type PresenceState = 'online' | 'background';

const DEVICE_ID_KEY = 'tics_presence_device_id';
const HEARTBEAT_MS = 30_000;

let _deviceId: string | null = null;
let _deviceIdPromise: Promise<string> | null = null;
let _deviceRef: DatabaseReference | null = null;
let _unsubConnection: (() => void) | null = null;
let _appStateSub: NativeEventSubscription | null = null;
let _visibilityHandler: (() => void) | null = null;
let _heartbeat: ReturnType<typeof setInterval> | null = null;
let _state: PresenceState = 'online';
let _generation = 0;
let _connected = false;

function getDeviceId(): Promise<string> {
  if (_deviceId) return Promise.resolve(_deviceId);
  if (_deviceIdPromise) return _deviceIdPromise;

  // Memoised so two concurrent starts cannot generate two different IDs and
  // leave an orphan presence node behind.
  _deviceIdPromise = (async () => {
    try {
      const stored = await AsyncStorage.getItem(DEVICE_ID_KEY);
      if (stored) {
        _deviceId = stored;
        return stored;
      }
    } catch {
      // Fall through to a fresh in-memory ID.
    }

    const generated = `${Platform.OS}-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 10)}`;
    try {
      await AsyncStorage.setItem(DEVICE_ID_KEY, generated);
    } catch {
      // The ID still isolates this run; persistence only affects continuity.
    }
    _deviceId = generated;
    return generated;
  })();

  return _deviceIdPromise;
}

function currentAppState(): PresenceState {
  if (Platform.OS === 'web') {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return 'background';
    }
    return 'online';
  }
  return AppState.currentState === 'active' ? 'online' : 'background';
}

function writePresence(state: PresenceState = _state): void {
  if (!_deviceRef) return;
  set(_deviceRef, {
    state,
    lastSeen: serverTimestamp(),
    platform: Platform.OS,
  }).catch((err) => {
    console.warn('[Presence] write failed:', err?.code || err?.message || err);
  });
}

/**
 * Start publishing presence for `uid`.
 * Safe to call repeatedly; an existing session is stopped first.
 *
 * @returns cleanup that stops presence and removes this device's node.
 */
export function startPresence(uid: string): () => void {
  // Tear down any previous session, then claim a fresh generation. Await the
  // teardown before publishing so its node removal cannot land after the new
  // session's first write.
  const teardown = stopPresence({ removeNode: true });
  const generation = ++_generation;

  _state = currentAppState();

  (async () => {
    try {
      await teardown;
      if (generation !== _generation) return;

      const deviceId = await getDeviceId();
      if (generation !== _generation) return;

      const db: Database = getFirebaseDatabase();
      _deviceRef = ref(db, `presence/${uid}/${deviceId}`);

      // App lifecycle → presence state. Still only a hint: the connection
      // listener below decides whether the state is actually reachable.
      const handleAppStateChange = (next: AppStateStatus) => {
        _state = next === 'active' ? 'online' : 'background';
        if (_connected) writePresence();
      };

      if (Platform.OS === 'web') {
        if (typeof document !== 'undefined') {
          _visibilityHandler = () => {
            _state = currentAppState();
            if (_connected) writePresence();
          };
          document.addEventListener('visibilitychange', _visibilityHandler);
        }
      } else {
        _appStateSub = AppState.addEventListener('change', handleAppStateChange);
      }

      const connectionRef = ref(db, '.info/connected');
      _unsubConnection = onValue(
        connectionRef,
        (snapshot) => {
          _connected = snapshot.val() === true;
          if (!_connected || !_deviceRef) return;

          // Arm the disconnect hook before publishing, so a connection that
          // drops immediately still removes the node.
          onDisconnect(_deviceRef)
            .remove()
            .catch((err) => {
              console.warn('[Presence] onDisconnect failed:', err?.code || err?.message || err);
            });
          writePresence();
        },
        (err) => {
          const message = (err as any)?.code || (err as any)?.message || err;
          console.warn('[Presence] connection listener error:', message);
        },
      );

      _heartbeat = setInterval(() => {
        if (_connected) writePresence();
      }, HEARTBEAT_MS);
    } catch (err: any) {
      // RTDB may not be provisioned yet. Presence degrades to "unknown"
      // rather than reporting a false online state.
      console.warn('[Presence] unavailable:', err?.code || err?.message || err);
    }
  })();

  return () => {
    // Ignore a stale cleanup from a previous uid.
    if (generation === _generation) {
      void stopPresence({ removeNode: true });
    }
  };
}

/**
 * Stop publishing presence. Removes this device's node when possible (on
 * sign-out or unmount) so readers do not wait for the stale timeout.
 */
export async function stopPresence({ removeNode = true }: { removeNode?: boolean } = {}): Promise<void> {
  _generation++;

  if (_unsubConnection) {
    try {
      _unsubConnection();
    } catch {}
    _unsubConnection = null;
  }

  if (_appStateSub) {
    _appStateSub.remove();
    _appStateSub = null;
  }

  if (Platform.OS === 'web' && _visibilityHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', _visibilityHandler);
    _visibilityHandler = null;
  }

  if (_heartbeat) {
    clearInterval(_heartbeat);
    _heartbeat = null;
  }

  const nodeRef = _deviceRef;
  _deviceRef = null;
  _connected = false;

  if (!nodeRef) return;

  try {
    if (removeNode) {
      // Remove first: if the remove cannot reach the server, leaving the
      // onDisconnect hook armed is safer than cancelling it and orphaning the
      // node until the reader-side stale timeout.
      await remove(nodeRef).catch(() => {});
      await onDisconnect(nodeRef).cancel().catch(() => {});
    }
  } catch {
    // Best effort: the server-side onDisconnect hook already covers the
    // killed-app case and stale presence expires via lastSeen.
  }
}
