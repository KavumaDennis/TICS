import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  LifeBuoy,
  Send,
  ShieldAlert,
  XCircle,
  History,
  MessageSquare,
  ArrowRight,
  Clock,
  Building2,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseFirestore, getFirebaseFunctions } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { RecoveryPlanDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import FilterTabs from '../components/ui/FilterTabs';
import Modal from '../components/ui/Modal';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { AnimatedNumber, SegmentedMeter } from '../components/ui/MotionPrimitives';

const SEVERITY_BADGE: Record<string, string> = {
  critical: 'badge-red',
  warning: 'badge-yellow',
  info: 'badge-blue',
};

const STATUS_BADGE: Record<string, string> = {
  active: 'badge-yellow',
  accepted: 'badge-blue',
  assistance_requested: 'badge-purple',
  completed: 'badge-green',
  dismissed: 'badge-gray',
};

const BASIS_BADGE: Record<string, string> = {
  verified: 'badge-green',
  estimate: 'badge-yellow',
  suggestion: 'badge-purple',
};

const SEVERITY_ACCENT: Record<string, string> = {
  critical: 'border-l-danger-400/70',
  warning: 'border-l-warning-400/70',
  info: 'border-l-brand-400/70',
};

const SEVERITY_ICON: Record<string, string> = {
  critical: 'text-danger-400',
  warning: 'text-warning-400',
  info: 'text-brand-300',
};

const STATUS_PRIORITY: Record<string, number> = {
  assistance_requested: 0,
  active: 1,
  accepted: 2,
  completed: 3,
  dismissed: 4,
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'assistance', label: 'Needs help' },
  { key: 'active', label: 'Active' },
  { key: 'closed', label: 'Closed' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];

function basisLabel(basis: string) {
  return basis === 'suggestion' ? 'AI suggestion' : basis.charAt(0).toUpperCase() + basis.slice(1);
}

function formatEta(value: string | null) {
  if (!value) return 'Not yet known';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function RecoveryPlansPage() {
  const { operator } = useAuthStore();
  const { toast } = useToast();
  const [plans, setPlans] = useState<RecoveryPlanDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [responding, setResponding] = useState<Record<string, boolean>>({});
  const [executingAction, setExecutingAction] = useState<Record<string, string | null>>({});
  const [responseTarget, setResponseTarget] = useState<RecoveryPlanDoc | null>(null);
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    // No composite index needed: single-field filter, sorted client-side.
    const unsub = onSnapshot(
      query(collection(db, 'recoveryPlans'), where('operatorId', '==', operator.uid)),
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as RecoveryPlanDoc));
        const toMs = (value: any): number => {
          if (!value) return 0;
          if (typeof value === 'number') return value;
          if (typeof value?.toMillis === 'function') return value.toMillis();
          if (typeof value?.seconds === 'number') return value.seconds * 1000;
          const parsed = Date.parse(String(value));
          return Number.isFinite(parsed) ? parsed : 0;
        };
        items.sort((a, b) => {
          const p = (STATUS_PRIORITY[a.status] ?? 9) - (STATUS_PRIORITY[b.status] ?? 9);
          if (p !== 0) return p;
          return toMs(b.createdAt) - toMs(a.createdAt);
        });
        setPlans(items);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load recovery plans:', err);
        setError(err.message || 'Failed to load recovery plans.');
        setLoading(false);
      }
    );

    return () => unsub();
  }, [operator?.uid]);

  const assistanceCount = useMemo(
    () => plans.filter((p) => p.status === 'assistance_requested').length,
    [plans]
  );

  const counts = useMemo(
    () => ({
      all: plans.length,
      assistance: assistanceCount,
      active: plans.filter((p) => p.status === 'active' || p.status === 'accepted').length,
      closed: plans.filter((p) => p.status === 'completed' || p.status === 'dismissed').length,
    }),
    [plans, assistanceCount]
  );

  const visiblePlans = useMemo(() => {
    if (filter === 'all') return plans;
    if (filter === 'assistance') return plans.filter((p) => p.status === 'assistance_requested');
    if (filter === 'active') return plans.filter((p) => p.status === 'active' || p.status === 'accepted');
    return plans.filter((p) => p.status === 'completed' || p.status === 'dismissed');
  }, [plans, filter]);

  const handleExecuteRecoveryAction = async (
    plan: RecoveryPlanDoc,
    actionType: 'shift_pickup' | 'notify_hotel_late_arrival',
  ) => {
    if (!operator || !plan.tripId) return;
    const key = plan.id || plan.tripId;
    setExecutingAction((prev) => ({ ...prev, [key]: actionType }));
    try {
      const fn = httpsCallable<
        { tripId: string; actionType: 'shift_pickup' | 'notify_hotel_late_arrival'; delayMinutes?: number },
        { ok: boolean; shiftedAssignments?: number; shiftMins?: number; hotelName?: string }
      >(getFirebaseFunctions(), 'executeRecoveryAction');
      const delayMins = Number(plan.disruption?.details?.delayMinutes) || 45;
      const res = await fn({
        tripId: plan.tripId,
        actionType,
        ...(actionType === 'shift_pickup' ? { delayMinutes: delayMins } : {}),
      });
      if (actionType === 'shift_pickup') {
        const count = res.data?.shiftedAssignments ?? 0;
        const mins = res.data?.shiftMins ?? delayMins;
        toast({
          title: 'Pickup window shifted',
          description:
            count > 0
              ? `Shifted ${count} active pickup${count === 1 ? '' : 's'} by +${mins}m and notified the traveler.`
              : `Recorded +${mins}m pickup adjustment on the recovery plan.`,
          tone: 'success',
        });
      } else {
        toast({
          title: 'Hotel late-arrival notice logged',
          description: res.data?.hotelName
            ? `Logged late check-in notice for ${res.data.hotelName}.`
            : 'Logged late arrival alert for the traveler’s accommodation.',
          tone: 'success',
        });
      }
    } catch (err: any) {
      toast({
        title: 'Recovery action failed',
        description: err?.message || 'Could not execute recovery action.',
        tone: 'danger',
      });
    } finally {
      setExecutingAction((prev) => ({ ...prev, [key]: null }));
    }
  };

  const handleRespond = async (plan: RecoveryPlanDoc, rawNote: string) => {
    if (!operator || !plan.tripId) return;
    const trimmed = rawNote.trim();
    if (!trimmed) return;

    setResponding((prev) => ({ ...prev, [plan.tripId!]: true }));
    try {
      const db = getFirebaseFirestore();
      // Rules only permit operatorResponse + updatedAt — status/actions untouched.
      await updateDoc(doc(db, 'recoveryPlans', plan.id || plan.tripId), {
        operatorResponse: { note: trimmed, respondedAt: serverTimestamp() },
        updatedAt: serverTimestamp(),
      });

      await addDoc(collection(db, 'notifications'), {
        userId: plan.travelerId,
        userType: 'traveler',
        type: 'recovery_response',
        title: 'Recovery Assistance Response',
        message: `${operator.name || 'Your operator'}: “${trimmed}”`,
        data: { tripId: plan.tripId, operatorName: operator.name || '' },
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      toast({
        title: 'Response sent',
        description: 'The traveler has been notified of your guidance.',
        tone: 'success',
      });
      setResponseTarget(null);
      setNote('');
    } catch (err: any) {
      setError(err.message || 'Failed to send response.');
      toast({
        title: 'Could not send response',
        description: err.message || 'Please try again.',
        tone: 'danger',
      });
    } finally {
      setResponding((prev) => { const next = { ...prev }; delete next[plan.tripId!]; return next; });
    }
  };

  if (loading) {
    return (
      <div className="space-y-5">
        <PageHeader icon={LifeBuoy} eyebrow="Disruption response" title="Trip Recovery" />
        <CardGridSkeleton count={3} columns="lg:grid-cols-2" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        icon={LifeBuoy}
        eyebrow="Disruption response"
        title="Trip Recovery"
        description="Plans raised by your travelers. You can advise and coordinate, but the traveler remains in control of their recovery."
        actions={
          <div className="flex items-center gap-2">
            <span className="badge-gray">{plans.length} plan{plans.length === 1 ? '' : 's'}</span>
            {assistanceCount > 0 && (
              <span className="badge-purple">
                <LifeBuoy className="h-3 w-3" />
                {assistanceCount} needs assistance
              </span>
            )}
          </div>
        }
      />

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-danger-500/25 bg-danger-500/10 px-4 py-3" role="alert">
          <p className="text-sm text-danger-400">{error}</p>
          <button onClick={() => setError(null)} aria-label="Dismiss error" className="text-danger-400 hover:text-danger-300">
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      )}

      {plans.length === 0 ? (
        <EmptyState
          icon={LifeBuoy}
          title="No recovery plans"
          description="When a traveler's journey is disrupted, their recovery plan will appear here for you to review and support."
        />
      ) : (
        <>
          <SegmentedMeter
            eyebrow="Recovery queue"
            headline={
              assistanceCount > 0 ? (
                <>
                  <AnimatedNumber value={assistanceCount} className="font-data text-accent-400" /> requesting operator help
                </>
              ) : (
                <>No urgent assistance escalations</>
              )
            }
            activeSegmentId={filter === 'all' ? null : filter}
            segments={[
              { id: 'assistance', label: 'Needs help', count: counts.assistance, color: 'bg-accent-400', onClick: () => setFilter('assistance') },
              { id: 'active', label: 'Active', count: counts.active, color: 'bg-warning-400', onClick: () => setFilter('active') },
              { id: 'closed', label: 'Closed', count: counts.closed, color: 'bg-success-400', onClick: () => setFilter('closed') },
            ]}
            actionLabel={filter === 'assistance' ? 'Show all' : 'Review assistance first'}
            onAction={() => setFilter(filter === 'assistance' ? 'all' : 'assistance')}
          />

          <FilterTabs
            options={FILTERS.map(({ key, label }) => ({ value: key, label, count: counts[key] }))}
            value={filter}
            onChange={setFilter}
            label="Filter recovery plans"
          />

          {visiblePlans.length === 0 ? (
            <EmptyState
              icon={LifeBuoy}
              title="Nothing in this view"
              description="No recovery plans match the selected filter."
              action={
                <button type="button" onClick={() => setFilter('all')} className="btn-secondary">
                  Show all plans
                </button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {visiblePlans.map((plan, cardIndex) => {
                const actions = Array.isArray(plan.actions) ? plan.actions : [];
                const disruption = plan.disruption ?? {
                  type: 'advisory',
                  severity: 'info' as const,
                  title: 'Trip Disruption',
                  message: 'Traveler recovery plan active.',
                  detectedAt: '',
                  basis: 'suggestion' as const,
                };
                const doneCount = actions.filter((a) => a.completed).length;
                const progress = actions.length ? Math.round((doneCount / actions.length) * 100) : 0;
                const needsAssist = plan.status === 'assistance_requested';
                const terminal = plan.status === 'completed' || plan.status === 'dismissed';

                return (
                  <article
                    key={plan.id || plan.tripId}
                    style={{ animationDelay: `${Math.min(cardIndex, 10) * 45}ms` }}
                    className={`card-hover overflow-hidden border-l-2 p-4 animate-cascade-in ${
                      SEVERITY_ACCENT[disruption.severity] ?? 'border-l-white/20'
                    } ${needsAssist ? 'ring-1 ring-inset ring-accent-500/30' : ''}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.07] bg-white/[0.04] ${
                            SEVERITY_ICON[disruption.severity] ?? 'text-ink-muted'
                          }`}
                        >
                          <ShieldAlert className="h-4 w-4" strokeWidth={1.85} />
                        </span>
                        <div className="min-w-0">
                          <h2 className="text-[15px] font-semibold leading-snug text-ink">{disruption.title}</h2>
                          <p className="mt-1 text-xs leading-relaxed text-ink-muted">{disruption.message}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        <span className={SEVERITY_BADGE[disruption.severity] ?? 'badge-blue'}>
                          {disruption.severity}
                        </span>
                        <span className={STATUS_BADGE[plan.status] ?? 'badge-gray'}>
                          {plan.status.replace('_', ' ')}
                        </span>
                      </div>
                    </div>

                    <dl className="mt-3.5 grid grid-cols-3 gap-3 border-y border-white/[0.06] py-3">
                      <div className="min-w-0">
                        <dt className="micro-label mb-1">Trip</dt>
                        <dd className="truncate font-data text-xs text-ink">{plan.tripId}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="micro-label mb-1">Evidence</dt>
                        <dd>
                          <span className={BASIS_BADGE[disruption.basis] ?? 'badge-yellow'}>
                            {basisLabel(disruption.basis)}
                          </span>
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="micro-label mb-1">New arrival</dt>
                        <dd className="truncate text-xs text-ink" title={formatEta(plan.newETA)}>
                          {formatEta(plan.newETA)}
                        </dd>
                      </div>
                    </dl>

                    {needsAssist && (plan.assistanceMessage || (plan as any).assistanceNote) && (
                      <div className="mt-3 rounded-xl border border-accent-500/25 bg-accent-500/[0.08] p-3">
                        <p className="mb-1 flex items-center gap-1.5 text-2xs font-medium uppercase tracking-[0.08em] text-accent-400">
                          <LifeBuoy className="h-3 w-3" /> Assistance requested
                        </p>
                        <p className="text-[13px] leading-relaxed text-ink">
                          “{plan.assistanceMessage || (plan as any).assistanceNote}”
                        </p>
                      </div>
                    )}

                    <div className="mt-3.5">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <p className="micro-label">Recovery steps</p>
                        <p className="text-2xs tabular-nums text-ink-subtle">{doneCount}/{actions.length} completed</p>
                      </div>
                      <div
                        className="mb-3 h-1.5 overflow-hidden rounded-full bg-white/10"
                        role="progressbar"
                        aria-valuenow={progress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label="Recovery progress"
                      >
                        <div className="h-full rounded-full bg-success-500 transition-all duration-500" style={{ width: `${progress}%` }} />
                      </div>
                      <div className="space-y-1.5">
                        {actions.map((action) => (
                          <div
                            key={action.id}
                            className={`flex items-start gap-2.5 rounded-lg border p-2.5 ${
                              action.completed
                                ? 'border-success-500/15 bg-success-500/[0.06]'
                                : 'border-white/[0.06] bg-navy-900/40'
                            }`}
                          >
                            {action.completed ? (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success-400" />
                            ) : (
                              <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle/60" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className={`text-[13px] ${action.completed ? 'text-ink-muted line-through' : 'text-ink'}`}>
                                {action.label}
                              </p>
                              <p className="mt-0.5 text-2xs leading-relaxed text-ink-subtle">{action.description}</p>
                              {(action.estimatedMinutes != null || action.estimatedCost) && (
                                <p className="mt-1 font-data text-2xs text-ink-subtle">
                                  {action.estimatedMinutes != null ? `~${action.estimatedMinutes} min` : ''}
                                  {action.estimatedMinutes != null && action.estimatedCost ? ' · ' : ''}
                                  {action.estimatedCost ?? ''}
                                </p>
                              )}
                            </div>
                            <span className={`${BASIS_BADGE[action.basis] ?? 'badge-yellow'} shrink-0`}>
                              {action.basis === 'suggestion' ? 'AI' : action.basis}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {plan.operatorResponse?.note && (
                      <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-navy-900/40 p-3">
                        <MessageSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-300" />
                        <div className="min-w-0">
                          <p className="micro-label mb-1">Your last response</p>
                          <p className="text-[13px] text-ink">“{plan.operatorResponse.note}”</p>
                        </div>
                      </div>
                    )}

                    {plan.history && plan.history.length > 0 && (
                      <details className="group mt-3 rounded-xl border border-white/[0.06] bg-navy-900/40">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3 text-xs text-ink-muted">
                          <span className="flex items-center gap-2">
                            <History className="h-3.5 w-3.5 text-ink-subtle" />
                            Previous disruptions
                            <span className="badge-gray">{plan.history.length}</span>
                          </span>
                          <ArrowRight className="h-3.5 w-3.5 text-ink-subtle transition-transform group-open:rotate-90" />
                        </summary>
                        <div className="space-y-2 px-3 pb-3">
                          {plan.history.map((h, i) => (
                            <div key={i} className="rounded-lg border border-white/[0.06] bg-navy-900/60 p-2.5">
                              <div className="flex items-center justify-between gap-3">
                                <p className="truncate text-xs text-ink-muted">{h.disruption.title}</p>
                                <span className="shrink-0 text-2xs uppercase tracking-[0.08em] text-ink-subtle">
                                  {h.status.replace('_', ' ')}
                                </span>
                              </div>
                              <p className="mt-1 text-2xs text-ink-subtle">
                                {h.actions.filter((a) => a.completed).length}/{h.actions.length} steps completed
                                {h.disruption.severity ? ` · ${h.disruption.severity}` : ''}
                              </p>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}

                    {!terminal && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={!!executingAction[plan.id || plan.tripId]}
                            onClick={() => handleExecuteRecoveryAction(plan, 'shift_pickup')}
                            className="btn-primary text-xs"
                          >
                            <Clock className="h-3.5 w-3.5" />
                            {executingAction[plan.id || plan.tripId] === 'shift_pickup'
                              ? 'Shifting…'
                              : `Shift pickup (+${Number(disruption.details?.delayMinutes) || 45}m)`}
                          </button>
                          <button
                            type="button"
                            disabled={!!executingAction[plan.id || plan.tripId]}
                            onClick={() => handleExecuteRecoveryAction(plan, 'notify_hotel_late_arrival')}
                            className="btn-secondary text-xs"
                          >
                            <Building2 className="h-3.5 w-3.5" />
                            {executingAction[plan.id || plan.tripId] === 'notify_hotel_late_arrival'
                              ? 'Logging…'
                              : (plan as any).hotelNotified
                                ? 'Hotel notified'
                                : 'Notify hotel'}
                          </button>
                        </div>
                        <button
                          onClick={() => {
                            setResponseTarget(plan);
                            setNote('');
                          }}
                          className="btn-secondary text-xs"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Respond to traveler
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      <Modal
        open={!!responseTarget}
        onClose={() => {
          if (!responseTarget || !responding[responseTarget.tripId!]) setResponseTarget(null);
        }}
        title="Respond to traveler"
        description={
          responseTarget
            ? `Share guidance for “${responseTarget.disruption.title}”. The traveler remains in control of their recovery plan.`
            : undefined
        }
        footer={
          <>
            <button type="button" onClick={() => setResponseTarget(null)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => responseTarget && handleRespond(responseTarget, note)}
              disabled={!note.trim() || (!!responseTarget && !!responding[responseTarget.tripId!])}
              className="btn-primary"
            >
              {responseTarget && responding[responseTarget.tripId!] ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Send response
            </button>
          </>
        }
      >
        <label htmlFor="recovery-note" className="field-label">
          Message to traveler
        </label>
        <textarea
          id="recovery-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={4}
          placeholder="Share guidance, confirm arrangements or offer assistance…"
          className="input-field resize-none"
          autoFocus
        />
      </Modal>
    </div>
  );
}
