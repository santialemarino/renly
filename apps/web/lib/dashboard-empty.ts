/*
 * Why a dashboard panel has nothing to draw, as four different facts:
 * - `none`: there is nothing yet.
 * - `period`: there is something, but not in the chosen period.
 * - `filtered`: the page is narrowed to an investment, a collection or a category that holds nothing.
 * - `unconverted`: there is something, and no exchange rate to state it in the display currency.
 */
export type DashboardEmptyKind = 'none' | 'period' | 'filtered' | 'unconverted';

interface DashboardEmptyFacts {
  hasPeriod?: boolean;
  isFiltered?: boolean;
  isUnconverted?: boolean;
}

/*
 * Which of the four an empty panel is. A missing rate outranks the rest, because no wider period or
 * filter brings those figures back; a filter outranks the period, because clearing the period alone
 * would still leave the panel empty.
 */
export function resolveDashboardEmptyKind({
  hasPeriod = false,
  isFiltered = false,
  isUnconverted = false,
}: DashboardEmptyFacts): DashboardEmptyKind {
  if (isUnconverted) return 'unconverted';
  if (isFiltered) return 'filtered';
  return hasPeriod ? 'period' : 'none';
}
