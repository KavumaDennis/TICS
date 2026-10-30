import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  CheckCircle,
  Loader2,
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

export default function TravelRequestsPage() {
  const { operator } = useAuthStore();
  const [requests, setRequests] = useState<TravelRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [responding, setResponding] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<FilterKey>('all');
  const [declineFor, setDeclineFor] = useState<string | null>(null);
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
      setError('This request has already been responded to. Refreshing the list…');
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

      setDeclineFor(null);
      setDeclineMessage('');
    } catch (err: any) {
      setError(err.message || 'Failed to respond to request.');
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
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
      </div>
    );
  }

  if (error && requests.length === 0) {
    return (
      <div className="space-y-6">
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
    <div className="space-y-6">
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
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-danger-500/25 bg-danger-500/10 px-4 py-3" role="alert">
          <p className="text-sm text-danger-400">{error}</p>
          <button onClick={() => setError(null)} aria-label="Dismiss error" className="text-danger-400">
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Status filter */}
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(({ key, label }) => {
          const active = filter === key;
          return (
            <button
              key={key}
              onClick={() => setFilter(key)}
              aria-pressed={active}
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                active
                  ? 'border-brand-500/40 bg-brand-500/15 text-brand-300'
                  : 'border-white/10 bg-white/5 text-ink-muted hover:border-white/20 hover:text-ink'
              }`}
            >
              {label}
              <span className={`font-display text-[10px] ${active ? 'text-brand-300/80' : 'text-ink-subtle'}`}>
                {counts[key]}
              </span>
            </button>
          );
        })}
      </div>

      {visibleRequests.length === 0 ? (
        <EmptyState
          icon={Mail}
          title={requests.length === 0 ? 'No trip requests yet' : 'Nothing in this filter'}
          description={
            requests.length === 0
              ? 'When a traveler selects your operator for a trip, their request will land here.'
              : 'Try a different status filter to see other requests.'
          }
        />
      ) : (
        <div className="space-y-4">
          {visibleRequests.map((req) => {
            const canRespond = req.status === 'pending';
            const isDeclining = declineFor === req.id;
            const busy = responding[req.id];

            return (
              <article key={req.id} className="card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-navy-800/70 font-display text-sm text-brand-300">
                      {(req.travelerName || 'T').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-ink">
                        {req.travelerName || 'Traveler'}
                      </h2>
                      <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-ink-subtle">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        {req.destination}
                        <span aria-hidden="true">·</span>
                        {req.travelers} traveler{req.travelers === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>
                  <span className={STATUS_BADGE[req.status] ?? 'badge-gray'}>{statusLabel(req.status)}</span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                    <p className="micro-label mb-1">Destination</p>
                    <p className="truncate text-sm text-ink">{req.destination}</p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                    <p className="micro-label mb-1">Departure</p>
                    <p className="flex items-center gap-1.5 truncate text-sm text-ink">
                      <CalendarDays className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      {req.departureDate}
                    </p>
                  </div>
                  {req.returnDate && (
                    <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                      <p className="micro-label mb-1">Return</p>
                      <p className="truncate text-sm text-ink">{req.returnDate}</p>
                    </div>
                  )}
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                    <p className="micro-label mb-1">Trip type</p>
                    <p className="truncate text-sm capitalize text-ink">{req.tripType}</p>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div>
                    <p className="micro-label mb-2">Services</p>
                    <div className="flex flex-wrap gap-2">
                      {(req.services ?? []).map((svc) => (
                        <span key={svc} className="badge-gray capitalize">
                          {svc.replace(/_/g, ' ')}
                        </span>
                      ))}
                      {req.otherServiceDetails && (
                        <span className="badge-gray">Other: {req.otherServiceDetails}</span>
                      )}
                    </div>
                  </div>
                  {(req.budgetMin != null || req.budgetMax != null) && (
                    <div>
                      <p className="micro-label mb-2">Budget</p>
                      <p className="font-display text-base text-ink">
                        {req.budgetMin != null ? req.budgetMin : '–'} –{' '}
                        {req.budgetMax != null ? req.budgetMax : '–'} {req.currency || ''}
                      </p>
                    </div>
                  )}
                </div>

                {req.notes && (
                  <div className="mt-4 rounded-2xl border border-white/[0.06] bg-navy-800/40 p-3.5">
                    <p className="micro-label mb-1">Additional notes</p>
                    <p className="text-sm italic leading-relaxed text-ink-muted">{req.notes}</p>
                  </div>
                )}

                {req.operatorResponse && (
                  <div className="mt-4 flex items-start gap-3 rounded-2xl border border-white/[0.07] bg-navy-800/40 p-3.5">
                    <User className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle" />
                    <div>
                      <p className="micro-label mb-1">Your response</p>
                      <p className="text-sm text-ink">
                        {req.operatorResponse.decision === 'accepted' ? 'Accepted' : 'Declined'}
                        {req.operatorResponse.message ? ` — ${req.operatorResponse.message}` : ''}
                      </p>
                    </div>
                  </div>
                )}

                {canRespond && (
                  <div className="mt-4 border-t border-white/[0.06] pt-4">
                    {isDeclining ? (
                      <div className="space-y-3">
                        <label htmlFor={`decline-${req.id}`} className="micro-label block">
                          Reason for declining <span className="normal-case tracking-normal">(optional)</span>
                        </label>
                        <textarea
                          id={`decline-${req.id}`}
                          value={declineMessage}
                          onChange={(e) => setDeclineMessage(e.target.value)}
                          rows={2}
                          placeholder="Let the traveler know why this request can't be met…"
                          className="input-field resize-none"
                          autoFocus
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            onClick={() => { setDeclineFor(null); setDeclineMessage(''); }}
                            className="btn-secondary"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => handleRespond(req.id, 'declined', declineMessage)}
                            disabled={busy}
                            className="btn-danger"
                          >
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                            Send decline
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                        <button
                          onClick={() => { setDeclineFor(req.id); setDeclineMessage(''); }}
                          disabled={busy}
                          className="btn-secondary text-danger-400 hover:text-danger-400"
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
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle className="h-4 w-4" />
                          )}
                          Accept request
                          <ArrowRight className="h-4 w-4" />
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
