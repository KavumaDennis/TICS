/**
 * RecoveryTripScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Traveler-facing recovery screen.
 *
 * Lifecycle:
 *   1. Start the EXISTING monitoring listeners (flight / weather / alerts).
 *   2. Listen to the persisted `recoveryPlans/{tripId}` doc (shared with the
 *      operator portal) so operator responses appear in real time.
 *   3. Run analyzeTripRecovery() over the monitoring data; when a disruption
 *      is found, persist a plan and notify the assigned operator.
 *   4. Let the traveler review, accept, dismiss, request assistance, check off
 *      individual actions, and complete the plan.
 *
 * Every disruption/action is labelled verified | estimate | suggestion.
 * ────────────────────────────────────────────────────────────────────────────
 */
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';

import { SafeText } from '@/src/components/responsive/SafeText';
import PersistentTabBar from '@/src/components/PersistentTabBar';
import { useTripStore } from '@/src/store/tripStore';
import { useAuthStore } from '@/src/store/useAuthStore';
import { useFlightMonitoringStore } from '@/src/store/flightMonitoringStore';
import { useWeatherStore } from '@/src/store/weatherStore';
import { useAlertStore } from '@/src/store/alertStore';
import {
  analyzeTripRecovery,
  estimateRoadETA,
  isPlanComplete,
  listenToRecoveryPlan,
  loadRecoveryPlan,
  saveRecoveryPlan,
  shouldRefreshPlan,
  updateRecoveryPlanStatus,
  persistRecoveryAction,
  type RecoveryAction,
  type RecoveryPlan,
} from '@/src/services/RecoveryService';
import { getActiveOperator } from '@/src/services/OperatorService';
import {
  notifyOperatorRecoveryAssistance,
  notifyOperatorRecoveryPlan,
} from '@/src/services/NotificationService';

const SEVERITY_CONFIG: Record<string, { color: string; bg: string; label: string }> = {
  info: { color: '#3B82F6', bg: 'rgba(59,130,246,0.15)', label: 'INFO' },
  warning: { color: '#F59E0B', bg: 'rgba(245,158,11,0.15)', label: 'WARNING' },
  critical: { color: '#DC2626', bg: 'rgba(220,38,38,0.20)', label: 'CRITICAL' },
};

const BASIS_CONFIG: Record<string, { color: string; bg: string; label: string }> = {
  verified: { color: '#22C55E', bg: 'rgba(34,197,94,0.15)', label: 'VERIFIED' },
  estimate: { color: '#F59E0B', bg: 'rgba(245,158,11,0.15)', label: 'ESTIMATE' },
  suggestion: { color: '#38BDF8', bg: 'rgba(56,189,248,0.15)', label: 'AI SUGGESTION' },
};

const STATUS_LABEL: Record<string, string> = {
  active: 'Recovery in progress',
  accepted: 'Plan accepted',
  assistance_requested: 'Assistance requested',
  completed: 'Recovery complete',
  dismissed: 'Plan dismissed',
};

