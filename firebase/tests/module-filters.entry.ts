/**
 * Pure-logic regression suite for frontend/src/utils/moduleFilters.ts.
 * Covers Explore (Search/Category), Alerts (dedupe/expiry/staleness/filter/sort),
 * Recommendations (expiry/dismiss/sort/score normalization), Weather Risk
 * canonical thresholds, and Trip Recovery live-data conflict detection.
 */
import assert from 'node:assert/strict';
import {
  toMillis,
  formatRelativeFreshness,
  classifyWeatherRisk,
  isAlertExpired,
  isAlertEffectivelyActive,
  isAlertStale,
  normalizeAlertCategory,
  dedupeAlerts,
  filterAndSortAlerts,
  filterAndSortRecommendations,
  normalizeDestinationMatchPercent,
  filterAndSortSearchResults,
  filterAndSortDestinations,
  detectRecoveryLiveConflict,
  type AlertLike,
  type RecommendationLike,
} from '../../frontend/src/utils/moduleFilters';
import {
  isValidLatLng,
  parseSafeLatLng,
  clampRegion,
  safeDecodePolyline,
  safeGenerateArc,
  resolveLocationCoords,
} from '../../frontend/src/utils/mapGeometry';
import {
  normalizeCountryName,
  inferCountryFromText,
  getOperatorOperatingCountries,
  operatorOperatesInCountry,
  operatorOffersService,
  operatorOffersServices,
  filterOperatorsByCriteria,
  rankOperators,
} from '../../frontend/src/services/OperatorMatchingService';
import { TICS_GOOGLE_MAP_STYLES } from '../../frontend/src/utils/ticsMapStyle';
import {
  draftOperatorProposal,
  computeOperatorDemandInsights,
} from '../../Web_portal/src/lib/operatorCopilot';

let passed = 0;
const results: string[] = [];
const queue: Array<{ name: string; fn: () => void | Promise<void> }> = [];
function check(name: string, fn: () => void | Promise<void>) {
  queue.push({ name, fn });
}

const NOW = 1_760_000_000_000;
const MIN = 60_000;
const HR = 60 * MIN;

/* ── 1. Timestamp & Freshness Helpers ───────────────────────────────────── */

check('toMillis normalizes number, Date, Firestore Timestamp, seconds object, and ISO string', () => {
  assert.equal(toMillis(NOW), NOW);
  assert.equal(toMillis(new Date(NOW)), NOW);
  assert.equal(toMillis({ toDate: () => new Date(NOW) }), NOW);
  assert.equal(toMillis({ seconds: Math.floor(NOW / 1000) }), Math.floor(NOW / 1000) * 1000);
  assert.equal(toMillis(new Date(NOW).toISOString()), NOW);
  assert.equal(toMillis(null), null);
  assert.equal(toMillis('not-a-date'), null);
});

check('formatRelativeFreshness returns readable relative labels', () => {
  assert.equal(formatRelativeFreshness(NOW - 10_000, NOW), 'Updated just now');
  assert.equal(formatRelativeFreshness(NOW - 15 * MIN, NOW), 'Updated 15m ago');
  assert.equal(formatRelativeFreshness(NOW - 3 * HR, NOW), 'Updated 3h ago');
  assert.equal(formatRelativeFreshness(NOW - 48 * HR, NOW), 'Updated 2d ago');
  assert.equal(formatRelativeFreshness(null, NOW), null);
});

/* ── 2. Canonical Weather Risk Classification ───────────────────────────── */

check('classifyWeatherRisk matches canonical backend thresholds (>=7 severe, >=4 moderate, >=2 mild, <2 low)', () => {
  assert.equal(classifyWeatherRisk(10).level, 'severe');
  assert.equal(classifyWeatherRisk(7).level, 'severe');
  assert.equal(classifyWeatherRisk(6.9).level, 'moderate');
  assert.equal(classifyWeatherRisk(4).level, 'moderate');
  assert.equal(classifyWeatherRisk(3.5).level, 'mild');
  assert.equal(classifyWeatherRisk(2).level, 'mild');
  assert.equal(classifyWeatherRisk(1.9).level, 'low');
  assert.equal(classifyWeatherRisk(0).level, 'low');
  assert.equal(classifyWeatherRisk(NaN).level, 'low');
});

