import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRESENCE_STALE_MS,
  LOCATION_FRESH_MS,
  LAST_KNOWN_MS,
  aggregatePresence,
  getLocationFreshness,
  sharingScope,
  lastSignalAt,
} from '../src/lib/livePresence.ts';

const NOW = 1_800_000_000_000;
const ago = (ms) => NOW - ms;

/* ── Multi-device presence aggregation ─────────────────────────────────── */

test('no presence data is offline', () => {
  for (const raw of [null, {}, undefined]) {
    const result = aggregatePresence(raw, NOW);
    assert.equal(result.state, 'offline');
    assert.equal(result.deviceCount, 0);
    assert.equal(result.lastSeen, undefined);
  }
});

test('one fresh online device marks the traveller online', () => {
  const result = aggregatePresence(
    { phone: { state: 'online', lastSeen: ago(5_000) } },
    NOW,
  );
  assert.equal(result.state, 'online');
  assert.equal(result.deviceCount, 1);
  assert.equal(result.lastSeen, ago(5_000));
});

test('a stale node is ignored even if it says online', () => {
  const result = aggregatePresence(
    { phone: { state: 'online', lastSeen: ago(PRESENCE_STALE_MS + 1) } },
    NOW,
  );
  assert.equal(result.state, 'offline');
  assert.equal(result.deviceCount, 0);
  assert.equal(result.lastSeen, undefined);
});

test('one device disconnecting does not mark the traveller offline while another is connected', () => {
  const result = aggregatePresence(
    {
      phone: { state: 'online', lastSeen: ago(10_000) },
      tablet: { state: 'online', lastSeen: ago(3_000) },
    },
    NOW,
  );
  assert.equal(result.state, 'online');
  assert.equal(result.deviceCount, 2);
  assert.equal(result.lastSeen, ago(3_000));
});

test('a removed device leaves the remaining device as the presence source', () => {
  const result = aggregatePresence(
    { tablet: { state: 'online', lastSeen: ago(4_000) } },
    NOW,
  );
  assert.equal(result.state, 'online');
  assert.equal(result.deviceCount, 1);
});

test('online wins over background across devices', () => {
  const result = aggregatePresence(
    {
      phone: { state: 'background', lastSeen: ago(2_000) },
      tablet: { state: 'online', lastSeen: ago(40_000) },
    },
    NOW,
  );
  assert.equal(result.state, 'online');
  assert.equal(result.deviceCount, 2);
  assert.equal(result.lastSeen, ago(2_000));
});

test('only fresh background devices report background, not offline', () => {
  const result = aggregatePresence(
    { phone: { state: 'background', lastSeen: ago(12_000) } },
    NOW,
  );
  assert.equal(result.state, 'background');
  assert.equal(result.deviceCount, 1);
});

test('a stale background node plus a fresh online node counts only the fresh device', () => {
  const result = aggregatePresence(
    {
      phone: { state: 'background', lastSeen: ago(PRESENCE_STALE_MS + 5_000) },
      tablet: { state: 'online', lastSeen: ago(1_000) },
    },
    NOW,
  );
  assert.equal(result.state, 'online');
  assert.equal(result.deviceCount, 1);
});

test('a reconnecting device restores online status', () => {
  const before = aggregatePresence({ phone: { state: 'online', lastSeen: ago(80_000) } }, NOW);
  assert.equal(before.state, 'online');

  const reconnected = aggregatePresence({ phone: { state: 'online', lastSeen: ago(500) } }, NOW);
  assert.equal(reconnected.state, 'online');
  assert.equal(reconnected.lastSeen, ago(500));
});

test('malformed device entries are ignored', () => {
  const result = aggregatePresence(
    {
      phone: 'online',
      tablet: { state: 'online' },
      laptop: { state: 'online', lastSeen: 'yesterday' },
      watch: { state: 'online', lastSeen: ago(2_000) },
    },
    NOW,
  );
  assert.equal(result.state, 'online');
  assert.equal(result.deviceCount, 1);
});

/* ── Location freshness ─────────────────────────────────────────────────── */

test('a fresh shared fix is live', () => {
  assert.deepEqual(
    getLocationFreshness({
      hasCoords: true,
      sharing: true,
      status: 'live',
      timestamp: ago(10_000),
      now: NOW,
    }),
    { level: 'live', ageMs: 10_000 },
  );
});

test('a fresh fix from an older client without a status is still live', () => {
  assert.equal(
    getLocationFreshness({
      hasCoords: true,
      sharing: true,
      status: undefined,
      timestamp: ago(30_000),
      now: NOW,
    }).level,
    'live',
  );
});

test('an old fix is never labelled live just because the traveller is online', () => {
  assert.equal(
    getLocationFreshness({
      hasCoords: true,
      sharing: true,
      status: 'live',
      timestamp: ago(LOCATION_FRESH_MS + 1),
      now: NOW,
    }).level,
    'stale',
  );
});

test('a fix older than 24 hours is expired', () => {
  assert.equal(
    getLocationFreshness({
      hasCoords: true,
      sharing: true,
      status: 'live',
      timestamp: ago(LAST_KNOWN_MS + 1),
      now: NOW,
    }).level,
    'expired',
  );
});

test('a backgrounded app pauses sharing instead of reporting live', () => {
  assert.equal(
    getLocationFreshness({
      hasCoords: true,
      sharing: true,
      status: 'background',
      timestamp: ago(5_000),
      now: NOW,
    }).level,
    'paused',
  );
});

test('turning sharing off reports not shared', () => {
  assert.equal(
    getLocationFreshness({
      hasCoords: false,
      sharing: false,
      status: 'disabled',
      timestamp: undefined,
      now: NOW,
    }).level,
    'not_shared',
  );
});

test('permission and GPS failures are distinct from sharing being off', () => {
  assert.equal(
    getLocationFreshness({
      hasCoords: true,
      sharing: true,
      status: 'permission_denied',
      timestamp: ago(10_000),
      now: NOW,
    }).level,
    'permission_denied',
  );
  assert.equal(
    getLocationFreshness({
      hasCoords: true,
      sharing: true,
      status: 'gps_disabled',
      timestamp: ago(10_000),
      now: NOW,
    }).level,
    'gps_disabled',
  );
});

test('sharing on without any fix is not live', () => {
  assert.equal(
    getLocationFreshness({
      hasCoords: false,
      sharing: true,
      status: 'live',
      timestamp: undefined,
      now: NOW,
    }).level,
    'none',
  );
});

/* ── Sharing scope and last signal ──────────────────────────────────────── */

test('sharing scope distinguishes app, ride and legacy sources', () => {
  assert.equal(sharingScope(true, 'foreground'), 'app');
  assert.equal(sharingScope(true, 'ride'), 'ride');
  assert.equal(sharingScope(true, undefined), 'legacy');
  assert.equal(sharingScope(false, 'ride'), 'none');
});

test('last seen is the newest of heartbeat and GPS update', () => {
  assert.equal(lastSignalAt(ago(5_000), ago(40_000)), ago(5_000));
  assert.equal(lastSignalAt(ago(40_000), ago(5_000)), ago(5_000));
  assert.equal(lastSignalAt(undefined, ago(5_000)), ago(5_000));
  assert.equal(lastSignalAt(ago(5_000), undefined), ago(5_000));
  assert.equal(lastSignalAt(undefined, undefined), undefined);
});
