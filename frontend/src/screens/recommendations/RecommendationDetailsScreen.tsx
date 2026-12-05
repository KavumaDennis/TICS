/**
 * RecommendationDetailsScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Dynamic trip recommendation detail view.
 * - Replaces legacy bullet emojis with semantic Ionicons
 * - Uses canonical weather risk scale & consistent TICS dark modal dialogs
 * - Clearly labels alternative options as Suggestions (never unverified availability)
 * - Links directly to Trip Recovery, Monitoring Dashboard, and AI Assistant
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { airlineName } from '@/src/utils/airlineDisplay';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, View } from 'react-native';

import { useRecommendationStore } from '@/src/store/recommendationStore';
import { useTripStore } from '@/src/store/tripStore';
import { useWeatherStore } from '@/src/store/weatherStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useSaveStore } from '@/src/store/saveStore';
import { useAssistantStore } from '@/src/store/assistantStore';
import { generateShareUpdate } from '@/src/firebase/callables';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useAlertModal } from '@/src/components/AlertModal';
import { useTripStatus } from '@/src/hooks/useTripStatus';
import {
  HeaderIconButton,
  ScreenHeader,
  StateView,
  StatusBadge,
  type IoniconName,
  type SemanticTone,
} from '@/src/components/ui/TicsPrimitives';
import {
  classifyWeatherRisk,
  formatRelativeFreshness,
  isRecommendationExpired,
} from '@/src/utils/moduleFilters';

const KIND_CFG: Record<string, { label: string; icon: IoniconName; color: string }> = {
  action: { label: 'Action required', icon: 'flash-outline', color: '#F59E0B' },
  smart_tip: { label: 'Smart tip', icon: 'bulb-outline', color: '#22C55E' },
  alternative_flight: { label: 'Alternative flight', icon: 'airplane-outline', color: '#60A5FA' },
  alternative_route: { label: 'Alternative route', icon: 'map-outline', color: '#A78BFA' },
  transport: { label: 'Transport', icon: 'car-outline', color: '#2DD4BF' },
  weather_advisory: { label: 'Weather advisory', icon: 'rainy-outline', color: '#FB923C' },
  time_optimization: { label: 'Timing', icon: 'timer-outline', color: '#F472B6' },
};

const URGENCY_CFG: Record<string, { label: string; tone: SemanticTone }> = {
  high: { label: 'URGENT', tone: 'critical' },
  medium: { label: 'SOON', tone: 'warning' },
  low: { label: 'INFO', tone: 'info' },
};

/** Map legacy emoji/bullet prefixes in backend detail lines to clean Ionicons. */
function parseDetailBullet(rawLine: string): { icon: IoniconName; text: string } | null {
  const trimmed = rawLine.trim();
  const prefixes: Array<{ match: RegExp; icon: IoniconName }> = [
    { match: /^(?:✓|✔|✅)\s*/, icon: 'checkmark-circle-outline' },
    { match: /^(?:✈️?|✈)\s*/, icon: 'airplane-outline' },
    { match: /^(?:🚗|🚕)\s*/, icon: 'car-outline' },
    { match: /^(?:🚌)\s*/, icon: 'bus-outline' },
    { match: /^(?:🚆|🚂)\s*/, icon: 'train-outline' },
    { match: /^(?:💡)\s*/, icon: 'bulb-outline' },
    { match: /^(?:⚠️?|⚠)\s*/, icon: 'warning-outline' },
    { match: /^(?:•|-|\*)\s+/, icon: 'chevron-forward-outline' },
  ];
  for (const p of prefixes) {
    if (p.match.test(trimmed)) {
      return { icon: p.icon, text: trimmed.replace(p.match, '').trim() };
    }
  }
  return null;
}

function Section({
  title,
  icon,
  color,
  children,
}: {
  title: string;
  icon: IoniconName;
  color: string;
  children: React.ReactNode;
}) {
  return (
    <View
      style={{ borderColor: `${color}28`, backgroundColor: `${color}12`, borderWidth: 1 }}
      className="rounded-3xl p-4"
    >
      <View className="flex-row items-center gap-2 mb-3">
        <Ionicons name={icon} size={16} color={color} />
        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color }} className="text-[11px] tracking-wider uppercase">
          {title}
        </SafeText>
      </View>
      {children}
    </View>
  );
}

