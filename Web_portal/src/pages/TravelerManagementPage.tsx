import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  MapPin,
  Car,
  Navigation,
  UserCheck,
  Clock,
  MessageCircle,
  Eye,
  UserX,
  Search,
  ArrowUpDown,
  ChevronDown,
} from 'lucide-react';
import { collection, query, where, onSnapshot, doc, getDoc, getDocs, updateDoc, addDoc, serverTimestamp } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { AssignmentDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import SearchField from '../components/ui/SearchField';
import FilterTabs from '../components/ui/FilterTabs';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { TableSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

interface TravelerWithStatus {
  id: string;
  travelerId: string;
  travelerName?: string;
  tripId: string;
  operatorId: string;
  operatorName?: string;
  active: boolean;
  currentDriver?: string;
  currentDriverId?: string;
  driverPhone?: string;
  vehicle?: string;
  plateNumber?: string;
  rideStatus?: string;
  lastUpdate?: string;
  currentLat?: number;
  currentLng?: number;
  destination?: string;
  destinationLat?: number;
  destinationLng?: number;
  online?: boolean;
  assignmentId?: string;
}

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'online', label: 'Online' },
  { key: 'unassigned', label: 'Unassigned' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];

function rideStatusBadge(status?: string) {
  switch (status) {
    case 'assigned': return 'badge-blue';
    case 'en_route':
    case 'driver_en_route':
    case 'ride_started':
    case 'in_progress': return 'badge-blue';
    case 'arrived':
    case 'driver_arrived': return 'badge-green';
    case 'near_destination': return 'badge-yellow';
    case 'completed': return 'badge-gray';
    case 'cancelled': return 'badge-red';
    default: return 'badge-gray';
  }
}

export default function TravelerManagementPage() {
  const { operator } = useAuthStore();
  const { toast } = useToast();
  const [travelers, setTravelers] = useState<TravelerWithStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<TravelerWithStatus | null>(null);
  const [drivers, setDrivers] = useState<Array<{ id: string; name: string; phone?: string; vehicle: string; plateNumber: string; active: boolean }>>([]);
  const [assigningTraveler, setAssigningTraveler] = useState<TravelerWithStatus | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sortKey, setSortKey] = useState<'name' | 'status'>('name');
  const [sortAsc, setSortAsc] = useState(true);

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    // Load operator's drivers
    const driversUnsub = onSnapshot(
      query(collection(db, 'drivers'), where('operatorId', '==', operator.uid), where('active', '==', true)),
      (snap) => {
        setDrivers(snap.docs.map(d => ({ id: d.id, ...d.data() as any })));
      },
      (err) => {
        console.error('Error loading drivers:', err);
      }
    );

    // Load travelers from travelerOperators (parallelized + stale-snapshot guarded)
    let cancelled = false;
    let snapshotSeq = 0;
    const travelerUnsub = onSnapshot(
      query(
        collection(db, 'travelerOperators'),
        where('operatorId', '==', operator.uid),
        where('active', '==', true)
      ),
      async (snap) => {
        const seq = ++snapshotSeq;

        const items = await Promise.all(
          snap.docs.map(async (docSnap) => {
            const data = docSnap.data();
            const traveler: TravelerWithStatus = {
              id: docSnap.id,
              travelerId: data.travelerId || '',
              tripId: data.tripId || '',
              operatorId: data.operatorId || '',
              operatorName: data.operatorName || '',
              active: data.active || false,
              travelerName: data.travelerName || data.travelerId?.slice(0, 8) || 'Unknown',
              rideStatus: 'none',
              online: false,
            };

            const assignQuery =
              operator.role === 'admin'
                ? query(
                    collection(db, 'assignments'),
                    where('travelerId', '==', data.travelerId),
                    where('tripId', '==', data.tripId)
                  )
                : query(
                    collection(db, 'assignments'),
                    where('operatorId', '==', operator.uid),
                    where('travelerId', '==', data.travelerId),
                    where('tripId', '==', data.tripId)
                  );

            const [assignResult, locResult] = await Promise.allSettled([
              getDocs(assignQuery),
              getDoc(doc(db, 'travelerLocations', data.travelerId)),
            ]);

            if (assignResult.status === 'fulfilled' && !assignResult.value.empty) {
              const sortedAssigns = [...assignResult.value.docs].sort((a, b) => {
                const aMs = (a.data().assignedAt?.toMillis?.() ?? 0);
                const bMs = (b.data().assignedAt?.toMillis?.() ?? 0);
                return bMs - aMs;
              });
              const assign =
                sortedAssigns.find((d) => {
                  const s = d.data().status;
                  return s !== 'cancelled' && s !== 'completed';
                }) ?? sortedAssigns[0];
              const assignData = assign.data() as AssignmentDoc;
              traveler.assignmentId = assign.id;
              traveler.currentDriver = assignData.driverName;
              traveler.currentDriverId = assignData.driverId;
              traveler.driverPhone = assignData.driverPhone;
              traveler.vehicle = assignData.vehicle;
              traveler.plateNumber = assignData.plateNumber;
              traveler.rideStatus = assignData.status;
              traveler.destination =
                typeof assignData.destination === 'string'
                  ? assignData.destination
                  : assignData.destination?.name;
              traveler.destinationLat = assignData.destinationLat;
              traveler.destinationLng = assignData.destinationLng;
              traveler.currentLat = assignData.currentLat;
              traveler.currentLng = assignData.currentLng;
            }

            if (locResult.status === 'fulfilled' && locResult.value.exists()) {
              const locData = locResult.value.data();
              traveler.currentLat = locData.lat;
              traveler.currentLng = locData.lng;
              const ts = locData.timestamp?.toMillis?.() || 0;
              traveler.online = ts > 0 && Date.now() - ts < 120000;
              traveler.lastUpdate = ts > 0 ? new Date(ts).toLocaleTimeString() : undefined;
            }

            return traveler;
          })
        );

        if (cancelled || seq !== snapshotSeq) return;
        setTravelers(items);
        setLoading(false);
      },
      (err) => {
        if (cancelled) return;
        console.error('Error loading travelers:', err);
        setLoading(false);
      }
    );

    return () => {
      cancelled = true;
      travelerUnsub();
      driversUnsub();
    };
  }, [operator?.uid]);

  const handleRemoveAssignment = async () => {
    if (!removeTarget?.assignmentId) return;
    setRemoving(true);
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'assignments', removeTarget.assignmentId), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      if (removeTarget.tripId) {
        await updateDoc(doc(db, 'trips', removeTarget.tripId), {
          lastMileStatus: 'none',
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
      toast({
        title: 'Assignment cancelled',
        description: `${removeTarget.travelerName} was released from ${removeTarget.currentDriver}.`,
        tone: 'success',
      });
      setRemoveTarget(null);
    } catch (err) {
      console.error('Failed to remove assignment:', err);
      toast({ title: 'Could not remove assignment', description: 'Please try again.', tone: 'danger' });
    } finally {
      setRemoving(false);
    }
  };

  const handleAssignDriver = async (traveler: TravelerWithStatus, driverId: string) => {
    const driver = drivers.find(d => d.id === driverId);
    if (!driver) return;

    setAssigning(true);
    try {
      const db = getFirebaseFirestore();

      let assignedId = traveler.assignmentId;
      if (traveler.assignmentId) {
        // Reassign: update the existing assignment with new driver info
        await updateDoc(doc(db, 'assignments', traveler.assignmentId), {
          driverId: driver.id,
          driverUid: (driver as any).driverUid || null,
          driverName: driver.name,
          driverPhone: driver.phone || '',
          vehicle: driver.vehicle,
          plateNumber: driver.plateNumber,
          status: 'assigned',
          assignedBy: operator?.uid || '',
          assignedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        // New assignment: create a new document with addDoc
        const createdRef = await addDoc(collection(db, 'assignments'), {
          travelerId: traveler.travelerId,
          travelerName: traveler.travelerName || 'Traveler',
          tripId: traveler.tripId,
          operatorId: operator?.uid || '',
          operatorName: (operator as any)?.name || '',
          driverId: driver.id,
          driverUid: (driver as any).driverUid || null,
          driverName: driver.name,
          driverPhone: driver.phone || '',
          vehicle: driver.vehicle,
          plateNumber: driver.plateNumber,
          status: 'assigned',
          assignedBy: operator?.uid || '',
          assignedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        assignedId = createdRef.id;
      }

      if (traveler.tripId && assignedId) {
        await updateDoc(doc(db, 'trips', traveler.tripId), {
          lastMileStatus: 'assigned',
          assignmentId: assignedId,
          assignedDriverId: driver.id,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      toast({
        title: traveler.assignmentId ? 'Driver reassigned' : 'Driver assigned',
        description: `${driver.name} is now assigned to ${traveler.travelerName}.`,
        tone: 'success',
      });
      setAssigningTraveler(null);
    } catch (err) {
      console.error('Failed to assign driver:', err);
      toast({ title: 'Could not assign driver', description: 'Please try again.', tone: 'danger' });
    } finally {
      setAssigning(false);
    }
  };

  const counts = useMemo(
    () => ({
      all: travelers.length,
      online: travelers.filter((t) => t.online).length,
      unassigned: travelers.filter((t) => !t.currentDriver).length,
    }),
    [travelers]
  );

  const visibleTravelers = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = travelers.filter((t) => {
      if (filter === 'online' && !t.online) return false;
      if (filter === 'unassigned' && t.currentDriver) return false;
      if (!term) return true;
      return [t.travelerName, t.travelerId, t.currentDriver, t.destination]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });

    return filtered.slice().sort((a, b) => {
      const result =
        sortKey === 'name'
          ? (a.travelerName || '').localeCompare(b.travelerName || '')
          : Number(b.online) - Number(a.online);
      return sortAsc ? result : -result;
    });
  }, [travelers, filter, search, sortKey, sortAsc]);

  const toggleSort = (key: 'name' | 'status') => {
    if (sortKey === key) setSortAsc((current) => !current);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const onlineLabel = (traveler: TravelerWithStatus) => (traveler.online ? 'Online' : 'Offline');

  const rowActions = (traveler: TravelerWithStatus) => (
    <div className="flex items-center justify-end gap-1">
      {traveler.tripId && (
        <Link
          to={`/travelers/${traveler.tripId}`}
          aria-label={`View trip for ${traveler.travelerName}`}
          title="View trip"
          className="icon-btn"
        >
          <Eye className="h-4 w-4" />
        </Link>
      )}
      <button
        type="button"
        onClick={() => setAssigningTraveler(traveler)}
        aria-label={`${traveler.currentDriver ? 'Reassign' : 'Assign'} driver for ${traveler.travelerName}`}
        title={traveler.currentDriver ? 'Reassign driver' : 'Assign driver'}
        className="icon-btn"
      >
        <UserCheck className="h-4 w-4" />
      </button>
      {traveler.driverPhone && (
        <a
          href={`https://wa.me/${traveler.driverPhone.replace(/[^\d]/g, '')}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Message ${traveler.currentDriver || 'driver'} on WhatsApp`}
          title="Message driver"
          className="icon-btn hover:text-success-400"
        >
          <MessageCircle className="h-4 w-4" />
        </a>
      )}
      {traveler.currentDriver && (
        <button
          type="button"
          onClick={() => setRemoveTarget(traveler)}
          aria-label={`Remove driver from ${traveler.travelerName}`}
          title="Remove assignment"
          className="icon-btn hover:text-danger-400"
        >
          <UserX className="h-4 w-4" />
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Users}
        eyebrow="Guest coordination"
        title="Travelers"
        description="Everyone currently assigned to your operation, with their driver and live status."
        actions={
          <div className="flex items-center gap-2">
            <span className="badge-blue">{counts.all} active</span>
            <span className={counts.online > 0 ? 'badge-green' : 'badge-gray'}>{counts.online} online</span>
          </div>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Search travelers, drivers, destinations"
          label="Search travelers"
          className="w-full sm:max-w-sm"
        />
        <FilterTabs
          options={FILTERS.map(({ key, label }) => ({ value: key, label, count: counts[key] }))}
          value={filter}
          onChange={setFilter}
          label="Filter travelers"
        />
      </div>

      {loading ? (
        <TableSkeleton rows={6} />
      ) : travelers.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No travelers assigned yet"
          description="When travelers select your company, they'll appear here with their live trip status."
        />
      ) : visibleTravelers.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching travelers"
          description="Adjust your search or filter to find the traveler you're looking for."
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
          {/* Desktop table */}
          <div className="table-shell hidden lg:block">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 uppercase tracking-[0.08em] hover:text-ink-muted"
                    >
                      Traveler
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th scope="col">
                    <button
                      type="button"
                      onClick={() => toggleSort('status')}
                      className="inline-flex items-center gap-1 uppercase tracking-[0.08em] hover:text-ink-muted"
                    >
                      Status
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th scope="col">Driver</th>
                  <th scope="col">Destination</th>
                  <th scope="col">Updated</th>
                  <th scope="col" className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleTravelers.map((traveler) => (
                  <tr key={traveler.id}>
                    <td>
                      <div className="flex items-center gap-2.5">
                        <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.05]">
                          <Users className="h-4 w-4 text-ink-subtle" strokeWidth={1.85} />
                          <span
                            className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-navy-700 ${
                              traveler.online ? 'bg-success-400' : 'bg-ink-subtle/50'
                            }`}
                            title={onlineLabel(traveler)}
                          />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-ink">{traveler.travelerName}</p>
                          <p className="font-data text-[10px] text-ink-subtle">ID {traveler.travelerId.slice(0, 8)}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      {traveler.rideStatus && traveler.rideStatus !== 'none' ? (
                        <span className={rideStatusBadge(traveler.rideStatus)}>
                          {traveler.rideStatus.replace(/_/g, ' ')}
                        </span>
                      ) : (
                        <span className="badge-gray">No ride</span>
                      )}
                    </td>
                    <td>
                      {traveler.currentDriver ? (
                        <div className="min-w-0">
                          <p className="truncate text-[13px] text-ink">{traveler.currentDriver}</p>
                          <p className="truncate text-2xs text-ink-subtle">
                            {traveler.vehicle}
                            {traveler.plateNumber ? ` · ${traveler.plateNumber}` : ''}
                          </p>
                        </div>
                      ) : (
                        <span className="text-xs text-ink-subtle">Unassigned</span>
                      )}
                    </td>
                    <td>
                      {traveler.destination ? (
                        <span className="flex items-center gap-1.5 text-xs">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                          <span className="max-w-[180px] truncate">{traveler.destination}</span>
                        </span>
                      ) : (
                        <span className="text-xs text-ink-subtle">—</span>
                      )}
                    </td>
                    <td>
                      <span className="text-xs tabular-nums text-ink-subtle">
                        {traveler.lastUpdate || '—'}
                      </span>
                    </td>
                    <td>{rowActions(traveler)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:hidden">
            {visibleTravelers.map((traveler) => (
              <article key={traveler.id} className="card flex flex-col p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.05]">
                      <Users className="h-4 w-4 text-ink-subtle" strokeWidth={1.85} />
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-navy-700 ${
                          traveler.online ? 'bg-success-400' : 'bg-ink-subtle/50'
                        }`}
                        title={onlineLabel(traveler)}
                      />
                    </span>
                    <div className="min-w-0">
                      <h2 className="truncate text-[13px] font-semibold text-ink">{traveler.travelerName}</h2>
                      <p className="font-data text-[10px] text-ink-subtle">ID {traveler.travelerId.slice(0, 8)}</p>
                    </div>
                  </div>
                  {traveler.rideStatus && traveler.rideStatus !== 'none' && (
                    <span className={`${rideStatusBadge(traveler.rideStatus)} shrink-0`}>
                      {traveler.rideStatus.replace(/_/g, ' ')}
                    </span>
                  )}
                </div>

                <dl className="mt-3 space-y-2 border-t border-white/[0.06] pt-3 text-[13px]">
                  <div className="flex items-start gap-2">
                    <dt className="sr-only">Driver</dt>
                    <Car className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                    <dd className="min-w-0">
                      <span className="block truncate text-ink-muted">
                        {traveler.currentDriver || 'Not assigned yet'}
                      </span>
                      {traveler.vehicle && (
                        <span className="block truncate text-2xs text-ink-subtle">
                          {traveler.vehicle}
                          {traveler.plateNumber ? ` · ${traveler.plateNumber}` : ''}
                        </span>
                      )}
                    </dd>
                  </div>

                  {traveler.destination && (
                    <div className="flex items-start gap-2">
                      <dt className="sr-only">Destination</dt>
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      <dd className="min-w-0 truncate">{traveler.destination}</dd>
                    </div>
                  )}

                  {traveler.currentLat != null && traveler.currentLng != null && (
                    <div className="flex items-start gap-2">
                      <dt className="sr-only">Last position</dt>
                      <Navigation className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      <dd className="min-w-0 truncate font-data text-xs tabular-nums">
                        {traveler.currentLat.toFixed(4)}, {traveler.currentLng.toFixed(4)}
                      </dd>
                    </div>
                  )}

                  {traveler.lastUpdate && (
                    <div className="flex items-center gap-2 text-2xs text-ink-subtle">
                      <Clock className="h-3 w-3" />
                      <dd>Updated {traveler.lastUpdate}</dd>
                    </div>
                  )}
                </dl>

                <div className="mt-3 flex items-center gap-2 border-t border-white/[0.06] pt-3">
                  {traveler.tripId && (
                    <Link to={`/travelers/${traveler.tripId}`} className="btn-secondary flex-1">
                      <Eye className="h-4 w-4" /> Trip
                    </Link>
                  )}
                  <button type="button" onClick={() => setAssigningTraveler(traveler)} className="btn-primary flex-1">
                    <UserCheck className="h-4 w-4" /> {traveler.currentDriver ? 'Reassign' : 'Assign'}
                  </button>
                  {traveler.driverPhone && (
                    <a
                      href={`https://wa.me/${traveler.driverPhone.replace(/[^\d]/g, '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Message ${traveler.currentDriver || 'driver'} on WhatsApp`}
                      className="icon-btn border border-white/10 hover:text-success-400"
                    >
                      <MessageCircle className="h-4 w-4" />
                    </a>
                  )}
                  {traveler.currentDriver && (
                    <button
                      type="button"
                      onClick={() => setRemoveTarget(traveler)}
                      aria-label={`Remove driver from ${traveler.travelerName}`}
                      className="icon-btn border border-white/10 hover:text-danger-400"
                    >
                      <UserX className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      <Modal
        open={!!assigningTraveler}
        onClose={() => {
          if (!assigning) setAssigningTraveler(null);
        }}
        title={assigningTraveler?.currentDriver ? 'Reassign driver' : 'Assign driver'}
        description={
          assigningTraveler
            ? `Choose a driver for ${assigningTraveler.travelerName}.`
            : undefined
        }
      >
        {assigning ? (
          <div className="flex items-center justify-center gap-2 py-10" role="status">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-400 border-t-transparent" />
            <span className="text-sm text-ink-muted">Assigning driver…</span>
          </div>
        ) : drivers.length === 0 ? (
          <div className="rounded-xl border border-white/[0.07] bg-navy-900/50 p-5 text-center">
            <p className="text-sm text-ink-muted">No active drivers available.</p>
            <Link to="/drivers" className="btn-secondary mt-3">
              Add a driver
            </Link>
          </div>
        ) : (
          <div className="max-h-80 space-y-1.5 overflow-y-auto">
            {drivers.map((driver) => (
              <button
                key={driver.id}
                type="button"
                onClick={() => assigningTraveler && void handleAssignDriver(assigningTraveler, driver.id)}
                className="flex w-full items-center gap-3 rounded-xl border border-white/[0.07] bg-navy-900/40 p-3 text-left transition-colors hover:border-brand-500/35 hover:bg-navy-900"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-ink-muted">
                  <Car className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">{driver.name}</span>
                  <span className="block truncate text-2xs text-ink-subtle">
                    {driver.vehicle} · {driver.plateNumber}
                    {driver.phone ? ` · ${driver.phone}` : ''}
                  </span>
                </span>
                <ChevronDown className="h-4 w-4 -rotate-90 text-ink-subtle" />
              </button>
            ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!removeTarget}
        title="Remove this assignment?"
        description={
          removeTarget
            ? `This cancels ${removeTarget.currentDriver}'s active assignment for ${removeTarget.travelerName} and removes the traveler from your operation. They can rejoin when they select your company again.`
            : ''
        }
        confirmLabel="Remove assignment"
        busy={removing}
        onConfirm={() => void handleRemoveAssignment()}
        onClose={() => setRemoveTarget(null)}
      />
    </div>
  );
}
