/**
 * ticsMapStyle.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Custom Google Maps API style JSON inspired by luminous midnight-navy urban
 * cartography: deep oceanic navy land/water, glowing cyan-blue street grids,
 * warm coral-amber major highway arteries, and crisp ice-blue district labels.
 * Shared across MapScreen, Last-Mile maps, and Ride Tracking maps.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface TicsMapStyleRule {
  featureType?: string;
  elementType?: string;
  stylers: Array<Record<string, string | number>>;
}

export const TICS_MAP_PALETTE = {
  bgDeep: '#030A18',
  water: '#020814',
  land: '#051126',
  landElevated: '#071731',
  roadLocal: '#123663',
  roadLocalStroke: '#071933',
  roadArterial: '#1F5FA8',
  roadArterialStroke: '#0A254D',
  roadHighway: '#3584E4',
  roadHighwayWarm: '#C97B63',
  routePrimaryCore: '#38BDF8',
  routePrimaryMid: '#2563EB',
  routePrimaryGlow: 'rgba(37, 99, 235, 0.34)',
  routeAltCore: '#F97316',
  routeAltTail: '#EA580C',
  routeAltGlow: 'rgba(249, 115, 22, 0.28)',
  labelLight: '#E0F2FE',
  labelMuted: '#7FA8D6',
} as const;

export const TICS_GOOGLE_MAP_STYLES: TicsMapStyleRule[] = [
  { elementType: 'geometry', stylers: [{ color: '#051126' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#030A18' }, { weight: 3 }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7FA8D6' }] },
  {
    featureType: 'administrative',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#14335E' }],
  },
  {
    featureType: 'administrative.country',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#1E4A84' }],
  },
  {
    featureType: 'administrative.locality',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#E0F2FE' }],
  },
  {
    featureType: 'administrative.neighborhood',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#93C5FD' }],
  },
  {
    featureType: 'landscape.natural',
    elementType: 'geometry',
    stylers: [{ color: '#040F22' }],
  },
  {
    featureType: 'landscape.man_made',
    elementType: 'geometry',
    stylers: [{ color: '#071731' }],
  },
  {
    featureType: 'landscape.man_made',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#0E2B54' }],
  },
  {
    featureType: 'poi',
    elementType: 'geometry',
    stylers: [{ color: '#081C3A' }],
  },
  {
    featureType: 'poi',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#6FA1D8' }],
  },
  {
    featureType: 'poi.business',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#051A2B' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#38BDF8' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry',
    stylers: [{ color: '#143B6E' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#071A38' }],
  },
  {
    featureType: 'road',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#93C5FD' }],
  },
  {
    featureType: 'road.local',
    elementType: 'geometry',
    stylers: [{ color: '#123868' }],
  },
  {
    featureType: 'road.arterial',
    elementType: 'geometry',
    stylers: [{ color: '#2468B8' }],
  },
  {
    featureType: 'road.arterial',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#0D2F5E' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry',
    stylers: [{ color: '#3B8CE8' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#A85F4B' }],
  },
  {
    featureType: 'road.highway.controlled_access',
    elementType: 'geometry',
    stylers: [{ color: '#C97B63' }],
  },
  {
    featureType: 'road.highway.controlled_access',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#2563EB' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#E0F2FE' }],
  },
  {
    featureType: 'transit',
    elementType: 'geometry',
    stylers: [{ color: '#0F2E5A' }],
  },
  {
    featureType: 'transit.station.airport',
    elementType: 'geometry',
    stylers: [{ color: '#133A70' }],
  },
  {
    featureType: 'transit.station.airport',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#7DD3FC' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#020814' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#2D598E' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.stroke',
    stylers: [{ color: '#020814' }],
  },
];
