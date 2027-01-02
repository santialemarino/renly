import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NotesSection } from '@/app/(protected)/notes/_components/notes-section';
import type { Note } from '@/lib/api/notes';
import type { NotesTab } from '@/lib/notes';
import messages from '../../translations/en.json';

/*
 * The heading each day of notes goes under, and where focus goes when a note's delete dialog closes and the
 * note is gone. The rest is in the browser.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/notes',
}));
vi.mock('@/app/(protected)/notes/notes-actions', () => ({}));
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
  motion: {
    div: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    li: ({ children }: { children: ReactNode }) => <li>{children}</li>,
  },
}));
vi.mock('@/app/(protected)/_components/quick-save-trigger', () => ({
  QuickSaveTrigger: () => null,
}));
vi.mock('@/app/(protected)/notes/_components/note-edit-dialog', () => ({
  NoteEditDialog: () => null,
}));
vi.mock('@/app/(protected)/notes/_components/note-card', () => ({
  NoteCard: ({ note, onDelete }: { note: Note; onDelete: () => void }) => (
    <div data-note-id={note.id} tabIndex={-1}>
      <button data-testid={`delete-${note.id}`} onClick={onDelete} />
    </div>
  ),
}));
vi.mock('@/components/segmented-pills', () => ({ SegmentedPills: () => null }));
vi.mock('@/components/table-pagination', () => ({ TablePagination: () => null }));
vi.mock('@/components/empty-state', () => ({ EmptyState: () => null }));
vi.mock('@/components/confirm-dialog', () => ({
  ConfirmDialog: ({
    open,
    onOpenChange,
    onCloseAutoFocus,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCloseAutoFocus?: (event: Event) => void;
  }) => (
    <>
      {open && (
        <div role="dialog">
          <button data-testid="cancel" onClick={() => onOpenChange(false)} />
        </div>
      )}
      {/* The real dialog says it has closed once it is gone. */}
      <button data-testid="closed" onClick={(event) => onCloseAutoFocus?.(event.nativeEvent)} />
    </>
  ),
}));

const note = (
  id: number,
  createdAt = '2026-12-01T00:00:00Z',
  doneAt: string | null = null,
): Note => ({
  id,
  body: `note ${id}`,
  doneAt,
  createdAt,
});

const ZONE = 'America/Argentina/Buenos_Aires';

const page = (notes: Note[], tab: NotesTab = 'list') => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone={ZONE}>
    <NotesSection
      notes={notes}
      total={notes.length}
      pageSize={25}
      tab={tab}
      page={1}
      today="2026-12-31"
      timeZone={ZONE}
    />
  </NextIntlClientProvider>
);

describe('the day headings', () => {
  // Late in the evening of each day in Buenos Aires (UTC-3), and already the next one in UTC.
  const MOMENTS = ['2027-01-01T02:00:00Z', '2026-12-31T02:00:00Z', '2026-12-30T02:00:00Z'];
  const headings = () =>
    screen.getAllByRole('heading', { level: 3 }).map(({ textContent }) => textContent);

  afterEach(() => void vi.useRealTimers());

  it.each(['list', 'done'] as const)(
    'name today and yesterday on the %s tab, and move on at midnight',
    (tab) => {
      vi.useFakeTimers();
      // A minute to midnight in Buenos Aires, and already the next day in UTC.
      vi.setSystemTime(new Date('2027-01-01T02:59:00Z'));
      const notes = MOMENTS.map((moment, id) =>
        tab === 'done' ? note(id, undefined, moment) : note(id, moment),
      );
      render(page(notes, tab));
      expect(headings()).toEqual(['Today', 'Yesterday', 'Dec 29, 2026']);
      expect(screen.getByRole('list', { name: 'Today' })).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(60_000));
      expect(headings()).toEqual(['Yesterday', 'Dec 30, 2026', 'Dec 29, 2026']);
    },
  );
});

it('moves to the note beside one deleted somewhere else while its delete dialog was open', () => {
  const view = render(page([note(1), note(2)]));
  act(() => screen.getByTestId('delete-1').focus());
  fireEvent.click(screen.getByTestId('delete-1'));
  act(() => screen.getByTestId('cancel').focus());
  view.rerender(page([note(2)]));
  fireEvent.click(screen.getByTestId('cancel'));
  expect(document.body).toHaveFocus();
  fireEvent.click(screen.getByTestId('closed'));
  expect(document.querySelector('[data-note-id="2"]')).toHaveFocus();
});
