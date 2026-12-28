'use client';

import * as React from 'react';
import * as SeparatorPrimitive from '@radix-ui/react-separator';

import { cn } from '@repo/ui/lib';

function Separator({
  className,
  orientation = 'horizontal',
  decorative = true,
  brand = false,
  ...props
}: React.ComponentProps<typeof SeparatorPrimitive.Root> & { brand?: boolean }) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn(
        'shrink-0 data-[orientation=horizontal]:h-px data-[orientation=horizontal]:w-full data-[orientation=vertical]:h-full data-[orientation=vertical]:w-px',
        brand ? 'bg-brand/50' : 'bg-border',
        className,
      )}
      {...props}
    />
  );
}

export { Separator };
