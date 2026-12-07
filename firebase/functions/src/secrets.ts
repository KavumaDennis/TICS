/**
 * secrets.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Single authoritative Firebase Functions v2 Secret Manager parameter registry.
 * Importing from one module avoids duplicate `defineSecret(...)` declarations
 * across Cloud Function entrypoints during manifest extraction and deployment.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { defineSecret } from 'firebase-functions/params';

export const GEMINI_API_KEY = defineSecret('GEMINI_API_KEY');
export const OPENWEATHER_API_KEY = defineSecret('OPENWEATHER_API_KEY');
export const AVIATIONSTACK_API_KEY = defineSecret('AVIATIONSTACK_API_KEY');
export const AERODATABOX_API_KEY = defineSecret('AERODATABOX_API_KEY');
export const FLIGHT_WEBHOOK_SECRET = defineSecret('FLIGHT_WEBHOOK_SECRET');
export const PEXELS_API_KEY = defineSecret('PEXELS_API_KEY');
export const TICKETMASTER_API_KEY = defineSecret('TICKETMASTER_API_KEY');
export const FLW_SECRET_KEY = defineSecret('FLW_SECRET_KEY');
export const FLW_WEBHOOK_SECRET_HASH = defineSecret('FLW_WEBHOOK_SECRET_HASH');
