'use client';

import type { DesignSlots } from '@/designs/types';

// A few slots out of the whole contract, so the rest show what a design that leaves one out gets.
export const slots: DesignSlots = {
  wordmark: ({ brandName, size }) => <b data-testid="fixture-wordmark">{`${brandName} ${size}`}</b>,
  pageHeader: ({ title, children }) => (
    <section aria-label={title} data-testid="fixture-header">
      {children}
    </section>
  ),
  tableRowMark: ({ kind, provenance }) =>
    provenance.status === 'checked' ? (
      <i data-testid="fixture-mark">{`${kind} ${provenance.asOf}`}</i>
    ) : null,
  reconcileMoment: ({ before, after, difference, asOf, onDone }) => (
    <button type="button" data-testid="fixture-moment" onClick={onDone}>
      {[asOf, before, after, difference].join(' ')}
    </button>
  ),
};
