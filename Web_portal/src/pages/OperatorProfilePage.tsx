import { useState, useEffect } from 'react';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { useAuthStore } from '../store/authStore';
import { CheckCircle, Save, AlertCircle, UserCog, Building2, Phone, MapPin, Image as ImageIcon } from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';

export default function OperatorProfilePage() {
  const { user, operator } = useAuthStore();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    email: '',
    logoUrl: '',
    companyName: '',
    description: '',
    location: '',
    country: '',
    contactPhone: '',
    contactEmail: '',
    availableDrivers: 0,
    lodgeName: '',
  });

  useEffect(() => {
    if (operator) {
      setForm({
        name: operator.name || '',
        email: operator.email || '',
        logoUrl: operator.logoUrl || '',
        companyName: operator.lodgeName || operator.name || '',
        description: operator.description || '',
        location: operator.location || '',
        country: operator.country || '',
        contactPhone: operator.contactPhone || '',
        contactEmail: operator.contactEmail || operator.email || '',
        availableDrivers: operator.availableDrivers || 0,
        lodgeName: operator.lodgeName || '',
      });
    }
  }, [operator]);

  const handleSave = async () => {
    if (!user?.uid) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const db = getFirebaseFirestore();
      const userRef = doc(db, 'users', user.uid);

      const updateData: any = {
        name: form.name,
        lodgeName: form.companyName,
        logoUrl: form.logoUrl,
        description: form.description,
        location: form.location,
        country: form.country,
        contactPhone: form.contactPhone,
        contactEmail: form.contactEmail,
        availableDrivers: form.availableDrivers,
        updatedAt: serverTimestamp(),
      };

      await updateDoc(userRef, updateData);

      // If the operator also has an "operators" collection document, sync there
      try {
        const operatorsRef = doc(db, 'operators', user.uid);
        const opSnap = await getDoc(operatorsRef);
        if (opSnap.exists()) {
          await updateDoc(operatorsRef, {
            ...updateData,
            active: true,
          });
        } else {
          // Create operator document in operators collection
          await setDoc(operatorsRef, {
            ...updateData,
            name: form.name,
            email: form.email,
            phone: form.contactPhone,
            logoUrl: form.logoUrl,
            description: form.description,
            location: form.location,
            country: form.country,
            contactPhone: form.contactPhone,
            contactEmail: form.contactEmail,
            availableDrivers: form.availableDrivers,
            active: true,
            role: 'operator',
            createdAt: serverTimestamp(),
          });
        }
      } catch { /* operators collection optional */ }

      // Update local store
      useAuthStore.setState((state) => ({
        operator: {
          ...state.operator!,
          name: form.name,
          lodgeName: form.companyName,
          logoUrl: form.logoUrl,
          description: form.description,
          location: form.location,
          country: form.country,
          contactPhone: form.contactPhone,
          contactEmail: form.contactEmail,
          availableDrivers: form.availableDrivers,
        },
      }));

      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (e: any) {
      setError(e.message || 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  const initials = (form.companyName || form.name || 'TICS')
    .split(' ')
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="space-y-6">
      <PageHeader
        icon={UserCog}
        eyebrow="Account"
        title="Operator profile"
        description="This information is what travelers see when they match with your operator."
        actions={
          <button onClick={handleSave} disabled={saving} className="btn-primary">
            <Save className="h-4 w-4" />
            {saving ? 'Saving…' : 'Save profile'}
          </button>
        }
      />

      {error && (
        <div className="flex items-center gap-2 rounded-2xl border border-danger-500/25 bg-danger-500/10 p-4 text-danger-400" role="alert">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span className="text-sm">{error}</span>
        </div>
      )}

      {saved && (
        <div className="flex items-center gap-2 rounded-2xl border border-success-500/25 bg-success-500/10 p-4 text-success-400" role="status">
          <CheckCircle className="h-5 w-5 shrink-0" />
          <span className="text-sm">Profile updated successfully.</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_320px]">
        <div className="space-y-5">
          <section className="card">
            <div className="mb-5 flex items-center gap-2">
              <Building2 className="h-4 w-4 text-brand-300" />
              <h2 className="section-title text-base">Operator details</h2>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="profile-company" className="mb-1.5 block text-xs font-medium text-ink-muted">
                    Company / lodge name
                  </label>
                  <input
                    id="profile-company"
                    type="text"
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                    placeholder="Your company name"
                    className="input-field"
                  />
                </div>
                <div>
                  <label htmlFor="profile-name" className="mb-1.5 block text-xs font-medium text-ink-muted">
                    Contact person
                  </label>
                  <input
                    id="profile-name"
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Full name"
                    className="input-field"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="profile-description" className="mb-1.5 block text-xs font-medium text-ink-muted">
                  Description
                </label>
                <textarea
                  id="profile-description"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Tell travelers about your services, fleet and experience…"
                  rows={4}
                  className="input-field resize-none"
                />
              </div>

              <div>
                <label htmlFor="profile-logo" className="mb-1.5 block text-xs font-medium text-ink-muted">
                  Logo URL
                </label>
                <div className="relative">
                  <ImageIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
                  <input
                    id="profile-logo"
                    type="url"
                    value={form.logoUrl}
                    onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
                    placeholder="https://example.com/logo.png"
                    className="input-field pl-11"
                  />
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="mb-5 flex items-center gap-2">
              <MapPin className="h-4 w-4 text-accent-400" />
              <h2 className="section-title text-base">Location</h2>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="profile-location" className="mb-1.5 block text-xs font-medium text-ink-muted">
                  Location / city
                </label>
                <input
                  id="profile-location"
                  type="text"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="e.g. Kampala, Entebbe"
                  className="input-field"
                />
              </div>
              <div>
                <label htmlFor="profile-country" className="mb-1.5 block text-xs font-medium text-ink-muted">
                  Country
                </label>
                <input
                  id="profile-country"
                  type="text"
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                  placeholder="e.g. Uganda"
                  className="input-field"
                />
              </div>
            </div>
          </section>

          <section className="card">
            <div className="mb-5 flex items-center gap-2">
              <Phone className="h-4 w-4 text-success-400" />
              <h2 className="section-title text-base">Contact & capacity</h2>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="profile-phone" className="mb-1.5 block text-xs font-medium text-ink-muted">
                  Contact phone
                </label>
                <input
                  id="profile-phone"
                  type="tel"
                  value={form.contactPhone}
                  onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                  placeholder="+256 700 000 000"
                  className="input-field"
                />
              </div>
              <div>
                <label htmlFor="profile-email" className="mb-1.5 block text-xs font-medium text-ink-muted">
                  Contact email
                </label>
                <input
                  id="profile-email"
                  type="email"
                  value={form.contactEmail}
                  onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                  placeholder="contact@example.com"
                  className="input-field"
                />
              </div>
              <div>
                <label htmlFor="profile-drivers" className="mb-1.5 block text-xs font-medium text-ink-muted">
                  Available drivers
                </label>
                <input
                  id="profile-drivers"
                  type="number"
                  value={form.availableDrivers}
                  onChange={(e) => setForm({ ...form, availableDrivers: parseInt(e.target.value) || 0 })}
                  min={0}
                  className="input-field"
                />
              </div>
            </div>
          </section>

          <div className="flex justify-end">
            <button onClick={handleSave} disabled={saving} className="btn-primary">
              <Save className="h-4 w-4" />
              {saving ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </div>

        {/* Live preview */}
        <aside className="xl:sticky xl:top-6 xl:self-start">
          <div className="panel">
            <p className="micro-label mb-4">Traveler preview</p>
            <div className="flex flex-col items-center text-center">
              {form.logoUrl ? (
                <img
                  src={form.logoUrl}
                  alt=""
                  className="h-16 w-16 rounded-2xl object-cover ring-1 ring-white/10"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-500/30 to-accent-500/30 font-display text-xl text-brand-200 ring-1 ring-white/10">
                  {initials}
                </div>
              )}
              <h3 className="mt-4 font-display text-lg text-ink">{form.companyName || 'Your company'}</h3>
              <p className="mt-1 text-xs text-ink-subtle">
                {[form.location, form.country].filter(Boolean).join(', ') || 'Location not set'}
              </p>
              {form.description && (
                <p className="mt-4 line-clamp-5 text-sm leading-relaxed text-ink-muted">{form.description}</p>
              )}
              <div className="mt-5 flex w-full items-center justify-between rounded-2xl border border-white/[0.06] bg-navy-800/50 p-3 text-left">
                <span className="micro-label">Drivers</span>
                <span className="font-display text-lg text-ink">{form.availableDrivers}</span>
              </div>
            </div>
            <p className="mt-4 text-center text-[11px] leading-relaxed text-ink-subtle">
              Preview of the profile travelers use when choosing an operator.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
