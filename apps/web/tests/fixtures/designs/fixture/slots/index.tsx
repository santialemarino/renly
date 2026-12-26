import type { DesignSlots } from '@/designs/types';

// Two slots out of the whole contract, so the rest show what a design that leaves one out gets.
export const slots: DesignSlots = {
  wordmark: ({ brandName, size }) => <b data-testid="fixture-wordmark">{`${brandName} ${size}`}</b>,
  pageHeader: ({ title, children }) => (
    <section aria-label={title} data-testid="fixture-header">
      {children}
    </section>
  ),
};
