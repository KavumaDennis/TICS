/**
 * Unified 5-tier Travel Risk Assessment Engine.
 *
 * Replaces fragmented client/server weather & disruption thresholds with one
 * deterministic, unit-testable service covering severe weather, heavy rain,
 * wind, flight delays/cancellations/diversions, and validity windows.
 */

import type { NormalizedFlightRecord } from './flightNormalizer';

export type RiskSeverity = 'informational' | 'low' | 'moderate' | 'high' | 'critical';
export type LegacyAlertSeverity = 'info' | 'warning' | 'critical';

export type RiskCategory =
  | 'severe_weather'
  | 'heavy_rainfall'
  | 'high_wind'
  | 'flight_delay'
  | 'flight_cancellation'
  | 'flight_diversion'
  | 'gate_or_terminal_change'
  | 'transport_disruption';

export interface WeatherObservationInput {
  location: string;
  tempC: number;
  windKph: number;
  weatherMain: string;
  description: string;
  rainProbability?: number | null; // 0..1
  isForecast: boolean;
  observedAt: string;
}

export interface AssessedRisk {
  id: string;
  category: RiskCategory;
  severity: RiskSeverity;
  legacySeverity: LegacyAlertSeverity;
  affectedLocation: string;
  tripId: string;
  title: string;
  description: string;
  recommendedAction: string;
  source: 'openweather' | 'aviationstack' | 'system';
  confidence: 'high' | 'medium' | 'low';
  detectedAt: string;
  expiresAt: string;
  dedupKey: string;
}

export function mapRiskToLegacySeverity(severity: RiskSeverity): LegacyAlertSeverity {
  if (severity === 'critical') return 'critical';
  if (severity === 'high' || severity === 'moderate') return 'warning';
  return 'info';
}

export function computeCanonicalWeatherRiskScore(w: WeatherObservationInput): {
  riskScore: number;
  severity: RiskSeverity;
  summary: string;
} {
  let score = 0;
  const main = (w.weatherMain || '').toLowerCase();
  const desc = (w.description || '').toLowerCase();

  if (main.includes('thunderstorm') || desc.includes('tornado') || desc.includes('hurricane') || desc.includes('cyclone')) {
    score += 7;
  } else if (desc.includes('heavy') && (main.includes('rain') || main.includes('snow'))) {
    score += 5;
  } else if (main.includes('rain') || main.includes('snow') || main.includes('squall')) {
    score += 2;
  } else if (main.includes('fog') || main.includes('mist') || main.includes('haze')) {
    score += 2;
  }

  if (w.windKph >= 65) score += 4;
  else if (w.windKph >= 45) score += 2;

  if (w.tempC >= 40 || w.tempC <= -10) score += 3;
  else if (w.tempC >= 35 || w.tempC <= 0) score += 1;

  if (typeof w.rainProbability === 'number' && w.rainProbability >= 0.8) {
    score += 1;
  }

  const clamped = Math.min(10, Math.max(0, score));
  let severity: RiskSeverity;
  let summary: string;

  if (clamped >= 8) {
    severity = 'critical';
    summary = `Severe weather conditions (${w.description}) in ${w.location}`;
  } else if (clamped >= 6) {
    severity = 'high';
    summary = `Disruptive weather (${w.description}) in ${w.location}`;
  } else if (clamped >= 4) {
    severity = 'moderate';
    summary = `Moderate weather impact (${w.description}) in ${w.location}`;
  } else if (clamped >= 2) {
    severity = 'low';
    summary = `Light weather advisory (${w.description}) in ${w.location}`;
  } else {
    severity = 'informational';
    summary = `Clear/normal conditions (${w.description}) in ${w.location}`;
  }

  return { riskScore: clamped, severity, summary };
}

/**
 * Assess deterministic travel risks from verified weather + flight data.
 * Ordinary weather (riskScore < 4) is never escalated as an emergency/disruption.
 */
