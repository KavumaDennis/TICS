/**
 * TripTimelineScreen — AI-Orchestrated Type-Aware Timeline
 *
 * When AI is active and available:
 *   Orchestrates a dynamic, context-aware timeline via `aiTimelineOrchestrator`
 *   using live trip details, flight status/delays/gate, destination weather,
 *   active alerts, and accommodation info.
 *
 * When AI is inactive or unavailable:
 *   Preserves the existing static timeline setups:
 *     LOCAL:         Leave → Breakfast → Visit → Lunch → Return
 *     REGIONAL:      Leave → Border → Immigration → Currency → Fuel → Arrival → Accommodation
 *     INTERNATIONAL: Airport → Check-in → Security → Immigration → Boarding → Departure → In flight → Arrival → Customs → Baggage → Hotel → Local transport
 */

import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import PersistentTabBar from '@/src/components/PersistentTabBar';
import { SafeText } from '@/src/components/responsive/SafeText';
import { useTripStatus } from '@/src/hooks/useTripStatus';
import { useTripType } from '@/src/hooks/useTripType';
import {
  aiTimelineOrchestrator,
  buildStaticTimeline,
  STEP_STYLE,
  type TimelineSource,
  type TimelineStep,
} from '@/src/services/ai/intelligence/AITimelineOrchestrator';
import { useAlertStore } from '@/src/store/alertStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useTripStore } from '@/src/store/tripStore';
import { useWeatherStore } from '@/src/store/weatherStore';

