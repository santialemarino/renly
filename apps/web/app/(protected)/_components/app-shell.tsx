'use client';

import type { ReactNode } from 'react';

import { SidebarInset } from '@repo/ui/components';
import { AppSidebar } from '@/app/(protected)/_components/sidebar';
import { useAppNavigation } from '@/app/(protected)/_components/use-app-navigation';
import { DesignSlot } from '@/designs/design-slot';
import type { AppShellSlotProps } from '@/designs/types';
import type { SignupMode } from '@/lib/auth-api';

interface AppShellProps extends Pick<
  AppShellSlotProps,
  'currency' | 'notifications' | 'provenance' | 'progress' | 'main'
> {
  currencyCollapsed: boolean;
  isAdmin: boolean;
  signupMode: SignupMode;
  initialExpanded: boolean;
  showDisclosureToggle: boolean;
  // The small-screen top bar.
  mobileBar: ReactNode;
}

// The signed-in app around a page: the sidebar and the main column, or a preview design's own shell.
export function AppShell({
  currency,
  notifications,
  provenance,
  progress,
  main,
  currencyCollapsed,
  isAdmin,
  signupMode,
  initialExpanded,
  showDisclosureToggle,
  mobileBar,
}: AppShellProps) {
  const shell = useAppNavigation({ isAdmin, signupMode, initialExpanded, showDisclosureToggle });

  return (
    <DesignSlot
      name="appShell"
      {...shell}
      currency={currency}
      notifications={notifications}
      provenance={provenance}
      progress={progress}
      main={main}
    >
      <AppSidebar
        {...shell}
        currency={currency}
        notifications={notifications}
        currencyCollapsed={currencyCollapsed}
      />
      {/*
       * `SidebarInset` is a plain column (see its definition) and the page's `<main>` is its only
       * one — it used to be nested inside a second `<main>` that `SidebarInset` rendered itself,
       * which is what `landmark-no-duplicate-main` and `landmark-main-is-top-level` fire on. The
       * mobile header is its SIBLING rather than its child, because a `header` inside `main` maps to
       * generic and would not be a banner at all.
       */}
      <SidebarInset className="min-w-0">
        {progress}
        {mobileBar}
        {main}
      </SidebarInset>
    </DesignSlot>
  );
}
