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
import { useIsPhone } from '@/designs/trazo/slots/use-is-phone';

interface PaperMenuProps {
  // The trigger's accessible name and the panel's title.
  title: string;
  trigger: ReactNode;
  triggerClassName: string;
  side: 'top' | 'bottom';
  testId: string;
  // Whether the page on screen is one of the menu's.
  active: boolean;
  // From which tab rank the bar has room for the page on screen; the bar marks this trigger below it.
  activeRank?: number;
  // Whether a hairline parts it from the tab before it.
  isParted?: boolean;
  // `close` puts the keyboard back on the trigger, so a dialog opened from a row returns there.
  children: (close: () => void) => ReactNode;
}

/*
 * A list of destinations behind a button: a sheet of paper from the bottom edge on a phone, a small one
 * beside the button above that. Choosing a destination closes it at once, before the page arrives.
 */
export function PaperMenu({
  title,
  trigger,
  triggerClassName,
  side,
  testId,
  active,
  activeRank,
  isParted,
  children,
}: PaperMenuProps) {
  const isPhone = useIsPhone();
  const [open, setOpen] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);

  function close() {
    triggerRef.current?.focus();
    setOpen(false);
  }

  // A message at the bottom edge would stand over the paper that opens there.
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
          className="tz-menu"
          onClick={handleClick}
        >
          <SheetTitle className="tz-menu-title">{title}</SheetTitle>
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
        className="tz-menu"
        onClick={handleClick}
      >
        {children(close)}
      </PopoverContent>
    </Popover>
  );
}
