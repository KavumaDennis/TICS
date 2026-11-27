/**
 * Pure presence/location derivation for the operator Live Map.
 *
 * Kept free of React and Firebase imports so the multi-device aggregation and
 * freshness rules can be unit-tested with `node --test`.
 */

export type PresenceState = 'online' | 'background' | 'offline';

export const PRESENCE_STALE_MS = 90_000;
export const LOCATION_FRESH_MS = 120_000;
export const LAST_KNOWN_MS = 24 * 60 * 60 * 1000;

export interface PresenceInfo {
  state: PresenceState;
  /** Latest heartbeat from any fresh device node. */
  lastSeen?: number;
  /** Number of non-stale device nodes. */
  deviceCount: number;
}

export type SharingScope = 'none' | 'app' | 'ride' | 'legacy';

export type FreshnessLevel =
  | 'live'
  | 'stale'
  | 'expired'
  | 'none'
  | 'not_shared'
  | 'paused'
  | 'permission_denied'
  | 'gps_disabled'
  | 'unavailable';

export interface FreshnessInfo {
  level: FreshnessLevel;
  ageMs?: number;
}

export interface FreshnessInput {
  hasCoords: boolean;
  sharing: boolean;
  status?: string;
  timestamp?: number;
  now: number;
}

/**
 * Aggregate per-device presence nodes:
 *  • a stale node is ignored entirely;
 *  • any fresh online device wins over a background one;
 *  • a background device keeps the traveller "background", not offline;
 *  • no fresh node means offline, even if a node still exists.
 */
export function aggregatePresence(
  raw: unknown,
  now: number,
  staleMs: number = PRESENCE_STALE_MS,
): PresenceInfo {
  if (!raw || typeof raw !== 'object') {
    return { state: 'offline', deviceCount: 0 };
  }

  let hasOnline = false;
  let hasBackground = false;
  let lastSeen = 0;
  let deviceCount = 0;

  Object.values(raw as Record<string, unknown>).forEach((device) => {
    if (!device || typeof device !== 'object') return;
    const value = device as { state?: unknown; lastSeen?: unknown };
    const ts = typeof value.lastSeen === 'number' ? value.lastSeen : 0;
    if (!ts || now - ts > staleMs) return;
    deviceCount += 1;
    if (value.state === 'online') hasOnline = true;
    else if (value.state === 'background') hasBackground = true;
    if (ts > lastSeen) lastSeen = ts;
  });

  return {
    state: hasOnline ? 'online' : hasBackground ? 'background' : 'offline',
    lastSeen: lastSeen || undefined,
    deviceCount,
  };
}

/**
 * Derive how current the shared position actually is. A traveller being online
 * never makes an old fix "live"; only a fresh timestamp with sharing and a
 * non-terminal status can.
 */
export function getLocationFreshness(input: FreshnessInput): FreshnessInfo {
  const { hasCoords, sharing, status, timestamp, now } = input;
  const ageMs = timestamp != null ? Math.max(0, now - timestamp) : undefined;

  if (!sharing || status === 'disabled') return { level: 'not_shared', ageMs };
  if (status === 'permission_denied') return { level: 'permission_denied', ageMs };
  if (status === 'gps_disabled') return { level: 'gps_disabled', ageMs };
  if (status === 'unavailable') return { level: 'unavailable', ageMs };
  if (status === 'background') return { level: 'paused', ageMs };
  if (!hasCoords || ageMs == null) return { level: 'none' };

  if (ageMs < LOCATION_FRESH_MS) return { level: 'live', ageMs };
  if (ageMs < LAST_KNOWN_MS) return { level: 'stale', ageMs };
  return { level: 'expired', ageMs };
}

export function sharingScope(sharing: boolean, source: unknown): SharingScope {
  if (!sharing) return 'none';
  if (source === 'ride') return 'ride';
  if (source === 'foreground') return 'app';
  return 'legacy';
}

/** Most recent signal of any kind, used for the "Last seen" row. */
export function lastSignalAt(
  presenceLastSeen: number | undefined,
  locationTimestamp: number | undefined,
): number | undefined {
  if (presenceLastSeen == null) return locationTimestamp;
  if (locationTimestamp == null) return presenceLastSeen;
  return Math.max(presenceLastSeen, locationTimestamp);
}
