'use client';

import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';

import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';

interface RowActionButtonBaseProps {
  icon: LucideIcon;
  /*
   * The action's name, translated, and the button's ACCESSIBLE NAME as well as its tooltip.
   *
   * There is deliberately no second label prop. There was one until the a11y sweep, holding a
   * hardcoded English copy of this same string, and thirteen of the fifty-five had silently drifted
   * from the tooltip beside them ("Revoke invite" against a tooltip reading "Cancel invite") — a
   * second string for one concept, reviewed half as often and translated not at all.
   */
  tooltip: string;
  // Waiting on its own press, which refuses another and keeps the focus.
  pending?: boolean;
  // destructive: muted icon turning red on hover (delete). muted: muted icon turning to
  // the foreground color on hover (archive). default: plain ghost (edit / unarchive).
  variant?: 'default' | 'destructive' | 'muted';
  // Box and icon size, defaulting to a top-level table row's. Override to match a denser sub-table.
  className?: string;
  iconClassName?: string;
  /*
   * E2E target, and the reason it is not the accessible name: that name is translated now, so a spec
   * keyed on it would only pass in whichever locale the run happened to load. One row action per
   * table needs this — the one a spec drives.
   */
  testId?: string;
  // A composite widget's roving tab stop (the snapshots grid): -1 while another cell holds the stop.
  tabIndex?: number;
}

// Either an action (onClick) or pure navigation (href). A row action that only navigates must render
// a real link so it keeps what a link gives the user for free — open in a new tab, copy address,
// middle-click, prefetch — and so a screen reader announces it as a link rather than a button.
type RowActionButtonProps = RowActionButtonBaseProps &
  (
    | { onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; href?: never }
    | { href: string; onClick?: never }
  );

/*
 * Ghost icon button + tooltip used in table row action cells.
 *
 * One that takes another action's place (Unarchive, then Edit) takes a `key` where it is rendered, or the
 * focus stays on it and a second Enter presses an action nobody chose. One whose label changes while it opens
 * the same dialog (Invite, then Resend) takes none: the dialog gives the focus back to it as it closes.
 */
export function RowActionButton(props: RowActionButtonProps) {
  const {
    icon: Icon,
    tooltip,
    pending,
    variant = 'default',
    className,
    iconClassName,
    testId,
    tabIndex,
  } = props;
  const buttonClassName = cn(
    'size-8',
    variant === 'destructive' && 'text-muted-foreground hover:text-destructive',
    variant === 'muted' && 'text-muted-foreground hover:text-foreground',
    className,
  );
  const icon = <Icon className={cn('size-4', iconClassName)} />;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {props.href ? (
          <Button
            variant="ghost"
            size="icon"
            className={buttonClassName}
            aria-label={tooltip}
            data-testid={testId}
            tabIndex={tabIndex}
            asChild
          >
            <Link href={props.href}>{icon}</Link>
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className={buttonClassName}
            onClick={props.onClick}
            pending={pending}
            aria-label={tooltip}
            data-testid={testId}
            tabIndex={tabIndex}
          >
            {icon}
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
