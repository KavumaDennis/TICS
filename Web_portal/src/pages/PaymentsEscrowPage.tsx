import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Wallet,
  ShieldCheck,
  CheckCircle2,
  RotateCcw,
  Receipt,
  Sparkles,
  ArrowRight,
  CreditCard,
  Smartphone,
} from 'lucide-react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import FilterTabs from '../components/ui/FilterTabs';
import EmptyState from '../components/ui/EmptyState';
import { CardGridSkeleton } from '../components/ui/Skeleton';

interface EscrowPaymentDoc {
  id: string;
  travelRequestId?: string;
  travelerId?: string;
  operatorId?: string;
  amount: number;
  serviceFee?: number;
  totalCharged?: number;
  feeWaived?: boolean;
  currency?: string;
  method?: 'stripe_card' | 'mobile_money_mtn' | 'mobile_money_airtel' | 'flutterwave' | string;
  receiptNumber?: string;
  status: 'escrow_held' | 'released' | 'refunded';
  createdAt?: any;
  releasedAt?: any;
  updatedAt?: any;
}

type PaymentFilter = 'all' | 'escrow_held' | 'released' | 'refunded';

const METHOD_LABELS: Record<string, string> = {
  stripe_card: 'Card (Stripe)',
  mobile_money_mtn: 'MTN MoMo',
  mobile_money_airtel: 'Airtel Money',
  flutterwave: 'Flutterwave',
};

const STATUS_BADGE: Record<string, string> = {
  escrow_held: 'badge-yellow',
  released: 'badge-green',
  refunded: 'badge-red',
};

