import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  eyebrow?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  children?: ReactNode;
}

export default function PageHeader({
  title,
  description,
  eyebrow,
  icon: Icon,
  actions,
  children,
}: PageHeaderProps) {
  return (
    <header>
      <div className="flex flex-col gap-4 border border-brand-500/5 bg-[rgba(30,86,205,0.18)] px-5 py-4 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          {Icon && (
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-brand-500/30 bg-brand-600/35 text-brand-300">
              <Icon className="h-[19px] w-[19px]" />
            </span>
          )}
          <div className="min-w-0">
            {eyebrow && <p className="micro-label mb-1">{eyebrow}</p>}
            <h1 className="page-title truncate">{title}</h1>
            {description && (
              <p className="mt-0.5 max-w-2xl text-sm leading-relaxed text-ink-muted">{description}</p>
            )}
          </div>
        </div>
        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 md:justify-end">{actions}</div>
        )}
      </div>
      {children && <div className="mt-5">{children}</div>}
    </header>
  );
}
