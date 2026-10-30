import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  CheckCircle,
  Mail,
  MapPin,
  Send,
  User,
  XCircle,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { TravelRequest } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import FilterTabs from '../components/ui/FilterTabs';
import Modal from '../components/ui/Modal';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

const STATUS_BADGE: Record<string, string> = {
  pending: 'badge-yellow',
  accepted: 'badge-blue',
  confirmed: 'badge-green',
  declined: 'badge-red',
  cancelled: 'badge-gray',
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'declined', label: 'Declined' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];

function statusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="micro-label mb-1">{label}</dt>
      <dd className="truncate text-[13px] text-ink">{children}</dd>
    </div>
  );
}

export default function TravelRequestsPage() {
  const { operator } = useAuthStore();
  const { toast } = useToast();
  const [requests, setRequests] = useState<TravelRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [responding, setResponding] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<FilterKey>('all');
  const [declineTarget, setDeclineTarget] = useState<TravelRequest | null>(null);
  const [declineMessage, setDeclineMessage] = useState('');

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    const unsub = onSnapshot(
      query(
        collection(db, 'travelRequests'),
        where('operatorId', '==', operator.uid),
        orderBy('createdAt', 'desc')
      ),
      (snap) => {
        setRequests(snap.docs.map((d) => ({ id: d.id, ...d.data() } as TravelRequest)));
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load travel requests:', err);
        setError(err.message || 'Failed to load requests.');
        setLoading(false);
      }
    );

    return () => unsub();
  }, [operator?.uid]);

  const handleRespond = async (requestId: string, decision: 'accepted' | 'declined', message?: string) => {
    if (!operator) return;
    // Guard against stale UI / double clicks: only a still-pending request may be responded to.
    const current = requests.find((r) => r.id === requestId);
    if (!current || current.status !== 'pending') {
      toast({
        title: 'Request already handled',
        description: 'This request has already been responded to.',
        tone: 'danger',
      });
      return;
    }
    setResponding((prev) => ({ ...prev, [requestId]: true }));
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'travelRequests', requestId), {
        status: decision === 'accepted' ? 'accepted' : 'declined',
        operatorResponse: {
          decision,
          message: message || null,
          respondedAt: serverTimestamp(),
        },
        updatedAt: serverTimestamp(),
      });

      // Best-effort push-style notification for the traveler app (mirrors the
      // mobile NotificationService schema; the traveler listens on userId+userType).
      await addDoc(collection(db, 'notifications'), {
        userId: current.travelerId,
        userType: 'traveler',
        type: 'travel_request_response',
        title: decision === 'accepted' ? 'Request Accepted' : 'Request Declined',
        message:
          decision === 'accepted'
            ? `${operator.name || 'Your operator'} responded to your trip request. Review their proposal.`
            : `${operator.name || 'Your operator'} declined your trip request. You can try another operator.`,
        data: { requestId, operatorName: operator.name || '', decision },
        read: false,
        createdAt: serverTimestamp(),
      }).catch(() => {});

      toast({
        title: decision === 'accepted' ? 'Request accepted' : 'Request declined',
        description: `${current.travelerName || 'The traveler'} has been notified.`,
        tone: 'success',
      });
      setDeclineTarget(null);
      setDeclineMessage('');
    } catch (err: any) {
      setError(err.message || 'Failed to respond to request.');
      toast({
        title: 'Could not send response',
        description: err.message || 'Please try again.',
        tone: 'danger',
      });
    } finally {
      setResponding((prev) => { const next = { ...prev }; delete next[requestId]; return next; });
    }
  };

  const counts = useMemo(
    () => ({
      all: requests.length,
      pending: requests.filter((r) => r.status === 'pending').length,
      accepted: requests.filter((r) => r.status === 'accepted').length,
      declined: requests.filter((r) => r.status === 'declined').length,
    }),
    [requests]
  );

  const visibleRequests = filter === 'all' ? requests : requests.filter((r) => r.status === filter);

  if (loading) {
    return (
      <div className="space-y-5">
        <PageHeader icon={Mail} eyebrow="Travel desk" title="Travel Requests" />
        <CardGridSkeleton count={4} columns="xl:grid-cols-2" />
      </div>
    );
  }

  if (error && requests.length === 0) {
    return (
      <div className="space-y-5">
        <PageHeader icon={Mail} eyebrow="Travel desk" title="Travel Requests" />
        <EmptyState
          icon={XCircle}
          title="Requests could not be loaded"
          description={error}
          action={
            <button onClick={() => window.location.reload()} className="btn-primary">
              Try again
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Mail}
        eyebrow="Travel desk"
        title="Travel Requests"
        description="Requests from travelers who matched with your operator profile."
        actions={
          <span className={counts.pending > 0 ? 'badge-yellow' : 'badge-gray'}>
            {counts.pending} pending
          </span>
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

      <FilterTabs
        options={FILTERS.map(({ key, label }) => ({ value: key, label, count: counts[key] }))}
        value={filter}
        onChange={setFilter}
        label="Filter travel requests"
      />

      {visibleRequests.length === 0 ? (
        <EmptyState
          icon={Mail}
          title={requests.length === 0 ? 'No trip requests yet' : 'Nothing in this filter'}
          description={
            requests.length === 0
              ? 'When a traveler selects your operator for a trip, their request will land here.'
              : 'Try a different status filter to see other requests.'
          }
          action={
            requests.length > 0 ? (
              <button type="button" onClick={() => setFilter('all')} className="btn-secondary">
                Show all requests
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {visibleRequests.map((req) => {
            const canRespond = req.status === 'pending';
            const busy = responding[req.id];

            return (
              <article key={req.id} className="card flex flex-col p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-[13px] font-semibold text-ink-muted">
                      {(req.travelerName || 'T').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-[13px] font-semibold text-ink">
                        {req.travelerName || 'Traveler'}
                      </h2>
                      <p className="mt-0.5 flex items-center gap-1 truncate text-2xs text-ink-subtle">
                        <MapPin className="h-3 w-3 shrink-0" />
                        {req.destination}
                        <span aria-hidden="true">·</span>
                        {req.travelers} traveler{req.travelers === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>
                  <span className={STATUS_BADGE[req.status] ?? 'badge-gray'}>{statusLabel(req.status)}</span>
                </div>

                <dl className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/[0.06] pt-3.5 sm:grid-cols-4">
                  <Fact label="Departure">{req.departureDate}</Fact>
                  <Fact label="Return">{req.returnDate || '—'}</Fact>
                  <Fact label="Trip type">
                    <span className="capitalize">{req.tripType}</span>
                  </Fact>
                  <Fact label="Budget">
                    <span className="font-data tabular-nums">
                      {req.budgetMin != null || req.budgetMax != null
                        ? `${req.budgetMin ?? '–'}–${req.budgetMax ?? '–'} ${req.currency || ''}`
                        : '—'}
                    </span>
                  </Fact>
                </dl>

                {(req.services ?? []).length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(req.services ?? []).map((svc) => (
                      <span key={svc} className="badge-gray capitalize">
                        {svc.replace(/_/g, ' ')}
                      </span>
                    ))}
                    {req.otherServiceDetails && (
                      <span className="badge-gray">Other: {req.otherServiceDetails}</span>
                    )}
                  </div>
                )}

                {req.notes && (
                  <p className="mt-3 border-l-2 border-white/10 pl-3 text-xs italic leading-relaxed text-ink-subtle">
                    “{req.notes}”
                  </p>
                )}

                {req.operatorResponse && (
                  <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-navy-900/40 p-3">
                    <User className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                    <div className="min-w-0">
                      <p className="micro-label mb-1">Your response</p>
                      <p className="text-[13px] text-ink">
                        {req.operatorResponse.decision === 'accepted' ? 'Accepted' : 'Declined'}
                        {req.operatorResponse.message ? ` — ${req.operatorResponse.message}` : ''}
                      </p>
                    </div>
                  </div>
                )}

                {canRespond && (
                  <div className="mt-auto flex flex-col gap-2 border-t border-white/[0.06] pt-3.5 sm:flex-row sm:justify-end">
                    <button
                      onClick={() => {
                        setDeclineTarget(req);
                        setDeclineMessage('');
                      }}
                      disabled={busy}
                      className="btn-secondary text-danger-400 hover:text-danger-300"
                    >
                      <XCircle className="h-4 w-4" />
                      Decline
                    </button>
                    <button
                      onClick={() => handleRespond(req.id, 'accepted')}
                      disabled={busy}
                      className="btn-primary"
                    >
                      {busy ? (
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      ) : (
                        <CheckCircle className="h-4 w-4" />
                      )}
                      Accept request
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      <Modal
        open={!!declineTarget}
        onClose={() => {
          if (!declineTarget || !responding[declineTarget.id]) setDeclineTarget(null);
        }}
        title="Decline this request?"
        description={
          declineTarget
            ? `This notifies ${declineTarget.travelerName || 'the traveler'} that you can't take the trip to ${declineTarget.destination}.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeclineTarget(null)}
              disabled={!!declineTarget && !!responding[declineTarget.id]}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => declineTarget && handleRespond(declineTarget.id, 'declined', declineMessage)}
              disabled={!declineTarget || !!responding[declineTarget.id]}
              className="btn-danger"
            >
              {declineTarget && responding[declineTarget.id] ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-danger-400 border-t-transparent" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Send decline
            </button>
          </>
        }
      >
        <label htmlFor="decline-reason" className="field-label">
          Reason <span className="font-normal text-ink-subtle">(optional)</span>
        </label>
        <textarea
          id="decline-reason"
          value={declineMessage}
          onChange={(e) => setDeclineMessage(e.target.value)}
          rows={3}
          placeholder="Let the traveler know why this request can't be met…"
          className="input-field resize-none"
          autoFocus
        />
      </Modal>
    </div>
  );
}
