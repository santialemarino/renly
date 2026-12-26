import type { PageHeaderSlotProps } from '@/designs/types';

export function PageHeader({ title, subtitle, trailing }: PageHeaderSlotProps) {
  return (
    <header className="tz-page-header">
      <div className="tz-page-title">
        <h1>{title}</h1>
        {trailing}
      </div>
      <h2>{subtitle}</h2>
    </header>
  );
}
