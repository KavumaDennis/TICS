/**
 * Seeds a reproducible disruption scenario into the RUNNING Firestore emulator
 * so the recovery lifecycle can be walked through in the mobile app and the
 * operator portal against a real, non-invented disruption.
 *
 * Refuses to run unless FIRESTORE_EMULATOR_HOST is set — it can never write to
 * a live project.
 *
 * Terminal 1:  firebase emulators:start --project demo-tics --only firestore
 * Terminal 2:  FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
 *              node firebase/tests/seed-recovery-scenario.mjs --uid <travelerUid>
 */
import {
  collection,
  doc,
  getDocs,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) {
  console.error(
    'Refusing to seed: FIRESTORE_EMULATOR_HOST is not set.\n' +
      'Start the emulator and export the variable first (see the file header).',
  );
  process.exit(1);
}

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};

const UID = flag('uid', 'seed-traveler');
const OPERATOR = flag('operator', 'seed-operator');
const TRIP_ID = flag('trip', 'tripSeed');
const SCENARIO = flag('scenario', 'flight');

if (!UID || UID.startsWith('--')) {
  console.error('Usage: node seed-recovery-scenario.mjs --uid <travelerUid> [--scenario flight|weather|traffic]');
  process.exit(1);
}

const futureISO = (m) => new Date(Date.now() + m * 60_000).toISOString();

const flightDoc = {
  status: 'active',
  delayMinutes: 45,
  gate: '4A',
  terminal: '1',
  departureAirport: 'EBB',
  arrivalAirport: 'NBO',
  departureTime: futureISO(120),
  arrivalTime: futureISO(60),
  updatedAt: new Date(),
};

const weatherDoc = {
  location: 'Nairobi',
  riskScore: 8,
  riskSummary: 'Thunderstorm at the destination — ground transfer likely to slow.',
  current: {
    temp: 22,
    feelsLike: 21,
    humidity: 78,
    weather: [{ main: 'Thunderstorm', description: 'thunderstorm with heavy rain' }],
  },
  windKph: 38,
  updatedAt: new Date(),
};

const alertDoc = {
  userId: UID,
  tripId: TRIP_ID,
  category: 'transport',
  severity: 'warning',
  title: 'Road closure on the airport route',
  message: 'Nairobi highway reported blocked; pickup routing will be affected.',
  source: 'system',
  read: false,
  createdAt: new Date(),
};

const tripDoc = {
  userId: UID,
  title: 'Kampala → Nairobi (seeded recovery scenario)',
  status: 'upcoming',
  from: 'Entebbe (EBB)',
  to: 'Nairobi (NBO)',
  departureTime: futureISO(120),
  arrivalTime: futureISO(60),
  departureAirport: { airportCode: 'EBB', latitude: 0.0424, longitude: 32.4435 },
  destinationAirport: { airportCode: 'NBO', latitude: -1.319167, longitude: 36.9275 },
  hotels: [
    { name: 'Seed Hotel', lat: -1.2864, lng: 36.8172, checkInAt: futureISO(150) },
  ],
  destinations: [{ name: 'Nairobi', lat: -1.2864, lng: 36.8172 }],
  lastMileStatus: 'none',
};

const env = await initializeTestEnvironment({ projectId: 'demo-tics' });

await env.withSecurityRulesDisabled(async (context) => {
  const db = context.firestore();
  await setDoc(doc(db, 'users', UID), { role: 'traveler', name: 'Seed Traveler' });
  await setDoc(doc(db, 'users', OPERATOR), { role: 'operator', name: 'Seed Operator' });
  await setDoc(doc(db, 'trips', TRIP_ID), { ...tripDoc, id: TRIP_ID });

  if (SCENARIO === 'flight' || SCENARIO === 'all') {
    await setDoc(doc(db, 'flight_monitoring', TRIP_ID), flightDoc);
  }
  if (SCENARIO === 'weather' || SCENARIO === 'all') {
    await setDoc(doc(db, 'weather_monitoring', TRIP_ID), weatherDoc);
  }
  if (SCENARIO === 'traffic' || SCENARIO === 'all') {
    await setDoc(doc(collection(db, 'alerts')), alertDoc);
  }

  const check = await getDocs(
    query(collection(db, 'trips'), where('userId', '==', UID)),
  );
  console.log(`Seeded scenario "${SCENARIO}" for trip ${TRIP_ID}.`);
  console.log(`Trips visible for ${UID}: ${check.size}`);
  console.log(
    `Open the app's Trip Recovery screen for this trip, or the portal /recovery page ` +
      `signed in as operator ${OPERATOR}.`,
  );
});
