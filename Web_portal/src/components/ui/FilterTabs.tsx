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

export default function FilterTabs<T extends string>({
  options,
  value,
  onChange,
  label = 'Filter',
  className = '',
}: FilterTabsProps<T>) {
  return (
    <div role="group" aria-label={label} className={`segmented ${className}`}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`segmented-item ${active ? 'segmented-item-active' : ''}`}
          >
            {option.label}
            {typeof option.count === 'number' && (
              <span
                className={`rounded px-1 text-[10px] tabular-nums ${
                  active ? 'bg-white/10 text-ink' : 'text-ink-subtle'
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
