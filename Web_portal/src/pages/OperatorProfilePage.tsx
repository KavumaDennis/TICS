import { useState, useEffect } from 'react';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { getFirebaseFirestore } from '../lib/firebase';
import { isSafeHttpUrl } from '../lib/safeUrl';
import { useAuthStore } from '../store/authStore';
import {
  CheckCircle,
  Save,
  AlertCircle,
  UserCog,
  Building2,
  Phone,
  MapPin,
  Image as ImageIcon,
  Briefcase,
  Check,
  DollarSign,
  Plus,
  X,
} from 'lucide-react';
import PageHeader from '../components/ui/PageHeader';
import GalleryManager from '../components/operator/GalleryManager';
import {
  COMMON_OPERATING_COUNTRIES,
  OPERATOR_SERVICES,
  normalizeCountryList,
} from '../lib/operatorCatalog';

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
    operatingCountries: [] as string[],
    services: [] as string[],
    contactPhone: '',
    contactEmail: '',
    availableDrivers: 0,
    fleetSize: 0,
    priceFrom: '',
    priceCurrency: 'USD',
    servicePricing: {} as Record<string, string>,
    lodgeName: '',
  });
  const [newCountry, setNewCountry] = useState('');
  const [hydratedUid, setHydratedUid] = useState<string | null>(null);

  useEffect(() => {
    if (operator && operator.uid !== hydratedUid) {
      const mergedCountries = normalizeCountryList(
        operator.country || '',
        Array.isArray(operator.operatingCountries) ? operator.operatingCountries : [],
      );
      setForm({
        name: operator.name || '',
        email: operator.email || '',
        logoUrl: operator.logoUrl || '',
        companyName: operator.lodgeName || operator.name || '',
        description: operator.description || '',
        location: operator.location || '',
        country: operator.country || mergedCountries[0] || '',
        operatingCountries: mergedCountries,
        services: Array.isArray(operator.services) ? operator.services : [],
        contactPhone: operator.contactPhone || '',
        contactEmail: operator.contactEmail || operator.email || '',
        availableDrivers: operator.availableDrivers || 0,
        fleetSize: operator.fleetSize || operator.availableDrivers || 0,
        priceFrom: operator.priceFrom != null && operator.priceFrom > 0 ? String(operator.priceFrom) : '',
        priceCurrency: operator.priceCurrency || 'USD',
        servicePricing: Object.fromEntries(
          Object.entries(operator.servicePricing || {}).map(([k, v]) => [k, String(v)]),
        ),
        lodgeName: operator.lodgeName || '',
      });
      setHydratedUid(operator.uid ?? '__loaded__');
    }
  }, [operator, hydratedUid]);

  const toggleService = (key: string) => {
    setForm((prev) => ({
      ...prev,
      services: prev.services.includes(key)
        ? prev.services.filter((item) => item !== key)
        : [...prev.services, key],
    }));
  };

  const toggleOperatingCountry = (countryName: string) => {
    const clean = countryName.trim();
    if (!clean) return;
    setForm((prev) => {
      const exists = prev.operatingCountries.some((c) => c.toLowerCase() === clean.toLowerCase());
      const next = exists
        ? prev.operatingCountries.filter((c) => c.toLowerCase() !== clean.toLowerCase())
        : [...prev.operatingCountries, clean];
      return { ...prev, operatingCountries: next };
    });
  };

  const handleAddCountry = () => {
    const clean = newCountry.trim();
    if (!clean) return;
    if (!form.operatingCountries.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setForm((prev) => ({
        ...prev,
        operatingCountries: [...prev.operatingCountries, clean],
      }));
    }
    setNewCountry('');
  };

  const handleSave = async () => {
    if (!user?.uid) return;
    if (form.services.length === 0) {
      setError('Select at least one service you offer so travelers can find your operation.');
      return;
    }
    const mergedCountries = normalizeCountryList(form.country, form.operatingCountries);
    if (mergedCountries.length === 0) {
      setError('Add at least one operating country.');
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const db = getFirebaseFirestore();
      const userRef = doc(db, 'users', user.uid);

      const parsedPriceFrom = form.priceFrom.trim() ? Number(form.priceFrom.trim()) : null;
      const cleanPriceFrom =
        parsedPriceFrom != null && Number.isFinite(parsedPriceFrom) && parsedPriceFrom > 0
          ? parsedPriceFrom
          : null;
      const cleanServicePricing: Record<string, number> = {};
      for (const svcKey of form.services) {
        const raw = (form.servicePricing[svcKey] || '').trim();
        const num = Number(raw);
        if (raw && Number.isFinite(num) && num > 0) {
          cleanServicePricing[svcKey] = num;
        }
      }

      const trimmedLogo = (form.logoUrl || '').trim();
      if (trimmedLogo && (!isSafeHttpUrl(trimmedLogo) || !trimmedLogo.toLowerCase().startsWith('https://'))) {
        setError('Logo URL must be a valid https:// URL');
        setSaving(false);
        return;
      }

      const updateData: any = {
        name: form.name,
        lodgeName: form.companyName,
        logoUrl: trimmedLogo,
        description: form.description,
        location: form.location,
        country: form.country || mergedCountries[0] || '',
        operatingCountries: mergedCountries,
        services: form.services,
        contactPhone: form.contactPhone,
        contactEmail: form.contactEmail,
        availableDrivers: form.availableDrivers,
        fleetSize: form.fleetSize,
        priceFrom: cleanPriceFrom,
        priceCurrency: (form.priceCurrency || 'USD').toUpperCase(),
        servicePricing: cleanServicePricing,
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
            logoUrl: trimmedLogo,
            description: form.description,
            location: form.location,
            country: form.country || mergedCountries[0] || '',
            operatingCountries: mergedCountries,
            services: form.services,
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
          country: form.country || mergedCountries[0] || '',
          operatingCountries: mergedCountries,
          services: form.services,
          contactPhone: form.contactPhone,
          contactEmail: form.contactEmail,
          availableDrivers: form.availableDrivers,
          fleetSize: form.fleetSize,
          priceFrom: cleanPriceFrom ?? undefined,
          priceCurrency: (form.priceCurrency || 'USD').toUpperCase(),
          servicePricing: cleanServicePricing,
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

  const galleryCount = operator?.gallery?.imageCount ?? operator?.gallery?.images?.length ?? 0;
  const galleryCover = operator?.gallery?.coverImageUrl ?? '';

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
        <div className="flex items-center gap-2 border border-danger-500/25 bg-danger-500/10 p-4 text-danger-400" role="alert">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span className="text-sm">{error}</span>
        </div>
      )}

      {saved && (
        <div className="flex items-center gap-2 border border-success-500/25 bg-success-500/10 p-4 text-success-400" role="status">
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
                  <label htmlFor="profile-company" className="field-label">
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
                  <label htmlFor="profile-name" className="field-label">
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
                <label htmlFor="profile-description" className="field-label">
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
                <label htmlFor="profile-logo" className="field-label">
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

          <GalleryManager
            operatorId={user?.uid ?? ''}
            initialGallery={operator?.gallery}
            onSaved={(gallery) =>
              useAuthStore.setState((state) => ({
                operator: state.operator ? { ...state.operator, gallery } : state.operator,
              }))
            }
          />

          <section className="card">
            <div className="mb-2 flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-brand-300" />
              <h2 className="section-title text-base">Services offered</h2>
            </div>
            <p className="mb-4 text-xs text-ink-subtle">
              Only travelers requesting services checked below will match with your operation.
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {OPERATOR_SERVICES.map((svc) => {
                const selected = form.services.includes(svc.key);
                return (
                  <button
                    key={svc.key}
                    type="button"
                    onClick={() => toggleService(svc.key)}
                    aria-pressed={selected}
                    className={`flex items-start gap-3 border p-3 text-left transition-colors ${
                      selected
                        ? 'border-brand-500/60 bg-brand-500/15 text-ink'
                        : 'border-white/[0.08] bg-navy-800/60 text-ink-muted hover:border-white/20'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border ${
                        selected
                          ? 'border-brand-400 bg-brand-500 text-white'
                          : 'border-white/20 bg-navy-900'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3" strokeWidth={2.8} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">{svc.label}</span>
                      <span className="block text-xs text-ink-subtle">{svc.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="card">
            <div className="mb-5 flex items-center gap-2">
              <MapPin className="h-4 w-4 text-accent-400" />
              <h2 className="section-title text-base">Operating countries & base location</h2>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="profile-location" className="field-label">
                  Base city / region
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
                <label htmlFor="profile-country" className="field-label">
                  Primary country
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

            <div className="mt-4">
              <label htmlFor="profile-add-country" className="field-label">
                Countries you operate in
              </label>
              <p className="mb-2 text-xs text-ink-subtle">
                Travelers in or travelling to these countries will see your operation in discovery and matching.
              </p>
              <div className="flex gap-2">
                <input
                  id="profile-add-country"
                  type="text"
                  value={newCountry}
                  onChange={(e) => setNewCountry(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCountry();
                    }
                  }}
                  placeholder="Add country (e.g. Kenya, Rwanda, Tanzania)"
                  className="input-field flex-1"
                />
                <button type="button" onClick={handleAddCountry} className="btn-secondary shrink-0">
                  <Plus className="h-4 w-4" />
                  Add country
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {form.operatingCountries.map((c) => (
                  <span
                    key={c}
                    className="inline-flex items-center gap-1.5 border border-brand-500/40 bg-brand-500/15 px-3 py-1 text-xs text-brand-200"
                  >
                    {c}
                    <button
                      type="button"
                      onClick={() => toggleOperatingCountry(c)}
                      aria-label={`Remove ${c}`}
                      className="hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {COMMON_OPERATING_COUNTRIES.filter(
                  (c) => !form.operatingCountries.some((item) => item.toLowerCase() === c.toLowerCase()),
                ).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => toggleOperatingCountry(c)}
                    className=" border border-white/10 bg-white/[0.03] px-2.5 py-1 text-2xs text-ink-subtle transition-colors hover:border-white/20 hover:text-ink"
                  >
                    + {c}
                  </button>
                ))}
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
                <label htmlFor="profile-phone" className="field-label">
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
                <label htmlFor="profile-email" className="field-label">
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
                <label htmlFor="profile-drivers" className="field-label">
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
              <div>
                <label htmlFor="profile-fleet" className="field-label">
                  Total vehicles / fleet size
                </label>
                <input
                  id="profile-fleet"
                  type="number"
                  value={form.fleetSize}
                  onChange={(e) => setForm({ ...form, fleetSize: parseInt(e.target.value) || 0 })}
                  min={0}
                  className="input-field"
                />
              </div>
            </div>
          </section>

          <section className="card">
            <div className="mb-2 flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-brand-300" />
              <h2 className="section-title text-base">Transparent pricing & rate card</h2>
            </div>
            <p className="mb-4 text-xs text-ink-subtle">
              Publish starting daily rates so TICS matches you accurately with travelers’ budgets and pre-fills AI Copilot quotes.
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="profile-price-from" className="field-label">
                  Base starting rate (per day)
                </label>
                <input
                  id="profile-price-from"
                  type="number"
                  min={0}
                  value={form.priceFrom}
                  onChange={(e) => setForm({ ...form, priceFrom: e.target.value })}
                  placeholder="e.g. 120"
                  className="input-field"
                />
              </div>
              <div>
                <label htmlFor="profile-price-currency" className="field-label">
                  Currency
                </label>
                <input
                  id="profile-price-currency"
                  type="text"
                  maxLength={4}
                  value={form.priceCurrency}
                  onChange={(e) => setForm({ ...form, priceCurrency: e.target.value.toUpperCase() })}
                  placeholder="USD"
                  className="input-field"
                />
              </div>
            </div>

            {form.services.length > 0 && (
              <div className="mt-4 border-t border-white/[0.06] pt-4">
                <p className="field-label mb-2">Per-service daily rates (optional)</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {OPERATOR_SERVICES.filter((svc) => form.services.includes(svc.key)).map((svc) => (
                    <div key={svc.key}>
                      <label htmlFor={`rate-${svc.key}`} className="mb-1 block text-xs text-ink-muted">
                        {svc.label} ({form.priceCurrency || 'USD'}/day)
                      </label>
                      <input
                        id={`rate-${svc.key}`}
                        type="number"
                        min={0}
                        value={form.servicePricing[svc.key] || ''}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            servicePricing: { ...prev.servicePricing, [svc.key]: e.target.value },
                          }))
                        }
                        placeholder="Optional"
                        className="input-field"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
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
          <div className="card">
            <p className="micro-label mb-4">Traveler preview</p>
            <div className="flex flex-col items-center text-center">
              {galleryCover ? (
                <img
                  src={galleryCover}
                  alt=""
                  loading="lazy"
                  className="mb-4 h-28 w-full object-cover ring-1 ring-white/10"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
              ) : null}
              {form.logoUrl ? (
                <img
                  src={form.logoUrl}
                  alt=""
                  className="h-16 w-16 object-cover ring-1 ring-white/10"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center bg-gradient-to-br from-brand-500/30 to-accent-500/30 font-display text-xl text-brand-200 ring-1 ring-white/10">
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
              <div className="mt-5 flex w-full items-center justify-between border border-white/[0.06] bg-navy-800/50 p-3 text-left">
                <span className="micro-label">Drivers</span>
                <span className="font-display text-lg text-ink">{form.availableDrivers}</span>
              </div>
              <div className="mt-2 flex w-full items-center justify-between border border-white/[0.06] bg-navy-800/50 p-3 text-left">
                <span className="micro-label">Gallery</span>
                <span
                  className={`text-xs font-medium ${
                    galleryCount >= 3 ? 'text-success-400' : 'text-warning-400'
                  }`}
                >
                  {galleryCount} / 3 minimum
                </span>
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
