import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  Clock,
  Navigation,
  UserCheck,
  ArrowRight,
  ChevronDown,
  MapPin,
} from 'lucide-react';
import { collection, query, where, onSnapshot, doc, updateDoc, addDoc, setDoc, serverTimestamp, orderBy } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { DriverDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import Modal from '../components/ui/Modal';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

interface FlightDisruptionAdvisory {
  flightNumber?: string;
  disruptionType?: string;
  severity?: 'critical' | 'warning' | 'info';
  delayMinutes?: number | null;
  revisedArrivalIso?: string | null;
  headline?: string;
  recommendedAction?: string;
  requiresPickupAdjustment?: boolean;
  acknowledgedAt?: any;
}

interface RideRequest {
  id: string;
  travelerId: string;
  operatorId: string;
  tripId: string;
  pickupLocation: string;
  destination: string;
  destinationLat?: number;
  destinationLng?: number;
  status: string;
  travelerName?: string;
  notes?: string;
  flightDisruption?: FlightDisruptionAdvisory | null;
  createdAt: any;
}

export default function RideRequestsPage() {
  const { operator } = useAuthStore();
  const { toast } = useToast();
  const [requests, setRequests] = useState<RideRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [drivers, setDrivers] = useState<(DriverDoc & { id: string })[]>([]);
  const [selectedRequest, setSelectedRequest] = useState<RideRequest | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);

  const handleAcknowledgeDisruption = async (req: RideRequest) => {
    if (!operator || !req.flightDisruption) return;
    setAcknowledgingId(req.id);
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'rideRequests', req.id), {
        'flightDisruption.acknowledgedAt': serverTimestamp(),
        'flightDisruption.acknowledgedBy': operator.uid,
        updatedAt: serverTimestamp(),
      });
      await setDoc(
        doc(db, 'notifications', `pickup_adjusted_${req.id}`),
        {
          userId: req.travelerId,
          userType: 'traveler',
          type: 'driver_arriving',
          title: 'Pickup schedule adjusted for your flight',
          message: `${operator.name || 'Your operator'} received your ${req.flightDisruption.headline || 'flight update'} and is aligning your airport pickup accordingly.`,
          data: { tripId: req.tripId, rideRequestId: req.id },
          read: false,
          createdAt: serverTimestamp(),
        },
        { merge: true },
      ).catch(() => {});
      toast({
        title: 'Pickup adjustment acknowledged',
        description: `${req.travelerName || 'The traveler'} has been notified that pickup timing is being updated.`,
        tone: 'success',
      });
    } catch (err: any) {
      toast({
        title: 'Could not acknowledge disruption',
        description: err?.message || 'Please try again.',
        tone: 'danger',
      });
    } finally {
      setAcknowledgingId(null);
    }
  };

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();

    // Load pending ride requests
    const unsub = onSnapshot(
      query(
        collection(db, 'rideRequests'),
        where('operatorId', '==', operator.uid),
        where('status', '==', 'pending'),
        orderBy('createdAt', 'desc')
      ),
      (snap) => {
        setRequests(snap.docs.map(d => ({ id: d.id, ...d.data() as any })));
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load ride requests:', err);
        setLoading(false);
      }
    );

    // Load drivers
    const driversUnsub = onSnapshot(
      query(collection(db, 'drivers'), where('operatorId', '==', operator.uid), where('active', '==', true)),
      (snap) => {
        setDrivers(snap.docs.map(d => ({ ...d.data() as DriverDoc, id: d.id })));
      },
      (err) => {
        console.error('Failed to load drivers:', err);
      }
    );

    return () => {
      unsub();
      driversUnsub();
    };
  }, [operator?.uid]);

  const handleAssignDriver = async (driverId: string) => {
    if (!selectedRequest || !operator) {
      toast({ title: 'Something went wrong', description: 'Close the dialog and try again.', tone: 'danger' });
      return;
    }

    const driver = drivers.find(d => d.id === driverId);
    if (!driver) {
      toast({ title: 'Driver unavailable', description: 'That driver is no longer available. Refresh and try again.', tone: 'danger' });
      return;
    }

    setAssigning(true);
    try {
      const db = getFirebaseFirestore();

      // Create assignment document
      const assignmentData = {
        travelerId: selectedRequest.travelerId,
        travelerName: selectedRequest.travelerName || 'Traveler',
        tripId: selectedRequest.tripId,
        operatorId: operator.uid,
        operatorName: (operator as any).name || '',
        driverId: driver.id,
        driverUid: (driver as any).driverUid || null,
        driverName: driver.name,
        driverPhone: driver.phone || 'N/A',
        vehicle: driver.vehicle,
        plateNumber: driver.plateNumber,
        destination: selectedRequest.destination,
        destinationLat: selectedRequest.destinationLat || null,
        destinationLng: selectedRequest.destinationLng || null,
        pickupLocation: selectedRequest.pickupLocation,
        rideRequestId: selectedRequest.id,
        status: 'assigned',
        assignedBy: operator.uid,
        assignedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const assignmentRef = await addDoc(collection(db, 'assignments'), assignmentData);

      // Update ride request status
      await updateDoc(doc(db, 'rideRequests', selectedRequest.id), {
        status: 'assigned',
        assignedDriverId: driver.id,
        assignmentId: assignmentRef.id,
        assignedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Keep trip.lastMileStatus synchronized with the new assignment
      if (selectedRequest.tripId) {
        await updateDoc(doc(db, 'trips', selectedRequest.tripId), {
          lastMileStatus: 'assigned',
          assignmentId: assignmentRef.id,
          assignedDriverId: driver.id,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      toast({
        title: 'Driver assigned',
        description: `${driver.name} is on the way to ${selectedRequest.travelerName || 'the traveler'}.`,
        tone: 'success',
      });
      setSelectedRequest(null);
    } catch (err: any) {
      console.error('Failed to assign driver:', err);
      toast({
        title: 'Could not assign driver',
        description: err.message || 'Please try again.',
        tone: 'danger',
      });
    } finally {
      setAssigning(false);
    }
  };

  const formatTime = (timestamp: any) => {
    try {
      const d = timestamp?.toMillis ? new Date(timestamp.toMillis()) : new Date(timestamp);
      return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch {
      return 'Recently';
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Navigation}
        eyebrow="Dispatch"
        title="Ride Requests"
        description="Pending pickup requests from travelers waiting for a driver."
        actions={
          <span className={requests.length > 0 ? 'badge-yellow' : 'badge-gray'}>
            {requests.length} pending
          </span>
        }
      />

      {loading ? (
        <CardGridSkeleton count={4} columns="lg:grid-cols-2" />
      ) : requests.length === 0 ? (
        <EmptyState
          icon={Car}
          title="No pending ride requests"
          description="When travelers request a ride, their request will appear here ready for dispatch. This page updates in real time."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {requests.map((req, cardIndex) => (
            <article
              key={req.id}
              style={{ animationDelay: `${Math.min(cardIndex, 10) * 45}ms` }}
              className="card-hover flex flex-col p-4 animate-cascade-in"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-warning-500/25 bg-warning-500/10 text-warning-400">
                    <Clock className="h-4 w-4" strokeWidth={1.85} />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[13px] font-semibold text-ink">{req.travelerName || 'Traveler'}</h2>
                    <p className="font-data text-[10px] text-ink-subtle">ID {req.travelerId.slice(0, 8)}</p>
                  </div>
                </div>
                <span className="badge-yellow shrink-0">
                  <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-warning-400" />
                  Pending
                </span>
              </div>

              <div className="mt-3.5 rounded-xl border border-white/[0.06] bg-navy-900/40 p-3">
                <div className="flex gap-3">
                  <div className="flex flex-col items-center pt-1.5" aria-hidden="true">
                    <span className="h-2 w-2 shrink-0 rounded-full border border-brand-400 bg-navy-900" />
                    <span className="my-1 w-px flex-1 bg-white/15" />
                    <span className="h-2 w-2 shrink-0 rounded-full bg-brand-400" />
                  </div>
                  <dl className="min-w-0 flex-1 space-y-3">
                    <div>
                      <dt className="micro-label mb-0.5">Pickup</dt>
                      <dd className="truncate text-[13px] text-ink">{req.pickupLocation || 'Not provided'}</dd>
                    </div>
                    <div>
                      <dt className="micro-label mb-0.5">Drop-off</dt>
                      <dd className="truncate text-[13px] text-ink">{req.destination || 'Not provided'}</dd>
                    </div>
                  </dl>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-ink-subtle">
                <span className="flex items-center gap-1.5">
                  <Clock className="h-3 w-3" />
                  Requested {formatTime(req.createdAt)}
                </span>
                {req.tripId && (
                  <Link
                    to={`/travelers/${req.tripId}`}
                    className="flex items-center gap-1.5 transition-colors hover:text-ink-muted"
                  >
                    <MapPin className="h-3 w-3" />
                    Trip #{req.tripId.slice(-6)}
                  </Link>
                )}
              </div>

              {req.notes && (
                <p className="mt-2.5 border-l-2 border-white/10 pl-3 text-xs italic leading-relaxed text-ink-subtle">
                  “{req.notes}”
                </p>
              )}

              {req.flightDisruption?.requiresPickupAdjustment && (
                <div className="mt-3 rounded-xl border border-warning-500/30 bg-warning-500/10 p-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning-400" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-warning-300">
                        {req.flightDisruption.headline || 'Flight disruption detected'}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-ink-muted">
                        {req.flightDisruption.recommendedAction || 'Review arrival timing before dispatching driver.'}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-end">
                    {req.flightDisruption.acknowledgedAt ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-success-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Pickup timing adjusted & traveler notified
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={acknowledgingId === req.id}
                        onClick={() => handleAcknowledgeDisruption(req)}
                        className="btn-secondary px-3 py-1.5 text-xs"
                      >
                        {acknowledgingId === req.id ? 'Updating…' : 'Acknowledge & adjust pickup'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="mt-auto flex flex-col gap-2 border-t border-white/[0.06] pt-3.5 sm:flex-row sm:justify-end">
                {req.tripId && (
                  <Link to={`/travelers/${req.tripId}`} className="btn-secondary">
                    View trip
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
                <button onClick={() => setSelectedRequest(req)} className="btn-primary">
                  <UserCheck className="h-4 w-4" />
                  Assign driver
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={!!selectedRequest}
        onClose={() => {
          if (!assigning) setSelectedRequest(null);
        }}
        title="Assign driver"
        description={selectedRequest ? `Choose a driver for ${selectedRequest.travelerName || 'this traveler'}.` : undefined}
      >
        {selectedRequest && (
          <div className="mb-4 rounded-xl border border-white/[0.06] bg-navy-900/40 p-3 text-[13px]">
            <div className="flex items-center gap-2 text-ink">
              <Navigation className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
              <span className="truncate">
                {selectedRequest.pickupLocation || 'Pickup'} → {selectedRequest.destination || 'Destination'}
              </span>
            </div>
            <p className="mt-1.5 flex items-center gap-1.5 text-2xs text-ink-subtle">
              <Clock className="h-3 w-3" />
              Requested {formatTime(selectedRequest.createdAt)}
            </p>
          </div>
        )}

        {drivers.length === 0 ? (
          <div className="rounded-xl border border-white/[0.07] bg-navy-900/40 p-5 text-center">
            <p className="text-sm text-ink-muted">No active drivers available.</p>
            <Link to="/drivers" className="btn-secondary mt-3">
              Add a driver
            </Link>
          </div>
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-y-auto" aria-busy={assigning}>
            {drivers.map((driver) => (
              <button
                key={driver.id}
                onClick={() => void handleAssignDriver(driver.id)}
                disabled={assigning}
                className="flex w-full items-center gap-3 rounded-xl border border-white/[0.07] bg-navy-900/40 p-3 text-left transition-colors hover:border-brand-500/35 hover:bg-navy-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-ink-muted">
                  <Car className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">{driver.name}</span>
                  <span className="block truncate text-2xs text-ink-subtle">
                    {driver.vehicle}
                    {driver.plateNumber ? ` · ${driver.plateNumber}` : ''}
                    {driver.phone ? ` · ${driver.phone}` : ''}
                  </span>
                </span>
                <ChevronDown className="h-4 w-4 -rotate-90 shrink-0 text-ink-subtle" />
              </button>
            ))}
            {assigning && (
              <div className="flex items-center justify-center gap-2 py-3 text-sm text-brand-300" role="status">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-400 border-t-transparent" />
                Assigning driver…
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
