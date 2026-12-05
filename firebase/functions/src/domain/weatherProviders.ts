/**
 * Multi-Provider Real-World Weather & Aviation METAR Enrichment
 * ─────────────────────────────────────────────────────────────
 * 1. Open-Meteo (https://open-meteo.com):
 *    - 100% free, no API key required, high-resolution global forecasts up to 16 days.
 *    - Used as automatic fallback when OpenWeather fails or lacks an API key, AND
 *      for trips 5–16 days out (beyond OpenWeather's 5-day free forecast window).
 * 2. NOAA Aviation Weather METAR (https://aviationweather.gov):
 *    - 100% free, official airport METAR observations (visibility, wind/gusts,
 *      flight category VFR/MVFR/IFR/LIFR, thunderstorms) by airport ICAO code.
 */

import { logger } from 'firebase-functions';

export interface OpenMeteoCurrentAndForecast {
  provider: 'open-meteo';
  tempC: number | null;
  feelsLikeC: number | null;
  humidity: number | null;
  windKph: number | null;
  weatherMain: string;
  description: string;
  icon: string;
  forecast: Array<{ dtTxt: string; tempC: number; description: string; rainProb: number }>;
  arrivalDayForecast?: {
    date: string;
    tempMaxC: number;
    tempMinC: number;
    rainProb: number;
    description: string;
    weatherMain: string;
  } | null;
}

export interface AirportMetarSummary {
  icao: string;
  observedAt: string | null;
  flightCategory: string | null; // VFR | MVFR | IFR | LIFR
  tempC: number | null;
  windKph: number | null;
  windGustKph: number | null;
  visibilityStatuteMiles: number | null;
  rawOb: string | null;
  advisory: string | null;
}

/* ─── WMO Weather Code Decoder ─────────────────────────────────────────────── */

function decodeWmoCode(code: number): { main: string; description: string; icon: string } {
  if (code === 0) return { main: 'Clear', description: 'clear sky', icon: '01d' };
  if (code === 1) return { main: 'Clear', description: 'mainly clear', icon: '02d' };
  if (code === 2) return { main: 'Clouds', description: 'partly cloudy', icon: '03d' };
  if (code === 3) return { main: 'Clouds', description: 'overcast', icon: '04d' };
  if (code === 45 || code === 48) return { main: 'Fog', description: 'fog', icon: '50d' };
  if (code >= 51 && code <= 57) return { main: 'Drizzle', description: 'drizzle', icon: '09d' };
  if (code >= 61 && code <= 65) return { main: 'Rain', description: code === 65 ? 'heavy rain' : 'rain', icon: '10d' };
  if (code === 66 || code === 67) return { main: 'Rain', description: 'freezing rain', icon: '13d' };
  if (code >= 71 && code <= 77) return { main: 'Snow', description: 'snowfall', icon: '13d' };
  if (code >= 80 && code <= 82) return { main: 'Rain', description: code === 82 ? 'violent rain showers' : 'rain showers', icon: '09d' };
  if (code === 85 || code === 86) return { main: 'Snow', description: 'snow showers', icon: '13d' };
  if (code >= 95 && code <= 99) return { main: 'Thunderstorm', description: code >= 96 ? 'thunderstorm with hail' : 'thunderstorm', icon: '11d' };
  return { main: 'Clouds', description: 'mixed conditions', icon: '03d' };
}

/* ─── Open-Meteo 16-Day Weather Fetcher ────────────────────────────────────── */