export default function RecoveryTripScreen() {
  const router = useRouter();
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const uid = useAuthStore((s) => s.token);
  const trips = useTripStore((s) => s.trips);
  const trip = useMemo(() => trips.find((t) => t.id === tripId) ?? null, [tripId, trips]);

  const flight = useFlightMonitoringStore((s) => (tripId ? s.byTripId[tripId] : undefined));
  const weather = useWeatherStore((s) => (tripId ? s.byTripId[tripId] : undefined));
  const alerts = useAlertStore((s) => (tripId ? s.alertsByTripId[tripId] : undefined));

  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<RecoveryPlan | null>(null);
  const [completingIds, setCompletingIds] = useState<Set<string>>(new Set());
  const [busyStatus, setBusyStatus] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [assistVisible, setAssistVisible] = useState(false);
  const [assistMessage, setAssistMessage] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const [roadETA, setRoadETA] = useState<number | null>(null);

  // Road ETA from routing (null when coordinates/API unavailable — never invented).
  useEffect(() => {
    if (!trip) return;
    let cancelled = false;
    estimateRoadETA(trip)
      .then((minutes) => {
        if (!cancelled) setRoadETA(minutes);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [trip]);

  // Guard so concurrent data snapshots never double-save a plan.
  const savingRef = useRef(false);
  // Latest plan ref for use inside callbacks without stale closures.
  const planRef = useRef<RecoveryPlan | null>(null);
  planRef.current = plan;

  /* ── 1 & 2: monitoring listeners + realtime plan listener ─────────────── */

  useEffect(() => {
    if (!trip || !uid) return;
    const fm = useFlightMonitoringStore.getState();
    const ws = useWeatherStore.getState();
    const as = useAlertStore.getState();

    fm.startFlightMonitoringListener(trip.id);
    ws.startWeatherListener(trip.id);
    as.startAlertsListener(uid, trip.id);

    const unsubPlan = listenToRecoveryPlan(
      trip.id,
      (p) => {
        if (p) {
          setPlan(p);
          setPhase('ready');
        }
      },
      (err) => console.warn('[RecoveryTripScreen] plan listener:', err?.message),
    );

    return () => {
      fm.stopFlightMonitoringListener(trip.id);
      ws.stopWeatherListener(trip.id);
      as.stopAlertsListener(trip.id);
      unsubPlan();
    };
  }, [trip, uid]);

  /* ── 3: detect → analyze → persist or refresh ───────────────────────────
     Re-runs whenever monitoring data changes. A new plan is saved only when
     none exists or a genuinely different disruption supersedes the current
     plan (shouldRefreshPlan) — same-type re-detections are deduplicated and
     prior plan generations are archived into `history`, never overwritten. */

  useEffect(() => {
    if (!trip || !uid) return;

    const activeAlerts = (alerts ?? [])
      .filter((a) => a.active)
      .map((a) => ({
        category: a.category,
        severity: a.severity,
        title: a.title,
        message: a.message,
        source: a.source,
      }));

    const generated = analyzeTripRecovery({
      trip,
      flight: flight ?? null,
      weather: weather ?? null,
      alerts: activeAlerts,
      roadETA,
      userLocation: null,
    });

    if (!generated) {
      setPhase((p) => (p === 'loading' ? 'ready' : p));
      return;
    }

    const current = planRef.current;
    if (current && !shouldRefreshPlan(current, generated)) return;
    if (savingRef.current) return;
    savingRef.current = true;
    let cancelled = false;

    (async () => {
      try {
        // Re-read from Firestore: another session may have saved a plan while
        // this screen was open — never supersede fresher state blindly.
        const persisted = await loadRecoveryPlan(trip.id);
        if (persisted && !shouldRefreshPlan(persisted, generated)) {
          if (!cancelled) {
            setPlan(persisted);
            setPhase('ready');
          }
          return;
        }

        let operatorId = persisted?.operatorId ?? null;
        if (!operatorId) {
          try {
            const rel = await getActiveOperator(uid, trip.id);
            operatorId = rel?.operatorId ?? null;
          } catch {
            operatorId = null;
          }
        }

        await saveRecoveryPlan(persisted ?? null, generated, uid, operatorId);
        if (!cancelled) {
          setPlan({ ...generated, operatorId });
          setPhase('ready');
        }

        if (operatorId) {
          notifyOperatorRecoveryPlan({
            operatorId,
            travelerId: uid,
            tripId: trip.id,
            title: generated.disruption.title,
            severity: generated.disruption.severity,
            updated: Boolean(persisted),
          }).catch(() => undefined);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.message ?? 'Failed to save the recovery plan.');
          setPhase('error');
        }
      } finally {
        savingRef.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [trip, uid, flight, weather, alerts, roadETA, retryTick]);

  /* ── 4: traveler actions ──────────────────────────────────────────────── */

  const toggleAction = async (action: RecoveryAction) => {
    const current = planRef.current;
    if (!current || action.completed) return;
    setCompletingIds((prev) => new Set(prev).add(action.id));
    setActionError(null);
    try {
      const updated = await persistRecoveryAction(current, action.id);
      setPlan(updated);
    } catch (err: any) {
      setActionError(err?.message ?? 'Could not update this step. Please retry.');
    } finally {
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.delete(action.id);
        return next;
      });
    }
  };

  const changeStatus = async (
    nextStatus: 'accepted' | 'dismissed' | 'completed' | 'assistance_requested',
    assistanceMessage?: string,
  ) => {
    const current = planRef.current;
    if (!current) return;
    setBusyStatus(nextStatus);
    setActionError(null);
    try {
      await updateRecoveryPlanStatus(current, nextStatus, { assistanceMessage });
      if (nextStatus === 'assistance_requested') {
        setAssistVisible(false);
        setAssistMessage('');
        const operatorId = await getActiveOperator(uid ?? '', trip?.id ?? '')
          .then((rel) => rel?.operatorId ?? null)
          .catch(() => null);
        await notifyOperatorRecoveryAssistance({
          operatorId,
          travelerId: uid ?? '',
          tripId: trip?.id ?? '',
          message: assistanceMessage ?? null,
        });
      }
    } catch (err: any) {
      setActionError(err?.message ?? 'Action failed. Please retry.');
    } finally {
      setBusyStatus(null);
    }
  };

  /* ── Render states ────────────────────────────────────────────────────── */

  if (!trip) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <MaterialCommunityIcons name="alert-circle-outline" size={64} color="#94a3b8" />
        <SafeText className="text-tics-muted text-[16px] mt-4 text-center">Trip not found</SafeText>
        <Pressable
          onPress={() => router.back()}
          className="mt-6 rounded-full bg-tics-amber/35 border border-tics-amber/20 px-6 py-3"
        >
          <SafeText className="text-tics-text text-[14px]">Go Back</SafeText>
        </Pressable>
      </View>
    );
  }

  if (phase === 'loading') {
    return (
      <View className="flex-1 items-center justify-center">
        <ActivityIndicator size="large" color="#F59E0B" />
        <SafeText className="text-tics-muted text-[14px] mt-4">Analyzing your trip...</SafeText>
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <MaterialCommunityIcons name="cloud-alert-outline" size={64} color="#F59E0B" />
        <SafeText className="text-tics-text text-[16px] mt-4 text-center">Could not analyze this trip</SafeText>
        <SafeText className="text-tics-muted text-[13px] mt-2 text-center">{error}</SafeText>
        <Pressable
          onPress={() => {
            setError(null);
            setPhase('loading');
            setRetryTick((t) => t + 1);
          }}
          className="mt-6 rounded-full bg-tics-amber/35 border border-tics-amber/20 px-6 py-3"
        >
          <SafeText className="text-tics-text text-[14px]">Retry</SafeText>
        </Pressable>
      </View>
    );
  }

  // Genuine empty state — only reached after a full analysis pass found nothing.
  if (!plan) {
    return (
      <View className="flex-1 items-center justify-center px-6">
        <MaterialCommunityIcons name="check-circle-outline" size={64} color="#22C55E" />
        <SafeText className="text-tics-text text-[16px] mt-4 text-center">No active disruptions</SafeText>
        <SafeText className="text-tics-muted text-[14px] mt-2 text-center">Your trip is proceeding normally</SafeText>
        <Pressable
          onPress={() => router.back()}
          className="mt-6 rounded-full bg-tics-amber/35 border border-tics-amber/20 px-10 py-3"
        >
          <SafeText className="text-tics-text text-[14px]">Return to Trip</SafeText>
        </Pressable>
      </View>
    );
  }

  const sev = SEVERITY_CONFIG[plan.disruption.severity] ?? SEVERITY_CONFIG.warning;
  const disruptionBasis = BASIS_CONFIG[plan.disruption.basis] ?? BASIS_CONFIG.estimate;
  const complete = isPlanComplete(plan);
  const dismissed = plan.status === 'dismissed';

  return (
    <View className="flex-1 bg-[#0a0b1e]">
      <View className="p-2 flex-row items-center gap-3 bg-tics-amber/25 border border-tics-amber/10 rounded-full mb-3">
        <Pressable
          onPress={() => router.back()}
          style={{ height: 46, width: 46 }}
          className="items-center justify-center rounded-full bg-tics-amber/35 border border-tics-amber/20"
        >
          <Ionicons name="chevron-back" size={20} color="rgba(248,250,252,0.9)" />
        </Pressable>
        <View className="flex-1">
          <SafeText className="text-[16px] text-tics-text font-bold" numberOfLines={1}>Recovery Plan</SafeText>
          <SafeText className="text-[11px] text-tics-muted" numberOfLines={1}>{trip.title}</SafeText>
        </View>
        <View style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 99, backgroundColor: sev.bg }}>
          <SafeText style={{ color: sev.color, fontSize: 11 }}>{sev.label}</SafeText>
        </View>
      </View>

      <ScrollView className="px-1" contentContainerStyle={{ gap: 16, paddingBottom: 100 }}>
        {/* ── Status / operator response banner ── */}
        <View
          className="rounded-2xl border p-4 flex-row items-center gap-3"
          style={{
            borderColor: dismissed ? 'rgba(148,163,184,0.3)' : sev.color + '55',
            backgroundColor: dismissed ? 'rgba(148,163,184,0.08)' : sev.bg,
          }}
        >
          <Ionicons
            name={dismissed ? 'eye-off-outline' : complete ? 'checkmark-circle' : 'pulse-outline'}
            size={20}
            color={dismissed ? '#94a3b8' : sev.color}
          />
          <SafeText
            className="text-[13px] font-medium flex-1"
            style={{ color: dismissed ? '#94a3b8' : sev.color }}
          >
            {STATUS_LABEL[plan.status] ?? plan.status}
          </SafeText>
        </View>

        {plan.operatorResponse?.note ? (
          <View className="rounded-2xl border border-tics-green/30 bg-tics-green/10 p-4">
            <SafeText className="text-tics-green text-[11px] uppercase mb-1">Operator response</SafeText>
            <SafeText className="text-tics-text text-[13px]">{plan.operatorResponse.note}</SafeText>
          </View>
        ) : null}

        {/* ── Disruption card ── */}
        <View className="rounded-4xl border border-tics-amber/40 bg-white/[0.06] p-5">
          <View className="flex-row items-center gap-3 mb-3">
            <MaterialCommunityIcons name="alert-outline" size={24} color={sev.color} />
            <SafeText className="text-tics-text text-[16px] font-bold flex-1" numberOfLines={3}>
              {plan.disruption.title}
            </SafeText>
            <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, backgroundColor: disruptionBasis.bg }}>
              <SafeText style={{ color: disruptionBasis.color, fontSize: 9 }}>{disruptionBasis.label}</SafeText>
            </View>
          </View>
          <SafeText className="text-tics-muted text-[13px]">{plan.disruption.message}</SafeText>
          <SafeText className="text-tics-muted text-[12px] mt-2 italic">{plan.summary}</SafeText>
          {(plan.disruption.details?.delayMinutes ?? 0) > 0 && (
            <View className="mt-3 flex-row items-center gap-2">
              <Ionicons name="time-outline" size={16} color="#F59E0B" />
              <SafeText className="text-tics-amber text-[14px]">
                Delay: {plan.disruption.details.delayMinutes} minutes
              </SafeText>
            </View>
          )}
          {plan.newETA && (
            <View className="mt-2 flex-row items-center gap-2">
              <Ionicons name="calendar-outline" size={16} color="#3B82F6" />
              <SafeText className="text-tics-blue text-[14px]">New arrival: {plan.newETA}</SafeText>
            </View>
          )}
        </View>

        {/* ── Recovery actions ── */}
        <View className="rounded-4xl border border-tics-amber/40 bg-white/[0.06] p-5">
          <View className="flex-row items-center justify-between mb-4">
            <SafeText className="text-tics-text text-[14px] font-bold">RECOVERY ACTIONS</SafeText>
            <SafeText className="text-tics-muted text-[12px]">
              {plan.actions.filter((a) => a.completed).length}/{plan.actions.length}
            </SafeText>
          </View>

          <View className="gap-3">
            {plan.actions.map((action) => {
              const busy = completingIds.has(action.id);
              const basis = BASIS_CONFIG[action.basis] ?? BASIS_CONFIG.estimate;
              return (
                <Pressable
                  key={action.id}
                  onPress={() => toggleAction(action)}
                  disabled={action.completed || busy || dismissed}
                  className={[
                    'rounded-2xl border p-4',
                    action.completed ? 'border-tics-green/30 bg-tics-green/10' : 'border-tics-amber/30 bg-white/[0.04]',
                  ].join(' ')}
                >
                  <View className="flex-row items-center gap-3">
                    <View
                      className={[
                        'w-6 h-6 rounded-full border-2 items-center justify-center',
                        action.completed ? 'border-tics-green bg-tics-green/20' : 'border-tics-amber/50',
                      ].join(' ')}
                    >
                      {action.completed && <Ionicons name="checkmark" size={14} color="#22C55E" />}
                    </View>
                    <View className="flex-1">
                      <SafeText
                        className={['text-[13px] font-medium', action.completed ? 'text-tics-green' : 'text-tics-text'].join(' ')}
                        numberOfLines={2}
                      >
                        {action.label}
                      </SafeText>
                      <SafeText className="text-tics-muted text-[11px] mt-0.5" numberOfLines={3}>
                        {action.description}
                      </SafeText>
                    </View>
                    {busy ? (
                      <ActivityIndicator size="small" color="#F59E0B" />
                    ) : (
                      <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, backgroundColor: basis.bg }}>
                        <SafeText style={{ color: basis.color, fontSize: 9 }}>{basis.label}</SafeText>
                      </View>
                    )}
                  </View>
                  {(action.estimatedMinutes != null || action.estimatedCost) && (
                    <View className="mt-2 flex-row flex-wrap gap-x-4 gap-y-1">
                      {action.estimatedMinutes != null && (
                        <SafeText className="text-tics-muted text-[11px]">
                          ~{action.estimatedMinutes} min
                        </SafeText>
                      )}
                      {action.estimatedCost && (
                        <SafeText className="text-tics-muted text-[11px] flex-1">{action.estimatedCost}</SafeText>
                      )}
                      <SafeText className="text-tics-muted text-[11px]">
                        Feasibility: {action.feasibility}
                      </SafeText>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* ── Plan-level actions ── */}
        {!dismissed && (
          <View className="gap-3">
            {actionError && (
              <View className="rounded-2xl border border-red-500/40 bg-red-500/10 p-3">
                <SafeText className="text-red-400 text-[12px]">{actionError}</SafeText>
              </View>
            )}

            {plan.status !== 'completed' && (
              <View className="flex-row gap-3">
                {plan.status !== 'accepted' && (
                  <Pressable
                    onPress={() => changeStatus('accepted')}
                    disabled={busyStatus != null}
                    className="flex-1 rounded-full bg-tics-green/25 border border-tics-green/40 p-4 items-center"
                  >
                    {busyStatus === 'accepted' ? (
                      <ActivityIndicator size="small" color="#22C55E" />
                    ) : (
                      <SafeText className="text-tics-green text-[13px] font-medium">Accept Plan</SafeText>
                    )}
                  </Pressable>
                )}
                <Pressable
                  onPress={() => setAssistVisible(true)}
                  disabled={busyStatus != null}
                  className="flex-1 rounded-full bg-sky-500/20 border border-sky-500/40 p-4 items-center"
                >
                  <SafeText className="text-sky-300 text-[13px] font-medium">Request Assistance</SafeText>
                </Pressable>
                <Pressable
                  onPress={() => changeStatus('dismissed')}
                  disabled={busyStatus != null}
                  className="rounded-full border border-white/15 bg-white/[0.05] px-5 items-center justify-center"
                >
                  {busyStatus === 'dismissed' ? (
                    <ActivityIndicator size="small" color="#94a3b8" />
                  ) : (
                    <SafeText className="text-tics-muted text-[13px]">Dismiss</SafeText>
                  )}
                </Pressable>
              </View>
            )}

            {plan.status !== 'completed' && (
              <Pressable
                onPress={() => changeStatus('completed')}
                disabled={!complete || busyStatus != null}
                className={[
                  'rounded-full p-4 items-center border',
                  complete
                    ? 'bg-tics-amber/35 border-tics-amber/40'
                    : 'bg-white/[0.03] border-white/10 opacity-50',
                ].join(' ')}
              >
                {busyStatus === 'completed' ? (
                  <ActivityIndicator size="small" color="#F59E0B" />
                ) : (
                  <SafeText className="text-tics-text text-[13px] font-medium">
                    {complete ? 'Mark Recovery Complete' : 'Complete all steps to finish recovery'}
                  </SafeText>
                )}
              </Pressable>
            )}
          </View>
        )}

        {/* ── Trip summary ── */}
        <View className="rounded-4xl border border-tics-amber/40 bg-white/[0.06] p-5">
          <SafeText className="text-tics-text text-[14px] font-bold mb-3">TRIP SUMMARY</SafeText>
          <View className="gap-2">
            <View className="flex-row justify-between">
              <SafeText className="text-tics-muted text-[12px]">From</SafeText>
              <SafeText className="text-tics-text text-[12px] flex-1 text-right" numberOfLines={1}>{trip.from}</SafeText>
            </View>
            <View className="flex-row justify-between">
              <SafeText className="text-tics-muted text-[12px]">To</SafeText>
              <SafeText className="text-tics-text text-[12px] flex-1 text-right" numberOfLines={1}>{trip.to}</SafeText>
            </View>
            <View className="flex-row justify-between">
              <SafeText className="text-tics-muted text-[12px]">Status</SafeText>
              <SafeText className="text-tics-amber text-[12px]" numberOfLines={1}>
                {plan.status === 'completed' ? 'Recovered' : STATUS_LABEL[plan.status] ?? 'Recovering'}
              </SafeText>
            </View>
          </View>
        </View>

        <Pressable onPress={() => router.push({ pathname: `/trip-details/${trip.id}` } as any)}>
          <View className="rounded-full bg-tics-amber/35 border border-tics-amber/20 p-4 items-center">
            <SafeText className="text-tics-text text-[13px]">View Full Trip Details</SafeText>
          </View>
        </Pressable>
      </ScrollView>

      {/* ── Assistance request modal ── */}
      <Modal visible={assistVisible} transparent animationType="fade" onRequestClose={() => setAssistVisible(false)}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          className="flex-1 bg-black/60 justify-center px-6"
        >
          <View className="rounded-3xl border border-tics-amber/30 bg-[#12132b] p-5">
            <SafeText className="text-tics-text text-[16px] font-bold">Request assistance</SafeText>
            <SafeText className="text-tics-muted text-[12px] mt-1">
              Your operator will be notified and can respond directly here.
            </SafeText>
            <TextInput
              value={assistMessage}
              onChangeText={setAssistMessage}
              placeholder="Describe what you need (optional)"
              placeholderTextColor="rgba(148,163,184,0.6)"
              multiline
              numberOfLines={3}
              className="mt-4 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3 text-tics-text text-[13px]"
              style={{ textAlignVertical: 'top' }}
            />
            <View className="flex-row gap-3 mt-4">
              <Pressable
                onPress={() => setAssistVisible(false)}
                className="flex-1 rounded-full border border-white/15 bg-white/[0.05] p-3 items-center"
              >
                <SafeText className="text-tics-muted text-[13px]">Cancel</SafeText>
              </Pressable>
              <Pressable
                onPress={() => changeStatus('assistance_requested', assistMessage.trim() || undefined)}
                disabled={busyStatus != null}
                className="flex-1 rounded-full bg-sky-500/25 border border-sky-500/40 p-3 items-center"
              >
                {busyStatus === 'assistance_requested' ? (
                  <ActivityIndicator size="small" color="#38BDF8" />
                ) : (
                  <SafeText className="text-sky-300 text-[13px] font-medium">Send Request</SafeText>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <PersistentTabBar />
    </View>
  );
}
