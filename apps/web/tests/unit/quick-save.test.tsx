import type { ComponentProps, ReactNode, Ref } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { QuickSaveProvider } from '@/app/(protected)/_components/quick-save';
import { useQuickSave } from '@/app/(protected)/_components/quick-save-context';
import { todayInTimezone } from '@/lib/utils/dates';
import messages from '../../translations/en.json';

/*
 * The box that opens from any page, which saves a note or a task: what closing it, switching between the two
 * and a failed save do to the text and the day, and what each save sends. The real dialog's own ways of
 * closing are checked in the browser; here they are the one button that asks to close.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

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
    Hint: part,
    Label: ({ required, children, ...props }: ComponentProps<'label'> & { required?: boolean }) => (
      <label {...props}>
        {children}
        {required && <span aria-hidden>*</span>}
      </label>
    ),
    Textarea: (props: ComponentProps<'textarea'>) => <textarea {...props} />,
  };
});

vi.mock('@/components/pill-toggle-group', () => ({
  PillToggleGroup: ({
    items,
    value,
    onValueChange,
    disabled,
  }: {
    items: { value: string; label: string }[];
    value: string;
    onValueChange: (value: string) => void;
    disabled?: boolean;
  }) =>
    items.map((item) => (
      <button
        key={item.value}
        type="button"
        role="radio"
        aria-checked={item.value === value}
        disabled={disabled}
        onClick={() => onValueChange(item.value)}
      >
        {item.label}
      </button>
    )),
}));
vi.mock('@/components/date-picker-input', () => ({
  DatePickerInput: ({
    ref,
    value,
    onChange,
    placeholder,
    disabled,
    'data-testid': testId,
  }: {
    ref?: Ref<HTMLInputElement>;
    value?: string;
    onChange: (value: string) => void;
    placeholder: string;
    disabled?: boolean;
    'data-testid': string;
  }) => (
    <input
      disabled={disabled}
      data-testid={testId}
      ref={ref}
      aria-label={placeholder}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const COPY = messages.notes;
const BOX = COPY.new;
const TODAY = todayInTimezone('UTC');
const SLOT = 'renly-note-draft:1';

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /^(Note|Task)/ });
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));

const send = vi.spyOn(globalThis, 'fetch');

beforeEach(() => {
  toast.success.mockReset();
  toast.error.mockReset();
  refresh.mockReset();
  send.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

function Opener() {
  const box = useQuickSave();
  return <button type="button" data-testid="open" onClick={() => box!.open()} />;
}

async function openBox() {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <QuickSaveProvider userId="1" timeZone="UTC">
        <Opener />
      </QuickSaveProvider>
    </NextIntlClientProvider>,
  );
  await click(screen.getByTestId('open'));
}

const submit = () => screen.getByTestId('quick-save-submit');
const option = (name: string) => screen.getByRole('radio', { name });
const pick = (name: string) => click(option(name));

describe('the box', () => {
  it('has a label that says it is required', async () => {
    await openBox();
    expect(field()).toHaveAttribute('aria-required', 'true');
    expect(screen.getByText(COPY.field.label, { selector: 'label' })).toHaveTextContent('Note*');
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
    await openBox();
    await act(async () => void type('x'.repeat(10_001)));
    expect(await screen.findByRole('alert')).toHaveTextContent('10,000');
    await act(async () => void type(''));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('This field is required');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(send).not.toHaveBeenCalled();
  });

  it('says a failed save under the field, without calling the text wrong', async () => {
    send.mockRejectedValue(new TypeError('offline'));
    await openBox();
    type('milk');
    await click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.new.error);
    expect(field()).toHaveAttribute('aria-invalid', 'false');
    expect(field()).toHaveValue('milk');
  });

  it('takes in what another tab writes', async () => {
    await openBox();
    type('milk');
    const slot = JSON.parse(localStorage.getItem(SLOT)!) as object;
    localStorage.setItem(SLOT, JSON.stringify({ ...slot, body: 'eggs' }));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(field()).toHaveValue('eggs');
  });
});

// What each save so far was sent as.
const sent = () =>
  send.mock.calls.map(([path, init]) => ({
    path,
    ...(JSON.parse(init!.body as string) as { clientId: string; body: string; day: string | null }),
  }));

describe('as a note or a task', () => {
  it('opens on Note every time, and the text and the day are still there', async () => {
    await openBox();
    expect(option('Note')).toBeChecked();
    expect(screen.queryByTestId('task-day')).toBeNull();
    type('milk');
    await pick('Task');
    expect(screen.getByRole('heading')).toHaveTextContent(messages.tasks.new.title);
    expect(field()).toHaveValue('milk');
    expect(option('No day')).toBeChecked();
    await pick('Tomorrow');
    await pick('Note');
    expect(field()).toHaveValue('milk');

    await pick('Task');
    await click(screen.getByTestId('quick-save-cancel'));
    await click(screen.getByTestId('open'));
    expect(option('Note')).toBeChecked();
    await pick('Task');
    expect(option('Tomorrow')).toBeChecked();
  });

  it('a day picked for nothing is not for the next text', async () => {
    await openBox();
    await pick('Task');
    await pick('Today');
    await click(screen.getByTestId('quick-save-cancel'));
    await click(screen.getByTestId('open'));
    await pick('Task');
    expect(option('No day')).toBeChecked();
  });

  it('saves a task with its day, on one line, and says so', async () => {
    await openBox();
    type(' buy milk\n\n and eggs ');
    expect(screen.getByText(BOX.kept)).toBeInTheDocument();
    await pick('Task');
    expect(screen.getByText(BOX.task.oneLine)).toBeInTheDocument();
    expect(field()).toHaveValue(' buy milk\n\n and eggs ');
    await pick('Today');
    await click(submit());
    expect(sent()).toMatchObject([{ path: '/api/tasks', body: 'buy milk and eggs', day: TODAY }]);
    expect(toast.success).toHaveBeenCalledWith(messages.tasks.new.success, expect.anything());
    expect(screen.queryByRole('dialog')).toBeNull();

    await click(screen.getByTestId('open'));
    expect(field()).toHaveValue('');
    await pick('Task');
    expect(option('No day')).toBeChecked();
  });

  it('a note keeps its lines and has no day, whatever was picked', async () => {
    await openBox();
    type('milk\neggs');
    await pick('Task');
    await pick('Today');
    await pick('Note');
    await click(submit());
    expect(sent()).toMatchObject([{ path: '/api/notes', body: 'milk\neggs', day: null }]);
    expect(toast.success).toHaveBeenCalledWith(BOX.success, expect.anything());
  });

  it('says at once that a text is too long for a task, and keeps it whole', async () => {
    await openBox();
    const long = 'x'.repeat(501);
    await act(async () => void type(long));
    expect(screen.queryByRole('alert')).toBeNull();
    await pick('Task');
    expect(await screen.findByRole('alert')).toHaveTextContent('500');
    await click(submit());
    expect(send).not.toHaveBeenCalled();
    expect(field()).toHaveValue(long);
    await pick('Note');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await click(submit());
    expect(sent()).toMatchObject([{ path: '/api/notes', body: long }]);
  });

  it('counts a task as it will be saved', async () => {
    await openBox();
    await act(async () => void type(`${'x'.repeat(250)}\n\n\n${'x'.repeat(249)}`));
    await pick('Task');
    await click(submit());
    expect(sent()).toHaveLength(1);
  });

  it('Enter saves a task and not a note, nor while it is held or picks a word', async () => {
    const enter = (init = {}) =>
      act(async () => void fireEvent.keyDown(field(), { key: 'Enter', ...init }));
    await openBox();
    type('milk');
    await enter();
    await pick('Task');
    await enter({ repeat: true });
    await enter({ isComposing: true });
    expect(send).not.toHaveBeenCalled();
    await enter();
    expect(sent()).toMatchObject([{ path: '/api/tasks', body: 'milk' }]);
  });

  it.each([
    ['Note', '/notes', 1],
    ['Note', '/tasks', 0],
    ['Task', '/tasks', 1],
    ['Task', '/notes', 0],
    ['Note', '/today', 1],
    ['Task', '/today', 1],
  ])('a %s saved on %s reads that page again %i times', async (kind, path, times) => {
    window.history.replaceState(null, '', path);
    await openBox();
    await pick(kind);
    type('milk');
    await click(submit());
    expect(refresh).toHaveBeenCalledTimes(times);
  });
});

describe('a save nobody confirmed', () => {
  const warning = () => screen.queryByTestId('quick-save-maybe-saved')?.textContent ?? null;

  it('warns before the same text is saved as the other kind, and never mixes their ids', async () => {
    send.mockRejectedValue(new TypeError('offline'));
    await openBox();
    type('milk');
    await click(submit());
    await waitFor(() => expect(warning()).toBeNull());

    await pick('Task');
    await waitFor(() => expect(screen.queryByText(BOX.error)).toBeNull());
    expect(warning()).toBe(BOX.maybeSaved.note);
    await click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.tasks.new.error);
    // Trying the latest again adds nothing.
    await waitFor(() => expect(warning()).toBeNull());
    await click(submit());
    // The note may never have arrived, and the task may have.
    await pick('Note');
    expect(warning()).toBe(BOX.maybeSaved.task);
    await click(submit());
    await waitFor(() => expect(warning()).toBeNull());
    const [note, task, taskAgain, noteAgain] = sent();
    expect(task).toMatchObject({ path: '/api/tasks' });
    expect(task!.clientId).not.toBe(note!.clientId);
    expect(taskAgain).toEqual(task);
    expect(noteAgain).toEqual(note);
  });

  it('warns when only the day is another', async () => {
    send.mockRejectedValue(new TypeError('offline'));
    await openBox();
    type('milk');
    await pick('Task');
    await click(submit());
    await pick('Today');
    expect(warning()).toBe(BOX.maybeSaved.otherDay);
    await pick('No day');
    await waitFor(() => expect(warning()).toBeNull());
    await pick('Note');
    expect(warning()).toBe(BOX.maybeSaved.task);
    await act(async () => void type('milk and eggs'));
    await waitFor(() => expect(warning()).toBeNull());
  });

  it('closed while it saves a task, it says so if that fails, and opens on Note with the text', async () => {
    let fail = () => {};
    send.mockReturnValueOnce(
      new Promise((_, reject) => (fail = () => reject(new TypeError('offline')))),
    );
    await openBox();
    type('milk');
    await pick('Task');
    await click(submit());
    await click(screen.getByTestId('quick-save-cancel'));
    await act(async () => fail());
    expect(toast.error).toHaveBeenCalledWith(BOX.task.closedError, expect.anything());
    await click(screen.getByTestId('open'));
    expect(option('Note')).toBeChecked();
    expect(field()).toHaveValue('milk');
    expect(warning()).toBe(BOX.maybeSaved.task);
  });

  it('opened again while it still saves, it shows the task being saved, locked', async () => {
    let answer = () => {};
    send.mockReturnValueOnce(
      new Promise((done) => (answer = () => done(new Response(null, { status: 500 })))),
    );
    await openBox();
    type('milk');
    await pick('Task');
    await pick('Today');
    await click(submit());
    await click(screen.getByTestId('quick-save-cancel'));
    await click(screen.getByTestId('open'));
    expect(option('Task')).toBeChecked();
    expect(option('Today')).toBeChecked();
    expect(option('Note')).toBeDisabled();
    expect(field()).toHaveAttribute('readonly');
    // Waiting, and never disabled, which would take the focus from it.
    expect(submit()).toHaveAttribute('aria-disabled', 'true');
    expect(submit()).toBeEnabled();
    await act(async () => answer());
    expect(option('Task')).toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent(messages.tasks.new.error);
  });
});
