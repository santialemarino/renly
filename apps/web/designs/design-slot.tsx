'use client';

import { useContext, type ComponentType, type ReactNode } from 'react';

import { DesignSlotsContext } from '@/designs/design-context';
import type { DesignSlotName, DesignSlotProps } from '@/designs/types';

type DesignSlotElementProps<Name extends DesignSlotName> = {
  name: Name;
  // Today's rendering, returned untouched unless the active design draws this slot.
  children?: ReactNode;
} & DesignSlotProps[Name];

/*
 * A place where a design may draw its own component in place of today's. It adds no element of its own.
 */
export function DesignSlot<Name extends DesignSlotName>({
  name,
  children,
  ...props
}: DesignSlotElementProps<Name>) {
  const Slot = useContext(DesignSlotsContext)?.[name] as
    | ComponentType<Record<string, unknown> & { children?: ReactNode }>
    | undefined;

  if (!Slot) return children;
  return <Slot {...props}>{children}</Slot>;
}
