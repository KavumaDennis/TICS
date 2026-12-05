export interface OperatorGalleryImage {
  id: string;
  url: string;
  storagePath: string;
  order: number;
  isPrimary: boolean;
  uploadedAt?: any;
}

export interface OperatorGallery {
  images: OperatorGalleryImage[];
  coverImageUrl?: string;
  imageCount?: number;
  updatedAt?: any;
}

export interface OperatorUser {
  uid?: string;
  name: string;
  email: string;
  role: 'operator' | 'admin';
  lodgeName?: string;
  country?: string;
  operatingCountries?: string[];
  services?: string[];
  // Optional operator profile fields, editable via OperatorProfilePage and
  // stored on the operator's Firestore record (users/{uid}, synced to operators/{uid}).
  // Optional because registration does not set them and existing records may lack them.
  logoUrl?: string;
  description?: string;
  location?: string;
  contactPhone?: string;
  contactEmail?: string;
  website?: string;
  languages?: string[];
  availableDrivers?: number;
  priceFrom?: number;
  priceCurrency?: string;
  servicePricing?: Record<string, number>;
  fleetSize?: number;
  rating?: number | null;
  reviewCount?: number | null;
  averageRating?: number | null;
  totalRatings?: number | null;
  verifiedTier?: 'premier' | 'verified' | null;
  avgResponseMinutes?: number | null;
  acceptanceRate?: number | null;
  completedBookings?: number;
  completionRate?: number | null;
  gallery?: OperatorGallery;
  createdAt?: any;
  updatedAt?: any;
}

export interface TripDoc {
  userId: string;
  title: string;
  from: string;
  to: string;
  departureTime: string;
  arrivalTime: string;
  airline?: string;
  flightNumber?: string;
  status?: 'upcoming' | 'boarding' | 'active' | 'airborne' | 'arriving' | 'completed' | 'canceled' | 'delayed';
  monitoringEnabled?: boolean;
  monitoringStatus?: 'on_track' | 'at_risk' | 'unknown';
  lastMileStatus?: 'scheduled' | 'none' | 'in_progress' | 'completed' | 'assigned' | 'pending';
  assignmentId?: string;
  assignedDriverId?: string;
  pickupEta?: string;
  destination?: string;
  destinationAirport?: string;
  hotels?: Array<{ name?: string; lat?: number; lng?: number }>;
  destinations?: Array<{ city?: string; country?: string; lat?: number; lng?: number }>;
  createdAt?: any;
  updatedAt?: any;
}

export interface DriverDoc {
  id?: string;
  driverUid?: string | null;
  email?: string | null;
  name: string;
  phone: string;
  vehicle: string;
  plateNumber: string;
  licenseNumber?: string | null;
  active: boolean;
  online?: boolean;
  lodgeId?: string;
  operatorId?: string;
  createdAt?: any;
}

export interface AssignmentDoc {
  id?: string;
  tripId: string;
  travelerId: string;
  travelerName?: string;
  operatorId?: string;
  operatorName?: string;
  driverId?: string;
  driverUid?: string | null;
  driverName: string;
  driverPhone: string;
  vehicle: string;
  plateNumber: string;
  eta: string;
  assignedBy: string;
  assignedAt: any;
  status: 'assigned' | 'en_route' | 'driver_en_route' | 'arrived' | 'completed' | 'cancelled' | 'driver_arrived' | 'ride_started' | 'in_progress' | 'near_destination';
  pickupLocation?: string;
  notes?: string;
  phone?: string;

  // Ride tracking fields (updated by traveler/driver app & ecosystem functions)
  driverArrivedAt?: any;
  rideStartedAt?: any;
  completedAt?: any;
  destination?: string | { name?: string };
  destinationLat?: number;
  destinationLng?: number;
  currentLat?: number;
  currentLng?: number;
  driverLocation?: { latitude?: number; longitude?: number; lat?: number; lng?: number; updatedAt?: any };
  distanceRemaining?: number;
  rideDurationSeconds?: number;
  finalDistanceMeters?: number;
  pickupPin?: string;
  handshakeVerifiedAt?: any;
  handshakeVerifiedBy?: string;
  pickupShiftedMinutes?: number;
  rideRequestId?: string;
  flightDisruption?: {
    type?: string;
    delayMinutes?: number;
    acknowledgedAt?: any;
    acknowledgedBy?: string;
    [key: string]: any;
  };
  updatedAt?: any;
}

