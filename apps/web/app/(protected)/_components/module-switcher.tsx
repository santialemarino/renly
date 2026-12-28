'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Popover, PopoverContent, PopoverTrigger, SidebarMenuButton } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { NAV_ITEM_STYLES } from '@/app/(protected)/_components/nav-item-styles';
import { TruncatingTooltip } from '@/components/truncating-tooltip';
import type { AppModule } from '@/config/modules';

interface ModuleSwitcherProps {
  modules: readonly AppModule[];
  current: AppModule;
}

/*
 * Names the module being used and links to the others' home pages. The sidebar renders it only for a
 * person with two modules or more. A link inside it closes the mobile sheet like any other: its click
 * bubbles through the portal to the sidebar's delegated handler.
 */
export function ModuleSwitcher({ modules, current }: ModuleSwitcherProps) {
  const t = useTranslations('sidebar.modules');
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <SidebarMenuButton
          size="lg"
          aria-label={t('switch', { module: t(`names.${current.key}`) })}
          data-testid="module-switcher"
          className={cn(
            '[&_svg]:size-5 inset-ring inset-ring-sidebar-border data-[state=open]:bg-sidebar-hover text-paragraph-medium',
            NAV_ITEM_STYLES,
          )}
        >
          <current.icon />
          <TruncatingTooltip text={t(`names.${current.key}`)} side="right" />
          <ChevronsUpDown className="ml-auto size-4!" />
        </SidebarMenuButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-2">
        <ul className="flex flex-col gap-y-1">
          {modules.map(({ key, icon: Icon, menu }) => (
            <li key={key}>
              <SidebarMenuButton
                asChild
                className={cn('text-paragraph-sm-medium', NAV_ITEM_STYLES)}
              >
                <Link
                  href={menu.home.href}
                  aria-current={key === current.key ? 'true' : undefined}
                  onClick={() => setOpen(false)}
                >
                  <Icon />
                  <TruncatingTooltip text={t(`names.${key}`)} side="right" />
                  {key === current.key && <Check className="ml-auto" />}
                </Link>
              </SidebarMenuButton>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
