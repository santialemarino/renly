'use client';

import { useState } from 'react';
import { Check, X, type LucideIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';

import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@repo/ui/components';
import { CHIP_REMOVE_RING, CLOSE_CONTROL, cn } from '@repo/ui/lib';
import { ComboboxChevron } from '@/components/combobox-chevron';
import { TruncatingTooltip } from '@/components/truncating-tooltip';
import { ANIMATION_DEFAULT, ANIMATION_FAST } from '@/lib/constants/animations';

export interface ComboboxItem {
  id: number;
  label: string;
}

interface ComboboxMultiSelectProps {
  items: ComboboxItem[];
  selectedIds: number[];
  onToggle: (id: number) => void;
  placeholder: string;
  searchPlaceholder: string;
  // What a search that matches nothing says.
  emptyMessage?: string;
  // What the list says when it has no items at all, which no search caused.
  emptyList?: { icon: LucideIcon; text: string };
  icon?: React.ReactNode;
  showChips?: boolean;
  surface?: boolean;
  className?: string;
}

export function ComboboxMultiSelect({
  items,
  selectedIds,
  onToggle,
  placeholder,
  searchPlaceholder,
  emptyMessage,
  emptyList,
  icon,
  showChips = false,
  surface = false,
  className,
}: ComboboxMultiSelectProps) {
  const tCommon = useTranslations('common');
  const [open, setOpen] = useState(false);

  const itemMap = new Map(items.map((item) => [item.id, item.label]));

  return (
    <div className={cn('flex flex-col gap-y-2', className)}>
      {showChips && (
        <AnimatePresence initial={false}>
          {selectedIds.length > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: ANIMATION_DEFAULT }}
              // Room for a chip's focus glow inside the clip: 4px a side, given back by the margin.
              style={{ overflow: 'hidden', margin: -4 }}
            >
              <div className="flex flex-wrap p-1 gap-1.5">
                <AnimatePresence initial={false}>
                  {selectedIds.map((id) => (
                    <motion.span
                      key={id}
                      initial={{ opacity: 0, scale: 0.8 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.8 }}
                      transition={{ duration: ANIMATION_FAST }}
                      className={cn(
                        'inline-flex items-center px-2.5 py-0.5 gap-x-1 bg-muted border border-border rounded-full text-paragraph-xs transition-[border-color,box-shadow]',
                        CHIP_REMOVE_RING,
                      )}
                    >
                      {itemMap.get(id) ?? `#${id}`}
                      {/* An icon-only button, so its name says which chip it removes. */}
                      <button
                        type="button"
                        aria-label={tCommon('combobox.remove', {
                          label: itemMap.get(id) ?? `#${id}`,
                        })}
                        onClick={() => onToggle(id)}
                        data-close-kind="chip"
                        className={CLOSE_CONTROL.chip.button}
                      >
                        <X className={CLOSE_CONTROL.chip.icon} />
                      </button>
                    </motion.span>
                  ))}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className={cn(
              'h-9 w-full justify-between gap-x-2 border-border px-3 shadow-xs',
              'text-paragraph-sm font-normal',
              selectedIds.length > 0 ? 'text-foreground' : 'text-muted-foreground',
              'hover:border-border-3',
              surface ? 'bg-background' : 'bg-input',
            )}
          >
            {/* The label truncates in its own block (`truncate` on the flex row draws no ellipsis), and
                the tooltip gives the whole label back, only when cut. */}
            <span className="flex min-w-0 items-center gap-x-2">
              {icon}
              <TruncatingTooltip text={placeholder} className="block" />
            </span>
            <ComboboxChevron open={open} />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="sm:min-w-78 w-(--radix-popover-trigger-width) p-0"
          align="start"
          sideOffset={8}
        >
          <Command>
            <CommandInput placeholder={searchPlaceholder} />
            <CommandList>
              {emptyList && items.length === 0 ? (
                <CommandEmpty icon={emptyList.icon}>{emptyList.text}</CommandEmpty>
              ) : (
                <CommandEmpty>{emptyMessage ?? tCommon('combobox.empty')}</CommandEmpty>
              )}
              <CommandGroup>
                {items.map((item) => {
                  const isSelected = selectedIds.includes(item.id);
                  return (
                    <CommandItem
                      key={item.id}
                      // Identify by id (unique), search by label — two items with the same name
                      // (e.g. two investments both "Google") must not share one cmdk identity, or
                      // hovering/selecting one highlights both.
                      value={String(item.id)}
                      keywords={[item.label]}
                      onSelect={() => onToggle(item.id)}
                    >
                      <Check
                        className={cn(
                          'size-4 shrink-0 transition-all duration-150',
                          isSelected ? 'scale-100 opacity-100' : 'scale-0 opacity-0',
                        )}
                      />
                      {item.label}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
