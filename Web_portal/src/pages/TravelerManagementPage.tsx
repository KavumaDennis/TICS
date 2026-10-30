import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  MapPin,
  Car,
  Navigation,
  RefreshCw,
  UserCheck,
  XCircle,
  Clock,
  MessageCircle,
  Eye,
  UserX,
  Search,
  Loader2,
} from 'lucide-react';
import { collection, query, where, onSnapshot, doc, getDoc, getDocs, updateDoc, addDoc, serverTimestamp } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { AssignmentDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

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
    case 'driver_arrived': return 'badge-green';
    case 'ride_started': return 'badge-blue';
    case 'near_destination': return 'badge-yellow';
    case 'completed': return 'badge-gray';
    case 'cancelled': return 'badge-red';
    default: return 'badge-gray';
  }
}

export default function TravelerManagementPage() {
  const { operator } = useAuthStore();
  const [travelers, setTravelers] = useState<TravelerWithStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [removing, setRemoving] = useState<string | null>(null);
  const [drivers, setDrivers] = useState<Array<{ id: string; name: string; phone?: string; vehicle: string; plateNumber: string; active: boolean }>>([]);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assigningTraveler, setAssigningTraveler] = useState<TravelerWithStatus | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    // Load operator's drivers
    const driversUnsub = onSnapshot(
      query(collection(db, 'drivers'), where('operatorId', '==', operator.uid), where('active', '==', true)),
      (snap) => {
        setDrivers(snap.docs.map(d => ({ id: d.id, ...d.data() as any })));
      }
    );

    // Load travelers from travelerOperators
    const travelerUnsub = onSnapshot(
      query(
        collection(db, 'travelerOperators'),
        where('operatorId', '==', operator.uid),
        where('active', '==', true)
      ),
      async (snap) => {
        const items: TravelerWithStatus[] = [];

        for (const docSnap of snap.docs) {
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

          // Fetch traveler's current assignment
          try {
            const assignQ = query(
              collection(db, 'assignments'),
              where('travelerId', '==', data.travelerId),
              where('tripId', '==', data.tripId)
            );
            const assignSnap = await getDocs(assignQ);
            if (!assignSnap.empty) {
              const assign = assignSnap.docs[0];
              const assignData = assign.data() as AssignmentDoc;
              traveler.assignmentId = assign.id;
              traveler.currentDriver = assignData.driverName;
              traveler.currentDriverId = assignData.driverId;
              traveler.driverPhone = assignData.driverPhone;
              traveler.vehicle = assignData.vehicle;
              traveler.plateNumber = assignData.plateNumber;
              traveler.rideStatus = assignData.status;
              traveler.destination = assignData.destination;
              traveler.destinationLat = assignData.destinationLat;
              traveler.destinationLng = assignData.destinationLng;
              traveler.currentLat = assignData.currentLat;
              traveler.currentLng = assignData.currentLng;
            }
          } catch {}

          // Check traveler location for online status
          try {
            const locDoc = await getDoc(doc(db, 'travelerLocations', data.travelerId));
            if (locDoc.exists()) {
              const locData = locDoc.data();
              traveler.currentLat = locData.lat;
              traveler.currentLng = locData.lng;
              const ts = locData.timestamp?.toMillis?.() || 0;
              traveler.online = (Date.now() - ts) < 120000; // 2 min threshold
              traveler.lastUpdate = new Date(ts).toLocaleTimeString();
            }
          } catch {}

          items.push(traveler);
        }

        setTravelers(items);
        setLoading(false);
      },
      (err) => {
        console.error('Error loading travelers:', err);
        setLoading(false);
      }
    );

    return () => {
      travelerUnsub();
      driversUnsub();
    };
  }, [operator?.uid]);

  const handleRemoveAssignment = async (traveler: TravelerWithStatus) => {
    if (!traveler.assignmentId) return;
    setRemoving(traveler.id);
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'assignments', traveler.assignmentId), {
        status: 'cancelled',
        updatedAt: serverTimestamp(),
      });
      // Also deactivate the traveler-operator relationship
      await updateDoc(doc(db, 'travelerOperators', traveler.id), {
        active: false,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error('Failed to remove assignment:', err);
    } finally {
      setRemoving(null);
    }
  };

  const handleAssignDriver = async (traveler: TravelerWithStatus, driverId: string) => {
    const driver = drivers.find(d => d.id === driverId);
    if (!driver) return;

    setAssigning(true);
    try {
      const db = getFirebaseFirestore();

      if (traveler.assignmentId) {
        // Reassign: update the existing assignment with new driver info
        await updateDoc(doc(db, 'assignments', traveler.assignmentId), {
          driverId: driver.id,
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
        await addDoc(collection(db, 'assignments'), {
          travelerId: traveler.travelerId,
          travelerName: traveler.travelerName || 'Traveler',
          tripId: traveler.tripId,
          operatorId: operator?.uid || '',
          operatorName: (operator as any)?.name || '',
          driverId: driver.id,
          driverName: driver.name,
          driverPhone: driver.phone || '',
          vehicle: driver.vehicle,
          plateNumber: driver.plateNumber,
          status: 'assigned',
          assignedBy: operator?.uid || '',
          assignedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      setShowAssignModal(false);
      setAssigningTraveler(null);
    } catch (err) {
      console.error('Failed to assign driver:', err);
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
    return travelers.filter((t) => {
      if (filter === 'online' && !t.online) return false;
      if (filter === 'unassigned' && t.currentDriver) return false;
      if (!term) return true;
      return [t.travelerName, t.travelerId, t.currentDriver, t.destination]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });
  }, [travelers, filter, search]);

  return (
    <div className="space-y-6">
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
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search travelers, drivers, destinations"
            className="input-field pl-11"
            aria-label="Search travelers"
          />
        </div>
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
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
        </div>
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
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visibleTravelers.map((traveler) => (
            <article key={traveler.id} className="card flex flex-col">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-navy-800/70">
                    <Users className="h-5 w-5 text-ink-subtle" />
                    <span
                      className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-navy-700 ${
                        traveler.online ? 'bg-success-500' : 'bg-ink-subtle/50'
                      }`}
                      title={traveler.online ? 'Online' : 'Offline'}
                    />
                  </div>
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-semibold text-ink">{traveler.travelerName}</h2>
                    <p className="mt-0.5 truncate font-display text-[11px] text-ink-subtle">
                      ID {traveler.travelerId.slice(0, 8)}
                    </p>
                  </div>
                </div>
                {traveler.rideStatus && traveler.rideStatus !== 'none' && (
                  <span className={`${rideStatusBadge(traveler.rideStatus)} shrink-0`}>
                    {traveler.rideStatus.replace(/_/g, ' ')}
                  </span>
                )}
              </div>

              <div className="mt-4 space-y-2.5 border-t border-white/[0.06] pt-4 text-sm">
                <div className="flex items-start gap-2.5">
                  <Car className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />
                  <div className="min-w-0">
                    <p className="micro-label mb-0.5">Driver</p>
                    <p className="truncate text-ink-muted">
                      {traveler.currentDriver || 'Not assigned yet'}
                    </p>
                    {traveler.vehicle && (
                      <p className="truncate text-xs text-ink-subtle">
                        {traveler.vehicle}
                        {traveler.plateNumber ? ` · ${traveler.plateNumber}` : ''}
                      </p>
                    )}
                  </div>
                </div>

                {traveler.destination && (
                  <div className="flex items-start gap-2.5">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-warning-400" />
                    <div className="min-w-0">
                      <p className="micro-label mb-0.5">Destination</p>
                      <p className="truncate text-ink-muted">{traveler.destination}</p>
                    </div>
                  </div>
                )}

                {traveler.currentLat != null && traveler.currentLng != null && (
                  <div className="flex items-start gap-2.5">
                    <Navigation className="mt-0.5 h-4 w-4 shrink-0 text-accent-400" />
                    <div className="min-w-0">
                      <p className="micro-label mb-0.5">Last position</p>
                      <p className="truncate font-display text-xs text-ink-muted">
                        {traveler.currentLat.toFixed(4)}, {traveler.currentLng.toFixed(4)}
                      </p>
                    </div>
                  </div>
                )}

                {traveler.lastUpdate && (
                  <p className="flex items-center gap-2 text-xs text-ink-subtle">
                    <Clock className="h-3.5 w-3.5" />
                    Updated {traveler.lastUpdate}
                  </p>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-4">
                <Link
                  to={`/travelers/${traveler.tripId}`}
                  className="btn-secondary flex-1 px-3 py-2 text-xs"
                >
                  <Eye className="h-4 w-4" /> View trip
                </Link>
                <button
                  onClick={() => {
                    setAssigningTraveler(traveler);
                    setShowAssignModal(true);
                  }}
                  className="btn-primary flex-1 px-3 py-2 text-xs"
                >
                  <UserCheck className="h-4 w-4" /> {traveler.currentDriver ? 'Reassign' : 'Assign'}
                </button>
                {traveler.currentDriver && (
                  <button
                    onClick={() => handleRemoveAssignment(traveler)}
                    disabled={removing === traveler.id}
                    aria-label={`Remove driver from ${traveler.travelerName}`}
                    className="rounded-full border border-danger-500/25 bg-danger-500/10 p-2 text-danger-400 transition-colors hover:bg-danger-500/20 disabled:opacity-50"
                  >
                    {removing === traveler.id ? (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    ) : (
                      <UserX className="h-4 w-4" />
                    )}
                  </button>
                )}
                {traveler.driverPhone && (
                  <a
                    href={`https://wa.me/${traveler.driverPhone.replace(/[^\d]/g, '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Message ${traveler.currentDriver || 'driver'} on WhatsApp`}
                    className="rounded-full border border-success-500/25 bg-success-500/10 p-2 text-success-400 transition-colors hover:bg-success-500/20"
                  >
                    <MessageCircle className="h-4 w-4" />
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Assign Driver Modal */}
      {showAssignModal && assigningTraveler && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={assigningTraveler.currentDriver ? 'Reassign driver' : 'Assign driver'}
          onClick={() => { if (!assigning) { setShowAssignModal(false); setAssigningTraveler(null); } }}
        >
          <div
            className="w-full max-w-md rounded-4xl border border-white/[0.08] bg-navy-700 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 flex items-center justify-between gap-3">
              <h3 className="font-display text-lg text-ink">
                {assigningTraveler.currentDriver ? 'Reassign driver' : 'Assign driver'}
              </h3>
              <button
                onClick={() => { setShowAssignModal(false); setAssigningTraveler(null); }}
                aria-label="Close"
                disabled={assigning}
                className="rounded-full p-1.5 text-ink-subtle transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-50"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-4 text-sm text-ink-muted">
              Select a driver for <span className="text-ink">{assigningTraveler.travelerName}</span>.
            </p>

            {assigning ? (
              <div className="flex items-center justify-center gap-2 py-10">
                <Loader2 className="h-5 w-5 animate-spin text-brand-400" />
                <span className="text-sm text-ink-muted">Assigning driver…</span>
              </div>
            ) : drivers.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-navy-800/50 p-5 text-center">
                <p className="text-sm text-ink-muted">No active drivers available.</p>
                <Link to="/drivers" className="mt-3 inline-flex text-sm font-medium text-brand-300 hover:text-brand-400">
                  Add drivers first
                </Link>
              </div>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {drivers.map((driver) => (
                  <button
                    key={driver.id}
                    onClick={() => handleAssignDriver(assigningTraveler, driver.id)}
                    className="w-full rounded-2xl border border-white/[0.07] bg-navy-800/50 p-3 text-left transition-all hover:border-brand-500/35 hover:bg-navy-800"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-brand-300">
                        <Car className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">{driver.name}</p>
                        <p className="truncate text-xs text-ink-subtle">
                          {driver.vehicle} ({driver.plateNumber})
                        </p>
                        {driver.phone && <p className="truncate text-xs text-ink-subtle">{driver.phone}</p>}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
