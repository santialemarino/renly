import * as React from 'react';

import { cn } from '@repo/ui/lib';

function Textarea({
  className,
  brand = false,
  ...props
}: React.ComponentProps<'textarea'> & { brand?: boolean }) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'text-foreground placeholder:text-muted-foreground bg-input w-full min-w-0 rounded-lg border p-2 text-paragraph-sm outline-none shadow-xs transition-[color,box-shadow] resize-y disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
        'min-h-[76px]',
        'focus-visible:ring-[3px]',
        brand
          ? 'border-brand/50 focus-visible:border-brand focus-visible:ring-brand/30'
          : 'border-border focus-visible:border-ring focus-visible:ring-ring',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
