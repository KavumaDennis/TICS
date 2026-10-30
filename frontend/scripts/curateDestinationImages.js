/**
 * curateDestinationImages.js
 * ─────────────────────────────────────────────────────────────────────────────
 * FIRESTORE EXPLORE DATASET — IMAGE CURATION (release tooling).
 *
 *   Wikipedia/Wikimedia (destination-specific photo)
 *            ↓ download bytes
 *   Firebase Storage  destination_images/{destinationId}/cover.jpg
 *                     destination_images/{destinationId}/gallery_N.jpg
 *            ↓ public download URL
 *   Firestore  destinations/{destinationId}.coverImage + .images[]
 *            ↓
 *   Explore cards · View All · Destination Detail gallery
 *
 * Why this exists: the Firestore `destinations` collection describes each
 * curated destination (description, tips, categories, coordinates) but the
 * seeded records carry NO image, and Google Places photos are unavailable in
 * this release (billing blocked) while OSM imagery is not acceptable. This
 * script gives every destination its OWN image, uploaded through the project's
 * Firebase Storage, so the APK renders real photos with no third-party image
 * API at runtime.
 *
 * It never invents destination data: the photo is resolved from the
 * destination's own name/coordinates — Wikipedia geosearch around its
 * coordinates, the destination's own article (representative image AND the
 * photos used inside the article body), and "<name> <country>" search — and the
 * destination that cannot be resolved is REPORTED, not replaced with another
 * destination's image. Flags, coats of arms, maps, logos and icons are rejected
 * (`isLikelyPhoto`) so a country article's flag can never become a card image.
 * Transient network failures are retried (`REQUEST_RETRIES`) so a timeout is
 * never recorded as "this destination has no photo".
 *
 * Prerequisites (same convention as scripts/seedCategories.js):
 *   1. Service account key: frontend/serviceAccountKey.json
 *      (Firebase Console → Project Settings → Service Accounts → Generate key)
 *      or set GOOGLE_APPLICATION_CREDENTIALS.
 *   2. The project's default Storage bucket must exist.
 *
 * Usage:
 *   node scripts/curateDestinationImages.js                 # curate everything
 *   node scripts/curateDestinationImages.js --dry-run       # report only
 *   node scripts/curateDestinationImages.js --limit=5       # first 5 only
 *   node scripts/curateDestinationImages.js --id=FR_Paris   # one destination
 *   node scripts/curateDestinationImages.js --force         # re-curate all
 *   node scripts/curateDestinationImages.js --dry-run --verbose   # show the photo
 *   node scripts/curateDestinationImages.js --direct       # store source URLs (no Storage)
 *
 * Storage vs direct: uploading needs Cloud Storage for Firebase (Blaze plan). On
 * a project whose billing account is disabled every upload returns
 * `403 The billing account for the owning project is disabled in state absent`,
 * so nothing is written for those destinations (they are reported) — `--direct`
 * stores the resolved Wikimedia photo URLs in Firestore instead, which the app
 * renders directly and which needs no billing.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const path = require('path');
const fs = require('fs');

/* ── Args ───────────────────────────────────────────────────────────────────── */

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const FORCE = args.includes('--force');
/**
 * `--direct` stores the resolved Wikimedia photo URLs in Firestore WITHOUT
 * uploading to Firebase Storage.
 *
 * Needed because Cloud Storage for Firebase requires the Blaze plan: on a
 * project whose billing account is disabled (`403 The billing account for the
 * owning project is disabled in state absent`) every upload fails, while
 * Firestore writes keep working. The app renders these https URLs directly (and
 * still falls back to the bundled asset when offline).
 */
