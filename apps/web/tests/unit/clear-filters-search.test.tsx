import { act, fireEvent, render, screen } from '@testing-library/react';
import { SearchX } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { EntityListToolbar } from '@/components/entity-list-toolbar';
import { ListEmptyState } from '@/components/list-empty-state';
import en from '../../translations/en.json';

// "Clear filters" pressed right after typing also drops the word, which is not in the URL yet.

const push = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/investments',
  useSearchParams: () => new URLSearchParams('category=stocks'),
}));

beforeEach(() => {
  vi.useFakeTimers();
  push.mockClear();
});
afterEach(() => vi.useRealTimers());

it('empties the field and never searches for the word', () => {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <EntityListToolbar route="/investments" searchPlaceholder="Search" />
      <ListEmptyState kind="filtered" icon={SearchX} title="None" />
    </NextIntlClientProvider>,
  );
  const field = screen.getByPlaceholderText('Search');
  fireEvent.change(field, { target: { value: 'gold' } });
  fireEvent.click(screen.getByTestId('list-empty-clear-filters'));
  act(() => vi.advanceTimersByTime(2000));
  expect(field).toHaveValue('');
  expect(push).toHaveBeenCalledTimes(1);
  expect(push.mock.calls[0]![0]).not.toMatch(/category|search/);
});
