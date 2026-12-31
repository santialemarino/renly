'use client';

import { Check } from 'lucide-react';

import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';

interface TaskTickProps {
  ticked: boolean;
  // Drawn at once instead of fading in, for a press whose row is already leaving.
  instant: boolean;
  // What pressing it does: its accessible name and its tooltip.
  label: string;
  onClick: () => void;
}

/*
 * The round tick at the start of a task. 44px on a phone, taken out of the card's own padding, so it is
 * easy to hit and the card is no taller for it.
 */
export function TaskTick({ ticked, instant, label, onClick }: TaskTickProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClick}
          aria-label={label}
          data-testid="task-tick"
          className="group/tick size-11 md:size-8 -my-3 md:-my-1.5 -mx-3 md:-mx-1.5 rounded-full hover:bg-transparent active:bg-transparent"
        >
          <span
            className={cn(
              'grid size-5.5 md:size-5 place-items-center border-2 rounded-full transition-colors duration-200 group-active/tick:border-brand group-active/tick:bg-brand',
              instant && 'transition-none',
              ticked
                ? 'bg-brand border-brand group-hover/tick:bg-brand-hover group-hover/tick:border-brand-hover'
                : 'border-ring group-hover/tick:border-brand group-hover/tick:bg-brand-subtle',
            )}
          >
            <Check
              strokeWidth={3}
              className={cn(
                'size-3.5 md:size-3 transition-[opacity,color] duration-200 group-focus-visible/tick:animate-focus-bump group-active/tick:text-brand-foreground group-active/tick:opacity-100',
                instant && 'transition-none',
                ticked
                  ? 'text-brand-foreground'
                  : 'text-brand opacity-0 group-hover/tick:opacity-100',
              )}
            />
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
