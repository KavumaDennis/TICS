import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  Building2,
  ShieldCheck,
  Users,
  Save,
  AlertTriangle,
  Plane,
  Download,
  ExternalLink,
  CheckCircle2,
} from 'lucide-react';
import { db, functions } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import PageHeader from '../components/ui/PageHeader';
import type { RecoveryPlanDoc, TripDoc } from '../types';

interface DutyOfCareRow {
  tripId: string;
  travelerId: string;
  travelerName: string;
  route: string;
  flightNumber: string;
  arrivalTime: string;
  monitoringStatus: string;
  lastMileStatus: string;
  disruptionTitle: string | null;
  disruptionSeverity: string | null;
  needsAttention: boolean;
}

export default function OrganizationPage() {
  const { user, operator } = useAuthStore();
  const [name, setName] = useState('');
  const [type, setType] = useState<'tour_agency' | 'hotel_concierge' | 'corporate_travel'>('tour_agency');
  const [billingEmail, setBillingEmail] = useState('');
  const [memberEmailsText, setMemberEmailsText] = useState('');
  const [dutyOfCareEnabled, setDutyOfCareEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // Live B2B Duty-of-Care Board state
  const [trips, setTrips] = useState<Array<TripDoc & { id: string; travelerName?: string }>>([]);
  const [recoveryByTrip, setRecoveryByTrip] = useState<Record<string, RecoveryPlanDoc>>({});
  const [dutyLoading, setDutyLoading] = useState(true);
  const [atRiskOnly, setAtRiskOnly] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    const unsub = onSnapshot(
      doc(db, 'organizations', user.uid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        setName(d.name || '');
        setType(d.type || 'tour_agency');
        setBillingEmail(d.billingEmail || '');
        setMemberEmailsText(Array.isArray(d.memberEmails) ? d.memberEmails.join(', ') : '');
        setDutyOfCareEnabled(d.dutyOfCareEnabled !== false);
      },
      (err) => {
        console.error('Failed to load organization profile:', err);
      },
    );
    return () => unsub();
  }, [user?.uid]);

  useEffect(() => {
    const opUid = operator?.uid || user?.uid;
    if (!opUid) {
      setDutyLoading(false);
      return;
    }

    const unsubRecovery = onSnapshot(
      query(collection(db, 'recoveryPlans'), where('operatorId', '==', opUid)),
      (snap) => {
        const map: Record<string, RecoveryPlanDoc> = {};
        snap.docs.forEach((d) => {
          const data = { id: d.id, ...(d.data() as Omit<RecoveryPlanDoc, 'id'>) } as RecoveryPlanDoc;
          if (data.status !== 'completed' && data.status !== 'dismissed') {
            map[data.tripId || d.id] = data;
          }
        });
        setRecoveryByTrip(map);
      },
      (err) => console.error('Duty-of-care recovery listener error:', err),
    );

    const unsubLinks = onSnapshot(
      query(
        collection(db, 'travelerOperators'),
        where('operatorId', '==', opUid),
        where('active', '==', true),
      ),
      async (snap) => {
        const nameByTraveler = new Map<string, string>();
        const travelerIds: string[] = [];
        snap.docs.forEach((d) => {
          const data = d.data();
          const tid = String(data.travelerId || '');
          if (tid) {
            if (!nameByTraveler.has(tid)) {
              travelerIds.push(tid);
              nameByTraveler.set(tid, String(data.travelerName || tid.slice(0, 8)));
            }
          }
        });

        if (travelerIds.length === 0) {
          setTrips([]);
          setDutyLoading(false);
          return;
        }

        try {
          const loaded: Array<TripDoc & { id: string; travelerName?: string }> = [];
          for (let i = 0; i < travelerIds.length; i += 10) {
            const chunk = travelerIds.slice(i, i + 10);
            const tSnap = await getDocs(query(collection(db, 'trips'), where('userId', 'in', chunk)));
            tSnap.docs.forEach((td) => {
              const data = td.data() as TripDoc;
              if (data.status !== 'completed' && data.status !== 'canceled') {
                loaded.push({
                  ...data,
                  id: td.id,
                  travelerName: nameByTraveler.get(data.userId) || data.title || 'Traveler',
                });
              }
            });
          }
          loaded.sort((a, b) => Date.parse(a.arrivalTime || '') - Date.parse(b.arrivalTime || ''));
          setTrips(loaded);
        } catch (err) {
          console.error('Duty-of-care trips load error:', err);
        } finally {
          setDutyLoading(false);
        }
      },
      (err) => {
        console.error('Duty-of-care traveler links error:', err);
        setDutyLoading(false);
      },
    );

    return () => {
      unsubRecovery();
      unsubLinks();
    };
  }, [operator?.uid, user?.uid]);

  const dutyRows = useMemo<DutyOfCareRow[]>(() => {
    const rows = trips.map((t) => {
      const rec = recoveryByTrip[t.id];
      const isAtRisk =
        t.monitoringStatus === 'at_risk' ||
        t.status === 'delayed' ||
        Boolean(rec);
      const unverifiedPickup =
        !t.lastMileStatus || t.lastMileStatus === 'none' || t.lastMileStatus === 'pending';
      return {
        tripId: t.id,
        travelerId: t.userId,
        travelerName: t.travelerName || t.title || 'Traveler',
        route: `${t.from || '—'} → ${t.to || '—'}`,
        flightNumber: t.flightNumber || '—',
        arrivalTime: t.arrivalTime
          ? new Date(t.arrivalTime).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })
          : '—',
        monitoringStatus: t.monitoringStatus || 'unknown',
        lastMileStatus: t.lastMileStatus || 'none',
        disruptionTitle: rec?.disruption?.title || null,
        disruptionSeverity: rec?.disruption?.severity || null,
        needsAttention: isAtRisk || unverifiedPickup,
      };
    });
    return atRiskOnly ? rows.filter((r) => r.needsAttention) : rows;
  }, [trips, recoveryByTrip, atRiskOnly]);

  const atRiskCount = useMemo(
    () =>
      trips.filter(
        (t) =>
          t.monitoringStatus === 'at_risk' ||
          t.status === 'delayed' ||
          Boolean(recoveryByTrip[t.id]),
      ).length,
    [trips, recoveryByTrip],
  );

  const exportDutyCsv = () => {
    const header = ['Traveler', 'Route', 'Flight', 'Arrival', 'Monitoring', 'Last-Mile', 'Active Disruption'];
    const escape = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      header.join(','),
      ...dutyRows.map((r) =>
        [
          r.travelerName,
          r.route,
          r.flightNumber,
          r.arrivalTime,
          r.monitoringStatus,
          r.lastMileStatus,
          r.disruptionTitle || 'None',
        ]
          .map(escape)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tics-duty-of-care-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setSavedMsg(null);
    const payload = {
      name: name.trim(),
      type,
      billingEmail: billingEmail.trim(),
      memberEmails: memberEmailsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      dutyOfCareEnabled,
    };
    try {
      const fn = httpsCallable(functions, 'upsertOrganization');
      await fn(payload);
      setSavedMsg('Organization workspace saved.');
    } catch {
      try {
        if (!user?.uid) throw new Error('Sign in required.');
        await setDoc(
          doc(db, 'organizations', user.uid),
          {
            orgId: user.uid,
            ownerId: user.uid,
            ...payload,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
        setSavedMsg('Organization workspace saved.');
      } catch (err: any) {
        setSavedMsg(err?.message || 'Failed to save organization.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="B2B & Agency Desk"
        title="Organization & Duty of Care"
        description="Configure multi-seat tour agency, hotel concierge, or corporate travel management and monitor active traveler duty-of-care status."
        icon={Building2}
      />

      {savedMsg && (
        <div className="card border-brand-400/35 px-5 py-3 font-sharetech text-sm text-brand-200">
          {savedMsg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <form onSubmit={handleSave} className="card space-y-4 p-6 xl:col-span-2">
          <h2 className="section-title text-base">Workspace Configuration</h2>

          <div>
            <label className="field-label">Organization Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Pearl of Africa Safaris Ltd"
              className="input-field"
              required
            />
          </div>

          <div>
            <label className="field-label">Partner Category</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as any)}
              className="input-field"
            >
              <option value="tour_agency">Tour & Safari Agency</option>
              <option value="hotel_concierge">Hotel / Lodge Concierge</option>
              <option value="corporate_travel">Corporate Travel Desk</option>
            </select>
          </div>

          <div>
            <label className="field-label">Consolidated Billing Email</label>
            <input
              type="email"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
              placeholder="finance@agency.com"
              className="input-field"
            />
          </div>

          <div>
            <label className="field-label flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" /> Team / Coordinator Emails (comma-separated)
            </label>
            <textarea
              rows={3}
              value={memberEmailsText}
              onChange={(e) => setMemberEmailsText(e.target.value)}
              placeholder="dispatch@agency.com, concierge@hotel.com"
              className="input-field"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-3 border border-brand-500/25 bg-white/[0.04] p-4">
            <input
              type="checkbox"
              checked={dutyOfCareEnabled}
              onChange={(e) => setDutyOfCareEnabled(e.target.checked)}
              className="h-4 w-4 accent-brand-500"
            />
            <div>
              <p className="flex items-center gap-1.5 font-sharetech text-sm text-ink">
                <ShieldCheck className="h-4 w-4 text-brand-300" /> Enable Duty-of-Care Escalation
              </p>
              <p className="text-xs text-ink-muted">
                Surface severe delays and unverified pickups on the organization operations board.
              </p>
            </div>
          </label>

          <button type="submit" disabled={saving} className="btn-primary w-full justify-center">
            <Save className="h-4 w-4" />
            {saving ? 'Saving…' : 'Save Organization Settings'}
          </button>
        </form>

        {/* Live Duty-of-Care Board */}
        <section className="card flex flex-col gap-4 p-6 xl:col-span-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="section-title flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-brand-300" />
                Live Duty-of-Care Board
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                {trips.length} active trip{trips.length === 1 ? '' : 's'} monitored ·{' '}
                <span className={atRiskCount > 0 ? 'text-danger-300' : 'text-success-400'}>
                  {atRiskCount} at risk
                </span>
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAtRiskOnly((v) => !v)}
                className={atRiskOnly ? 'btn-primary text-xs' : 'btn-secondary text-xs'}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                {atRiskOnly ? 'Showing Needs Attention' : 'Needs Attention Only'}
              </button>
              <button
                type="button"
                disabled={dutyRows.length === 0}
                onClick={exportDutyCsv}
                className="btn-secondary text-xs disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </div>
          </div>

          {!dutyOfCareEnabled ? (
            <div className="border border-white/10 bg-white/[0.03] p-6 text-center text-xs text-ink-muted">
              Duty-of-Care escalation is paused. Enable the toggle on the left to track active travelers here.
            </div>
          ) : dutyLoading ? (
            <div className="p-8 text-center text-xs text-ink-muted">Loading active duty-of-care roster…</div>
          ) : dutyRows.length === 0 ? (
            <div className="border border-white/10 bg-white/[0.03] p-8 text-center">
              <CheckCircle2 className="mx-auto h-7 w-7 text-success-400" />
              <p className="mt-2 font-sharetech text-sm text-ink">
                {atRiskOnly ? 'No travelers currently need escalation' : 'No active trips under monitoring'}
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Linked travelers with active flights, disruptions, or pending airport transfers appear here automatically.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/10 text-2xs uppercase tracking-wider text-ink-subtle">
                    <th className="pb-2.5 pr-3">Traveler</th>
                    <th className="pb-2.5 pr-3">Flight & Route</th>
                    <th className="pb-2.5 pr-3">Status</th>
                    <th className="pb-2.5 pr-3">Pickup</th>
                    <th className="pb-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {dutyRows.map((row) => (
                    <tr key={row.tripId} className="hover:bg-white/[0.03]">
                      <td className="py-3 pr-3">
                        <p className="font-medium text-ink">{row.travelerName}</p>
                        <p className="text-2xs text-ink-subtle">{row.arrivalTime}</p>
                      </td>
                      <td className="py-3 pr-3">
                        <p className="flex items-center gap-1 font-data text-ink">
                          <Plane className="h-3 w-3 text-brand-400" /> {row.flightNumber}
                        </p>
                        <p className="text-2xs text-ink-muted">{row.route}</p>
                      </td>
                      <td className="py-3 pr-3">
                        {row.disruptionTitle ? (
                          <span className="badge-red">{row.disruptionTitle}</span>
                        ) : row.monitoringStatus === 'at_risk' ? (
                          <span className="badge-yellow">At Risk</span>
                        ) : (
                          <span className="badge-green">On Track</span>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <span
                          className={
                            row.lastMileStatus === 'none' || row.lastMileStatus === 'pending'
                              ? 'badge-yellow'
                              : 'badge-blue'
                          }
                        >
                          {row.lastMileStatus.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="py-3 text-right">
                        <Link to={`/travelers/${row.tripId}`} className="btn-ghost text-xs">
                          Inspect
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
