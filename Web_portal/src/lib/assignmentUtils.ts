import type { AssignmentDoc } from '../types';

export type CanonicalAssignmentStatus =
  | 'assigned'
  | 'driver_en_route'
  | 'driver_arrived'
  | 'in_progress'
  | 'near_destination'
  | 'completed'
  | 'cancelled';

/** All status values (canonical + legacy aliases) considered an active pickup/ride. */
export const ACTIVE_ASSIGNMENT_STATUSES: AssignmentDoc['status'][] = [
  'assigned',
  'driver_en_route',
  'en_route',
  'driver_arrived',
  'arrived',
  'in_progress',
  'ride_started',
  'near_destination',
];

/** Normalizes legacy status aliases to canonical backend/mobile status enums. */
export function normalizeAssignmentStatus(status?: string | null): CanonicalAssignmentStatus {
  switch (status) {
    case 'en_route':
    case 'driver_en_route':
      return 'driver_en_route';
    case 'arrived':
    case 'driver_arrived':
      return 'driver_arrived';
    case 'ride_started':
    case 'in_progress':
      return 'in_progress';
    case 'near_destination':
      return 'near_destination';
    case 'completed':
      return 'completed';
    case 'cancelled':
      return 'cancelled';
    case 'assigned':
    default:
      return 'assigned';
  }
}

export function isActiveAssignmentStatus(status?: string | null): boolean {
  const norm = normalizeAssignmentStatus(status);
  return norm !== 'completed' && norm !== 'cancelled';
}

/** Safely extracts a displayable destination label whether stored as string or { name }. */
export function formatAssignmentDestination(
  destination?: string | { name?: string } | null,
  fallback = 'Destination pending',
): string {
  if (!destination) return fallback;
  if (typeof destination === 'string') return destination.trim() || fallback;
  if (typeof destination === 'object' && typeof destination.name === 'string') {
    return destination.name.trim() || fallback;
  }
  return fallback;
}
