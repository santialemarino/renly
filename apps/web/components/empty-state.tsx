import type { LucideIcon } from 'lucide-react';

import { cn } from '@repo/ui/lib';

// How much room the content would have taken: `sm` for a list, a section or a chart, `inline` for a
// single line's worth, such as an expandable panel, a menu or a form row.
export type EmptyStateSize = 'inline' | 'sm';

interface EmptyStateProps {
  size?: EmptyStateSize;
  icon: LucideIcon;
  title: string;
  description?: string;
  // What to do about it, usually a button.
  action?: React.ReactNode;
  className?: string;
}

/*
 * What a place shows when it has nothing to show: always an icon and a title, then a sentence and an
 * action where they help. `sm` stacks and centres them; `inline` puts the icon beside the text.
 *
 * A list whose emptiness can have several causes (nothing yet, a filter, the archived view) picks its
 * card through `ListEmptyState` or `TableEmptyRow` instead of rendering this directly.
 *
 * `whitespace-normal` is explicit because a table cell (@repo/ui TableCell) inherits
 * `whitespace-nowrap`, which would otherwise stop the text from wrapping.
 */
export function EmptyState({
  size = 'sm',
  icon: Icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  if (size === 'inline') {
    return (
      <div
        data-slot="empty-state"
        className={cn(
          'flex flex-wrap items-center justify-center px-4 py-4 gap-x-4 gap-y-3 whitespace-normal',
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-x-3">
          <span className="grid size-8 shrink-0 place-items-center bg-muted rounded-full text-muted-foreground">
            <Icon className="size-4" />
          </span>
          <div className="flex flex-col min-w-0 gap-y-0.5">
            <span className="text-paragraph-xs-medium">{title}</span>
            {description && (
              <span className="max-w-sm text-paragraph-xs text-muted-foreground">
                {description}
              </span>
            )}
          </div>
        </div>
        {action}
      </div>
    );
  }

  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-center justify-center px-6 py-12 gap-y-3 whitespace-normal text-center',
        className,
      )}
    >
      <span className="grid size-12 shrink-0 place-items-center bg-muted rounded-full text-muted-foreground">
        <Icon className="size-6" />
      </span>
      <div className="flex flex-col items-center gap-y-1">
        <span className="text-paragraph-sm-medium">{title}</span>
        {description && (
          <span className="max-w-sm text-paragraph-xs text-muted-foreground">{description}</span>
        )}
      </div>
      {action}
    </div>
  );
}
