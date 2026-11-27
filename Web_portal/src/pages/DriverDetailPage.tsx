import { useEffect, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Car, User, Phone, Clock, CheckCircle, XCircle,
  MapPin, Star,
} from 'lucide-react';
import { doc, collection, query, where, onSnapshot } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { DriverDoc, AssignmentDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import StatCard from '../components/ui/StatCard';
import SectionHeader from '../components/ui/SectionHeader';
import EmptyState from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';

export default function DriverDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { operator } = useAuthStore();
  const [driver, setDriver] = useState<(DriverDoc & { id: string }) | null>(null);
  const [assignments, setAssignments] = useState<(AssignmentDoc & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!id || !operator?.uid) return;
    const db = getFirebaseFirestore();
    const unsubDriver = onSnapshot(doc(db, 'drivers', id), (snap) => {
      if (snap.exists()) {
        const data = snap.data() as DriverDoc;
        // Enforce tenant ownership: deny viewing another operator's driver
        if (operator.role === 'admin' || data.operatorId === operator.uid) {
          setDriver({ id: snap.id, ...data });
        } else {
          setDriver(null);
        }
      } else { setDriver(null); }
      setLoading(false);
    }, () => {
      setDriver(null);
      setLoading(false);
    });
    // Strict operator scoping on assignments
    const unsubAssign = onSnapshot(
      query(collection(db, 'assignments'), where('operatorId', '==', operator.uid)),
      (snap) => {
        setAssignments(snap.docs.map(d => ({ id: d.id, ...d.data() } as AssignmentDoc & { id: string })));
      },
      () => {},
    );
    return () => { unsubDriver(); unsubAssign(); };
  }, [id, operator?.uid, operator?.role]);

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading driver">
        <Skeleton className="h-4 w-16" />
        <div className="space-y-3">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (!driver) {
    return (
      <div className="space-y-6">
        <button onClick={() => navigate(-1)} className="inline-flex items-center gap-2 text-sm text-ink-muted transition-colors hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
        <EmptyState
          icon={Car}
          title="Driver not found"
          description="This driver may have been removed or the link is no longer valid."
          action={<Link to="/drivers" className="btn-primary">Back to drivers</Link>}
        />
      </div>
    );
  }

  const driverAssignments = assignments.filter(
    (a) =>
      (a as any).driverId === driver.id ||
      (a.driverName === driver.name && a.driverPhone === driver.phone),
  );
  const completedRides = driverAssignments.filter(a => a.status === 'completed').length;
  const activeRides = driverAssignments.filter(a => a.status !== 'completed' && a.status !== 'cancelled');
  const totalRides = driverAssignments.length;
  const completionRate = totalRides > 0 ? Math.round((completedRides / totalRides) * 100) : 0;

  return (
    <div className="space-y-6">
      <button onClick={() => navigate(-1)} className="inline-flex items-center gap-2 text-sm text-ink-muted transition-colors hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Back
      </button>

      <PageHeader
        icon={User}
        eyebrow="Driver profile"
        title={driver.name}
        description={`${driver.vehicle}${driver.plateNumber ? ` · ${driver.plateNumber}` : ''}`}
        actions={
          <>
            <span className={driver.active ? 'badge-green' : 'badge-gray'}>
              {driver.active ? 'Active' : 'Inactive'}
            </span>
            <Link to="/drivers" className="btn-secondary">
              <Car className="h-4 w-4" /> All drivers
            </Link>
          </>
        }
      />

      <section className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Total rides" value={totalRides} icon={Car} tone="brand" />
        <StatCard label="Completed" value={completedRides} icon={CheckCircle} tone="success" />
        <StatCard label="Active rides" value={activeRides.length} icon={Clock} tone="warning" />
        <StatCard label="Completion rate" value={`${completionRate}%`} icon={Star} tone="accent" />
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="card">
          <SectionHeader title="Performance" caption={`${completedRides} of ${totalRides} rides completed`} />
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-brand-500 to-success-500 transition-all duration-500"
              style={{ width: `${completionRate}%` }}
            />
          </div>
          <div className="mt-2 flex justify-between font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">
            <span>Completion</span>
            <span>{completionRate}%</span>
          </div>
        </div>

        <div className="card">
          <SectionHeader title="Details" />
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
              <dt className="micro-label mb-1">Phone</dt>
              <dd className="flex items-center gap-1.5 text-sm text-ink">
                <Phone className="h-3.5 w-3.5 text-ink-subtle" />
                {driver.phone}
              </dd>
            </div>
            <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
              <dt className="micro-label mb-1">Vehicle</dt>
              <dd className="truncate text-sm text-ink">{driver.vehicle}</dd>
            </div>
            <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
              <dt className="micro-label mb-1">Plate number</dt>
              <dd className="font-display text-sm tracking-wider text-ink">{driver.plateNumber}</dd>
            </div>
            <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
              <dt className="micro-label mb-1">Availability</dt>
              <dd className="text-sm text-ink">{driver.active ? 'Active and available' : 'Inactive'}</dd>
            </div>
          </dl>
        </div>
      </section>

      <section>
        <SectionHeader title="Ride history" caption={`${totalRides} record${totalRides === 1 ? '' : 's'}`} />
        {driverAssignments.length === 0 ? (
          <EmptyState icon={Car} title="No ride history" description="Rides assigned to this driver will be listed here." />
        ) : (
          <div className="card divide-y divide-white/[0.05] p-0">
            {driverAssignments.slice().reverse().map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/[0.08] ${
                    a.status === 'completed'
                      ? 'bg-success-500/10 text-success-400'
                      : a.status === 'cancelled'
                        ? 'bg-danger-500/10 text-danger-400'
                        : 'bg-brand-500/10 text-brand-300'
                  }`}>
                    {a.status === 'completed' ? (
                      <CheckCircle className="h-4 w-4" />
                    ) : a.status === 'cancelled' ? (
                      <XCircle className="h-4 w-4" />
                    ) : (
                      <Clock className="h-4 w-4" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{a.travelerName || 'Traveler'}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-ink-subtle">
                      <MapPin className="h-3 w-3 shrink-0" />
                      {a.pickupLocation || 'Pickup not recorded'}
                      {a.eta ? ` · ETA ${new Date(a.eta).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
                    </p>
                  </div>
                </div>
                <span className={`shrink-0 ${
                  a.status === 'completed'
                    ? 'badge-green'
                    : a.status === 'cancelled'
                      ? 'badge-red'
                      : a.status === 'assigned'
                        ? 'badge-blue'
                        : 'badge-yellow'
                }`}>
                  {a.status.replace(/_/g, ' ')}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
