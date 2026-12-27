'use client';

import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { toast } from 'sonner';

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@repo/ui/components';

interface ShellMenuProps {
  // The trigger's accessible name and the panel's title.
  title: string;
  trigger: ReactNode;
  triggerClassName: string;
  side: 'top' | 'bottom';
  // The design's own class for the panel; its title takes the same one with `-title`.
  panelClassName: string;
  testId: string;
  // Whether the page on screen is one of the menu's.
  active: boolean;
  // From which tab rank the bar has room for the page on screen; the bar marks this trigger below it.
  activeRank?: number;
  // Whether a hairline parts it from the tab before it.
  isParted?: boolean;
  // Whether it opens as a sheet; each design says where its phone layouts end.
  isPhone: boolean;
  // `close` puts the keyboard back on the trigger, so a dialog opened from a row returns there.
  children: (close: () => void) => ReactNode;
}

/*
 * A list of destinations behind a button: a sheet from the bottom edge on a phone, a panel beside the
 * button above that. Choosing a destination closes it at once, before the page arrives.
 */
export function ShellMenu({
  title,
  trigger,
  triggerClassName,
  side,
  panelClassName,
  testId,
  active,
  activeRank,
  isParted,
  isPhone,
  children,
}: ShellMenuProps) {
  const [open, setOpen] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);

  function close() {
    triggerRef.current?.focus();
    setOpen(false);
  }

  // A message at the bottom edge would stand over the panel that opens there.
  function handleOpenChange(next: boolean) {
    if (next) toast.dismiss();
    setOpen(next);
  }

  function handleClick(event: MouseEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest('a[href]')) setOpen(false);
  }

  const triggerProps = {
    ref: triggerRef,
    'aria-label': title,
    className: triggerClassName,
    'data-active': active || undefined,
    'data-rank': activeRank,
    'data-elsewhere': (activeRank ?? 1) > 1 || undefined,
    'data-parted': isParted || undefined,
    'data-testid': testId,
  };

  if (isPhone) {
    return (
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetTrigger {...triggerProps}>{trigger}</SheetTrigger>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          data-testid={`${testId}-panel`}
          className={panelClassName}
          onClick={handleClick}
        >
          <SheetTitle className={`${panelClassName}-title`}>{title}</SheetTitle>
          {children(close)}
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger {...triggerProps}>{trigger}</PopoverTrigger>
      <PopoverContent
        side={side}
        align="end"
        sideOffset={10}
        collisionPadding={16}
        data-testid={`${testId}-panel`}
        className={panelClassName}
        onClick={handleClick}
      >
        {children(close)}
      </PopoverContent>
    </Popover>
  );
}
