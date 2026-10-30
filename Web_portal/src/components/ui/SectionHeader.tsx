import type { ReactNode } from 'react';

interface SectionHeaderProps {
  title: string;
  caption?: string;
  action?: ReactNode;
  className?: string;
}

export default function SectionHeader({ title, caption, action, className = '' }: SectionHeaderProps) {
  return (
    <div className={`mb-3.5 flex flex-wrap items-center justify-between gap-3 ${className}`}>
      <div className="flex items-baseline gap-2.5">
        <h2 className="section-title">{title}</h2>
        {caption && <span className="text-xs text-ink-subtle">{caption}</span>}
      </div>
      {action}
    </div>
  );
}
