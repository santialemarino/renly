import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { NoteCard } from '@/app/(protected)/notes/_components/note-card';
import messages from '../../translations/en.json';

/* What can be done with a note is said in words, and a press never lands on the action that took its place. */

vi.mock('@/components/row-action-button', () => ({ RowActionButton: () => null }));

const COPY = messages.notes.actions;
const card = (doneAt: string | null, onMove = vi.fn()) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <NoteCard
      note={{ id: 1, body: 'milk', doneAt, createdAt: '2026-12-01T00:00:00Z' }}
      onMove={onMove}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
    />
  </NextIntlClientProvider>
);

describe('the action that moves a note', () => {
  it.each([
    ['on the list', null, 'note-done', COPY.done],
    ['done', '2026-12-02T00:00:00Z', 'note-put-back', COPY.putBack],
  ])('says what it does on a note that is %s', (_, doneAt, testId, label) => {
    const onMove = vi.fn();
    render(card(doneAt, onMove));
    const button = screen.getByTestId(testId);
    expect(button).toHaveTextContent(label);
    button.click();
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('is another button once the note has moved, so the focus does not stay on it', () => {
    const view = render(card(null));
    screen.getByTestId('note-done').focus();
    view.rerender(card('2026-12-02T00:00:00Z'));
    expect(screen.getByTestId('note-put-back')).not.toHaveFocus();
  });
});
