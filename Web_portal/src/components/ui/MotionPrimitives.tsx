import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, X, type LucideIcon } from 'lucide-react';

/* ── 1. AnimatedNumber (Rolling / smooth interpolated instrument readout) ── */

interface AnimatedNumberProps {
  value: number;
  durationMs?: number;
  suffix?: string;
  prefix?: string;
  className?: string;
}

export function AnimatedNumber({
  value,
  durationMs = 520,
  suffix = '',
  prefix = '',
  className = '',
}: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);
  const fromRef = useRef(value);

  useEffect(() => {
    const startVal = fromRef.current;
    const delta = value - startVal;
    if (delta === 0) {
      setDisplay(value);
      return;
    }

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }

    let raf = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      // ease-out-quint
      const eased = 1 - Math.pow(1 - t, 5);
      const next = Math.round(startVal + delta * eased);
      setDisplay(next);
      if (t < 1) {
        raf = requestAnimationFrame(step);
      } else {
        fromRef.current = value;
        setDisplay(value);
      }
    };

    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      fromRef.current = value;
    };
  }, [value, durationMs]);

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {display}
      {suffix}
    </span>
  );
}

/* ── 2. SegmentedMeter (Video 1 CLOCK RISK + Video 2 StorageMeter) ───────── */

export interface MeterSegment {
  id: string;
  label: string;
  count: number;
  color: string; // Tailwind bg class e.g. 'bg-danger-400'
  dotColor?: string;
  onClick?: () => void;
}

interface SegmentedMeterProps {
  eyebrow: string;
  headline: ReactNode;
  segments: MeterSegment[];
  actionLabel?: string;
  onAction?: () => void;
  activeSegmentId?: string | null;
  className?: string;
}

