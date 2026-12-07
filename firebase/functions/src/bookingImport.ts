/**
 * Booking Import Engine for TICS
 * ────────────────────────────────
 * Parses booking confirmations from travel aggregators like Expedia, Booking.com,
 * Kayak, Skyscanner, etc. Supports structured HTML and text formats.
 */

import { logger } from 'firebase-functions';
import * as admin from 'firebase-admin';
import type { FlightLeg } from './domain/connectionEngine';

const db = admin.firestore();

/* ─── Types ───────────────────────────────────────────────────────────────── */

export interface BookingProvider {
  name: string;
  type: 'ota' | 'airline' | 'hotel' | 'rail' | 'other';
  domains: string[];
}

export interface ParsedBookingData {
  title: string;
  from: string;
  to: string;
  departureTime: string; // ISO
  arrivalTime: string;   // ISO
  airline?: string;
  flightNumber?: string;
  /** Parsed multi-leg / connecting flight segments (present when 2+ legs detected) */
  legs?: FlightLeg[];
  bookingReference?: string;
  confirmationNumber?: string;
  provider: string;
  providerType: BookingProvider['type'];
  hotelName?: string;
  hotelAddress?: string;
  checkIn?: string;
  checkOut?: string;
  passengers?: number;
  totalPrice?: string;
  currency?: string;
  rawData?: Record<string, unknown>;
}

/* ─── Known Booking Providers ─────────────────────────────────────────────── */

const BOOKING_PROVIDERS: BookingProvider[] = [
  { name: 'Expedia', type: 'ota', domains: ['expedia.com', 'expedia.co.uk', 'expedia.com.au'] },
  { name: 'Booking.com', type: 'ota', domains: ['booking.com'] },
  { name: 'Kayak', type: 'ota', domains: ['kayak.com', 'kayak.co.uk'] },
  { name: 'Skyscanner', type: 'ota', domains: ['skyscanner.net', 'skyscanner.com'] },
  { name: 'Priceline', type: 'ota', domains: ['priceline.com'] },
  { name: 'Orbitz', type: 'ota', domains: ['orbitz.com'] },
  { name: 'Travelocity', type: 'ota', domains: ['travelocity.com'] },
  { name: 'CheapOair', type: 'ota', domains: ['cheapoair.com'] },
  { name: 'Hotels.com', type: 'ota', domains: ['hotels.com'] },
  { name: 'TripAdvisor', type: 'ota', domains: ['tripadvisor.com'] },
  { name: 'LastMinute', type: 'ota', domains: ['lastminute.com'] },
  { name: 'GoToGate', type: 'ota', domains: ['gotogate.com'] },
  { name: 'MyTrip', type: 'ota', domains: ['mytrip.com'] },
  { name: 'eDreams', type: 'ota', domains: ['edreams.com', 'edreams.net'] },
  { name: 'Opodo', type: 'ota', domains: ['opodo.com', 'opodo.co.uk'] },
  { name: 'Kiwi.com', type: 'ota', domains: ['kiwi.com'] },
  { name: 'Google Flights', type: 'ota', domains: ['google.com/travel', 'google.flights'] },
];

/* ─── Booking Data Patterns ───────────────────────────────────────────────── */

// Confirmation number / booking ID patterns. The label must be followed by
// ":" or "#" (optionally by a qualifier), otherwise ordinary prose such as
// "Reservation confirmation\nHotel: ..." captures the next word ("HOTEL").
const CONFIRMATION_REGEX =
  /\b(?:confirmation|booking)\b(?:\s+(?:number|code|reference|ref|id|no\.?))?\s*(?::|#)\s*([A-Z0-9]{5,10})\b/i;
const CONFIRMATION_LABEL_REGEX =
  /\b(?:confirmation|booking)\s+(?:number|code|reference|ref|id)\b\s+([A-Z0-9]{5,10})\b/i;

// Total price patterns
const PRICE_REGEX = /(?:total|price|amount|cost|paid|charged)\s*(?::|\s)\s*(?:USD|EUR|GBP|KES|RWF|UGX|TZS|ZAR)?\s*\$?([0-9,]+(?:\.[0-9]{1,2})?)/i;

// Passenger count
const PASSENGER_REGEX = /(?:passenger|traveler|guest|adult|pax)\s*(?:s|es)?\s*(?::|\s)\s*(\d+)/i;

// Hotel check-in/check-out
const CHECK_IN_REGEX = /\bcheck[- ]?in\s*(?::|date)?\s*(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})\b/i;
const CHECK_OUT_REGEX = /\bcheck[- ]?out\s*(?::|date)?\s*(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})\b/i;

