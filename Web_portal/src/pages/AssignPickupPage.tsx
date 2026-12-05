import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowLeft,
  Car,
  User,
  Clock,
  CheckCircle,
  Loader2,
  AlertCircle,
  MapPin,
  Phone,
  Check,
} from 'lucide-react';
import {
  doc,
  getDoc,
  getDocs,
  addDoc,
  collection,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  query,
  where,
} from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { TripDoc, DriverDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import SectionHeader from '../components/ui/SectionHeader';
import EmptyState from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';

const assignSchema = z.object({
  driverId: z.string().min(1, 'Please select a driver'),
  eta: z.string().min(1, 'Please set an ETA'),
  notes: z.string().optional(),
});

type AssignForm = z.infer<typeof assignSchema>;

export default function AssignPickupPage() {
  const { tripId } = useParams<{ tripId: string }>();
  const navigate = useNavigate();
  const { operator } = useAuthStore();
  const [trip, setTrip] = useState<TripDoc | null>(null);
  const [drivers, setDrivers] = useState<DriverDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
    watch,
  } = useForm<AssignForm>({
    resolver: zodResolver(assignSchema),
  });

  const selectedDriverId = watch('driverId');
  const selectedDriver = drivers.find((d) => d.id === selectedDriverId);

  useEffect(() => {
    if (!tripId) return;
    const db = getFirebaseFirestore();

    // Load trip
    const tripRef = doc(db, 'trips', tripId);
    getDoc(tripRef)
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data() as TripDoc;
          setTrip(data);
        }
        setLoading(false);
      })
      .catch((err) => {
        console.error('Failed to load trip:', err);
        setError('Could not load trip details. Check permissions and try again.');
        setLoading(false);
      });

    // Load drivers - only this operator's drivers
    if (operator?.uid) {
      const q = query(collection(db, 'drivers'), where('operatorId', '==', operator.uid));
      const unsub = onSnapshot(
        q,
        (snap) => {
          setDrivers(
            snap.docs
              .map((d) => ({ ...(d.data() as DriverDoc), id: d.id }))
              .filter((d) => d.active)
          );
        },
        (err) => {
          console.error('Failed to load drivers:', err);
        }
      );
      return () => unsub();
    } else {
      setLoading(false);
    }
  }, [tripId, operator?.uid]);

  const onSubmit = async (data: AssignForm) => {
    if (!tripId || !operator || !selectedDriver) return;
    setSubmitting(true);
    setError(null);

    try {
      const db = getFirebaseFirestore();
      const etaDate = new Date(data.eta).toISOString();

      // Create assignment
      let assignmentRef;
      try {
        assignmentRef = await addDoc(collection(db, 'assignments'), {
          tripId,
          travelerId: trip?.userId || '',
          travelerName: trip?.title || '',
          operatorId: operator.uid,
          operatorName: operator.lodgeName || operator.name || '',
          driverId: selectedDriver.id,
          driverUid: selectedDriver.driverUid || null,
          driverName: selectedDriver.name,
          driverPhone: selectedDriver.phone,
          vehicle: selectedDriver.vehicle,
          plateNumber: selectedDriver.plateNumber,
          eta: etaDate,
          assignedBy: operator.uid,
          assignedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          status: 'assigned',
          notes: data.notes || '',
          pickupLocation: trip?.to || '',
        });
      } catch (err: any) {
        console.error('Assignment creation failed:', err);
        throw new Error(`Failed to create assignment: ${err.message}`);
      }

      // Update trip lastMileStatus
      try {
        await updateDoc(doc(db, 'trips', tripId), {
          lastMileStatus: 'assigned',
          assignmentId: assignmentRef.id,
        });
      } catch (err: any) {
        console.error('Trip status update failed:', err);
        throw new Error(`Failed to update trip: ${err.message}`);
      }

      // Update the ride request status to "assigned" if there's a pending ride request
      try {
        const rideRequestsQuery = query(
          collection(db, 'rideRequests'),
          where('operatorId', '==', operator.uid),
          where('tripId', '==', tripId),
          where('status', '==', 'pending')
        );
        const rideRequestsSnap = await getDocs(rideRequestsQuery);
        const updatePromises = rideRequestsSnap.docs.map((rideReqDoc) =>
          updateDoc(doc(db, 'rideRequests', rideReqDoc.id), {
            status: 'assigned',
            assignedDriverId: selectedDriver.id,
            assignedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        await Promise.all(updatePromises);
      } catch (err: any) {
        console.warn('Failed to update ride request status:', err);
        // Non-critical - don't throw
      }

      setSuccess(true);
      // Navigate using trip document ID, not user ID
      setTimeout(() => navigate(`/travelers/${tripId}`), 2000);
    } catch (err: any) {
      setError(err.message || 'Failed to create assignment');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6" aria-busy="true" aria-label="Loading trip">
        <Skeleton className="h-4 w-24" />
        <div className="space-y-3">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            <div className="card space-y-3">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-16 w-full " />
              <Skeleton className="h-16 w-full " />
              <Skeleton className="h-16 w-full " />
            </div>
            <div className="card space-y-3">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-10 w-full " />
              <Skeleton className="h-20 w-full " />
            </div>
          </div>
          <div className="card space-y-3">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-24 w-full " />
            <Skeleton className="h-10 w-full " />
          </div>
        </div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="mx-auto max-w-lg py-16">
        <div className="card flex flex-col items-center text-center !p-8">
          <span className="flex h-16 w-16 items-center justify-center  border border-success-500/30 bg-success-500/10 text-success-400">
            <CheckCircle className="h-8 w-8" />
          </span>
          <h2 className="mt-5 text-xl font-semibold tracking-tight text-ink">Pickup assigned</h2>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-ink-muted">
            Driver {selectedDriver?.name} has been assigned to pick up {trip?.title}. The traveler will
            be notified.
          </p>
          <p className="mt-5 flex items-center gap-2 text-xs text-ink-subtle">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Taking you to the trip…
          </p>
        </div>
      </div>
    );
  }

  if (!trip) {
    return (
      <div className="space-y-6">
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-2 text-sm text-ink-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <EmptyState
          icon={AlertCircle}
          title="Trip not found"
          description="This trip may have been removed or you no longer have access to it."
          action={
            <Link to="/dashboard" className="btn-primary">
              Back to dashboard
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Link
        to={`/travelers/${tripId}`}
        className="inline-flex items-center gap-2 text-sm text-ink-muted transition-colors hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" /> Back to trip
      </Link>

      <PageHeader
        icon={Car}
        eyebrow={`${trip.flightNumber || 'No flight'} · ${trip.airline || 'Airline TBD'}`}
        title="Assign pickup"
        description={`${trip.title} · ${trip.to}`}
        actions={
          <span className="badge-blue">
            <Clock className="h-3 w-3" />
            Arrives{' '}
            {new Date(trip.arrivalTime).toLocaleTimeString('en-US', {
              hour: 'numeric',
              minute: '2-digit',
              hour12: true,
            })}
          </span>
        }
      />

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3  border border-danger-500/20 bg-danger-500/10 p-4"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger-400" />
          <p className="text-sm text-danger-300">{error}</p>
        </div>
      )}

      <form
        onSubmit={handleSubmit(onSubmit)}
        className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]"
      >
        <div className="space-y-4">
          {/* Driver Selection */}
          <div className="card">
            <SectionHeader title="Select driver" caption={`${drivers.length} available`} />

            {drivers.length === 0 ? (
              <EmptyState
                icon={User}
                title="No active drivers"
                description="Add a driver before assigning an airport pickup."
                action={
                  <Link to="/drivers" className="btn-secondary">
                    Go to drivers
                  </Link>
                }
              />
            ) : (
              <fieldset>
                <legend className="sr-only">Available drivers</legend>
                <div className="max-h-[22rem] space-y-2 overflow-y-auto pr-1">
                  {drivers.map((driver) => {
                    const isSelected = selectedDriverId === driver.id;
                    return (
                      <label
                        key={driver.id}
                        className={`flex cursor-pointer items-center gap-3  border p-3.5 transition-colors ${
                          isSelected
                            ? 'border-brand-500/50 bg-brand-500/[0.08]'
                            : 'border-white/[0.06] bg-navy-800/50 hover:border-white/[0.12] hover:bg-navy-600/50'
                        }`}
                      >
                        <input
                          type="radio"
                          value={driver.id}
                          {...register('driverId')}
                          className="sr-only"
                        />
                        <span
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                            isSelected ? 'bg-brand-500/20 text-brand-300' : 'bg-navy-700 text-ink-subtle'
                          }`}
                        >
                          <User className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink">{driver.name}</p>
                          <p className="truncate text-xs tabular-nums text-ink-subtle">{driver.phone}</p>
                        </div>
                        <div className="hidden min-w-0 text-right sm:block">
                          <p className="truncate text-sm text-ink-muted">{driver.vehicle}</p>
                          <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-ink-subtle">
                            {driver.plateNumber}
                          </p>
                        </div>
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                            isSelected
                              ? 'border-brand-400 bg-brand-500 text-white'
                              : 'border-white/15 text-transparent'
                          }`}
                          aria-hidden="true"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
            {errors.driverId && (
              <p className="mt-2 text-xs text-danger-400" role="alert">
                {errors.driverId.message}
              </p>
            )}
          </div>

          {/* ETA */}
          <div className="card">
            <SectionHeader title="Pickup details" />
            <div className="space-y-4">
              <div>
                <label htmlFor="eta" className="field-label">
                  Pickup ETA <span className="text-ink-subtle">(when the driver should arrive)</span>
                </label>
                <input
                  id="eta"
                  type="datetime-local"
                  className="input-field"
                  {...register('eta')}
                  min={(() => {
                    const now = new Date();
                    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
                    return local.toISOString().slice(0, 16);
                  })()}
                />
                {errors.eta && (
                  <p className="mt-1 text-xs text-danger-400" role="alert">
                    {errors.eta.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="notes" className="field-label">
                  Notes <span className="text-ink-subtle">(optional)</span>
                </label>
                <textarea
                  id="notes"
                  className="input-field resize-none"
                  rows={3}
                  placeholder="Special instructions for the driver…"
                  {...register('notes')}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Summary rail */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="card space-y-4">
            <SectionHeader title="Summary" />

            <div className=" border border-white/[0.06] bg-navy-800/50 p-4">
              <p className="micro-label">Arrival</p>
              <p className="mt-1.5 flex items-center gap-2 text-sm font-medium text-ink">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-subtle" /> {trip.to}
              </p>
              <p className="mt-1 text-xs text-ink-subtle">
                {new Date(trip.arrivalTime).toLocaleString('en-US', {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </p>
            </div>

            {selectedDriver ? (
              <div className=" border border-brand-500/20 bg-brand-500/[0.06] p-4">
                <p className="micro-label text-brand-300">Driver</p>
                <p className="mt-1.5 text-sm font-medium text-ink">{selectedDriver.name}</p>
                <p className="mt-1 flex items-center gap-1.5 text-xs tabular-nums text-ink-muted">
                  <Phone className="h-3 w-3 shrink-0 text-ink-subtle" /> {selectedDriver.phone}
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-muted">
                  <Car className="h-3 w-3 shrink-0 text-ink-subtle" /> {selectedDriver.vehicle} (
                  {selectedDriver.plateNumber})
                </p>
              </div>
            ) : (
              <p className=" border border-dashed border-white/10 bg-navy-800/30 px-4 py-6 text-center text-sm text-ink-subtle">
                Select a driver to preview the assignment.
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || drivers.length === 0}
              className="btn-primary w-full py-3 text-sm"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Assigning…
                </>
              ) : (
                <>
                  <Car className="h-4 w-4" />
                  Confirm assignment
                </>
              )}
            </button>
            <p className="text-center text-[11px] leading-relaxed text-ink-subtle">
              Creates a new assignment and marks the trip's last mile as assigned.
            </p>
          </div>
        </aside>
      </form>
    </div>
  );
}