function InfoLine({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <View className="flex-row justify-between py-2 border-b border-white/[0.06]">
      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px]">
        {label}
      </SafeText>
      <SafeText
        style={{ fontFamily: 'ShareTech_400Regular', color: valueColor ?? '#F8FAFC' }}
        className="text-[13px] max-w-[62%] text-right"
      >
        {value}
      </SafeText>
    </View>
  );
}

export default function RecommendationDetailsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { modal: alertModal, showAlert } = useAlertModal();

  const trips = useTripStore((s) => s.trips);
  const byTripId = useRecommendationStore((s) => s.byTripId);

  const { rec, trip } = useMemo(() => {
    for (const t of trips) {
      const found = (byTripId[t.id] ?? []).find((r) => r.id === String(id));
      if (found) return { rec: found, trip: t };
    }
    return { rec: null, trip: null };
  }, [byTripId, id, trips]);

  const weather = useWeatherStore((s) => (trip ? s.byTripId[trip.id] ?? null : null));
  const flight = useFlightMonitoringStore((s) => (trip ? s.byTripId[trip.id] ?? null : null));
  const { isCompleted, isCancelled } = useTripStatus(trip);
  const tripEnded = isCompleted || isCancelled;
  const { toggleSave, isSaved } = useSaveStore();
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const alreadySaved = isSaved(rec?.id ?? '');

  if (!rec || !trip) {
    return (
      <View className="flex-1">
        <ScreenHeader title="Recommendation" onBack={() => router.back()} />
        <StateView
          variant="empty"
          icon="cloud-offline-outline"
          title="Recommendation not found"
          message="This recommendation may have expired or been updated. Return to Recommendations to view the latest insights."
          actionLabel="Back to Recommendations"
          onAction={() => router.back()}
        />
      </View>
    );
  }

  const cfg = KIND_CFG[rec.kind] ?? KIND_CFG.smart_tip;
  const expired = isRecommendationExpired(rec);
  const isArchivedOrExpired = tripEnded || expired;
  const urgencyCfg = isArchivedOrExpired
    ? { label: tripEnded ? 'ARCHIVED' : 'EXPIRED', tone: 'neutral' as SemanticTone }
    : rec.urgency
      ? (URGENCY_CFG[rec.urgency] ?? null)
      : null;
  const weatherRisk = weather ? classifyWeatherRisk(weather.riskScore) : null;
  const freshness = formatRelativeFreshness(rec.createdAt);
  const showRecoveryShortcut =
    !isArchivedOrExpired &&
    (rec.urgency === 'high' || rec.kind === 'alternative_flight' || rec.kind === 'weather_advisory');

  async function handleToggleSave() {
    if (!rec || !trip) return;
    setSaving(true);
    try {
      await toggleSave({
        itemId: rec.id,
        itemType: 'recommendation',
        tripId: trip.id,
        data: { title: rec.title, message: rec.message, kind: rec.kind, category: rec.category },
      });
      showAlert(
        alreadySaved ? 'Removed' : 'Saved',
        alreadySaved ? 'Recommendation removed from your saved items.' : 'Recommendation saved to your collection.',
        [{ text: 'OK', style: 'primary' }],
      );
    } catch {
      showAlert('Error', 'Could not update saved status.', [{ text: 'OK', style: 'primary' }]);
    } finally {
      setSaving(false);
    }
  }

  async function handleShare() {
    setSharing(true);
    try {
      const { shareText } = await generateShareUpdate(trip!.id);
      await Share.share({ message: shareText, title: trip!.title });
    } catch {
      const fallback = [rec?.title || 'Trip Recommendation', rec?.message || '', '', 'Shared via TICS']
        .filter(Boolean)
        .join('\n');
      await Share.share({ message: fallback, title: rec?.title ?? 'TICS' }).catch(() => undefined);
    } finally {
      setSharing(false);
    }
  }

  const detailLines = rec.details
    ? rec.details.split('\n').filter((l) => l.trim().length > 0)
    : [];

  return (
    <View className="flex-1">
      {alertModal}

      <ScreenHeader
        title={cfg.label}
        subtitle={trip.title}
        onBack={() => router.back()}
        rightActions={
          <>
            <HeaderIconButton
              icon={alreadySaved ? 'bookmark' : 'bookmark-outline'}
              color={alreadySaved ? '#22C55E' : '#F8FAFC'}
              loading={saving}
              onPress={handleToggleSave}
              accessibilityLabel={alreadySaved ? 'Remove saved recommendation' : 'Save recommendation'}
            />
            <HeaderIconButton
              icon="share-social-outline"
              loading={sharing}
              onPress={handleShare}
              accessibilityLabel="Share trip update"
            />
          </>
        }
      />

      <ScrollView
        className="flex-1 px-3"
        contentContainerStyle={{ gap: 14, paddingBottom: 32, paddingTop: 4 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Hero Card */}
        <View
          style={{ borderColor: `${cfg.color}30`, backgroundColor: `${cfg.color}12`, borderWidth: 1 }}
          className="rounded-3xl p-5"
        >
          <View className="flex-row items-center flex-wrap gap-2 mb-3">
            <StatusBadge label={cfg.label.toUpperCase()} tone="accent" icon={cfg.icon} />
            {urgencyCfg && <StatusBadge label={urgencyCfg.label} tone={urgencyCfg.tone} />}
            {freshness && <StatusBadge label={freshness} tone="neutral" icon="time-outline" />}
          </View>

          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[19px] leading-7">
            {rec.title}
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[14px] leading-6 mt-2">
            {rec.message}
          </SafeText>

          {rec.confidenceScore != null && (
            <View className="flex-row items-center gap-2.5 mt-4">
              <View className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <View
                  style={{
                    width: `${Math.round(Math.min(1, Math.max(0, rec.confidenceScore)) * 100)}%`,
                    backgroundColor: cfg.color,
                  }}
                  className="h-full rounded-full"
                />
              </View>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
                {Math.round(Math.min(1, Math.max(0, rec.confidenceScore)) * 100)}% relevance
              </SafeText>
            </View>
          )}
        </View>

        {/* Structured Details Breakdown */}
        {detailLines.length > 0 && (
          <Section title="Why this matters" icon="information-circle-outline" color={cfg.color}>
            {detailLines.map((line, i) => {
              const bullet = parseDetailBullet(line);
              if (bullet) {
                return (
                  <View key={i} className="flex-row items-start gap-2.5 mb-2">
                    <Ionicons name={bullet.icon} size={15} color={cfg.color} style={{ marginTop: 2 }} />
                    <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-200 text-[13px] leading-5 flex-1">
                      {bullet.text}
                    </SafeText>
                  </View>
                );
              }
              if (line.endsWith(':') || line.startsWith('Before') || line.startsWith('Benefits') || line.startsWith('What TICS') || line.startsWith('How:')) {
                return (
                  <SafeText
                    key={i}
                    style={{ fontFamily: 'ShareTech_400Regular', color: cfg.color }}
                    className={`text-[12px] mb-1.5 ${i > 0 ? 'mt-3' : ''}`}
                  >
                    {line}
                  </SafeText>
                );
              }
              return (
                <SafeText key={i} style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[13px] leading-5 mb-1.5">
                  {line}
                </SafeText>
              );
            })}
          </Section>
        )}

        {/* Live Flight Context */}
        {['action', 'alternative_flight', 'time_optimization'].includes(rec.kind) && flight && (
          <Section title="Current flight status" icon="airplane-outline" color="#60A5FA">
            <InfoLine label="Flight" value={`${trip.flightNumber ?? '—'}${trip.airline ? ` · ${airlineName(trip.airline)}` : ''}`} />
            <InfoLine
              label="Status"
              value={flight.status.charAt(0).toUpperCase() + flight.status.slice(1)}
              valueColor={flight.status === 'active' ? '#22C55E' : flight.status === 'canceled' ? '#EF4444' : '#94A3B8'}
            />
            {flight.gate && <InfoLine label="Gate" value={flight.gate} valueColor="#60A5FA" />}
            {flight.terminal && <InfoLine label="Terminal" value={flight.terminal} valueColor="#A78BFA" />}
            <InfoLine
              label="Delay"
              value={flight.delayMinutes != null && flight.delayMinutes > 0 ? `${flight.delayMinutes} minutes` : 'None reported'}
              valueColor={flight.delayMinutes != null && flight.delayMinutes > 0 ? '#F59E0B' : '#22C55E'}
            />
          </Section>
        )}

        {/* Live Weather Context */}
        {rec.kind === 'weather_advisory' && weather && weatherRisk && (
          <Section title="Current weather conditions" icon="partly-sunny-outline" color="#FB923C">
            <InfoLine label="Location" value={weather.label} />
            {weather.description && (
              <InfoLine
                label="Conditions"
                value={weather.description.charAt(0).toUpperCase() + weather.description.slice(1)}
              />
            )}
            {weather.tempC != null && (
              <InfoLine
                label="Temperature"
                value={`${Math.round(weather.tempC)}°C${weather.feelsLikeC != null ? ` (feels ${Math.round(weather.feelsLikeC)}°C)` : ''}`}
                valueColor="#FBBF24"
              />
            )}
            {weather.humidity != null && <InfoLine label="Humidity" value={`${weather.humidity}%`} />}
            {weather.windKph != null && <InfoLine label="Wind" value={`${weather.windKph} km/h`} />}
            <View className="mt-3">
              <View className="flex-row items-center justify-between mb-1.5">
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
                  Disruption risk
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
          </Section>
        )}

        {/* Suggested Alternative Options (honestly labelled as suggestions, never confirmed inventory) */}
        {rec.options && rec.options.length > 0 && (
          <Section title="Suggested option comparison" icon="git-compare-outline" color={cfg.color}>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px] mb-3">
              Suggested alternatives only — verify live seat availability directly with your airline before rebooking.
            </SafeText>
            <View className="rounded-2xl border border-white/10 bg-white/[0.04] p-3.5 mb-2.5">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[10px] mb-1">
                CURRENT ITINERARY
              </SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[14px]">
                {trip.flightNumber ?? 'Your flight'}{trip.airline ? ` · ${airlineName(trip.airline)}` : ''}
              </SafeText>
              {trip.departureTime && (
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px] mt-1">
                  Departs {new Date(trip.departureTime).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                </SafeText>
              )}
            </View>
            {rec.options.map((opt, i) => (
              <View
                key={i}
                style={{ borderColor: `${cfg.color}38`, backgroundColor: `${cfg.color}10`, borderWidth: 1 }}
                className="rounded-2xl p-3.5 mb-2"
              >
                <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: cfg.color }} className="text-[10px] mb-1">
                  SUGGESTED OPTION{rec.options!.length > 1 ? ` ${i + 1}` : ''}
                </SafeText>
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[14px]">
                  {opt.flight ?? opt.label ?? 'Alternative'}
                </SafeText>
                {(opt.departs || opt.arrives) && (
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px] mt-1">
                    {opt.departs ? `Departs ${opt.departs}` : ''}{opt.arrives ? ` · Arrives ${opt.arrives}` : ''}
                  </SafeText>
                )}
                {opt.price && (
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: cfg.color }} className="text-[12px] mt-1.5">
                    Est. {opt.price}
                  </SafeText>
                )}
              </View>
            ))}
          </Section>
        )}

        {/* Source attribution */}
        <View className="flex-row items-center gap-1.5 px-1">
          <Ionicons name="shield-checkmark-outline" size={14} color="#64748B" />
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
            TICS Trip Intelligence · {rec.category ?? rec.kind}
          </SafeText>
        </View>

        {/* Actions */}
        <View className="gap-2.5 mt-1">
          {showRecoveryShortcut && (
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
              const prompt = `[Recommendation Analysis]\nTrip: ${trip.title} (${trip.from} to ${trip.to})\nTitle: ${rec.title}\nMessage: ${rec.message}\n\nPlease explain how this impacts my trip and what steps I should take.`;
              useAssistantStore.getState().setPendingMessage(prompt, trip.id);
              router.push('/(tabs)/assistant' as any);
            }}
            className="border border-tics-purple/35 bg-tics-purple/20 py-4 px-5 rounded-full flex-row items-center justify-center gap-2 active:opacity-80"
          >
            <Ionicons name="chatbubble-ellipses-outline" size={18} color="#C4B5FD" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-purple-200 text-[13px]">
              Ask AI for help with this
            </SafeText>
          </Pressable>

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
              className="flex-1 rounded-full py-3.5 px-4 bg-tics-amber/25 border border-tics-amber/35 flex-row items-center justify-center gap-2 active:opacity-80"
            >
              <Ionicons name="pulse-outline" size={16} color="#93C5FD" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-200 text-[12px]">
                Monitoring
              </SafeText>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