// Hotel name patterns
const HOTEL_NAME_REGEX = /\bhotel\s*(?::|name)?\s*([A-Za-z0-9\s&'-]+?)(?:,|\.|\n|\sat\s|\son\s|\sin\s|\s-|\s–|$)/i;

// Itinerary/route patterns. Each city capture is lazy but must end at a real
// boundary (optional airport code, keyword, punctuation or end of text), so a
// match can never collapse to a single letter.
const CITY = /([A-Za-z][A-Za-z .'-]*?)/;
const CITY_TAIL = /(?=\s+(?:on|at|departing|returning|from)\b|[,.;\n]|\s*\d|\s*$)/;

const ROUTE_PATTERN = new RegExp(
  `\\b(?:from|departing(?:\\s+from)?|leaving(?:\\s+from)?)\\s+${CITY.source}` +
    `(?:\\s*\\([A-Z]{3}\\))?\\s+(?:to|for|arriving(?:\\s+(?:in|at))?|-+>|→|➡️)\\s+${CITY.source}` +
    `(?:\\s*\\([A-Z]{3}\\))?${CITY_TAIL.source}`,
  'i',
);

// Arrow itineraries: "Nairobi → Entebbe" or "Nairobi ➡️ Entebbe"
const ROUTE_PATTERN_SYMBOL = new RegExp(
  `${CITY.source}(?:\\s*\\([A-Z]{3}\\))?\\s*(?:→|➡️)\\s*${CITY.source}(?:\\s*\\([A-Z]{3}\\))?${CITY_TAIL.source}`,
  'i',
);

// Airport-code itineraries: "NBO > EBB", "NBO -> EBB", "NBO to EBB"
const ROUTE_CODE_PATTERN = /\b([A-Z]{3})\s*(?:→|➡️|->|>|to)\s*([A-Z]{3})\b/;

// Date ranges: "March 15-18, 2026" or "15-18 Mar 2026"
const DATE_RANGE_REGEX = /(\d{1,2})\s*(?:[-–])\s*(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})\b/i;
const DATE_RANGE_MONTH_FIRST_REGEX = /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})\s*(?:[-–])\s*(\d{1,2}),?\s*(\d{4})\b/i;

// Single date (flight confirmations usually only carry a departure date)
const SINGLE_DATE_REGEX =
  /\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}|\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})\b/i;

// Labelled clocks: "Departure: 14:30", "Arrives 16:05"
const DEPART_TIME_REGEX =
  /\b(?:depart(?:s|ure|ing|ed)?|take-?off|outbound)\b(?:(?!\b(?:arriv|landing)\b)[^\n]){0,40}?(\d{1,2}:\d{2}\s*(?:AM|PM)?)/i;
const ARRIVAL_TIME_REGEX =
  /\b(?:arriv(?:al|ing|e|es|ed)|landing|inbound)\b(?:(?!\b(?:depart|take-?off)\b)[^\n]){0,40}?(\d{1,2}:\d{2}\s*(?:AM|PM)?)/i;

/* ─── Provider Detection ──────────────────────────────────────────────────── */

export function detectProvider(subject: string, body: string, fromEmail?: string): BookingProvider | undefined {
  const text = `${subject}\n${body}\n${fromEmail ?? ''}`.toLowerCase();

  for (const provider of BOOKING_PROVIDERS) {
    // Check by domain in email address or body
    if (fromEmail && provider.domains.some((d) => fromEmail!.toLowerCase().includes(d))) {
      return provider;
    }
    if (provider.domains.some((d) => text.includes(d))) {
      return provider;
    }
  }

  // Extended: detect by known sender patterns
  const senderPatterns: Array<{ name: string; type: BookingProvider['type']; pattern: RegExp }> = [
    { name: 'Expedia', type: 'ota', pattern: /@expedia/i },
    { name: 'Booking.com', type: 'ota', pattern: /@booking\.com/i },
    { name: 'Skyscanner', type: 'ota', pattern: /@skyscanner/i },
    { name: 'PayPal', type: 'other', pattern: /@paypal/i },
    { name: 'Stripe', type: 'other', pattern: /@stripe/i },
  ];

  for (const sp of senderPatterns) {
    if (sp.pattern.test(text)) {
      return { name: sp.name, type: sp.type, domains: [] };
    }
  }

  return undefined;
}

