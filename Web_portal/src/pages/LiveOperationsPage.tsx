import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Radio,
  Users,
  Car,
  Clock,
  MapPin,
  ChevronRight,
  Loader2,
  CheckCircle,
  Navigation,
  ArrowRight,
} from 'lucide-react';
import { collection, query, where, onSnapshot, orderBy, doc, updateDoc } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import type { AssignmentDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

function formatETA(iso: string): string {
  try {
    const d = new Date(iso);
    const now = new Date();
    const diff = d.getTime() - now.getTime();
    const mins = Math.round(diff / 60000);
    if (mins <= 0) return 'Now';
    if (mins < 60) return `${mins} min`;
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  } catch {
    return iso;
  }
}

function getStatusBadge(status: string): string {
  switch (status) {
    case 'assigned': return 'badge-blue';
    case 'ride_started':
    case 'in_progress':
    case 'en_route': return 'badge-yellow';
    case 'driver_arrived':
    case 'arrived': return 'badge-green';
    case 'near_destination': return 'badge-yellow';
    case 'completed': return 'badge-gray';
    case 'cancelled': return 'badge-red';
    default: return 'badge-gray';
  }
}

const ACTIVE_STATUSES = ['assigned', 'en_route', 'arrived', 'ride_started', 'driver_arrived', 'near_destination', 'in_progress'];

export default function LiveOperationsPage() {
  const [assignments, setAssignments] = useState<(AssignmentDoc & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('active');

  useEffect(() => {
    const db = getFirebaseFirestore();
    // The mobile app uses ride_started / driver_arrived / near_destination statuses;
    // the web portal uses en_route / arrived. Both write to the same assignments
    // collection, so the active filter must include all variants.
    const activeStatuses = filter === 'active' ? ACTIVE_STATUSES : [filter];
    const q = query(
      collection(db, 'assignments'),
      where('status', 'in', activeStatuses),
      orderBy('assignedAt', 'desc')
    );

    const unsub = onSnapshot(q, (snap) => {
      setAssignments(snap.docs.map(d => ({ ...d.data() as AssignmentDoc, id: d.id })));
      setLoading(false);
    }, (err) => {
      console.error('Failed to load assignments:', err);
      setLoading(false);
    });

    return () => unsub();
  }, [filter]);

  const updateStatus = async (id: string, status: AssignmentDoc['status']) => {
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'assignments', id), { status });
    } catch (err) {
      console.error('Failed to update status:', err);
    }
  };

  const filters = [
    { value: 'active', label: 'Active' },
    { value: 'assigned', label: 'Assigned' },
    { value: 'en_route', label: 'En Route' },
    { value: 'arrived', label: 'Arrived' },
    { value: 'completed', label: 'Completed' },
  ];

  const filterLabel = filter === 'active' ? 'active pickup' : `${filter.replace('_', ' ')} pickup`;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Radio}
        eyebrow="Dispatch board"
        title="Live Operations"
        description={
          assignments.length === 1 && !loading
            ? `1 ${filterLabel} in progress`
            : `${assignments.length} ${filterLabel}${assignments.length === 1 ? '' : 's'}`
        }
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success-500/25 bg-success-500/10 px-2.5 py-1 font-display text-[10px] uppercase tracking-[0.12em] text-success-400">
              <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-success-400" />
              Live
            </span>
            <Link to="/live-map" className="btn-secondary">
              <MapPin className="h-4 w-4" />
              Open map
            </Link>
          </>
        }
      />

      {/* Filter chips */}
      <div className="flex flex-wrap gap-2">
        {filters.map((f) => {
          const active = filter === f.value;
          return (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              aria-pressed={active}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                active
                  ? 'border-brand-500/40 bg-brand-500/15 text-brand-300'
                  : 'border-white/10 bg-white/5 text-ink-muted hover:border-white/20 hover:text-ink'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* Assignments */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
        </div>
      ) : assignments.length === 0 ? (
        <EmptyState
          icon={Radio}
          title={`No ${filter} pickups`}
          description="Assignments will appear here as soon as a driver is dispatched."
          action={
            <Link to="/dashboard" className="btn-secondary">
              View today's arrivals
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {assignments.map((assignment) => {
            const arrived = assignment.status === 'arrived' || assignment.status === 'driver_arrived';
            const enRoute = ['en_route', 'ride_started', 'near_destination', 'in_progress'].includes(assignment.status);
            return (
              <article key={assignment.id} className="card flex flex-col">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${
                        arrived
                          ? 'border-success-500/25 bg-success-500/10 text-success-400'
                          : enRoute
                            ? 'border-warning-500/25 bg-warning-500/10 text-warning-400'
                            : 'border-brand-500/25 bg-brand-500/10 text-brand-300'
                      }`}
                    >
                      {arrived ? <CheckCircle className="h-5 w-5" /> : enRoute ? <Navigation className="h-5 w-5" /> : <Car className="h-5 w-5" />}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-semibold text-ink">{assignment.travelerName || 'Traveler'}</h2>
                      <p className="mt-0.5 truncate text-xs text-ink-subtle">
                        {assignment.driverName || 'Unassigned'}
                        {assignment.vehicle ? ` · ${assignment.vehicle}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className={`${getStatusBadge(assignment.status)} shrink-0`}>
                    {assignment.status.replace(/_/g, ' ')}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-4">
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                    <p className="micro-label mb-1">Driver</p>
                    <p className="flex items-center gap-1.5 truncate text-sm text-ink">
                      <Users className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      {assignment.driverName || '—'}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                    <p className="micro-label mb-1">Vehicle</p>
                    <p className="truncate text-sm text-ink">
                      {assignment.vehicle || '—'}
                      {assignment.plateNumber ? ` (${assignment.plateNumber})` : ''}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                    <p className="micro-label mb-1">ETA</p>
                    <p className="flex items-center gap-1.5 truncate text-sm text-ink">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      {assignment.eta ? formatETA(assignment.eta) : '—'}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3">
                    <p className="micro-label mb-1">Pickup</p>
                    <p className="flex items-center gap-1.5 truncate text-sm text-ink">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      {assignment.pickupLocation || '—'}
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.06] pt-4">
                  {assignment.status === 'assigned' && (
                    <button
                      onClick={() => assignment.id && updateStatus(assignment.id, 'en_route')}
                      className="btn-secondary px-3.5 py-2 text-xs"
                    >
                      Mark en route
                    </button>
                  )}
                  {assignment.status === 'en_route' && (
                    <button
                      onClick={() => assignment.id && updateStatus(assignment.id, 'arrived')}
                      className="btn-secondary px-3.5 py-2 text-xs"
                    >
                      Mark arrived
                    </button>
                  )}
                  {assignment.status === 'arrived' && (
                    <button
                      onClick={() => assignment.id && updateStatus(assignment.id, 'completed')}
                      className="btn-primary px-3.5 py-2 text-xs"
                    >
                      <CheckCircle className="h-3.5 w-3.5" />
                      Complete
                    </button>
                  )}
                  {assignment.travelerId && (
                    <Link
                      to={`/travelers/${assignment.travelerId}`}
                      aria-label="Open traveler"
                      className="rounded-full border border-white/10 bg-white/5 p-2 text-ink-muted transition-colors hover:text-ink"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
