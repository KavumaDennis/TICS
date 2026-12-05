/**
 * InteractiveMapView.tsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Crash-proof interactive custom-styled TICS map rendered via
 * react-native-webview (full React Native 0.81 / Expo SDK 54 Fabric support).
 *
 * Visual Language:
 *   • Midnight-navy glowing urban cartography (Google Maps API with luminous
 *     TICS_GOOGLE_MAP_STYLES; automatic fallback to deep-navy electric-blue
 *     graded Leaflet map).
 *   • Layered neon-glow primary electric-blue route + warm amber-coral
 *     alternative routes with clickable ETA-delta pills ("20 MIN SLOWER").
 *   • Glowing circular navigation puck with directional white chevron arrow.
 *
 * Interactivity:
 *   • Tap anywhere on the map (`onMapPress`) to add/move stops with neon ripple
 *   • Drag any stop marker (`draggableMarkers` + `onMarkerDragEnd`) to reroute
 *   • Tap any alternate route or its callout badge (`onRoutePress`) to switch roads
 *   • Programmatic camera focus / fit-route (`cameraFocus`)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  /** Optional short badge shown inside the pin (e.g. "1", "2", "A"). */
  badge?: string;
  /** 'navigation' renders the glowing blue puck with white arrow; 'stop' renders a luminous numbered stop pin. */
  variant?: 'default' | 'navigation' | 'stop' | 'destination';
  /** Heading in degrees (0 = North) for navigation puck arrow. */
  heading?: number;
  /** Allow dragging this marker when `draggableMarkers` is enabled. */
  draggable?: boolean;
}

export interface MapRouteItem {
  id: string;
  points: LatLng[];
  isPrimary?: boolean;
  color?: string;
  glowColor?: string;
  dashed?: boolean;
  /** Optional floating callout pill placed along the route (e.g. "20 MIN SLOWER"). */
  label?: string;
  /** Optional coordinate for the label; defaults to ~42% along the route. */
  labelPosition?: LatLng;
}

export interface MapCameraFocus {
  latitude?: number;
  longitude?: number;
  zoom?: number;
  fitAll?: boolean;
  nonce: number;
}

export interface InteractiveMapViewProps {
  markers?: MapMarkerItem[];
  /** Legacy single polyline prop (fully supported for backwards compatibility). */
  polyline?: LatLng[];
  polylineColor?: string;
  polylineDashed?: boolean;
  /** Multi-route prop supporting primary glowing blue route + amber/coral alternates with callout pills. */
  routes?: MapRouteItem[];
  /** Optional live user position rendered as a glowing blue navigation puck with arrow. */
  userLocation?: { latitude: number; longitude: number; heading?: number } | null;
  initialCenter?: LatLng;
  initialZoom?: number;
  /** Enables tapping anywhere on the map to trigger `onMapPress`. */
  interactive?: boolean;
  /** Enables dragging markers to recalculate routes. */
  draggableMarkers?: boolean;
  /** Hide default zoom controls for a cleaner full-bleed HUD. */
  hideZoomControls?: boolean;
  /** Programmatic camera recenter / fit command. */
  cameraFocus?: MapCameraFocus | null;
  onMapPress?: (coord: LatLng) => void;
  onMarkerPress?: (markerId: string) => void;
  onMarkerDragEnd?: (markerId: string, coord: LatLng) => void;
  onRoutePress?: (routeId: string) => void;
  style?: StyleProp<ViewStyle>;
}

