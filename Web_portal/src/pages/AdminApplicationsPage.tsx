import { useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Globe,
  Building2,
  Mail,
  Phone,
  Clock,
  Briefcase,
} from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseFirestore, getFirebaseFunctions } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import FilterTabs from '../components/ui/FilterTabs';
import SearchField from '../components/ui/SearchField';
import EmptyState from '../components/ui/EmptyState';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { OPERATOR_SERVICES } from '../lib/operatorCatalog';

const SERVICE_LABEL_MAP: Record<string, string> = Object.fromEntries(
  OPERATOR_SERVICES.map((s) => [s.key, s.label]),
);

interface OperatorApplicationDoc {
  id: string;
  uid?: string;
  name?: string;
  email?: string;
  lodgeName?: string;
  country?: string;
  operatingCountries?: string[];
  services?: string[];
  phone?: string;
  status?: 'pending' | 'approved' | 'rejected';
  createdAt?: any;
  reviewedAt?: any;
}

type AppFilter = 'pending' | 'approved' | 'rejected' | 'all';

function toMillis(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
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

const STATUS_BADGE: Record<string, string> = {
  pending: 'badge-yellow',
  approved: 'badge-green',
  rejected: 'badge-red',
};

export default function AdminApplicationsPage() {
  const { operator } = useAuthStore();
  const { toast } = useToast();
  const [applications, setApplications] = useState<OperatorApplicationDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<AppFilter>('pending');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const isAdmin = operator?.role === 'admin';

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    const db = getFirebaseFirestore();
    const unsub = onSnapshot(
      collection(db, 'operatorApplications'),
      (snap) => {
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<OperatorApplicationDoc, 'id'>),
        }));
        rows.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        setApplications(rows);
        setError(null);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load operator applications:', err);
        setError(err?.message || 'Unable to load operator applications.');
        setLoading(false);
      },
    );
    return () => unsub();
  }, [isAdmin]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    applications.forEach((a) => {
      const s = a.status || 'pending';
      if (s === 'pending') pending++;
      else if (s === 'approved') approved++;
      else if (s === 'rejected') rejected++;
    });
    return { pending, approved, rejected, all: applications.length };
  }, [applications]);

  const visibleApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applications.filter((a) => {
      const s = a.status || 'pending';
      if (filter !== 'all' && s !== filter) return false;
      if (!q) return true;
      return (
        (a.name || '').toLowerCase().includes(q) ||
        (a.lodgeName || '').toLowerCase().includes(q) ||
        (a.email || '').toLowerCase().includes(q) ||
        (a.country || '').toLowerCase().includes(q)
      );
    });
  }, [applications, filter, search]);

  if (!isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  const handleDecision = async (app: OperatorApplicationDoc, decision: 'approved' | 'rejected') => {
    const applicantId = app.uid || app.id;
    setBusyId(app.id);
    try {
      const fn = httpsCallable<
        { applicantId: string; decision: 'approved' | 'rejected' },
        { ok: boolean; status: string }
      >(getFirebaseFunctions(), 'approveOperatorApplication');
      await fn({ applicantId, decision });
      toast({
        title: decision === 'approved' ? 'Operator approved' : 'Application rejected',
        description:
          decision === 'approved'
            ? `${app.lodgeName || app.name || app.email} now has verified operator access and Auth claims.`
            : `${app.lodgeName || app.name || app.email} was marked rejected.`,
        tone: decision === 'approved' ? 'success' : 'info',
      });
    } catch (err: any) {
      toast({
        title: 'Decision failed',
        description: err?.message || 'Could not process operator application.',
        tone: 'danger',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ShieldCheck}
        eyebrow="Platform Administration"
        title="Operator Approval Queue"
        description="Review, verify, and grant Auth Custom Claims to tour operators, lodges, and airport transfer partners."
      />

      {error && (
        <div className="card border-danger-500/35 bg-danger-500/10 px-4 py-3 text-xs text-danger-300" role="alert">
          {error}
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard index={0} label="Pending Review" value={counts.pending} icon={Clock} tone="warning" hint="Awaiting approval" />
        <StatCard index={1} label="Approved Operators" value={counts.approved} icon={CheckCircle2} tone="success" hint="Active on TICS" />
        <StatCard index={2} label="Rejected" value={counts.rejected} icon={XCircle} tone="danger" hint="Declined applications" />
        <StatCard index={3} label="Total Applications" value={counts.all} icon={Building2} tone="brand" hint="All-time submissions" />
      </section>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterTabs
          options={[
            { value: 'pending' as const, label: 'Pending', count: counts.pending },
            { value: 'approved' as const, label: 'Approved', count: counts.approved },
            { value: 'rejected' as const, label: 'Rejected', count: counts.rejected },
            { value: 'all' as const, label: 'All', count: counts.all },
          ]}
          value={filter}
          onChange={setFilter}
          label="Filter applications by status"
        />
        <div className="w-full sm:w-72">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search lodge, contact, country..."
          />
        </div>
      </div>

      {loading ? (
        <CardGridSkeleton count={4} columns="xl:grid-cols-2" />
      ) : visibleApps.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title={filter === 'pending' ? 'Approval queue is clear' : 'No matching applications'}
          description="New operator onboarding requests submitted via the registration portal appear here in real time."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {visibleApps.map((app) => {
            const status = app.status || 'pending';
            const services = Array.isArray(app.services) ? app.services : [];
            const countries = Array.isArray(app.operatingCountries) && app.operatingCountries.length > 0
              ? app.operatingCountries
              : app.country
                ? [app.country]
                : [];
            return (
              <article key={app.id} className="card flex flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate font-sharetech text-base text-ink">
                      {app.lodgeName || app.name || 'Unnamed Operator'}
                    </h2>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      Contact: {app.name || '—'} · Submitted {formatDate(app.createdAt)}
                    </p>
                  </div>
                  <span className={STATUS_BADGE[status] ?? 'badge-gray'}>{status}</span>
                </div>

                <div className="grid grid-cols-1 gap-2 border-y border-white/[0.06] py-2.5 text-xs text-ink-muted sm:grid-cols-2">
                  <p className="flex items-center gap-1.5 truncate">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-brand-400" />
                    <span className="truncate">{app.email || '—'}</span>
                  </p>
                  <p className="flex items-center gap-1.5 truncate">
                    <Globe className="h-3.5 w-3.5 shrink-0 text-brand-400" />
                    <span className="truncate">{countries.join(', ') || 'No country listed'}</span>
                  </p>
                  {app.phone && (
                    <p className="flex items-center gap-1.5 truncate">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-brand-400" />
                      <span>{app.phone}</span>
                    </p>
                  )}
                </div>

                {services.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Briefcase className="h-3.5 w-3.5 text-ink-subtle" />
                    {services.map((svc) => (
                      <span
                        key={svc}
                        className="border border-white/10 bg-white/[0.04] px-2 py-0.5 text-2xs text-ink-muted"
                      >
                        {SERVICE_LABEL_MAP[svc] || svc.replace(/_/g, ' ')}
                      </span>
                    ))}
                  </div>
                )}

                {status === 'pending' && (
                  <div className="mt-auto flex items-center justify-end gap-2 border-t border-white/[0.06] pt-3">
                    <button
                      type="button"
                      disabled={busyId === app.id}
                      onClick={() => handleDecision(app, 'rejected')}
                      className="btn-secondary text-xs text-danger-300 hover:border-danger-500/40"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Reject
                    </button>
                    <button
                      type="button"
                      disabled={busyId === app.id}
                      onClick={() => handleDecision(app, 'approved')}
                      className="btn-primary text-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {busyId === app.id ? 'Processing…' : 'Approve & Grant Claims'}
                    </button>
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