/* ─── Booking Data Parsing ────────────────────────────────────────────────── */

function parseDateString(dateStr: string): Date | null {
  // Try multiple formats
  const formats = [
    // "DD Mon YYYY"
    /^(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{4})$/i,
    // "Mon DD YYYY"
    /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})$/i,
    // "YYYY-MM-DD"
    /^(\d{4})[-/](\d{2})[-/](\d{2})$/,
    // "DD/MM/YYYY"
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/,
  ];

  const trimmed = dateStr.trim();

  for (const fmt of formats) {
    const match = fmt.exec(trimmed);
    if (match) {
      try {
        if (fmt === formats[0]!) {
          return new Date(`${match[2]} ${match[1]}, ${match[3]} 12:00:00 UTC`);
        }
        if (fmt === formats[1]!) {
          return new Date(`${match[1]} ${match[2]}, ${match[3]} 12:00:00 UTC`);
        }
        if (fmt === formats[2]!) {
          return new Date(`${match[1]}-${match[2]}-${match[3]}T12:00:00Z`);
        }
        if (fmt === formats[3]!) {
          return new Date(`${match[3]}-${match[2]}-${match[1]}T12:00:00Z`);
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Build an ISO timestamp for "Mon DD YYYY" at a fixed UTC hour. */
function dateAt(month?: string, day?: string, year?: string, hour = 8): string | null {
  if (!month || !day || !year) return null;
  const date = new Date(`${month} ${day}, ${year} ${hour}:00:00 UTC`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function clockFrom(raw?: string): { hours: number; minutes: number } | null {
  if (!raw) return null;
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(raw);
  if (!match) return null;
  let hours = parseInt(match[1]!, 10);
  const minutes = parseInt(match[2]!, 10);
  const ampm = (match[3] ?? '').toUpperCase();
  if (ampm === 'PM' && hours < 12) hours += 12;
  if (ampm === 'AM' && hours === 12) hours = 0;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
}

function withUtcTime(
  iso: string,
  clock: { hours: number; minutes: number },
  plusDays = 0,
): string {
  const date = new Date(iso);
  if (plusDays) date.setUTCDate(date.getUTCDate() + plusDays);
  date.setUTCHours(clock.hours, clock.minutes, 0, 0);
  return date.toISOString();
}

// Tokens that look like "XX123" but are money or tax lines, not flights.
const NON_FLIGHT_CODES = new Set([
  'USD', 'EUR', 'GBP', 'KES', 'RWF', 'UGX', 'TZS', 'ZAR',
  'CAD', 'AUD', 'JPY', 'CHF', 'AED', 'INR', 'VAT', 'GST',
  'PST', 'HST', 'TAX',
]);

function extractFlightNumber(
  text: string,
  confirmationNumber?: string,
): string | undefined {
  const labeled = /\bflight\s*(?:number|no\.?|#)?\s*:?\s*([A-Z]{2,3})\s*(\d{1,4})\b/i.exec(text);
  if (labeled) {
    const candidate = `${labeled[1]}${labeled[2]}`.toUpperCase();
    if (!confirmationNumber || candidate !== confirmationNumber) {
      return candidate;
    }
  }

  const generic = /\b([A-Z]{2,3})\s*(\d{1,4})\b/g;
  let match: RegExpExecArray | null;
  while ((match = generic.exec(text)) !== null) {
    const code = match[1]!.toUpperCase();
    if (NON_FLIGHT_CODES.has(code)) continue;
    const candidate = `${code}${match[2]}`;
    if (confirmationNumber && candidate === confirmationNumber) continue;
    return candidate;
  }
  return undefined;
}

function extractAllFlightNumbers(
  text: string,
  confirmationNumber?: string,
): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  const labeledRe = /\bflight\s*(?:number|no\.?|#)?\s*:?\s*([A-Z]{2,3})\s*(\d{1,4})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = labeledRe.exec(text)) !== null) {
    const code = m[1]!.toUpperCase();
    if (NON_FLIGHT_CODES.has(code)) continue;
    const candidate = `${code}${m[2]}`;
    if (confirmationNumber && candidate === confirmationNumber) continue;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      found.push(candidate);
    }
  }

  const generic = /\b([A-Z]{2,3})\s*(\d{1,4})\b/g;
  while ((m = generic.exec(text)) !== null) {
    const code = m[1]!.toUpperCase();
    if (NON_FLIGHT_CODES.has(code)) continue;
    const candidate = `${code}${m[2]}`;
    if (confirmationNumber && candidate === confirmationNumber) continue;
    if (!seen.has(candidate)) {
      seen.add(candidate);
      found.push(candidate);
    }
  }

  return found;
}

/**
 * Detect multi-leg / connecting itineraries in booking confirmation text.
 * Supports:
 *  1. Chained IATA routes: "EBB → NBO → LHR" or "EBB -> DXB -> JFK"
 *  2. Multiple segment route pairs: "EBB -> NBO" followed by "NBO -> LHR"
 */
function extractConnectingLegs(
  text: string,
  allFlightNumbers: string[],
  baseDepartureIso: string,
  baseArrivalIso: string,
  defaultAirline?: string,
): FlightLeg[] | undefined {
  const rawPairs: Array<{ from: string; to: string }> = [];

  // 1. Check for chained IATA codes (3+ codes separated by arrows)
  const chainMatch = /\b([A-Z]{3})(?:\s*(?:→|➡️|->|>)\s*([A-Z]{3})){2,}\b/.exec(text);
  if (chainMatch) {
    const codes = chainMatch[0].match(/[A-Z]{3}/g) ?? [];
    for (let i = 0; i < codes.length - 1; i++) {
      if (codes[i] !== codes[i + 1]) {
        rawPairs.push({ from: codes[i]!, to: codes[i + 1]! });
      }
    }
  }

  // 2. Otherwise collect distinct IATA route pairs in order (e.g. "EBB -> NBO" ... "NBO -> LHR")
  if (rawPairs.length < 2) {
    rawPairs.length = 0;
    const pairRe = /\b([A-Z]{3})\s*(?:→|➡️|->|>|to)\s*([A-Z]{3})\b/g;
    let m: RegExpExecArray | null;
    while ((m = pairRe.exec(text)) !== null) {
      const a = m[1]!;
      const b = m[2]!;
      if (a === b || NON_FLIGHT_CODES.has(a) || NON_FLIGHT_CODES.has(b)) continue;
      // Avoid duplicate consecutive identical pairs
      const prev = rawPairs[rawPairs.length - 1];
      if (prev && prev.from === a && prev.to === b) continue;
      rawPairs.push({ from: a, to: b });
    }
  }

  if (rawPairs.length < 2) return undefined;

  // Distribute total duration across legs with a default 90-minute layover between segments
  const startMs = Date.parse(baseDepartureIso);
  const endMs = Date.parse(baseArrivalIso);
  const totalMs = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
    ? endMs - startMs
    : rawPairs.length * 4 * 3_600_000;
  const layoverMs = Math.min(90 * 60_000, Math.floor(totalMs / (rawPairs.length * 3)));
  const totalFlightMs = Math.max(rawPairs.length * 60 * 60_000, totalMs - layoverMs * (rawPairs.length - 1));
  const perLegMs = Math.floor(totalFlightMs / rawPairs.length);

  let cursorMs = Number.isFinite(startMs) ? startMs : Date.now();
  return rawPairs.map((pair, idx) => {
    const depIso = new Date(cursorMs).toISOString();
    const arrMs = idx === rawPairs.length - 1 && Number.isFinite(endMs) && endMs > cursorMs
      ? endMs
      : cursorMs + perLegMs;
    const arrIso = new Date(arrMs).toISOString();
    cursorMs = arrMs + layoverMs;

    return {
      legIndex: idx,
      from: pair.from,
      to: pair.to,
      departureAirport: { airportCode: pair.from },
      arrivalAirport: { airportCode: pair.to },
      departureTime: depIso,
      arrivalTime: arrIso,
      flightNumber: allFlightNumbers[idx] ?? null,
      airline: defaultAirline ?? null,
    };
  });
}

/* ─── Main Parse Function ─────────────────────────────────────────────────── */

export function parseBookingConfirmation(
  subject: string,
  body: string,
  fromEmail?: string,
): ParsedBookingData | null {
  const text = `${subject}\n${body}`;
  const provider = detectProvider(subject, body, fromEmail);

  if (!provider) {
    logger.info(`parseBookingConfirmation: no known booking provider detected`);
    return null;
  }

  logger.info(`parseBookingConfirmation: detected provider=${provider.name}`);

  // Extract route/locations
  let from = 'Unknown';
  let to = 'Unknown';

  const routeMatch =
    ROUTE_PATTERN.exec(text) ??
    ROUTE_PATTERN_SYMBOL.exec(text) ??
    ROUTE_CODE_PATTERN.exec(text);
  if (routeMatch) {
    from = routeMatch[1]?.trim() ?? from;
    to = routeMatch[2]?.trim() ?? to;
  }

  // Extract dates. The two range formats put the month in different capture
  // positions, so they are handled separately instead of sharing indexes.
  let departureTime: string | null = null;
  let arrivalTime: string | null = null;
  // A single date means "one flight", so a later arrival clock stays on the
  // same day unless it wraps past midnight.
  let sameDayArrival = false;

  const dayFirstRange = DATE_RANGE_REGEX.exec(text);
  const monthFirstRange = DATE_RANGE_MONTH_FIRST_REGEX.exec(text);

  if (dayFirstRange) {
    // "15-18 Mar 2026"
    const [, startDay, endDay, month, year] = dayFirstRange;
    departureTime = dateAt(month, startDay, year, 8);
    arrivalTime = dateAt(month, endDay, year, 18);
  } else if (monthFirstRange) {
    // "Mar 15-18, 2026"
    const [, month, startDay, endDay, year] = monthFirstRange;
    departureTime = dateAt(month, startDay, year, 8);
    arrivalTime = dateAt(month, endDay, year, 18);
  }

  if (!departureTime) {
    // Fall back to explicit check-in / check-out dates (hotels, car rentals)
    const checkInMatch = CHECK_IN_REGEX.exec(text);
    const checkOutMatch = CHECK_OUT_REGEX.exec(text);
    const checkIn = checkInMatch?.[1] ? parseDateString(checkInMatch[1]) : null;
    const checkOut = checkOutMatch?.[1] ? parseDateString(checkOutMatch[1]) : null;

    if (checkIn) {
      departureTime = checkIn.toISOString();
      if (checkOut) {
        arrivalTime = checkOut.toISOString();
      } else {
        const arr = new Date(checkIn);
        arr.setDate(arr.getDate() + 1);
        arrivalTime = arr.toISOString();
      }
    }
  }

  if (!departureTime) {
    // Fall back to a single explicit date (most flight confirmations)
    const singleDateMatch = SINGLE_DATE_REGEX.exec(text);
    const singleDate = singleDateMatch?.[1] ? parseDateString(singleDateMatch[1]) : null;
    if (singleDate) {
      departureTime = singleDate.toISOString();
      sameDayArrival = true;
      const arr = new Date(singleDate);
      arr.setDate(arr.getDate() + 1);
      arrivalTime = arr.toISOString();
    }
  }

  if (!departureTime) {
    logger.info('parseBookingConfirmation: no usable dates found');
    return null;
  }
  if (!arrivalTime) {
    const arr = new Date(departureTime);
    arr.setDate(arr.getDate() + 1);
    arrivalTime = arr.toISOString();
  }

  // Overlay labelled clock times when the confirmation states them
  const departureClock = clockFrom(DEPART_TIME_REGEX.exec(text)?.[1]);
  const arrivalClock = clockFrom(ARRIVAL_TIME_REGEX.exec(text)?.[1]);
  if (departureClock) {
    departureTime = withUtcTime(departureTime, departureClock);
  }
  if (arrivalClock) {
    const base = sameDayArrival ? departureTime : arrivalTime;
    let arrivalIso = withUtcTime(base, arrivalClock);
    if (Date.parse(arrivalIso) <= Date.parse(departureTime)) {
      arrivalIso = withUtcTime(base, arrivalClock, 1);
    }
    arrivalTime = arrivalIso;
  }

  // Extract confirmation number
  const confirmationMatch =
    CONFIRMATION_REGEX.exec(text) ?? CONFIRMATION_LABEL_REGEX.exec(text);
  const confirmationNumber = confirmationMatch?.[1]?.toUpperCase();

  // Extract price
  const priceMatch = PRICE_REGEX.exec(text);
  const totalPrice = priceMatch?.[1] ? priceMatch[1].replace(/,/g, '') : undefined;

  // Extract passenger count
  const paxMatch = PASSENGER_REGEX.exec(text);
  const passengers = paxMatch ? parseInt(paxMatch[1]!, 10) : undefined;

  // Extract hotel name (for hotel bookings)
  const hotelMatch = HOTEL_NAME_REGEX.exec(text);
  const hotelName = hotelMatch?.[1]?.trim();

  // Extract airline from body text
  const airlineMatch = /\b(airline|carrier)\s*(?::|)\s*([A-Za-z\s]+?)(?:\s*\(|\s*,|$)/i.exec(text);
  let airline = airlineMatch?.[2]?.trim();

  // If no explicit airline, try to infer from common airline names
  if (!airline) {
    const knownAirlines = [
      'Delta', 'United', 'American', 'Southwest', 'British Airways', 'Emirates',
      'Qatar', 'Etihad', 'Turkish', 'KLM', 'Air France', 'Lufthansa',
      'Singapore', 'Cathay', 'Japan Airlines', 'JetBlue', 'Virgin',
      'Ryanair', 'EasyJet', 'Wizz Air', 'AirAsia', 'Spirit', 'Frontier',
      'Alaska', 'Air Canada', 'LATAM', 'Kenya Airways', 'Ethiopian',
    ];
    for (const al of knownAirlines) {
      if (text.toLowerCase().includes(al.toLowerCase())) {
        airline = al;
        break;
      }
    }
  }

  // Extract flight number(s) — never treat a currency/fee code or the booking
  // confirmation number as a flight number.
  const allFlightNumbers = extractAllFlightNumbers(text, confirmationNumber);
  const flightNumber = allFlightNumbers[0] ?? extractFlightNumber(text, confirmationNumber);

  // Detect connecting / multi-leg flights
  const legs = extractConnectingLegs(text, allFlightNumbers, departureTime, arrivalTime, airline);
  if (legs && legs.length > 1) {
    from = legs[0]!.from;
    to = legs[legs.length - 1]!.to;
  }

  if (to === 'Unknown' && hotelName) {
    to = hotelName;
  }

  // Build title
  const titleParts: string[] = [];
  if (provider.name) titleParts.push(provider.name);
  if (airline) titleParts.push(airline);
  if (flightNumber) titleParts.push(flightNumber);
  if (hotelName) {
    titleParts.push(`- ${hotelName}`);
  } else if (to !== 'Unknown') {
    titleParts.push(`to ${to}`);
  }
  const title = titleParts.length > 0 ? titleParts.join(' ') : `Trip via ${provider.name}`;

  return {
    title,
    from,
    to,
    departureTime,
    arrivalTime,
    airline,
    flightNumber,
    legs,
    bookingReference: confirmationNumber,
    confirmationNumber,
    provider: provider.name,
    providerType: provider.type,
    hotelName,
    passengers,
    totalPrice,
    rawData: {
      subject,
      bodyPreview: body.substring(0, 300),
    },
  };
}

/* ─── Firestore Write ─────────────────────────────────────────────────────── */

export async function saveBookingImport(
  uid: string,
  booking: ParsedBookingData,
): Promise<string> {
  const tripData = {
    userId: uid,
    title: booking.title,
    from: booking.from,
    to: booking.to,
    departureTime: booking.departureTime,
    arrivalTime: booking.arrivalTime,
    airline: booking.airline ?? null,
    flightNumber: booking.flightNumber ?? null,
    ...(booking.legs && booking.legs.length > 1 ? { legs: booking.legs } : {}),
    bookingReference: booking.bookingReference ?? null,
    confirmationNumber: booking.confirmationNumber ?? null,
    bookingProvider: booking.provider,
    bookingProviderType: booking.providerType,
    hotelName: booking.hotelName ?? null,
    passengers: booking.passengers ?? null,
    totalPrice: booking.totalPrice ?? null,
    _bookingImport: true,
    _bookingImportSource: booking.provider,
    monitoringStatus: 'unknown',
    lastMileStatus: 'none',
    status: 'upcoming',
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  const ref = await db.collection('trips').add(tripData);
  return ref.id;
}