const DIRECT = args.includes('--direct');
/** Print the resolved photo URL for each destination (release sign-off). */
const VERBOSE = args.includes('--verbose');
const LIMIT = (() => {
  const a = args.find((x) => x.startsWith('--limit='));
  const n = a ? Number.parseInt(a.split('=')[1], 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : Infinity;
})();
const ONLY_ID = (() => {
  const a = args.find((x) => x.startsWith('--id='));
  return a ? a.split('=')[1] : null;
})();

const STORAGE_ROOT = 'destination_images';
const MAX_GALLERY = 4;
const REQUEST_TIMEOUT_MS = 12_000;
/**
 * Transient network failures must NEVER be recorded as "this destination has no
 * photo": a timeout/5xx is retried before a destination is reported unresolved
 * (the Wikimedia API is flaky from some networks — e.g. MV_Maldives failed once
 * with UND_ERR_CONNECT_TIMEOUT and resolved fine on the next attempt).
 */
const REQUEST_RETRIES = 3;
const RETRY_BACKOFF_MS = 500;
const USER_AGENT = 'TICS/1.0 (destination curation; https://tics.app)';

/* ── Firebase Admin ─────────────────────────────────────────────────────────── */

let admin;
try {
  admin = require('firebase-admin');
} catch (e) {
  console.error('[CurateImages] ❌ firebase-admin is not installed in frontend/');
  console.error('[CurateImages] Run: cd frontend && npm install firebase-admin');
  process.exit(1);
}

// firebase-admin v13+/v14 removed the legacy namespace accessors on the
// default export (credential, firestore, storage). Use the modular subpath
// APIs instead — same pattern as frontend/src/scripts/seedDestinations.js.
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');

const SERVICE_ACCOUNT_PATH = path.join(__dirname, '..', 'serviceAccountKey.json');
let serviceAccount = null;
if (fs.existsSync(SERVICE_ACCOUNT_PATH)) {
  try {
    serviceAccount = require(SERVICE_ACCOUNT_PATH);
  } catch (e) {
    console.warn('[CurateImages] ⚠ Could not load serviceAccountKey.json:', e.message);
  }
}

const HAS_APPLICATION_DEFAULT =
  typeof process.env.GOOGLE_APPLICATION_CREDENTIALS === 'string' &&
  fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS);

if (!serviceAccount && !HAS_APPLICATION_DEFAULT) {
  console.error('[CurateImages] ❌ Firebase credentials not found.');
  console.error('[CurateImages] Expected: frontend/serviceAccountKey.json');
  console.error('[CurateImages] (or set GOOGLE_APPLICATION_CREDENTIALS to a service account key)');
  console.error('[CurateImages] Download: Firebase Console → Project Settings → Service Accounts → Generate new private key');
  process.exit(1);
}

const PROJECT_ID =
  (serviceAccount && serviceAccount.project_id) ||
  process.env.FIREBASE_PROJECT_ID ||
  process.env.GCLOUD_PROJECT ||
  'tics-455d5';

if (!admin.getApps().length) {
  admin.initializeApp({
    credential: serviceAccount ? admin.cert(serviceAccount) : admin.applicationDefault(),
    projectId: PROJECT_ID,
    storageBucket: `${PROJECT_ID}.firebasestorage.app`,
  });
  console.log(
    `[CurateImages] Firebase initialized (${serviceAccount ? 'serviceAccountKey.json' : 'GOOGLE_APPLICATION_CREDENTIALS'})`
  );
}

const db = getFirestore();
const bucket = getStorage().bucket();
const DESTINATIONS = 'destinations';

