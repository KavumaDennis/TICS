import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import {
  Radio,
  Clock,
  MapPin,
  ChevronRight,
  CheckCircle,
  Navigation,
  ArrowRight,
  Car,
} from 'lucide-react';
import { collection, query, where, onSnapshot, orderBy, doc, updateDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseFirestore, getFirebaseFunctions } from '../lib/firebase';
import {
  ACTIVE_ASSIGNMENT_STATUSES,
  formatAssignmentDestination,
  normalizeAssignmentStatus,
  type CanonicalAssignmentStatus,
} from '../lib/assignmentUtils';
import { useAuthStore } from '../store/authStore';
import type { AssignmentDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import FilterTabs from '../components/ui/FilterTabs';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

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
  switch (normalizeAssignmentStatus(status)) {
    case 'assigned': return 'badge-blue';
    case 'driver_en_route':
    case 'in_progress':
    case 'near_destination': return 'badge-yellow';
    case 'driver_arrived': return 'badge-green';
    case 'completed': return 'badge-gray';
    case 'cancelled': return 'badge-red';
    default: return 'badge-gray';
  }
}

const ACTIVE_STATUSES = ACTIVE_ASSIGNMENT_STATUSES;

const FILTERS = [
  { value: 'active', label: 'Active' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'en_route', label: 'En route' },
  { value: 'arrived', label: 'Arrived' },
  { value: 'completed', label: 'Completed' },
];

function stepIndex(status: string): number {
  switch (normalizeAssignmentStatus(status)) {
    case 'assigned': return 1;
    case 'driver_en_route':
    case 'in_progress': return 2;
    case 'driver_arrived':
    case 'near_destination': return 3;
    case 'completed': return 4;
    default: return 0;
  }
}