/* ── 3. Alerts Deduplication, Expiry, Staleness, Filtering & Sorting ────── */

function makeAlert(overrides: Partial<AlertLike> = {}): AlertLike {
  return {
    id: 'a1',
    tripId: 't1',
    category: 'flight',
    severity: 'warning',
    title: 'Flight Delayed 45m',
    message: 'Departure delayed.',
    active: true,
    read: false,
    createdAt: NOW - 20 * MIN,
    updatedAt: NOW - 10 * MIN,
    ...overrides,
  };
}

check('isAlertExpired and isAlertEffectivelyActive handle expired alerts and completed trips', () => {
  const expired = makeAlert({ expiresAt: NOW - 1_000 });
  const future = makeAlert({ expiresAt: NOW + 60_000 });
  assert.equal(isAlertExpired(expired, NOW), true);
  assert.equal(isAlertExpired(future, NOW), false);
  assert.equal(isAlertEffectivelyActive(expired, false, NOW), false);
  assert.equal(isAlertEffectivelyActive(future, false, NOW), true);
  assert.equal(isAlertEffectivelyActive(future, true, NOW), false);
});

check('isAlertStale flags alerts older than 6 hours', () => {
  const fresh = makeAlert({ updatedAt: NOW - 2 * HR });
  const stale = makeAlert({ updatedAt: NOW - 7 * HR });
  assert.equal(isAlertStale(fresh, 6 * HR, NOW), false);
  assert.equal(isAlertStale(stale, 6 * HR, NOW), true);
});

check('normalizeAlertCategory maps gate/boarding/check_in/baggage into flight', () => {
  assert.equal(normalizeAlertCategory('gate'), 'flight');
  assert.equal(normalizeAlertCategory('BOARDING'), 'flight');
  assert.equal(normalizeAlertCategory('check_in'), 'flight');
  assert.equal(normalizeAlertCategory('baggage'), 'flight');
  assert.equal(normalizeAlertCategory('weather'), 'weather');
  assert.equal(normalizeAlertCategory('transport'), 'transport');
  assert.equal(normalizeAlertCategory('other'), 'general');
});

check('dedupeAlerts keeps newest duplicate by trip + normalized category + severity + title', () => {
  const older = makeAlert({ id: 'old', category: 'gate', title: 'Gate Changed', updatedAt: NOW - 30 * MIN });
  const newer = makeAlert({ id: 'new', category: 'flight', title: '  gate changed ', updatedAt: NOW - 5 * MIN });
  const distinct = makeAlert({ id: 'other', category: 'weather', severity: 'critical', title: 'Storm Warning' });

  const deduped = dedupeAlerts([older, newer, distinct]);
  assert.equal(deduped.length, 2);
  assert.ok(deduped.some((a) => a.id === 'new'));
  assert.ok(!deduped.some((a) => a.id === 'old'));
});

check('filterAndSortAlerts orders active before resolved and critical before warning/info/low', () => {
  const alerts: AlertLike[] = [
    makeAlert({ id: 'resolved-crit', severity: 'critical', active: false, title: 'Old Cancel', updatedAt: NOW - 1 * MIN }),
    makeAlert({ id: 'active-info', severity: 'info', active: true, title: 'Check-in Open', updatedAt: NOW - 2 * MIN }),
    makeAlert({ id: 'active-crit', severity: 'critical', active: true, title: 'Flight Cancelled', updatedAt: NOW - 10 * MIN }),
    makeAlert({ id: 'active-warn', severity: 'warning', active: true, title: 'Flight Delayed', updatedAt: NOW - 5 * MIN }),
  ];

  const sorted = filterAndSortAlerts(alerts, { sort: 'severity', nowMs: NOW });
  assert.deepEqual(sorted.map((a) => a.id), ['active-crit', 'active-warn', 'active-info', 'resolved-crit']);
});

