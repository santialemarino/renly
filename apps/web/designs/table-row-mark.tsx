'use client';

import { useHasDesignSlot } from '@/designs/design-context';
import { DesignSlot } from '@/designs/design-slot';
import type { Provenance } from '@/designs/provenance';
import type { TableRowMarkSlotProps } from '@/designs/types';

interface TableRowMarkProps {
  kind: TableRowMarkSlotProps['kind'];
  // Called only when a design draws the mark, so today's tables work nothing out.
  getProvenance: () => Provenance;
}

export function TableRowMark({ kind, getProvenance }: TableRowMarkProps) {
  const isDrawn = useHasDesignSlot('tableRowMark');
  if (!isDrawn) return null;
  return <DesignSlot name="tableRowMark" kind={kind} provenance={getProvenance()} />;
}
