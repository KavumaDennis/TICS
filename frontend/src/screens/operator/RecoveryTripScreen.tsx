/**
 * RecoveryTripScreen.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Traveler-facing Trip Recovery screen.
 *
 * Features:
 *  - Preserves deterministic RecoveryService & real-time recoveryPlans/{tripId}
 *  - Displays live flight/weather freshness & flags any contradiction with live state
 *  - Clearly distinguishes Suggested Options, User-Selected/Accepted Plan,
 *    Operator Assistance Requested, Confirmed Operator Response, and Completed Steps
 *  - Step filters (All / Pending / Completed) & expandable Recovery History
 *  - Confirmation dialogs before dismissing or marking recovery complete
 *  - Consistent TICS dark theme & Ionicons (zero emojis)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';

import { SafeText } from '@/src/components/responsive/SafeText';
import PersistentTabBar from '@/src/components/PersistentTabBar';
import BottomSheet from '@/src/components/ui/BottomSheet';
import { InteractiveActionButton } from '@/src/components/ui/InteractiveActionButton';
import { useAlertModal } from '@/src/components/AlertModal';
import { toast } from '@/src/components/ui/ToastProvider';
import {
  FilterChip,
  HeaderIconButton,
  ScreenHeader,
  StateView,
  StatusBadge,
  type IoniconName,
  type SemanticTone,
} from '@/src/components/ui/TicsPrimitives';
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
import {
  classifyWeatherRisk,
  detectRecoveryLiveConflict,
  formatRelativeFreshness,
} from '@/src/utils/moduleFilters';

const SEVERITY_CONFIG: Record<string, { tone: SemanticTone; color: string; bg: string; label: string }> = {
  info: { tone: 'info', color: '#60A5FA', bg: 'rgba(59,130,246,0.14)', label: 'INFO' },
  warning: { tone: 'warning', color: '#F59E0B', bg: 'rgba(245,158,11,0.14)', label: 'WARNING' },
  critical: { tone: 'critical', color: '#EF4444', bg: 'rgba(239,68,68,0.16)', label: 'CRITICAL' },
};

const BASIS_CONFIG: Record<string, { tone: SemanticTone; label: string }> = {
  verified: { tone: 'success', label: 'VERIFIED DATA' },
  estimate: { tone: 'warning', label: 'ESTIMATE' },
  suggestion: { tone: 'info', label: 'SUGGESTED OPTION' },
};

const STATUS_META: Record<string, { label: string; tone: SemanticTone; icon: IoniconName; hint: string }> = {
  active: {
    label: 'Suggested Recovery Plan',
    tone: 'warning',
    icon: 'shield-outline',
    hint: 'Review the suggested steps below, then accept the plan or request operator assistance.',
  },
  accepted: {
    label: 'User-Selected Plan (Accepted)',
    tone: 'info',
    icon: 'checkmark-circle-outline',
    hint: 'Check off each completed step below, then mark recovery complete.',
  },
  assistance_requested: {
    label: 'Operator Assistance Requested',
    tone: 'accent',
    icon: 'chatbubble-ellipses-outline',
    hint: 'Your operator has been notified and can respond directly below.',
  },
  completed: {
    label: 'Recovery Completed',
    tone: 'success',
    icon: 'shield-checkmark-outline',
    hint: 'All recovery actions for this disruption have been completed.',
  },
  dismissed: {
    label: 'Plan Dismissed',
    tone: 'neutral',
    icon: 'eye-off-outline',
    hint: 'This plan was dismissed. A new disruption will generate a fresh recovery plan.',
  },
};

type StepFilter = 'all' | 'pending' | 'completed';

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
  const [stepFilter, setStepFilter] = useState<StepFilter>('all');
  const [showHistory, setShowHistory] = useState(false);

  const { modal: confirmModal, showAlert } = useAlertModal();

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

  const savingRef = useRef(false);
  const planRef = useRef<RecoveryPlan | null>(null);
  planRef.current = plan;

  // 1 & 2: monitoring listeners (never stop global listeners on unmount) + realtime plan listener
  useEffect(() => {
    if (!trip || !uid) return;
    const fm = useFlightMonitoringStore.getState();
    const ws = useWeatherStore.getState();
    const as = useAlertStore.getState();

    if (!fm.byTripId[trip.id]) fm.startFlightMonitoringListener(trip.id);
    if (!ws.byTripId[trip.id]) ws.startWeatherListener(trip.id);
    if (!as.alertsByTripId[trip.id]) as.startAlertsListener(uid, trip.id);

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
      unsubPlan();
    };
  }, [trip, uid]);

  // 3: detect → analyze → persist or refresh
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

  // 4: traveler actions
  const toggleAction = async (action: RecoveryAction) => {
    let current = planRef.current;
    if (!current || action.completed) return;
    setCompletingIds((prev) => new Set(prev).add(action.id));
    setActionError(null);
    try {
      // Auto-accept an 'active' plan when the traveler begins executing steps
      // so they can cleanly reach "Mark Recovery Complete" without getting stuck.
      if (current.status === 'active') {
        await updateRecoveryPlanStatus(current, 'accepted');
        current = { ...current, status: 'accepted' };
        setPlan(current);
      }

      // Execute real server-side ecosystem ripple when applicable
      const actionLabel = String((action as any).label || (action as any).title || '');
      const lower = `${actionLabel} ${action.description || ''}`.toLowerCase();
      const canShiftPickup =
        current.disruption.type !== 'flight_cancelled' &&
        current.disruption.type !== 'flight_diverted';

      if (trip?.id) {
        const { executeRecoveryAction } = await import('@/src/services/EcosystemService');
        const resolvedDelayMinutes =
          (typeof flight?.delayMinutes === 'number' && flight.delayMinutes > 0
            ? flight.delayMinutes
            : typeof current.disruption.details?.delayMinutes === 'number' &&
                current.disruption.details.delayMinutes > 0
              ? current.disruption.details.delayMinutes
              : 45);

        if (canShiftPickup && (action.target === 'driver' || /(pickup|transfer|shift)/.test(lower))) {
          await executeRecoveryAction({
            tripId: trip.id,
            actionType: 'shift_pickup',
            delayMinutes: resolvedDelayMinutes,
            note: actionLabel || action.description,
          }).catch((syncErr) => {
            console.warn('[RecoveryTripScreen] shift_pickup sync warning:', syncErr);
            toast.info('Step checked off. Operator pickup sync will retry.');
          });
        } else if (action.target === 'hotel' || /(hotel|accommodation|check-in|lodge)/.test(lower)) {
          await executeRecoveryAction({
            tripId: trip.id,
            actionType: 'notify_hotel_late_arrival',
            note: actionLabel || action.description,
          }).catch((syncErr) => {
            console.warn('[RecoveryTripScreen] hotel notify sync warning:', syncErr);
            toast.info('Step checked off. Hotel late-arrival sync will retry.');
          });
        }
      }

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
    let current = planRef.current;
    if (!current) return;
    setBusyStatus(nextStatus);
    setActionError(null);
    try {
      // If completing from 'assistance_requested' or 'active' with all steps done,
      // transition through 'accepted' first to satisfy the strict state machine.
      if (nextStatus === 'completed' && current.status !== 'accepted') {
        await updateRecoveryPlanStatus(current, 'accepted');
        current = { ...current, status: 'accepted' };
        setPlan(current);
      }

      await updateRecoveryPlanStatus(current, nextStatus, { assistanceMessage });

      if (nextStatus === 'assistance_requested') {
        setAssistVisible(false);
        setAssistMessage('');
        // Create/update the contextual recovery chat thread on the backend
        if (trip?.id) {
          const { executeRecoveryAction } = await import('@/src/services/EcosystemService');
          await executeRecoveryAction({
            tripId: trip.id,
            actionType: 'request_operator_assist',
            note: assistanceMessage,
          }).catch((err) => {
            console.warn('[RecoveryTripScreen] request_operator_assist chat sync:', err);
          });
        }
        const operatorId = await getActiveOperator(uid ?? '', trip?.id ?? '')
          .then((rel) => rel?.operatorId ?? null)
          .catch(() => null);
        await notifyOperatorRecoveryAssistance({
          operatorId,
          travelerId: uid ?? '',
          tripId: trip?.id ?? '',
          message: assistanceMessage ?? null,
        });
        toast.success('Operator notified for recovery assistance.');
      }
    } catch (err: any) {
      setActionError(err?.message ?? 'Action failed. Please retry.');
    } finally {
      setBusyStatus(null);
    }
  };

  const confirmDismiss = () => {
    showAlert(
      'Dismiss Recovery Plan?',
      'Dismissing hides this plan until a new disruption is detected. You can still view alerts and trip details anytime.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Dismiss Plan', style: 'destructive', onPress: () => void changeStatus('dismissed') },
      ],
    );
  };

  const confirmComplete = () => {
    showAlert(
      'Mark Recovery Complete?',
      'This marks the current disruption as resolved and locks this recovery plan in your history.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Complete Recovery', style: 'primary', onPress: () => void changeStatus('completed') },
      ],
    );
  };

  const filteredActions = useMemo(() => {
    if (!plan) return [];
    if (stepFilter === 'pending') return plan.actions.filter((a) => !a.completed);
    if (stepFilter === 'completed') return plan.actions.filter((a) => a.completed);
    return plan.actions;
  }, [plan, stepFilter]);

  const liveConflictNotice = useMemo(() => {
    if (!plan) return null;
    return detectRecoveryLiveConflict({
      planDisruptionType: plan.disruption.type,
      planStatus: plan.status,
      flightStatus: flight?.status ?? null,
      delayMinutes: flight?.delayMinutes ?? null,
      weatherRiskScore: weather?.riskScore ?? null,
    });
  }, [plan, flight?.status, flight?.delayMinutes, weather?.riskScore]);

  /* ── Guard states ─────────────────────────────────────────────────────── */

  if (!trip) {
    return (
      <View className="flex-1">
        <ScreenHeader title="Trip Recovery" onBack={() => router.back()} />
        <StateView
          variant="empty"
          icon="alert-circle-outline"
          title="Trip not found"
          message="We could not locate this trip. Return to your trips list and select an active trip."
          actionLabel="Go Back"
          onAction={() => router.back()}
        />
      </View>
    );
  }

  if (phase === 'loading') {
    return (
      <View className="flex-1">
        <ScreenHeader title="Trip Recovery" subtitle={trip.title} onBack={() => router.back()} />
        <StateView
          variant="loading"
          title="Analyzing live trip data..."
          message="Checking flight status, weather risk, and active disruption alerts."
        />
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View className="flex-1">
        <ScreenHeader title="Trip Recovery" subtitle={trip.title} onBack={() => router.back()} />
        <StateView
          variant="error"
          icon="cloud-offline-outline"
          title="Could not analyze this trip"
          message={error ?? 'An error occurred while syncing recovery data.'}
          actionLabel="Retry"
          onAction={() => {
            setError(null);
            setPhase('loading');
            setRetryTick((t) => t + 1);
          }}
        />
      </View>
    );
  }

  if (!plan) {
    return (
      <View className="flex-1">
        <ScreenHeader title="Trip Recovery" subtitle={trip.title} onBack={() => router.back()} />
        <StateView
          variant="empty"
          icon="shield-checkmark-outline"
          title="No active disruptions"
          message="Live flight and weather monitoring show your trip is proceeding normally."
          actionLabel="View Trip Details"
          onAction={() => router.push({ pathname: '/trips/[id]', params: { id: trip.id } } as any)}
          secondaryLabel="Alerts Center"
          onSecondaryAction={() => router.push('/alerts-center' as any)}
        />
        <PersistentTabBar />
      </View>
    );
  }

  const sev = SEVERITY_CONFIG[plan.disruption.severity] ?? SEVERITY_CONFIG.warning;
  const disruptionBasis = BASIS_CONFIG[plan.disruption.basis] ?? BASIS_CONFIG.estimate;
  const statusMeta = STATUS_META[plan.status] ?? STATUS_META.active;
  const complete = isPlanComplete(plan);
  const dismissed = plan.status === 'dismissed';
  const completedCount = plan.actions.filter((a) => a.completed).length;
  const pendingCount = plan.actions.length - completedCount;
  const weatherRisk = weather ? classifyWeatherRisk(weather.riskScore) : null;
  const flightFreshness = formatRelativeFreshness(flight?.updatedAt);
  const planHistory = Array.isArray(plan.history) ? plan.history : [];

  return (
    <View className="flex-1">
      <ScreenHeader
        title="Recovery Plan"
        subtitle={`${trip.title}${trip.flightNumber ? ` · ${trip.flightNumber}` : ''}`}
        onBack={() => router.back()}
        rightActions={
          <HeaderIconButton
            icon="notifications-outline"
            onPress={() => router.push('/alerts-center' as any)}
            accessibilityLabel="Open Alerts Center"
          />
        }
      />

      <ScrollView
        className="flex-1 px-3"
        contentContainerStyle={{ gap: 14, paddingBottom: 110, paddingTop: 4 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Status Banner */}
        <View
          style={{
            borderColor: dismissed ? 'rgba(148,163,184,0.28)' : `${sev.color}45`,
            backgroundColor: dismissed ? 'rgba(255,255,255,0.04)' : sev.bg,
            borderWidth: 1,
          }}
          className="rounded-3xl p-4"
        >
          <View className="flex-row items-center justify-between gap-2 mb-2">
            <StatusBadge label={statusMeta.label.toUpperCase()} tone={statusMeta.tone} icon={statusMeta.icon} />
            <StatusBadge label={sev.label} tone={sev.tone} />
          </View>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px] leading-5">
            {statusMeta.hint}
          </SafeText>
        </View>

        {/* Contradiction / Freshness Check Banner */}
        {liveConflictNotice && (
          <View className="rounded-3xl border border-amber-400/35 bg-amber-500/12 p-4 flex-row items-start gap-3">
            <Ionicons name="information-circle-outline" size={18} color="#FBBF24" style={{ marginTop: 1 }} />
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-200 text-[12px] leading-5 flex-1">
              {liveConflictNotice}
            </SafeText>
          </View>
        )}

        {/* Traveler Assistance Request (Visible once submitted) */}
        {plan.assistanceMessage ? (
          <View className="rounded-3xl border border-tics-blue/35 bg-tics-blue/12 p-4">
            <View className="flex-row items-center justify-between gap-2 mb-1.5">
              <View className="flex-row items-center gap-2">
                <Ionicons name="chatbubble-ellipses-outline" size={16} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-300 text-[11px] uppercase tracking-wider">
                  Your Assistance Request
                </SafeText>
              </View>
              <Pressable
                onPress={() => router.push(`/chat/recovery_${trip.id}` as any)}
                className="flex-row items-center gap-1 rounded-full bg-tics-blue/25 border border-tics-blue/40 px-2.5 py-1"
              >
                <Ionicons name="open-outline" size={11} color="#93C5FD" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-200 text-[10px]">
                  Open Chat
                </SafeText>
              </Pressable>
            </View>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px] leading-5">
              {plan.assistanceMessage}
            </SafeText>
          </View>
        ) : null}

        {/* Confirmed Operator Response */}
        {plan.operatorResponse?.note ? (
          <View className="rounded-3xl border border-tics-green/35 bg-tics-green/12 p-4">
            <View className="flex-row items-center gap-2 mb-1.5">
              <Ionicons name="checkmark-done-circle-outline" size={16} color="#22C55E" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-green text-[11px] uppercase tracking-wider">
                Confirmed Operator Response
              </SafeText>
            </View>
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px] leading-5">
              {plan.operatorResponse.note}
            </SafeText>
          </View>
        ) : null}

        {/* Disruption Details Card */}
        <View className="rounded-3xl border border-white/12 bg-white/[0.05] p-4">
          <View className="flex-row items-start justify-between gap-2 mb-2.5">
            <View className="flex-row items-center gap-2.5 flex-1">
              <View
                style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: `${sev.color}22` }}
                className="items-center justify-center"
              >
                <Ionicons name="warning-outline" size={18} color={sev.color} />
              </View>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[16px] flex-1" numberOfLines={3}>
                {plan.disruption.title}
              </SafeText>
            </View>
            <StatusBadge label={disruptionBasis.label} tone={disruptionBasis.tone} />
          </View>

          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[13px] leading-5">
            {plan.disruption.message}
          </SafeText>
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px] mt-2 leading-5">
            {plan.summary}
          </SafeText>

          <View className="flex-row flex-wrap gap-3 mt-3 pt-3 border-t border-white/10">
            {(plan.disruption.details?.delayMinutes ?? 0) > 0 && (
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="time-outline" size={14} color="#F59E0B" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-amber-300 text-[12px]">
                  Delay: {plan.disruption.details.delayMinutes} min
                </SafeText>
              </View>
            )}
            {plan.newETA && (
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="calendar-outline" size={14} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-300 text-[12px]">
                  Est. arrival: {plan.newETA}
                </SafeText>
              </View>
            )}
          </View>
        </View>

        {/* Live Monitoring Snapshot (prevents contradicting live flight/weather data) */}
        {(flight || weather) && (
          <View className="rounded-3xl border border-white/10 bg-white/[0.04] p-4">
            <View className="flex-row items-center justify-between mb-2.5">
              <View className="flex-row items-center gap-2">
                <Ionicons name="pulse-outline" size={15} color="#60A5FA" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-300 text-[11px] uppercase tracking-wider">
                  Live Trip Telemetry
                </SafeText>
              </View>
              {flightFreshness && (
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[10px]">
                  {flightFreshness}
                </SafeText>
              )}
            </View>

            <View className="gap-2">
              {flight && (
                <View className="flex-row justify-between">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px]">
                    Flight ({trip.flightNumber || 'Monitored'})
                  </SafeText>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[12px]">
                    {flight.status.toUpperCase()}
                    {flight.delayMinutes ? ` · +${flight.delayMinutes}m` : ''}
                    {flight.gate ? ` · Gate ${flight.gate}` : ''}
                  </SafeText>
                </View>
              )}
              {weather && weatherRisk && (
                <View className="flex-row justify-between">
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px]">
                    Weather ({weather.label})
                  </SafeText>
                  <SafeText style={{ fontFamily: 'ShareTech_400Regular', color: weatherRisk.color }} className="text-[12px]">
                    {weather.tempC != null ? `${Math.round(weather.tempC)}°C · ` : ''}
                    {weatherRisk.label} ({weather.riskScore}/10)
                  </SafeText>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Recovery Actions Checklist + Step Filter */}
        <View className="rounded-3xl border border-white/12 bg-white/[0.05] p-4">
          <View className="flex-row items-center justify-between mb-3">
            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px] tracking-wider uppercase">
              Recovery Actions
            </SafeText>
            <StatusBadge
              label={`${completedCount}/${plan.actions.length} DONE`}
              tone={complete ? 'success' : 'accent'}
            />
          </View>

          <View className="flex-row gap-2 mb-3">
            <FilterChip label="All" count={plan.actions.length} active={stepFilter === 'all'} onPress={() => setStepFilter('all')} />
            <FilterChip label="Pending" count={pendingCount} active={stepFilter === 'pending'} tone="warning" onPress={() => setStepFilter('pending')} />
            <FilterChip label="Done" count={completedCount} active={stepFilter === 'completed'} tone="success" onPress={() => setStepFilter('completed')} />
          </View>

          <View className="gap-2.5">
            {filteredActions.map((action) => {
              const busy = completingIds.has(action.id);
              const basis = BASIS_CONFIG[action.basis] ?? BASIS_CONFIG.estimate;
              return (
                <Pressable
                  key={action.id}
                  onPress={() => void toggleAction(action)}
                  disabled={action.completed || busy || dismissed || plan.status === 'completed'}
                  className={[
                    'rounded-2xl border p-3.5 active:opacity-80',
                    action.completed
                      ? 'border-tics-green/35 bg-tics-green/10'
                      : 'border-white/12 bg-white/[0.04]',
                  ].join(' ')}
                >
                  <View className="flex-row items-start gap-3">
                    <View
                      className={[
                        'w-6 h-6 rounded-full border-2 items-center justify-center mt-0.5',
                        action.completed ? 'border-tics-green bg-tics-green/20' : 'border-tics-amber/60',
                      ].join(' ')}
                    >
                      {busy ? (
                        <ActivityIndicator size={10} color="#F59E0B" />
                      ) : action.completed ? (
                        <Ionicons name="checkmark" size={14} color="#22C55E" />
                      ) : null}
                    </View>
                    <View className="flex-1">
                      <View className="flex-row items-center justify-between gap-2">
                        <SafeText
                          style={{ fontFamily: 'ShareTech_400Regular' }}
                          className={`text-[13px] flex-1 ${action.completed ? 'text-tics-green' : 'text-tics-text'}`}
                          numberOfLines={2}
                        >
                          {action.label}
                        </SafeText>
                        <StatusBadge
                          label={action.completed ? 'COMPLETED' : basis.label}
                          tone={action.completed ? 'success' : basis.tone}
                        />
                      </View>
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-muted text-[12px] mt-1 leading-4">
                        {action.description}
                      </SafeText>
                      {(action.estimatedMinutes != null || action.estimatedCost) && (
                        <View className="mt-2 flex-row flex-wrap gap-x-4 gap-y-1">
                          {action.estimatedMinutes != null && (
                            <View className="flex-row items-center gap-1">
                              <Ionicons name="time-outline" size={11} color="#94A3B8" />
                              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
                                ~{action.estimatedMinutes} min
                              </SafeText>
                            </View>
                          )}
                          {action.estimatedCost && (
                            <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
                              {action.estimatedCost}
                            </SafeText>
                          )}
                          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px]">
                            Feasibility: {action.feasibility}
                          </SafeText>
                        </View>
                      )}
                    </View>
                  </View>
                </Pressable>
              );
            })}

            {filteredActions.length === 0 && (
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px] text-center py-4">
                No {stepFilter} steps in this recovery plan.
              </SafeText>
            )}
          </View>
        </View>

        {/* Plan-Level Lifecycle Controls */}
        {!dismissed && (
          <View className="gap-2.5">
            {actionError && (
              <View className="rounded-2xl border border-tics-red/35 bg-tics-red/12 p-3 flex-row items-center gap-2">
                <Ionicons name="alert-circle-outline" size={16} color="#EF4444" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-red-300 text-[12px] flex-1">
                  {actionError}
                </SafeText>
              </View>
            )}

            {plan.status !== 'completed' && (
              <View className="flex-row gap-2.5">
                {plan.status !== 'accepted' && (
                  <InteractiveActionButton
                    label="Accept Plan"
                    confirmedLabel="Accepted"
                    loading={busyStatus === 'accepted'}
                    disabled={busyStatus != null}
                    onPress={() => void changeStatus('accepted')}
                    effect="spark"
                    dotColor="#22C55E"
                    icon={<Ionicons name="checkmark-circle-outline" size={16} color="#22C55E" />}
                    containerClassName="flex-1"
                    className="rounded-full bg-tics-green/20 border border-tics-green/40 py-3.5 px-4"
                    textClassName="text-tics-green text-[12px]"
                  />
                )}

                {plan.status === 'assistance_requested' ? (
                  <InteractiveActionButton
                    label="Recovery Chat"
                    disabled={busyStatus != null}
                    onPress={() => router.push(`/chat/recovery_${trip.id}` as any)}
                    effect="pulse"
                    icon={<Ionicons name="chatbubbles-outline" size={16} color="#93C5FD" />}
                    containerClassName="flex-1"
                    className="rounded-full bg-tics-blue/25 border border-tics-blue/45 py-3.5 px-4"
                    textClassName="text-blue-200 text-[12px]"
                  />
                ) : (
                  <InteractiveActionButton
                    label="Ask Operator"
                    disabled={busyStatus != null}
                    onPress={() => setAssistVisible(true)}
                    effect="pulse"
                    icon={<Ionicons name="chatbubble-ellipses-outline" size={16} color="#93C5FD" />}
                    containerClassName="flex-1"
                    className="rounded-full bg-tics-blue/20 border border-tics-blue/40 py-3.5 px-4"
                    textClassName="text-blue-200 text-[12px]"
                  />
                )}

                <InteractiveActionButton
                  label="Dismiss"
                  loading={busyStatus === 'dismissed'}
                  disabled={busyStatus != null}
                  onPress={confirmDismiss}
                  effect="pulse"
                  hapticStyle="warning"
                  dotColor="#94A3B8"
                  className="rounded-full border border-white/15 bg-white/[0.05] px-4 py-3.5"
                  textClassName="text-tics-muted text-[12px]"
                />
              </View>
            )}

            {(plan.status === 'accepted' || (plan.status === 'assistance_requested' && complete)) && (
              <InteractiveActionButton
                label={complete ? 'Mark Recovery Complete' : `Complete all ${pendingCount} remaining step${pendingCount !== 1 ? 's' : ''} to finish`}
                confirmedLabel="Recovery Complete!"
                loading={busyStatus === 'completed'}
                disabled={!complete || busyStatus != null}
                onPress={confirmComplete}
                effect="celebrate"
                dotColor="#F8FAFC"
                icon={<Ionicons name="shield-checkmark-outline" size={17} color="#F8FAFC" />}
                className={[
                  'rounded-full py-4 px-5 border',
                  complete
                    ? 'bg-tics-amber/40 border-tics-amber/50'
                    : 'bg-white/[0.03] border-white/10 opacity-50',
                ].join(' ')}
                textClassName="text-tics-text text-[13px]"
              />
            )}
          </View>
        )}

        {/* Recovery History (previously hidden) */}
        {planHistory.length > 0 && (
          <View className="rounded-3xl border border-white/10 bg-white/[0.04] p-4">
            <Pressable
              onPress={() => setShowHistory((v) => !v)}
              className="flex-row items-center justify-between"
            >
              <View className="flex-row items-center gap-2">
                <Ionicons name="time-outline" size={16} color="#94A3B8" />
                <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px] uppercase tracking-wider">
                  Recovery History ({planHistory.length})
                </SafeText>
              </View>
              <Ionicons name={showHistory ? 'chevron-up' : 'chevron-down'} size={18} color="#94A3B8" />
            </Pressable>

            {showHistory && (
              <View className="mt-3 gap-2.5 pt-3 border-t border-white/10">
                {planHistory.map((entry: any, idx: number) => (
                  <View key={idx} className="rounded-2xl bg-white/[0.04] border border-white/10 p-3">
                    <View className="flex-row items-center justify-between gap-2">
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[13px] flex-1">
                        {entry?.disruption?.title ?? 'Previous Disruption'}
                      </SafeText>
                      <StatusBadge label={String(entry?.status ?? 'archived').toUpperCase()} tone="neutral" />
                    </View>
                    {entry?.disruption?.message && (
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[11px] mt-1">
                        {entry.disruption.message}
                      </SafeText>
                    )}
                    {entry?.archivedAt && (
                      <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-500 text-[10px] mt-1.5">
                        Archived {new Date(entry.archivedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </SafeText>
                    )}
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {/* Trip Summary + Connected Links */}
        <View className="rounded-3xl border border-white/10 bg-white/[0.04] p-4">
          <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[12px] uppercase tracking-wider mb-3">
            Trip Summary
          </SafeText>
          <View className="gap-2">
            <View className="flex-row justify-between">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px]">From</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[12px] flex-1 text-right" numberOfLines={1}>{trip.from}</SafeText>
            </View>
            <View className="flex-row justify-between">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px]">To</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[12px] flex-1 text-right" numberOfLines={1}>{trip.to}</SafeText>
            </View>
            <View className="flex-row justify-between">
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-slate-400 text-[12px]">Recovery Status</SafeText>
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-300 text-[12px]" numberOfLines={1}>
                {statusMeta.label}
              </SafeText>
            </View>
          </View>

          <View className="flex-row gap-2.5 mt-4">
            <Pressable
              onPress={() => router.push({ pathname: '/trips/[id]', params: { id: trip.id } } as any)}
              className="flex-1 rounded-full bg-tics-amber/30 border border-tics-amber/35 py-3 px-4 items-center flex-row justify-center gap-1.5 active:opacity-80"
            >
              <Ionicons name="briefcase-outline" size={15} color="#F8FAFC" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-tics-text text-[12px]">
                Trip Details
              </SafeText>
            </Pressable>
            <Pressable
              onPress={() => router.push({ pathname: `/monitoring/${trip.id}` } as any)}
              className="flex-1 rounded-full bg-white/[0.06] border border-white/15 py-3 px-4 items-center flex-row justify-center gap-1.5 active:opacity-80"
            >
              <Ionicons name="pulse-outline" size={15} color="#93C5FD" />
              <SafeText style={{ fontFamily: 'ShareTech_400Regular' }} className="text-blue-200 text-[12px]">
                Monitoring
              </SafeText>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Assistance Request Sheet */}
      <BottomSheet
        visible={assistVisible}
        onClose={() => setAssistVisible(false)}
        title="Request Operator Assistance"
        description="Your assigned operator will be notified and can reply directly on this recovery plan."
        maxHeightRatio={0.65}
        actionsLayout="row"
        actions={[
          {
            label: 'Cancel',
            variant: 'ghost',
            onPress: () => setAssistVisible(false),
          },
          {
            label: 'Send Request',
            variant: 'primary',
            loading: busyStatus === 'assistance_requested',
            disabled: busyStatus != null,
            onPress: () => void changeStatus('assistance_requested', assistMessage.trim() || undefined),
          },
        ]}
      >
        <TextInput
          value={assistMessage}
          onChangeText={setAssistMessage}
          placeholder="Describe what you need (e.g. reschedule airport pickup)..."
          placeholderTextColor="rgba(148,163,184,0.6)"
          multiline
          numberOfLines={3}
          className="rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-3 text-tics-text text-[13px]"
          style={{ fontFamily: 'ShareTech_400Regular', textAlignVertical: 'top', minHeight: 96 }}
        />
        {actionError && (
          <SafeText allowUnlimited className="mt-3 text-tics-red text-[12px]">
            {actionError}
          </SafeText>
        )}
      </BottomSheet>

      {confirmModal}
      <PersistentTabBar />
    </View>
  );
}