check('filterAndSortAlerts filters by status (active/unread/resolved), severity (info includes low), and category', () => {
  const alerts: AlertLike[] = [
    makeAlert({ id: 'a-crit', category: 'flight', severity: 'critical', active: true, read: false, title: 'Cancel' }),
    makeAlert({ id: 'a-low', category: 'weather', severity: 'low', active: true, read: true, title: 'Light Breeze' }),
    makeAlert({ id: 'a-exp', category: 'transport', severity: 'warning', active: true, read: false, expiresAt: NOW - 1000, title: 'Old Traffic' }),
  ];

  assert.deepEqual(
    filterAndSortAlerts(alerts, { status: 'active', nowMs: NOW }).map((a) => a.id),
    ['a-crit', 'a-low'],
  );
  assert.deepEqual(
    filterAndSortAlerts(alerts, { status: 'resolved', nowMs: NOW }).map((a) => a.id),
    ['a-exp'],
  );
  assert.deepEqual(
    filterAndSortAlerts(alerts, { status: 'unread', nowMs: NOW }).map((a) => a.id),
    ['a-crit', 'a-exp'],
  );
  assert.deepEqual(
    filterAndSortAlerts(alerts, { severity: 'info', nowMs: NOW }).map((a) => a.id),
    ['a-low'],
  );
  assert.deepEqual(
    filterAndSortAlerts(alerts, { category: 'weather', nowMs: NOW }).map((a) => a.id),
    ['a-low'],
  );
});

/* ── 4. Recommendations Filtering, Sorting & Score Normalization ────────── */

check('filterAndSortRecommendations excludes expired and dismissed items and sorts by priority/confidence/newest', () => {
  const recs: RecommendationLike[] = [
    { id: 'r1', kind: 'weather_advisory', urgency: 'low', confidenceScore: 0.95, createdAt: NOW - 1 * MIN },
    { id: 'r2', kind: 'action', urgency: 'high', confidenceScore: 0.70, createdAt: NOW - 10 * MIN },
    { id: 'r3', kind: 'alternative_flight', urgency: 'medium', confidenceScore: 0.85, createdAt: NOW - 5 * MIN },
    { id: 'r-exp', kind: 'action', urgency: 'high', confidenceScore: 0.99, expiresAt: NOW - 1000, createdAt: NOW },
    { id: 'r-dis', kind: 'smart_tip', urgency: 'high', confidenceScore: 0.99, createdAt: NOW },
  ];

  const dismissed = new Set(['r-dis']);
  assert.deepEqual(
    filterAndSortRecommendations(recs, { sort: 'priority', dismissedIds: dismissed, nowMs: NOW }).map((r) => r.id),
    ['r2', 'r3', 'r1'],
  );
  assert.deepEqual(
    filterAndSortRecommendations(recs, { sort: 'confidence', dismissedIds: dismissed, nowMs: NOW }).map((r) => r.id),
    ['r1', 'r3', 'r2'],
  );
  assert.deepEqual(
    filterAndSortRecommendations(recs, { sort: 'newest', dismissedIds: dismissed, nowMs: NOW }).map((r) => r.id),
    ['r1', 'r3', 'r2'],
  );
  assert.deepEqual(
    filterAndSortRecommendations(recs, { tab: 'flight', dismissedIds: dismissed, nowMs: NOW }).map((r) => r.id),
    ['r2', 'r3'],
  );
});

