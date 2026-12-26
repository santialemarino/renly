'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';

import { WordmarkStroke, type StrokeState } from '@/designs/trazo/marks/wordmark-stroke';
import type { WordmarkSlotProps } from '@/designs/types';

interface WordmarkProps extends WordmarkSlotProps {
  stroke?: StrokeState;
}

// The name over one stroke. Outside the signed-in app the stroke is the brand's: ruled, with its tick.
export function Wordmark({ brandName, href, size, stroke = 'ruled' }: WordmarkProps) {
  const content: ReactNode = (
    <>
      {brandName}
      <WordmarkStroke state={stroke} />
    </>
  );

  if (!href) {
    return (
      <span className="tz-wordmark" data-size={size}>
        {content}
      </span>
    );
  }
  return (
    <Link href={href} className="tz-wordmark" data-size={size}>
      {content}
    </Link>
  );
}

export function WordmarkSlot({ brandName, href, size }: WordmarkSlotProps) {
  return <Wordmark brandName={brandName} href={href} size={size} />;
}
