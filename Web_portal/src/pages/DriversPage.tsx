import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Car,
  User,
  Phone,
  Plus,
  Trash2,
  ArrowRight,
  Power,
  PowerOff,
  Search,
} from 'lucide-react';
import { collection, onSnapshot, addDoc, deleteDoc, doc, updateDoc, serverTimestamp, query, where } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import type { DriverDoc } from '../types';
import PageHeader from '../components/ui/PageHeader';
import EmptyState from '../components/ui/EmptyState';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import SearchField from '../components/ui/SearchField';
import FilterTabs from '../components/ui/FilterTabs';
import { CardGridSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'inactive', label: 'Inactive' },
] as const;

type FilterKey = (typeof FILTERS)[number]['key'];

export default function DriversPage() {
  const [drivers, setDrivers] = useState<(DriverDoc & { id: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [plateNumber, setPlateNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<(DriverDoc & { id: string }) | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const { operator } = useAuthStore();
  const { toast } = useToast();

  useEffect(() => {
    if (!operator?.uid) return;
    const db = getFirebaseFirestore();
    const q = query(collection(db, 'drivers'), where('operatorId', '==', operator.uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setDrivers(snap.docs.map(d => ({ ...d.data() as DriverDoc, id: d.id })));
        setLoading(false);
      },
      (err) => {
        console.error('Failed to load drivers:', err);
        setLoading(false);
      },
    );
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
        email: email.trim().toLowerCase() || null,
        phone,
        vehicle,
        plateNumber,
        active: true,
        operatorId: operator?.uid || '',
        createdAt: serverTimestamp(),
      });
      toast({ title: 'Driver added', description: `${name} is now available for assignment.`, tone: 'success' });
      setName('');
      setEmail('');
      setPhone('');
      setVehicle('');
      setPlateNumber('');
      setShowForm(false);
    } catch (err) {
      console.error('Failed to add driver:', err);
      toast({ title: 'Could not add driver', description: 'Please try again.', tone: 'danger' });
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
      toast({
        title: driver.active ? 'Driver deactivated' : 'Driver activated',
        description: `${driver.name} is now ${driver.active ? 'unavailable' : 'available'} for assignment.`,
        tone: 'success',
      });
    } catch (err) {
      console.error('Failed to toggle driver:', err);
      toast({ title: 'Could not update driver', description: 'Please try again.', tone: 'danger' });
    }
  };

  const handleDelete = async () => {
    if (!removeTarget) return;
    setDeleting(true);
    try {
      const db = getFirebaseFirestore();
      await deleteDoc(doc(db, 'drivers', removeTarget.id));
      toast({ title: 'Driver removed', description: `${removeTarget.name} was removed from your fleet.`, tone: 'success' });
      setRemoveTarget(null);
    } catch (err) {
      console.error('Failed to delete driver:', err);
      toast({ title: 'Could not remove driver', description: 'Please try again.', tone: 'danger' });
    } finally {
      setDeleting(false);
    }
  };

  const activeCount = useMemo(() => drivers.filter((d) => d.active).length, [drivers]);
  const inactiveCount = drivers.length - activeCount;

  const counts = { all: drivers.length, active: activeCount, inactive: inactiveCount };

  const visibleDrivers = useMemo(() => {
    const term = search.trim().toLowerCase();
    return drivers.filter((driver) => {
      if (filter === 'active' && !driver.active) return false;
      if (filter === 'inactive' && driver.active) return false;
      if (!term) return true;
      return [driver.name, driver.phone, driver.vehicle, driver.plateNumber]
        .some((value) => value.toLowerCase().includes(term));
    });
  }, [drivers, filter, search]);

  return (
    <div className="space-y-5">
      <PageHeader
        icon={Car}
        eyebrow="Fleet"
        title="Drivers"
        description="Manage the drivers and vehicles available for your pickups and transfers."
        actions={
          <>
            <span className={activeCount > 0 ? 'badge-green' : 'badge-gray'}>{activeCount} active</span>
            <button onClick={() => setShowForm(true)} className="btn-primary">
              <Plus className="h-4 w-4" />
              Add driver
            </button>
          </>
        }
      />

      {drivers.length > 0 && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search by name, vehicle or plate"
            label="Search drivers"
            className="w-full sm:max-w-sm"
          />
          <FilterTabs
            options={FILTERS.map(({ key, label }) => ({ value: key, label, count: counts[key] }))}
            value={filter}
            onChange={setFilter}
            label="Filter drivers"
          />
        </div>
      )}

      {loading ? (
        <CardGridSkeleton count={6} />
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
      ) : visibleDrivers.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching drivers"
          description="Try another search term or filter."
          action={
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setFilter('all');
              }}
              className="btn-secondary"
            >
              Clear filters
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibleDrivers.map((driver) => (
            <article
              key={driver.id}
              className={`card flex flex-col p-4 transition-colors ${driver.active ? '' : 'opacity-80'}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-ink-muted">
                    <User className="h-4 w-4" strokeWidth={1.85} />
                  </span>
                  <div className="min-w-0">
                    <h2 className="truncate text-[13px] font-semibold text-ink">{driver.name}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className={driver.active ? 'badge-green' : 'badge-gray'}>
                        {driver.active ? 'Active' : 'Inactive'}
                      </span>
                      {driver.driverUid ? (
                        <span className="badge-blue">
                          {driver.online ? 'App Online' : 'App Linked'}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setRemoveTarget(driver)}
                  aria-label={`Remove ${driver.name}`}
                  title="Remove driver"
                  className="icon-btn hover:text-danger-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <dl className="mt-3.5 space-y-2 border-t border-white/[0.06] pt-3.5 text-[13px]">
                <div className="flex items-center gap-2">
                  <dt className="sr-only">Phone</dt>
                  <Phone className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                  <dd className="truncate text-ink-muted">{driver.phone}</dd>
                </div>
                <div className="flex items-center gap-2">
                  <dt className="sr-only">Vehicle</dt>
                  <Car className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                  <dd className="truncate text-ink-muted">{driver.vehicle}</dd>
                </div>
                <div className="flex items-center gap-2">
                  <dt className="sr-only">Plate number</dt>
                  <span className="w-3.5 shrink-0" aria-hidden="true" />
                  <dd className="font-data text-xs tracking-wider text-ink-subtle">{driver.plateNumber}</dd>
                </div>
              </dl>

              <div className="mt-3.5 flex items-center gap-2 border-t border-white/[0.06] pt-3.5">
                <Link to={`/drivers/${driver.id}`} className="btn-secondary flex-1">
                  Details
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <button
                  onClick={() => void toggleActive(driver)}
                  className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 border px-3 text-xs font-medium transition-colors ${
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

      <Modal
        open={showForm}
        onClose={() => {
          if (!saving) setShowForm(false);
        }}
        title="Add a driver"
        description="Drivers you add become available for assignment right away."
      >
        <form onSubmit={handleAdd} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="driver-name" className="field-label">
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
                autoFocus
              />
            </div>
            <div>
              <label htmlFor="driver-phone" className="field-label">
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
            <div className="sm:col-span-2">
              <label htmlFor="driver-email" className="field-label">
                TICS Mobile App Email (optional — auto-links driver app)
              </label>
              <input
                id="driver-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="driver@example.com"
                className="input-field"
              />
            </div>
            <div>
              <label htmlFor="driver-vehicle" className="field-label">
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
              <label htmlFor="driver-plate" className="field-label">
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
          </div>
          <div className="flex justify-end gap-2 border-t border-white/[0.06] pt-4">
            <button type="button" onClick={() => setShowForm(false)} disabled={saving} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              {saving ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  Saving…
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  Save driver
                </>
              )}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removeTarget}
        title="Remove this driver?"
        description={
          removeTarget
            ? `${removeTarget.name} will be removed from your fleet and will no longer appear in assignment lists. Existing ride records are not affected.`
            : ''
        }
        confirmLabel="Remove driver"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setRemoveTarget(null)}
      />
    </div>
  );
}