check('normalizeDestinationMatchPercent bounds scores honestly to 0–100% with or without budget weight', () => {
  assert.equal(normalizeDestinationMatchPercent(0), 0);
  assert.equal(normalizeDestinationMatchPercent(-5), 0);
  assert.equal(normalizeDestinationMatchPercent(110, { proximity: 25 }), 100);
  assert.equal(normalizeDestinationMatchPercent(125, { budget: 15 }), 100);
  assert.equal(normalizeDestinationMatchPercent(145, { budget: 15 }), 100); // never > 100%
  assert.equal(normalizeDestinationMatchPercent(55, null), 50);
  assert.equal(normalizeDestinationMatchPercent(100, { budget: 15 }), 80);
});

/* ── 5. Explore Search & Destination Category Filters ───────────────────── */

check('filterAndSortSearchResults filters by type and sorts by relevance/rating/name', () => {
  const items = [
    { id: '1', type: 'destination', name: 'Zanzibar', rating: 4.6 },
    { id: '2', type: 'event', name: 'Nyege Nyege Festival', rating: 4.9 },
    { id: '3', type: 'destination', name: 'Bwindi Forest', rating: 4.8 },
  ];

  assert.deepEqual(
    filterAndSortSearchResults(items, { typeFilter: 'event' }).map((i) => i.id),
    ['2'],
  );
  assert.deepEqual(
    filterAndSortSearchResults(items, { typeFilter: 'destination', sortBy: 'rating' }).map((i) => i.id),
    ['3', '1'],
  );
  assert.deepEqual(
    filterAndSortSearchResults(items, { typeFilter: 'all', sortBy: 'name' }).map((i) => i.id),
    ['3', '2', '1'],
  );
});

check('filterAndSortDestinations filters by minRating and searchQuery and sorts cleanly', () => {
  const dests = [
    { id: 'd1', name: 'Kampala', country: 'Uganda', rating: 4.2, popularity: 90 },
    { id: 'd2', name: 'Entebbe', country: 'Uganda', rating: 4.7, popularity: 70 },
    { id: 'd3', name: 'Arusha', country: 'Tanzania', rating: 3.8, popularity: 80 },
  ];

  assert.deepEqual(
    filterAndSortDestinations(dests, { minRating: 4.0, sortBy: 'rating' }).map((d) => d.id),
    ['d2', 'd1'],
  );
  assert.deepEqual(
    filterAndSortDestinations(dests, { searchQuery: 'uganda', sortBy: 'name' }).map((d) => d.id),
    ['d2', 'd1'],
  );
  assert.deepEqual(
    filterAndSortDestinations(dests, { sortBy: 'popularity' }).map((d) => d.id),
    ['d1', 'd3', 'd2'],
  );
});

/* ── 6. Trip Recovery Live-Data Conflict Detection ──────────────────────── */

check('detectRecoveryLiveConflict detects landed, newly cancelled, cleared delay, and dropped weather risk', () => {
  assert.ok(
    detectRecoveryLiveConflict({
      planDisruptionType: 'flight_delayed',
      planStatus: 'active',
      flightStatus: 'landed',
      delayMinutes: 0,
    })?.includes('landed'),
  );
  assert.ok(
    detectRecoveryLiveConflict({
      planDisruptionType: 'flight_delayed',
      planStatus: 'accepted',
      flightStatus: 'cancelled',
    })?.includes('cancellation'),
  );
  assert.ok(
    detectRecoveryLiveConflict({
      planDisruptionType: 'flight_delayed',
      planStatus: 'active',
      flightStatus: 'active',
      delayMinutes: 10,
    })?.includes('minimal or no delay'),
  );
  assert.ok(
    detectRecoveryLiveConflict({
      planDisruptionType: 'weather_severe',
      planStatus: 'active',
      weatherRiskScore: 2,
    })?.includes('dropped to low/mild'),
  );
});