export default function TripTimelineScreen() {
  const router = useRouter();
  const { tripId } = useLocalSearchParams<{ tripId: string }>();

  const trips = useTripStore((s) => s.trips);
  const trip = useMemo(
    () => trips.find((t) => String(t.id) === String(tripId)) ?? null,
    [tripId, trips],
  );

  const uid = useAuthStore((s) => s.token);
  const { isCompleted, isCancelled } = useTripStatus(trip);

  // Trip type classification
  const tripTypeInfo = useTripType(trip);
  const { tripType, isLocal, isRegional, isInternational, classification } = tripTypeInfo;

  const flight = useFlightMonitoringStore((s) => (trip ? s.byTripId[trip.id] ?? null : null));
  const weather = useWeatherStore((s) => (trip ? s.byTripId[trip.id] ?? null : null));
  const alertsByTripId = useAlertStore((s) => s.alertsByTripId);
  const alerts = useMemo(
    () => (trip ? alertsByTripId[trip.id] ?? [] : []),
    [trip, alertsByTripId],
  );

  const dep = useMemo(() => (trip?.departureTime ? new Date(trip.departureTime) : null), [trip?.departureTime]);

  // Existing static timeline setup — always available immediately as base/fallback
  const staticSteps = useMemo<TimelineStep[]>(
    () =>
      buildStaticTimeline({
        trip,
        isLocal,
        isRegional,
        isInternational,
        isCompleted,
        isCancelled,
        flight,
      }),
    [trip, isLocal, isRegional, isInternational, isCompleted, isCancelled, flight],
  );

  // AI orchestration state (AI is active by default when user is signed in)
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiSteps, setAiSteps] = useState<TimelineStep[] | null>(null);
  const [source, setSource] = useState<TimelineSource>('static');
  const [aiSummary, setAiSummary] = useState<string | undefined>(undefined);
  const [orchestrating, setOrchestrating] = useState(false);

  const isAiActive = aiEnabled && Boolean(uid);

  const runOrchestration = useCallback(
    async (forceRefresh = false, signal?: { cancelled: boolean }) => {
      if (!trip) return;

      if (!isAiActive) {
        if (!signal?.cancelled) {
          setAiSteps(null);
          setSource('static');
          setAiSummary(undefined);
          setOrchestrating(false);
        }
        return;
      }

      if (!signal?.cancelled) setOrchestrating(true);

      const result = await aiTimelineOrchestrator.orchestrate({
        trip,
        tripType,
        isLocal,
        isRegional,
        isInternational,
        isCompleted,
        isCancelled,
        flight,
        weather,
        alerts,
        classification,
        aiActive: true,
        forceRefresh,
      });

      if (signal?.cancelled) return;

      if (result.source === 'ai' || result.source === 'cache') {
        setAiSteps(result.steps);
        setSource(result.source);
        setAiSummary(result.summary);
      } else {
        // AI unavailable — keep existing static timeline setup
        setAiSteps(null);
        setSource('static');
        setAiSummary(undefined);
      }
      setOrchestrating(false);
    },
    [
      trip,
      isAiActive,
      tripType,
      isLocal,
      isRegional,
      isInternational,
      isCompleted,
      isCancelled,
      flight,
      weather,
      alerts,
      classification,
    ],
  );

  useEffect(() => {
    const signal = { cancelled: false };
    runOrchestration(false, signal);
    return () => {
      signal.cancelled = true;
    };
  }, [runOrchestration]);

  // Display AI-orchestrated steps when AI is active & succeeded; otherwise existing static setup
  const steps = isAiActive && aiSteps && aiSteps.length > 0 ? aiSteps : staticSteps;
  const usingAI = isAiActive && (source === 'ai' || source === 'cache') && Boolean(aiSteps?.length);

  /* ── Render ──────────────────────────────────────────────────────────── */
  return (
    <View className="flex-1 p-1">
      {/* Header */}
      <View className="p-2 mb-2 flex-row items-center gap-3 bg-tics-amber/25 border border-tics-amber/10 rounded-full">
        <Pressable
          onPress={() => router.back()}
          style={{ height: 46, width: 46 }}
          className="items-center justify-center bg-tics-amber/35 border border-tics-amber/20 rounded-full"
        >
          <Ionicons name="chevron-back" size={20} color="rgba(248,250,252,0.9)" />
        </Pressable>
        <View className="flex-1 shrink">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[17px]" numberOfLines={1}>
            Trip Timeline
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="mt-1 text-tics-muted text-[12px]" numberOfLines={1}>
            {trip?.title ?? ''}
          </SafeText>
        </View>
        {/* Trip type badge */}
        <View style={{ marginRight: 8 }}>
          <View
            style={{
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 99,
              backgroundColor: isLocal
                ? 'rgba(34,197,94,0.15)'
                : isRegional
                  ? 'rgba(245,158,11,0.15)'
                  : 'rgba(59,130,246,0.15)',
            }}
          >
            <SafeText
              style={{
                fontFamily: 'ShareTech_400Regular',
                fontSize: 10,
                color: isLocal ? '#22C55E' : isRegional ? '#F59E0B' : '#3B82F6',
              }}
            >
              {isLocal ? 'LOCAL' : isRegional ? 'REGIONAL' : 'INTERNATIONAL'}
            </SafeText>
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingBottom: 20, paddingHorizontal: 8, paddingTop: 12, gap: 0 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Date & AI Orchestration Status Bar */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8 }}>
          <SafeText
            style={{ fontFamily: 'ShareTech_400Regular', flex: 1 }}
            className="text-tics-muted text-[12px] uppercase tracking-widest"
            numberOfLines={1}
          >
            {dep && !Number.isNaN(dep.getTime())
              ? dep.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
              : '—'}
          </SafeText>

          {/* AI Active Toggle + Refresh */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Pressable
              onPress={() => setAiEnabled((prev) => !prev)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 10,
                paddingVertical: 5,
                borderRadius: 99,
                borderWidth: 1,
                backgroundColor: usingAI
                  ? 'rgba(139,92,246,0.20)'
                  : isAiActive
                    ? 'rgba(139,92,246,0.12)'
                    : 'rgba(100,116,139,0.15)',
                borderColor: usingAI
                  ? 'rgba(139,92,246,0.55)'
                  : isAiActive
                    ? 'rgba(139,92,246,0.30)'
                    : 'rgba(100,116,139,0.35)',
              }}
            >
              {orchestrating ? (
                <ActivityIndicator size="small" color="#A78BFA" style={{ transform: [{ scale: 0.7 }] }} />
              ) : (
                <Ionicons
                  name={usingAI ? 'analytics' : isAiActive ? 'analytics-outline' : 'layers-outline'}
                  size={12}
                  color={usingAI || isAiActive ? '#A78BFA' : '#94A3B8'}
                />
              )}
              <SafeText
                style={{
                  fontFamily: 'ShareTech_400Regular',
                  fontSize: 10,
                  color: usingAI || isAiActive ? '#C4B5FD' : '#94A3B8',
                }}
              >
                {orchestrating ? 'AI Orchestrating…' : usingAI ? 'AI Active' : isAiActive ? 'Standard' : 'AI Off'}
              </SafeText>
            </Pressable>

            {isAiActive && !orchestrating && (
              <Pressable
                onPress={() => runOrchestration(true)}
                accessibilityLabel="Re-orchestrate timeline with AI"
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: 'rgba(255,255,255,0.06)',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.10)',
                }}
              >
                <Ionicons name="refresh" size={13} color="#94A3B8" />
              </Pressable>
            )}
          </View>
        </View>

        {/* Step count */}
        <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[11px] mb-3">
          {steps.length} steps · {isLocal ? 'Road trip' : isRegional ? 'Regional journey' : 'International flight'}
          {usingAI ? ' · AI orchestrated' : ' · Standard setup'}
        </SafeText>

        {/* AI Summary Note (when AI orchestrated) */}
        {usingAI && aiSummary ? (
          <View
            className="mb-4 rounded-3xl border border-purple-400/20"
            style={{
              backgroundColor: 'rgba(139,92,246,0.10)',
              paddingHorizontal: 14,
              paddingVertical: 10,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Ionicons name="analytics" size={14} color="#A78BFA" />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#E2E8F0', fontSize: 12, lineHeight: 17, flex: 1 }}>
              {aiSummary}
            </SafeText>
          </View>
        ) : null}

        {/* Vertical timeline */}
        {steps.map((step, index) => {
          const style = STEP_STYLE[step.kind] ?? STEP_STYLE.generic;
          const isLast = index === steps.length - 1;
          return (
            <View key={step.key} className="flex-row" style={{ marginBottom: 0 }}>
              <View className="items-center" style={{ width: 44 }}>
                {index > 0 && <View style={{ width: 2, flex: 1, backgroundColor: step.connectorColor, marginBottom: -2 }} />}
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: step.iconBg,
                    borderWidth: 1,
                    borderColor: step.iconColor + '10',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 1,
                  }}
                >
                  <Ionicons name={style.icon} size={20} color={step.iconColor} />
                </View>
                {!isLast && <View style={{ width: 2, flex: 1, backgroundColor: step.connectorColor, marginTop: -2 }} />}
              </View>

              <View className="flex-1" style={{ marginLeft: 12, marginBottom: 16, marginTop: index === 0 ? 0 : -8 }}>
                <View
                  className="border border-tics-amber/10 bg-tics-amber/25"
                  style={{ overflow: 'hidden', borderBottomRightRadius: 24, borderTopRightRadius: 24 }}
                >
                  <View style={{ position: 'absolute', left: 4, top: 0, bottom: 0, width: 3, backgroundColor: step.iconColor }} />
                  <View style={{ paddingLeft: 14, paddingRight: 12, paddingVertical: 12 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#64748b', fontSize: 11 }}>{step.time}</SafeText>
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#f8fafc', fontSize: 15, marginTop: 2 }}>{step.title}</SafeText>
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#94a3b8', fontSize: 12, lineHeight: 18, marginTop: 4 }}>{step.meta}</SafeText>
                        {step.badge ? (
                          <View
                            style={{
                              marginTop: 6,
                              alignSelf: 'flex-start',
                              borderRadius: 99,
                              backgroundColor: 'rgba(245,158,11,0.15)',
                              borderWidth: 1,
                              borderColor: 'rgba(245,158,11,0.4)',
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                            }}
                          >
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: '#F59E0B', fontSize: 10 }}>⚠ {step.badge}</SafeText>
                          </View>
                        ) : null}
                      </View>
                      <View
                        style={{
                          borderRadius: 99,
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          borderWidth: 1,
                          backgroundColor: step.tagBg,
                          borderColor: step.tagColor + '50',
                          flexShrink: 0,
                          marginTop: 2,
                        }}
                      >
                        <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: step.tagColor, fontSize: 10 }}>{step.tag}</SafeText>
                      </View>
                    </View>
                  </View>
                </View>
              </View>
            </View>
          );
        })}

        {/* Last-mile CTA — only for regional/international trips */}
        {!isLocal && (
          <Pressable
            onPress={() => trip && router.push(({ pathname: `/last-mile/${trip.id}` } as any))}
            className="mt-4 bg-tics-amber/35 border border-tics-amber/20 rounded-full p-6"
          >
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-center text-[13px] text-tics-text">
              Open Last-Mile Coordination
            </SafeText>
          </Pressable>
        )}
      </ScrollView>

      <PersistentTabBar />
    </View>
  );
}
