import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Car,
  User,
  Phone,
  Plus,
  Loader2,
  Trash2,
  ArrowRight,
  Power,
  PowerOff,
} from 'lucide-react';
import { collection, onSnapshot, addDoc, deleteDoc, doc, updateDoc, serverTimestamp, query, where } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { DriverDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';

export default function DriversPage() {
  const [drivers, setDrivers] = useState<(DriverDoc & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [plateNumber, setPlateNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const { operator } = useAuthStore();

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();
    const q = query(collection(db, 'drivers'), where('operatorId', '==', operator.uid));
    const unsub = onSnapshot(q, (snap) => {
      setDrivers(snap.docs.map(d => ({ ...d.data() as DriverDoc, id: d.id })));
      setLoading(false);
    });
    return () => unsub();
  }, [operator?.uid]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !phone || !vehicle || !plateNumber) return;
    setSaving(true);
    try {
      const db = getFirebaseFirestore();
      await addDoc(collection(db, 'drivers'), {
        name,
        phone,
        vehicle,
        plateNumber,
        active: true,
        operatorId: operator?.uid || '',
        createdAt: serverTimestamp(),
      });
      setName('');
      setPhone('');
      setVehicle('');
      setPlateNumber('');
      setShowForm(false);
    } catch (err) {
      console.error('Failed to add driver:', err);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (driver: DriverDoc & { id: string }) => {
    try {
      const db = getFirebaseFirestore();
      await updateDoc(doc(db, 'drivers', driver.id), {
        active: !driver.active,
      });
    } catch (err) {
      console.error('Failed to toggle driver:', err);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to remove this driver?')) return;
    try {
      const db = getFirebaseFirestore();
      await deleteDoc(doc(db, 'drivers', id));
    } catch (err) {
      console.error('Failed to delete driver:', err);
    }
  };

  const activeCount = useMemo(() => drivers.filter((d) => d.active).length, [drivers]);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Car}
        eyebrow="Fleet"
        title="Drivers"
        description="Manage the drivers and vehicles available for your pickups and transfers."
        actions={
          <>
            <span className={activeCount > 0 ? 'badge-green' : 'badge-gray'}>{activeCount} active</span>
            <button onClick={() => setShowForm(!showForm)} className="btn-primary" aria-expanded={showForm}>
              <Plus className="h-4 w-4" />
              Add driver
            </button>
          </>
        }
      />

      {/* Add Driver Form */}
      {showForm && (
        <section className="panel animate-fade-up">
          <h2 className="section-title mb-1">New driver</h2>
          <p className="mb-5 text-sm text-ink-muted">Drivers you add become available for assignment right away.</p>
          <form onSubmit={handleAdd} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="driver-name" className="mb-1.5 block text-xs font-medium text-ink-muted">
                Driver name
              </label>
              <input
                id="driver-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. John Doe"
                className="input-field"
                required
              />
            </div>
            <div>
              <label htmlFor="driver-phone" className="mb-1.5 block text-xs font-medium text-ink-muted">
                Phone number
              </label>
              <input
                id="driver-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+256 7xx xxx xxx"
                className="input-field"
                required
              />
            </div>
            <div>
              <label htmlFor="driver-vehicle" className="mb-1.5 block text-xs font-medium text-ink-muted">
                Vehicle
              </label>
              <input
                id="driver-vehicle"
                type="text"
                value={vehicle}
                onChange={(e) => setVehicle(e.target.value)}
                placeholder="e.g. Toyota Hiace"
                className="input-field"
                required
              />
            </div>
            <div>
              <label htmlFor="driver-plate" className="mb-1.5 block text-xs font-medium text-ink-muted">
                Plate number
              </label>
              <input
                id="driver-plate"
                type="text"
                value={plateNumber}
                onChange={(e) => setPlateNumber(e.target.value)}
                placeholder="e.g. UBK 123 A"
                className="input-field"
                required
              />
            </div>
            <div className="flex gap-2 md:col-span-2">
              <button type="submit" disabled={saving} className="btn-primary">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                {saving ? 'Saving…' : 'Save driver'}
              </button>
              <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Drivers List */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-brand-400" />
        </div>
      ) : drivers.length === 0 ? (
        <EmptyState
          icon={Car}
          title="No drivers yet"
          description="Add your first driver so you can assign pickups and transfers to your fleet."
          action={
            <button onClick={() => setShowForm(true)} className="btn-primary">
              <Plus className="h-4 w-4" /> Add your first driver
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {drivers.map((driver) => (
            <article key={driver.id} className={`card flex flex-col ${driver.active ? '' : 'opacity-75'}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-navy-800/70 text-ink-subtle">
                    <User className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-semibold text-ink">{driver.name}</h2>
                    <span className={`${driver.active ? 'badge-green' : 'badge-gray'} mt-1`}>
                      {driver.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => handleDelete(driver.id)}
                  aria-label={`Remove ${driver.name}`}
                  className="rounded-full p-2 text-ink-subtle transition-colors hover:bg-danger-500/10 hover:text-danger-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-4 text-sm">
                <p className="flex items-center gap-2.5 text-ink-muted">
                  <Phone className="h-4 w-4 shrink-0 text-ink-subtle" />
                  <span className="truncate">{driver.phone}</span>
                </p>
                <p className="flex items-center gap-2.5 text-ink-muted">
                  <Car className="h-4 w-4 shrink-0 text-brand-300" />
                  <span className="truncate">{driver.vehicle}</span>
                </p>
                <p className="ml-[26px] font-display text-xs tracking-wider text-ink-subtle">{driver.plateNumber}</p>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-white/[0.06] pt-4">
                <Link to={`/drivers/${driver.id}`} className="btn-secondary flex-1 px-3 py-2 text-xs">
                  Details
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <button
                  onClick={() => toggleActive(driver)}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-colors ${
                    driver.active
                      ? 'border-warning-500/25 bg-warning-500/10 text-warning-400 hover:bg-warning-500/20'
                      : 'border-success-500/25 bg-success-500/10 text-success-400 hover:bg-success-500/20'
                  }`}
                >
                  {driver.active ? <PowerOff className="h-3.5 w-3.5" /> : <Power className="h-3.5 w-3.5" />}
                  {driver.active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