check('detectRecoveryLiveConflict returns null for consistent or terminal plans', () => {
  assert.equal(
    detectRecoveryLiveConflict({
      planDisruptionType: 'flight_delayed',
      planStatus: 'active',
      flightStatus: 'active',
      delayMinutes: 55,
    }),
    null,
  );
  assert.equal(
    detectRecoveryLiveConflict({
      planDisruptionType: 'flight_delayed',
      planStatus: 'completed',
      flightStatus: 'landed',
    }),
    null,
  );
});

/* ── 7. Map Geometry Crash Guards (NaN / Bounds / Truncated Polyline) ───── */

check('safeGenerateArc never returns NaN for identical or antipodal coordinates', () => {
  const same = safeGenerateArc(
    { latitude: 0.3476, longitude: 32.5825 },
    { latitude: 0.3476, longitude: 32.5825 },
  );
  assert.equal(same.length, 1);
  assert.ok(same.every((p) => isValidLatLng(p)));

  const antipodal = safeGenerateArc(
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 180 },
  );
  assert.equal(antipodal.length, 2);
  assert.ok(antipodal.every((p) => isValidLatLng(p)));

  const normal = safeGenerateArc(
    { latitude: 0.0424, longitude: 32.4435 },
    { latitude: -1.3192, longitude: 36.9278 },
    20,
  );
  assert.equal(normal.length, 21);
  assert.ok(normal.every((p) => isValidLatLng(p)));
});

check('safeDecodePolyline safely handles truncated or malformed strings without NaN', () => {
  const valid = safeDecodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(valid.length, 3);
  assert.ok(valid.every((p) => isValidLatLng(p)));

  const truncated = safeDecodePolyline('_p~iF~ps|U_ulL');
  assert.ok(truncated.every((p) => isValidLatLng(p)));
  assert.deepEqual(safeDecodePolyline(''), []);
  assert.deepEqual(safeDecodePolyline(null), []);
});

check('clampRegion and parseSafeLatLng reject NaN and guarantee valid LatLngBounds', () => {
  assert.equal(parseSafeLatLng('not-a-num', '32.5'), null);
  assert.equal(parseSafeLatLng(95, 32.5), null);
  assert.deepEqual(parseSafeLatLng('0.34', '32.58'), { latitude: 0.34, longitude: 32.58 });

  const clamped = clampRegion({ latitude: 80, longitude: 32, latitudeDelta: 120, longitudeDelta: 300 });
  assert.ok(clamped.latitude - clamped.latitudeDelta / 2 >= -85);
  assert.ok(clamped.latitude + clamped.latitudeDelta / 2 <= 85);
  assert.ok(clamped.longitudeDelta <= 170);
});

check('resolveLocationCoords prefers structured airport coords and avoids substring false positives', () => {
  const structured = resolveLocationCoords('Unknown Place', { latitude: 1.23, longitude: 34.56 });
  assert.deepEqual(structured, { latitude: 1.23, longitude: 34.56 });

  const ebb = resolveLocationCoords('EBB Entebbe');
  assert.deepEqual(ebb, { latitude: 0.0424, longitude: 32.4435 });

  // "Bristol" contains "IST" as a substring — must NOT falsely match Istanbul
  assert.equal(resolveLocationCoords('Bristol'), null);
});

/* ── 8. Strict Operator Country & Service Matching ──────────────────────── */

check('operatorOperatesInCountry matches base country, operatingCountries list, and ISO codes while rejecting other countries', () => {
  const ugOp = { name: 'Pearl Safaris', country: 'Uganda', operatingCountries: ['Uganda', 'Rwanda'], services: ['transport'] };
  const keOp = { name: 'Savannah Rides', country: 'Kenya', operatingCountries: ['Kenya'], services: ['transport'] };

  assert.equal(normalizeCountryName('UG'), 'uganda');
  assert.equal(inferCountryFromText('Kampala, Uganda'), 'uganda');
  assert.deepEqual(getOperatorOperatingCountries(ugOp), ['Uganda', 'Rwanda']);

  assert.equal(operatorOperatesInCountry(ugOp, 'Uganda'), true);
  assert.equal(operatorOperatesInCountry(ugOp, undefined, 'UG'), true);
  assert.equal(operatorOperatesInCountry(ugOp, 'Rwanda'), true);
  assert.equal(operatorOperatesInCountry(ugOp, 'Kenya'), false);
  assert.equal(operatorOperatesInCountry(keOp, 'Uganda'), false);
});

