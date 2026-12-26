'use client';

import { useRef, useState, type MouseEvent, type ReactNode } from 'react';

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@repo/ui/components';
import { useIsMobile } from '@repo/ui/hooks';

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
  children,
}: ShellMenuProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);

  function close() {
    triggerRef.current?.focus();
    setOpen(false);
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
    'data-testid': testId,
  };

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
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
    <Popover open={open} onOpenChange={setOpen}>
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
