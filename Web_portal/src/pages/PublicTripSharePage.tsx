import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { doc, getDoc } from 'firebase/firestore';
import { Plane, CloudSun, Car, ShieldCheck, RefreshCw, AlertTriangle } from 'lucide-react';
import { db, functions } from '../lib/firebase';

interface PublicSharePayload {
  ok: boolean;
  expiresAt: string;
  trip: {
    title: string;
    from: string | null;
    to: string | null;
    flightNumber: string | null;
    airline: string | null;
    departureTime: string | null;
    arrivalTime: string | null;
    status: string;
    monitoringStatus: string;
    hotelName: string | null;
  };
  flight: {
    status: string;
    delayMinutes: number;
    departureGate: string | null;
    arrivalTerminal: string | null;
    estimatedArrival: string | null;
  } | null;
  weather: {
    tempC: number | null;
    condition: string | null;
    riskLevel: string;
  } | null;
  pickup: {
    status: string;
    driverName: string | null;
    vehicleModel: string | null;
    pickupShiftedMinutes: number;
    handshakeVerified: boolean;
  } | null;
}

export default function PublicTripSharePage() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<PublicSharePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const fn = httpsCallable<{ token: string }, PublicSharePayload>(functions, 'getPublicTripShare');
      const res = await fn({ token });
      setData(res.data);
    } catch {
      try {
        const snap = await getDoc(doc(db, 'tripShareLinks', token));
        if (!snap.exists()) throw new Error('This TICS Live Link was not found.');
        const link = snap.data();
        if (!link.active || (link.expiresAt && Date.parse(link.expiresAt) < Date.now())) {
          throw new Error('This TICS Live Link has expired.');
        }
        const s = link.snapshot || {};
        setData({
          ok: true,
          expiresAt: link.expiresAt || new Date(Date.now() + 72 * 3600_000).toISOString(),
          trip: s.trip || {
            title: 'Shared TICS Journey',
            from: null,
            to: null,
            flightNumber: null,
            airline: null,
            departureTime: null,
            arrivalTime: null,
            status: 'upcoming',
            monitoringStatus: 'on_track',
            hotelName: null,
          },
          flight: s.flight || null,
          weather: s.weather || null,
          pickup: s.pickup || null,
        });
      } catch (inner: any) {
        setError(inner?.message || 'This TICS Live Link is invalid or has expired.');
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div className="min-h-screen bg-navy-900 px-4 py-10 text-ink">
      <div className="mx-auto max-w-xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="badge-blue rounded-full">
              <ShieldCheck className="h-3.5 w-3.5" /> TICS LIVE LINK
            </span>
            <h1 className="page-title mt-2">Live Journey Status</h1>
          </div>
          <button onClick={load} className="btn-secondary rounded-full text-xs">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {loading && !data ? (
          <div className="card rounded-4xl p-10 text-center text-sm text-ink-muted">
            Loading live telemetry…
          </div>
        ) : error ? (
          <div className="card rounded-4xl border-danger-500/35 p-6 text-center">
            <AlertTriangle className="mx-auto h-8 w-8 text-danger-400" />
            <p className="mt-2 text-sm text-danger-400">{error}</p>
          </div>
        ) : data ? (
          <>
            <div className="card rounded-4xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="micro-label">Journey</p>
                  <h2 className="mt-1 font-sharetech text-xl text-ink">{data.trip.title}</h2>
                  <p className="mt-1 text-sm text-ink-muted">
                    {data.trip.from || 'Origin'} → {data.trip.to || 'Destination'}
                  </p>
                </div>
                <span className="badge-blue rounded-full uppercase">{data.trip.status}</span>
              </div>
              {data.trip.hotelName && (
                <p className="mt-3 text-xs text-brand-200">Destination stay: {data.trip.hotelName}</p>
              )}
            </div>

            {data.flight && (
              <div className="card rounded-4xl">
                <div className="flex items-center gap-2 text-brand-300">
                  <Plane className="h-4 w-4" />
                  <h3 className="micro-label">Flight Telemetry</h3>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
                  <div className="rounded-3xl border border-brand-500/20 bg-white/[0.05] p-3">
                    <p className="text-[11px] text-ink-subtle">Flight</p>
                    <p className="mt-0.5 font-sharetech text-ink">{data.trip.flightNumber || '—'}</p>
                  </div>
                  <div className="rounded-3xl border border-brand-500/20 bg-white/[0.05] p-3">
                    <p className="text-[11px] text-ink-subtle">Status</p>
                    <p className="mt-0.5 font-sharetech capitalize text-ink">{data.flight.status}</p>
                  </div>
                  <div className="rounded-3xl border border-brand-500/20 bg-white/[0.05] p-3">
                    <p className="text-[11px] text-ink-subtle">Delay</p>
                    <p className={`mt-0.5 font-sharetech ${data.flight.delayMinutes > 0 ? 'text-warning-400' : 'text-success-400'}`}>
                      {data.flight.delayMinutes > 0 ? `+${data.flight.delayMinutes}m` : 'On time'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {data.weather && (
              <div className="card rounded-4xl">
                <div className="flex items-center gap-2 text-brand-300">
                  <CloudSun className="h-4 w-4" />
                  <h3 className="micro-label">Destination Weather</h3>
                </div>
                <p className="mt-2 text-sm text-ink">
                  {data.weather.tempC != null ? `${Math.round(data.weather.tempC)}°C` : '—'} ·{' '}
                  {data.weather.condition || 'Live conditions'} (Risk: {data.weather.riskLevel})
                </p>
              </div>
            )}

            {data.pickup && (
              <div className="card rounded-4xl">
                <div className="flex items-center gap-2 text-brand-300">
                  <Car className="h-4 w-4" />
                  <h3 className="micro-label">Airport Pickup</h3>
                </div>
                <div className="mt-2 space-y-1 text-sm text-ink">
                  <p>
                    Status: <span className="font-sharetech capitalize">{data.pickup.status.replace(/_/g, ' ')}</span>
                  </p>
                  {data.pickup.driverName && <p>Driver: {data.pickup.driverName}</p>}
                  {data.pickup.vehicleModel && <p>Vehicle: {data.pickup.vehicleModel}</p>}
                  {data.pickup.handshakeVerified && (
                    <span className="badge-green mt-2 rounded-full">
                      4-Digit Pickup Safety Handshake Verified
                    </span>
                  )}
                </div>
              </div>
            )}

            <p className="text-center text-xs text-ink-subtle">
              Powered by TICS Ecosystem · Link expires {new Date(data.expiresAt).toLocaleString()}
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
