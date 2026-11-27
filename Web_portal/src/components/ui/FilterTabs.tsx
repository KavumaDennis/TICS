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
    setIndicator({
      left: activeEl.offsetLeft,
      top: activeEl.offsetTop,
      width: activeEl.offsetWidth,
      height: activeEl.offsetHeight,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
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
          className="pointer-events-none absolute left-0 top-0 z-0 rounded-full border border-white/[0.12] bg-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_4px_12px_-4px_rgba(0,0,0,0.6)] transition-[transform,width,height] duration-300"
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
                  active ? 'bg-white/15 text-ink' : 'bg-white/[0.04] text-ink-subtle'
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
