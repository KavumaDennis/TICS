import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  User,
  Mail,
  Lock,
  Building2,
  LogIn,
  Globe,
  Check,
  Plus,
  X,
} from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import AuthShell from '../components/ui/AuthShell';
import {
  COMMON_OPERATING_COUNTRIES,
  OPERATOR_SERVICES,
  normalizeCountryList,
} from '../lib/operatorCatalog';

export default function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [lodgeName, setLodgeName] = useState('');
  const [country, setCountry] = useState('');
  const [extraCountryInput, setExtraCountryInput] = useState('');
  const [operatingCountries, setOperatingCountries] = useState<string[]>([]);
  const [services, setServices] = useState<string[]>(['transport', 'airport_transfer']);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const { register, error, clearError } = useAuthStore();

  useEffect(() => {
    clearError();
  }, [clearError]);

  const toggleService = (key: string) => {
    setFormError(null);
    setServices((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  };

  const toggleCountry = (value: string) => {
    const clean = value.trim();
    if (!clean) return;
    setOperatingCountries((prev) => {
      const exists = prev.some((c) => c.toLowerCase() === clean.toLowerCase());
      return exists ? prev.filter((c) => c.toLowerCase() !== clean.toLowerCase()) : [...prev, clean];
    });
  };

  const addExtraCountry = () => {
    const clean = extraCountryInput.trim();
    if (!clean) return;
    if (!operatingCountries.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setOperatingCountries((prev) => [...prev, clean]);
    }
    setExtraCountryInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (services.length === 0) {
      setFormError('Select at least one service your operation offers so travelers can match with you.');
      return;
    }
    const mergedCountries = normalizeCountryList(country, operatingCountries);
    if (mergedCountries.length === 0) {
      setFormError('Enter at least one country where you operate.');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    clearError();
    try {
      await register(email, password, name, lodgeName, country, services, mergedCountries);
      setSubmitted(true);
    } catch {
      // error is set in store
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <AuthShell
        title="Application submitted"
        subtitle="Operator access requires administrator verification before activation."
      >
        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-success-500/25 bg-success-500/10 p-4">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success-400" />
          <div className="space-y-1 text-sm text-ink-muted">
            <p className="font-medium text-ink">Pending administrator approval</p>
            <p>
              Your operator onboarding request for <span className="text-ink">{lodgeName || name}</span> has been recorded.
              Once approved by a TICS administrator, you can sign in to the Operator Portal.
            </p>
          </div>
        </div>
        <Link to="/login" className="btn-primary w-full">
          <LogIn className="h-4 w-4" />
          Return to sign in
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Register your lodge or organisation to coordinate travelers with TICS."
      maxWidth="lg"
    >
      {(formError || error) && (
        <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-danger-500/25 bg-danger-500/10 p-2.5" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-400" />
          <p className="text-xs text-danger-400">{formError || error}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="register-name" className="field-label">
              Full name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="John Doe"
                className="input-field min-h-[38px] py-2 pl-10"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="register-email" className="field-label">
              Email address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops@example.com"
                className="input-field min-h-[38px] py-2 pl-10"
                required
                autoComplete="email"
              />
            </div>
          </div>

          <div>
            <label htmlFor="register-password" className="field-label">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="input-field min-h-[38px] py-2 pl-10 pr-10"
                required
                minLength={6}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-ink-subtle transition-colors hover:text-ink"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="register-country" className="field-label">
              Primary country
            </label>
            <div className="relative">
              <Globe className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-country"
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Uganda"
                className="input-field min-h-[38px] py-2 pl-10"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="register-lodge" className="field-label">
              Lodge / organisation <span className="text-ink-subtle">(optional)</span>
            </label>
            <div className="relative">
              <Building2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-lodge"
                type="text"
                value={lodgeName}
                onChange={(e) => setLodgeName(e.target.value)}
                placeholder="Gorilla Forest Lodge"
                className="input-field min-h-[38px] py-2 pl-10"
              />
            </div>
          </div>

          {/* Additional countries of operation */}
          <div>
            <label htmlFor="register-extra-country" className="field-label">
              Other countries <span className="text-ink-subtle">(optional)</span>
            </label>
            <div className="flex gap-1.5">
              <input
                id="register-extra-country"
                type="text"
                value={extraCountryInput}
                onChange={(e) => setExtraCountryInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addExtraCountry();
                  }
                }}
                placeholder="e.g. Kenya, Rwanda"
                className="input-field min-h-[38px] flex-1 py-2"
              />
              <button
                type="button"
                onClick={addExtraCountry}
                className="btn-secondary min-h-[38px] shrink-0 px-3"
                aria-label="Add country"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </div>
          </div>

          <div className="-mt-1 flex flex-wrap gap-1.5 sm:col-span-2">
            {COMMON_OPERATING_COUNTRIES.slice(0, 6).map((c) => {
              const active =
                country.trim().toLowerCase() === c.toLowerCase() ||
                operatingCountries.some((item) => item.toLowerCase() === c.toLowerCase());
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => toggleCountry(c)}
                  className={`rounded-full border px-2.5 py-0.5 text-2xs transition-colors ${
                    active
                      ? 'border-brand-500/50 bg-brand-500/15 text-brand-200'
                      : 'border-white/10 bg-white/[0.03] text-ink-subtle hover:text-ink'
                  }`}
                >
                  {c}
                </button>
              );
            })}
            {operatingCountries
              .filter(
                (c) =>
                  !COMMON_OPERATING_COUNTRIES.slice(0, 6).some(
                    (known) => known.toLowerCase() === c.toLowerCase(),
                  ),
              )
              .map((c) => (
                <span
                  key={c}
                  className="inline-flex items-center gap-1 rounded-full border border-brand-500/40 bg-brand-500/15 px-2.5 py-0.5 text-2xs text-brand-200"
                >
                  {c}
                  <button type="button" onClick={() => toggleCountry(c)} aria-label={`Remove ${c}`}>
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
          </div>

          {/* Services offered (required for strict traveler matching) */}
          <div className="sm:col-span-2">
            <label className="field-label">
              Services you offer <span className="text-danger-400">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {OPERATOR_SERVICES.map((svc) => {
                const selected = services.includes(svc.key);
                return (
                  <button
                    key={svc.key}
                    type="button"
                    onClick={() => toggleService(svc.key)}
                    aria-pressed={selected}
                    title={svc.hint}
                    className={`flex items-start gap-2 rounded-xl border p-2 text-left transition-colors ${
                      selected
                        ? 'border-brand-500/60 bg-brand-500/15 text-ink'
                        : 'border-white/10 bg-navy-800/70 text-ink-muted hover:border-white/20'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                        selected
                          ? 'border-brand-400 bg-brand-500 text-white'
                          : 'border-white/20 bg-navy-900'
                      }`}
                    >
                      {selected && <Check className="h-2.5 w-2.5" strokeWidth={2.8} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-ink">{svc.label}</span>
                      <span className="block truncate text-[10px] text-ink-subtle">{svc.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-[auto_1fr]">
          <Link to="/login" className="btn-secondary">
            <LogIn className="h-4 w-4" />
            Back to sign in
          </Link>
          <button type="submit" disabled={submitting} className="btn-primary w-full">
            {submitting ? (
              <>
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                Creating account…
              </>
            ) : (
              'Create account'
            )}
          </button>
        </div>
      </form>
    </AuthShell>
  );
}
