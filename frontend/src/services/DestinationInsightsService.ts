/**
 * DestinationInsightsService.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Fetches dynamic destination information using public APIs.
 * Uses REST Countries API for country data and OpenWeatherMap for weather.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { getDiscoveryWeather } from '@/src/firebase/callables';

const RESTCOUNTRIES_API_KEY = process.env.EXPO_PUBLIC_RESTCOUNTRIES_API_KEY || '';

export interface DestinationInsight {
  countryName: string;
  /** ISO 3166-1 alpha-2 code — required to coordinate a journey. */
  countryCode: string;
  capital: string;
  /** Capital coordinates from REST Countries (null when the API omits them). */
  coordinates: { lat: number; lng: number } | null;
  flagUrl: string;
  flagEmoji: string;
  population: number;
  region: string;
  languages: string[];
  currency: string;
  timezone: string;
  weather: {
    tempC: number;
    description: string;
    icon: string;
    humidity: number;
    windSpeed: number;
  } | null;
  topAttractions: string[];
  funFact: string;
}

export async function fetchDestinationInsights(
  query: string
): Promise<DestinationInsight | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;

  try {
    // 1. Optional paid REST Countries v5 (only when an explicit API key is configured)
    if (RESTCOUNTRIES_API_KEY) {
      const v5Endpoints = [
        `https://api.restcountries.com/countries/v5/names.common/${encodeURIComponent(trimmed)}?fields=name,codes,capital,capitalInfo,latlng,flags,population,region,languages,currencies,timezones`,
        `https://api.restcountries.com/countries/v5/capitals/${encodeURIComponent(trimmed)}?fields=name,codes,capital,capitalInfo,latlng,flags,population,region,languages,currencies,timezones`,
      ];
      for (const url of v5Endpoints) {
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${RESTCOUNTRIES_API_KEY}` },
        }).catch(() => null);
        if (res?.ok) {
          const json = await res.json();
          const objs = json?.data?.objects || [];
          if (objs.length > 0) return await buildInsight(objs[0]);
        }
      }
    }

    // 2. Official free public REST Countries v3.1 API (no API key required)
    const v3Fields = 'name,cca2,capital,capitalInfo,latlng,flags,flag,population,region,languages,currencies,timezones';
    const v3Endpoints = [
      `https://restcountries.com/v3.1/name/${encodeURIComponent(trimmed)}?fields=${v3Fields}`,
      `https://restcountries.com/v3.1/capital/${encodeURIComponent(trimmed)}?fields=${v3Fields}`,
    ];
    for (const url of v3Endpoints) {
      const res = await fetch(url).catch(() => null);
      if (res?.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.length > 0) {
          return await buildInsight(list[0]);
        }
      }
    }

    return null;
  } catch (error) {
    console.warn('[DestinationInsights] fetch error:', error);
    return null;
  }
}

