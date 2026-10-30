/**
 * logExploreNavigation.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Single navigation diagnostic for the Explore release.
 *
 * Every Explore surface (Trending, Popular, Weekend Escapes, Categories,
 * Category screens, View All screens and Search) funnels its destination taps
 * through this helper so the log always proves which destination the user
 * opened, which id the detail screen will request and which source served it.
 *
 *   [ExploreNavigation]
 *   Destination selected:
 *   id=paris
 *   name=Paris
 *   source=firestore
 *
 * The id logged here is the ONLY id the detail screen is asked for — the same
 * stable Firestore document id (`destinations/{id}`) used by every card, so
 * Trending → View All → Detail never diverges.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { isExploreFirestoreMode } from '@/src/modules/explore/config/exploreConfig';

/** Log one destination selection (called from every destination tap handler). */
export function logExploreDestinationNavigation(
  destinationId: string | undefined | null,
  name?: string | null
): void {
  if (!destinationId) return;
  console.log(
    '[ExploreNavigation]\n' +
      'Destination selected:\n' +
      `id=${destinationId}\n` +
      `name=${name || '(unknown)'}\n` +
      `source=${isExploreFirestoreMode() ? 'firestore' : 'providers'}`
  );
}

/** Log a "View All" / "See All" section entry (Trending, Popular, Weekend, …). */
export function logExploreViewAll(section: string, count?: number): void {
  console.log(
    `[ExploreNavigation] View All → section="${section}"${
      typeof count === 'number' ? ` count=${count}` : ''
    } source=${isExploreFirestoreMode() ? 'firestore' : 'providers'}`
  );
}