export default function LiveOperationsPage() {
  const { toast } = useToast();
  const { operator } = useAuthStore();
  const [assignments, setAssignments] = useState<(AssignmentDoc & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('active');

  useEffect(() => {
    if (!operator?.uid) {
      setLoading(false);
      return;
    }
    const db = getFirebaseFirestore();
    // Map each filter tab to both portal and mobile status equivalents
    const statusBuckets: Record<string, string[]> = {
      active: ACTIVE_STATUSES,
      assigned: ['assigned'],
      en_route: ['en_route', 'driver_en_route', 'ride_started', 'in_progress'],
      arrived: ['arrived', 'driver_arrived', 'near_destination'],
      completed: ['completed'],
    };
    const activeStatuses = statusBuckets[filter] ?? [filter];
    // Strict operator tenant scoping — never read or mutate other operators' assignments
    const q = query(
      collection(db, 'assignments'),
      where('operatorId', '==', operator.uid),
      where('status', 'in', activeStatuses),
      orderBy('assignedAt', 'desc'),
    );

    const unsub = onSnapshot(q, (snap) => {
      setAssignments(snap.docs.map(d => ({ ...d.data() as AssignmentDoc, id: d.id })));
      setLoading(false);
    }, (err) => {
      console.error('Failed to load assignments:', err);
      setLoading(false);
    });

    return () => unsub();
  }, [filter, operator?.uid]);

  const updateStatus = async (assignment: AssignmentDoc & { id: string }, status: CanonicalAssignmentStatus) => {
    try {
      try {
        const fn = httpsCallable(getFirebaseFunctions(), 'driverUpdateAssignment');
        await fn({ assignmentId: assignment.id, status });
      } catch {
        const db = getFirebaseFirestore();
        const patch: Record<string, any> = {
          status,
          updatedAt: serverTimestamp(),
        };
        if (status === 'driver_arrived') {
          patch.driverArrivedAt = serverTimestamp();
        } else if (status === 'in_progress') {
          patch.rideStartedAt = serverTimestamp();
        } else if (status === 'completed') {
          patch.completedAt = serverTimestamp();
        }
        await updateDoc(doc(db, 'assignments', assignment.id), patch);

        // Keep rides history and trip.lastMileStatus synchronized on completion
        if (status === 'completed') {
          await setDoc(
            doc(db, 'rides', assignment.id),
            {
              travelerId: assignment.travelerId || '',
              travelerName: assignment.travelerName || 'Traveler',
              operatorId: operator?.uid || assignment.operatorId || '',
              operatorName: operator?.lodgeName || operator?.name || '',
              tripId: assignment.tripId || '',
              assignmentId: assignment.id,
              driverId: assignment.driverId || '',
              driverName: assignment.driverName || '',
              driverPhone: assignment.driverPhone || '',
              vehicle: assignment.vehicle || '',
              plateNumber: assignment.plateNumber || '',
              pickupLocation: assignment.pickupLocation || '',
              destination: formatAssignmentDestination(assignment.destination, ''),
              distanceMeters: assignment.finalDistanceMeters ?? null,
              durationSeconds: assignment.rideDurationSeconds ?? null,
              status: 'completed',
              completedAt: serverTimestamp(),
              createdAt: serverTimestamp(),
            },
            { merge: true },
          ).catch(() => {});

          if (assignment.tripId) {
            await updateDoc(doc(db, 'trips', assignment.tripId), {
              lastMileStatus: 'completed',
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        }
      }

      toast({
        title: 'Status updated',
        description: `${assignment.travelerName || 'The ride'} is now ${status.replace(/_/g, ' ')}.`,
        tone: 'success',
      });
    } catch (err) {
      console.error('Failed to update status:', err);
      toast({ title: 'Could not update status', description: 'Please try again.', tone: 'danger' });
    }
  };

  const filterLabel = filter === 'active' ? 'active pickup' : `${filter.replace('_', ' ')} pickup`;

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Radio}
        eyebrow="Dispatch board"
        title="Live Operations"
        description={
          filter === 'active'
            ? `${assignments.length} active pickup${assignments.length === 1 ? '' : 's'} in progress`
            : `${assignments.length} ${filterLabel}${assignments.length === 1 ? '' : 's'}`
        }
        actions={
          <>
            <span className="badge-green">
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

      <FilterTabs
        options={FILTERS}
        value={filter}
        onChange={setFilter}
        label="Filter pickups by status"
      />

      {loading ? (
        <CardGridSkeleton count={4} columns="xl:grid-cols-2" />
      ) : assignments.length === 0 ? (
        <EmptyState
          icon={Radio}
          title={filter === 'active' ? 'No active pickups' : `No ${filter.replace('_', ' ')} pickups`}
          description="Assignments will appear here as soon as a driver is dispatched. Updates stream in live."
          action={
            <Link to="/dashboard" className="btn-secondary">
              View today's arrivals
              <ArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {assignments.map((assignment) => {
            const normStatus = normalizeAssignmentStatus(assignment.status);
            const arrived = normStatus === 'driver_arrived';
            const enRoute = ['driver_en_route', 'near_destination', 'in_progress'].includes(normStatus);
            const currentStep = stepIndex(assignment.status);

            return (
              <article key={assignment.id} className="card flex flex-col p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                        arrived
                          ? 'bg-success-500/10 text-success-400'
                          : enRoute
                            ? 'bg-warning-500/10 text-warning-400'
                            : 'bg-brand-500/10 text-brand-300'
                      }`}
                    >
                      {arrived ? (
                        <CheckCircle className="h-4 w-4" strokeWidth={1.85} />
                      ) : enRoute ? (
                        <Navigation className="h-4 w-4" strokeWidth={1.85} />
                      ) : (
                        <Car className="h-4 w-4" strokeWidth={1.85} />
                      )}
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-[13px] font-semibold text-ink">{assignment.travelerName || 'Traveler'}</h2>
                      <p className="mt-0.5 truncate text-2xs text-ink-subtle">
                        {assignment.driverName || 'Unassigned'}
                        {assignment.vehicle ? ` · ${assignment.vehicle}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className={`${getStatusBadge(assignment.status)} shrink-0`}>
                    {assignment.status.replace(/_/g, ' ')}
                  </span>
                </div>

                {/* Route */}
                <div className="mt-3 rounded-xl border border-white/[0.06] bg-navy-900/40 p-3">
                  <div className="flex gap-3">
                    <div className="flex flex-col items-center pt-1.5" aria-hidden="true">
                      <span className="h-2 w-2 shrink-0 rounded-full border border-brand-400 bg-navy-900" />
                      <span className="my-1 w-px flex-1 bg-white/15" />
                      <span className="h-2 w-2 shrink-0 rounded-full bg-brand-400" />
                    </div>
                    <dl className="min-w-0 flex-1 space-y-2.5">
                      <div>
                        <dt className="micro-label mb-0.5">Pickup</dt>
                        <dd className="truncate text-[13px] text-ink">{assignment.pickupLocation || 'Not recorded'}</dd>
                      </div>
                      <div>
                        <dt className="micro-label mb-0.5">Destination</dt>
                        <dd className="truncate text-[13px] text-ink">
                          {formatAssignmentDestination(assignment.destination, 'Not recorded')}
                        </dd>
                      </div>
                    </dl>
                    <div className="shrink-0 text-right">
                      <p className="micro-label mb-1">ETA</p>
                      <p className="font-data text-lg leading-none text-ink">
                        {assignment.eta ? formatETA(assignment.eta) : '—'}
                      </p>
                      <p className="mt-1 flex items-center justify-end gap-1 text-2xs text-ink-subtle">
                        <Clock className="h-3 w-3" />
                        {assignment.eta
                          ? new Date(assignment.eta).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
                          : 'Not set'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Progress */}
                <div className="mt-3">
                  <div className="flex gap-1" aria-hidden="true">
                    {[1, 2, 3, 4].map((step) => (
                      <span
                        key={step}
                        className={`h-1 flex-1 rounded-full ${
                          currentStep >= step ? 'bg-brand-500' : 'bg-white/10'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="mt-1.5 flex justify-between text-2xs text-ink-subtle">
                    <span>Assigned</span>
                    <span>En route</span>
                    <span>Arrived</span>
                    <span>Complete</span>
                  </div>
                </div>

                <div className="mt-auto flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.06] pt-3.5">
                  {normStatus === 'assigned' && (
                    <button
                      onClick={() => updateStatus(assignment, 'driver_en_route')}
                      className="btn-secondary"
                    >
                      Mark en route
                    </button>
                  )}
                  {(normStatus === 'driver_en_route' || normStatus === 'in_progress') && (
                    <button
                      onClick={() => updateStatus(assignment, 'driver_arrived')}
                      className="btn-secondary"
                    >
                      Mark arrived
                    </button>
                  )}
                  {(normStatus === 'driver_arrived' || normStatus === 'near_destination' || normStatus === 'in_progress') && (
                    <button
                      onClick={() => updateStatus(assignment, 'completed')}
                      className="btn-primary"
                    >
                      <CheckCircle className="h-4 w-4" />
                      Complete ride
                    </button>
                  )}
                  {assignment.tripId && (
                    <Link
                      to={`/travelers/${assignment.tripId}`}
                      className="btn-ghost"
                    >
                      Open trip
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