check('operatorOffersService strictly enforces declared services instead of matching every operator', () => {
  const transportOnly = { name: 'Entebbe Shuttles', country: 'Uganda', services: ['transport', 'airport_transfer'] };
  const fullSafari = { name: 'Bwindi Expeditions', country: 'Uganda', services: ['transport', 'accommodation', 'tour_guide', 'activities'] };

  assert.equal(operatorOffersService(transportOnly, 'transport'), true);
  assert.equal(operatorOffersService(transportOnly, 'airport_transfer'), true);
  assert.equal(operatorOffersService(transportOnly, 'accommodation'), false);
  assert.equal(operatorOffersService(transportOnly, 'tour_guide'), false);

  assert.equal(operatorOffersServices(transportOnly, ['transport', 'accommodation'], 'all'), false);
  assert.equal(operatorOffersServices(fullSafari, ['transport', 'accommodation'], 'all'), true);
});

check('filterOperatorsByCriteria and rankOperators strictly return only operators in target country offering requested services', () => {
  const operators = [
    { id: 'op-ug-ride', name: 'Kampala Transfers', country: 'Uganda', operatingCountries: ['Uganda'], services: ['transport', 'airport_transfer'], active: true },
    { id: 'op-ug-safari', name: 'Pearl Gorilla Tours', country: 'Uganda', operatingCountries: ['Uganda', 'Rwanda'], services: ['transport', 'accommodation', 'tour_guide'], active: true },
    { id: 'op-ke-safari', name: 'Nairobi Safaris', country: 'Kenya', operatingCountries: ['Kenya'], services: ['transport', 'accommodation', 'tour_guide'], active: true },
    { id: 'op-ug-inactive', name: 'Paused Operator', country: 'Uganda', operatingCountries: ['Uganda'], services: ['transport', 'accommodation'], active: false },
  ];

  const ugTransport = filterOperatorsByCriteria(operators, { country: 'Uganda', services: ['transport'] });
  assert.deepEqual(ugTransport.map((o) => o.id).sort(), ['op-ug-ride', 'op-ug-safari']);

  const ugSafari = filterOperatorsByCriteria(operators, { country: 'Uganda', services: ['transport', 'accommodation'] });
  assert.deepEqual(ugSafari.map((o) => o.id), ['op-ug-safari']);

  const ranked = rankOperators(operators as any, {
    destination: { name: 'Bwindi', country: 'Uganda', countryCode: 'UG' },
    departureDate: '2026-12-01',
    returnDate: '2026-12-05',
    travelers: 2,
    tripType: 'safari',
    services: ['transport', 'accommodation'],
    budgetMin: null,
    budgetMax: null,
    currency: 'USD',
    notes: '',
  });
  assert.deepEqual(ranked.map((r) => r.operator.id), ['op-ug-safari']);
  assert.equal(ranked[0].tier, 'strong');
});

check('TICS custom Google Maps style rules are defined with dark navy geometry', () => {
  assert.ok(Array.isArray(TICS_GOOGLE_MAP_STYLES) && TICS_GOOGLE_MAP_STYLES.length >= 15);
  assert.equal(TICS_GOOGLE_MAP_STYLES[0].elementType, 'geometry');
  assert.equal(TICS_GOOGLE_MAP_STYLES[0].stylers[0].color, '#0b0f1f');
});

/* ── 9. Ecosystem Fixes: Pricing, Reliability Signals & Operator Copilot ── */

