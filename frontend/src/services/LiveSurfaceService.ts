import { Platform } from 'react-native';

import {
  ensureNotificationChannels,
  NOTIFICATION_CHANNELS,
} from '@/src/hooks/usePushNotifications';
import type { Alert } from '@/src/store/alertStore';
import type { FlightMonitoring } from '@/src/store/flightMonitoringStore';
import type { Trip } from '@/src/store/tripStore';
import type { WeatherSummary } from '@/src/store/weatherStore';
import { isTripActive } from '@/src/utils/tripStatus';
import type {
  LiveJourneySnapshot,
  LiveJourneyStatusTone,
} from './WidgetBridge';

export const LIVE_JOURNEY_NOTIFICATION_ID = 'tics-live-journey-banner';

function extractAirportCode(raw: string | undefined | null, explicit?: string): string {
  if (explicit && explicit.trim().length >= 3) {
    return explicit.trim().slice(0, 3).toUpperCase();
  }
  const str = (raw ?? '').trim();
  const paren = str.match(/\(([A-Z]{3})\)/);
  if (paren?.[1]) return paren[1];
  const letters = str.replace(/[^a-zA-Z]/g, '').toUpperCase();
  return letters.length >= 3 ? letters.slice(0, 3) : '---';
}

function extractCityName(raw: string | undefined | null, explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return explicit.trim();
  const str = (raw ?? '').trim();
  if (!str) return 'Origin';
  return str.replace(/\s*\([A-Z]{3}\)\s*/g, '').split(',')[0]?.trim() || str;
}

function formatClockTime(iso: string | null | undefined): string {
  if (!iso) return 'Scheduled';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Scheduled';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function computeFlightProgress(trip: Trip, flight?: FlightMonitoring | null): number {
  if (flight?.status === 'landed') return 100;
  if (flight?.status === 'canceled') return 0;

  const depIso = flight?.departureActual ?? flight?.estimatedDeparture ?? trip.departureTime;
  const arrIso = flight?.arrivalActual ?? flight?.estimatedArrival ?? trip.arrivalTime;
  const dep = depIso ? new Date(depIso).getTime() : NaN;
  const arr = arrIso ? new Date(arrIso).getTime() : NaN;
  const now = Date.now();

  if (!Number.isNaN(dep) && !Number.isNaN(arr) && arr > dep) {
    if (now <= dep) return trip.status === 'boarding' ? 14 : 6;
    if (now >= arr) return 100;
    const pct = Math.round(((now - dep) / (arr - dep)) * 100);
    return Math.max(12, Math.min(96, pct));
  }

  if (flight?.status === 'active' || trip.status === 'airborne') return 58;
  if (trip.status === 'boarding') return 18;
  return 8;
}

function resolveStatus(
  trip: Trip,
  flight: FlightMonitoring | null | undefined,
  activeAlerts: Alert[],
): { label: string; tone: LiveJourneyStatusTone } {
  const hasCritical = activeAlerts.some((a) => a.severity === 'critical');
  if (flight?.status === 'canceled' || trip.status === 'canceled') {
    return { label: 'CANCELED', tone: 'at_risk' };
  }
  if ((flight?.delayMinutes ?? 0) >= 15 || trip.status === 'delayed') {
    const mins = flight?.delayMinutes;
    return {
      label: mins && mins > 0 ? `DELAYED ${mins}M` : 'DELAYED',
      tone: 'delayed',
    };
  }
  if (hasCritical || trip.monitoringStatus === 'at_risk') {
    return { label: 'AT RISK', tone: 'at_risk' };
  }
  if (flight?.status === 'active' || trip.status === 'airborne') {
    return { label: 'IN FLIGHT', tone: 'airborne' };
  }
  if (trip.status === 'boarding') {
    return { label: 'BOARDING', tone: 'boarding' };
  }
  return { label: 'ON TIME', tone: 'on_time' };
}

/**
 * Selects the highest-priority active/upcoming trip and builds a unified
 * snapshot consumed by both the Android Home-Screen Widget and the Lock-Screen
 * Live Journey Notification.
 */
