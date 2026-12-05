import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuthStore } from '../store/authStore';
import Brand from './ui/Brand';
import CommandPalette from './CommandPalette';
import { NAV_GROUPS, findNavItem, isActivePath } from './navigation';

const SIDEBAR_KEY = 'tics.sidebar.collapsed';

function initialsOf(value: string) {
  return value
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function useSignOut() {
  const navigate = useNavigate();
  const logout = useAuthStore((state) => state.logout);
  return useCallback(async () => {
    await logout();
    navigate('/login');
  }, [logout, navigate]);
}

function LiveClock() {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const dayStr = now
    .toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
    .toUpperCase();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <div
      className="hidden items-center gap-2 border border-brand-500/30 bg-brand-600/20 px-3.5 py-1.5 md:inline-flex"
      aria-label="Live operations clock"
    >
      <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-success-400" />
      <span className="hidden font-sharetech text-[10px] tracking-[0.1em] text-brand-300 xl:inline">
        {dayStr}
      </span>
      <span className="hidden text-brand-400/50 xl:inline">·</span>
      <span className="font-data text-xs text-ink">{timeStr}</span>
    </div>
  );
}

function SidebarNav({ collapsed }: { collapsed: boolean }) {
  const location = useLocation();
  const isAdmin = useAuthStore((state) => state.operator?.role === 'admin');

  return (
    <nav aria-label="Primary" className="flex-1 overflow-y-auto px-2.5 py-3">
      {NAV_GROUPS.map((group, groupIndex) => {
        const visibleItems = group.items.filter((item) => !item.adminOnly || isAdmin);
        if (visibleItems.length === 0) return null;
        return (
          <div key={group.label}>
            {collapsed ? (
              groupIndex > 0 && <div className="mx-2 my-3 h-px bg-white/[0.06]" />
            ) : (
              <p className="nav-group-label">{group.label}</p>
            )}
            <div className="space-y-0.5">
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const active = isActivePath(location.pathname, item.path);
                return (
                  <Link
                    key={item.path}
                    to={item.path}
                    title={collapsed ? item.label : undefined}
                    aria-label={collapsed ? item.label : undefined}
                    aria-current={active ? 'page' : undefined}
                    className={`nav-item ${active ? 'nav-item-active' : ''} ${
                      collapsed ? 'justify-center px-0' : ''
                    }`}
                  >
                    <Icon
                      className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-brand-300' : 'text-ink-subtle'}`}
                      strokeWidth={1.85}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function OperatorPanel({ collapsed, onCollapse }: { collapsed: boolean; onCollapse: () => void }) {
  const operator = useAuthStore((state) => state.operator);
  const signOut = useSignOut();

  const displayName = operator?.lodgeName || operator?.name || 'Operator';
  const initials = initialsOf(displayName);

  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <Link
          to="/profile"
          title={displayName}
          aria-label={`Open profile for ${displayName}`}
          className="flex h-9 w-9 items-center justify-center bg-brand-500/15 text-xs font-semibold text-brand-300 ring-1 ring-inset ring-brand-500/25 transition-colors hover:bg-brand-500/25"
        >
          {initials}
        </Link>
        <button onClick={() => void signOut()} aria-label="Sign out" title="Sign out" className="icon-btn">
          <LogOut className="h-[18px] w-[18px]" strokeWidth={1.85} />
        </button>
        <button onClick={onCollapse} aria-label="Expand sidebar" title="Expand sidebar" className="icon-btn">
          <PanelLeftOpen className="h-[18px] w-[18px]" strokeWidth={1.85} />
        </button>
      </div>
    );
  }

  return (
    <div>
      <Link
        to="/profile"
        className="group flex items-center gap-2.5 border border-brand-500/20 bg-brand-600/15 p-2 transition-colors hover:border-brand-400/40 hover:bg-brand-600/25"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center border border-brand-400/35 bg-brand-600/35 font-sharetech text-xs text-white">
          {initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-sharetech text-[13px] text-ink">{displayName}</span>
          <span className="block truncate text-2xs text-ink-subtle">{operator?.email}</span>
        </span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-brand-300 transition-transform group-hover:translate-x-0.5" />
      </Link>
      <div className="mt-1 flex items-center gap-1">
        <button
          onClick={() => void signOut()}
          className="btn-ghost flex-1 justify-start px-2 text-xs text-ink-muted"
        >
          <LogOut className="h-4 w-4" strokeWidth={1.85} />
          Sign out
        </button>
        <button onClick={onCollapse} aria-label="Collapse sidebar" title="Collapse sidebar" className="icon-btn">
          <PanelLeftClose className="h-[18px] w-[18px]" strokeWidth={1.85} />
        </button>
      </div>
    </div>
  );
}

const MOBILE_TABS = [
  { path: '/dashboard', label: 'Home', icon: LayoutDashboard },
  { path: '/live-map', label: 'Map', icon: Map },
  { path: '/live', label: 'Live', icon: Radio },
  { path: '/travelers', label: 'Travelers', icon: Users },
];

function MobileTabBar({ onMore }: { onMore: () => void }) {
  const location = useLocation();

  return (
    <nav
      aria-label="Primary mobile"
      className="fixed inset-x-2 bottom-2 z-40 rounded-full border border-brand-500/30 bg-navy-800/95 p-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] shadow-float lg:hidden"
    >
      <div className="grid grid-cols-5 gap-1">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = isActivePath(location.pathname, tab.path);
          return (
            <Link
              key={tab.path}
              to={tab.path}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-full border font-sharetech text-[10px] transition-colors ${
                active
                  ? 'border-brand-500/35 bg-brand-600/35 text-white'
                  : 'border-transparent text-ink-subtle hover:text-ink-muted'
              }`}
            >
              <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.1 : 1.8} />
              {tab.label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={onMore}
          className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-full border border-transparent font-sharetech text-[10px] text-ink-subtle transition-colors hover:text-ink-muted"
        >
          <Menu className="h-[19px] w-[19px]" strokeWidth={1.8} />
          More
        </button>
      </div>
    </nav>
  );
}

function MobileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const operator = useAuthStore((state) => state.operator);
  const signOut = useSignOut();
  const location = useLocation();
  const closeRef = useRef<HTMLButtonElement>(null);
  const displayName = operator?.lodgeName || operator?.name || 'Operator';

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <button
        aria-label="Close navigation menu"
        onClick={onClose}
        className="absolute inset-0 h-full w-full bg-navy-950/70 backdrop-blur-sm"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
        className="absolute inset-y-0 right-0 flex w-[320px] max-w-[88vw] flex-col border-l border-brand-500/25 bg-navy-900 shadow-float animate-slide-in-right"
      >
        <div className="flex h-16 items-center justify-between border-b border-brand-500/15 px-4">
          <Brand compact />
          <button ref={closeRef} onClick={onClose} aria-label="Close menu" className="icon-btn">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2.5 py-2">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter(
              (item) => !item.adminOnly || operator?.role === 'admin',
            );
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.label}>
                <p className="nav-group-label">{group.label}</p>
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = isActivePath(location.pathname, item.path);
                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        onClick={onClose}
                        aria-current={active ? 'page' : undefined}
                        className={`nav-item ${active ? 'nav-item-active' : ''}`}
                      >
                        <Icon
                          className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-brand-300' : 'text-ink-subtle'}`}
                          strokeWidth={1.85}
                        />
                        <span className="truncate">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="border-t border-brand-500/15 p-3">
          <Link
            to="/profile"
            onClick={onClose}
            className="flex items-center gap-3 rounded-full border border-brand-500/20 bg-brand-600/15 p-2 transition-colors hover:border-brand-400/40 hover:bg-brand-600/25"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-brand-400/35 bg-brand-600/35 font-sharetech text-xs text-white">
              {initialsOf(displayName)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-sharetech text-sm text-ink">{displayName}</span>
              <span className="block truncate text-xs text-ink-subtle">{operator?.email}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-brand-300" />
          </Link>
          <button
            onClick={() => void signOut()}
            className="btn-ghost mt-1 w-full justify-start text-ink-muted"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.85} />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Layout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_KEY) === '1';
    } catch {
      return false;
    }
  });

  const currentItem = useMemo(() => findNavItem(location.pathname), [location.pathname]);
  const fallbackRouteMeta = useMemo(() => {
    if (location.pathname.startsWith('/assignments/new/')) {
      return { group: 'Operations', label: 'Assign Pickup' };
    }
    return null;
  }, [location.pathname]);
  const currentGroup = useMemo(
    () =>
      NAV_GROUPS.find((group) => group.items.some((item) => item.path === currentItem?.path))?.label ??
      fallbackRouteMeta?.group,
    [currentItem, fallbackRouteMeta]
  );

  const toggleCollapsed = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((current) => !current);
      } else if (event.key === '/' && !typing) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="min-h-screen">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <div className="mx-auto flex min-h-screen w-full max-w-[1728px]">
        <aside
          className={`sticky top-0 hidden h-screen shrink-0 flex-col border border-brand-500/5 bg-[rgba(30,86,205,0.14)] transition-[width] duration-200 lg:flex ${
            collapsed ? 'w-[76px]' : 'w-[264px]'
          }`}
        >
          <div
            className={`flex h-16 shrink-0 items-center border-b border-brand-500/15 ${
              collapsed ? 'justify-center px-2' : 'justify-between px-4'
            }`}
          >
            {collapsed ? <Brand markOnly /> : <Brand />}
          </div>
          <SidebarNav collapsed={collapsed} />
          <div className="p-2.5">
            <OperatorPanel collapsed={collapsed} onCollapse={toggleCollapsed} />
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 bg-navy-900/95">
            <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
              <div className="flex items-center lg:hidden">
                <Brand compact />
              </div>

              <div className="hidden min-w-0 items-center gap-1.5 lg:flex" aria-current="page">
                <span className="font-sharetech text-xs uppercase tracking-[0.08em] text-brand-300/75">{currentGroup ?? 'Operator Console'}</span>
                <ChevronRight className="h-3 w-3 text-brand-400/60" />
                <span className="truncate font-sharetech text-[14px] text-ink">
                  {currentItem?.label ?? fallbackRouteMeta?.label ?? 'Overview'}
                </span>
              </div>

              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPaletteOpen(true)}
                  className="group flex min-h-[36px] items-center gap-2.5 border border-brand-500/35 bg-navy-700/85 px-4 text-xs text-ink-subtle transition-[border-color,background-color,color,transform] duration-150 hover:border-brand-400/60 hover:bg-brand-600/20 hover:text-ink active:scale-[0.98]"
                  aria-label="Search pages and actions"
                >
                  <Search className="h-3.5 w-3.5 text-brand-400 transition-colors group-hover:text-brand-300" />
                  <span className="hidden font-sharetech sm:inline">Search travelers, trips, drivers...</span>
                  <span className="kbd hidden sm:inline-flex">/</span>
                </button>

                <LiveClock />
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  aria-label="Open navigation menu"
                  aria-expanded={drawerOpen}
                  className="icon-btn lg:hidden"
                >
                  <Menu className="h-5 w-5" />
                </button>
              </div>
            </div>
          </header>

          <main
            id="main-content"
            className="flex-1 px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-6"
          >
            <div key={location.pathname} className="mx-auto w-full max-w-[1440px] animate-cascade-in">
              {children}
            </div>
          </main>
        </div>
      </div>

      <MobileTabBar onMore={() => setDrawerOpen(true)} />
      <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
