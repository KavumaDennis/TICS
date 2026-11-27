/**
 * InteractiveMapView.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Crash-proof interactive custom-styled TICS map rendered via
 * react-native-webview (full React Native 0.81 / Expo SDK 54 Fabric support).
 *
 * Primary engine: Google Maps JavaScript API with custom TICS_GOOGLE_MAP_STYLES
 * matching the TICS matte dark-navy palette.
 * Automatic fallback: TICS-navy-graded CartoDB DarkMatter Leaflet map if the
 * Google Maps API key is unavailable, restricted, or fails to load.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleProp, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { SafeText } from '@/src/components/responsive/SafeText';
import { MapErrorBoundary } from '@/src/components/MapErrorBoundary';
import { isValidLatLng, type LatLng } from '@/src/utils/mapGeometry';
import { TICS_GOOGLE_MAP_STYLES } from '@/src/utils/ticsMapStyle';

let WebViewComponent: any = null;
if (Platform.OS !== 'web') {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    WebViewComponent = require('react-native-webview').WebView;
  } catch (err) {
    console.warn('[InteractiveMapView] react-native-webview unavailable:', err);
  }
}

const GOOGLE_MAPS_API_KEY = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '').trim();

export interface MapMarkerItem {
  id: string;
  latitude: number;
  longitude: number;
  title?: string;
  description?: string;
  color?: string;
}

export interface InteractiveMapViewProps {
  markers?: MapMarkerItem[];
  polyline?: LatLng[];
  polylineColor?: string;
  polylineDashed?: boolean;
  initialCenter?: LatLng;
  initialZoom?: number;
  style?: StyleProp<ViewStyle>;
}

function buildCustomMapHtml(initialCenter: LatLng, initialZoom: number, apiKey: string): string {
  const lat = Number.isFinite(initialCenter.latitude) ? initialCenter.latitude : 0.3476;
  const lng = Number.isFinite(initialCenter.longitude) ? initialCenter.longitude : 32.5825;
  const zoom = Number.isFinite(initialZoom) ? Math.max(2, Math.min(18, initialZoom)) : 12;
  const stylesJson = JSON.stringify(TICS_GOOGLE_MAP_STYLES);
  const safeKey = encodeURIComponent(apiKey);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map {
      margin: 0; padding: 0; width: 100%; height: 100%;
      background: #070a14; overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .leaflet-container { background: #070a14; }
    .tics-dark-tiles {
      filter: invert(100%) hue-rotate(196deg) brightness(0.84) contrast(1.08) saturate(1.15);
    }
    .leaflet-control-zoom {
      border: 1px solid rgba(255,255,255,0.12) !important;
      border-radius: 10px !important;
      overflow: hidden;
      box-shadow: 0 4px 12px rgba(0,0,0,0.45) !important;
    }
    .leaflet-control-zoom a {
      background: #111728 !important;
      color: #cbd5e1 !important;
      border-bottom: 1px solid rgba(255,255,255,0.08) !important;
    }
    .leaflet-control-zoom a:hover {
      background: #1b2338 !important;
      color: #f5f7fb !important;
    }
    .leaflet-popup-content-wrapper {
      background: #111728; color: #f5f7fb; border: 1px solid rgba(255,255,255,0.12);
      border-radius: 12px; box-shadow: 0 8px 20px rgba(0,0,0,0.55);
    }
    .leaflet-popup-tip { background: #111728; }
    .gm-style .gm-style-iw-c {
      background: #111728 !important;
      color: #f5f7fb !important;
      border: 1px solid rgba(255,255,255,0.12) !important;
      border-radius: 12px !important;
      padding: 10px 12px !important;
    }
    .gm-style .gm-style-iw-d { overflow: auto !important; color: #f5f7fb !important; }
    .gm-style .gm-style-iw-tc::after { background: #111728 !important; }
    .tics-pin {
      width: 15px; height: 15px; border-radius: 999px;
      border: 3px solid #f5f7fb; box-shadow: 0 2px 6px rgba(0,0,0,0.55);
    }
    #offline-fallback {
      display: none; position: absolute; inset: 0;
      align-items: center; justify-content: center; flex-direction: column;
      color: #cbd5e1; text-align: center; padding: 24px; background: #0b0f1f;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div id="offline-fallback">
    <div style="font-size:15px;color:#f5f7fb;margin-bottom:6px;">Map tiles unavailable offline</div>
    <div id="offline-summary" style="font-size:12px;color:#8b96ae;">Your trip route and coordinates remain saved.</div>
  </div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    (function() {
      var TICS_STYLES = ${stylesJson};
      var INITIAL_LAT = ${lat};
      var INITIAL_LNG = ${lng};
      var INITIAL_ZOOM = ${zoom};
      var HAS_GMAPS_KEY = ${apiKey ? 'true' : 'false'};

      var engine = null; // 'google' | 'leaflet'
      var gMap = null;
      var gMarkers = [];
      var gPolylines = [];
      var gInfoWindow = null;

      var lMap = null;
      var lMarkerLayer = null;
      var lRouteLayer = null;

      var hasFitted = false;
      var lastSignature = '';
      var fallbackTimer = null;

      function esc(str) {
        return String(str || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function showOfflineFallback(payload) {
        var fb = document.getElementById('offline-fallback');
        if (fb) fb.style.display = 'flex';
        var sum = document.getElementById('offline-summary');
        if (sum && payload && payload.markers && payload.markers.length) {
          sum.textContent = payload.markers.map(function(m) {
            return (m.title || 'Point') + ' (' + m.latitude.toFixed(3) + ', ' + m.longitude.toFixed(3) + ')';
          }).join('  ->  ');
        }
      }

      function clearGoogleOverlays() {
        for (var i = 0; i < gMarkers.length; i++) gMarkers[i].setMap(null);
        for (var j = 0; j < gPolylines.length; j++) gPolylines[j].setMap(null);
        gMarkers = [];
        gPolylines = [];
      }

      function initLeafletFallback() {
        if (engine === 'leaflet' && lMap) return true;
        if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
        clearGoogleOverlays();
        gMap = null;

        var container = document.getElementById('map');
        if (container) container.innerHTML = '';

        if (typeof L === 'undefined') {
          showOfflineFallback(window.__pendingPayload || null);
          return false;
        }
        engine = 'leaflet';
        lMap = L.map('map', { zoomControl: true, attributionControl: false }).setView([INITIAL_LAT, INITIAL_LNG], INITIAL_ZOOM);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          className: 'tics-dark-tiles'
        }).addTo(lMap);
        lMarkerLayer = L.layerGroup().addTo(lMap);
        lRouteLayer = L.layerGroup().addTo(lMap);
        hasFitted = false;
        if (window.__pendingPayload) renderLeaflet(window.__pendingPayload);
        return true;
      }

      function initGoogleMap() {
        if (!window.google || !window.google.maps || !window.google.maps.Map) {
          return initLeafletFallback();
        }
        if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
        engine = 'google';
        gMap = new window.google.maps.Map(document.getElementById('map'), {
          center: { lat: INITIAL_LAT, lng: INITIAL_LNG },
          zoom: INITIAL_ZOOM,
          styles: TICS_STYLES,
          backgroundColor: '#070a14',
          disableDefaultUI: false,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          zoomControl: true,
          gestureHandling: 'greedy'
        });
        gInfoWindow = new window.google.maps.InfoWindow();
        if (window.__pendingPayload) renderGoogle(window.__pendingPayload);
        return true;
      }

      function renderGoogle(payload) {
        if (!gMap || !window.google || !window.google.maps) return;
        clearGoogleOverlays();

        var bounds = new window.google.maps.LatLngBounds();
        var count = 0;
        var markers = Array.isArray(payload.markers) ? payload.markers : [];
        var poly = Array.isArray(payload.polyline) ? payload.polyline : [];

        for (var i = 0; i < markers.length; i++) {
          var m = markers[i];
          if (!Number.isFinite(m.latitude) || !Number.isFinite(m.longitude)) continue;
          var pos = { lat: m.latitude, lng: m.longitude };
          var color = m.color || '#3B82F6';
          var marker = new window.google.maps.Marker({
            position: pos,
            map: gMap,
            title: m.title || '',
            icon: {
              path: window.google.maps.SymbolPath.CIRCLE,
              scale: 8,
              fillColor: color,
              fillOpacity: 1,
              strokeColor: '#f5f7fb',
              strokeWeight: 2.5
            }
          });
          if (m.title || m.description) {
            (function(mk, item) {
              mk.addListener('click', function() {
                var html = '<div style="font-size:13px;font-weight:600;color:#f5f7fb;">' + esc(item.title || '') + '</div>' +
                  (item.description ? '<div style="font-size:11px;color:#b7c0d4;margin-top:2px;">' + esc(item.description) + '</div>' : '');
                gInfoWindow.setContent(html);
                gInfoWindow.open(gMap, mk);
              });
            })(marker, m);
          }
          gMarkers.push(marker);
          bounds.extend(pos);
          count++;
        }

        if (poly.length > 1) {
          var path = [];
          for (var j = 0; j < poly.length; j++) {
            var p = poly[j];
            if (Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) {
              var pt = { lat: p.latitude, lng: p.longitude };
              path.push(pt);
              bounds.extend(pt);
              count++;
            }
          }
          if (path.length > 1) {
            var colorLine = payload.polylineColor || '#60A5FA';
            var opts = payload.polylineDashed
              ? {
                  path: path,
                  map: gMap,
                  strokeOpacity: 0,
                  icons: [{
                    icon: {
                      path: 'M 0,-1 0,1',
                      strokeOpacity: 0.92,
                      strokeColor: colorLine,
                      scale: 3
                    },
                    offset: '0',
                    repeat: '14px'
                  }]
                }
              : {
                  path: path,
                  map: gMap,
                  strokeColor: colorLine,
                  strokeOpacity: 0.92,
                  strokeWeight: 4
                };
            gPolylines.push(new window.google.maps.Polyline(opts));
          }
        }

        var sig = markers.length + ':' + poly.length + ':' + (markers[0] ? markers[0].id : '');
        if (count > 1 && (!hasFitted || sig !== lastSignature)) {
          gMap.fitBounds(bounds, 44);
          hasFitted = true;
          lastSignature = sig;
        } else if (count === 1 && !hasFitted) {
          gMap.setCenter(bounds.getCenter());
          gMap.setZoom(13);
          hasFitted = true;
          lastSignature = sig;
        }
      }

      function renderLeaflet(payload) {
        if (!lMap) return;
        lMarkerLayer.clearLayers();
        lRouteLayer.clearLayers();

        var boundsPoints = [];
        var markers = Array.isArray(payload.markers) ? payload.markers : [];
        var poly = Array.isArray(payload.polyline) ? payload.polyline : [];

        for (var i = 0; i < markers.length; i++) {
          var m = markers[i];
          if (!Number.isFinite(m.latitude) || !Number.isFinite(m.longitude)) continue;
          var color = m.color || '#3B82F6';
          var icon = L.divIcon({
            className: '',
            html: '<div class="tics-pin" style="background:' + color + ';"></div>',
            iconSize: [21, 21],
            iconAnchor: [10, 10]
          });
          var marker = L.marker([m.latitude, m.longitude], { icon: icon }).addTo(lMarkerLayer);
          if (m.title || m.description) {
            var html = '<div style="font-size:13px;font-weight:600;">' + esc(m.title || '') + '</div>' +
              (m.description ? '<div style="font-size:11px;color:#b7c0d4;margin-top:2px;">' + esc(m.description) + '</div>' : '');
            marker.bindPopup(html);
          }
          boundsPoints.push([m.latitude, m.longitude]);
        }

        if (poly.length > 1) {
          var latLngs = [];
          for (var j = 0; j < poly.length; j++) {
            var p = poly[j];
            if (Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) {
              latLngs.push([p.latitude, p.longitude]);
              boundsPoints.push([p.latitude, p.longitude]);
            }
          }
          if (latLngs.length > 1) {
            L.polyline(latLngs, {
              color: payload.polylineColor || '#60A5FA',
              weight: 4,
              opacity: 0.92,
              dashArray: payload.polylineDashed ? '8, 8' : null
            }).addTo(lRouteLayer);
          }
        }

        var sig = markers.length + ':' + poly.length + ':' + (markers[0] ? markers[0].id : '');
        if (boundsPoints.length > 1 && (!hasFitted || sig !== lastSignature)) {
          try {
            lMap.fitBounds(L.latLngBounds(boundsPoints), { padding: [44, 44], maxZoom: 15 });
            hasFitted = true;
            lastSignature = sig;
          } catch (e) {}
        } else if (boundsPoints.length === 1 && !hasFitted) {
          lMap.setView(boundsPoints[0], 13);
          hasFitted = true;
          lastSignature = sig;
        }
      }

      window.updateTicsMap = function(payload) {
        window.__pendingPayload = payload;
        if (engine === 'google') {
          renderGoogle(payload);
        } else if (engine === 'leaflet') {
          renderLeaflet(payload);
        }
      };

      window.gm_authFailure = function() {
        initLeafletFallback();
      };

      window.__ticsGMapsReady = function() {
        initGoogleMap();
      };

      if (HAS_GMAPS_KEY) {
        fallbackTimer = setTimeout(function() {
          if (!engine) initLeafletFallback();
        }, 4500);
        var s = document.createElement('script');
        s.async = true;
        s.defer = true;
        s.src = 'https://maps.googleapis.com/maps/api/js?key=${safeKey}&v=weekly&callback=__ticsGMapsReady';
        s.onerror = function() { initLeafletFallback(); };
        document.head.appendChild(s);
      } else {
        initLeafletFallback();
      }
    })();
  </script>
</body>
</html>`;
}

export function InteractiveMapView({
  markers = [],
  polyline = [],
  polylineColor = '#60A5FA',
  polylineDashed = false,
  initialCenter = { latitude: 0.3476, longitude: 32.5825 },
  initialZoom = 12,
  style,
}: InteractiveMapViewProps) {
  const webViewRef = useRef<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const safeMarkers = useMemo(
    () => markers.filter((m) => isValidLatLng(m)),
    [markers],
  );

  const safePolyline = useMemo(
    () => polyline.filter((p) => isValidLatLng(p)),
    [polyline],
  );

  const resolvedCenter = useMemo<LatLng>(() => {
    if (safeMarkers[0]) return { latitude: safeMarkers[0].latitude, longitude: safeMarkers[0].longitude };
    if (safePolyline[0]) return safePolyline[0];
    return isValidLatLng(initialCenter) ? initialCenter : { latitude: 0.3476, longitude: 32.5825 };
  }, [initialCenter, safeMarkers, safePolyline]);

  const initialHtmlRef = useRef<string | null>(null);
  if (!initialHtmlRef.current) {
    initialHtmlRef.current = buildCustomMapHtml(resolvedCenter, initialZoom, GOOGLE_MAPS_API_KEY);
  }

  const payloadJson = useMemo(
    () =>
      JSON.stringify({
        markers: safeMarkers,
        polyline: safePolyline,
        polylineColor,
        polylineDashed,
      }),
    [safeMarkers, safePolyline, polylineColor, polylineDashed],
  );

  useEffect(() => {
    if (!loaded || !webViewRef.current) return;
    webViewRef.current.injectJavaScript(
      `window.updateTicsMap && window.updateTicsMap(${payloadJson}); true;`,
    );
  }, [loaded, payloadJson]);

  const openExternalMaps = () => {
    const target = safeMarkers[safeMarkers.length - 1] ?? safePolyline[safePolyline.length - 1] ?? resolvedCenter;
    const origin = safeMarkers.length > 1 ? safeMarkers[0] : safePolyline.length > 1 ? safePolyline[0] : null;
    const url = origin
      ? `https://www.google.com/maps/dir/?api=1&origin=${origin.latitude},${origin.longitude}&destination=${target.latitude},${target.longitude}`
      : `https://www.google.com/maps/search/?api=1&query=${target.latitude},${target.longitude}`;
    Linking.openURL(url).catch(() => {});
  };

  if (Platform.OS === 'web' || !WebViewComponent || failed) {
    return (
      <View
        style={[
          {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#0b0f1f',
            paddingHorizontal: 24,
          },
          style,
        ]}
      >
        <Ionicons name="map-outline" size={44} color="#60A5FA" />
        <SafeText className="text-tics-text text-[15px] text-center mt-3 font-sharetech">
          {Platform.OS === 'web' ? 'Interactive map preview on mobile' : 'Inline map unavailable'}
        </SafeText>
        <SafeText className="text-tics-muted text-[12px] text-center leading-5 mt-1.5 font-sharetech">
          Open this route directly in Google Maps for full turn-by-turn view.
        </SafeText>
        <Pressable
          onPress={openExternalMaps}
          className="mt-4 flex-row items-center gap-2 rounded-full bg-tics-amber/35 border border-tics-amber/30 px-5 py-3 active:opacity-80"
        >
          <Ionicons name="open-outline" size={16} color="#FFFFFF" />
          <SafeText className="text-white text-[13px] font-sharetech">Open in Google Maps</SafeText>
        </Pressable>
      </View>
    );
  }

  return (
    <MapErrorBoundary style={style}>
      <View style={[{ flex: 1, backgroundColor: '#070a14', position: 'relative' }, style]}>
        <WebViewComponent
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ html: initialHtmlRef.current }}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="compatibility"
          style={{ flex: 1, backgroundColor: '#070a14' }}
          onLoadEnd={() => setLoaded(true)}
          onError={() => setFailed(true)}
          onRenderProcessGone={() => setFailed(true)}
        />
        {!loaded && (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              inset: 0,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(7,10,20,0.85)',
            }}
          >
            <ActivityIndicator size="small" color="#60A5FA" />
            <SafeText className="text-tics-muted text-[12px] mt-2 font-sharetech">
              Loading custom TICS map...
            </SafeText>
          </View>
        )}
      </View>
    </MapErrorBoundary>
  );
}