export function buildLiveJourneySnapshot(params: {
  trips: Trip[];
  flightByTripId: Record<string, FlightMonitoring | undefined>;
  weatherByTripId: Record<string, WeatherSummary | null | undefined>;
  alertsByTripId: Record<string, Alert[] | undefined>;
  userAlerts: Alert[];
}): LiveJourneySnapshot {
  const { trips, flightByTripId, weatherByTripId, alertsByTripId, userAlerts } = params;

  const activeTrips = trips
    .filter((t) => isTripActive(t))
    .sort((a, b) => {
      const aTime = new Date(a.departureTime).getTime() || Number.MAX_SAFE_INTEGER;
      const bTime = new Date(b.departureTime).getTime() || Number.MAX_SAFE_INTEGER;
      return aTime - bTime;
    });

  const primary = activeTrips[0] ?? null;
  const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (!primary) {
    return {
      hasActiveTrip: false,
      tripId: null,
      title: 'No Active Journey',
      fromCode: 'EBB',
      fromCity: 'Ready to depart',
      toCode: 'JRO',
      toCity: 'Add a trip in TICS',
      flightNumber: 'TICS LIVE',
      airline: 'Travel Intelligence',
      statusLabel: 'STANDBY',
      statusTone: 'idle',
      gate: '—',
      terminal: '',
      departureLabel: 'Tap to plan',
      weatherTemp: '--°C',
      weatherSummary: 'Telemetry idle',
      alertCount: 0,
      topAlertTitle: null,
      lastMileLabel: 'Pickup standby',
      progressPercent: 0,
      deepLink: '/(tabs)/dashboard',
      updatedAtLabel: nowLabel,
    };
  }

  const flight = flightByTripId[primary.id] ?? null;
  const weather = weatherByTripId[primary.id] ?? null;
  const tripAlerts = (alertsByTripId[primary.id] ?? userAlerts.filter((a) => a.tripId === primary.id))
    .filter((a) => a.active && !a.read);

  const { label: statusLabel, tone: statusTone } = resolveStatus(primary, flight, tripAlerts);

  const fromCode = extractAirportCode(
    flight?.departureAirport ?? primary.from,
    primary.departureAirport?.airportCode,
  );
  const toCode = extractAirportCode(
    flight?.arrivalAirport ?? primary.to,
    primary.destinationAirport?.airportCode,
  );
  const fromCity = extractCityName(primary.from, primary.departureAirport?.city);
  const toCity = extractCityName(primary.to, primary.destinationAirport?.city);

  const gateVal = flight?.gate?.trim() ? `Gate ${flight.gate.trim()}` : 'Gate TBD';
  const termVal = flight?.terminal?.trim() ? `T${flight.terminal.trim()}` : '';
  const flightNum = (flight?.flightNumber ?? primary.flightNumber ?? '').trim() || 'TICS';
  const airline = (flight?.airline ?? primary.airline ?? '').trim() || 'Live Sync';

  const weatherTemp =
    typeof weather?.tempC === 'number' ? `${Math.round(weather.tempC)}°C` : '--°C';
  const weatherSummary = weather?.weatherMain
    ? `${weatherTemp} ${weather.weatherMain}`
    : weather?.description
      ? `${weatherTemp} ${weather.description}`
      : 'Weather synced';

  const lastMileLabel =
    primary.lastMileStatus === 'in_progress'
      ? 'Driver en route'
      : primary.lastMileStatus === 'scheduled'
        ? 'Pickup ready'
        : primary.lastMileStatus === 'completed'
          ? 'Transfer done'
          : 'No transfer';

  const departureLabel = formatClockTime(
    flight?.estimatedDeparture ?? flight?.scheduledDeparture ?? primary.departureTime,
  );

  const sortedAlerts = [...tripAlerts].sort((a, b) => {
    const rank = { critical: 0, warning: 1, info: 2, low: 3 };
    return rank[a.severity] - rank[b.severity];
  });

  return {
    hasActiveTrip: true,
    tripId: primary.id,
    title: primary.title || `${fromCode} → ${toCode}`,
    fromCode,
    fromCity,
    toCode,
    toCity,
    flightNumber: flightNum,
    airline,
    statusLabel,
    statusTone,
    gate: gateVal,
    terminal: termVal,
    departureLabel,
    weatherTemp,
    weatherSummary,
    alertCount: sortedAlerts.length,
    topAlertTitle: sortedAlerts[0]?.title ?? null,
    lastMileLabel,
    progressPercent: computeFlightProgress(primary, flight),
    deepLink: `/monitoring/${primary.id}`,
    updatedAtLabel: nowLabel,
  };
}

let lastBannerSignature: string | null = null;

/**
 * Publishes or dismisses the silent ongoing Lock-Screen Live Journey banner.
 */