function toMillis(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatMoney(amount: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: currency === 'UGX' || currency === 'KES' || currency === 'TZS' ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

function formatDate(val: any): string {
  const ms = toMillis(val);
  if (!ms) return '—';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function PaymentsEscrowPage() {
  const { operator } = useAuthStore();
  const [payments, setPayments] = useState<EscrowPaymentDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PaymentFilter>('all');

  useEffect(() => {
    if (!operator?.uid) {
      setLoading(false);
      return;
    }
    const db = getFirebaseFirestore();
    const q = query(collection(db, 'payments'), where('operatorId', '==', operator.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EscrowPaymentDoc, 'id'>) }));
        rows.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        setPayments(rows);
        setError(null);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load escrow payments:', err);
        setError(err?.message || 'Unable to load escrow ledger.');
        setLoading(false);
      },
    );
    return () => unsub();
  }, [operator?.uid]);

  const primaryCurrency = useMemo(
    () => payments[0]?.currency || operator?.priceCurrency || 'USD',
    [payments, operator?.priceCurrency],
  );

  const formatByCurrency = (byCurrency: Record<string, number>, fallbackCurrency: string) => {
    const entries = Object.entries(byCurrency).filter(([, v]) => v > 0);
    if (entries.length === 0) return formatMoney(0, fallbackCurrency);
    return entries.map(([curr, amt]) => formatMoney(amt, curr)).join(' · ');
  };

  const summary = useMemo(() => {
    const heldByCurrency: Record<string, number> = {};
    const releasedByCurrency: Record<string, number> = {};
    const refundedByCurrency: Record<string, number> = {};
    const totalByCurrency: Record<string, number> = {};
    let heldCount = 0;
    let releasedCount = 0;
    let refundedCount = 0;

    payments.forEach((p) => {
      const amt = Number(p.amount) || 0;
      const curr = (p.currency || primaryCurrency || 'USD').toUpperCase();
      if (p.status === 'escrow_held') {
        heldByCurrency[curr] = (heldByCurrency[curr] || 0) + amt;
        totalByCurrency[curr] = (totalByCurrency[curr] || 0) + amt;
        heldCount++;
      } else if (p.status === 'released') {
        releasedByCurrency[curr] = (releasedByCurrency[curr] || 0) + amt;
        totalByCurrency[curr] = (totalByCurrency[curr] || 0) + amt;
        releasedCount++;
      } else if (p.status === 'refunded') {
        refundedByCurrency[curr] = (refundedByCurrency[curr] || 0) + amt;
        refundedCount++;
      }
    });

    return {
      heldLabel: formatByCurrency(heldByCurrency, primaryCurrency),
      releasedLabel: formatByCurrency(releasedByCurrency, primaryCurrency),
      totalLabel: formatByCurrency(totalByCurrency, primaryCurrency),
      refundedLabel: formatByCurrency(refundedByCurrency, primaryCurrency),
      heldCount,
      releasedCount,
      refundedCount,
    };
  }, [payments, primaryCurrency]);

  const visiblePayments = useMemo(() => {
    if (filter === 'all') return payments;
    return payments.filter((p) => p.status === filter);
  }, [payments, filter]);

  const filterOptions = [
    { value: 'all' as const, label: 'All', count: payments.length },
    { value: 'escrow_held' as const, label: 'Held in Escrow', count: summary.heldCount },
    { value: 'released' as const, label: 'Released', count: summary.releasedCount },
    { value: 'refunded' as const, label: 'Refunded', count: summary.refundedCount },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Wallet}
        eyebrow="TICS Escrow & Settlement"
        title="Payments & Escrow Ledger"
        description="Track traveler deposits held in TICS Escrow and completed payouts released upon trip completion."
        actions={
          <Link to="/travel-requests" className="btn-secondary">
            Requests & Bookings
            <ArrowRight className="h-4 w-4" />
          </Link>
        }
      />

      {error && (
        <div className="card border-danger-500/35 bg-danger-500/10 px-4 py-3 text-xs text-danger-300" role="alert">
          {error}
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4" aria-label="Escrow summary">
        <StatCard
          index={0}
          label="Held in Escrow"
          value={summary.heldLabel}
          icon={ShieldCheck}
          tone="warning"
          hint={`${summary.heldCount} active deposit${summary.heldCount === 1 ? '' : 's'}`}
        />
        <StatCard
          index={1}
          label="Released Payouts"
          value={summary.releasedLabel}
          icon={CheckCircle2}
          tone="success"
          hint={`${summary.releasedCount} settled booking${summary.releasedCount === 1 ? '' : 's'}`}
        />
        <StatCard
          index={2}
          label="Gross Volume"
          value={summary.totalLabel}
          icon={Wallet}
          tone="brand"
          hint="Escrow held + released"
        />
        <StatCard
          index={3}
          label="Refunded"
          value={summary.refundedLabel}
          icon={RotateCcw}
          tone="neutral"
          hint={`${summary.refundedCount} refunded record${summary.refundedCount === 1 ? '' : 's'}`}
        />
      </section>

      <FilterTabs
        options={filterOptions}
        value={filter}
        onChange={setFilter}
        label="Filter payments by escrow status"
      />

      {loading ? (
        <CardGridSkeleton count={4} columns="xl:grid-cols-2" />
      ) : visiblePayments.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title={filter === 'all' ? 'No escrow payments yet' : `No ${filter.replace('_', ' ')} payments`}
          description="When travelers fund a quote via TICS Escrow (Flutterwave Cards, MTN MoMo, Airtel Money, or Bank Transfer), verified deposits and payouts appear here automatically."
          action={
            <Link to="/travel-requests" className="btn-primary">
              Review Travel Requests
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {visiblePayments.map((payment) => {
            const isMobileMoney =
              payment.method === 'mobile_money_mtn' || payment.method === 'mobile_money_airtel';
            return (
              <article key={payment.id} className="card flex flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center border border-brand-500/25 bg-brand-600/20 text-brand-300">
                      {isMobileMoney ? <Smartphone className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />}
                    </span>
                    <div>
                      <p className="font-data text-base font-semibold text-ink">
                        {formatMoney(Number(payment.amount) || 0, payment.currency || primaryCurrency)}
                      </p>
                      <p className="text-2xs text-ink-subtle">
                        {METHOD_LABELS[payment.method || ''] || payment.method || 'TICS Escrow'} ·{' '}
                        {payment.receiptNumber || payment.id.slice(0, 10)}
                      </p>
                    </div>
                  </div>
                  <span className={STATUS_BADGE[payment.status] ?? 'badge-gray'}>
                    {payment.status.replace('_', ' ')}
                  </span>
                </div>

                <dl className="grid grid-cols-3 gap-3 border-y border-white/[0.06] py-2.5 text-xs">
                  <div>
                    <dt className="micro-label mb-0.5">Total Charged</dt>
                    <dd className="font-data text-ink">
                      {formatMoney(
                        Number(payment.totalCharged ?? payment.amount) || 0,
                        payment.currency || primaryCurrency,
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="micro-label mb-0.5">Platform Fee</dt>
                    <dd className="flex items-center gap-1 text-ink">
                      {payment.feeWaived ? (
                        <span className="inline-flex items-center gap-1 text-brand-300">
                          <Sparkles className="h-3 w-3" /> Waived
                        </span>
                      ) : (
                        formatMoney(Number(payment.serviceFee) || 0, payment.currency || primaryCurrency)
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="micro-label mb-0.5">
                      {payment.status === 'released' ? 'Released' : 'Created'}
                    </dt>
                    <dd className="truncate text-ink-muted">
                      {formatDate(payment.status === 'released' ? payment.releasedAt || payment.updatedAt : payment.createdAt)}
                    </dd>
                  </div>
                </dl>

                <div className="flex items-center justify-between gap-2 text-2xs text-ink-subtle">
                  <span className="inline-flex items-center gap-1.5 truncate font-data">
                    <Receipt className="h-3.5 w-3.5 text-brand-400" />
                    Request: {payment.travelRequestId || '—'}
                  </span>
                  <Link to="/travel-requests" className="btn-ghost text-xs">
                    View booking
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