export function SegmentedMeter({
  eyebrow,
  headline,
  segments,
  actionLabel,
  onAction,
  activeSegmentId = null,
  className = '',
}: SegmentedMeterProps) {
  const [mounted, setMounted] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const total = segments.reduce((sum, seg) => sum + Math.max(0, seg.count), 0);
  const focusedId = hoveredId ?? activeSegmentId;

  return (
    <div
      className={`card overflow-hidden border-brand-500/25 bg-[rgba(30,86,205,0.14)] px-4 py-3.5 sm:px-5 ${className}`}
    >
      {/* Animated multi-segment hairline progress bar */}
      <div
        className="flex h-[5px] w-full overflow-hidden rounded-full bg-white/[0.06] gap-[2px]"
        role="img"
        aria-label={`${eyebrow} distribution`}
      >
        {total === 0 ? (
          <div className="h-full w-full rounded-full bg-white/[0.06]" />
        ) : (
          segments.map((seg) => {
            if (seg.count <= 0) return null;
            const pct = Math.max(2.5, (seg.count / total) * 100);
            const dimmed = focusedId && focusedId !== seg.id;
            return (
              <button
                key={seg.id}
                type="button"
                onClick={seg.onClick}
                onMouseEnter={() => setHoveredId(seg.id)}
                onMouseLeave={() => setHoveredId(null)}
                title={`${seg.label}: ${seg.count}`}
                style={{
                  width: mounted ? `${pct}%` : '0%',
                  transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                }}
                className={`h-full rounded-full transition-[width,opacity,transform] duration-700 ${seg.color} ${
                  dimmed ? 'opacity-25' : 'opacity-100'
                } ${seg.onClick ? 'cursor-pointer' : 'cursor-default'}`}
              />
            );
          })
        )}
      </div>

      {/* Headline + Interactive Legend Chips + Right Action */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-brand-400" />
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-subtle">
              {eyebrow}
            </span>
          </div>
          <span className="text-[13px] font-medium text-ink">{headline}</span>

          <div className="flex flex-wrap items-center gap-1.5">
            {segments.map((seg) => {
              const isFocused = focusedId === seg.id;
              const isDimmed = focusedId && !isFocused;
              const Comp = seg.onClick ? 'button' : 'span';
              return (
                <Comp
                  key={seg.id}
                  {...(seg.onClick ? { type: 'button' as const, onClick: seg.onClick } : {})}
                  onMouseEnter={() => setHoveredId(seg.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-[background-color,border-color,opacity,transform] duration-150 ${
                    isFocused
                      ? 'border-brand-400/50 bg-brand-600/30 text-white'
                      : 'border-brand-500/20 bg-white/[0.04] text-ink-muted hover:border-brand-400/40 hover:bg-brand-600/20 hover:text-ink'
                  } ${isDimmed ? 'opacity-45' : 'opacity-100'} ${seg.onClick ? 'cursor-pointer active:scale-95' : ''}`}
                >
                  <span className={`h-2 w-2 rounded-full ${seg.dotColor ?? seg.color}`} />
                  <span>{seg.label}</span>
                  <AnimatedNumber value={seg.count} className="font-data text-[11px] text-ink" />
                </Comp>
              );
            })}
          </div>
        </div>

        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="group inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-brand-300 transition-[background-color,color] duration-150 hover:bg-brand-500/10 hover:text-brand-200 active:scale-95"
          >
            {actionLabel}
            <ChevronRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/* ── 3. SpringSwitch (Video 2 FocusMode tactile toggle) ─────────────────── */

interface SpringSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  activeLabel?: string;
  className?: string;
}

export function SpringSwitch({
  checked,
  onChange,
  label,
  activeLabel,
  className = '',
}: SpringSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`inline-flex items-center gap-2.5 border px-3 py-1.5 font-sharetech text-xs transition-[border-color,background-color,transform] duration-200 ease-out-quint active:scale-[0.97] ${
        checked
          ? 'border-success-500/40 bg-success-500/20 text-white'
          : 'border-brand-500/30 bg-white/[0.05] text-ink-muted hover:border-brand-400/50 hover:text-ink'
      } ${className}`}
    >
      <span
        className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
          checked ? 'bg-success-500' : 'bg-white/15'
        }`}
      >
        <span
          className={`h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-transform duration-200 ease-spring ${
            checked ? 'translate-x-[14px]' : 'translate-x-0'
          }`}
        />
      </span>
      <span className="whitespace-nowrap">{checked && activeLabel ? activeLabel : label}</span>
    </button>
  );
}

/* ── 4. FloatingActionDock (Video 1 bottom frosted selection toolbar) ────── */

export interface DockAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  tone?: 'default' | 'primary' | 'danger';
}

interface FloatingActionDockProps {
  selectedCount: number;
  onClear: () => void;
  actions: DockAction[];
}

export function FloatingActionDock({
  selectedCount,
  onClear,
  actions,
}: FloatingActionDockProps) {
  if (selectedCount <= 0 || typeof document === 'undefined') return null;

  return createPortal(
    <div role="region" aria-label="Bulk actions" className="floating-dock">
      <div className="flex items-center gap-2 pl-2 pr-1">
        <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-brand-500/25 px-1.5 font-data text-[11px] font-semibold text-brand-300">
          {selectedCount}
        </span>
        <span className="whitespace-nowrap text-xs font-medium text-ink">selected</span>
      </div>

      <span className="mx-1 h-4 w-px bg-white/[0.12]" aria-hidden="true" />

      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
        {actions.map((action) => {
          const Icon = action.icon;
          const toneClass =
            action.tone === 'primary'
              ? 'bg-brand-500/20 text-brand-200 border-brand-400/30 hover:bg-brand-500/30'
              : action.tone === 'danger'
                ? 'bg-danger-500/15 text-danger-300 border-danger-400/25 hover:bg-danger-500/25'
                : 'border-transparent text-ink-muted hover:border-white/10 hover:bg-white/[0.07] hover:text-ink';
          return (
            <button
              key={action.id}
              type="button"
              onClick={action.onClick}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-95 ${toneClass}`}
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>{action.label}</span>
            </button>
          );
        })}
      </div>

      <span className="mx-0.5 h-4 w-px bg-white/[0.12]" aria-hidden="true" />

      <button
        type="button"
        onClick={onClear}
        aria-label="Clear selection"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-white/10 hover:text-ink active:scale-90"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>,
    document.body,
  );
}
