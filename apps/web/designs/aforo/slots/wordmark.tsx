'use client';

import Link from 'next/link';

import { Letter } from '@/designs/aforo/marks/letter';
import type { WordmarkSlotProps } from '@/designs/types';

// The name in lower case: its first letter is drawn, the rest is the typeface.
export function Wordmark({ brandName, href, size }: WordmarkSlotProps) {
  const content = (
    <>
      <span className="sr-only">{brandName}</span>
      <span aria-hidden className="af-wordmark-word">
        <Letter isNotched={size === 'lg'} />
        <span>{brandName.slice(1).toLowerCase()}</span>
      </span>
    </>
  );

  if (!href) {
    return (
      <span className="af-wordmark" data-size={size}>
        {content}
      </span>
    );
  }
  return (
    <Link href={href} className="af-wordmark" data-size={size}>
      {content}
    </Link>
  );
}
