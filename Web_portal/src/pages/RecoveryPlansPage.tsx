import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  LifeBuoy,
  Loader2,
  Send,
  ShieldAlert,
  XCircle,
  History,
  MessageSquare,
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
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { RecoveryPlanDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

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

const STATUS_PRIORITY: Record<string, number> = {
  assistance_requested: 0,
  active: 1,
  accepted: 2,
  completed: 3,
  dismissed: 4,
};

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
  const [plans, setPlans] = useState<RecoveryPlanDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [responding, setResponding] = useState<Record<string, boolean>>({});
  const [openComposer, setOpenComposer] = useState<string | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    // No composite index needed: single-field filter, sorted client-side.
    const unsub = onSnapshot(
      query(collection(db, 'recoveryPlans'), where('operatorId', '==', operator.uid)),
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as RecoveryPlanDoc));
        items.sort((a, b) => {
          const p = (STATUS_PRIORITY[a.status] ?? 9) - (STATUS_PRIORITY[b.status] ?? 9);
          if (p !== 0) return p;
          return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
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

  const handleRespond = async (plan: RecoveryPlanDoc, rawNote: string) => {
    if (!operator || !plan.tripId) return;
    const trimmed = rawNote.trim();
    if (!trimmed) return;

    setResponding((prev) => ({ ...prev, [plan.tripId!]: true }));
    try {
      const db = getFirebaseFirestore();
      // Rules only permit operatorResponse + updatedAt — status/actions untouched.
      await updateDoc(doc(db, 'recoveryPlans', plan.tripId), {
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

      setOpenComposer(null);
      setNote('');
    } catch (err: any) {
      setError(err.message || 'Failed to send response.');
    } finally {
      setResponding((prev) => { const next = { ...prev }; delete next[plan.tripId!]; return next; });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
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
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-danger-500/25 bg-danger-500/10 px-4 py-3" role="alert">
          <p className="text-sm text-danger-400">{error}</p>
          <button onClick={() => setError(null)} aria-label="Dismiss error" className="text-danger-400 hover:text-danger-400/80">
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
        <div className="space-y-4">
          {plans.map((plan) => {
            const doneCount = plan.actions.filter((a) => a.completed).length;
            const progress = plan.actions.length ? Math.round((doneCount / plan.actions.length) * 100) : 0;
            const needsAssist = plan.status === 'assistance_requested';
            const terminal = plan.status === 'completed' || plan.status === 'dismissed';
            const isComposerOpen = openComposer === plan.tripId;

            return (
              <article
                key={plan.tripId}
                className={`card overflow-hidden ${
                  needsAssist ? 'border-accent-500/40' : ''
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-navy-800/70 ${
                      plan.disruption.severity === 'critical' ? 'text-danger-400' : plan.disruption.severity === 'warning' ? 'text-warning-400' : 'text-brand-300'
                    }`}>
                      <ShieldAlert className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-display text-lg leading-snug text-ink">{plan.disruption.title}</h2>
                      <p className="mt-1 text-sm leading-relaxed text-ink-muted">{plan.disruption.message}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <span className={SEVERITY_BADGE[plan.disruption.severity] ?? 'badge-blue'}>
                      {plan.disruption.severity}
                    </span>
                    <span className={STATUS_BADGE[plan.status] ?? 'badge-gray'}>
                      {plan.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3.5">
                    <p className="micro-label mb-1.5">Trip</p>
                    <p className="truncate font-display text-sm text-ink">{plan.tripId}</p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3.5">
                    <p className="micro-label mb-1.5">Data basis</p>
                    <span className={BASIS_BADGE[plan.disruption.basis] ?? 'badge-yellow'}>
                      {basisLabel(plan.disruption.basis)}
                    </span>
                  </div>
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3.5">
                    <p className="micro-label mb-1.5">New arrival</p>
                    <p className="truncate font-display text-sm text-ink">{formatEta(plan.newETA)}</p>
                  </div>
                </div>

                {needsAssist && plan.assistanceMessage && (
                  <div className="mt-4 rounded-2xl border border-accent-500/30 bg-accent-500/10 p-4">
                    <p className="mb-1 flex items-center gap-1.5 font-display text-[10px] uppercase tracking-[0.14em] text-accent-400">
                      <LifeBuoy className="h-3 w-3" /> Assistance requested
                    </p>
                    <p className="text-sm text-ink">“{plan.assistanceMessage}”</p>
                  </div>
                )}

                <div className="mt-5">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <p className="micro-label">Recovery steps</p>
                    <p className="text-xs text-ink-subtle">{doneCount}/{plan.actions.length} completed</p>
                  </div>
                  <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full rounded-full bg-success-500 transition-all duration-500" style={{ width: `${progress}%` }} />
                  </div>
                  <div className="space-y-2">
                    {plan.actions.map((action) => (
                      <div
                        key={action.id}
                        className={`flex items-start gap-3 rounded-2xl border p-3 ${
                          action.completed
                            ? 'border-success-500/15 bg-success-500/[0.06]'
                            : 'border-white/[0.06] bg-navy-800/40'
                        }`}
                      >
                        {action.completed ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success-400" />
                        ) : (
                          <Circle className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle/60" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm ${action.completed ? 'text-success-400 line-through' : 'text-ink'}`}>
                            {action.label}
                          </p>
                          <p className="mt-0.5 text-xs text-ink-subtle">{action.description}</p>
                          {(action.estimatedMinutes != null || action.estimatedCost) && (
                            <p className="mt-1 font-display text-[11px] text-ink-subtle">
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
                  <div className="mt-4 flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-navy-800/40 p-3.5">
                    <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
                    <div className="min-w-0">
                      <p className="micro-label mb-1">Your last response</p>
                      <p className="text-sm text-ink">“{plan.operatorResponse.note}”</p>
                    </div>
                  </div>
                )}

                {plan.history && plan.history.length > 0 && (
                  <details className="group mt-4 rounded-2xl border border-white/[0.07] bg-navy-800/40">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-3.5 text-sm text-ink-muted">
                      <span className="flex items-center gap-2">
                        <History className="h-4 w-4 text-ink-subtle" />
                        Previous disruptions
                        <span className="badge-gray">{plan.history.length}</span>
                      </span>
                      <span className="text-xs text-ink-subtle transition-transform group-open:rotate-180">▾</span>
                    </summary>
                    <div className="space-y-2 px-3.5 pb-3.5">
                      {plan.history.map((h, i) => (
                        <div key={i} className="rounded-xl border border-white/[0.06] bg-navy-900/40 p-3">
                          <div className="flex items-center justify-between gap-3">
                            <p className="truncate text-sm text-ink-muted">{h.disruption.title}</p>
                            <span className="shrink-0 font-display text-[10px] uppercase tracking-[0.12em] text-ink-subtle">
                              {h.status.replace('_', ' ')}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-ink-subtle">
                            {h.actions.filter((a) => a.completed).length}/{h.actions.length} steps completed
                            {h.disruption.severity ? ` · ${h.disruption.severity}` : ''}
                          </p>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                {!terminal && (
                  <div className="mt-4 border-t border-white/[0.06] pt-4">
                    {isComposerOpen ? (
                      <div className="space-y-3">
                        <label htmlFor={`response-${plan.tripId}`} className="micro-label block">
                          Response to traveler
                        </label>
                        <textarea
                          id={`response-${plan.tripId}`}
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          rows={3}
                          placeholder="Share guidance, confirm arrangements or offer assistance…"
                          className="input-field resize-none"
                          autoFocus
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => { setOpenComposer(null); setNote(''); }}
                            className="btn-secondary"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => handleRespond(plan, note)}
                            disabled={!note.trim() || responding[plan.tripId!]}
                            className="btn-primary"
                          >
                            {responding[plan.tripId!] ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Send className="h-4 w-4" />
                            )}
                            Send response
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex justify-end">
                        <button
                          onClick={() => { setOpenComposer(plan.tripId!); setNote(''); }}
                          className="btn-primary"
                        >
                          <Send className="h-4 w-4" />
                          Respond to traveler
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
