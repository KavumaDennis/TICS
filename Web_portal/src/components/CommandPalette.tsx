import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, CornerDownLeft, LogOut, Search, UserCog } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { ALL_NAV_ITEMS, isActivePath } from './navigation';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { logout } = useAuthStore();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const pages = ALL_NAV_ITEMS.filter((item) => {
      if (!needle) return true;
      return (
        item.label.toLowerCase().includes(needle) ||
        item.description.toLowerCase().includes(needle) ||
        item.path.includes(needle)
      );
    }).map((item) => ({
      id: `page:${item.path}`,
      label: item.label,
      hint: item.description,
      icon: item.icon,
      action: () => navigate(item.path),
    }));

    const actions = [
      {
        id: 'action:profile',
        label: 'Open operator profile',
        hint: 'Update your lodge details and contact information',
        icon: UserCog,
        action: () => navigate('/profile'),
      },
      {
        id: 'action:signout',
        label: 'Sign out',
        hint: 'End this operator session',
        icon: LogOut,
        action: async () => {
          await logout();
          navigate('/login');
        },
      },
    ].filter((action) => {
      if (!needle) return true;
      return action.label.toLowerCase().includes(needle) || action.hint.toLowerCase().includes(needle);
    });

    return [...pages, ...actions];
  }, [query, navigate, logout]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = requestAnimationFrame(() => inputRef.current?.focus());

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!open) return null;

  const run = (index: number) => {
    const result = results[index];
    if (!result) return;
    onClose();
    void Promise.resolve(result.action()).catch(() => undefined);
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % Math.max(results.length, 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => (current - 1 + results.length) % Math.max(results.length, 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(activeIndex);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      const nodes = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || nodes.length === 0) return;
      const current = Array.from(nodes).indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey ? current - 1 : current + 1;
      nodes[(next + nodes.length) % nodes.length].focus();
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-navy-950/70 p-4 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-lg overflow-hidden rounded-3xl border border-brand-500/35 bg-navy-800 shadow-float animate-scale-in"
      >
        <div className="flex items-center gap-2.5 border-b border-brand-500/20 px-4">
          <Search className="h-4 w-4 shrink-0 text-brand-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search pages and actions…"
            aria-label="Search pages and actions"
            className="h-12 w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-subtle"
          />
          <span className="kbd hidden sm:inline-flex">Esc</span>
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
          {results.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-ink-subtle">No matches for “{query}”.</p>
          ) : (
            results.map((result, index) => {
              const Icon = result.icon;
              const active = index === activeIndex;
              return (
                <button
                  key={result.id}
                  type="button"
                  data-index={index}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => run(index)}
                  className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                    active ? 'border-brand-500/30 bg-brand-600/25' : 'border-transparent'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${
                      active ? 'border-brand-400/40 bg-brand-600/30 text-brand-300' : 'border-brand-500/20 bg-white/[0.04] text-ink-subtle'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-sharetech text-sm text-ink">
                      {result.label}
                      {result.id.startsWith('page:') && isActivePath(location.pathname, result.id.slice(5)) && (
                        <span className="ml-2 text-2xs font-normal text-brand-300">Current</span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-ink-subtle">{result.hint}</span>
                  </span>
                  <ArrowRight
                    className={`h-4 w-4 shrink-0 ${active ? 'text-brand-300' : 'text-transparent'}`}
                  />
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-brand-500/20 bg-navy-900/60 px-4 py-2 text-2xs text-ink-subtle">
          <span className="flex items-center gap-1.5">
            <CornerDownLeft className="h-3 w-3" /> to open
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span>
            to move
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
