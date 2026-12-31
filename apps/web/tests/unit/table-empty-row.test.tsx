import { act, fireEvent, render, screen } from '@testing-library/react';
import { Wallet } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EmptyState } from '@/components/empty-state';
import { EntityListToolbar } from '@/components/entity-list-toolbar';
import { TableEmptyRow } from '@/components/table-empty-row';
import { DEBOUNCE_MS } from '@/lib/constants/animations';
import type { ListEmptyKind } from '@/lib/list-empty';
import en from '../../translations/en.json';
import es from '../../translations/es.json';

/*
 * The table's empty row: which card each kind shows, that each way out goes where it says, and that the
 * toolbar's search field follows a clear it did not make.
 */

const push = vi.fn();
let query = '';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/things',
  useSearchParams: () => new URLSearchParams(query),
}));

beforeEach(() => {
  push.mockClear();
  query = '';
});

const MESSAGES = { en, es };

function renderRow(kind: ListEmptyKind, locale: 'en' | 'es' = 'en') {
  return render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="UTC">
      <table>
        <tbody>
          <TableEmptyRow
            colSpan={3}
            kind={kind}
            icon={Wallet}
            title="No things yet"
            description="Things show here."
            action={<button type="button">Add a thing</button>}
          />
        </tbody>
      </table>
    </NextIntlClientProvider>,
  );
}

// The params of the only navigation made, as [path, query].
function navigatedTo(): [string, URLSearchParams] {
  expect(push).toHaveBeenCalledTimes(1);
  const [path = '', search = ''] = String(push.mock.calls[0]?.[0]).split('?');
  return [path, new URLSearchParams(search)];
}

describe('TableEmptyRow', () => {
  it('shows the list its own card when there is nothing yet', () => {
    const { container } = renderRow('none');
    expect(screen.getByText('No things yet')).toBeInTheDocument();
    expect(screen.getByText('Things show here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a thing' })).toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it.each(['en', 'es'] as const)('shows the shared card for the other kinds (%s)', (locale) => {
    for (const kind of ['filtered', 'archived', 'pastEnd'] as const) {
      const { container, unmount } = renderRow(kind, locale);
      expect(screen.getByText(MESSAGES[locale].common.listEmpty[kind].title)).toBeInTheDocument();
      expect(screen.queryByText('No things yet')).not.toBeInTheDocument();
      expect(screen.queryByText('Add a thing')).not.toBeInTheDocument();
      expect(container.querySelector('svg')).not.toBeNull();
      unmount();
    }
  });

  it('clears every filter and the page, and keeps the sort and the archived view', () => {
    query =
      'search=zzz&category=a&collection_ids=1&collection_ids=2&payment_method=cash&date_from=x' +
      '&date_to=y&scope=shared&kind=income&page=4&sort_by=name&show_archived=true';
    renderRow('filtered');
    fireEvent.click(screen.getByRole('button', { name: en.common.listEmpty.filtered.action }));
    const [path, params] = navigatedTo();
    expect(path).toBe('/things');
    expect([...params.keys()].sort()).toEqual(['show_archived', 'sort_by']);
  });

  it('goes to the first page and keeps the filters', () => {
    query = 'search=rent&page=99';
    renderRow('pastEnd');
    fireEvent.click(screen.getByRole('button', { name: en.common.listEmpty.pastEnd.action }));
    expect(navigatedTo()[1].toString()).toBe('search=rent');
  });
});

describe('EmptyState', () => {
  it.each(['sm', 'inline'] as const)('needs only an icon and a title (%s)', (size) => {
    const { container } = render(<EmptyState size={size} icon={Wallet} title="Nothing here" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.textContent).toBe('Nothing here');
  });

  it.each(['sm', 'inline'] as const)('shows a description and an action (%s)', (size) => {
    render(
      <EmptyState
        size={size}
        icon={Wallet}
        title="Nothing here"
        description="It shows here."
        action={<button type="button">Add</button>}
      />,
    );
    expect(screen.getByText('It shows here.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });
});

describe("the toolbar's search field", () => {
  function toolbar() {
    return (
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <EntityListToolbar route="/things" resetPage searchPlaceholder="Search things" />
      </NextIntlClientProvider>
    );
  }
  const field = () => screen.getByPlaceholderText<HTMLInputElement>('Search things');
  const settle = () => act(() => vi.advanceTimersByTime(DEBOUNCE_MS + 1));

  beforeEach(() => {
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });

  it('empties when the filters are cleared from elsewhere, without searching again', () => {
    query = 'search=zzz';
    const { rerender } = render(toolbar());
    expect(field().value).toBe('zzz');
    query = '';
    rerender(toolbar());
    settle();
    expect(field().value).toBe('');
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps what the user typed while an earlier search was arriving', () => {
    const { rerender } = render(toolbar());
    fireEvent.change(field(), { target: { value: 're' } });
    settle();
    fireEvent.change(field(), { target: { value: 'rent' } });
    settle();
    expect(String(push.mock.lastCall?.[0])).toContain('search=rent');
    // Both are on their way, and the URL shows the older one first.
    query = 'search=re';
    rerender(toolbar());
    settle();
    expect(field().value).toBe('rent');
    expect(push).toHaveBeenCalledTimes(2);
  });

  it('goes with the filters when the list is blank, and the rest of the row stays', () => {
    const row = (blank: boolean) => (
      <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
        <EntityListToolbar
          route="/things"
          blank={blank}
          searchPlaceholder="Search things"
          showArchivedLabel="Show archived"
          addLabel="Add"
          onAdd={vi.fn()}
          filters={<span>Category</span>}
        />
      </NextIntlClientProvider>
    );
    const { rerender } = render(row(true));
    expect(screen.queryByPlaceholderText('Search things')).not.toBeInTheDocument();
    expect(screen.queryByText('Category')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show archived' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
    rerender(row(false));
    expect(field()).toBeInTheDocument();
    expect(screen.getByText('Category')).toBeInTheDocument();
  });

  it('does not search on load, so a deep page stays put', () => {
    query = 'search=rent&page=3';
    render(toolbar());
    settle();
    expect(push).not.toHaveBeenCalled();
  });
});
