import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Eye, EyeOff, AlertCircle, User, Mail, Lock, Building2, LogIn, Globe } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import AuthShell from '../components/ui/AuthShell';

export default function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [lodgeName, setLodgeName] = useState('');
  const [country, setCountry] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { register, error, clearError } = useAuthStore();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    clearError();
    try {
      await register(email, password, name, lodgeName, country);
      navigate('/dashboard');
    } catch {
      // error is set in store
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Register your lodge or organisation to coordinate travelers with TICS."
    >
      {error && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-danger-500/25 bg-danger-500/10 p-3" role="alert">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger-400" />
          <p className="text-sm text-danger-400">{error}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="register-name" className="mb-1.5 block text-xs font-medium text-ink-muted">
              Full name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="John Doe"
                className="input-field pl-11"
                required
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="register-email" className="mb-1.5 block text-xs font-medium text-ink-muted">
              Email address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops@example.com"
                className="input-field pl-11"
                required
                autoComplete="email"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="register-password" className="mb-1.5 block text-xs font-medium text-ink-muted">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="input-field pl-11 pr-11"
                required
                minLength={6}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-ink-subtle transition-colors hover:text-ink"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="register-country" className="mb-1.5 block text-xs font-medium text-ink-muted">
              Country
            </label>
            <div className="relative">
              <Globe className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-country"
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Uganda"
                className="input-field pl-11"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="register-lodge" className="mb-1.5 block text-xs font-medium text-ink-muted">
              Lodge / organisation <span className="text-ink-subtle">(optional)</span>
            </label>
            <div className="relative">
              <Building2 className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" />
              <input
                id="register-lodge"
                type="text"
                value={lodgeName}
                onChange={(e) => setLodgeName(e.target.value)}
                placeholder="Gorilla Forest Lodge"
                className="input-field pl-11"
              />
            </div>
          </div>
        </div>

        <button type="submit" disabled={submitting} className="btn-primary mt-2 w-full">
          {submitting ? (
            <>
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
              Creating account…
            </>
          ) : (
            'Create account'
          )}
        </button>
      </form>

      <div className="mt-6">
        <Link to="/login" className="btn-secondary w-full">
          <LogIn className="h-4 w-4" />
          Back to sign in
        </Link>
      </div>
    </AuthShell>
  );
}
