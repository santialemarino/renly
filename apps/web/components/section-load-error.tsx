'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { PagedListLoadError } from '@/components/paged-list-load-error';

interface SectionLoadErrorProps {
  className?: string;
}

/*
 * What a section of a page shows when its own read failed and the rest of the page loaded. The section
 * must not show its empty state then: that would claim there is nothing. Retry reads the page again.
 */
export function SectionLoadError({ className }: SectionLoadErrorProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <PagedListLoadError
      onRetry={() => startTransition(() => router.refresh())}
      isRetrying={isPending}
      className={className}
    />
  );
}
