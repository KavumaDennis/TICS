import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface FilterOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface FilterTabsProps<T extends string> {
  options: FilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label?: string;
  className?: string;
}

/**
 * Animated segmented filter control with a gliding spring indicator pill
 * (Video 1 tab pills + Video 2 gliding Monthly/Yearly switch).
 */
export default function FilterTabs<T extends string>({
  options,
  value,
  onChange,
  label = 'Filter',
  className = '',
}: FilterTabsProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const measure = useCallback(() => {
    const container = containerRef.current;
    const activeEl = buttonRefs.current[value];
    if (!container || !activeEl) return;
    const next = {
      left: activeEl.offsetLeft,
      top: activeEl.offsetTop,
      width: activeEl.offsetWidth,
      height: activeEl.offsetHeight,
    };
    setIndicator((prev) =>
      prev &&
      prev.left === next.left &&
      prev.top === next.top &&
      prev.width === next.width &&
      prev.height === next.height
        ? prev
        : next,
    );
  }, [value]);

  // Stable primitive signature so inline `options={...}` arrays from callers
  // never trigger redundant synchronous layout measurements or render loops.
  const optionsKey = options
    .map((o) => `${o.value}:${o.label}:${o.count ?? ''}`)
    .join('|');

  useLayoutEffect(() => {
    measure();
  }, [measure, optionsKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const observer = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measure);
    });
    observer.observe(container);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [measure]);

  return (
    <div ref={containerRef} role="group" aria-label={label} className={`segmented ${className}`}>
      {indicator && (
        <span
          aria-hidden="true"
          style={{
            transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
            width: `${indicator.width}px`,
            height: `${indicator.height}px`,
            transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="pointer-events-none absolute left-0 top-0 z-0  border border-brand-500/45 bg-brand-600/35 transition-[transform,width,height] duration-300"
        />
      )}
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[option.value] = el;
            }}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`segmented-item ${active ? 'segmented-item-active' : ''}`}
          >
            <span>{option.label}</span>
            {typeof option.count === 'number' && (
              <span
                className={`rounded-full px-1.5 py-0.5 font-data text-[10px] leading-none transition-colors duration-200 ${
                  active ? 'bg-brand-500/30 text-white' : 'bg-white/[0.06] text-ink-subtle'
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
