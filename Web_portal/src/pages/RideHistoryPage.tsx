import { useEffect, useMemo, useState } from 'react';
import {
  Car,
  MapPin,
  User,
  Loader2,
  CheckCircle,
  XCircle,
  History,
} from 'lucide-react';
import {
  collection,
  query,
  where,
  onSnapshot,
  orderBy,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

interface RideDoc {
  id: string;
  travelerId: string;
  travelerName?: string | null;
  operatorId: string;
  operatorName?: string | null;
  tripId?: string | null;
  assignmentId?: string | null;
  driverId?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  vehicle?: string | null;
  plateNumber?: string | null;
  pickupLocation?: string | null;
  destination?: string | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  distanceMeters?: number | null;
  durationSeconds?: number | null;
  status: 'completed' | 'cancelled';
  startedAt?: any;
  completedAt?: any;
  createdAt?: any;
}

function formatTime(isoString: any): string {
  try {
    const d = isoString?.toMillis ? new Date(isoString.toMillis()) : new Date(isoString);
    return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  } catch {
    return '—';
  }
}

function formatDate(isoString: any): string {
  try {
    const d = isoString?.toMillis ? new Date(isoString.toMillis()) : new Date(isoString);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '—';
  }
}

function formatDistance(meters?: number | null): string {
  if (!meters) return '—';
  const km = (meters / 1000).toFixed(1);
  return `${km} km`;
}

function formatDuration(seconds?: number | null): string {
  if (!seconds) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

const FILTERS = [
  { key: 'all', label: 'All rides' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];

export default function RideHistoryPage() {
  const { operator } = useAuthStore();
  const [rides, setRides] = useState<RideDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    const unsub = onSnapshot(
      query(
        collection(db, 'rides'),
        where('operatorId', '==', operator.uid),
        orderBy('createdAt', 'desc')
      ),
      (snap) => {
        const items: RideDoc[] = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        } as RideDoc));
        setRides(items);
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load ride history:', err);
        setError(err.message || 'Failed to load ride history.');
        setLoading(false);
      },
    );

    return () => unsub();
  }, [operator?.uid]);

  const completed = useMemo(() => rides.filter((r) => r.status === 'completed'), [rides]);
  const cancelled = useMemo(() => rides.filter((r) => r.status === 'cancelled'), [rides]);
  const visible = filter === 'all' ? rides : rides.filter((r) => r.status === filter);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={History}
        eyebrow="Records"
        title="Ride History"
        description="Completed and cancelled rides across your trips."
        actions={
          <div className="flex items-center gap-2">
            <span className={completed.length > 0 ? 'badge-green' : 'badge-gray'}>{completed.length} completed</span>
            <span className={cancelled.length > 0 ? 'badge-red' : 'badge-gray'}>{cancelled.length} cancelled</span>
          </div>
        }
      />

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
        </div>
      ) : error ? (
        <EmptyState
          icon={XCircle}
          title="Ride history could not be loaded"
          description={error}
          action={
            <button onClick={() => window.location.reload()} className="btn-primary">
              Try again
            </button>
          }
        />
      ) : rides.length === 0 ? (
        <EmptyState
          icon={CheckCircle}
          title="No completed rides yet"
          description="Completed trips from the traveler app will appear here."
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {FILTERS.map(({ key, label }) => {
              const active = filter === key;
              return (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  aria-pressed={active}
                  className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? 'border-brand-500/40 bg-brand-500/15 text-brand-300'
                      : 'border-white/10 bg-white/5 text-ink-muted hover:border-white/20 hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon={History}
              title="Nothing in this filter"
              description="Try a different status to see other recorded rides."
            />
          ) : (
            <div className="card overflow-hidden p-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-white/[0.07] bg-navy-800/40">
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Driver</th>
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Vehicle</th>
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Trip</th>
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Destination</th>
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Distance</th>
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Duration</th>
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Status</th>
                      <th className="px-4 py-3 font-display text-[10px] uppercase tracking-[0.14em] text-ink-subtle">Completed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {visible.map((ride) => (
                      <tr key={ride.id} className="transition-colors hover:bg-white/[0.02]">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-brand-300">
                              <User className="h-4 w-4" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-ink">{ride.driverName || 'Driver'}</p>
                              <p className="truncate text-xs text-ink-subtle">{ride.travelerName || 'Traveler'}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {ride.vehicle ? (
                            <div className="flex items-center gap-2 text-sm text-ink-muted">
                              <Car className="h-4 w-4 shrink-0 text-brand-300" />
                              <span className="truncate">{ride.vehicle}</span>
                            </div>
                          ) : (
                            <span className="text-sm text-ink-subtle">—</span>
                          )}
                          {ride.plateNumber && (
                            <p className="mt-0.5 font-display text-[11px] text-ink-subtle">{ride.plateNumber}</p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {ride.tripId ? (
                            <span className="font-display text-xs text-ink-muted">#{ride.tripId.slice(-6)}</span>
                          ) : (
                            <span className="text-sm text-ink-subtle">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2 text-sm text-ink-muted">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                            <span className="truncate">{ride.destination || '—'}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-ink-muted">{formatDistance(ride.distanceMeters)}</td>
                        <td className="px-4 py-3 text-sm text-ink-muted">{formatDuration(ride.durationSeconds)}</td>
                        <td className="px-4 py-3">
                          <span className={ride.status === 'completed' ? 'badge-green' : 'badge-red'}>
                            {ride.status === 'completed' ? 'Completed' : 'Cancelled'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-sm text-ink-muted">
                          <div className="flex flex-col gap-0.5">
                            <span>{formatTime(ride.completedAt || ride.createdAt)}</span>
                            <span className="text-xs text-ink-subtle">{formatDate(ride.completedAt || ride.createdAt)}</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
