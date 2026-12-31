'use client';

import * as React from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { CheckIcon } from 'lucide-react';

import { cn } from '@repo/ui/lib';

function Checkbox({
  className,
  brand = false,
  onKeyDown,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root> & { brand?: boolean }) {
  // Radix checkbox only responds to Space. Add Enter key support.
  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const current = (e.currentTarget as HTMLButtonElement).dataset.state === 'checked';
        onCheckedChange?.(!current);
      }
      onKeyDown?.(e);
    },
    [onCheckedChange, onKeyDown],
  );

  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      onKeyDown={handleKeyDown}
      onCheckedChange={onCheckedChange}
      className={cn(
        'peer bg-input size-4 shrink-0 rounded-sm border shadow-xs transition-all duration-200 outline-none focus-visible:ring-[3px] focus-visible:focus-line-contrast disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-destructive/20 aria-invalid:border-destructive',
        brand
          ? 'border-brand/50 data-[state=checked]:bg-brand data-[state=checked]:text-brand-foreground data-[state=checked]:border-brand focus-visible:border-brand focus-visible:ring-brand/50'
          : 'border-border-3 data-[state=checked]:bg-contrast data-[state=checked]:text-background data-[state=checked]:border-contrast focus-visible:border-ring focus-visible:ring-ring-glow',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        forceMount
        className="grid place-content-center text-current transition-all duration-200 opacity-0 scale-50 data-[state=checked]:opacity-100 data-[state=checked]:scale-100"
      >
        <CheckIcon className="size-3.5" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
