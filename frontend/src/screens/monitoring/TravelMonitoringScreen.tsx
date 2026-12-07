/**
 * TravelMonitoringScreen
 * Real-time trip monitoring dashboard.
 * - Overview tab: flight card, timeline, weather with risk score
 * - Flight tab: live gate/terminal/delay from AviationStack
 * - Connections tab: route & risk
 * - Share button: generates dynamic update via Cloud Function
 * - Refresh button: triggers full monitoring cycle
 */
import { airlineName } from '@/src/utils/airlineDisplay';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Card from '@/src/components/Card';
import PersistentTabBar from '@/src/components/PersistentTabBar';
import { useTripStore } from '@/src/store/tripStore';
import { useWeatherStore } from '@/src/store/weatherStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useAssistantStore } from '@/src/store/assistantStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useTripStatus } from '@/src/hooks/useTripStatus';
import { refreshTripMonitoring, generateShareUpdate } from '@/src/firebase/callables';
import { useAlertModal } from '@/src/components/AlertModal';
import { SafeText } from '@/src/components/responsive/SafeText';
import {
  assessTripConnections,
  connectionStatusColor,
  connectionStatusLabel,
  formatLayoverDuration,
  normalizeTripLegs,
  overallRiskDisplay,
} from '@/src/utils/flightConnections';

type TabKey = 'overview' | 'flight' | 'connections';

/* ── Utilities ──────────────────────────────────────────────────────────────── */

/** Extract the 3-letter IATA code from "EBB Entebbe" or fallback to first 3 chars */
function toCode(v?: string): string {
  if (!v) return '---';
  const firstToken = v.trim().split(/\s+/)[0] ?? '';
  if (/^[A-Z]{3}$/.test(firstToken)) return firstToken;
  const alpha = v.replace(/[^a-zA-Z]/g, '').toUpperCase();
  return alpha.slice(0, 3).padEnd(3, '-') || '---';
}

/** Format duration in minutes to "Xh Ym" */
function formatMins(mins: number): string {
  if (mins <= 0) return '0m';
  const h = Math.floor(Math.abs(mins) / 60);
  const m = Math.abs(mins) % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function InfoRow({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <View className="flex-row items-center justify-between rounded-full bg-tics-amber/25 border border-tics-amber/10 p-5">
      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px]">
        {label}
      </SafeText>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: valueColor ?? 'rgba(248,250,252,0.9)' }} className="text-[13px]">
        {value}
      </SafeText>
    </View>
  );
}

function StatusBadge({ value, positive }: { value: string; positive: boolean }) {
  return (
    <View className={['rounded-full border px-3 py-1', positive ? 'border-tics-green/35 bg-tics-green/15' : 'border-tics-amber/35 bg-tics-amber/15'].join(' ')}>
      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className={['text-[11px]', positive ? 'text-tics-green' : 'text-tics-amber'].join(' ')}>
        {value}
      </SafeText>
    </View>
  );
}

/** Weather risk color */
function riskColor(score: number): string {
  if (score >= 7) return '#EF4444';
  if (score >= 4) return '#F59E0B';
  if (score >= 2) return '#3B82F6';
  return '#22C55E';
}

function WeatherRiskBar({ score }: { score: number }) {
  const color = riskColor(score);
  const label = score >= 7 ? 'Severe' : score >= 4 ? 'Moderate' : score >= 2 ? 'Mild' : 'Clear';
  return (
    <View className="mt-3 px-2">
      <View className="flex-row items-center justify-between mb-1">
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[11px]">Weather risk</SafeText>
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color, fontSize: 11 }}>{label} ({score}/10)</SafeText>
      </View>
      <View className="h-2 rounded-full bg-white/10 border border-tics-amber/10 overflow-hidden">
        <View style={{ width: `${score * 10}%`, height: '100%', backgroundColor: color, borderRadius: 99 }} />
      </View>
    </View>
  );
}

/* ── Screen ─────────────────────────────────────────────────────────────────── */

