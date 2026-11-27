/**
 * DisruptionAlertScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Alert detail view with:
 *  - Accurate active / resolved / expired / acknowledged status + freshness
 *  - Live flight & weather context using canonical risk classification
 *  - Auto-acknowledge on open + Save / Share / Ask AI actions
 *  - Direct navigation to Recovery Plan, Trip Details, and Monitoring Dashboard
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Share, View } from 'react-native';

import { useAlertStore } from '@/src/store/alertStore';
import { useTripStore } from '@/src/store/tripStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useWeatherStore } from '@/src/store/weatherStore';
import { useSaveStore } from '@/src/store/saveStore';
import { useAssistantStore } from '@/src/store/assistantStore';
import { generateShareUpdate } from '@/src/firebase/callables';
import { useAlertModal } from '@/src/components/AlertModal';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useTripStatus } from '@/src/hooks/useTripStatus';
import {
  HeaderIconButton,
  ScreenHeader,
  StateView,
  StatusBadge,
  type SemanticTone,
} from '@/src/components/ui/TicsPrimitives';
import {
  classifyWeatherRisk,
  formatRelativeFreshness,
  isAlertEffectivelyActive,
  isAlertExpired,
  isAlertStale,
  toMillis,
} from '@/src/utils/moduleFilters';

const SEV = {
  critical: { tone: 'critical' as SemanticTone, color: '#EF4444', bg: 'rgba(239,68,68,0.14)', border: 'rgba(239,68,68,0.35)', icon: 'alert-circle-outline' as const, label: 'CRITICAL' },
  warning: { tone: 'warning' as SemanticTone, color: '#F59E0B', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.35)', icon: 'warning-outline' as const, label: 'WARNING' },
  info: { tone: 'info' as SemanticTone, color: '#3B82F6', bg: 'rgba(59,130,246,0.12)', border: 'rgba(59,130,246,0.30)', icon: 'information-circle-outline' as const, label: 'INFO' },
  low: { tone: 'success' as SemanticTone, color: '#22C55E', bg: 'rgba(34,197,94,0.12)', border: 'rgba(34,197,94,0.30)', icon: 'checkmark-circle-outline' as const, label: 'LOW' },
} as const;

const CAT_LABEL: Record<string, string> = {
  flight: 'Flight', weather: 'Weather', transport: 'Transport', general: 'General',
  check_in: 'Check-in', boarding: 'Boarding', gate: 'Gate', baggage: 'Baggage',
};

const SOURCE_LABEL: Record<string, string> = {
  openweather: 'OpenWeather API',
  aviationstack: 'AviationStack API',
  ai: 'TICS AI',
  system: 'TICS Monitoring',
};

function InfoRow({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <View className="flex-row justify-between items-center py-2.5 border-b border-white/[0.06]">
      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px]">
        {label}
      </SafeText>
      <SafeText
        style={{ fontFamily: 'ShareTech_400Regular', color: color ?? '#F8FAFC' }}
        className="text-[13px] max-w-[62%] text-right"
      >
        {value}
      </SafeText>
    </View>
  );
}

export default function DisruptionAlertScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { modal: alertModal, showAlert } = useAlertModal();

  const trips = useTripStore((s) => s.trips);
  const alertsByTripId = useAlertStore((s) => s.alertsByTripId);
  const userAlerts = useAlertStore((s) => s.userAlerts);
  const markAlertRead = useAlertStore((s) => s.markAlertRead);
  const { toggleSave, isSaved } = useSaveStore();
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);

  const { alert, trip } = useMemo(() => {
    for (const t of trips) {
      const found = (alertsByTripId[t.id] ?? []).find((a) => String(a.id) === String(id));
      if (found) return { alert: found, trip: t };
    }
    const fallbackAlert = userAlerts.find((a) => String(a.id) === String(id)) ?? null;
    const fallbackTrip = fallbackAlert ? trips.find((t) => t.id === fallbackAlert.tripId) ?? null : null;
    return { alert: fallbackAlert, trip: fallbackTrip };
  }, [alertsByTripId, userAlerts, id, trips]);

  // Mark alert as acknowledged when the traveler opens it
  useEffect(() => {
    if (alert && !alert.read) {
      markAlertRead(alert.id).catch(() => undefined);
    }
  }, [alert?.id, alert?.read, markAlertRead]);

  const { isCompleted, isCancelled } = useTripStatus(trip);
  const tripEnded = isCompleted || isCancelled;

  const flight = useFlightMonitoringStore((s) => (trip ? s.byTripId[trip.id] ?? null : null));
  const weather = useWeatherStore((s) => (trip ? s.byTripId[trip.id] ?? null : null));

  const alreadySaved = alert ? isSaved(alert.id) : false;
  const sevKey = (alert?.severity ?? 'info') as keyof typeof SEV;
  const cfg = SEV[sevKey] ?? SEV.info;
  const catLabel = CAT_LABEL[alert?.category ?? 'general'] ?? 'Alert';

  const effectiveActive = alert ? isAlertEffectivelyActive(alert, tripEnded) : false;
  const expired = alert ? isAlertExpired(alert) : false;
  const stale = alert ? effectiveActive && isAlertStale(alert) : false;

  const createdMs = toMillis(alert?.createdAt);
  const timeLabel = createdMs
    ? new Date(createdMs).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : 'Recently';
  const freshnessLabel = formatRelativeFreshness(alert?.updatedAt ?? alert?.createdAt);

  const showFlight = Boolean(flight && ['flight', 'gate', 'boarding', 'check_in'].includes(alert?.category ?? ''));
  const showWeather = Boolean(weather && alert?.category === 'weather');
  const weatherRisk = weather ? classifyWeatherRisk(weather.riskScore) : null;
  const isActionableDisruption = effectiveActive && (alert?.severity === 'critical' || alert?.severity === 'warning');

  async function handleShare() {
    if (!trip) return;
    setSharing(true);
    try {
      const { shareText } = await generateShareUpdate(trip.id);
      await Share.share({ message: shareText, title: `TICS: ${trip.title}` });
    } catch {
      const fallback = [
        trip?.title || 'Trip Update',
        alert?.title || 'Alert',
        alert?.message || '',
        '',
        'Shared via TICS',
      ]
        .filter(Boolean)
        .join('\n');
      await Share.share({ message: fallback, title: alert?.title ?? 'TICS Alert' }).catch(() => undefined);
    } finally {
      setSharing(false);
    }
  }

  async function handleToggleSave() {
    if (!alert || !trip) return;
    setSaving(true);
    try {
      await toggleSave({
        itemId: alert.id,
        itemType: 'alert',
        tripId: trip.id,
        data: { title: alert.title, message: alert.message, severity: alert.severity, category: alert.category },
      });
      showAlert(
        alreadySaved ? 'Removed' : 'Saved',
        alreadySaved ? 'Alert removed from your saved items.' : 'Alert saved to your collection.',
        [{ text: 'OK', style: 'primary' }],
      );
    } catch {
      showAlert('Error', 'Could not update saved status.', [{ text: 'OK', style: 'primary' }]);
    } finally {
      setSaving(false);
    }
  }

  if (!alert) {
    return (
      <View className="flex-1 bg-[#0a0b1e]">
        <ScreenHeader title="Alert Details" onBack={() => router.back()} />
        <StateView
          variant="empty"
          icon="notifications-off-outline"
          title="Alert not found"
          message="This alert may have been resolved or cleared. Return to Alerts Center to review current alerts."
          actionLabel="Back to Alerts"
          onAction={() => router.back()}
        />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      {alertModal}

      <ScreenHeader
        title={`${catLabel} Alert`}
        subtitle={trip ? `${trip.title}${trip.to ? ` · ${trip.to}` : ''}` : 'Travel Alert'}
        onBack={() => router.back()}
        rightActions={
          <>
            <HeaderIconButton
              icon={alreadySaved ? 'bookmark' : 'bookmark-outline'}
              color={alreadySaved ? '#22C55E' : '#F8FAFC'}
              loading={saving}
              onPress={handleToggleSave}
              accessibilityLabel={alreadySaved ? 'Remove saved alert' : 'Save alert'}
            />
            {trip && (
              <HeaderIconButton
                icon="share-social-outline"
                loading={sharing}
                onPress={handleShare}
                accessibilityLabel="Share trip update"
              />
            )}
          </>
        }
      />

      <ScrollView
        className="flex-1 px-3"
        contentContainerStyle={{ gap: 14, paddingBottom: 32, paddingTop: 4 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Hero Alert Card */}
        <View
          style={{ backgroundColor: cfg.bg, borderColor: cfg.border, borderWidth: 1 }}
          className="rounded-3xl p-5"
        >
          <View className="flex-row items-center flex-wrap gap-2 mb-3">
            <StatusBadge label={cfg.label} tone={cfg.tone} icon={cfg.icon} />
            <StatusBadge
              label={expired ? 'EXPIRED' : effectiveActive ? 'ACTIVE' : 'RESOLVED'}
              tone={effectiveActive ? 'success' : 'neutral'}
            />
            {alert.read && <StatusBadge label="ACKNOWLEDGED" tone="neutral" icon="checkmark-outline" />}
            {stale && <StatusBadge label="STALE DATA" tone="warning" icon="time-outline" />}
          </View>

          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[19px] leading-7">
            {alert.title}
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[14px] leading-6 mt-2">
            {alert.message}
          </SafeText>

          <View className="flex-row items-center gap-2 mt-4 pt-3 border-t border-white/10">
            <Ionicons name="time-outline" size={13} color="#94A3B8" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
              Detected {timeLabel}{freshnessLabel ? ` · ${freshnessLabel}` : ''}
            </SafeText>
          </View>
        </View>

        {/* Recommended Action */}
        {alert.recommendation && (
          <View className="rounded-3xl p-4 border border-amber-400/25 bg-amber-500/10">
            <View className="flex-row items-center gap-2 mb-2">
              <Ionicons name="bulb-outline" size={16} color="#FBBF24" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[11px] tracking-wider uppercase">
                Recommended Action
              </SafeText>
            </View>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px] leading-5">
              {alert.recommendation}
            </SafeText>
          </View>
        )}

        {/* Live Flight Context */}
        {showFlight && flight && (
          <View className="rounded-3xl p-4 border border-tics-blue/25 bg-tics-blue/10">
            <View className="flex-row items-center justify-between mb-2">
              <View className="flex-row items-center gap-2">
                <Ionicons name="airplane-outline" size={15} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-300 text-[11px] tracking-wider uppercase">
                  Live Flight Status
                </SafeText>
              </View>
              {flight.updatedAt && (
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[10px]">
                  {formatRelativeFreshness(flight.updatedAt) ?? ''}
                </SafeText>
              )}
            </View>
            <InfoRow label="Flight" value={`${trip?.flightNumber ?? '—'}${trip?.airline ? ` · ${trip.airline}` : ''}`} />
            <InfoRow
              label="Status"
              value={flight.status.charAt(0).toUpperCase() + flight.status.slice(1)}
              color={flight.status === 'active' ? '#22C55E' : flight.status === 'canceled' ? '#EF4444' : '#94A3B8'}
            />
            <InfoRow label="Gate" value={flight.gate ?? 'TBC'} color={flight.gate ? '#60A5FA' : '#64748B'} />
            <InfoRow label="Terminal" value={flight.terminal ?? 'TBC'} color={flight.terminal ? '#A78BFA' : '#64748B'} />
            <InfoRow
              label="Delay"
              value={flight.delayMinutes != null && flight.delayMinutes > 0 ? `${flight.delayMinutes} min` : 'None reported'}
              color={flight.delayMinutes != null && flight.delayMinutes > 0 ? '#F59E0B' : '#22C55E'}
            />
          </View>
        )}

        {/* Live Weather Context */}
        {showWeather && weather && weatherRisk && (
          <View className="rounded-3xl p-4 border border-orange-400/25 bg-orange-500/10">
            <View className="flex-row items-center justify-between mb-2">
              <View className="flex-row items-center gap-2">
                <Ionicons name="partly-sunny-outline" size={15} color="#FB923C" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-orange-300 text-[11px] tracking-wider uppercase">
                  Live Weather Conditions
                </SafeText>
              </View>
            </View>
            <InfoRow label="Location" value={weather.label} />
            {weather.description && (
              <InfoRow
                label="Conditions"
                value={weather.description.charAt(0).toUpperCase() + weather.description.slice(1)}
              />
            )}
            {weather.tempC != null && (
              <InfoRow
                label="Temperature"
                value={`${Math.round(weather.tempC)}°C${weather.feelsLikeC != null ? ` (feels ${Math.round(weather.feelsLikeC)}°C)` : ''}`}
                color="#FBBF24"
              />
            )}
            {weather.windKph != null && <InfoRow label="Wind" value={`${weather.windKph} km/h`} />}
            <View className="mt-3">
              <View className="flex-row justify-between mb-1.5">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
                  Disruption Risk
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: weatherRisk.color }} className="text-[11px]">
                  {weather.riskScore}/10 · {weatherRisk.label}
                </SafeText>
              </View>
              <View className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <View
                  style={{ width: `${Math.min(100, weather.riskScore * 10)}%`, backgroundColor: weatherRisk.color }}
                  className="h-full rounded-full"
                />
              </View>
            </View>
          </View>
        )}

        {/* Source Attribution */}
        <View className="flex-row items-center gap-1.5 px-1">
          <Ionicons name="shield-checkmark-outline" size={14} color="#64748B" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
            Source: {SOURCE_LABEL[alert.source ?? 'system'] ?? 'TICS Monitoring'} · {catLabel}
          </SafeText>
        </View>

        {/* Connected Actions */}
        <View className="gap-2.5 mt-1">
          {isActionableDisruption && trip && (
            <Pressable
              onPress={() => router.push(`/operator/recovery-trip/${trip.id}` as any)}
              className="rounded-full py-4 px-5 bg-tics-amber/40 border border-tics-amber/50 flex-row items-center justify-center gap-2 active:opacity-80"
            >
              <Ionicons name="shield-checkmark-outline" size={18} color="#F8FAFC" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-white text-[13px]">
                Open Trip Recovery Plan
              </SafeText>
            </Pressable>
          )}

          <Pressable
            onPress={() => {
              const msg = `[Alert Analysis Request]\nAlert Title: ${alert.title}\nAlert Message: ${alert.message}\nSeverity: ${alert.severity}\nCategory: ${alert.category ?? 'general'}\nSource: ${alert.source ?? 'system'}\n\nPlease explain how this affects my trip and what actions I should take.`;
              useAssistantStore.getState().setPendingMessage(msg, trip?.id ?? null);
              router.push('/(tabs)/assistant' as any);
            }}
            style={{ backgroundColor: cfg.bg, borderColor: cfg.border, borderWidth: 1 }}
            className="rounded-full py-4 px-5 flex-row items-center justify-center gap-2 active:opacity-80"
          >
            <Ionicons name="sparkles-outline" size={18} color={cfg.color} />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: cfg.color }} className="text-[13px]">
              Ask AI about this alert
            </SafeText>
          </Pressable>

          {trip && (
            <View className="flex-row gap-2.5">
              <Pressable
                onPress={() => router.push({ pathname: '/trips/[id]', params: { id: trip.id } } as any)}
                className="flex-1 rounded-full py-3.5 px-4 bg-white/[0.06] border border-white/15 flex-row items-center justify-center gap-2 active:opacity-80"
              >
                <Ionicons name="briefcase-outline" size={16} color="#F8FAFC" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[12px]">
                  Trip Details
                </SafeText>
              </Pressable>
              <Pressable
                onPress={() => router.push({ pathname: `/monitoring/${trip.id}` } as any)}
                className="flex-1 rounded-full py-3.5 px-4 bg-tics-amber/25 border border-tics-amber/30 flex-row items-center justify-center gap-2 active:opacity-80"
              >
                <Ionicons name="pulse-outline" size={16} color="#93C5FD" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-200 text-[12px]">
                  Monitoring
                </SafeText>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
