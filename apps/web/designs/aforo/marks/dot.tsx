import type { Reading } from '@/designs/aforo/reading';

interface DotProps {
  reading: Reading;
}

// Solid for what was read, hollow and dashed for what is calculated. The words go beside it, always.
export function Dot({ reading }: DotProps) {
  return <i aria-hidden className="af-dot" data-reading={reading} />;
}
