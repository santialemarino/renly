import { useState, type ComponentProps, type ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { QuickSaveProvider } from '@/app/(protected)/_components/quick-save';
import { useQuickSave } from '@/app/(protected)/_components/quick-save-context';
import { NoteEditDialog } from '@/app/(protected)/notes/_components/note-edit-dialog';
import type { NoteWriteResult } from '@/app/(protected)/notes/notes-actions';
import type { Note } from '@/lib/api/notes';
import messages from '../../translations/en.json';

/*
 * The two places a note is written, the box and the edit dialog: what closing each one does to the text,
 * and the field they share. The real dialog's own ways of closing (Escape, a click outside) are checked in
 * the browser; here they are the one button that asks to close.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// Radix cannot mount in this suite (a second React copy), so the dialog's parts are plain elements.
vi.mock('@repo/ui/components', () => {
  const part = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({
      pending,
      ...props
    }: ComponentProps<'button'> & { brand?: boolean; pending?: boolean }) => (
      <button
        type="button"
        aria-disabled={pending}
        {...Object.fromEntries(Object.entries(props).filter(([name]) => name !== 'brand'))}
      />
    ),
    Dialog: ({
      open,
      onOpenChange,
      children,
    }: {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      children: ReactNode;
    }) =>
      open ? (
        <div role="dialog">
          {children}
          <button type="button" data-testid="close" onClick={() => onOpenChange(false)} />
        </div>
      ) : null,
    DialogContent: part,
    DialogDescription: part,
    DialogFooter: part,
    DialogHeader: part,
    DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
    Label: ({ required, children, ...props }: ComponentProps<'label'> & { required?: boolean }) => (
      <label {...props}>
        {children}
        {required && <span aria-hidden>*</span>}
      </label>
    ),
    Textarea: (props: ComponentProps<'textarea'>) => <textarea {...props} />,
  };
});

const COPY = messages.notes;
const NOTE: Note = {
  id: 7,
  body: 'milk',
  doneAt: null,
  createdAt: '2026-12-01T00:00:00Z',
};

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /^Note/ });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));

function wrap(children: ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {children}
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  toast.success.mockReset();
  toast.error.mockReset();
  localStorage.clear();
});

describe('the edit dialog', () => {
  const save = vi.fn<(id: number, values: { body: string }) => Promise<NoteWriteResult>>();
  beforeEach(() => void save.mockReset().mockResolvedValue('ok'));

  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" data-testid="open" onClick={() => setOpen(true)} />
        <NoteEditDialog open={open} onOpenChange={setOpen} note={NOTE} save={save} />
      </>
    );
  }

  async function openEdit() {
    const view = render(wrap(<Harness />));
    await click(screen.getByTestId('open'));
    return view;
  }

  const question = () =>
    screen
      .queryByRole('heading', { name: COPY.edit.discard.title })
      ?.closest<HTMLElement>('[role="dialog"]') ?? null;
  const editing = () => screen.queryByRole('heading', { name: COPY.edit.title }) !== null;
  const closers = [
    ['close', () => screen.getAllByTestId('close')[0]!],
    ['Cancel', () => screen.getByTestId('note-edit-cancel')],
  ] as const;

  it('starts at the end of the text', async () => {
    await openEdit();
    expect(field()).toHaveFocus();
    expect(field().selectionStart).toBe('milk'.length);
  });

  it.each(closers)('%s closes at once when nothing changed', async (_, closer) => {
    await openEdit();
    type('milk and eggs');
    type('milk');
    await click(closer());
    expect(question()).toBeNull();
    expect(editing()).toBe(false);
  });

  it.each(closers)('%s asks before it drops a changed text', async (_, closer) => {
    await openEdit();
    type('milk and eggs');
    await click(closer());
    await click(within(question()!).getByRole('button', { name: COPY.edit.discard.cancel }));
    expect(question()).toBeNull();
    expect(field()).toHaveValue('milk and eggs');

    await click(closer());
    await click(within(question()!).getByTestId('confirm-dialog-confirm'));
    expect(editing()).toBe(false);
    expect(save).not.toHaveBeenCalled();

    await click(screen.getByTestId('open'));
    expect(field()).toHaveValue('milk');
  });

  it.each([
    ['metaKey', { metaKey: true }],
    ['ctrlKey', { ctrlKey: true }],
  ])('%s + Enter saves, and not again while it is held', async (_, modifier) => {
    await openEdit();
    type('milk and eggs');
    await act(async () => {
      fireEvent.keyDown(field(), { key: 'Enter', ...modifier, repeat: true });
    });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.keyDown(field(), { key: 'Enter', ...modifier });
    });
    await waitFor(() => expect(editing()).toBe(false));
    expect(save.mock.calls).toEqual([[7, { body: 'milk and eggs' }]]);
  });

  it('stays locked, and saves once, when it is submitted again while saving', async () => {
    let answer: (result: NoteWriteResult) => void = () => {};
    save.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await openEdit();
    type('milk and eggs');
    for (let press = 0; press < 2; press += 1) {
      await act(async () => void fireEvent.keyDown(field(), { key: 'Enter', metaKey: true }));
      expect(field()).toHaveAttribute('readonly');
      expect(screen.getByTestId('note-edit-save')).toHaveAttribute('aria-disabled', 'true');
    }
    expect(save).toHaveBeenCalledTimes(1);
    await click(screen.getByTestId('note-edit-cancel'));
    expect(question()).toBeNull();
    await act(async () => answer('ok'));
    expect(editing()).toBe(false);
  });

  it('opened again before the list is read, it holds the text just saved', async () => {
    await openEdit();
    type('milk and eggs');
    await click(screen.getByTestId('note-edit-save'));
    expect(editing()).toBe(false);
    await click(screen.getByTestId('open'));
    expect(field()).toHaveValue('milk and eggs');
  });

  // Saves a changed text and closes the dialog before the answer.
  async function closeWhileSaving() {
    let answer: (result: NoteWriteResult) => void = () => {};
    save.mockReturnValueOnce(new Promise((done) => (answer = done)));
    const view = await openEdit();
    type('milk and eggs');
    await click(screen.getByTestId('note-edit-save'));
    expect(field()).toHaveAttribute('readonly');
    await click(screen.getByTestId('note-edit-cancel'));
    expect(question()).toBeNull();
    expect(editing()).toBe(false);
    return { ...view, answer: (result: NoteWriteResult) => act(async () => answer(result)) };
  }

  it.each([
    ['failed', COPY.edit.error],
    ['gone', COPY.edit.gone],
  ] as const)(
    'closed while saving, it comes back when the save has %s',
    async (result, message) => {
      const { answer } = await closeWhileSaving();
      await answer(result);
      expect(toast.error).toHaveBeenCalledWith(message);
      expect(field()).toHaveValue('milk and eggs');

      // And the text is as safe as before the save.
      await click(screen.getByTestId('note-edit-cancel'));
      await click(within(question()!).getByTestId('confirm-dialog-confirm'));
      await click(screen.getByTestId('open'));
      expect(field()).toHaveValue('milk');
    },
  );

  it('closed while saving, it stays closed when the save goes through', async () => {
    const { answer } = await closeWhileSaving();
    await answer('ok');
    expect(toast.success).toHaveBeenCalledWith(COPY.edit.success);
    expect(editing()).toBe(false);
  });

  it('opened again while still saving, it holds what is being saved', async () => {
    const { answer } = await closeWhileSaving();
    await click(screen.getByTestId('open'));
    expect(field()).toHaveValue('milk and eggs');
    await answer('ok');
    expect(editing()).toBe(false);
  });

  it('says a save failed even when the page was left', async () => {
    const { answer, unmount } = await closeWhileSaving();
    unmount();
    await answer('failed');
    expect(toast.error).toHaveBeenCalledWith(COPY.edit.leftError);
  });
});

describe('the note box', () => {
  function Opener() {
    const box = useQuickSave();
    return <button type="button" data-testid="open" onClick={() => box!.open()} />;
  }

  async function openBox() {
    render(
      wrap(
        <QuickSaveProvider userId="1">
          <Opener />
        </QuickSaveProvider>,
      ),
    );
    await click(screen.getByTestId('open'));
  }

  const submit = () => screen.getByTestId('quick-save-submit');

  it('has a label that says it is required', async () => {
    await openBox();
    expect(field()).toHaveAttribute('aria-required', 'true');
    expect(screen.getByText(COPY.field.label).closest('label')).toHaveTextContent('Note*');
  });

  it.each(['quick-save-cancel', 'close'])('%s closes it and keeps the text', async (closer) => {
    await openBox();
    type('milk');
    await click(screen.getByTestId(closer));
    expect(screen.queryByRole('dialog')).toBeNull();
    await click(screen.getByTestId('open'));
    expect(field()).toHaveValue('milk');
    expect(field().selectionStart).toBe('milk'.length);
  });

  it('says a text is too long at once, and that it is blank only on Save', async () => {
    const send = vi.spyOn(globalThis, 'fetch');
    await openBox();
    await act(async () => void type('x'.repeat(10_001)));
    expect(await screen.findByRole('alert')).toHaveTextContent('10,000');
    await act(async () => void type(''));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('This field is required');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(send).not.toHaveBeenCalled();
    send.mockRestore();
  });

  it('says a failed save under the field, without calling the text wrong', async () => {
    const send = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    await openBox();
    type('milk');
    await click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.new.error);
    expect(field()).toHaveAttribute('aria-invalid', 'false');
    expect(field()).toHaveValue('milk');
    send.mockRestore();
  });

  it('takes in what another tab writes', async () => {
    await openBox();
    type('milk');
    const slot = JSON.parse(localStorage.getItem('renly-note-draft:1')!) as object;
    localStorage.setItem('renly-note-draft:1', JSON.stringify({ ...slot, body: 'eggs' }));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(field()).toHaveValue('eggs');
  });
});
