/**
 * Stub for '@/src/services/DirectionsService'.
 * The logic test drives the result via globalThis.__mockDirectionsResult so
 * both the "routing available" and "routing unavailable" paths are testable.
 */
export async function fetchDirections() {
  return (globalThis).__mockDirectionsResult ?? null;
}