/* ── Small helpers ──────────────────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithTimeout(url, asJson = true, attempt = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: asJson ? 'application/json' : '*/*' },
      signal: controller.signal,
    });
    if (!res.ok) {
      // Retry server-side failures; a 404 is final.
      if (res.status >= 500 && attempt < REQUEST_RETRIES) {
        clearTimeout(timer);
        return retry(url, asJson, attempt);
      }
      return null;
    }
    return asJson ? await res.json() : Buffer.from(await res.arrayBuffer());
  } catch {
    // Network/timeout failure → retry with backoff instead of reporting the
    // destination as image-less.
    if (attempt < REQUEST_RETRIES) {
      clearTimeout(timer);
      return retry(url, asJson, attempt);
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Sleep, then re-issue the same request with the next attempt number. */
async function retry(url, asJson, attempt) {
  await sleep(RETRY_BACKOFF_MS * attempt);
  return fetchWithTimeout(url, asJson, attempt + 1);
}

const isValidUrl = (v) =>
  typeof v === 'string' &&
  (/^https?:\/\//i.test(v.trim()) || /^gs:\/\//i.test(v.trim()));

/** Every image field shape the Explore normalizer understands. */
function existingImageUrls(doc) {
  const out = [];
  const push = (v) => {
    if (isValidUrl(v)) out.push(String(v).trim());
  };
  push(doc.coverImage);
  push(doc.imageUrl);
  push(doc.image);
  push(doc.photoUrl);
  push(doc.photo);
  push(doc.heroImage);
  if (Array.isArray(doc.images)) {
    for (const item of doc.images) {
      if (typeof item === 'string') push(item);
      else if (item && typeof item === 'object') push(item.url || item.uri);
    }
  }
  if (Array.isArray(doc.photos)) {
    for (const item of doc.photos) {
      if (typeof item === 'string') push(item);
      else if (item && typeof item === 'object') push(item.url);
    }
  }
  if (Array.isArray(doc.gallery)) {
    for (const item of doc.gallery) {
      if (typeof item === 'string') push(item);
      else if (item && typeof item === 'object') push(item.url);
    }
  }
  return Array.from(new Set(out));
}

/* ── Image resolution (destination-specific, keyless) ───────────────────────── */

const WIKI_API = 'https://en.wikipedia.org/w/api.php';

/**
 * Wikimedia API responses append `utm_*` tracking parameters to image URLs.
 * They are stripped before a URL is written to Firestore — never for Firebase
 * Storage URLs, where the query string carries the download token.
 */
function stripTracking(url) {
  return String(url).split('?')[0];
}

/**
 * Wikimedia files that are NOT destination photos.
 *
 * Wikipedia's representative page image for a COUNTRY/REGION article is very
 * often its FLAG (e.g. `File:Flag of Maldives.svg`) and search results are full
 * of maps, coats of arms, logos and icons. Curating one of those would put a
 * flag on an Explore card, so they are rejected by name and by file type.
 * (This is why MV_Maldives resolved nothing: geosearch returned 0 pages for the
 * country's centroid coordinates and the only page image was the flag SVG.)
 */
const NON_PHOTO_PATTERN = new RegExp(
  [
    // Flags / coats of arms: "Flag of Maldives.svg", "1920px-Flag of X.png"
    '(?:^|[\\s_(.-])flag(?:[\\s_().-]|$)',
    'coat[_ ]of[_ ]arms',
    // Maps, plans and scanned documents ("Carte de France …", "…BUA2011.png")
    '(?:locator|location|relief|blank|political|physical|topographic|orthographic)[_ ]?(?:map|projection)',
    '(?:^|[\\s_(.-])(?:carte|karte|mapa|mappa|plano|map)(?:[\\s_().-]|$)',
    'engraving|lithograph|woodcut|etching|manuscript|btv1b|gallica|bua\\d|built[_ ]?up',
    // Historic plates are usually bad covers ("…March1871.jpg")
    '(?:^|[^0-9])1[5-9]\\d\\d(?:[^0-9]|$)',
    // Badges, logos, UI icons and data graphics
    '(?:^|[\\s_(.-])(?:logo|wordmark|emblem|seal|icon|symbol|banner|pictogram|diagram|schematic|chart|charts|graph|graphs|collage|montage)(?:[\\s_().-]|$)',
    'disambig|question[_ ]book|padlock|wiki[_ ]letter|ambox|nuvola|anticon|edit[_ ]icon',
    // Infrastructure, documents and people — never a destination cover
    '(?:^|[\\s_(.-])(?:metro|subway|underground|tram|trolleybus|railway|rail|station|airport|terminal|runway|apron|highway|motorway|expressway|flyover|interchange|parking|portrait|selfie|protest|demonstration|riot|funeral|construction|scaffolding|demolition|graffiti|poster|advertisement|banknote|coin|stamp|plaque|signpost|streetlight|combat|battle|barricade|soldier|military|troops|warship)(?:[\\s_().-]|$)',
    'street[_ ]sign|road[_ ]sign|postage[_ ]stamp',
  ].join('|'),
  'i'
);

/** Raster-only file types the app can actually render. */
const NON_RASTER_EXTENSION = /\.(svg|tif|tiff|gif|pdf|ogv|ogg|webm|mp4|xcf|djvu)(\?|$)/i;

/** URL-decode a file name without throwing on malformed escapes. */
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The file name of a URL (or the `File:` title itself). */
function fileNameOf(value) {
  const withoutQuery = value.split('?')[0];
  return safeDecode(withoutQuery.split('/').filter(Boolean).pop() || withoutQuery);
}

/**
 * Commons thumbnail URLs are prefixed with the rendered width ("1920px-Foo.jpg");
 * the prefix is not part of the file's name and would hide year patterns.
 */
function stripThumbPrefix(fileName) {
  return fileName.replace(/^\d{2,4}px-/i, '');
}

/**
 * True when a URL or `File:` title looks like a real destination photograph.
 *
 * Only the FILE NAME is inspected — a Wikimedia URL's host/path legitimately
 * contains "wikimedia"/"commons", which must never disqualify a photo.
 */
function isLikelyPhoto(candidate) {
  if (typeof candidate !== 'string') return false;
  const value = candidate.trim();
  if (!value) return false;
  if (NON_RASTER_EXTENSION.test(value)) return false;
  const fileName = stripThumbPrefix(fileNameOf(value));
  return !NON_PHOTO_PATTERN.test(fileName);
}

/** Normalize a string for loose file-name matching ("Rio de Janeiro" → "riodejaneiro"). */
function normalizeForMatch(value) {
  return safeDecode(String(value || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Re-rank candidates so the COVER is most likely a landmark of THIS destination.
 *
 * Wikimedia photos of a landmark are almost always named after the place
 * ("Pitt Street Mall, Sydney.jpg", "Santorini kamari.jpg"), while geosearch
 * results around a city centroid are frequently transit/road pictures
 * ("Espanya L1 4000 2.jpg"). Candidates whose file name contains the
 * destination name (then the country) therefore lead the gallery; everything
 * else keeps its original, destination-specific order.
 */
function rankCandidates(urls, dest) {
  const nameKey = normalizeForMatch(dest.name);
  const countryKey = normalizeForMatch(dest.country);
  const cityKey = normalizeForMatch(dest.city);

  const score = (url) => {
    const file = normalizeForMatch(fileNameOf(url));
    if (nameKey && file.includes(nameKey)) return 0;
    if (cityKey && file.includes(cityKey)) return 1;
    if (countryKey && file.includes(countryKey)) return 2;
    return 3;
  };

  return urls
    .map((url, index) => ({ url, index, rank: score(url) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.url);
}

/** Chunk an array (Wikipedia accepts up to 50 titles per query). */
function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Resolve `File:` titles to displayable raster URLs.
 *
 * `iiurlwidth` returns a Commons-generated THUMBNAIL (`thumburl`), so the URL is
 * a normal JPEG/PNG the app can render (never an SVG original).
 */
async function fileTitlesToUrls(fileTitles) {
  const urls = [];
  for (const batch of chunk(fileTitles, 20)) {
    // eslint-disable-next-line no-await-in-loop
    const res = await fetchWithTimeout(
      `${WIKI_API}?action=query&titles=${batch.map(encodeURIComponent).join('%7C')}` +
        '&prop=imageinfo&iiprop=url&iiurlwidth=1600&format=json&redirects=1'
    );
    for (const page of Object.values(res?.query?.pages || {})) {
      const info = page?.imageinfo?.[0];
      const url = info?.thumburl || info?.url;
      if (isLikelyPhoto(url)) urls.push(url);
    }
  }
  return urls;
}

/**
 * The photos actually used INSIDE a Wikipedia article, in reading order.
 *
 * This is the strategy that gives country/region destinations (Maldives,
 * Singapore…) real photographs: the article body contains many photos while its
 * single representative `pageimage` is the flag.
 */
async function articlePhotoUrls(title) {
  const res = await fetchWithTimeout(
    `${WIKI_API}?action=query&titles=${encodeURIComponent(title)}` +
      '&prop=images&imlimit=60&format=json&redirects=1'
  );
  const fileTitles = [];
  for (const page of Object.values(res?.query?.pages || {})) {
    for (const image of page?.images || []) {
      const fileTitle = image?.title;
      if (typeof fileTitle !== 'string' || !fileTitle.startsWith('File:')) continue;
      if (!isLikelyPhoto(fileTitle)) continue;
      fileTitles.push(fileTitle);
    }
  }
  return fileTitlesToUrls(fileTitles);
}

/**
 * Collect candidate image URLs for ONE destination, most accurate first:
 *   1. Wikipedia geosearch around the destination's OWN coordinates
 *   2. Wikipedia page titled after the destination (representative image)
 *   3. Photos inside the destination's own article
 *   4. Wikipedia search "<name> <country>" (representative images)
 *   5. Photos inside the top search-result articles
 * Every candidate belongs to this destination or a place at its coordinates —
 * never another destination's photo — and non-photos (flags/maps/logos) are
 * rejected by `isLikelyPhoto`.
 */
async function resolveCandidates(dest) {
  const title = encodeURIComponent(dest.name || '');
  const urls = [];
  const pushUrl = (u) => {
    if (isLikelyPhoto(u) && /^https?:\/\//i.test(u)) urls.push(u);
  };
  const originalOf = (page) =>
    // ALWAYS prefer the sized thumbnail (pithumbsize=1600): a card must never
    // make the device download a 10–20MB Commons original.
    page?.thumbnail?.source || page?.original?.source || null;
  const pagesOf = (res) => Object.values(res?.query?.pages || {});

  // 1. Geosearch around the destination coordinates.
  if (typeof dest.lat === 'number' && typeof dest.lng === 'number') {
    const geo = await fetchWithTimeout(
      `${WIKI_API}?action=query&generator=geosearch&ggscoord=${dest.lat}%7C${dest.lng}` +
        '&ggsradius=10000&ggslimit=8&prop=pageimages&piprop=original%7Cthumbnail' +
        '&pithumbsize=1600&format=json&redirects=1'
    );
    for (const page of pagesOf(geo)) pushUrl(originalOf(page));
  }

  // 2. Exact page title.
  const byTitle = await fetchWithTimeout(
    `${WIKI_API}?action=query&titles=${title}&prop=pageimages&piprop=original%7Cthumbnail` +
      '&pithumbsize=1600&format=json&redirects=1'
  );
  for (const page of pagesOf(byTitle)) pushUrl(originalOf(page));

  // 3. Photos inside the destination's own article.
  for (const url of await articlePhotoUrls(dest.name || '')) pushUrl(url);

  // 4. Title search.
  const searchTerm = encodeURIComponent(
    [dest.name, dest.country].filter(Boolean).join(' ')
  );
  const bySearch = await fetchWithTimeout(
    `${WIKI_API}?action=query&generator=search&gsrsearch=${searchTerm}&gsrlimit=5` +
      '&prop=pageimages&piprop=original%7Cthumbnail&pithumbsize=1600' +
      '&format=json&redirects=1'
  );
  const searchPages = pagesOf(bySearch);
  for (const page of searchPages) pushUrl(originalOf(page));

  // 5. Photos inside the best search-result articles (first three only).
  for (const page of searchPages.slice(0, 3)) {
    if (typeof page?.title !== 'string') continue;
    for (const url of await articlePhotoUrls(page.title)) pushUrl(url);
  }

  // Cover first: prefer this destination's own landmark photos.
  return rankCandidates(Array.from(new Set(urls)), dest);
}

/** Download up to MAX_GALLERY distinct images for the destination. */
async function downloadImages(dest) {
  const candidates = await resolveCandidates(dest);
  const downloads = [];
  for (const url of candidates) {
    if (downloads.length >= MAX_GALLERY) break;
    const bytes = await fetchWithTimeout(url, false);
    if (!bytes || bytes.length < 5000) continue; // skip icons/placeholders
    if (downloads.some((d) => d.url === url)) continue;
    downloads.push({ url, bytes });
    await sleep(150); // be polite to the Wikimedia API
  }
  return downloads;
}

/* ── Firebase Storage upload ────────────────────────────────────────────────── */

/**
 * Upload one image to the project's Firebase Storage at
 *   destination_images/{destinationId}/{fileName}
 * and return the public download URL the app renders.
 */
async function upload(fileName, bytes, destinationId) {
  const objectPath = `${STORAGE_ROOT}/${destinationId}/${fileName}`;
  const file = bucket.file(objectPath);

  if (!DRY_RUN) {
    await file.save(bytes, {
      resumable: false,
      contentType: 'image/jpeg',
      metadata: {
        cacheControl: 'public, max-age=31536000',
        metadata: { destinationId, curatedBy: 'curateDestinationImages.js' },
      },
    });

    // Uniform bucket-level access blocks per-object ACLs; when that happens we
    // mint a long-lived download token instead so the URL still works.
    try {
      await file.makePublic();
    } catch {
      const [meta] = await file.getMetadata();
      const token = meta?.metadata?.firebaseStorageDownloadTokens;
      if (token) {
        return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(
          objectPath
        )}?alt=media&token=${token}`;
      }
    }
  }

  return `https://storage.googleapis.com/${bucket.name}/${objectPath}`;
}

/* ── Per-destination curation ───────────────────────────────────────────────── */

let storageFailures = 0;
/** Sticky flag: once Storage proves unusable, stop trying for every document. */
let storageDisabled = false;

/** Digest a Storage error into one actionable line. */
function describeStorageError(error) {
  const message = String(error?.message || error || '').replace(/\s+/g, ' ').trim();
  if (/billing account/i.test(message)) {
    return 'Firebase Storage requires the Blaze plan — this project\'s billing account is disabled';
  }
  if (error?.code === 403) return `permission denied (${message})`;
  return message || 'unknown error';
}

/** Report the first Storage failures, then a compact line for the rest. */
function logStorageFailure(error, id) {
  if (storageFailures === 1) {
    console.log(`[CurateImages] ⚠ Storage upload failed for ${id}: ${describeStorageError(error)}`);
    console.log('[CurateImages] ⚠ Firebase Storage cannot receive uploads for this project.');
    console.log('[CurateImages]   Cloud Storage for Firebase needs the Blaze (pay-as-you-go) plan; on a');
    console.log('[CurateImages]   project whose billing account is disabled every upload returns 403.');
    console.log('[CurateImages]   Use --direct to store the resolved photo URLs in Firestore instead:');
    console.log('[CurateImages]     npm run curate:images -- --direct');
  } else if (storageFailures === 2) {
    storageDisabled = true;
    console.log('[CurateImages] ⚠ Storage is unusable — skipping uploads for the remaining destinations.');
  }
}

async function curateOne(docSnap) {
  const id = docSnap.id;
  const dest = docSnap.data() || {};

  const existing = existingImageUrls(dest);
  if (existing.length > 0 && !FORCE) {
    return {
      id,
      name: dest.name || id,
      status: 'already-complete',
      images: existing,
      sources: [],
    };
  }

  const downloads = await downloadImages(dest);
  if (downloads.length === 0) {
    return { id, name: dest.name || id, status: 'unresolved', images: [], sources: [] };
  }

  const sources = downloads.map((d) => d.url);

  // Storage is known to be unusable → don't burn an upload attempt per document.
  if (storageDisabled && !DIRECT) {
    return { id, name: dest.name || id, status: 'storage-unavailable', images: [], sources };
  }

  const urls = [];
  for (let i = 0; i < downloads.length; i += 1) {
    const fileName = i === 0 ? 'cover.jpg' : `gallery_${i}.jpg`;
    if (DIRECT) {
      // No Firebase Storage involved: the validated Wikimedia URL is stored as
      // is (the download above still proves it is a real, non-trivial image).
      urls.push(stripTracking(downloads[i].url));
      continue;
    }
    try {
      // eslint-disable-next-line no-await-in-loop
      urls.push(await upload(fileName, downloads[i].bytes, id));
    } catch (error) {
      storageFailures += 1;
      logStorageFailure(error, id);
      return { id, name: dest.name || id, status: 'storage-unavailable', images: [], sources };
    }
  }

  if (!DRY_RUN) {
    await docSnap.ref.set(
      {
        coverImage: urls[0],
        images: urls,
        imagesSource: 'wikimedia',
        imagesStoredIn: DIRECT ? 'source-url' : 'firebase-storage',
        imagesUpdatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }

  return {
    id,
    name: dest.name || id,
    status: DRY_RUN ? 'would-curate' : 'curated',
    images: urls,
    sources,
  };
}

/* ── Main ───────────────────────────────────────────────────────────────────── */

async function main() {
  console.log('[CurateImages] ═══════════════════════════════════════════════════');
  console.log(`[CurateImages] Storage bucket: ${bucket.name}`);
  console.log(`[CurateImages] Storage path:   ${STORAGE_ROOT}/{destinationId}/{cover.jpg|gallery_N.jpg}`);
  console.log(
    `[CurateImages] Mode:           ${DRY_RUN ? 'DRY RUN (no writes)' : 'WRITE'}${
      FORCE ? ' · FORCE' : ''
    }${DIRECT ? ' · DIRECT (no Storage upload)' : ''}`
  );
  if (DIRECT) {
    console.log('[CurateImages] Storage mode:   the resolved photo URLs are stored in Firestore as-is');
  }
  console.log('[CurateImages] ═══════════════════════════════════════════════════');

  const snap = ONLY_ID
    ? { docs: [await db.collection(DESTINATIONS).doc(ONLY_ID).get()].filter((d) => d.exists) }
    : await db.collection(DESTINATIONS).get();

  const docs = snap.docs.slice(0, LIMIT === Infinity ? snap.docs.length : LIMIT);
  console.log(`[CurateImages] Total destinations: ${snap.docs.length} (processing ${docs.length})`);

  const results = [];
  for (const docSnap of docs) {
    // eslint-disable-next-line no-await-in-loop
    const result = await curateOne(docSnap);
    results.push(result);
    const icon = result.status === 'unresolved' || result.status === 'storage-unavailable' ? '⚠' : '✓';
    console.log(
      `[CurateImages] ${icon} ${result.id} "${result.name}" → ${result.status}` +
        (result.images.length ? ` (images=${result.images.length})` : '')
    );
    if (VERBOSE) {
      // The SOURCE photo (Wikipedia/Wikimedia) is the useful release evidence:
      // it proves a real photograph was chosen (never a flag/map/logo).
      for (const url of result.sources) console.log(`[CurateImages]     source: ${url}`);
      if (!result.sources.length) {
        for (const url of result.images) console.log(`[CurateImages]     existing: ${url}`);
      }
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(200);
  }

  const withImages = results.filter((r) => r.images.length > 0);
  const unresolved = results.filter((r) => r.status === 'unresolved');
  const storageBlocked = results.filter((r) => r.status === 'storage-unavailable');

  for (const miss of unresolved) {
    console.log(`[FirestoreExplore] Missing image:\ndestination="${miss.name}"\nid="${miss.id}"`);
  }
  for (const blocked of storageBlocked) {
    console.log(`[FirestoreExplore] Storage unavailable:\ndestination="${blocked.name}"\nid="${blocked.id}"`);
  }

  console.log('[CurateImages] ═══════════════════════════════════════════════════');
  console.log('[FirestoreExplore] Destination image report');
  console.log(`Total destinations: ${snap.docs.length}`);
  console.log(`Processed: ${results.length}`);
  console.log(`${DRY_RUN ? 'Would have images' : 'Complete (with images)'}: ${withImages.length}`);
  console.log(`Missing images: ${unresolved.length}`);
  if (storageBlocked.length) {
    console.log(`Blocked by Firebase Storage: ${storageBlocked.length}`);
    console.log('[CurateImages] Nothing was written for those destinations — re-run with --direct');
    console.log('[CurateImages] (stores the resolved photo URLs in Firestore without uploading).');
  }
  console.log('[CurateImages] ═══════════════════════════════════════════════════');

  process.exit(0);
}

main().catch((err) => {
  console.error('[CurateImages] ❌ Fatal:', err);
  process.exit(1);
});