export async function syncLockScreenJourneyNotification(
  snapshot: LiveJourneySnapshot,
  enabled: boolean,
): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  const Notifications = await ensureNotificationChannels();
  if (!Notifications) return false;

  const { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') return false;

  if (!enabled || !snapshot.hasActiveTrip) {
    if (lastBannerSignature !== null) {
      await Notifications.dismissNotificationAsync(LIVE_JOURNEY_NOTIFICATION_ID).catch(() => {});
      lastBannerSignature = null;
    }
    return false;
  }

  const title = `${snapshot.fromCode} ✈ ${snapshot.toCode} · ${snapshot.statusLabel}`;
  const parts = [
    snapshot.flightNumber,
    snapshot.gate,
    snapshot.departureLabel,
    snapshot.weatherSummary,
    snapshot.alertCount > 0 ? `${snapshot.alertCount} alert${snapshot.alertCount > 1 ? 's' : ''}` : snapshot.lastMileLabel,
  ].filter(Boolean);
  const body = parts.join(' · ');

  const signature = `${title}|${body}`;
  if (signature === lastBannerSignature) return true;

  try {
    await Notifications.scheduleNotificationAsync({
      identifier: LIVE_JOURNEY_NOTIFICATION_ID,
      content: {
        title,
        subtitle: snapshot.airline,
        body,
        sticky: true,
        autoDismiss: false,
        sound: false,
        color: '#1e56cd',
        data: {
          tripId: snapshot.tripId,
          deepLink: snapshot.deepLink,
          channel: NOTIFICATION_CHANNELS.LIVE_JOURNEY,
        },
        ...(Platform.OS === 'android'
          ? {
              priority: Notifications.AndroidNotificationPriority.DEFAULT,
            }
          : {}),
      },
      trigger:
        Platform.OS === 'android'
          ? { channelId: NOTIFICATION_CHANNELS.LIVE_JOURNEY }
          : null,
    });
    lastBannerSignature = signature;
    return true;
  } catch {
    return false;
  }
}

export async function dismissLockScreenJourneyNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const Notifications = await import('expo-notifications');
    await Notifications.dismissNotificationAsync(LIVE_JOURNEY_NOTIFICATION_ID);
    lastBannerSignature = null;
  } catch {
    // Ignore
  }
}

/**
 * Fires an immediate, real OS-level lock-screen & heads-up notification so the
 * traveler can verify delivery, sound, and lock-screen appearance on demand.
 */
export async function sendTestLockScreenNotification(
  kind: 'disruption' | 'pickup' | 'live',
  snapshot?: LiveJourneySnapshot,
): Promise<{ ok: boolean; reason?: string }> {
  if (Platform.OS === 'web') {
    return { ok: false, reason: 'Lock-screen notifications require iOS or Android.' };
  }

  const Notifications = await ensureNotificationChannels();
  if (!Notifications) {
    return { ok: false, reason: 'Notifications module unavailable on this device.' };
  }

  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }
  if (status !== 'granted') {
    return { ok: false, reason: 'Notification permission is blocked in device settings.' };
  }

  const route = snapshot?.hasActiveTrip
    ? `${snapshot.fromCode} → ${snapshot.toCode}`
    : 'EBB → JRO';
  const flight = snapshot?.hasActiveTrip ? snapshot.flightNumber : 'UA 256';
  const deepLink = snapshot?.hasActiveTrip ? snapshot.deepLink : '/(tabs)/alerts';

  const payload =
    kind === 'disruption'
      ? {
          channelId: NOTIFICATION_CHANNELS.CRITICAL,
          title: `⚠ ${flight} Gate & Weather Advisory`,
          body: `${route} · Gate shifted to B4. Driver pickup auto-synced to revised arrival.`,
          priority: Notifications.AndroidNotificationPriority.MAX,
          color: '#EF4444',
        }
      : kind === 'pickup'
        ? {
            channelId: NOTIFICATION_CHANNELS.ASSIGNMENTS,
            title: `🚗 Transfer Confirmed · ${route}`,
            body: `Your TICS operator driver is standing by at Arrivals. Tap to track live.`,
            priority: Notifications.AndroidNotificationPriority.HIGH,
            color: '#34D399',
          }
        : {
            channelId: NOTIFICATION_CHANNELS.DEFAULT,
            title: `✈ Live Journey · ${route}`,
            body: `${flight} · ${snapshot?.gate ?? 'Gate B4'} · ${snapshot?.weatherSummary ?? '24°C Clear'} · On Time`,
            priority: Notifications.AndroidNotificationPriority.HIGH,
            color: '#1e56cd',
          };

  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: payload.title,
        body: payload.body,
        sound: 'default',
        color: payload.color,
        data: {
          deepLink,
          testNotification: true,
          kind,
        },
        ...(Platform.OS === 'android' ? { priority: payload.priority } : {}),
      },
      trigger:
        Platform.OS === 'android'
          ? { channelId: payload.channelId }
          : null,
    });
    return { ok: true };
  } catch (e: any) {
    return { ok: false, reason: e?.message ?? 'Failed to schedule notification.' };
  }
}
