import type { ReactNode } from 'react';

import { DesignSlot } from '@/designs/design-slot';
import type { EntryType } from '@/lib/constants/entries';

interface EntryFormLeadProps {
  entryType: EntryType;
  isShared?: boolean;
  controls: ReactNode;
  date: ReactNode;
  currency: ReactNode;
  amount: ReactNode;
  // Only the shared forms pair the category with the amount; the private ones keep it further down.
  category?: ReactNode;
  getAmount: () => string;
  setAmount: (amount: string) => void;
}

/*
 * The top of an entry form: what kind of entry it is, when, how much. The four entry forms hand their
 * fields here so a preview design can put them in another order without a second form existing.
 */
export function EntryFormLead({
  entryType,
  isShared = false,
  controls,
  date,
  currency,
  amount,
  category = null,
  getAmount,
  setAmount,
}: EntryFormLeadProps) {
  return (
    <DesignSlot
      name="quickAddLayout"
      entryType={entryType}
      isShared={isShared}
      controls={controls}
      date={date}
      currency={currency}
      amount={amount}
      category={category}
      getAmount={getAmount}
      setAmount={setAmount}
    >
      {controls}
      {isShared ? (
        <>
          <div className="flex min-w-0 items-start gap-x-3">
            {date}
            {currency}
          </div>
          <div className="flex min-w-0 items-start gap-x-3">
            {amount}
            {category}
          </div>
        </>
      ) : (
        <>
          {date}
          <div className="flex min-w-0 items-start gap-x-3">
            {currency}
            {amount}
          </div>
        </>
      )}
    </DesignSlot>
  );
}
