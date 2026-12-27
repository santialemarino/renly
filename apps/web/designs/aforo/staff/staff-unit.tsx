import { useTranslations } from 'next-intl';

interface StaffUnitProps {
  // What the numbers beside it count in.
  base: number;
  currency: string | null;
}

// Names the thousands or millions a staff is numbered in. Whole amounts need no name.
export function StaffUnit({ base, currency }: StaffUnitProps) {
  const t = useTranslations('designPreview.aforo');
  if (base === 1) return null;

  return (
    <p className="af-staff-unit" data-testid="aforo-staff-unit">
      {t('staffUnit', {
        base: base === 1e6 ? 'millions' : 'thousands',
        currency: currency ?? 'none',
      })}
    </p>
  );
}
