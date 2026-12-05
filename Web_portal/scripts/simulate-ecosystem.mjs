import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const __dirname = dirname(fileURLToPath(import.meta.url));
const saPath = resolve(__dirname, 'service-account.json');
const serviceAccount = JSON.parse(readFileSync(saPath, 'utf8'));

if (!getApps().length) {
  initializeApp({
    credential: cert(serviceAccount),
  });
}

const db = getFirestore();

async function main() {
  // 1. Find the primary traveler (owner of "Trip to Singapore" or most recent non-operator user)
  const tripsSnap = await db.collection('trips').limit(50).get();
  let travelerId = null;
  let singaporeTripId = null;

  for (const d of tripsSnap.docs) {
    const data = d.data();
    if (String(data.title || '').toLowerCase().includes('singapore')) {
      travelerId = data.userId;
      singaporeTripId = d.id;
      break;
    }
  }

  const usersSnap = await db.collection('users').limit(50).get();
  let operatorDoc = null;

  for (const d of usersSnap.docs) {
    const u = d.data();
    if ((u.role === 'operator' || u.role === 'admin') && !operatorDoc) {
      operatorDoc = { id: d.id, ...u };
    }
    if (!travelerId && u.role !== 'operator' && u.role !== 'admin') {
      travelerId = d.id;
    }
  }

  if (!travelerId) {
    throw new Error('No traveler user found in Firestore users collection.');
  }

  // Fallback operator from operators collection
  if (!operatorDoc) {
    const opsSnap = await db.collection('operators').limit(5).get();
    if (!opsSnap.empty) {
      operatorDoc = { id: opsSnap.docs[0].id, ...opsSnap.docs[0].data() };
    }
  }

  const operatorId = operatorDoc?.id || 'sim_operator_pearl';
  const operatorName = operatorDoc?.name || operatorDoc?.lodgeName || 'Pearl Horizon Transfers & Tours';
  const travelerSnap = await db.collection('users').doc(travelerId).get();
  const travelerName = travelerSnap.data()?.name || travelerSnap.data()?.email || 'TICS Traveler';

  console.log(`Target Traveler: ${travelerId} (${travelerName})`);
  console.log(`Linked Operator: ${operatorId} (${operatorName})`);

  const now = Date.now();
  const H = 3600_000;
  const iso = (offsetMs) => new Date(now + offsetMs).toISOString();

  // 2. Unlock TICS Pro + Explorer Passport XP & Stamps on Traveler
  await db.collection('users').doc(travelerId).set(
    {
      premium: {
        active: true,
        plan: 'pro',
        method: 'ecosystem_unlocked',
        activatedAt: new Date(now).toISOString(),
        expiresAt: iso(365 * 24 * H),
      },
      totalXP: 3650,
      visitedCountries: ['UG', 'SG', 'AE', 'KE', 'RW'],
      lastXpReason: 'TICS Pro Ecosystem Activated + Explorer Milestones',
      lastXpAwarded: 500,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // Ensure operator profile exists in operators collection with verified SLA metrics
  await db.collection('operators').doc(operatorId).set(
    {
      operatorId,
      name: operatorName,
      location: 'Kampala / Entebbe',
      country: 'Uganda',
      rating: 4.9,
      reviewCount: 18,
      verifiedTier: 'premier',
      avgResponseMinutes: 6,
      acceptanceRate: 0.96,
      completedBookings: 42,
      completionRate: 0.98,
      active: true,
      services: ['airport_pickup', 'tour', 'transport', 'concierge'],
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // Link traveler <-> operator canonically
  await db.collection('travelerOperators').doc(`${travelerId}_${operatorId}`).set(
    {
      travelerId,
      operatorId,
      operatorName,
      active: true,
      tripId: 'sim_trip_dubai_transit',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // Also link Singapore trip if found so Operator Chat works there too
  if (singaporeTripId) {
    await db.collection('trips').doc(singaporeTripId).set(
      {
        operatorId,
        hotelName: 'Marina Bay Sands Singapore',
        hotels: [{ name: 'Marina Bay Sands Singapore', city: 'Singapore' }],
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  // 3. TRIP A: Disrupted Transit Trip (Dubai) — Live Delay, Recovery Plan, Active Pickup + 4-Digit PIN + Chat
  const dubaiTripId = 'sim_trip_dubai_transit';
  await db.collection('trips').doc(dubaiTripId).set(
    {
      userId: travelerId,
      operatorId,
      title: 'Dubai Executive Summit',
      from: 'EBB Entebbe',
      to: 'DXB Dubai',
      departureAirport: {
        airportCode: 'EBB',
        airportName: 'Entebbe International Airport',
        city: 'Entebbe',
        countryCode: 'UG',
        latitude: 0.0424,
        longitude: 32.4435,
      },
      destinationAirport: {
        airportCode: 'DXB',
        airportName: 'Dubai International Airport',
        city: 'Dubai',
        countryCode: 'AE',
        latitude: 25.2532,
        longitude: 55.3657,
      },
      airline: 'Emirates',
      flightNumber: 'EK730',
      departureTime: iso(3 * H),
      arrivalTime: iso(9 * H),
      status: 'delayed',
      monitoringEnabled: true,
      monitoringStatus: 'at_risk',
      lastMileStatus: 'driver_en_route',
      assignmentId: 'sim_assignment_dubai',
      hotelName: 'Address Downtown Dubai',
      hotels: [{ name: 'Address Downtown Dubai', city: 'Dubai' }],
      companionEmails: ['alex.k@tics-demo.com'],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('flight_monitoring').doc(dubaiTripId).set(
    {
      tripId: dubaiTripId,
      userId: travelerId,
      flightNumber: 'EK730',
      airline: 'Emirates',
      status: 'delayed',
      normalizedStatus: 'delayed',
      delayMinutes: 55,
      departureGate: 'B4',
      departureTerminal: '1',
      arrivalTerminal: 'Terminal 3',
      scheduledDeparture: iso(3 * H),
      estimatedDeparture: iso(3 * H + 55 * 60_000),
      scheduledArrival: iso(9 * H),
      estimatedArrival: iso(9 * H + 55 * 60_000),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('weather_monitoring').doc(dubaiTripId).set(
    {
      tripId: dubaiTripId,
      userId: travelerId,
      location: 'Dubai,AE',
      tempC: 29,
      condition: 'Clear sky',
      description: 'Warm and clear evening arrival',
      riskScore: 2,
      riskLevel: 'low',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('alerts').doc('sim_alert_dubai_delay').set(
    {
      userId: travelerId,
      tripId: dubaiTripId,
      type: 'flight_delay',
      severity: 'high',
      title: 'Flight EK730 Delayed +55m',
      message: 'Emirates EK730 is delayed by 55 minutes. Open Trip Recovery to auto-shift your airport pickup.',
      active: true,
      read: false,
      source: 'provider',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('assignments').doc('sim_assignment_dubai').set(
    {
      tripId: dubaiTripId,
      travelerId,
      travelerName,
      operatorId,
      operatorName,
      driverId: 'sim_driver_samuel',
      driverName: 'Samuel Okello',
      driverPhone: '+256772110220',
      vehicleModel: 'Toyota Land Cruiser Prado',
      vehiclePlate: 'UBJ 412K',
      pickupLocation: 'DXB — Dubai International Airport Terminal 3',
      destination: {
        name: 'Address Downtown Dubai',
        latitude: 25.1972,
        longitude: 55.2744,
      },
      status: 'driver_en_route',
      pickupPin: '4829',
      pickupShiftedMinutes: 55,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // Contextual Chat threads for Dubai Trip & Assignment
  for (const conv of [
    { id: `recovery_${dubaiTripId}`, entityType: 'recovery', entityId: dubaiTripId },
    { id: 'assignment_sim_assignment_dubai', entityType: 'assignment', entityId: 'sim_assignment_dubai' },
  ]) {
    const convRef = db.collection('conversations').doc(conv.id);
    await convRef.set(
      {
        entityType: conv.entityType,
        entityId: conv.entityId,
        tripId: dubaiTripId,
        travelerId,
        operatorId,
        participantIds: [travelerId, operatorId],
        lastMessage: 'We saw your EK730 +55m delay and shifted driver Samuel Okello to match your new landing time.',
        lastMessageAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    await convRef.collection('messages').doc('sim_msg_1').set({
      senderId: 'system',
      senderRole: 'system',
      type: 'system_event',
      text: 'Flight EK730 delayed +55m. Pickup window automatically adjusted to match revised ETA.',
      createdAt: new Date(now - 20 * 60_000),
    });
    await convRef.collection('messages').doc('sim_msg_2').set({
      senderId: operatorId,
      senderRole: 'operator',
      type: 'text',
      text: 'Hi! We saw your EK730 +55m delay and shifted driver Samuel Okello (Prado UBJ 412K) to match your new landing time. Your 4-digit Pickup PIN is 4829.',
      createdAt: new Date(now - 10 * 60_000),
    });
  }

  // 4. TRIP B: Pre-Trip (Nairobi) — Linked Hotel, Confirmed Booking + Active Escrow Receipt + Chat
  const nairobiTripId = 'sim_trip_nairobi_pretrip';
  await db.collection('trips').doc(nairobiTripId).set(
    {
      userId: travelerId,
      operatorId,
      title: 'Nairobi Tech Conference',
      from: 'EBB Entebbe',
      to: 'NBO Nairobi',
      departureAirport: {
        airportCode: 'EBB',
        airportName: 'Entebbe International Airport',
        city: 'Entebbe',
        countryCode: 'UG',
        latitude: 0.0424,
        longitude: 32.4435,
      },
      destinationAirport: {
        airportCode: 'NBO',
        airportName: 'Jomo Kenyatta International Airport',
        city: 'Nairobi',
        countryCode: 'KE',
        latitude: -1.3192,
        longitude: 36.9278,
      },
      airline: 'Kenya Airways',
      flightNumber: 'KQ413',
      departureTime: iso(36 * H),
      arrivalTime: iso(37.5 * H),
      status: 'upcoming',
      monitoringEnabled: true,
      monitoringStatus: 'on_track',
      lastMileStatus: 'scheduled',
      hotelName: 'Villa Rosa Kempinski Nairobi',
      hotels: [{ name: 'Villa Rosa Kempinski Nairobi', city: 'Nairobi' }],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('flight_monitoring').doc(nairobiTripId).set(
    {
      tripId: nairobiTripId,
      userId: travelerId,
      flightNumber: 'KQ413',
      airline: 'Kenya Airways',
      status: 'scheduled',
      normalizedStatus: 'scheduled',
      delayMinutes: 0,
      departureGate: 'A2',
      arrivalTerminal: '1A',
      scheduledDeparture: iso(36 * H),
      scheduledArrival: iso(37.5 * H),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('weather_monitoring').doc(nairobiTripId).set(
    {
      tripId: nairobiTripId,
      userId: travelerId,
      location: 'Nairobi,KE',
      tempC: 22,
      condition: 'Partly cloudy',
      riskScore: 1,
      riskLevel: 'low',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('travelRequests').doc('sim_req_nairobi').set(
    {
      travelerId,
      travelerName,
      operatorId,
      operatorName,
      tripId: nairobiTripId,
      destination: 'Nairobi, Kenya',
      serviceType: 'airport_pickup',
      description: 'JKIA Airport VIP Transfer to Villa Rosa Kempinski Nairobi',
      status: 'confirmed',
      currency: 'USD',
      operatorResponse: {
        decision: 'accepted',
        proposedPrice: 145,
        currency: 'USD',
        notes: 'Executive SUV with Wi-Fi and bottled water included.',
        respondedAt: FieldValue.serverTimestamp(),
      },
      paymentId: 'sim_pay_nairobi',
      paymentStatus: 'escrow_held',
      receiptNumber: 'TICS-PRO-904',
      paidAmount: 145,
      paidCurrency: 'USD',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('payments').doc('sim_pay_nairobi').set(
    {
      paymentId: 'sim_pay_nairobi',
      receiptNumber: 'TICS-PRO-904',
      travelRequestId: 'sim_req_nairobi',
      travelerId,
      operatorId,
      amount: 145,
      serviceFee: 0,
      feeWaived: true,
      totalCharged: 145,
      currency: 'USD',
      method: 'stripe_card',
      status: 'escrow_held',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // 5. TRIP C: In-Destination Trip (Kigali) — Landed + Live Share Link + Completed Booking Ready for Verified Review
  const kigaliTripId = 'sim_trip_kigali_indes';
  await db.collection('trips').doc(kigaliTripId).set(
    {
      userId: travelerId,
      operatorId,
      title: 'Kigali Innovation Forum',
      from: 'EBB Entebbe',
      to: 'KGL Kigali',
      departureAirport: {
        airportCode: 'EBB',
        airportName: 'Entebbe International Airport',
        city: 'Entebbe',
        countryCode: 'UG',
        latitude: 0.0424,
        longitude: 32.4435,
      },
      destinationAirport: {
        airportCode: 'KGL',
        airportName: 'Kigali International Airport',
        city: 'Kigali',
        countryCode: 'RW',
        latitude: -1.9686,
        longitude: 30.1395,
      },
      airline: 'RwandAir',
      flightNumber: 'WB465',
      departureTime: iso(-3 * H),
      arrivalTime: iso(-1 * H),
      status: 'active',
      monitoringEnabled: true,
      monitoringStatus: 'on_track',
      lastMileStatus: 'completed',
      hotelName: 'Kigali Marriott Hotel',
      hotels: [{ name: 'Kigali Marriott Hotel', city: 'Kigali' }],
      companionEmails: ['sarah.m@tics-demo.com'],
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('flight_monitoring').doc(kigaliTripId).set(
    {
      tripId: kigaliTripId,
      userId: travelerId,
      flightNumber: 'WB465',
      airline: 'RwandAir',
      status: 'landed',
      normalizedStatus: 'landed',
      delayMinutes: 0,
      arrivalTerminal: 'Main Terminal',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('weather_monitoring').doc(kigaliTripId).set(
    {
      tripId: kigaliTripId,
      userId: travelerId,
      location: 'Kigali,RW',
      tempC: 24,
      condition: 'Mild breeze',
      riskScore: 1,
      riskLevel: 'low',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('travelRequests').doc('sim_req_kigali_done').set(
    {
      travelerId,
      travelerName,
      operatorId,
      operatorName,
      tripId: kigaliTripId,
      destination: 'Kigali, Rwanda',
      serviceType: 'airport_pickup',
      description: 'Kigali Airport Arrival Transfer to Kigali Marriott Hotel',
      status: 'completed',
      currency: 'USD',
      operatorResponse: {
        decision: 'accepted',
        proposedPrice: 65,
        currency: 'USD',
        notes: 'Completed smoothly on arrival.',
        respondedAt: FieldValue.serverTimestamp(),
      },
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await db.collection('tripShareLinks').doc('tics-demo-kigali-live').set(
    {
      token: 'tics-demo-kigali-live',
      tripId: kigaliTripId,
      ownerId: travelerId,
      active: true,
      expiresAt: iso(72 * H),
      privacy: { showFlight: true, showWeather: true, showPickupStatus: true, showHotel: true },
      snapshot: {
        trip: {
          title: 'Kigali Innovation Forum',
          from: 'EBB Entebbe',
          to: 'KGL Kigali',
          flightNumber: 'WB465',
          airline: 'RwandAir',
          departureTime: iso(-3 * H),
          arrivalTime: iso(-1 * H),
          status: 'active',
          monitoringStatus: 'on_track',
          hotelName: 'Kigali Marriott Hotel',
        },
        flight: {
          status: 'landed',
          delayMinutes: 0,
          departureGate: 'A1',
          arrivalTerminal: 'Main Terminal',
          estimatedArrival: iso(-1 * H),
        },
        weather: { tempC: 24, condition: 'Mild breeze', riskLevel: 'low' },
        pickup: {
          status: 'completed',
          driverName: 'Samuel Okello',
          vehicleModel: 'Toyota Land Cruiser Prado',
          pickupShiftedMinutes: 0,
          handshakeVerified: true,
        },
      },
      viewCount: 3,
      createdAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  console.log('SUCCESS: Unlocked TICS Pro, credited Passport XP/stamps, and seeded 3 active trips + full ecosystem simulation!');
}

main().catch((err) => {
  console.error('Simulation failed:', err);
  process.exit(1);
});