check('rankOperators uses operator servicePricing, priceFrom, and verified response metrics honestly', () => {
  const fastAffordable = {
    id: 'op-fast',
    name: 'Fast Pearl Safaris',
    country: 'Uganda',
    operatingCountries: ['Uganda'],
    services: ['transport', 'tour_guide'],
    priceFrom: 120,
    priceCurrency: 'USD',
    servicePricing: { transport: 60, tour_guide: 50 },
    avgResponseMinutes: 15,
    completedBookings: 12,
    active: true,
  };
  const expensiveSlow = {
    id: 'op-slow',
    name: 'Slow Luxury Tours',
    country: 'Uganda',
    operatingCountries: ['Uganda'],
    services: ['transport', 'tour_guide'],
    priceFrom: 900,
    priceCurrency: 'USD',
    avgResponseMinutes: 900,
    completedBookings: 1,
    active: true,
  };

  const ranked = rankOperators([expensiveSlow, fastAffordable] as any, {
    destination: { name: 'Bwindi', country: 'Uganda', countryCode: 'UG' },
    departureDate: '2026-12-01',
    returnDate: '2026-12-04',
    travelers: 2,
    tripType: 'safari',
    services: ['transport', 'tour_guide'],
    budgetMin: 80,
    budgetMax: 250,
    currency: 'USD',
    notes: '',
  });

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].operator.id, 'op-fast');
  assert.ok(ranked[0].reasons.some((r) => r.includes('Pricing fits your budget')));
  assert.ok(ranked[0].reasons.some((r) => r.includes('Replies in ~15m')));
  assert.ok(ranked[1].caveats.some((c) => c.includes('exceed your max budget')));
});

check('Operator AI Copilot drafts grounded proposals and computes real demand insights', () => {
  const op: any = {
    uid: 'op-1',
    name: 'Pearl Expeditions',
    email: 'info@pearl.ug',
    role: 'operator',
    country: 'Uganda',
    operatingCountries: ['Uganda'],
    services: ['transport', 'airport_transfer', 'tour_guide'],
    priceFrom: 100,
    priceCurrency: 'USD',
    servicePricing: { transport: 60, tour_guide: 40 },
  };
  const req: any = {
    id: 'req-1',
    travelerId: 't-1',
    travelerName: 'Dennis Kavuma',
    operatorId: 'op-1',
    destination: 'Bwindi',
    destinationCountry: 'Uganda',
    departureDate: '2026-12-01',
    returnDate: '2026-12-04',
    travelers: 2,
    tripType: 'safari',
    services: ['transport', 'tour_guide'],
    currency: 'USD',
    status: 'pending',
    createdAt: NOW - 60 * MIN,
  };

  const draft = draftOperatorProposal(req, op);
  assert.equal(draft.price, 300); // (60 + 40) * 3 days
  assert.equal(draft.currency, 'USD');
  assert.ok(draft.message.includes('Bwindi'));
  assert.ok(draft.pricingBasis.includes('rate card'));

  const insights = computeOperatorDemandInsights(
    [
      req,
      {
        ...req,
        id: 'req-2',
        status: 'completed',
        createdAt: NOW - 120 * MIN,
        operatorResponse: { decision: 'accepted', respondedAt: NOW - 100 * MIN },
      },
    ],
    op,
  );
  assert.equal(insights.totalRequests, 2);
  assert.equal(insights.conversionRate, 50);
  assert.equal(insights.avgResponseMinutes, 20);
  assert.equal(insights.topServices[0].key, 'transport');
});

(async () => {
  for (const { name, fn } of queue) {
    try {
      await fn();
      passed++;
      results.push(`PASS  ${name}`);
    } catch (err: any) {
      results.push(`FAIL  ${name}\n      ${err?.message ?? String(err)}`);
    }
  }
  console.log(results.join('\n'));
  console.log(`\n${passed} passed, ${results.length - passed} failed`);
  process.exit(results.length === passed ? 0 : 1);
})();