export interface AlertDoc {
  userId: string;
  tripId: string;
  type: 'flight_delay' | 'gate_change' | 'cancellation' | 'severe_weather' | 'traffic' | 'advisory';
  severity: 'critical' | 'warning' | 'info';
  riskScore: number;
  probability: number;
  explanation: string;
  active: boolean;
  read: boolean;
  generatedAt?: any;
}

export interface RecommendationDoc {
  userId: string;
  tripId: string;
  title: string;
  message: string;
  kind: 'action' | 'smart_tip' | 'alternative_route' | 'alternative_flight' | 'transport';
  payload?: Record<string, any>;
  createdAt?: any;
}

/**
 * Traveler "Describe Your Trip" request (collection: travelRequests).
 * Created by the mobile app, responded to by the operator portal.
 * Must stay in sync with frontend/src/firebase/travelRequestTypes.ts.
 */
export interface TravelRequest {
  id: string;
  travelerId: string;
  travelerName?: string | null;
  operatorId: string;
  operatorName?: string;
  tripId?: string | null;
  destination: string;
  destinationCountry?: string;
  destinationId?: string | null;
  departureDate: string;
  returnDate?: string | null;
  travelers: number;
  tripType: string;
  services: string[];
  otherServiceDetails?: string;
  budgetMin?: number | null;
  budgetMax?: number | null;
  currency?: string | null;
  notes?: string;
  status: 'pending' | 'accepted' | 'confirmed' | 'completed' | 'declined' | 'cancelled';
  operatorResponse?: {
    decision: 'accepted' | 'declined';
    message?: string | null;
    proposedPrice?: number | null;
    currency?: string | null;
    timeline?: string | null;
    respondedAt: any;
  } | null;
  confirmedAt?: any;
  completedAt?: any;
  createdAt: any;
  updatedAt?: any;
}

/**
 * Traveler trip recovery plan (collection: recoveryPlans, doc id = tripId).
 * Created by the mobile app from monitoring signals; the operator portal can
 * only add an operatorResponse note — plan status/actions are traveler-owned.
 * Must stay in sync with frontend/src/firebase/lastMileTypes.ts.
 */
export interface RecoveryPlanDoc {
  id?: string;
  tripId: string;
  travelerId: string;
  operatorId: string | null;
  disruption: {
    type: string;
    severity: 'critical' | 'warning' | 'info';
    title: string;
    message: string;
    detectedAt: string;
    basis: 'verified' | 'estimate' | 'suggestion';
    details?: Record<string, any>;
  };
  actions: Array<{
    id: string;
    label: string;
    description: string;
    target: string;
    completed: boolean;
    icon?: string;
    basis: 'verified' | 'estimate' | 'suggestion';
    estimatedMinutes: number | null;
    estimatedCost: string | null;
    feasibility: 'high' | 'medium' | 'low';
  }>;
  newETA: string | null;
  summary: string;
  status: 'active' | 'accepted' | 'completed' | 'dismissed' | 'assistance_requested';
  assistanceMessage?: string | null;
  operatorResponse?: { note: string; respondedAt: any } | null;
  /** Prior plan generations, oldest first — appended on every plan refresh. */
  history?: Array<{
    disruption: RecoveryPlanDoc['disruption'];
    actions: RecoveryPlanDoc['actions'];
    newETA: string | null;
    summary: string;
    status: 'active' | 'accepted' | 'completed' | 'dismissed' | 'assistance_requested';
    assistanceMessage?: string | null;
    operatorResponse?: { note: string; respondedAt: any } | null;
    archivedAt: any;
  }>;
  createdAt?: any;
  updatedAt?: any;
}