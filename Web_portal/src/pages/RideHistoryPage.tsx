import { useEffect, useMemo, useState } from 'react';
import {
  Car,
  MapPin,
  User,
  CheckCircle,
  XCircle,
  History,
  Search,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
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
import SearchField from '../components/ui/SearchField';
import FilterTabs from '../components/ui/FilterTabs';
import { TableSkeleton } from '../components/ui/Skeleton';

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

function timestampOf(ride: RideDoc): number {
  const value = ride.completedAt || ride.createdAt;
  try {
    return value?.toMillis ? value.toMillis() : new Date(value).getTime();
  } catch {
    return 0;
  }
}

const FILTERS = [
  { key: 'all', label: 'All rides' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];
type SortKey = 'date' | 'driver' | 'distance';

function SortHeader({
  label,
  sortKey,
  activeKey,
  ascending,
  onSort,
  className = '',
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  ascending: boolean;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sortKey === activeKey;
  const Icon = active ? (ascending ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th scope="col" className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 uppercase tracking-[0.08em] transition-colors hover:text-ink-muted ${
          active ? 'text-ink-muted' : ''
        }`}
      >
        {label}
        <Icon className="h-3 w-3" />
      </button>
    </th>
  );
}

export default function RideHistoryPage() {
  const { operator } = useAuthStore();
  const [rides, setRides] = useState<RideDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortAsc, setSortAsc] = useState(false);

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

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = rides.filter((ride) => {
      if (filter !== 'all' && ride.status !== filter) return false;
      if (!term) return true;
      return [
        ride.driverName,
        ride.travelerName,
        ride.vehicle,
        ride.plateNumber,
        ride.destination,
        ride.tripId,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });

    return filtered.slice().sort((a, b) => {
      let result = 0;
      if (sortKey === 'date') result = timestampOf(a) - timestampOf(b);
      else if (sortKey === 'driver') result = (a.driverName || '').localeCompare(b.driverName || '');
      else result = (a.distanceMeters || 0) - (b.distanceMeters || 0);
      return sortAsc ? result : -result;
    });
  }, [rides, filter, search, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setSortAsc((current) => !current);
    else {
      setSortKey(key);
      setSortAsc(key === 'driver');
    }
  };

  return (
    <div className="space-y-5">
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
        <TableSkeleton rows={7} />
      ) : error ? (
        <EmptyState
          icon={XCircle}
          title="Ride history could not be loaded"
          description={error}
        />
      ) : rides.length === 0 ? (
        <EmptyState
          icon={CheckCircle}
          title="No completed rides yet"
          description="Completed trips from the traveler app will appear here."
        />
      ) : (
        <>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <SearchField
              value={search}
              onChange={setSearch}
              placeholder="Search driver, traveler, destination or trip"
              label="Search ride history"
              className="w-full lg:max-w-sm"
            />
            <FilterTabs
              options={FILTERS.map(({ key, label }) => ({
                value: key,
                label,
                count: key === 'all' ? rides.length : key === 'completed' ? completed.length : cancelled.length,
              }))}
              value={filter}
              onChange={setFilter}
              label="Filter rides"
            />
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No rides match this view"
              description="Try a different status or search term."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                  }}
                  className="btn-secondary"
                >
                  Clear filters
                </button>
              }
            />
          ) : (
            <>
              <div className="table-shell hidden lg:block">
                <table className="data-table">
                  <thead>
                    <tr>
                      <SortHeader label="Driver" sortKey="driver" activeKey={sortKey} ascending={sortAsc} onSort={toggleSort} />
                      <th scope="col">Vehicle</th>
                      <th scope="col">Destination</th>
                      <SortHeader label="Distance" sortKey="distance" activeKey={sortKey} ascending={sortAsc} onSort={toggleSort} />
                      <th scope="col">Duration</th>
                      <th scope="col">Status</th>
                      <SortHeader label="Completed" sortKey="date" activeKey={sortKey} ascending={sortAsc} onSort={toggleSort} />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((ride) => (
                      <tr key={ride.id}>
                        <td>
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-ink-subtle">
                              <User className="h-4 w-4" strokeWidth={1.85} />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-medium text-ink">{ride.driverName || 'Driver'}</p>
                              <p className="truncate text-2xs text-ink-subtle">
                                {ride.travelerName || 'Traveler'}
                                {ride.tripId ? ` · #${ride.tripId.slice(-6)}` : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td>
                          {ride.vehicle ? (
                            <div className="min-w-0">
                              <p className="flex items-center gap-1.5 truncate text-xs text-ink-muted">
                                <Car className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                                {ride.vehicle}
                              </p>
                              {ride.plateNumber && (
                                <p className="mt-0.5 font-data text-[10px] tracking-wider text-ink-subtle">
                                  {ride.plateNumber}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-ink-subtle">—</span>
                          )}
                        </td>
                        <td>
                          <span className="flex items-center gap-1.5 text-xs">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                            <span className="max-w-[200px] truncate">{ride.destination || '—'}</span>
                          </span>
                        </td>
                        <td className="font-data text-xs tabular-nums">{formatDistance(ride.distanceMeters)}</td>
                        <td className="font-data text-xs tabular-nums">{formatDuration(ride.durationSeconds)}</td>
                        <td>
                          <span className={ride.status === 'completed' ? 'badge-green' : 'badge-red'}>
                            {ride.status === 'completed' ? 'Completed' : 'Cancelled'}
                          </span>
                        </td>
                        <td>
                          <div className="flex flex-col gap-0.5">
                            <span className="text-xs tabular-nums text-ink-muted">
                              {formatTime(ride.completedAt || ride.createdAt)}
                            </span>
                            <span className="text-2xs text-ink-subtle">
                              {formatDate(ride.completedAt || ride.createdAt)}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-2.5 lg:hidden">
                {visible.map((ride) => (
                  <article key={ride.id} className="card p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-ink-subtle">
                          <User className="h-4 w-4" strokeWidth={1.85} />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-ink">{ride.driverName || 'Driver'}</p>
                          <p className="truncate text-2xs text-ink-subtle">
                            {ride.travelerName || 'Traveler'}
                            {ride.tripId ? ` · #${ride.tripId.slice(-6)}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className={ride.status === 'completed' ? 'badge-green' : 'badge-red'}>
                        {ride.status === 'completed' ? 'Completed' : 'Cancelled'}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center gap-1.5 text-[13px] text-ink-muted">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      <span className="truncate">{ride.destination || 'No destination recorded'}</span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-white/[0.06] pt-3 text-2xs text-ink-subtle">
                      {ride.vehicle && (
                        <span className="flex items-center gap-1.5">
                          <Car className="h-3 w-3" />
                          {ride.vehicle}
                          {ride.plateNumber ? ` · ${ride.plateNumber}` : ''}
                        </span>
                      )}
                      <span className="font-data tabular-nums">{formatDistance(ride.distanceMeters)}</span>
                      <span className="font-data tabular-nums">{formatDuration(ride.durationSeconds)}</span>
                      <span className="ml-auto tabular-nums">
                        {formatTime(ride.completedAt || ride.createdAt)} · {formatDate(ride.completedAt || ride.createdAt)}
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