export function assessTravelRisks(params: {
  tripId: string;
  destination: string;
  weather?: WeatherObservationInput | null;
  forecastWeather?: WeatherObservationInput | null;
  flight?: NormalizedFlightRecord | null;
  nowIso?: string;
}): AssessedRisk[] {
  const { tripId, destination, weather, forecastWeather, flight } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nowMs = Date.parse(nowIso);
  const sixHoursLater = new Date(nowMs + 6 * 3_600_000).toISOString();
  const risks: AssessedRisk[] = [];

  // 1. Flight cancellation & diversion (highest priority)
  if (flight?.normalizedStatus === 'cancelled') {
    risks.push({
      id: `${tripId}_risk_flight_cancelled`,
      category: 'flight_cancellation',
      severity: 'critical',
      legacySeverity: 'critical',
      affectedLocation: flight.departureAirport ?? destination,
      tripId,
      title: `Flight ${flight.flightNumber} cancelled`,
      description: `Provider reports flight ${flight.flightNumber} is cancelled (raw status: ${flight.rawProviderStatus ?? 'cancelled'}).`,
      recommendedAction: 'Contact your airline for rebooking and update any airport pickup or hotel check-in arrangements.',
      source: 'aviationstack',
      confidence: 'high',
      detectedAt: nowIso,
      expiresAt: new Date(nowMs + 24 * 3_600_000).toISOString(),
      dedupKey: `${tripId}:flight_cancellation:${flight.flightNumber}`,
    });
  } else if (flight?.normalizedStatus === 'diverted') {
    risks.push({
      id: `${tripId}_risk_flight_diverted`,
      category: 'flight_diversion',
      severity: 'critical',
      legacySeverity: 'critical',
      affectedLocation: flight.arrivalAirport ?? destination,
      tripId,
      title: `Flight ${flight.flightNumber} diverted`,
      description: `Flight ${flight.flightNumber} has been diverted. Confirm the revised arrival airport with your airline.`,
      recommendedAction: 'Notify your ground transport operator and check airline updates before proceeding.',
      source: 'aviationstack',
      confidence: 'high',
      detectedAt: nowIso,
      expiresAt: new Date(nowMs + 12 * 3_600_000).toISOString(),
      dedupKey: `${tripId}:flight_diversion:${flight.flightNumber}`,
    });
  }

  // 2. Significant flight delay (>= 30 minutes)
  if (flight && typeof flight.delayMinutes === 'number' && flight.delayMinutes >= 30 && flight.normalizedStatus !== 'cancelled') {
    const severity: RiskSeverity =
      flight.delayMinutes >= 120 ? 'critical'
      : flight.delayMinutes >= 60 ? 'high'
      : 'moderate';
    const bucket = Math.floor(flight.delayMinutes / 15) * 15;
    risks.push({
      id: `${tripId}_risk_flight_delay`,
      category: 'flight_delay',
      severity,
      legacySeverity: mapRiskToLegacySeverity(severity),
      affectedLocation: flight.departureAirport ?? destination,
      tripId,
      title: `Flight ${flight.flightNumber} delayed ${flight.delayMinutes} min`,
      description: `Verified departure delay of ${flight.delayMinutes} minutes. Revised arrival and ground pickup timing may be affected.`,
      recommendedAction:
        flight.delayMinutes >= 120
          ? 'Review airline rebooking options and alert your pickup operator and accommodation.'
          : 'Monitor gate updates and notify your pickup operator if arrival shifts further.',
      source: 'aviationstack',
      confidence: 'high',
      detectedAt: nowIso,
      expiresAt: sixHoursLater,
      dedupKey: `${tripId}:flight_delay:${bucket}`,
    });
  }

  // 3. Weather risk (current observation vs forecast clearly distinguished)
  const evalWeather = (w: WeatherObservationInput, tag: 'current' | 'forecast') => {
    const { riskScore, severity, summary } = computeCanonicalWeatherRiskScore(w);
    // Do not escalate ordinary weather conditions
    if (riskScore < 4) return;
    const isHeavyRain = (w.weatherMain || '').toLowerCase().includes('rain') || (w.description || '').toLowerCase().includes('rain');
    const category: RiskCategory =
      w.windKph >= 55 ? 'high_wind'
      : isHeavyRain && riskScore < 8 ? 'heavy_rainfall'
      : 'severe_weather';

    risks.push({
      id: `${tripId}_risk_weather_${tag}`,
      category,
      severity,
      legacySeverity: mapRiskToLegacySeverity(severity),
      affectedLocation: w.location || destination,
      tripId,
      title: `${tag === 'forecast' ? 'Forecast weather alert' : 'Weather alert'} for ${w.location || destination}`,
      description: `${summary} (${Math.round(w.tempC)}°C, wind ${Math.round(w.windKph)} km/h). Source: ${tag === 'forecast' ? 'OpenWeather forecast' : 'OpenWeather current observation'}.`,
      recommendedAction:
        severity === 'critical' || severity === 'high'
          ? 'Allow extra buffer for airport transfers and check outdoor plans or flight status.'
          : 'Pack appropriate weather gear and monitor updated forecasts before departure.',
      source: 'openweather',
      confidence: tag === 'current' ? 'high' : 'medium',
      detectedAt: nowIso,
      expiresAt: sixHoursLater,
      dedupKey: `${tripId}:weather:${tag}:${severity}`,
    });
  };

  if (weather) evalWeather(weather, 'current');
  if (forecastWeather) evalWeather(forecastWeather, 'forecast');

  // Sort by severity descending
  const rank: Record<RiskSeverity, number> = {
    critical: 5,
    high: 4,
    moderate: 3,
    low: 2,
    informational: 1,
  };
  risks.sort((a, b) => rank[b.severity] - rank[a.severity]);

  return risks;
}
