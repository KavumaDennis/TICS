import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle,
  CheckCheck,
  Clock,
  ExternalLink,
  Layers,
  Mail,
  MapPin,
  Send,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { draftOperatorProposal } from '../lib/operatorCopilot';
import { useAuthStore } from '../store/authStore';
import type { TravelRequest } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import FilterTabs from '../components/ui/FilterTabs';
import Modal from '../components/ui/Modal';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { AnimatedNumber, SegmentedMeter } from '../components/ui/MotionPrimitives';

const STATUS_BADGE: Record<string, string> = {
  pending: 'badge-yellow',
  accepted: 'badge-blue',
  confirmed: 'badge-green',
  completed: 'badge-purple',
  declined: 'badge-red',
  cancelled: 'badge-gray',
};

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'pending', label: 'Pending' },
  { key: 'accepted', label: 'Proposals' },
  { key: 'confirmed', label: 'Bookings' },
  { key: 'completed', label: 'Completed' },
  { key: 'declined', label: 'Declined' },
  { key: 'cancelled', label: 'Cancelled' },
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
  const [proposalTarget, setProposalTarget] = useState<TravelRequest | null>(null);
  const [proposalMessage, setProposalMessage] = useState('');
  const [proposalPrice, setProposalPrice] = useState('');
  const [proposalCurrency, setProposalCurrency] = useState('');
  const [proposalTimeline, setProposalTimeline] = useState('');
  const [proposalBasis, setProposalBasis] = useState<string | null>(null);
  const [completeTarget, setCompleteTarget] = useState<TravelRequest | null>(null);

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

  const writeNotification = (
    requestId: string,
    travelerId: string,
    suffix: string,
    title: string,
    message: string,
    data: Record<string, string>
  ) => {
    const db = getFirebaseFirestore();
    // Deterministic id: retries overwrite instead of duplicating notifications.
    return setDoc(doc(db, 'notifications', `travel_request_${requestId}_${suffix}`), {
      userId: travelerId,
      userType: 'traveler',
      type: suffix === 'completed' ? 'travel_request_completed' : 'travel_request_response',
      title,
      message,
      data: { requestId, operatorName: operator?.name || '', ...data },
      read: false,
      createdAt: serverTimestamp(),
    }).catch(() => {});
  };

  const handleRespond = async (
    requestId: string,
    decision: 'accepted' | 'declined',
    proposal?: { message?: string; price?: number | null; currency?: string | null; timeline?: string | null }
  ) => {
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
          message: proposal?.message?.trim() || null,
          proposedPrice: proposal?.price ?? null,
          currency: proposal?.currency || null,
          timeline: proposal?.timeline?.trim() || null,
          respondedAt: serverTimestamp(),
        },
        updatedAt: serverTimestamp(),
      });

      await writeNotification(
        requestId,
        current.travelerId,
        decision,
        decision === 'accepted' ? 'Proposal Received' : 'Request Declined',
        decision === 'accepted'
          ? `${operator.name || 'Your operator'} sent a proposal for your request. Review the quote and confirm your booking.`
          : `${operator.name || 'Your operator'} declined your request. You can try another operator.`,
        { decision }
      );

      toast({
        title: decision === 'accepted' ? 'Proposal sent' : 'Request declined',
        description: `${current.travelerName || 'The traveler'} has been notified.`,
        tone: 'success',
      });
      setDeclineTarget(null);
      setDeclineMessage('');
      setProposalTarget(null);
      setProposalMessage('');
      setProposalPrice('');
      setProposalCurrency('');
      setProposalTimeline('');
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

  const handleComplete = async (request: TravelRequest) => {
    if (!operator) return;
    if (request.status !== 'confirmed') {
      toast({
        title: 'Booking not confirmed',
        description: 'Only confirmed bookings can be marked as completed.',
        tone: 'danger',
      });
      return;
    }
    setResponding((prev) => ({ ...prev, [request.id]: true }));
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'travelRequests', request.id), {
        status: 'completed',
        completedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeNotification(
        request.id,
        request.travelerId,
        'completed',
        'Service Completed',
        `${operator.name || 'Your operator'} marked your ${request.destination} booking as completed. Thank you for travelling with TICS.`,
        {}
      );
      toast({
        title: 'Service completed',
        description: `${request.travelerName || 'The traveler'} has been notified.`,
        tone: 'success',
      });
      setCompleteTarget(null);
    } catch (err: any) {
      setError(err.message || 'Failed to complete booking.');
      toast({ title: 'Could not complete booking', description: err.message || 'Please try again.', tone: 'danger' });
    } finally {
      setResponding((prev) => { const next = { ...prev }; delete next[request.id]; return next; });
    }
  };

  const openProposal = (request: TravelRequest) => {
    setProposalTarget(request);
    setProposalMessage('');
    setProposalPrice('');
    setProposalCurrency(request.currency || operator?.priceCurrency || 'USD');
    setProposalTimeline('');
    setProposalBasis(null);
  };

  const handleDraftWithCopilot = () => {
    if (!proposalTarget || !operator) return;
    const draft = draftOperatorProposal(proposalTarget, operator);
    setProposalPrice(draft.price != null ? String(draft.price) : '');
    setProposalCurrency(draft.currency);
    setProposalTimeline(draft.timeline);
    setProposalMessage(draft.message);
    setProposalBasis(draft.pricingBasis);
  };

  const submitProposal = () => {
    if (!proposalTarget) return;
    const trimmedPrice = proposalPrice.trim();
    const parsedPrice = trimmedPrice === '' ? null : Number(trimmedPrice);
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      toast({ title: 'Invalid price', description: 'Enter a positive number or leave it empty.', tone: 'danger' });
      return;
    }
    handleRespond(proposalTarget.id, 'accepted', {
      message: proposalMessage,
      price: parsedPrice,
      currency: proposalCurrency || proposalTarget.currency || null,
      timeline: proposalTimeline,
    });
  };

  const counts = useMemo(() => {
    const base: Record<FilterKey, number> = {
      all: requests.length,
      pending: 0,
      accepted: 0,
      confirmed: 0,
      completed: 0,
      declined: 0,
      cancelled: 0,
    };
    for (const req of requests) {
      if (req.status in base) base[req.status as FilterKey]++;
    }
    return base;
  }, [requests]);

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
        title="Requests & Bookings"
        description="Standalone service requests and trip-linked briefs. Send a proposal, then manage the booking through completion."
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

      {requests.length > 0 && (
        <SegmentedMeter
          eyebrow="Request pipeline"
          headline={
            <>
              <AnimatedNumber value={counts.pending} className="font-data text-warning-400" /> awaiting proposal
            </>
          }
          activeSegmentId={filter === 'all' ? null : filter}
          segments={[
            { id: 'pending', label: 'Pending', count: counts.pending, color: 'bg-warning-400', onClick: () => setFilter('pending') },
            { id: 'accepted', label: 'Proposals', count: counts.accepted, color: 'bg-brand-400', onClick: () => setFilter('accepted') },
            { id: 'confirmed', label: 'Bookings', count: counts.confirmed, color: 'bg-success-400', onClick: () => setFilter('confirmed') },
            { id: 'completed', label: 'Completed', count: counts.completed, color: 'bg-accent-400', onClick: () => setFilter('completed') },
            { id: 'declined', label: 'Declined', count: counts.declined + counts.cancelled, color: 'bg-white/25', onClick: () => setFilter('declined') },
          ]}
          actionLabel={filter === 'pending' ? 'Show all' : 'Review pending first'}
          onAction={() => setFilter(filter === 'pending' ? 'all' : 'pending')}
        />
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
          title={requests.length === 0 ? 'No requests yet' : 'Nothing in this filter'}
          description={
            requests.length === 0
              ? 'When a traveler requests a service or a trip, it will land here with all the details needed to respond.'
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
          {visibleRequests.map((req, cardIndex) => {
            const canRespond = req.status === 'pending';
            const canComplete = req.status === 'confirmed';
            const busy = responding[req.id];
            const response = req.operatorResponse;

            return (
              <article
                key={req.id}
                style={{ animationDelay: `${Math.min(cardIndex, 10) * 40}ms` }}
                className="card-hover flex flex-col p-4 animate-cascade-in"
              >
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

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="badge-gray inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {req.departureDate}
                    {req.returnDate ? ` → ${req.returnDate}` : ''}
                  </span>
                  {req.tripId ? (
                    <Link
                      to={`/travelers/${req.tripId}`}
                      className="badge-blue inline-flex items-center gap-1 hover:underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Trip context
                    </Link>
                  ) : (
                    <span className="badge-purple inline-flex items-center gap-1">
                      <Layers className="h-3 w-3" />
                      Standalone service
                    </span>
                  )}
                </div>

                <dl className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-white/[0.06] pt-3.5 sm:grid-cols-3">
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
                  <Fact label="Services">
                    {(req.services ?? []).length > 0
                      ? (req.services ?? []).map((svc) => svc.replace(/_/g, ' ')).join(', ')
                      : '—'}
                  </Fact>
                </dl>

                {req.otherServiceDetails && (
                  <p className="mt-2 text-xs text-ink-subtle">Other: {req.otherServiceDetails}</p>
                )}

                {req.notes && (
                  <p className="mt-3 border-l-2 border-white/10 pl-3 text-xs italic leading-relaxed text-ink-subtle">
                    “{req.notes}”
                  </p>
                )}

                {response && (
                  <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-navy-900/40 p-3">
                    <User className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                    <div className="min-w-0">
                      <p className="micro-label mb-1">
                        {response.decision === 'accepted' ? 'Your proposal' : 'Your decline'}
                      </p>
                      <p className="text-[13px] text-ink">
                        {response.decision === 'accepted' ? 'Proposal sent' : 'Declined'}
                        {response.proposedPrice != null
                          ? ` — ${response.currency || req.currency || ''} ${response.proposedPrice}`.trimEnd()
                          : ''}
                      </p>
                      {response.timeline && (
                        <p className="mt-1 text-xs text-ink-subtle">Timeline: {response.timeline}</p>
                      )}
                      {response.message && (
                        <p className="mt-1 text-[13px] text-ink-muted">{response.message}</p>
                      )}
                    </div>
                  </div>
                )}

                {req.status === 'accepted' && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-subtle">
                    <Clock className="h-3.5 w-3.5" />
                    Waiting for the traveler to confirm this proposal.
                  </p>
                )}

                {req.status === 'completed' && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-subtle">
                    <CheckCheck className="h-3.5 w-3.5" />
                    Service delivered.
                  </p>
                )}

                {(canRespond || canComplete) && (
                  <div className="mt-auto flex flex-col gap-2 border-t border-white/[0.06] pt-3.5 sm:flex-row sm:justify-end">
                    {canRespond && (
                      <>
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
                        <button onClick={() => openProposal(req)} disabled={busy} className="btn-primary">
                          <Send className="h-4 w-4" />
                          Send proposal
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </>
                    )}
                    {canComplete && (
                      <button
                        onClick={() => setCompleteTarget(req)}
                        disabled={busy}
                        className="btn-primary"
                      >
                        {busy ? (
                          <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                        ) : (
                          <CheckCircle className="h-4 w-4" />
                        )}
                        Mark service completed
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Proposal */}
      <Modal
        open={!!proposalTarget}
        onClose={() => {
          if (!proposalTarget || !responding[proposalTarget.id]) setProposalTarget(null);
        }}
        title="Send a proposal"
        description={
          proposalTarget
            ? `Quote ${proposalTarget.travelerName || 'the traveler'} for ${proposalTarget.destination}. They confirm the booking from the TICS app.`
            : undefined
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setProposalTarget(null)}
              disabled={!!proposalTarget && !!responding[proposalTarget.id]}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submitProposal}
              disabled={!proposalTarget || !!responding[proposalTarget.id]}
              className="btn-primary"
            >
              {proposalTarget && responding[proposalTarget.id] ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              Send proposal
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[0.08] px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-medium text-brand-200">Operator AI Copilot</p>
              <p className="text-[11px] text-ink-subtle">
                {proposalBasis || 'Auto-draft a tailored quote from your rate card and this traveler’s trip.'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleDraftWithCopilot}
              className="btn-secondary shrink-0 px-3 py-1.5 text-xs"
            >
              <Sparkles className="h-3.5 w-3.5 text-brand-300" />
              Draft quote
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="proposal-price" className="field-label">
                Price <span className="font-normal text-ink-subtle">(optional)</span>
              </label>
              <input
                id="proposal-price"
                type="number"
                min={0}
                value={proposalPrice}
                onChange={(e) => setProposalPrice(e.target.value)}
                placeholder="1200"
                className="input-field"
                autoFocus
              />
            </div>
            <div>
              <label htmlFor="proposal-currency" className="field-label">
                Currency
              </label>
              <input
                id="proposal-currency"
                value={proposalCurrency}
                onChange={(e) => setProposalCurrency(e.target.value.toUpperCase())}
                placeholder={proposalTarget?.currency || 'USD'}
                maxLength={4}
                className="input-field"
              />
            </div>
          </div>
          <div>
            <label htmlFor="proposal-timeline" className="field-label">
              Timeline <span className="font-normal text-ink-subtle">(optional)</span>
            </label>
            <input
              id="proposal-timeline"
              value={proposalTimeline}
              onChange={(e) => setProposalTimeline(e.target.value)}
              placeholder="e.g. Pickup at 08:00, full-day safari"
              className="input-field"
            />
          </div>
          <div>
            <label htmlFor="proposal-message" className="field-label">
              Message <span className="font-normal text-ink-subtle">(optional)</span>
            </label>
            <textarea
              id="proposal-message"
              value={proposalMessage}
              onChange={(e) => setProposalMessage(e.target.value)}
              rows={3}
              placeholder="What is included, what you need from the traveler…"
              className="input-field resize-none"
            />
          </div>
        </div>
      </Modal>

      {/* Decline */}
      <Modal
        open={!!declineTarget}
        onClose={() => {
          if (!declineTarget || !responding[declineTarget.id]) setDeclineTarget(null);
        }}
        title="Decline this request?"
        description={
          declineTarget
            ? `This notifies ${declineTarget.travelerName || 'the traveler'} that you can't take the ${declineTarget.destination} request.`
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
              onClick={() => declineTarget && handleRespond(declineTarget.id, 'declined', { message: declineMessage })}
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

      {/* Complete */}
      <Modal
        open={!!completeTarget}
        onClose={() => {
          if (!completeTarget || !responding[completeTarget.id]) setCompleteTarget(null);
        }}
        title="Mark service as completed?"
        description={
          completeTarget
            ? `Confirm that the ${completeTarget.destination} booking for ${completeTarget.travelerName || 'the traveler'} has been delivered.`
            : undefined
        }
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setCompleteTarget(null)} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => completeTarget && handleComplete(completeTarget)}
              disabled={!completeTarget || !!responding[completeTarget.id]}
              className="btn-primary"
            >
              {completeTarget && responding[completeTarget.id] ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <CheckCircle className="h-4 w-4" />
              )}
              Mark completed
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">
          This closes the booking. The traveler is notified and can review the service.
        </p>
      </Modal>
    </div>
  );
}
