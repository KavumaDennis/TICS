/**
 * OperatorAvailabilityService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Lightweight 10-minute cached index of verified TICS operators from Firestore.
 * Lets both the AI Discovery Feed and Interactive AI Discovery enrich cards
 * with live "N Verified Operators" badges without extra reads per card.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { collection, getDocs, limit, query } from 'firebase/firestore';
import { getFirebaseFirestore } from '@/src/firebase/firebaseApp';

interface OperatorIndexEntry {
  id: string;
  haystack: string;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
let cachedOperators: OperatorIndexEntry[] | null = null;
let cachedAt = 0;
let inflight: Promise<OperatorIndexEntry[]> | null = null;

async function loadVerifiedOperators(): Promise<OperatorIndexEntry[]> {
  if (cachedOperators && Date.now() - cachedAt < CACHE_TTL_MS) {
    return cachedOperators;
  }
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const db = getFirebaseFirestore();
      const snap = await getDocs(query(collection(db, 'operators'), limit(60)));
      const entries: OperatorIndexEntry[] = [];

      for (const docSnap of snap.docs) {
        const op: any = docSnap.data();
        const isVerified =
          op?.verified === true ||
          op?.verificationStatus === 'approved' ||
          op?.status === 'active';
        if (!isVerified) continue;

        const hay = [
          op?.companyName,
          op?.name,
          op?.city,
          op?.country,
          op?.region,
          ...(Array.isArray(op?.serviceAreas) ? op.serviceAreas : []),
          ...(Array.isArray(op?.specialties) ? op.specialties : []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        entries.push({ id: docSnap.id, haystack: hay });
      }

      cachedOperators = entries;
      cachedAt = Date.now();
      return entries;
    } catch {
      return cachedOperators ?? [];
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

export const OperatorAvailabilityService = {
  /**
   * Ensure verified operator index is loaded (10-min TTL).
   */
  async warmIndex(): Promise<void> {
    await loadVerifiedOperators();
  },

  /**
   * Synchronously count verified TICS operators matching a destination name or country.
   * Returns 0 if index is not yet warmed or no match exists.
   */
  countForPlace(name?: string, country?: string): number {
    if (!cachedOperators || cachedOperators.length === 0) return 0;
    const terms = [name, country]
      .map((t) => String(t ?? '').trim().toLowerCase())
      .filter((t) => t.length >= 3);
    if (terms.length === 0) return 0;

    let count = 0;
    for (const op of cachedOperators) {
      if (terms.some((term) => op.haystack.includes(term))) {
        count++;
      }
    }
    return count;
  },
};