export async function fetchOpenMeteoWeather(
  lat: number,
  lng: number,
  targetArrivalIso?: string | null,
): Promise<OpenMeteoCurrentAndForecast | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&forecast_days=16&timezone=auto`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_500);

  try {
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) return null;

    const json: any = await resp.json();
    const cur = json?.current ?? {};
    const curWmo = decodeWmoCode(Number(cur.weather_code ?? 0));

    const dailyTimes: string[] = Array.isArray(json?.daily?.time) ? json.daily.time : [];
    const dailyCodes: number[] = Array.isArray(json?.daily?.weather_code) ? json.daily.weather_code : [];
    const dailyMax: number[] = Array.isArray(json?.daily?.temperature_2m_max) ? json.daily.temperature_2m_max : [];
    const dailyMin: number[] = Array.isArray(json?.daily?.temperature_2m_min) ? json.daily.temperature_2m_min : [];
    const dailyRain: number[] = Array.isArray(json?.daily?.precipitation_probability_max)
      ? json.daily.precipitation_probability_max
      : [];

    const forecast = dailyTimes.slice(0, 6).map((dateStr, idx) => {
      const wmo = decodeWmoCode(Number(dailyCodes[idx] ?? 0));
      const maxT = typeof dailyMax[idx] === 'number' ? dailyMax[idx] : 0;
      const minT = typeof dailyMin[idx] === 'number' ? dailyMin[idx] : maxT;
      return {
        dtTxt: `${dateStr} 12:00:00`,
        tempC: Math.round(((maxT + minT) / 2) * 10) / 10,
        description: wmo.description,
        rainProb: typeof dailyRain[idx] === 'number' ? Math.min(1, Math.max(0, dailyRain[idx] / 100)) : 0,
      };
    });

    // Match exact trip arrival day (up to 16 days ahead)
    let arrivalDayForecast: OpenMeteoCurrentAndForecast['arrivalDayForecast'] = null;
    if (targetArrivalIso) {
      const arrivalMs = Date.parse(targetArrivalIso);
      if (Number.isFinite(arrivalMs)) {
        const arrivalYmd = new Date(arrivalMs).toISOString().slice(0, 10);
        const idx = dailyTimes.indexOf(arrivalYmd);
        if (idx >= 0) {
          const wmo = decodeWmoCode(Number(dailyCodes[idx] ?? 0));
          arrivalDayForecast = {
            date: arrivalYmd,
            tempMaxC: Math.round(Number(dailyMax[idx] ?? 0)),
            tempMinC: Math.round(Number(dailyMin[idx] ?? 0)),
            rainProb: typeof dailyRain[idx] === 'number' ? Math.min(1, Math.max(0, dailyRain[idx] / 100)) : 0,
            description: wmo.description,
            weatherMain: wmo.main,
          };
        }
      }
    }

    return {
      provider: 'open-meteo',
      tempC: typeof cur.temperature_2m === 'number' ? cur.temperature_2m : null,
      feelsLikeC: typeof cur.apparent_temperature === 'number' ? cur.apparent_temperature : null,
      humidity: typeof cur.relative_humidity_2m === 'number' ? cur.relative_humidity_2m : null,
      windKph: typeof cur.wind_speed_10m === 'number' ? Math.round(cur.wind_speed_10m) : null,
      weatherMain: curWmo.main,
      description: curWmo.description,
      icon: `https://openweathermap.org/img/wn/${curWmo.icon}@2x.png`,
      forecast,
      arrivalDayForecast,
    };
  } catch (err) {
    clearTimeout(timer);
    logger.warn('[weatherProviders] Open-Meteo fetch error:', err);
    return null;
  }
}

/* ─── NOAA Aviation Weather METAR ──────────────────────────────────────────── */

export async function fetchAirportMetar(icaoCode?: string | null): Promise<AirportMetarSummary | null> {
  const icao = String(icaoCode ?? '').trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(icao)) return null;

  const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icao)}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_500);

  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'TICS-TravelIntelligence/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;

    const json: any = await resp.json().catch(() => null);
    const obs = Array.isArray(json) ? json[0] : null;
    if (!obs) return null;

    const windKt = typeof obs.wspd === 'number' ? obs.wspd : null;
    const gustKt = typeof obs.wgst === 'number' ? obs.wgst : null;
    const windKph = windKt !== null ? Math.round(windKt * 1.852) : null;
    const windGustKph = gustKt !== null ? Math.round(gustKt * 1.852) : null;
    const visRaw = obs.visib;
    const visibilityStatuteMiles =
      typeof visRaw === 'number'
        ? visRaw
        : typeof visRaw === 'string' && !Number.isNaN(parseFloat(visRaw))
          ? parseFloat(visRaw)
          : null;
    const flightCategory = typeof obs.fltCat === 'string' ? obs.fltCat.toUpperCase() : null;
    const rawOb = typeof obs.rawOb === 'string' ? obs.rawOb : null;

    const advisoryParts: string[] = [];
    if (flightCategory === 'IFR' || flightCategory === 'LIFR') {
      advisoryParts.push(`${flightCategory} low-visibility airport conditions`);
    }
    if (windGustKph && windGustKph >= 45) {
      advisoryParts.push(`strong runway gusts (${windGustKph} km/h)`);
    }
    if (rawOb && /\b(TS|TSRA|VCTS|SQ|FC)\b/.test(rawOb)) {
      advisoryParts.push('thunderstorm activity reported near airport');
    }

    return {
      icao,
      observedAt: typeof obs.reportTime === 'string' ? obs.reportTime : null,
      flightCategory,
      tempC: typeof obs.temp === 'number' ? obs.temp : null,
      windKph,
      windGustKph,
      visibilityStatuteMiles,
      rawOb,
      advisory: advisoryParts.length > 0 ? advisoryParts.join('; ') : null,
    };
  } catch (err) {
    clearTimeout(timer);
    logger.warn(`[weatherProviders] NOAA METAR fetch error for ${icao}:`, err);
    return null;
  }
}
