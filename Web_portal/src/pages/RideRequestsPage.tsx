import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Car,
  Clock,
  MapPin,
  Navigation,
  Loader2,
  UserCheck,
  XCircle,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { collection, query, where, onSnapshot, doc, updateDoc, addDoc, serverTimestamp, orderBy } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { DriverDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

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
  createdAt: any;
}

interface Feedback {
  type: 'success' | 'error';
  message: string;
}

export default function RideRequestsPage() {
  const { operator } = useAuthStore();
  const [requests, setRequests] = useState<RideRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [drivers, setDrivers] = useState<(DriverDoc & { id: string })[]>([]);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<RideRequest | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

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
      }
    );

    return () => {
      unsub();
      driversUnsub();
    };
  }, [operator?.uid]);

  const handleAssignDriver = async (driverId: string) => {
    if (!selectedRequest || !operator) {
      setFeedback({ type: 'error', message: 'Something went wrong. Close the dialog and try again.' });
      return;
    }

    const driver = drivers.find(d => d.id === driverId);
    if (!driver) {
      setFeedback({ type: 'error', message: 'That driver is no longer available. Refresh and try again.' });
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

      setFeedback({ type: 'success', message: `${driver.name} assigned to ${selectedRequest.travelerName || 'the traveler'}.` });
      setShowAssignModal(false);
      setSelectedRequest(null);
    } catch (err: any) {
      console.error('Failed to assign driver:', err);
      setFeedback({
        type: 'error',
        message: err.message || 'Failed to assign driver. Please try again.',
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
    <div className="space-y-6">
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

      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 ${
            feedback.type === 'success'
              ? 'border-success-500/25 bg-success-500/10'
              : 'border-danger-500/25 bg-danger-500/10'
          }`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          <p className={`flex items-center gap-2 text-sm ${feedback.type === 'success' ? 'text-success-400' : 'text-danger-400'}`}>
            {feedback.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            {feedback.message}
          </p>
          <button
            onClick={() => setFeedback(null)}
            aria-label="Dismiss message"
            className={feedback.type === 'success' ? 'text-success-400' : 'text-danger-400'}
          >
            <XCircle className="h-4 w-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={Car}
          title="No pending ride requests"
          description="When travelers request a ride, their request will appear here ready for dispatch."
        />
      ) : (
        <div className="space-y-3">
          {requests.map((req) => (
            <article key={req.id} className="card">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-warning-500/25 bg-warning-500/10 text-warning-400">
                    <Clock className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-semibold text-ink">{req.travelerName || 'Traveler'}</h2>
                    <p className="mt-0.5 font-display text-[11px] text-ink-subtle">ID {req.travelerId.slice(0, 8)}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
                      <span className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-warning-400" />
                        {req.pickupLocation}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Navigation className="h-3.5 w-3.5 text-accent-400" />
                        {req.destination}
                      </span>
                      <span className="flex items-center gap-1.5 text-ink-subtle">
                        <Clock className="h-3.5 w-3.5" />
                        {formatTime(req.createdAt)}
                      </span>
                    </div>
                    {req.notes && (
                      <p className="mt-2 border-l-2 border-white/10 pl-3 text-sm italic text-ink-subtle">
                        “{req.notes}”
                      </p>
                    )}
                  </div>
                </div>
                <span className="badge-yellow shrink-0">Pending</span>
              </div>

              <div className="mt-4 flex flex-col gap-2 border-t border-white/[0.06] pt-4 sm:flex-row sm:justify-end">
                <Link to={`/travelers/${req.tripId}`} className="btn-secondary">
                  View trip
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <button
                  onClick={() => {
                    setSelectedRequest(req);
                    setShowAssignModal(true);
                  }}
                  className="btn-primary"
                >
                  <UserCheck className="h-4 w-4" />
                  Assign driver
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Assign Driver Modal */}
      {showAssignModal && selectedRequest && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Assign driver"
          onClick={() => { if (!assigning) { setShowAssignModal(false); setSelectedRequest(null); } }}
        >
          <div
            className="w-full max-w-md rounded-4xl border border-white/[0.08] bg-navy-700 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-1 flex items-center justify-between gap-3">
              <h3 className="font-display text-lg text-ink">Assign driver</h3>
              <button
                onClick={() => { setShowAssignModal(false); setSelectedRequest(null); }}
                aria-label="Close"
                disabled={assigning}
                className="rounded-full p-1.5 text-ink-subtle transition-colors hover:bg-white/5 hover:text-ink disabled:opacity-50"
              >
                <XCircle className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3.5 text-sm">
              <p className="text-ink-muted">
                Traveler: <span className="font-medium text-ink">{selectedRequest.travelerName || 'Traveler'}</span>
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-subtle">
                <Navigation className="h-3.5 w-3.5" />
                {selectedRequest.pickupLocation} → {selectedRequest.destination}
              </p>
            </div>

            {drivers.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-navy-800/50 p-5 text-center">
                <p className="text-sm text-ink-muted">No active drivers available.</p>
                <Link to="/drivers" className="mt-3 inline-flex text-sm font-medium text-brand-300 hover:text-brand-400">
                  Add drivers first
                </Link>
              </div>
            ) : (
              <>
                <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                  {drivers.map((driver) => (
                    <button
                      key={driver.id}
                      onClick={() => handleAssignDriver(driver.id)}
                      disabled={assigning}
                      className="w-full rounded-2xl border border-white/[0.07] bg-navy-800/50 p-3 text-left transition-all hover:border-brand-500/35 hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-brand-300">
                          <Car className="h-5 w-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-ink">{driver.name}</span>
                          <span className="block truncate text-xs text-ink-subtle">
                            {driver.vehicle}
                            {driver.plateNumber ? ` (${driver.plateNumber})` : ''}
                          </span>
                          {driver.phone && <span className="block truncate text-xs text-ink-subtle">{driver.phone}</span>}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>

                {assigning && (
                  <div className="flex items-center justify-center gap-2 py-3 text-sm text-brand-300">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Assigning driver…
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
