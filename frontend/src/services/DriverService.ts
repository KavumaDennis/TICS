/**
 * DriverService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Client SDK for In-App Driver Mode:
 * - Driver account registration & operator linking (Cloud Function + Spark fallback)
 * - Real-time driver assignments & status transitions
 * - Live GPS broadcasting & 4-digit Pickup PIN verification
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { httpsCallable } from 'firebase/functions';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  getFirebaseAuth,
  getFirebaseFirestore,
  getFirebaseFunctions,
} from '@/src/firebase/firebaseApp';

export interface DriverRecord {
  id: string;
  driverUid: string;
  email?: string | null;
  name: string;
  phone: string;
  vehicle: string;
  plateNumber: string;
  licenseNumber?: string | null;
  operatorId?: string;
  operatorName?: string | null;
  active: boolean;
  online?: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export interface DriverAssignment {
  id: string;
  tripId?: string | null;
  travelerId: string;
  travelerName?: string;
  travelerPhone?: string;
  operatorId?: string;
  operatorName?: string;
  driverId?: string;
  driverUid?: string | null;
  driverName?: string;
  driverPhone?: string;
  vehicle?: string;
  plateNumber?: string;
  pickupLocation?: string;
  destination?: string | { name?: string };
  destinationLat?: number | null;
  destinationLng?: number | null;
  eta?: string;
  notes?: string;
  status:
    | 'assigned'
    | 'en_route'
    | 'driver_en_route'
    | 'arrived'
    | 'driver_arrived'
    | 'ride_started'
    | 'in_progress'
    | 'near_destination'
    | 'completed'
    | 'cancelled';
  pickupPin?: string;
  handshakeVerifiedAt?: any;
  pickupShiftedMinutes?: number;
  driverLocation?: { latitude: number; longitude: number; updatedAt?: string };
  assignedAt?: any;
  updatedAt?: any;
}

export interface OperatorOption {
  id: string;
  name: string;
  location?: string;
}

function isCallableUnavailable(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code.includes('not-found') ||
    code.includes('unimplemented') ||
    code.includes('unavailable') ||
    msg.includes('not-found') ||
    msg.includes('not found') ||
    msg.includes('cors')
  );
}

export function getDestinationLabel(destination: DriverAssignment['destination']): string {
  if (!destination) return 'Destination pending';
  if (typeof destination === 'string') return destination || 'Destination pending';
  return destination.name || 'Destination pending';
}

export async function fetchAvailableOperators(): Promise<OperatorOption[]> {
  const db = getFirebaseFirestore();
  try {
    const snap = await getDocs(query(collection(db, 'operators'), limit(50)));
    return snap.docs
      .map((d) => {
        const data = d.data() as Record<string, any>;
        return {
          id: d.id,
          name: String(data.lodgeName || data.name || 'Tour Operator'),
          location: data.location || data.country || undefined,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    console.warn('[DriverService] Failed to load operators:', err);
    return [];
  }
}

export async function registerDriverAccount(params: {
  name: string;
  phone: string;
  vehicle: string;
  plateNumber: string;
  licenseNumber?: string;
  operatorId?: string | null;
  operatorName?: string | null;
}): Promise<{ ok: boolean; driverDocId: string; operatorId: string | null; operatorName: string | null }> {
  const uid = getFirebaseAuth().currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');

  try {
    const fn = httpsCallable<
      typeof params,
      { ok: boolean; driverDocId: string; operatorId: string | null; operatorName: string | null }
    >(getFirebaseFunctions(), 'registerDriverAccount');
    const res = await fn(params);
    return res.data;
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;

    // Spark-plan Firestore fallback when Cloud Functions v2 are not deployed
    const db = getFirebaseFirestore();
    const email = (getFirebaseAuth().currentUser?.email || '').trim().toLowerCase() || null;
    const safeName = params.name.trim();
    const safePhone = params.phone.trim();
    const safeVehicle = params.vehicle.trim();
    const safePlate = params.plateNumber.trim().toUpperCase();
    const safeLicense = params.licenseNumber?.trim() || null;
    const resolvedOperatorId = params.operatorId?.trim() || '';
    const resolvedOperatorName = params.operatorName?.trim() || null;

    const driverRef = doc(db, 'drivers', uid);
    await setDoc(
      driverRef,
      {
        driverUid: uid,
        email,
        name: safeName,
        phone: safePhone,
        vehicle: safeVehicle,
        plateNumber: safePlate,
        licenseNumber: safeLicense,
        operatorId: resolvedOperatorId,
        operatorName: resolvedOperatorName,
        active: true,
        online: true,
        linkedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      },
      { merge: true },
    );

    await setDoc(
      doc(db, 'users', uid),
      {
        isDriver: true,
        activeMode: 'driver',
        driverProfile: {
          driverDocId: uid,
          operatorId: resolvedOperatorId || null,
          operatorName: resolvedOperatorName,
          name: safeName,
          phone: safePhone,
          vehicle: safeVehicle,
          plateNumber: safePlate,
          licenseNumber: safeLicense,
          online: true,
          updatedAt: new Date().toISOString(),
        },
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    return {
      ok: true,
      driverDocId: uid,
      operatorId: resolvedOperatorId || null,
      operatorName: resolvedOperatorName,
    };
  }
}

export function listenToDriverProfile(
  uid: string,
  onProfile: (profile: DriverRecord | null) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  const q = query(collection(db, 'drivers'), where('driverUid', '==', uid), limit(1));
  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) {
        onProfile(null);
        return;
      }
      const d = snap.docs[0];
      onProfile({ id: d.id, ...(d.data() as Omit<DriverRecord, 'id'>) });
    },
    (err) => {
      console.warn('[DriverService] listenToDriverProfile error:', err);
      onProfile(null);
    },
  );
}

export async function setDriverOnlineStatus(
  driverDocId: string,
  uid: string,
  online: boolean,
): Promise<void> {
  const db = getFirebaseFirestore();
  await Promise.all([
    updateDoc(doc(db, 'drivers', driverDocId), {
      online,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined),
    updateDoc(doc(db, 'users', uid), {
      'driverProfile.online': online,
      updatedAt: serverTimestamp(),
    }).catch(() => undefined),
  ]);
}

export async function setUserActiveMode(uid: string, mode: 'traveler' | 'driver'): Promise<void> {
  const db = getFirebaseFirestore();
  await updateDoc(doc(db, 'users', uid), {
    activeMode: mode,
    updatedAt: serverTimestamp(),
  }).catch(() => undefined);
}

export function listenToDriverAssignments(
  uid: string,
  onAssignments: (list: DriverAssignment[]) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  const q = query(collection(db, 'assignments'), where('driverUid', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<DriverAssignment, 'id'>),
      }));
      list.sort((a, b) => {
        const aMs = a.updatedAt?.toMillis?.() ?? a.assignedAt?.toMillis?.() ?? 0;
        const bMs = b.updatedAt?.toMillis?.() ?? b.assignedAt?.toMillis?.() ?? 0;
        return bMs - aMs;
      });
      onAssignments(list);
    },
    (err) => {
      console.warn('[DriverService] listenToDriverAssignments error:', err);
      onAssignments([]);
    },
  );
}

export function listenToDriverAssignmentById(
  assignmentId: string,
  onAssignment: (assignment: DriverAssignment | null) => void,
): Unsubscribe {
  const db = getFirebaseFirestore();
  return onSnapshot(
    doc(db, 'assignments', assignmentId),
    (snap) => {
      if (!snap.exists()) {
        onAssignment(null);
        return;
      }
      onAssignment({ id: snap.id, ...(snap.data() as Omit<DriverAssignment, 'id'>) });
    },
    (err) => {
      console.warn('[DriverService] listenToDriverAssignmentById error:', err);
      onAssignment(null);
    },
  );
}

export async function driverUpdateAssignmentStatus(
  assignmentId: string,
  status: 'driver_en_route' | 'driver_arrived' | 'in_progress' | 'near_destination' | 'completed',
  coords?: { latitude: number; longitude: number } | null,
): Promise<void> {
  try {
    const fn = httpsCallable(getFirebaseFunctions(), 'driverUpdateAssignment');
    await fn({
      assignmentId,
      status,
      driverLat: coords?.latitude,
      driverLng: coords?.longitude,
    });
  } catch (err) {
    if (!isCallableUnavailable(err)) throw err;

    const db = getFirebaseFirestore();
    const patch: Record<string, any> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (status === 'driver_arrived') patch.driverArrivedAt = serverTimestamp();
    if (status === 'in_progress') patch.rideStartedAt = serverTimestamp();
    if (status === 'completed') patch.completedAt = serverTimestamp();
    if (coords) {
      patch.driverLocation = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        updatedAt: new Date().toISOString(),
      };
    }
    await updateDoc(doc(db, 'assignments', assignmentId), patch);
  }
}

export async function driverVerifyPickupPin(assignmentId: string, pin: string): Promise<void> {
  const trimmed = pin.trim();
  if (!/^\d{4}$/.test(trimmed)) {
    throw new Error('Enter the traveler’s 4-digit Pickup PIN.');
  }

  const fn = httpsCallable(getFirebaseFunctions(), 'verifyPickupHandshake');
  await fn({ assignmentId, pin: trimmed });
}

export async function broadcastDriverGps(params: {
  driverUid: string;
  driverDocId?: string;
  operatorId?: string;
  assignmentId: string;
  latitude: number;
  longitude: number;
}): Promise<void> {
  const db = getFirebaseFirestore();
  await Promise.all([
    setDoc(
      doc(db, 'driverLocations', params.driverUid),
      {
        driverId: params.driverUid,
        driverDocId: params.driverDocId || params.driverUid,
        operatorId: params.operatorId || '',
        assignmentId: params.assignmentId,
        latitude: params.latitude,
        longitude: params.longitude,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    ),
    updateDoc(doc(db, 'assignments', params.assignmentId), {
      driverLocation: {
        latitude: params.latitude,
        longitude: params.longitude,
        updatedAt: new Date().toISOString(),
      },
      updatedAt: serverTimestamp(),
    }).catch(() => undefined),
  ]);
}
