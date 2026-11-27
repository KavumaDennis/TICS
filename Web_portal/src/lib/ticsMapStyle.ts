/**
 * ticsMapStyle.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Custom Google Maps API styling matching the TICS matte dark-navy palette
 * (navy-950 #05070f, navy-900 #070a14, navy-800 #0b0f1f, navy-700 #111728,
 * navy-500 #232d47, brand-400 #60a5fa, ink-subtle #8b96ae).
 *
 * Also provides a resilient Google Maps JS API loader that gracefully falls
 * back if the API key is missing, offline, or hits a referrer/API restriction.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface TicsMapStyleRule {
  featureType?: string;
  elementType?: string;
  stylers: Array<Record<string, string | number>>;
}

export const TICS_GOOGLE_MAP_STYLES: TicsMapStyleRule[] = [
  { elementType: 'geometry', stylers: [{ color: '#0b0f1f' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#070a14' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8b96ae' }] },
  {
    featureType: 'administrative',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#232d47' }],
  },
  {
    featureType: 'administrative.country',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#2e3a5c' }],
  },
  {
    featureType: 'administrative.locality',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#d8e1f0' }],
  },
  {
    featureType: 'administrative.neighborhood',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#94a3b8' }],
  },
  {
    featureType: 'landscape.natural',
    elementType: 'geometry',
    stylers: [{ color: '#090d1b' }],
  },
  {
    featureType: 'landscape.man_made',
    elementType: 'geometry',
    stylers: [{ color: '#0e1428' }],
  },
  {
    featureType: 'poi',
    elementType: 'geometry',
    stylers: [{ color: '#10172b' }],
  },
  {
    featureType: 'poi',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#7c8ba6' }],
  },
  {
    featureType: 'poi.business',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#0c1b22' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#5c8a8a' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry',
    stylers: [{ color: '#162038' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#0b1020' }],
  },
  {
    featureType: 'road',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#8b96ae' }],
  },
  {
    featureType: 'road.arterial',
    elementType: 'geometry',
    stylers: [{ color: '#1c2846' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry',
    stylers: [{ color: '#24355e' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#141e38' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#bfdbfe' }],
  },
  {
    featureType: 'transit',
    elementType: 'geometry',
    stylers: [{ color: '#141d35' }],
  },
  {
    featureType: 'transit.station.airport',
    elementType: 'geometry',
    stylers: [{ color: '#182442' }],
  },
  {
    featureType: 'transit.station.airport',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#93c5fd' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#05070f' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#46618e' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.stroke',
    stylers: [{ color: '#05070f' }],
  },
];

let mapsLoaderPromise: Promise<any> | null = null;
let googleMapsAuthFailed = false;

/**
 * Dynamically loads the Google Maps JavaScript API once per session.
 * Rejects cleanly if the key is absent, network fails, or Google fires
 * `gm_authFailure` (API not enabled / referrer mismatch).
 */
export function loadGoogleMapsApi(apiKey?: string): Promise<any> {
  const key = (apiKey || '').trim();
  if (!key || googleMapsAuthFailed) {
    return Promise.reject(new Error('Google Maps API key unavailable'));
  }

  const win = window as any;
  if (win.google?.maps?.Map) {
    return Promise.resolve(win.google.maps);
  }

  if (mapsLoaderPromise) return mapsLoaderPromise;

  mapsLoaderPromise = new Promise((resolve, reject) => {
    const prevAuthFailure = win.gm_authFailure;
    let settled = false;

    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      mapsLoaderPromise = null;
      reject(new Error(reason));
    };

    win.gm_authFailure = () => {
      googleMapsAuthFailed = true;
      if (typeof prevAuthFailure === 'function') prevAuthFailure();
      fail('Google Maps authentication failed');
    };

    const existing = document.querySelector<HTMLScriptElement>('script[data-tics-gmaps="1"]');
    if (existing) {
      existing.addEventListener('load', () => {
        if (!settled && win.google?.maps?.Map) {
          settled = true;
          resolve(win.google.maps);
        } else {
          fail('Google Maps failed to initialize');
        }
      });
      existing.addEventListener('error', () => fail('Google Maps script failed to load'));
      return;
    }

    const script = document.createElement('script');
    script.dataset.ticsGmaps = '1';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly`;

    const timeout = window.setTimeout(() => fail('Google Maps load timed out'), 8000);

    script.onload = () => {
      window.clearTimeout(timeout);
      if (settled || googleMapsAuthFailed) return;
      if (win.google?.maps?.Map) {
        settled = true;
        resolve(win.google.maps);
      } else {
        fail('Google Maps SDK unavailable after load');
      }
    };

    script.onerror = () => {
      window.clearTimeout(timeout);
      fail('Google Maps network load error');
    };

    document.head.appendChild(script);
  });

  return mapsLoaderPromise;
}
