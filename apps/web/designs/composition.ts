import type { CompositionSegment } from '@/designs/types';

export const isDebt = ({ kind, value }: CompositionSegment) => kind === 'liabilities' || value < 0;

/*
 * What a composition leads with: the part drawn largest, held or owed. Of two alike, the one held.
 * `sentence` is how it may be said: a debt is never named as something the money is in.
 */
export function compositionLead(segments: [CompositionSegment, ...CompositionSegment[]]) {
  const size = ({ value }: CompositionSegment) => Math.abs(value);
  const segment = segments.reduce((largest, other) => {
    const isLarger = size(other) > size(largest);
    const isHeldAlike = size(other) === size(largest) && isDebt(largest) && !isDebt(other);
    return isLarger || isHeldAlike ? other : largest;
  });
  const isOwed = isDebt(segment);
  const sentence: 'allHeld' | 'allOwed' | 'mostHeld' | 'mostOwed' =
    segments.length === 1 ? (isOwed ? 'allOwed' : 'allHeld') : isOwed ? 'mostOwed' : 'mostHeld';
  return { segment, isOwed, sentence };
}
