/**
 * lastMileTypes.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Type definitions for the Country-wide Last Mile Travel Assistance System.
 * All collections used by the traveler app, operator dashboard, and driver app.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { Id } from './types';

/* ── Tour Operators (from operators collection, same as web portal) ──────── */

export interface OperatorGalleryImage {
  id: string;
  url: string;
  storagePath?: string;
  order?: number;
  isPrimary?: boolean;
  uploadedAt?: any;
}

export interface OperatorGallery {
  images?: OperatorGalleryImage[];
  coverImageUrl?: string;
  imageCount?: number;
  updatedAt?: any;
}

export interface OperatorDoc {
  id?: string;
  name: string;
  email: string;
  role?: 'operator' | 'admin';
  lodgeName?: string;
  phone?: string;
  description?: string;
  rating?: number;
  averageRating?: number;
  totalRatings?: number;
  languages?: string[];
  country?: string;
  operatingCountries?: string[];
  logoUrl?: string;
  profileImage?: string;
  website?: string;
  availableDrivers?: number;
  active?: boolean;
  services?: string[];
  priceFrom?: number;
  priceCurrency?: string;
  servicePricing?: Record<string, number>;
  fleetSize?: number;
  avgResponseMinutes?: number | null;
  acceptanceRate?: number | null;
  completedBookings?: number;
  completionRate?: number | null;
  contactPhone?: string;
  contactEmail?: string;
  location?: string;
  gallery?: OperatorGallery;
  createdAt?: any;
  updatedAt?: any;
}

/* ── Traveler ↔ Operator Relationship ────────────────────────────────────── */

export interface TravelerOperatorDoc {
  id?: string;
  travelerId: Id;
  operatorId: Id;
  operatorName?: string;
  operatorPhone?: string;
  operatorLogo?: string;
  travelerName?: string;
  tripId: Id;
  assignedAt: any;
  active: boolean;
  updatedAt?: any;
}

/* ── Trip Recovery Plans (traveler app ↔ operator portal) ────────────────── */

export type RecoveryDisruptionType =
  | 'flight_delayed'
  | 'flight_cancelled'
  | 'flight_diverted'
  | 'weather_severe'
  | 'late_arrival'
  | 'missed_pickup'
  | 'traffic_delay'
  | 'none';

export type RecoveryBasis = 'verified' | 'estimate' | 'suggestion';

export interface RecoveryActionDoc {
  id: string;
  label: string;
  description: string;
  target: 'traveler' | 'operator' | 'driver' | 'hotel';
  completed: boolean;
  icon: string;
  /** verified = backed by live provider data; estimate = computed heuristic; suggestion = AI/template recommendation */
  basis: RecoveryBasis;
  estimatedMinutes: number | null;
  estimatedCost: string | null;
  feasibility: 'high' | 'medium' | 'low';
}

export type RecoveryPlanStatus =
  | 'active'
  | 'accepted'
  | 'completed'
  | 'dismissed'
  | 'assistance_requested';

/**
 * Immutable snapshot of a plan generation, archived when a subsequent
 * disruption supersedes the current plan (one plan doc per trip, history
 * preserved — no duplicate plans, no lost actions).
 */
export interface RecoveryPlanSnapshot {
  disruption: RecoveryPlanDoc['disruption'];
  actions: RecoveryActionDoc[];
  newETA: string | null;
  summary: string;
  status: RecoveryPlanStatus;
  assistanceMessage?: string | null;
  operatorResponse?: { note: string; respondedAt: any } | null;
  archivedAt: any;
}

export interface RecoveryPlanDoc {
  id?: string;
  tripId: Id;
  travelerId: Id;
  /** Active tour operator for this trip, if one is assigned (portal reads via this). */
  operatorId: Id | null;
  disruption: {
    type: RecoveryDisruptionType;
    severity: 'critical' | 'warning' | 'info';
    title: string;
    message: string;
    detectedAt: string;
    /** verified = detected from provider data (aviationstack/openweather); suggestion = from AI/system alert */
    basis: RecoveryBasis;
    details: Record<string, any>;
  };
  actions: RecoveryActionDoc[];
  newETA: string | null;
  summary: string;
  status: RecoveryPlanStatus;
  assistanceMessage?: string | null;
  operatorResponse?: { note: string; respondedAt: any } | null;
  /** Prior plan generations, oldest first — appended on every plan refresh. */
  history?: RecoveryPlanSnapshot[];
  createdAt: any;
  updatedAt?: any;
}

/* ── Ride Requests (traveler-initiated) ──────────────────────────────────── */

export interface RideRequestDoc {  id?: string;
  travelerId: Id;
  operatorId: Id;
  tripId: Id;
  pickupLocation: string;
  pickupLat?: number;
  pickupLng?: number;
  destination: string;
  destinationLat?: number;
  destinationLng?: number;
  notes?: string;
  status: 'pending' | 'accepted' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';
  createdAt: any;
  updatedAt?: any;
}

/* ── Rides (completed ride records) ──────────────────────────────────────── */

export interface RideDoc {
  id?: string;
  travelerId: Id;
  operatorId: Id;
  operatorName?: string;
  tripId: Id;
  rideRequestId?: Id;
  assignmentId?: Id;
  driverId?: Id;
  driverName?: string;
  driverPhone?: string;
  vehicle?: string;
  plateNumber?: string;
  pickupLocation: string;
  pickupLat?: number;
  pickupLng?: number;
  destination: string;
  destinationLat?: number;
  destinationLng?: number;
  distanceMeters?: number;
  durationSeconds?: number;
  fare?: number;
  currency?: string;
  status: 'in_progress' | 'completed' | 'cancelled';
  startedAt?: any;
  completedAt?: any;
  createdAt: any;
}

/* ── Live Traveler Location (updated every few seconds) ──────────────────── */

export interface TravelerLocationDoc {
  travelerId: Id;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
  timestamp: any;
}

/* ── Live Driver Location (updated every few seconds) ────────────────────── */

export interface DriverLocationDoc {
  driverId: Id;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  timestamp: any;
}

/* ── Notifications (Firestore-based) ─────────────────────────────────────── */

export interface NotificationDoc {
  id?: string;
  userId: Id;
  userType: 'traveler' | 'operator' | 'driver';
  type:
    | 'operator_accepted'
    | 'driver_assigned'
    | 'driver_arriving'
    | 'driver_arrived'
    | 'ride_started'
    | 'near_destination'
    | 'ride_completed'
    | 'new_traveler'
    | 'ride_requested'
    | 'traveler_arrived'
    | 'new_assignment'
    | 'ride_cancelled'
    | 'destination_updated'
    | 'travel_request'
    | 'travel_request_response'
    | 'travel_request_confirmed'
    | 'travel_request_completed'
    | 'recovery_plan'
    | 'recovery_assistance'
    | 'recovery_response';
  title: string;
  message: string;
  data?: Record<string, any>;
  read: boolean;
  createdAt: any;
}

/* ── Trip History (timeline entries) ─────────────────────────────────────── */

export interface TripHistoryDoc {
  id?: string;
  travelerId: Id;
  tripId: Id;
  type: 'flight_arrival' | 'hotel_checkin' | 'ride' | 'attraction' | 'meal' | 'other';
  title: string;
  subtitle?: string;
  location?: string;
  locationLat?: number;
  locationLng?: number;
  rideId?: Id;
  timestamp: any;
  order: number;
  createdAt: any;
}