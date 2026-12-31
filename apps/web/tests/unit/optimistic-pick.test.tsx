import { startTransition, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  NavigationPendingProvider,
  NavigationProgressBar,
} from '@/app/(protected)/_components/navigation-pending';
import { SegmentedPills } from '@/components/segmented-pills';
import { NAVIGATION_PENDING_DELAY_MS } from '@/lib/constants/animations';
import { useSearchParamsNavigation } from '@/lib/hooks/use-search-params-navigation';

/*
 * A segmented filter whose value comes back through the URL, while the page takes its time: the pick
 * shows from the click, and the progress bar still comes past its delay. Both hang on the ORDER inside
 * `usePendingRouter`: feedback begun inside the transition waits for the very page it announces.
 *
 * The router is a stand-in that suspends the transition until the test lands it, as Next does.
 */

const router = vi.hoisted(() => ({ search: '', push: vi.fn() }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/snapshots',
  useSearchParams: () => new URLSearchParams(router.search),
  useRouter: () => ({ push: router.push, replace: router.push }),
}));

const OPTIONS = ['monthly', 'weekly'] as const;

function Filter() {
  const { navigate } = useSearchParamsNavigation('/snapshots');
  const value = router.search.includes('weekly') ? 'weekly' : 'monthly';
  return (
    <SegmentedPills
      value={value}
      options={OPTIONS}
      onChange={(interval, showPick) => navigate({ interval }, showPick)}
      label="interval"
      labelFor={(option) => option}
    />
  );
}

let land: () => Promise<void>;

function Shell() {
  const [, setVersion] = useState(0);
  router.push.mockImplementation((href: string) => {
    startTransition(async () => {
      await new Promise<void>((resolve) => {
        land = async () => resolve();
      });
      router.search = href.split('?')[1] ?? '';
      startTransition(() => setVersion((version) => version + 1));
    });
  });
  return (
    <NavigationPendingProvider>
      <NavigationProgressBar />
      <Filter />
    </NavigationPendingProvider>
  );
}

const pressed = () => screen.getByRole('button', { pressed: true }).textContent;

describe('a segmented filter while its page loads', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    router.search = '';
  });
  afterEach(() => vi.useRealTimers());

  it('shows the pick from the click and the progress bar past its delay, until it lands', async () => {
    render(<Shell />);
    expect(pressed()).toBe('monthly');

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'weekly' })));
    expect(pressed()).toBe('weekly');
    expect(screen.queryByTestId('navigation-pending-bar')).toBeNull();

    await act(async () => vi.advanceTimersByTime(NAVIGATION_PENDING_DELAY_MS));
    expect(screen.getByTestId('navigation-pending-bar')).toBeTruthy();
    expect(pressed()).toBe('weekly');

    await act(async () => land());
    expect(screen.queryByTestId('navigation-pending-bar')).toBeNull();
    expect(pressed()).toBe('weekly');
  });
});
