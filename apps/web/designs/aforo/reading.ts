import type { ProvenanceSummary } from '@/designs/provenance';

/*
 * What a figure may say about itself: `read` when every balance in it was compared with the real one,
 * `calculated` when some is not. Null when nothing is on record, and then it says nothing.
 */
export type Reading = 'read' | 'calculated';

export function readingOf(summary: ProvenanceSummary | null): Reading | null {
  if (summary === null) return null;
  if (summary.estimated > 0) return 'calculated';
  return summary.checked > 0 && summary.unknown === 0 ? 'read' : null;
}
