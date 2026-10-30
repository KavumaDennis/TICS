/**
 * firestore/index.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Barrel exports for the Firestore Explore data layer.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export {
  FirestoreExploreRepository,
  type ExploreDataset,
  type DatasetDiagnostics,
} from './FirestoreExploreRepository';
export {
  normalizeFirestoreDestination,
  extractImageFields,
  extractCoordinates,
  hasUsableImage,
  type FirestoreImageFields,
} from './FirestoreExploreNormalizer';
