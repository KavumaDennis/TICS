import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { Car, KeyRound, MapPin, CheckCircle2, Navigation, MessageSquare, Smartphone } from 'lucide-react';
import { db, functions } from '../lib/firebase';
import { formatAssignmentDestination, normalizeAssignmentStatus } from '../lib/assignmentUtils';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import ContextualChatDrawer from '../components/ContextualChatDrawer';

interface ActiveAssignment {
  id: string;
  tripId?: string | null;
  travelerId?: string;
  travelerName?: string;
  pickupLocation?: string;
  destination?: string | { name?: string };
  driverName?: string;
  driverUid?: string | null;
  status: string;
  pickupPin?: string;
  handshakeVerifiedAt?: any;
  pickupShiftedMinutes?: number;
}

const NEXT_STATUS_STEPS: Array<{ status: string; label: string }> = [
  { status: 'driver_en_route', label: 'En Route to Airport' },
  { status: 'driver_arrived', label: 'Arrived at Curbside' },
  { status: 'in_progress', label: 'Ride In Progress' },
  { status: 'near_destination', label: 'Near Drop-Off' },
  { status: 'completed', label: 'Complete Ride' },
];

export default function DriverCompanionPage() {
  const { user } = useAuthStore();
  const [assignments, setAssignments] = useState<ActiveAssignment[]>([]);
  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [chatAssignment, setChatAssignment] = useState<ActiveAssignment | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    const q = query(collection(db, 'assignments'), where('operatorId', '==', user.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ActiveAssignment, 'id'>) }))
          .filter((a) => a.status !== 'completed' && a.status !== 'cancelled');
        setAssignments(rows);
      },
      (err) => {
        console.error('Failed to subscribe to active assignments:', err);
        setFeedback('Unable to load active assignments right now.');
      },
    );
    return () => unsub();
  }, [user?.uid]);

  const updateStatus = async (assignmentId: string, status: string, includeGps = false) => {
    setBusyId(assignmentId);
    setFeedback(null);
    try {
      let driverLat: number | undefined;
      let driverLng: number | undefined;
      if (includeGps && 'geolocation' in navigator) {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 6000 }),
        ).catch(() => null);
        if (pos) {
          driverLat = pos.coords.latitude;
          driverLng = pos.coords.longitude;
        }
      }
      try {
        const fn = httpsCallable(functions, 'driverUpdateAssignment');
        await fn({ assignmentId, status, driverLat, driverLng });
      } catch {
        const patch: Record<string, any> = { status, updatedAt: serverTimestamp() };
        if (typeof driverLat === 'number' && typeof driverLng === 'number') {
          patch.driverLocation = { latitude: driverLat, longitude: driverLng, updatedAt: new Date().toISOString() };
        }
        await updateDoc(doc(db, 'assignments', assignmentId), patch);
      }
      setFeedback(`Assignment updated to ${status.replace(/_/g, ' ')}.`);
    } catch (e: any) {
      setFeedback(e?.message || 'Failed to update assignment.');
    } finally {
      setBusyId(null);
    }
  };

  const verifyPin = async (assignmentId: string) => {
    const pin = (pinInputs[assignmentId] || '').trim();
    if (pin.length !== 4) {
      setFeedback('Enter the traveler’s 4-digit Pickup PIN.');
      return;
    }
    setBusyId(assignmentId);
    setFeedback(null);
    try {
      const fn = httpsCallable(functions, 'verifyPickupHandshake');
      await fn({ assignmentId, pin });
      setFeedback('Pickup PIN verified! Ride is now In Progress.');
    } catch (e: any) {
      setFeedback(e?.message || 'Incorrect Pickup PIN.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operator Dispatch Override"
        title="Active Dispatch & Handshake"
        description="Drivers now manage pickups directly inside the TICS Mobile App (Driver Mode). Use this desk as an operator backup for status updates, PIN handshake, or traveler chat."
        icon={Car}
      />

      <div className="card flex items-center gap-3 border-brand-400/25 px-4 py-3 text-xs text-ink-muted">
        <Smartphone className="h-4 w-4 shrink-0 text-brand-300" />
        <span>
          Drivers with linked TICS mobile accounts receive assignments, broadcast GPS, verify PINs, and chat directly from the TICS app.
        </span>
      </div>

      {feedback && (
        <div className="card border-brand-400/35 px-5 py-3 font-sharetech text-sm text-brand-200">
          {feedback}
        </div>
      )}

      {assignments.length === 0 ? (
        <div className="card p-10 text-center text-sm text-ink-muted">
          No active pickups assigned right now.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {assignments.map((a) => (
            <div key={a.id} className="card space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="section-title">{a.travelerName || 'Assigned Traveler'}</h2>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Driver: {a.driverName || 'Unassigned'} · Status:{' '}
                    <span className="capitalize text-brand-300">{a.status.replace(/_/g, ' ')}</span>
                  </p>
                </div>
                {a.pickupShiftedMinutes ? (
                  <span className="badge-blue">Shifted +{a.pickupShiftedMinutes}m</span>
                ) : null}
              </div>

              <div className="space-y-1.5 text-xs text-ink-muted">
                <p className="flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-brand-300" /> Pickup: {a.pickupLocation || 'Airport Arrival'}
                </p>
                <p className="flex items-center gap-1.5">
                  <Navigation className="h-3.5 w-3.5 text-brand-400" /> Drop-off: {formatAssignmentDestination(a.destination, 'Pending')}
                </p>
              </div>

              {!a.handshakeVerifiedAt ? (
                <div className="border border-brand-500/30 bg-white/[0.04] p-3.5">
                  <p className="flex items-center gap-1.5 font-sharetech text-xs text-brand-200">
                    <KeyRound className="h-3.5 w-3.5" /> Verify Traveler 4-Digit Pickup PIN
                  </p>
                  <div className="mt-2.5 flex gap-2">
                    <input
                      maxLength={4}
                      value={pinInputs[a.id] || ''}
                      onChange={(e) => setPinInputs((prev) => ({ ...prev, [a.id]: e.target.value.replace(/\D/g, '') }))}
                      placeholder="4-digit PIN"
                      className="input-field w-32 text-center font-data tracking-widest"
                    />
                    <button
                      disabled={busyId === a.id}
                      onClick={() => verifyPin(a.id)}
                      className="btn-primary text-xs"
                    >
                      Verify & Start Ride
                    </button>
                  </div>
                </div>
              ) : (
                <div className="badge-green px-3.5 py-2 text-xs">
                  <CheckCircle2 className="h-4 w-4" /> Safety Handshake PIN Verified
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {NEXT_STATUS_STEPS.map((step) => {
                  const isCurrent = normalizeAssignmentStatus(a.status) === step.status;
                  return (
                    <button
                      key={step.status}
                      disabled={busyId === a.id || isCurrent}
                      onClick={() => updateStatus(a.id, step.status, true)}
                      className={`text-xs ${isCurrent ? 'btn-primary' : 'btn-secondary'}`}
                    >
                      {step.label}
                    </button>
                  );
                })}
                {a.travelerId ? (
                  <button
                    type="button"
                    onClick={() => setChatAssignment(a)}
                    className="btn-secondary inline-flex items-center gap-1.5 text-xs"
                  >
                    <MessageSquare className="h-3.5 w-3.5" /> Chat Traveler
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {chatAssignment && chatAssignment.travelerId && (
        <ContextualChatDrawer
          open
          onClose={() => setChatAssignment(null)}
          conversationId={`assignment_${chatAssignment.id}`}
          entityType="assignment"
          entityId={chatAssignment.id}
          travelerId={chatAssignment.travelerId}
          tripId={chatAssignment.tripId}
          title={`Pickup · ${chatAssignment.travelerName || 'Traveler'}`}
        />
      )}
    </div>
  );
}