export default function TravelMonitoringScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const [tab, setTab] = useState<TabKey>('overview');
  const [refreshing, setRefreshing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const { modal: alertModal, showAlert: showAlertModal } = useAlertModal();

  const uid = useAuthStore((s) => s.token);
  const trips = useTripStore((s) => s.trips);
  const trip = useMemo(
    () => trips.find((t) => String(t.id) === String(tripId)) ?? trips[0] ?? null,
    [tripId, trips],
  );

  // Trip status awareness - use centralized status
  const { isCompleted, isCancelled, isDelayed, canMonitor, showLiveTracking, statusInfo } = useTripStatus(trip);
  const isCompletedOrCancelled = isCompleted || isCancelled;

  const flight = useFlightMonitoringStore((s) => trip ? s.byTripId[trip.id] ?? null : null);
  const weather = useWeatherStore((s) => trip ? s.byTripId[trip.id] ?? null : null);

  const now = Date.now();
  const departureMs = trip ? Date.parse(trip.departureTime) : NaN;
  const arrivalMs = trip ? Date.parse(trip.arrivalTime) : NaN;

  const progress = useMemo(() => {
    if (!Number.isFinite(departureMs) || !Number.isFinite(arrivalMs) || arrivalMs <= departureMs) return 0;
    if (now <= departureMs) return 0;
    if (now >= arrivalMs) return 1;
    return (now - departureMs) / (arrivalMs - departureMs);
  }, [arrivalMs, departureMs, now]);

  const remainingLabel = useMemo(() => {
    if (!Number.isFinite(arrivalMs)) return '—';
    const mins = Math.max(0, Math.round((arrivalMs - now) / 60_000));
    return formatMins(mins);
  }, [arrivalMs, now]);

  const hoursUntilDep = Number.isFinite(departureMs)
    ? Math.max(0, (departureMs - now) / 3_600_000)
    : null;

  // Use centralized statusInfo for consistent status across all screens
  const onTime = !isCancelled && !isDelayed && statusInfo.status !== 'delayed';

  // Real connecting-flight & layover analysis (from structured trip.legs + live flight.legs)
  const connectionAnalysis = useMemo(() => {
    const legs = normalizeTripLegs(trip);
    const summary = assessTripConnections(trip, flight);
    const timelineSteps = Array.isArray(trip?.timeline) ? trip.timeline : [];
    const connectionSteps = timelineSteps.filter((step) =>
      /layover|connect|transfer|stopover|transit|leg/i.test(`${step?.kind ?? ''} ${step?.label ?? ''}`),
    );
    const hasMultipleDestinations =
      Array.isArray(trip?.destinations) && trip.destinations.length > 1;
    const isMultiLeg = summary.isMultiLeg || connectionSteps.length > 0 || hasMultipleDestinations;

    const delayMins = flight?.delayMinutes ?? 0;
    const isFlightCanceled = isCancelled || flight?.status === 'canceled';

    let flightRiskLabel: string;
    let flightRiskColor: string;
    if (isFlightCanceled) {
      flightRiskLabel = 'Canceled';
      flightRiskColor = '#EF4444';
    } else if (isCompleted) {
      flightRiskLabel = 'None (Completed)';
      flightRiskColor = '#14B8A6';
    } else if (summary.overallRisk === 'missed') {
      flightRiskLabel = 'Missed Connection';
      flightRiskColor = '#EF4444';
    } else if (summary.overallRisk === 'critical') {
      flightRiskLabel = 'Critical';
      flightRiskColor = '#F97316';
    } else if (delayMins >= 120) {
      flightRiskLabel = 'High';
      flightRiskColor = '#EF4444';
    } else if (summary.overallRisk === 'tight' || isDelayed || delayMins >= 30 || statusInfo.status === 'delayed') {
      flightRiskLabel = summary.overallRisk === 'tight' ? 'Tight Connection' : 'Elevated';
      flightRiskColor = '#F59E0B';
    } else {
      flightRiskLabel = 'Low';
      flightRiskColor = '#22C55E';
    }

    const showDelayWarning = !isCompletedOrCancelled && !isFlightCanceled && delayMins >= 30;
    const riskSummary = overallRiskDisplay(summary.overallRisk);

    return {
      legs,
      summary,
      timelineSteps,
      connectionSteps,
      isMultiLeg,
      delayMins,
      isFlightCanceled,
      flightRiskLabel,
      flightRiskColor,
      riskSummary,
      showDelayWarning,
    };
  }, [trip, flight, isCompleted, isCancelled, isCompletedOrCancelled, isDelayed, statusInfo.status]);

  const flightStatusColor: Record<string, string> = {
    scheduled: '#3B82F6', active: '#22C55E', landed: '#14B8A6',
    canceled: '#EF4444', unknown: '#94A3B8',
  };

  async function handleRefresh() {
    if (!trip || !uid || refreshing) return;
    setRefreshing(true);
    try {
      await refreshTripMonitoring(trip.id);
      showAlertModal('Updated', 'Weather, flight and alerts refreshed.', [{ text: 'OK', style: 'primary' }]);
    } catch (e: any) {
      if (e?.message === 'Unavailable' || e?.code === 'unavailable') {
        showAlertModal('Refresh limited', 'Could not reach server. Showing cached data.', [{ text: 'OK', style: 'primary' }]);
      } else {
        showAlertModal('Refresh failed', e?.message ?? 'Please try again.', [{ text: 'OK', style: 'primary' }]);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleShare() {
    if (!trip) return;
    setSharing(true);
    try {
      const { shareText } = await generateShareUpdate(trip.id);
      await Share.share({ message: shareText, title: trip.title });
    } catch (e: any) {
      const fallback = [`📍 ${trip?.title || 'Trip'}`, `From: ${trip?.from || 'Origin'} → To: ${trip?.to || 'Destination'}`, '', 'Powered by TICS'].filter(Boolean).join('\n');
      try { await Share.share({ message: fallback, title: trip?.title ?? 'TICS Trip' }); } catch { }
    } finally {
      setSharing(false);
    }
  }

  function Pill(key: TabKey, label: string) {
    const active = tab === key;
    return (
      <Pressable key={key} onPress={() => setTab(key)} className={['rounded-full p-4 px-5 border border-tics-amber/20', active ? 'bg-tics-amber/35' : ''].join(' ')}>
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className={['text-center text-[12px]', active ? 'text-tics-text' : 'text-tics-muted'].join(' ')}>
          {label}
        </SafeText>
      </Pressable>
    );
  }

  return (
    <>
      <View className="flex-1 p-1 pb-3">

        {alertModal}

        {/* ── Header ── */}
        <View className="p-2 flex-row items-center justify-between gap-3 bg-tics-amber/25 border border-tics-amber/10 rounded-full mb-3">
          <Pressable
            onPress={() => router.back()}
            style={{ height: 46, width: 46 }}
            className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/20">
            <Ionicons name="chevron-back" size={20} color="rgba(248,250,252,0.9)" />
          </Pressable>

          <View className="items-center flex-1 px-2">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[16px]" numberOfLines={1} ellipsizeMode="tail">
              Travel Monitoring
            </SafeText>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-0.5 text-tics-muted text-[11px]" numberOfLines={1} ellipsizeMode="tail">
              {airlineName(trip?.airline) || trip?.flightNumber || 'Flight tracking'}
            </SafeText>
          </View>

          <View className="flex-row gap-2">
            {/* Share */}
            <Pressable
              onPress={handleShare}
              disabled={sharing}
              style={{ height: 46, width: 46 }}
              className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/20">
              {sharing
                ? <ActivityIndicator size={14} color="rgba(248,250,252,0.75)" />
                : <Ionicons name="share-social-outline" size={17} color="#fff" />}
            </Pressable>
            {/* Refresh */}
            <Pressable
              onPress={handleRefresh}
              disabled={refreshing}
              style={{ height: 46, width: 46 }}
              className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/20">
              {refreshing
                ? <ActivityIndicator size={14} color="#000" />
                : <Ionicons name="refresh" size={17} color="#fff" />}
            </Pressable>
          </View>
        </View>

        {/* ── Tab pills ── */}
        <View className="flex-row gap-2 px-1 mb-4">
          {Pill('overview', 'Overview')}
          {Pill('flight', 'Flight')}
          {Pill('connections', 'Connections')}
        </View>

        <ScrollView
          contentContainerStyle={{ gap: 16 }}
          showsVerticalScrollIndicator={false}
          className="px-1"
        >

          {/* ══════════════════════════════════════════════════════════
            FLIGHT PROGRESS CARD — always visible in all tabs
        ══════════════════════════════════════════════════════════ */}
          <Card accent="blue" className="px-5 py-5 bg-tics-amber/25 border border-tics-amber/10 rounded-4xl">
            <View className="flex-row items-center justify-between">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px]">
                {trip?.flightNumber ?? 'Flight'}{trip?.airline ? ` · ${airlineName(trip.airline)}` : ''}
              </SafeText>
              <StatusBadge value={statusInfo.label} positive={onTime} />
            </View>

            {/* Route */}
            <View className="mt-5 flex-row items-center justify-between">
              <View>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[26px]">
                  {toCode(trip?.from)}
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-tics-muted text-[11px]" numberOfLines={1}>
                  {trip?.from ?? '—'}
                </SafeText>
              </View>
              <View className="items-center flex-1 px-2">
                <Ionicons name="airplane" size={22} color="#3b82f6" />
                {hoursUntilDep != null && hoursUntilDep > 0 && (
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-tics-muted text-[9px]">
                    {hoursUntilDep < 1 ? `${Math.round(hoursUntilDep * 60)}m away` : `${Math.round(hoursUntilDep)}h away`}
                  </SafeText>
                )}
              </View>
              <View className="items-end">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[26px]">
                  {toCode(trip?.to)}
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-tics-muted text-[11px]" numberOfLines={1}>
                  {trip?.to ?? '—'}
                </SafeText>
              </View>
            </View>

            {/* Progress bar */}
            <View className="mt-5 h-2 overflow-hidden rounded-full bg-white/[0.08]">
              <View className="h-2 rounded-full bg-tics-amber/35 border border-tics-amber/20" style={{ width: `${Math.round(progress * 100)}%` }} />
            </View>

            {/* Gate / Terminal / Remaining */}
            <View className="mt-4 flex-row justify-between">
              <View>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] uppercase tracking-wide">Gate</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: flight?.gate ? '#60A5FA' : 'rgba(248,250,252,0.3)' }} className="mt-1 text-[18px]">
                  {flight?.gate ?? '—'}
                </SafeText>
              </View>
              <View className="items-center">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] uppercase tracking-wide">Terminal</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: flight?.terminal ? '#A78BFA' : 'rgba(248,250,252,0.3)' }} className="mt-1 text-[18px]">
                  {flight?.terminal ?? '—'}
                </SafeText>
              </View>
              <View className="items-end">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] uppercase tracking-wide">Remaining</SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-tics-text text-[18px]">
                  {remainingLabel}
                </SafeText>
              </View>
            </View>

            {/* Delay banner */}
            {flight?.delayMinutes != null && flight.delayMinutes > 0 && (
              <View className="mt-4 flex-row items-center gap-3 rounded-xl border border-tics-amber/30 bg-tics-amber/10 px-4 py-3">
                <Ionicons name="warning-outline" size={18} color="#F59E0B" />
                <View className="flex-1">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[12px]">
                    Delayed {flight.delayMinutes} minutes
                  </SafeText>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[11px] mt-0.5">
                    Status: {flight.status} · Check airline app for latest
                  </SafeText>
                </View>
              </View>
            )}

            {/* No flight data prompt */}
            {!flight && (
              <Pressable onPress={handleRefresh} disabled={refreshing} className="mt-4 active:opacity-70">
                <View className="flex-row items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-3">
                  {refreshing
                    ? <ActivityIndicator size={14} color="rgba(248,250,252,0.4)" />
                    : <Ionicons name="refresh-outline" size={15} color="rgba(248,250,252,0.4)" />}
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[11px] flex-1">
                    {refreshing ? 'Loading flight data…' : 'Tap to fetch live gate, terminal & delay'}
                  </SafeText>
                </View>
              </Pressable>
            )}
          </Card>

          {/* ══════════════════════════════════════════════════════════
            OVERVIEW TAB
        ══════════════════════════════════════════════════════════ */}
          {tab === 'overview' && (
            <>
              {/* Timeline summary */}
              <Card accent="green" className="py-5">
                <View className="flex-row items-center justify-between mb-4">
                  <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text uppercase text-sm ml-2 text-[14px]">Timeline</Text>
                  {trip && (
                    <Pressable
                      onPress={() => router.push(({ pathname: `/timeline/${trip.id}` } as any))}
                      className="flex-row items-center gap-1 bg-tics-amber/35 border border-tics-amber/20 rounded-full px-3 py-2"
                    >
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-[12px] text-tics-muted">Full view</SafeText>
                      <Ionicons name="chevron-forward" size={12} color="rgba(248,250,252,0.55)" />
                    </Pressable>
                  )}
                </View>
                <View className="gap-3">
                  {[
                    {
                      label: 'Departure',
                      value: trip?.departureTime ? new Date(trip.departureTime).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—',
                      color: '#3B82F6',
                    },
                    {
                      label: 'Monitoring Status',
                      value: statusInfo.label,
                      color: statusInfo.color,
                    },
                    {
                      label: 'Arrival',
                      value: trip?.arrivalTime ? new Date(trip.arrivalTime).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—',
                      color: '#22C55E',
                    },
                  ].map((row) => (
                    <View key={row.label} className="flex-row items-center justify-between rounded-full bg-tics-amber/25 border border-tics-amber/10 p-5">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px]">{row.label}</SafeText>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: row.color }} className="text-[12px]">{row.value}</SafeText>
                    </View>
                  ))}
                </View>
              </Card>

              {/* Weather card */}
              <Card accent="blue" className="">
                <View className="flex-row items-center justify-between mb-1">
                  <View className="flex-row items-center gap-2 ml-2">
                    <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text uppercase text-sm text-[14px]">
                      Weather at Destination
                    </Text>
                  </View>
                  {weather?.tempC != null && (
                    <View className="rounded-full border border-tics-amber/20 bg-tics-amber/35 px-4 py-2">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[14px]">
                        {Math.round(weather.tempC)}°C
                      </SafeText>
                    </View>
                  )}
                </View>

                {weather ? (
                  <View className="mt-3 gap-2">
                    <InfoRow label="Location" value={weather.label} />
                    {weather.description && (
                      <InfoRow
                        label="Conditions"
                        value={weather.description.charAt(0).toUpperCase() + weather.description.slice(1)}
                      />
                    )}
                    {weather.tempC != null && (
                      <InfoRow label="Temperature" value={`${Math.round(weather.tempC)}°C${weather.feelsLikeC != null ? ` · feels ${Math.round(weather.feelsLikeC)}°C` : ''}`} valueColor="#FBBF24" />
                    )}
                    {weather.humidity != null && (
                      <InfoRow label="Humidity" value={`${weather.humidity}%`} />
                    )}
                    {weather.windKph != null && (
                      <InfoRow label="Wind" value={`${weather.windKph} km/h`} />
                    )}
                    {/* Risk bar */}
                    <WeatherRiskBar score={weather.riskScore} />
                    {/* AI summary */}
                    {weather.riskSummary && (
                      <View className="mt-2 rounded-full bg-tics-amber/25 border border-tics-amber/10 px-4 py-3">
                        <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px] leading-5">
                          {weather.riskSummary}
                        </Text>
                      </View>
                    )}
                  </View>
                ) : (
                  <Pressable
                    onPress={handleRefresh}
                    disabled={refreshing}
                    className="mt-4 flex-row items-center gap-2 rounded-full border border-tics-amber/40 bg-white/[0.06] px-4 py-4 active:opacity-70"
                  >
                    {refreshing
                      ? <ActivityIndicator size={16} color="#FBBF24" />
                      : <Ionicons name="cloud-outline" size={20} color="rgba(248,250,252,0.3)" />}
                    <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px] flex-1">
                      {refreshing ? 'Loading weather…' : `Tap to load weather at ${trip?.to ?? 'destination'}`}
                    </Text>
                    {!refreshing && <Ionicons name="refresh-outline" size={14} color="rgba(248,250,252,0.25)" />}
                  </Pressable>
                )}
              </Card>
            </>
          )}

          {/* ══════════════════════════════════════════════════════════
            FLIGHT TAB
        ══════════════════════════════════════════════════════════ */}
          {tab === 'flight' && (
            <Card accent="blue" className="py-3">
              <View className="flex-row items-center gap-2 mb-4 px-1">
                <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text uppercase text-[12px]">Flight Monitoring</Text>
              </View>

              {flight ? (
                <View className="gap-3">
                  <InfoRow
                    label="Status"
                    value={flight.status.charAt(0).toUpperCase() + flight.status.slice(1)}
                    valueColor={flightStatusColor[flight.status] ?? '#94A3B8'}
                  />
                  <InfoRow label="Gate" value={flight.gate ?? 'Not assigned'} valueColor={flight.gate ? '#60A5FA' : undefined} />
                  <InfoRow label="Terminal" value={flight.terminal ?? 'Not assigned'} valueColor={flight.terminal ? '#A78BFA' : undefined} />
                  <InfoRow
                    label="Delay"
                    value={flight.delayMinutes != null && flight.delayMinutes > 0 ? `${flight.delayMinutes} minutes` : 'None reported'}
                    valueColor={flight.delayMinutes != null && flight.delayMinutes > 0 ? '#F59E0B' : '#22C55E'}
                  />
                  {flight.departureActual && (
                    <InfoRow
                      label="Actual departure"
                      value={new Date(flight.departureActual).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                      valueColor="#60A5FA"
                    />
                  )}

                  {flight.delayMinutes != null && flight.delayMinutes >= 30 && (
                    <View className="mt-2 rounded-xl border border-tics-amber/30 bg-tics-amber/10 px-4 py-3 gap-1">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[12px]">
                        ⚠ {flight.delayMinutes >= 120 ? 'Significant' : 'Moderate'} delay — {flight.delayMinutes} minutes
                      </SafeText>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[11px] leading-5">
                        {flight.delayMinutes >= 120
                          ? 'Consider contacting your airline about rebooking or lounge access.'
                          : 'Monitor the airline app for gate and boarding time updates.'}
                      </SafeText>
                    </View>
                  )}

                  {flight.status === 'canceled' && (
                    <View className="mt-2 rounded-xl border border-tics-red/30 bg-tics-red/10 px-4 py-3 gap-1">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-red text-[12px]">
                        Flight canceled
                      </SafeText>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[11px] leading-5">
                        Contact your airline immediately. You are entitled to a full refund or free rebooking.
                      </SafeText>
                    </View>
                  )}

                  {/* Ask AI CTA */}
                  <Pressable
                    onPress={() => {
                      if (!trip) return;
                      const msg = `[Flight Analysis]\nI need information about my flight.\n\nTrip: ${trip.title}\nRoute: ${trip.from} → ${trip.to}\nFlight: ${trip.flightNumber ?? 'N/A'} (${airlineName(trip.airline) || 'N/A'})\nDeparture: ${new Date(trip.departureTime).toLocaleString()}\nArrival: ${new Date(trip.arrivalTime).toLocaleString()}\n\nCurrent flight status:\n- Status: ${flight?.status ?? 'Unknown'}\n- Gate: ${flight?.gate ?? 'TBC'}\n- Terminal: ${flight?.terminal ?? 'TBC'}\n- Delay: ${flight?.delayMinutes != null && flight.delayMinutes > 0 ? flight.delayMinutes + ' min' : 'None'}\n\nPlease analyze:\n1. Is my flight on schedule?\n2. Any gate or terminal changes I should know about\n3. What to expect at the airport\n4. Recommendations for a smooth travel experience`;
                      useAssistantStore.getState().setPendingMessage(msg, trip.id);
                      router.push('/assistant' as any);
                    }}
                    className="mt-2 flex-row items-center justify-center gap-2 rounded-full bg-tics-amber/35 border border-tics-amber/20 p-6"
                  >
                    <Ionicons name="airplane-outline" size={22} color="#fff" />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px]">
                      Ask AI about this flight
                    </SafeText>
                  </Pressable>
                </View>
              ) : (
                <View className="gap-3">
                  <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px] leading-5 px-2">
                    {trip?.flightNumber
                      ? `Waiting for live data for flight ${trip.flightNumber}. Tap refresh to query AviationStack.`
                      : 'No flight number set for this trip. Add a flight number to enable live gate and delay tracking.'}
                  </Text>
                  <Pressable
                    onPress={handleRefresh}
                    disabled={refreshing}
                    className="flex-row items-center justify-center gap-2.5 rounded-full bg-tics-amber/35 border border-tics-amber/20 p-6"
                  >
                    {refreshing ? <ActivityIndicator size={16} color="#fff" /> : ""}
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px]">
                      {refreshing ? 'Fetching live data…' : 'Fetch live flight data'}
                    </SafeText>
                  </Pressable>
                </View>
              )}
            </Card>
          )}

          {/* ══════════════════════════════════════════════════════════
            CONNECTIONS TAB
        ══════════════════════════════════════════════════════════ */}
          {tab === 'connections' && (
            <View className="gap-4">
              <Card accent="purple" className="py-3">
                <View className="flex-row items-center justify-between mb-4">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text uppercase mx-1 text-[12px]">
                    Route & Connections
                  </SafeText>
                  {connectionAnalysis.summary.isMultiLeg && (
                    <View className="rounded-full bg-tics-purple/20 border border-tics-purple/40 px-2.5 py-0.5">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-purple text-[10px]">
                        {connectionAnalysis.summary.stopCount === 1
                          ? '1 STOP'
                          : `${connectionAnalysis.summary.stopCount} STOPS`}
                      </SafeText>
                    </View>
                  )}
                </View>

                {/* Structured Multi-Leg Itinerary */}
                {connectionAnalysis.summary.isMultiLeg ? (
                  <View className="gap-3">
                    {connectionAnalysis.legs.map((leg, idx) => {
                      const legMon = flight?.legs?.[idx] ?? null;
                      const isActiveLeg = idx === connectionAnalysis.summary.activeLegIndex;
                      const legDepMs = Date.parse(legMon?.estimatedDeparture ?? legMon?.scheduledDeparture ?? leg.departureTime);
                      const legArrMs = Date.parse(legMon?.estimatedArrival ?? legMon?.scheduledArrival ?? leg.arrivalTime);
                      const legDurationMins =
                        Number.isFinite(legDepMs) && Number.isFinite(legArrMs) && legArrMs > legDepMs
                          ? Math.round((legArrMs - legDepMs) / 60_000)
                          : null;
                      const conn = connectionAnalysis.summary.connections[idx] ?? null;
                      const connColor = conn ? connectionStatusColor(conn.status) : '#94A3B8';

                      return (
                        <View key={`leg-${idx}`} className="gap-3">
                          {/* Flight leg card */}
                          <View
                            className={`rounded-4xl p-5 border ${
                              isActiveLeg
                                ? 'bg-tics-amber/25 border-tics-purple/50'
                                : 'bg-white/[0.05] border-white/10'
                            }`}
                          >
                            <View className="flex-row items-center justify-between mb-3">
                              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] uppercase tracking-wide">
                                Leg {idx + 1} {isActiveLeg ? '· Active' : ''} {leg.airline ? `· ${airlineName(leg.airline)}` : ''}
                              </SafeText>
                              {legMon?.normalizedStatus && (
                                <View
                                  className="rounded-full px-2 py-0.5"
                                  style={{ backgroundColor: `${flightStatusColor[legMon.status] ?? '#94A3B8'}22` }}
                                >
                                  <SafeText
                                    style={{ fontFamily: 'ShareTech_400Regular', color: flightStatusColor[legMon.status] ?? '#94A3B8' }}
                                    className="text-[10px] uppercase"
                                  >
                                    {legMon.normalizedStatus.replace('_', ' ')}
                                  </SafeText>
                                </View>
                              )}
                            </View>

                            <View className="flex-row items-center gap-3">
                              <View className="items-center">
                                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[20px]">
                                  {leg.departureAirport?.airportCode || toCode(leg.from)}
                                </SafeText>
                                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] mt-0.5">
                                  {Number.isFinite(legDepMs)
                                    ? new Date(legDepMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                    : '—'}
                                </SafeText>
                                {(legMon?.terminal || legMon?.gate) && (
                                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[9px] mt-0.5">
                                    {[legMon.terminal ? `T${legMon.terminal}` : null, legMon.gate ? `G${legMon.gate}` : null].filter(Boolean).join(' · ')}
                                  </SafeText>
                                )}
                              </View>

                              <View className="flex-1 items-center">
                                <View className="flex-row items-center gap-1 w-full">
                                  <View className="flex-1 h-px bg-tics-purple/30" />
                                  <Ionicons name="airplane" size={16} color="#8B5CF6" />
                                  <View className="flex-1 h-px bg-tics-purple/30" />
                                </View>
                                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[11px] mt-1">
                                  {legMon?.flightNumber ?? leg.flightNumber ?? `Leg ${idx + 1}`}
                                </SafeText>
                                {legDurationMins != null && (
                                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px]">
                                    {formatMins(legDurationMins)}
                                  </SafeText>
                                )}
                              </View>

                              <View className="items-end">
                                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[20px]">
                                  {leg.arrivalAirport?.airportCode || toCode(leg.to)}
                                </SafeText>
                                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] mt-0.5">
                                  {Number.isFinite(legArrMs)
                                    ? new Date(legArrMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                                    : '—'}
                                </SafeText>
                                {(legMon?.arrivalTerminal || legMon?.arrivalGate) && (
                                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[9px] mt-0.5">
                                    {[legMon.arrivalTerminal ? `T${legMon.arrivalTerminal}` : null, legMon.arrivalGate ? `G${legMon.arrivalGate}` : null].filter(Boolean).join(' · ')}
                                  </SafeText>
                                )}
                              </View>
                            </View>

                            {legMon?.delayMinutes != null && legMon.delayMinutes >= 15 && (
                              <View className="mt-3 pt-2 border-t border-white/10 flex-row items-center gap-1.5">
                                <Ionicons name="warning-outline" size={13} color="#F59E0B" />
                                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[11px]">
                                  Delayed +{legMon.delayMinutes} min
                                </SafeText>
                              </View>
                            )}
                          </View>

                          {/* Layover / Transfer connector between Leg idx and Leg idx+1 */}
                          {conn && (
                            <View
                              className="rounded-2xl border px-4 py-3 gap-1.5"
                              style={{ borderColor: `${connColor}55`, backgroundColor: `${connColor}14` }}
                            >
                              <View className="flex-row items-center justify-between">
                                <View className="flex-row items-center gap-2">
                                  <Ionicons
                                    name={conn.isAirportChange ? 'swap-horizontal' : 'time-outline'}
                                    size={15}
                                    color={connColor}
                                  />
                                  <SafeText
                                    style={{ fontFamily: 'ShareTech_400Regular', color: connColor }}
                                    className="text-[12px] uppercase"
                                  >
                                    {conn.isStopover ? 'Stopover' : 'Layover'} in {conn.hubAirportCode ?? 'Hub'} · {formatLayoverDuration(conn.effectiveLayoverMinutes)}
                                  </SafeText>
                                </View>
                                <View
                                  className="rounded-full px-2 py-0.5"
                                  style={{ backgroundColor: `${connColor}25` }}
                                >
                                  <SafeText
                                    style={{ fontFamily: 'ShareTech_400Regular', color: connColor }}
                                    className="text-[10px]"
                                  >
                                    {connectionStatusLabel(conn.status)}
                                  </SafeText>
                                </View>
                              </View>

                              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[11px] leading-4">
                                {conn.reason}
                              </SafeText>

                              <View className="flex-row flex-wrap gap-3 pt-1">
                                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px]">
                                  Min transfer: {conn.minimumConnectionMinutes}m
                                </SafeText>
                                {conn.bufferLostMinutes > 0 && (
                                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[10px]">
                                    -{conn.bufferLostMinutes}m lost to delay
                                  </SafeText>
                                )}
                                {conn.isTerminalChange && (
                                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[10px]">
                                    Terminal change: T{conn.arrivalTerminal} → T{conn.departureTerminal}
                                  </SafeText>
                                )}
                                {conn.isAirportChange && (
                                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-red text-[10px]">
                                    Airport transfer: {conn.hubAirportCode} → {conn.nextDepartureAirportCode}
                                  </SafeText>
                                )}
                              </View>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <>
                    {/* Single direct leg */}
                    <View className="rounded-4xl bg-tics-amber/25 border border-tics-amber/10 p-5 mb-3">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] uppercase tracking-wide mb-3">
                        Main leg
                      </SafeText>
                      <View className="flex-row items-center gap-3">
                        <View className="items-center">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[20px]">{toCode(trip?.from)}</SafeText>
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] mt-0.5">
                            {trip?.departureTime ? new Date(trip.departureTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                          </SafeText>
                        </View>
                        <View className="flex-1 items-center">
                          <View className="flex-row items-center gap-1 w-full">
                            <View className="flex-1 h-px bg-tics-purple/30" />
                            <Ionicons name="airplane" size={16} color="#8B5CF6" />
                            <View className="flex-1 h-px bg-tics-purple/30" />
                          </View>
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] mt-1">
                            {trip?.flightNumber ?? 'Direct'}
                          </SafeText>
                        </View>
                        <View className="items-end">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[20px]">{toCode(trip?.to)}</SafeText>
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[10px] mt-0.5">
                            {trip?.arrivalTime ? new Date(trip.arrivalTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                          </SafeText>
                        </View>
                      </View>

                      {Number.isFinite(departureMs) && Number.isFinite(arrivalMs) && (
                        <View className="mt-3 pt-3 border-t border-white/10">
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[11px]">
                            Flight duration:{' '}
                            <SafeText className="text-tics-text">{formatMins(Math.round((arrivalMs - departureMs) / 60_000))}</SafeText>
                          </SafeText>
                        </View>
                      )}
                    </View>

                    {/* Direct flight prompt + quick edit button to add layovers */}
                    <View className="rounded-3xl border border-tics-amber/40 bg-white/[0.06] px-4 py-4 gap-3">
                      <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px] leading-5">
                        Direct flight. Have a layover or plane change? Add connecting legs to track transfer windows and missed-connection risk.
                      </Text>
                      {trip?.id && !isCompletedOrCancelled && (
                        <Pressable
                          onPress={() =>
                            router.push({
                              pathname: '/trips/new',
                              params: { existingTripId: trip.id, editMode: 'true' },
                            } as any)
                          }
                          className="self-start flex-row items-center gap-1.5 rounded-full bg-tics-purple/25 border border-tics-purple/40 px-4 py-2"
                        >
                          <Ionicons name="git-branch-outline" size={14} color="#A78BFA" />
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[11px]">
                            Add Connecting Flight
                          </SafeText>
                        </Pressable>
                      )}
                    </View>
                  </>
                )}
              </Card>

              {/* Connection risk */}
              <Card accent="none" className="">
                <View className="flex-row items-center gap-2 mb-3">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text uppercase mx-1 text-[12px]">Connection Risk</SafeText>
                </View>
                <View className="gap-2">
                  <InfoRow
                    label="Route type"
                    value={
                      connectionAnalysis.summary.isMultiLeg
                        ? `Connecting (${connectionAnalysis.summary.stopCount} ${connectionAnalysis.summary.stopCount === 1 ? 'stop' : 'stops'}${connectionAnalysis.summary.stopAirportCodes.length ? ` · ${connectionAnalysis.summary.stopAirportCodes.join(', ')}` : ''})`
                        : 'Direct'
                    }
                    valueColor={connectionAnalysis.summary.isMultiLeg ? '#A78BFA' : '#22C55E'}
                  />
                  {connectionAnalysis.summary.isMultiLeg && (
                    <InfoRow
                      label="Transfer risk"
                      value={connectionAnalysis.riskSummary.label}
                      valueColor={connectionAnalysis.riskSummary.color}
                    />
                  )}
                  <InfoRow
                    label="Flight risk"
                    value={connectionAnalysis.flightRiskLabel}
                    valueColor={connectionAnalysis.flightRiskColor}
                  />
                  {weather && (
                    <InfoRow
                      label="Weather risk"
                      value={weather.riskScore >= 7 ? 'Severe' : weather.riskScore >= 4 ? 'Moderate' : weather.riskScore >= 2 ? 'Mild' : 'Clear'}
                      valueColor={riskColor(weather.riskScore)}
                    />
                  )}
                </View>
                {connectionAnalysis.summary.overallRisk === 'missed' && (
                  <View className="mt-3 mb-2 rounded-xl border border-tics-red/40 bg-tics-red/15 px-4 py-3">
                    <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-red text-[12px] leading-5">
                      Missed connection detected. Contact your airline immediately for onward rebooking and update your arrival transfer.
                    </Text>
                  </View>
                )}
                {connectionAnalysis.summary.overallRisk === 'critical' && (
                  <View className="mt-3 mb-2 rounded-xl border border-tics-amber/40 bg-tics-amber/15 px-4 py-3">
                    <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[12px] leading-5">
                      Critical transfer window: remaining layover is below the recommended minimum connection time. Head directly to your connecting gate.
                    </Text>
                  </View>
                )}
                {connectionAnalysis.isFlightCanceled && (
                  <View className="mt-3 mb-2 rounded-xl border border-tics-red/30 bg-tics-red/10 px-4 py-3">
                    <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-red text-[12px] leading-5">
                      {connectionAnalysis.isMultiLeg
                        ? 'Flight canceled. Contact your airline to rebook your full multi-leg itinerary.'
                        : 'Flight canceled. Contact your airline for rebooking or refund options.'}
                    </Text>
                  </View>
                )}
                {connectionAnalysis.showDelayWarning && connectionAnalysis.summary.overallRisk !== 'missed' && (
                  <View className="mt-3 mb-2 rounded-xl border border-tics-amber/30 bg-tics-amber/10 px-4 py-3">
                    <Text style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-amber text-[12px] leading-5">
                      {connectionAnalysis.isMultiLeg
                        ? `Current delay of ${connectionAnalysis.delayMins} min may impact onward connections. Check transfer timing or contact your airline.`
                        : `Current delay of ${connectionAnalysis.delayMins} min on this direct flight. Arrival plans or ground transfers may be affected.`}
                    </Text>
                  </View>
                )}
              </Card>
            </View>
          )}
        </ScrollView>

      </View>
      <PersistentTabBar />
    </>

  );
}