function buildCustomMapHtml(
  initialCenter: LatLng,
  initialZoom: number,
  apiKey: string,
  hideZoomControls: boolean,
): string {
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
      background: #030A18; overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-tap-highlight-color: transparent;
    }
    .leaflet-container { background: #030A18; }
    /* Glowing midnight-navy + electric cyan-blue urban street network */
    .tics-glow-tiles {
      filter: invert(100%) hue-rotate(192deg) brightness(0.76) contrast(1.36) saturate(1.85);
    }
    /* Subtle atmospheric blue radial vignette */
    #map-vignette {
      pointer-events: none;
      position: fixed;
      inset: 0;
      z-index: 420;
      background:
        radial-gradient(ellipse at 50% 45%, rgba(56, 189, 248, 0.04) 0%, rgba(3, 10, 24, 0.28) 72%, rgba(2, 6, 16, 0.62) 100%);
    }
    .leaflet-control-zoom {
      border: 1px solid rgba(96, 165, 250, 0.22) !important;
      border-radius: 12px !important;
      overflow: hidden;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55) !important;
      margin-bottom: 24px !important;
      margin-right: 12px !important;
    }
    .leaflet-control-zoom a {
      background: rgba(10, 20, 42, 0.88) !important;
      color: #bae6fd !important;
      border-bottom: 1px solid rgba(96, 165, 250, 0.14) !important;
    }
    .leaflet-control-zoom a:hover {
      background: rgba(20, 38, 76, 0.95) !important;
      color: #ffffff !important;
    }
    .leaflet-popup-content-wrapper {
      background: rgba(11, 19, 38, 0.95);
      color: #f0f9ff;
      border: 1px solid rgba(96, 165, 250, 0.28);
      border-radius: 14px;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65), 0 0 18px rgba(37, 99, 235, 0.22);
    }
    .leaflet-popup-tip { background: rgba(11, 19, 38, 0.95); }
    .gm-style .gm-style-iw-c {
      background: rgba(11, 19, 38, 0.96) !important;
      color: #f0f9ff !important;
      border: 1px solid rgba(96, 165, 250, 0.28) !important;
      border-radius: 14px !important;
      padding: 10px 12px !important;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65) !important;
    }
    .gm-style .gm-style-iw-d { overflow: auto !important; color: #f0f9ff !important; }
    .gm-style .gm-style-iw-tc::after { background: rgba(11, 19, 38, 0.96) !important; }

    /* Glowing blue navigation puck (Image 1 inspired) */
    @keyframes navPulse {
      0% { transform: translate(-50%, -50%) scale(0.85); opacity: 0.72; }
      70% { transform: translate(-50%, -50%) scale(1.75); opacity: 0; }
      100% { transform: translate(-50%, -50%) scale(1.75); opacity: 0; }
    }
    .nav-puck-wrap {
      position: relative;
      width: 44px;
      height: 44px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .nav-puck-halo {
      position: absolute;
      top: 50%;
      left: 50%;
      width: 44px;
      height: 44px;
      border-radius: 999px;
      background: radial-gradient(circle, rgba(59, 130, 246, 0.52) 0%, rgba(56, 189, 248, 0.08) 70%);
      animation: navPulse 2.4s cubic-bezier(0.22, 1, 0.36, 1) infinite;
    }
    .nav-puck-core {
      position: relative;
      width: 34px;
      height: 34px;
      border-radius: 999px;
      background: radial-gradient(circle at 35% 30%, #60A5FA 0%, #3B82F6 58%, #2563EB 100%);
      border: 2px solid rgba(224, 242, 254, 0.85);
      box-shadow: 0 0 22px rgba(59, 130, 246, 0.85), 0 4px 14px rgba(0, 0, 0, 0.65);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    /* Luminous stop pin */
    .tics-stop-pin {
      width: 26px;
      height: 26px;
      border-radius: 999px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.3px;
      border: 2px solid rgba(240, 249, 255, 0.92);
      box-shadow: 0 0 16px rgba(56, 189, 248, 0.65), 0 3px 10px rgba(0, 0, 0, 0.65);
    }
    .tics-pin {
      width: 15px; height: 15px; border-radius: 999px;
      border: 2.5px solid #f0f9ff;
      box-shadow: 0 0 14px rgba(56, 189, 248, 0.65), 0 2px 6px rgba(0,0,0,0.6);
    }

    /* Alternate route ETA callout badge ("20 MIN SLOWER") */
    .route-delta-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 10px;
      border-radius: 7px;
      background: rgba(15, 23, 42, 0.92);
      border: 1px solid rgba(249, 115, 22, 0.42);
      color: #e2e8f0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.9px;
      text-transform: uppercase;
      white-space: nowrap;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.6), 0 0 12px rgba(249, 115, 22, 0.18);
      cursor: pointer;
      user-select: none;
    }
    .route-delta-pill.primary {
      border-color: rgba(56, 189, 248, 0.48);
      color: #e0f2fe;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.6), 0 0 14px rgba(56, 189, 248, 0.25);
    }
    .route-delta-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: #f97316;
      box-shadow: 0 0 8px #f97316;
    }
    .route-delta-pill.primary .route-delta-dot {
      background: #38bdf8;
      box-shadow: 0 0 8px #38bdf8;
    }

    /* Tap ripple indicator */
    @keyframes tapRipple {
      0% { transform: translate(-50%, -50%) scale(0.25); opacity: 0.95; }
      100% { transform: translate(-50%, -50%) scale(2.4); opacity: 0; }
    }
    .tap-ripple {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      border: 2px solid #38bdf8;
      background: rgba(56, 189, 248, 0.22);
      box-shadow: 0 0 16px rgba(56, 189, 248, 0.75);
      animation: tapRipple 0.65s ease-out forwards;
      pointer-events: none;
    }

    #offline-fallback {
      display: none; position: absolute; inset: 0; z-index: 500;
      align-items: center; justify-content: center; flex-direction: column;
      color: #cbd5e1; text-align: center; padding: 24px; background: #030A18;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div id="map-vignette"></div>
  <div id="offline-fallback">
    <div style="font-size:15px;color:#e0f2fe;margin-bottom:6px;">Map tiles unavailable offline</div>
    <div id="offline-summary" style="font-size:12px;color:#7fa8d6;">Your trip route and coordinates remain saved.</div>
  </div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    (function() {
      var TICS_STYLES = ${stylesJson};
      var INITIAL_LAT = ${lat};
      var INITIAL_LNG = ${lng};
      var INITIAL_ZOOM = ${zoom};
      var HAS_GMAPS_KEY = ${apiKey ? 'true' : 'false'};
      var HIDE_ZOOM = ${hideZoomControls ? 'true' : 'false'};

      var engine = null; // 'google' | 'leaflet'
      var gMap = null;
      var gMarkers = [];
      var gPolylines = [];
      var gOverlays = [];
      var gInfoWindow = null;

      var lMap = null;
      var lMarkerLayer = null;
      var lRouteLayer = null;
      var lLabelLayer = null;
      var lFxLayer = null;

      var hasFitted = false;
      var lastSignature = '';
      var lastCameraNonce = -1;
      var fallbackTimer = null;
      var isInteractive = false;

      function postEvent(obj) {
        try {
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(JSON.stringify(obj));
          }
        } catch (e) {}
      }

      function esc(str) {
        return String(str || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }

      function navArrowSvg(heading) {
        var rot = Number.isFinite(heading) ? heading : 0;
        return '<svg width="16" height="16" viewBox="0 0 24 24" style="transform:rotate(' + rot + 'deg);display:block;">' +
          '<path d="M12 2L20.5 20.5L12 16.2L3.5 20.5L12 2Z" fill="#ffffff" />' +
          '</svg>';
      }

      function buildNavPuckHtml(heading) {
        return '<div class="nav-puck-wrap">' +
          '<div class="nav-puck-halo"></div>' +
          '<div class="nav-puck-core">' + navArrowSvg(heading) + '</div>' +
          '</div>';
      }

      function getMidpoint(pts) {
        if (!pts || !pts.length) return null;
        var idx = Math.floor(pts.length * 0.42);
        return pts[Math.max(0, Math.min(pts.length - 1, idx))];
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
        for (var k = 0; k < gOverlays.length; k++) gOverlays[k].setMap(null);
        gMarkers = [];
        gPolylines = [];
        gOverlays = [];
      }

      function createGoogleHtmlOverlay(position, html, onClick) {
        if (!window.google || !window.google.maps) return null;
        var overlay = new window.google.maps.OverlayView();
        overlay._div = null;
        overlay.onAdd = function() {
          var div = document.createElement('div');
          div.style.position = 'absolute';
          div.style.transform = 'translate(-50%, -50%)';
          div.style.zIndex = '120';
          div.innerHTML = html;
          if (onClick) {
            div.style.cursor = 'pointer';
            div.addEventListener('click', function(ev) {
              ev.stopPropagation();
              onClick();
            });
          }
          this._div = div;
          var panes = this.getPanes();
          if (panes && panes.overlayMouseTarget) {
            panes.overlayMouseTarget.appendChild(div);
          }
        };
        overlay.draw = function() {
          if (!this._div) return;
          var proj = this.getProjection();
          if (!proj) return;
          var pt = proj.fromLatLngToDivPixel(new window.google.maps.LatLng(position.lat, position.lng));
          if (pt) {
            this._div.style.left = pt.x + 'px';
            this._div.style.top = pt.y + 'px';
          }
        };
        overlay.onRemove = function() {
          if (this._div && this._div.parentNode) {
            this._div.parentNode.removeChild(this._div);
          }
          this._div = null;
        };
        overlay.setMap(gMap);
        return overlay;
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
        lMap = L.map('map', {
          zoomControl: !HIDE_ZOOM,
          attributionControl: false
        }).setView([INITIAL_LAT, INITIAL_LNG], INITIAL_ZOOM);

        if (!HIDE_ZOOM && lMap.zoomControl) {
          lMap.zoomControl.setPosition('bottomright');
        }

        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          className: 'tics-glow-tiles'
        }).addTo(lMap);

        lRouteLayer = L.layerGroup().addTo(lMap);
        lLabelLayer = L.layerGroup().addTo(lMap);
        lMarkerLayer = L.layerGroup().addTo(lMap);
        lFxLayer = L.layerGroup().addTo(lMap);

        lMap.on('click', function(e) {
          if (!isInteractive || !e || !e.latlng) return;
          var rippleIcon = L.divIcon({
            className: '',
            html: '<div class="tap-ripple"></div>',
            iconSize: [28, 28],
            iconAnchor: [14, 14]
          });
          var r = L.marker([e.latlng.lat, e.latlng.lng], { icon: rippleIcon, interactive: false }).addTo(lFxLayer);
          setTimeout(function() { try { lFxLayer.removeLayer(r); } catch (err) {} }, 700);
          postEvent({ type: 'mapPress', latitude: e.latlng.lat, longitude: e.latlng.lng });
        });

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
          backgroundColor: '#030A18',
          disableDefaultUI: false,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          zoomControl: !HIDE_ZOOM,
          gestureHandling: 'greedy'
        });
        gInfoWindow = new window.google.maps.InfoWindow();

        gMap.addListener('click', function(e) {
          if (!isInteractive || !e || !e.latLng) return;
          postEvent({
            type: 'mapPress',
            latitude: e.latLng.lat(),
            longitude: e.latLng.lng()
          });
        });

        if (window.__pendingPayload) renderGoogle(window.__pendingPayload);
        return true;
      }

      function normalizeRoutes(payload) {
        var list = Array.isArray(payload.routes) ? payload.routes : [];
        if (list.length > 0) return list;
        var poly = Array.isArray(payload.polyline) ? payload.polyline : [];
        if (poly.length > 1) {
          return [{
            id: 'legacy-primary',
            points: poly,
            isPrimary: true,
            color: payload.polylineColor || '#38BDF8',
            dashed: !!payload.polylineDashed
          }];
        }
        return [];
      }

      function renderGoogle(payload) {
        if (!gMap || !window.google || !window.google.maps) return;
        clearGoogleOverlays();
        isInteractive = !!payload.interactive;

        var bounds = new window.google.maps.LatLngBounds();
        var count = 0;
        var markers = Array.isArray(payload.markers) ? payload.markers : [];
        var routes = normalizeRoutes(payload);

        // Draw alternate routes first so primary glowing blue route always sits on top
        var orderedRoutes = routes.slice().sort(function(a, b) {
          return (a.isPrimary ? 1 : 0) - (b.isPrimary ? 1 : 0);
        });

        for (var rIdx = 0; rIdx < orderedRoutes.length; rIdx++) {
          var rt = orderedRoutes[rIdx];
          var pts = Array.isArray(rt.points) ? rt.points : [];
          var path = [];
          for (var j = 0; j < pts.length; j++) {
            var p = pts[j];
            if (Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) {
              var pt = { lat: p.latitude, lng: p.longitude };
              path.push(pt);
              bounds.extend(pt);
              count++;
            }
          }
          if (path.length < 2) continue;

          var isPrimary = rt.isPrimary !== false;
          var coreColor = rt.color || (isPrimary ? '#38BDF8' : '#F97316');
          var midColor = isPrimary ? '#2563EB' : '#EA580C';

          if (rt.dashed) {
            var dashedGlow = new window.google.maps.Polyline({
              path: path,
              map: gMap,
              strokeColor: midColor,
              strokeOpacity: 0.2,
              strokeWeight: 8,
              zIndex: isPrimary ? 20 : 10
            });
            var dashedCore = new window.google.maps.Polyline({
              path: path,
              map: gMap,
              strokeOpacity: 0,
              zIndex: isPrimary ? 25 : 12,
              icons: [{
                icon: {
                  path: 'M 0,-1 0,1',
                  strokeOpacity: 0.95,
                  strokeColor: coreColor,
                  scale: 3
                },
                offset: '0',
                repeat: '14px'
              }]
            });
            gPolylines.push(dashedGlow, dashedCore);
          } else {
            var outerGlow = new window.google.maps.Polyline({
              path: path,
              map: gMap,
              strokeColor: midColor,
              strokeOpacity: isPrimary ? 0.24 : 0.18,
              strokeWeight: isPrimary ? 16 : 11,
              zIndex: isPrimary ? 20 : 8,
              clickable: true
            });
            var midHalo = new window.google.maps.Polyline({
              path: path,
              map: gMap,
              strokeColor: isPrimary ? '#3B82F6' : '#FB923C',
              strokeOpacity: isPrimary ? 0.52 : 0.36,
              strokeWeight: isPrimary ? 8 : 5.5,
              zIndex: isPrimary ? 22 : 10,
              clickable: true
            });
            var coreLine = new window.google.maps.Polyline({
              path: path,
              map: gMap,
              strokeColor: coreColor,
              strokeOpacity: isPrimary ? 0.98 : 0.86,
              strokeWeight: isPrimary ? 3.5 : 2.8,
              zIndex: isPrimary ? 25 : 12,
              clickable: true
            });
            (function(routeId) {
              var handler = function() { postEvent({ type: 'routePress', routeId: routeId }); };
              outerGlow.addListener('click', handler);
              midHalo.addListener('click', handler);
              coreLine.addListener('click', handler);
            })(rt.id);
            gPolylines.push(outerGlow, midHalo, coreLine);
          }

          if (rt.label) {
            var lblPt = rt.labelPosition && Number.isFinite(rt.labelPosition.latitude)
              ? { lat: rt.labelPosition.latitude, lng: rt.labelPosition.longitude }
              : getMidpoint(path);
            if (lblPt) {
              var pillHtml = '<div class="route-delta-pill ' + (isPrimary ? 'primary' : '') + '">' +
                '<span class="route-delta-dot"></span>' + esc(rt.label) + '</div>';
              (function(routeId) {
                var ov = createGoogleHtmlOverlay(lblPt, pillHtml, function() {
                  postEvent({ type: 'routePress', routeId: routeId });
                });
                if (ov) gOverlays.push(ov);
              })(rt.id);
            }
          }
        }

        // Render user navigation puck if supplied
        if (payload.userLocation && Number.isFinite(payload.userLocation.latitude) && Number.isFinite(payload.userLocation.longitude)) {
          var uPos = { lat: payload.userLocation.latitude, lng: payload.userLocation.longitude };
          var puckOv = createGoogleHtmlOverlay(uPos, buildNavPuckHtml(payload.userLocation.heading || 0));
          if (puckOv) gOverlays.push(puckOv);
          bounds.extend(uPos);
          count++;
        }

        // Render markers
        for (var i = 0; i < markers.length; i++) {
          var m = markers[i];
          if (!Number.isFinite(m.latitude) || !Number.isFinite(m.longitude)) continue;
          var pos = { lat: m.latitude, lng: m.longitude };
          var color = m.color || '#3B82F6';
          var canDrag = !!(payload.draggableMarkers && m.draggable !== false);

          if (m.variant === 'navigation' && !canDrag) {
            var navOv = createGoogleHtmlOverlay(pos, buildNavPuckHtml(m.heading || 0));
            if (navOv) gOverlays.push(navOv);
            bounds.extend(pos);
            count++;
            continue;
          }

          var marker = new window.google.maps.Marker({
            position: pos,
            map: gMap,
            title: m.title || '',
            draggable: canDrag,
            label: m.badge ? { text: String(m.badge), color: '#ffffff', fontSize: '11px', fontWeight: '700' } : undefined,
            icon: {
              path: window.google.maps.SymbolPath.CIRCLE,
              scale: m.badge ? 12 : 8.5,
              fillColor: color,
              fillOpacity: 1,
              strokeColor: '#E0F2FE',
              strokeWeight: 2.5
            },
            zIndex: 40 + i
          });

          (function(mk, item) {
            mk.addListener('click', function() {
              postEvent({ type: 'markerPress', markerId: item.id });
              if (item.title || item.description) {
                var html = '<div style="font-size:13px;font-weight:600;color:#f0f9ff;">' + esc(item.title || '') + '</div>' +
                  (item.description ? '<div style="font-size:11px;color:#93c5fd;margin-top:2px;">' + esc(item.description) + '</div>' : '');
                gInfoWindow.setContent(html);
                gInfoWindow.open(gMap, mk);
              }
            });
            if (canDrag) {
              mk.addListener('dragend', function(ev) {
                if (ev && ev.latLng) {
                  postEvent({
                    type: 'markerDragEnd',
                    markerId: item.id,
                    latitude: ev.latLng.lat(),
                    longitude: ev.latLng.lng()
                  });
                }
              });
            }
          })(marker, m);

          gMarkers.push(marker);
          bounds.extend(pos);
          count++;
        }

        // Handle explicit cameraFocus requests
        if (payload.cameraFocus && payload.cameraFocus.nonce !== lastCameraNonce) {
          lastCameraNonce = payload.cameraFocus.nonce;
          if (payload.cameraFocus.fitAll && count > 1) {
            gMap.fitBounds(bounds, { top: 96, bottom: 180, left: 40, right: 40 });
            hasFitted = true;
            return;
          } else if (Number.isFinite(payload.cameraFocus.latitude) && Number.isFinite(payload.cameraFocus.longitude)) {
            gMap.panTo({ lat: payload.cameraFocus.latitude, lng: payload.cameraFocus.longitude });
            if (Number.isFinite(payload.cameraFocus.zoom)) {
              gMap.setZoom(payload.cameraFocus.zoom);
            }
            return;
          }
        }

        var sig = markers.map(function(x) { return x.id; }).join(',') + '|' + routes.length;
        if (count > 1 && (!hasFitted || sig !== lastSignature)) {
          gMap.fitBounds(bounds, { top: 96, bottom: 180, left: 40, right: 40 });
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
        lLabelLayer.clearLayers();
        isInteractive = !!payload.interactive;

        var boundsPoints = [];
        var markers = Array.isArray(payload.markers) ? payload.markers : [];
        var routes = normalizeRoutes(payload);

        var orderedRoutes = routes.slice().sort(function(a, b) {
          return (a.isPrimary ? 1 : 0) - (b.isPrimary ? 1 : 0);
        });

        for (var rIdx = 0; rIdx < orderedRoutes.length; rIdx++) {
          var rt = orderedRoutes[rIdx];
          var pts = Array.isArray(rt.points) ? rt.points : [];
          var latLngs = [];
          for (var j = 0; j < pts.length; j++) {
            var p = pts[j];
            if (Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) {
              latLngs.push([p.latitude, p.longitude]);
              boundsPoints.push([p.latitude, p.longitude]);
            }
          }
          if (latLngs.length < 2) continue;

          var isPrimary = rt.isPrimary !== false;
          var coreColor = rt.color || (isPrimary ? '#38BDF8' : '#F97316');
          var midColor = isPrimary ? '#2563EB' : '#EA580C';

          if (rt.dashed) {
            L.polyline(latLngs, {
              color: midColor,
              weight: 9,
              opacity: 0.22,
              lineCap: 'round'
            }).addTo(lRouteLayer);
            L.polyline(latLngs, {
              color: coreColor,
              weight: 3.5,
              opacity: 0.95,
              dashArray: '8, 8',
              lineCap: 'round'
            }).addTo(lRouteLayer);
          } else {
            var outer = L.polyline(latLngs, {
              color: midColor,
              weight: isPrimary ? 16 : 11,
              opacity: isPrimary ? 0.24 : 0.18,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(lRouteLayer);
            var mid = L.polyline(latLngs, {
              color: isPrimary ? '#3B82F6' : '#FB923C',
              weight: isPrimary ? 8 : 5.5,
              opacity: isPrimary ? 0.52 : 0.36,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(lRouteLayer);
            var core = L.polyline(latLngs, {
              color: coreColor,
              weight: isPrimary ? 3.5 : 2.8,
              opacity: isPrimary ? 0.98 : 0.86,
              lineCap: 'round',
              lineJoin: 'round'
            }).addTo(lRouteLayer);

            (function(routeId) {
              var onRouteClick = function(ev) {
                L.DomEvent.stopPropagation(ev);
                postEvent({ type: 'routePress', routeId: routeId });
              };
              outer.on('click', onRouteClick);
              mid.on('click', onRouteClick);
              core.on('click', onRouteClick);
            })(rt.id);
          }

          if (rt.label) {
            var lblCoord = rt.labelPosition && Number.isFinite(rt.labelPosition.latitude)
              ? [rt.labelPosition.latitude, rt.labelPosition.longitude]
              : getMidpoint(latLngs);
            if (lblCoord) {
              var pillIcon = L.divIcon({
                className: '',
                html: '<div class="route-delta-pill ' + (isPrimary ? 'primary' : '') + '">' +
                  '<span class="route-delta-dot"></span>' + esc(rt.label) + '</div>',
                iconSize: null
              });
              var lblMarker = L.marker(lblCoord, { icon: pillIcon, zIndexOffset: isPrimary ? 200 : 150 }).addTo(lLabelLayer);
              (function(routeId) {
                lblMarker.on('click', function(ev) {
                  L.DomEvent.stopPropagation(ev);
                  postEvent({ type: 'routePress', routeId: routeId });
                });
              })(rt.id);
            }
          }
        }

        // Render user navigation puck
        if (payload.userLocation && Number.isFinite(payload.userLocation.latitude) && Number.isFinite(payload.userLocation.longitude)) {
          var uLat = payload.userLocation.latitude;
          var uLng = payload.userLocation.longitude;
          var navIcon = L.divIcon({
            className: '',
            html: buildNavPuckHtml(payload.userLocation.heading || 0),
            iconSize: [44, 44],
            iconAnchor: [22, 22]
          });
          L.marker([uLat, uLng], { icon: navIcon, zIndexOffset: 500, interactive: false }).addTo(lMarkerLayer);
          boundsPoints.push([uLat, uLng]);
        }

        // Render stop / point markers
        for (var i = 0; i < markers.length; i++) {
          var m = markers[i];
          if (!Number.isFinite(m.latitude) || !Number.isFinite(m.longitude)) continue;
          var color = m.color || '#3B82F6';
          var canDrag = !!(payload.draggableMarkers && m.draggable !== false);

          var icon;
          var safeColor = /^#[0-9a-fA-F]{3,8}$|^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*[\d.]+)?\s*\)$/.test(String(color || '')) ? String(color) : '#38bdf8';
          if (m.variant === 'navigation') {
            icon = L.divIcon({
              className: '',
              html: buildNavPuckHtml(m.heading || 0),
              iconSize: [44, 44],
              iconAnchor: [22, 22]
            });
          } else if (m.badge) {
            icon = L.divIcon({
              className: '',
              html: '<div class="tics-stop-pin" style="background:' + safeColor + ';">' + esc(m.badge) + '</div>',
              iconSize: [26, 26],
              iconAnchor: [13, 13]
            });
          } else {
            icon = L.divIcon({
              className: '',
              html: '<div class="tics-pin" style="background:' + safeColor + ';"></div>',
              iconSize: [20, 20],
              iconAnchor: [10, 10]
            });
          }

          var marker = L.marker([m.latitude, m.longitude], {
            icon: icon,
            draggable: canDrag,
            zIndexOffset: m.variant === 'navigation' ? 450 : 300 + i
          }).addTo(lMarkerLayer);

          if (m.title || m.description) {
            var html = '<div style="font-size:13px;font-weight:600;color:#f0f9ff;">' + esc(m.title || '') + '</div>' +
              (m.description ? '<div style="font-size:11px;color:#93c5fd;margin-top:2px;">' + esc(m.description) + '</div>' : '');
            marker.bindPopup(html);
          }

          (function(mk, item) {
            mk.on('click', function() {
              postEvent({ type: 'markerPress', markerId: item.id });
            });
            if (canDrag) {
              mk.on('dragend', function() {
                var pos = mk.getLatLng();
                if (pos) {
                  postEvent({
                    type: 'markerDragEnd',
                    markerId: item.id,
                    latitude: pos.lat,
                    longitude: pos.lng
                  });
                }
              });
            }
          })(marker, m);

          boundsPoints.push([m.latitude, m.longitude]);
        }

        // Handle explicit cameraFocus
        if (payload.cameraFocus && payload.cameraFocus.nonce !== lastCameraNonce) {
          lastCameraNonce = payload.cameraFocus.nonce;
          if (payload.cameraFocus.fitAll && boundsPoints.length > 1) {
            try {
              lMap.fitBounds(L.latLngBounds(boundsPoints), {
                paddingTopLeft: [36, 96],
                paddingBottomRight: [36, 180],
                maxZoom: 15
              });
              hasFitted = true;
            } catch (e) {}
            return;
          } else if (Number.isFinite(payload.cameraFocus.latitude) && Number.isFinite(payload.cameraFocus.longitude)) {
            lMap.flyTo(
              [payload.cameraFocus.latitude, payload.cameraFocus.longitude],
              Number.isFinite(payload.cameraFocus.zoom) ? payload.cameraFocus.zoom : lMap.getZoom(),
              { duration: 0.65 }
            );
            return;
          }
        }

        var sig = markers.map(function(x) { return x.id; }).join(',') + '|' + routes.length;
        if (boundsPoints.length > 1 && (!hasFitted || sig !== lastSignature)) {
          try {
            lMap.fitBounds(L.latLngBounds(boundsPoints), {
              paddingTopLeft: [36, 96],
              paddingBottomRight: [36, 180],
              maxZoom: 15
            });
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
  polylineColor = '#38BDF8',
  polylineDashed = false,
  routes,
  userLocation = null,
  initialCenter = { latitude: 0.3476, longitude: 32.5825 },
  initialZoom = 12,
  interactive = false,
  draggableMarkers = false,
  hideZoomControls = false,
  cameraFocus = null,
  onMapPress,
  onMarkerPress,
  onMarkerDragEnd,
  onRoutePress,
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

  const safeRoutes = useMemo(() => {
    if (!routes || !routes.length) return undefined;
    return routes
      .map((r) => ({
        ...r,
        points: r.points.filter((p) => isValidLatLng(p)),
      }))
      .filter((r) => r.points.length > 1);
  }, [routes]);

  const safeUserLocation = useMemo(() => {
    if (!userLocation || !isValidLatLng(userLocation)) return null;
    return userLocation;
  }, [userLocation]);

  const resolvedCenter = useMemo<LatLng>(() => {
    if (safeUserLocation) return { latitude: safeUserLocation.latitude, longitude: safeUserLocation.longitude };
    if (safeMarkers[0]) return { latitude: safeMarkers[0].latitude, longitude: safeMarkers[0].longitude };
    if (safeRoutes?.[0]?.points[0]) return safeRoutes[0].points[0];
    if (safePolyline[0]) return safePolyline[0];
    return isValidLatLng(initialCenter) ? initialCenter : { latitude: 0.3476, longitude: 32.5825 };
  }, [initialCenter, safeMarkers, safePolyline, safeRoutes, safeUserLocation]);

  const initialHtmlRef = useRef<string | null>(null);
  if (!initialHtmlRef.current) {
    initialHtmlRef.current = buildCustomMapHtml(
      resolvedCenter,
      initialZoom,
      GOOGLE_MAPS_API_KEY,
      hideZoomControls,
    );
  }

  const payloadJson = useMemo(
    () =>
      JSON.stringify({
        markers: safeMarkers,
        polyline: safePolyline,
        polylineColor,
        polylineDashed,
        routes: safeRoutes,
        userLocation: safeUserLocation,
        interactive,
        draggableMarkers,
        cameraFocus,
      }),
    [
      safeMarkers,
      safePolyline,
      polylineColor,
      polylineDashed,
      safeRoutes,
      safeUserLocation,
      interactive,
      draggableMarkers,
      cameraFocus,
    ],
  );

  useEffect(() => {
    if (!loaded || !webViewRef.current) return;
    webViewRef.current.injectJavaScript(
      `window.updateTicsMap && window.updateTicsMap(${payloadJson}); true;`,
    );
  }, [loaded, payloadJson]);

  const handleWebViewMessage = useCallback(
    (event: { nativeEvent?: { data?: string } }) => {
      const raw = event?.nativeEvent?.data;
      if (!raw) return;
      try {
        const msg = JSON.parse(raw);
        const coord = { latitude: msg?.latitude, longitude: msg?.longitude };
        if (msg.type === 'mapPress' && isValidLatLng(coord)) {
          onMapPress?.(coord);
        } else if (msg.type === 'markerPress' && typeof msg.markerId === 'string') {
          onMarkerPress?.(msg.markerId);
        } else if (msg.type === 'markerDragEnd' && typeof msg.markerId === 'string' && isValidLatLng(coord)) {
          onMarkerDragEnd?.(msg.markerId, coord);
        } else if (msg.type === 'routePress' && typeof msg.routeId === 'string') {
          onRoutePress?.(msg.routeId);
        }
      } catch {
        // Ignore malformed bridge messages
      }
    },
    [onMapPress, onMarkerPress, onMarkerDragEnd, onRoutePress],
  );

  const openExternalMaps = () => {
    const primaryPts = safeRoutes?.find((r) => r.isPrimary)?.points ?? safePolyline;
    const target = safeMarkers[safeMarkers.length - 1] ?? primaryPts[primaryPts.length - 1] ?? resolvedCenter;
    const origin = safeMarkers.length > 1 ? safeMarkers[0] : primaryPts.length > 1 ? primaryPts[0] : null;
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
            backgroundColor: '#030A18',
            paddingHorizontal: 24,
          },
          style,
        ]}
      >
        <Ionicons name="map-outline" size={44} color="#38BDF8" />
        <SafeText className="text-tics-text text-[15px] text-center mt-3 font-sharetech">
          {Platform.OS === 'web' ? 'Interactive glowing map on mobile' : 'Inline map unavailable'}
        </SafeText>
        <SafeText className="text-tics-muted text-[12px] text-center leading-5 mt-1.5 font-sharetech">
          Open this route directly in Google Maps for full turn-by-turn view.
        </SafeText>
        <Pressable
          onPress={openExternalMaps}
          className="mt-4 flex-row items-center gap-2 rounded-full bg-blue-500/25 border border-sky-400/35 px-5 py-3 active:opacity-80"
        >
          <Ionicons name="open-outline" size={16} color="#FFFFFF" />
          <SafeText className="text-white text-[13px] font-sharetech">Open in Google Maps</SafeText>
        </Pressable>
      </View>
    );
  }

  return (
    <MapErrorBoundary style={style}>
      <View style={[{ flex: 1, backgroundColor: '#030A18', position: 'relative' }, style]}>
        <WebViewComponent
          ref={webViewRef}
          originWhitelist={['https://*', 'about:blank']}
          source={{ html: initialHtmlRef.current }}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="never"
          style={{ flex: 1, backgroundColor: '#030A18' }}
          onMessage={handleWebViewMessage}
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
              backgroundColor: 'rgba(3, 10, 24, 0.9)',
            }}
          >
            <ActivityIndicator size="small" color="#38BDF8" />
            <SafeText className="text-sky-200/80 text-[12px] mt-2 font-sharetech">
              Loading glowing TICS map...
            </SafeText>
          </View>
        )}
      </View>
    </MapErrorBoundary>
  );
}