async function buildInsight(country: any): Promise<DestinationInsight> {
  // Support both REST Countries v5 (`names.common`, `codes.alpha_2`) and v3.1 (`name.common`, `cca2`)
  const countryName = country.names?.common || country.name?.common || 'Unknown';
  const countryCode = (
    country.codes?.alpha_2 ||
    country.cca2 ||
    country.codes?.alpha2 ||
    ''
  ).toUpperCase();
  const capital =
    (typeof country.capitals?.[0]?.name === 'string' ? country.capitals[0].name : null) ||
    (typeof country.capital?.[0] === 'string' ? country.capital[0] : null) ||
    'N/A';
  const flagUrl = country.flags?.png || country.flag?.url_png || '';
  const flagEmoji =
    typeof country.flag === 'string'
      ? country.flag
      : country.flags?.emoji || country.flag?.emoji || '';
  const population = country.population || 0;
  const region = country.region || 'N/A';

  // Capital coordinates — never fabricated; null when the API omits them.
  const rawCoords =
    country.capitalInfo?.latlng ||
    country.capitalInfo?.[0]?.latlng ||
    country.latlng ||
    null;
  const coordinates =
    Array.isArray(rawCoords) && rawCoords.length === 2 && rawCoords.every((n) => typeof n === 'number')
      ? { lat: rawCoords[0], lng: rawCoords[1] }
      : null;

  // Languages: v5 returns array [{name}], v3.1 returns object { eng: "English" }
  const languages: string[] = Array.isArray(country.languages)
    ? country.languages.map((lang: any) => lang?.name || String(lang)).filter(Boolean)
    : country.languages && typeof country.languages === 'object'
      ? Object.values(country.languages).map((v) => String(v)).filter(Boolean)
      : [];

  // Currencies: v5 returns array [{code, name, symbol}], v3.1 returns object { UGX: { name, symbol } }
  const currency = Array.isArray(country.currencies)
    ? country.currencies
        .map((c: any) => `${c.name} (${c.code}${c.symbol ? ' ' + c.symbol : ''})`)
        .join(', ')
    : country.currencies && typeof country.currencies === 'object'
      ? Object.entries(country.currencies)
          .map(([code, c]: [string, any]) => `${c?.name ?? code} (${code}${c?.symbol ? ' ' + c.symbol : ''})`)
          .join(', ')
      : 'N/A';

  const timezone = country.timezones?.[0] || 'UTC';

  // Step 2: Get real-world weather via cached backend proxy (prefers exact capital coords)
  let weather: DestinationInsight['weather'] = null;
  if (coordinates || capital !== 'N/A') {
    try {
      const w = await getDiscoveryWeather(
        coordinates ? { lat: coordinates.lat, lng: coordinates.lng } : { city: capital },
      );
      if (w && typeof w.tempC === 'number') {
        weather = {
          tempC: Math.round(w.tempC),
          description: w.condition || 'Clear',
          icon: w.icon || '',
          humidity: w.humidity ?? 0,
          windSpeed: w.windKph ?? 0,
        };
      }
    } catch (error) {
      console.warn(`Weather fetch error for ${capital}:`, error);
    }
  }

  // Step 3: Generate top attractions based on country
  const topAttractions = getTopAttractions(countryName, capital, region);

  // Step 4: Generate fun fact
  const funFact = getFunFact(countryName, population, region);

  return {
    countryName,
    countryCode,
    capital,
    coordinates,
    flagUrl,
    flagEmoji,
    population,
    region,
    languages,
    currency,
    timezone,
    weather,
    topAttractions,
    funFact,
  };
}

function getTopAttractions(country: string, capital: string, region: string): string[] {
  // Generate dynamic attractions based on country/region context
  // These are contextual suggestions, not hardcoded per-country
  const genericAttractions: string[] = [
    capital !== 'N/A' ? `${capital} City Center & Landmarks` : `National Parks & Nature Reserves`,
    `Local Cuisine & Food Markets`,
  ];

  if (region === 'Africa') {
    genericAttractions.push('Safari & Wildlife Experiences');
    genericAttractions.push('Cultural Heritage Museums');
  } else if (region === 'Europe') {
    genericAttractions.push('Historic Castles & Cathedrals');
    genericAttractions.push('Art Galleries & Museums');
  } else if (region === 'Asia') {
    genericAttractions.push('Ancient Temples & Palaces');
    genericAttractions.push('Street Food Tours');
  } else if (region === 'Americas') {
    genericAttractions.push('National Parks & Hiking Trails');
    genericAttractions.push('Cultural Festivals & Events');
  } else if (region === 'Oceania') {
    genericAttractions.push('Beaches & Coastal Walks');
    genericAttractions.push('Indigenous Cultural Experiences');
  } else {
    genericAttractions.push('Historical Landmarks');
    genericAttractions.push('Local Cultural Experiences');
  }

  return genericAttractions.slice(0, 5);
}

function getFunFact(country: string, population: number, region: string): string {
  const facts = [
    `${country} has a population of ${formatPopulation(population)} people.`,
    population > 100_000_000
      ? `${country} is one of the most populous countries in ${region}.`
      : population < 1_000_000
        ? `${country} is one of the smaller nations, offering an intimate travel experience.`
        : `${country} offers a wonderful blend of culture and nature in ${region}.`,
    `${country} is located in ${region}, with diverse landscapes waiting to be explored.`,
  ];
  return facts[Math.floor(Math.random() * facts.length)];
}

function formatPopulation(num: number): string {
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(1)} billion`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)} million`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)} thousand`;
  return num.toString();
}