import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';

import { cn } from '@repo/ui/lib';

const buttonVariants = cva(
  "focus-visible:border-ring focus-visible:ring-ring-glow aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/30 rounded-lg border border-transparent bg-clip-padding text-sm font-medium focus-visible:ring-3 focus-visible:focus-line-contrast [&_svg:not([class*='size-'])]:size-4 group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all outline-none select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground [a]:hover:bg-primary/80',
        outline:
          'border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        ghost:
          'hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
        destructive:
          // The danger solid (red-600) carries white text at 4.8:1 (red-500 was 3.8:1, below a label's 4.5:1);
          // hover and press step darker from there.
          'bg-danger-solid text-white hover:bg-danger-solid-hover active:bg-danger-solid-active focus-visible:ring-danger/50 focus-visible:border-danger/40 border-transparent',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default:
          'h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3',
        icon: 'size-8',
        'icon-xs':
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        'icon-sm':
          'size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg',
        'icon-lg': 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

/*
 * What `pending` lays over a button's own handlers. Only ever for a button given `pending`, as a link button
 * in a server component can carry no handlers.
 */
function pendingProps(
  pending: boolean,
  { onKeyDown }: React.ComponentProps<'button'>,
): React.ComponentProps<'button'> {
  return {
    // A held Enter presses again and again, so it would send each refused save straight back.
    onKeyDown: (event) => {
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
      onKeyDown?.(event);
    },
    // The press goes nowhere, as on a disabled button: Enter in a field presses its form's button too. Caught
    // on the way down, so that with `asChild` the child's own handler hears nothing either.
    ...(pending && {
      'aria-disabled': true,
      'aria-busy': true,
      onClickCapture: (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
    }),
  };
}

/*
 * `pending` is for a button waiting on its own press (Save while the form submits). It looks and answers
 * like `disabled`, and a press, Enter on it or Enter in a field of its form submits nothing, but it keeps
 * the keyboard focus, which the browser takes away from a disabled button: a refused save leaves the person
 * on Save, ready to try again. Use `disabled` for a button that can't be pressed yet.
 */
function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  brand = false,
  pending,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    brand?: boolean;
    pending?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(
        buttonVariants({ variant, size }),
        brand &&
          // [a]:hover:bg-brand-hover mirrors the default variant's [a]:hover: rule so twMerge drops
          // default's [a]:hover:bg-primary/80 — otherwise that anchor-scoped greyish hover wins on
          // <Button asChild brand> link-buttons and they hover grey instead of the brand's hover.
          'bg-brand text-brand-foreground hover:bg-brand-hover [a]:hover:bg-brand-hover hover:text-brand-foreground focus-visible:ring-brand/50 focus-visible:border-brand/40 border-transparent',
        // The same two as the base's `disabled:`.
        pending && 'pointer-events-none opacity-50',
        className,
      )}
      {...props}
      {...(pending !== undefined && pendingProps(pending, props))}
    />
  );
}

export { Button, buttonVariants };
