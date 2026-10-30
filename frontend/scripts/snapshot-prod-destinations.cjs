/**
 * snapshot-prod-destinations.cjs
 * ─────────────────────────────────────────────────────────────────────────────
 * READ-ONLY snapshot of the LIVE Firestore `destinations` collection.
 *
 * It performs no writes whatsoever (no Firestore write, no Storage upload) and
 * prints no credentials — it only serializes the documents so the release can be
 * verified offline against the REAL data:
 *
 *   npm run explore:snapshot      → frontend/scripts/.prod-destinations.json
 *   npm run verify:prod           → replays that snapshot through the real modules
 *
 * Firestore Timestamps are written as `{ __timestamp: <iso> }` and rehydrated by
 * the verification script into the `{ toDate() }` shape the normalizer expects.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const path = require('path');
const fs = require('fs');
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const SERVICE_ACCOUNT_PATH = path.join(__dirname, '..', 'serviceAccountKey.json');
if (!fs.existsSync(SERVICE_ACCOUNT_PATH)) {
  console.error('[ExploreSnapshot] ❌ Missing frontend/serviceAccountKey.json');
  process.exit(1);
}

const serviceAccount = require(SERVICE_ACCOUNT_PATH);
admin.initializeApp({
  credential: admin.cert(serviceAccount),
  projectId: serviceAccount.project_id,
});

const OUT_PATH = path.join(__dirname, '.prod-destinations.json');

/** Convert Firestore values to JSON-safe values (timestamps stay rehydratable). */
function jsonSafe(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (typeof value === 'object') {
    if (typeof value.toDate === 'function') {
      return { __timestamp: value.toDate().toISOString() };
    }
    // Firestore GeoPoint → plain coordinates.
    if (typeof value.latitude === 'number' && typeof value.longitude === 'number') {
      return { lat: value.latitude, lng: value.longitude };
    }
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = jsonSafe(entry);
    return out;
  }
  return value;
}

(async () => {
  const snap = await getFirestore().collection('destinations').get();
  const documents = snap.docs.map((doc) => ({ id: doc.id, data: jsonSafe(doc.data()) }));
  fs.writeFileSync(
    OUT_PATH,
    JSON.stringify(
      { count: documents.length, snapshotAt: new Date().toISOString(), documents },
      null,
      2
    ),
    'utf8'
  );
  console.log(
    `[ExploreSnapshot] ✅ ${documents.length} destinations → ${path.relative(process.cwd(), OUT_PATH)}`
  );
  console.log('[ExploreSnapshot] Read-only: nothing was written to Firestore or Storage.');
  process.exit(0);
})().catch((error) => {
  console.error('[ExploreSnapshot] ❌ Fatal:', error?.message || error);
  process.exit(1);
});
