import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  Car,
  Radio,
  Map,
  Clock,
  Mail,
  Inbox,
  LifeBuoy,
  LogOut,
  Menu,
  X,
  UserCog,
  ChevronRight,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuthStore } from '../store/authStore';
import Brand from './ui/Brand';

const NAV_GROUPS = [
  {
    label: 'Operations',
    items: [
      { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { path: '/live-map', label: 'Live Map', icon: Map },
      { path: '/live', label: 'Live Operations', icon: Radio },
    ],
  },
  {
    label: 'Guests & fleet',
    items: [
      { path: '/travelers', label: 'Travelers', icon: Users },
      { path: '/ride-requests', label: 'Ride Requests', icon: Inbox },
      { path: '/ride-history', label: 'Ride History', icon: Clock },
      { path: '/drivers', label: 'Drivers', icon: Car },
    ],
  },
  {
    label: 'Travel desk',
    items: [
      { path: '/travel-requests', label: 'Travel Requests', icon: Mail },
      { path: '/recovery', label: 'Trip Recovery', icon: LifeBuoy },
    ],
  },
  {
    label: 'Account',
    items: [{ path: '/profile', label: 'My Profile', icon: UserCog }],
  },
];

function isActivePath(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const location = useLocation();

  return (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="nav-group-label">{group.label}</p>
          {group.items.map((item) => {
            const Icon = item.icon;
            const active = isActivePath(location.pathname, item.path);
            return (
              <Link
                key={item.path}
                to={item.path}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={`nav-item ${active ? 'nav-item-active' : ''}`}
              >
                <Icon className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-brand-300' : 'text-ink-subtle'}`} />
                <span className="truncate">{item.label}</span>
                {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-ember-400" />}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function OperatorCard() {
  const { operator, logout } = useAuthStore();
  const navigate = useNavigate();

  const initials =
    (operator?.lodgeName || operator?.name || 'TICS')
      .split(' ')
      .map((part) => part.charAt(0))
      .join('')
      .slice(0, 2)
      .toUpperCase();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="border-t border-white/[0.07] p-3">
      <Link
        to="/profile"
        className="group flex items-center gap-3 rounded-2xl p-2 transition-colors hover:bg-white/5"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-500/15 font-display text-sm text-brand-300 ring-1 ring-inset ring-brand-500/30">
          {initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{operator?.lodgeName || operator?.name || 'Operator'}</span>
          <span className="block truncate text-xs text-ink-subtle">{operator?.email}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5" />
      </Link>

      <button
        onClick={handleLogout}
        className="mt-2 flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-sm text-ink-muted transition-colors hover:bg-danger-500/10 hover:text-danger-400"
      >
        <LogOut className="h-[18px] w-[18px]" />
        <span>Sign out</span>
      </button>
    </div>
  );
}

export default function Layout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [mobileOpen]);

  return (
    <div className="min-h-screen bg-navy-900">
      <div className="mx-auto flex min-h-screen w-full max-w-[1600px]">
        {/* Desktop sidebar */}
        <aside className="sticky top-0 hidden h-screen w-[264px] shrink-0 flex-col p-3 lg:flex">
          <div className="glass-sidebar flex min-h-0 flex-1 flex-col">
            <div className="flex items-center justify-between px-5 pb-4 pt-5">
              <Brand />
            </div>
            <NavLinks />
            <OperatorCard />
          </div>
        </aside>

        {/* Mobile header */}
        <div className="fixed inset-x-0 top-0 z-40 border-b border-white/[0.07] bg-navy-900/90 backdrop-blur-xl lg:hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <Brand compact />
            <button
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              className="rounded-full border border-white/10 bg-white/5 p-2.5 text-ink-muted transition-colors hover:text-ink"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Mobile drawer */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button
              aria-label="Close navigation menu"
              className="absolute inset-0 h-full w-full bg-black/60 backdrop-blur-sm"
              onClick={() => setMobileOpen(false)}
            />
            <div className="glass-sidebar animate-fade-up absolute inset-y-3 left-3 flex w-[280px] max-w-[calc(100vw-2rem)] flex-col rounded-4xl">
              <div className="flex items-center justify-between px-5 pb-3 pt-5">
                <Brand />
                <button
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation menu"
                  className="rounded-full border border-white/10 bg-white/5 p-2 text-ink-muted transition-colors hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <NavLinks onNavigate={() => setMobileOpen(false)} />
              <OperatorCard />
            </div>
          </div>
        )}

        {/* Main content */}
        <main className="min-w-0 flex-1 px-4 pb-12 pt-[76px] sm:px-6 lg:px-8 lg:pt-6">
          <div className="mx-auto w-full max-w-[1360px] animate-fade-up">{children}</div>
        </main>
      </div>
    </div>
  );
}
