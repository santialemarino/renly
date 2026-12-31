import { useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskDialog } from '@/app/(protected)/tasks/_components/task-dialog';
import type { TaskWriteResult } from '@/app/(protected)/tasks/tasks-actions';
import type { TaskFormValues } from '@/app/(protected)/tasks/tasks-form-schema';
import type { Task } from '@/lib/api/tasks';
import messages from '../../translations/en.json';

/*
 * The dialog that adds a task and edits one: the day's quick picks, what a failed save and a close keep,
 * and that the same task sent twice goes under one id. The real dialog's own ways of closing are checked in
 * the browser; here they are the one button that asks to close.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

// Radix cannot mount in this suite (a second React copy), so its parts are plain elements.
vi.mock('@repo/ui/components', () => {
  const part = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: (props: ComponentProps<'button'> & { brand?: boolean }) => (
      <button
        type="button"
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
    Input: (props: ComponentProps<'input'>) => <input {...props} />,
    Label: ({ required, children, ...props }: ComponentProps<'label'> & { required?: boolean }) => (
      <label {...props}>
        {children}
        {required && <span aria-hidden>*</span>}
      </label>
    ),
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
    ...props
  }: {
    ref?: Ref<HTMLInputElement>;
    value?: string;
    onChange: (value: string) => void;
    placeholder: string;
  }) => (
    <input
      {...props}
      ref={ref}
      aria-label={placeholder}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const COPY = messages.tasks;
const TODAY = '2026-12-31';
const TASK: Task = {
  id: 7,
  title: 'milk',
  dueOn: '2027-01-05',
  doneAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  repeat: null,
};
const REPEATING: Task = { ...TASK, repeat: { rule: { every: 1 }, nextOn: '2027-01-12' } };

const save = vi.fn<(values: TaskFormValues, clientId: string) => Promise<TaskWriteResult>>();
const click = (element: HTMLElement) => act(async () => void fireEvent.click(element));
const title = () => screen.getByTestId<HTMLInputElement>('task-title');
const day = () => screen.getByTestId<HTMLInputElement>('task-day');
const quick = (name: string) => screen.getByRole('radio', { name });
const picked = () =>
  screen
    .getAllByRole('radio')
    .filter((radio) => radio.getAttribute('aria-checked') === 'true')
    .map((radio) => radio.textContent);
const type = (value: string) =>
  act(async () => void fireEvent.change(title(), { target: { value } }));
const submit = () => click(screen.getByTestId('task-save'));
const isOpen = () => screen.queryByTestId('task-title') !== null;

function question(mode: 'new' | 'edit') {
  const heading = screen.queryByRole('heading', { name: COPY[mode].discard.title });
  return heading?.closest<HTMLElement>('[role="dialog"]') ?? null;
}

function Harness({ task }: { task: Task | null }) {
  const [open, setOpen] = useState(false);
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <button type="button" data-testid="open" onClick={() => setOpen(true)} />
      <TaskDialog open={open} onOpenChange={setOpen} task={task} today={TODAY} save={save} />
    </NextIntlClientProvider>
  );
}

async function openDialog(task: Task | null = null) {
  const view = render(<Harness task={task} />);
  await click(screen.getByTestId('open'));
  return view;
}

beforeEach(() => {
  toast.success.mockReset();
  toast.error.mockReset();
  save.mockReset().mockResolvedValue('ok');
});

describe('a new task', () => {
  it('starts on the text, with no day', async () => {
    await openDialog();
    expect(title()).toHaveFocus();
    expect(title()).toHaveValue('');
    expect(picked()).toEqual([COPY.form.day.none]);
  });

  it('takes a quick day or any other, and shows which', async () => {
    await openDialog();
    await click(quick(COPY.form.day.tomorrow));
    expect(day()).toHaveValue('2027-01-01');
    await act(async () => void fireEvent.change(day(), { target: { value: '2027-03-01' } }));
    expect(picked()).toEqual([]);
    await act(async () => void fireEvent.change(day(), { target: { value: TODAY } }));
    expect(picked()).toEqual([COPY.form.day.today]);

    await type('milk');
    await submit();
    expect(save.mock.calls[0]![0]).toEqual({ title: 'milk', day: TODAY });
    expect(isOpen()).toBe(false);
  });

  it('keeps everything when the save fails, and sends it again under the same id', async () => {
    save.mockResolvedValueOnce('failed').mockResolvedValueOnce('failed');
    await openDialog();
    await type('milk');
    await click(quick(COPY.form.day.today));
    await submit();
    expect(toast.error).toHaveBeenCalledWith(COPY.new.error);
    expect(title()).toHaveValue('milk');
    expect(picked()).toEqual([COPY.form.day.today]);

    await submit();
    await type('milk and eggs');
    await submit();
    const ids = save.mock.calls.map(([, id]) => id);
    expect(ids[1]).toBe(ids[0]);
    // Another text is another task.
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('gives the same text its own id once the first was saved or dropped', async () => {
    save.mockResolvedValueOnce('failed');
    await openDialog();
    await type('milk');
    await submit();
    await click(screen.getByTestId('task-cancel'));
    await click(within(question('new')!).getByTestId('confirm-dialog-confirm'));
    for (let time = 0; time < 2; time += 1) {
      await click(screen.getByTestId('open'));
      expect(title()).toHaveValue('');
      await type('milk');
      await submit();
    }
    expect(new Set(save.mock.calls.map(([, id]) => id)).size).toBe(3);
  });

  it('is sent once however often it is submitted', async () => {
    let answer: (result: TaskWriteResult) => void = () => {};
    save.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await openDialog();
    await type('milk');
    const form = title().closest('form')!;
    await act(async () => void fireEvent.submit(form));
    await act(async () => void fireEvent.submit(form));
    expect(save).toHaveBeenCalledTimes(1);
    expect(title()).toHaveAttribute('readonly');
    expect(screen.getByTestId('task-save')).toBeDisabled();
    await act(async () => answer('ok'));
    expect(isOpen()).toBe(false);
  });

  it('says a text is too long at once, and that it is blank only on Save', async () => {
    await openDialog();
    await type('x'.repeat(501));
    expect(await screen.findByRole('alert')).toHaveTextContent('500');
    await type('');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('This field is required');
    expect(save).not.toHaveBeenCalled();
  });
});

describe('an edit', () => {
  it('starts from the task, and closes at once when nothing changed', async () => {
    await openDialog(TASK);
    expect(title()).toHaveValue('milk');
    expect(title().selectionStart).toBe('milk'.length);
    expect(day()).toHaveValue('2027-01-05');
    expect(picked()).toEqual([]);
    await click(screen.getAllByTestId('close')[0]!);
    expect(question('edit')).toBeNull();
    expect(isOpen()).toBe(false);
  });

  it.each([
    ['the text', () => type('milk and eggs')],
    ['the day', () => click(quick(COPY.form.day.today))],
  ])('asks before it drops a change to %s', async (_, change) => {
    await openDialog(TASK);
    await change();
    await click(screen.getAllByTestId('close')[0]!);
    await click(within(question('edit')!).getByRole('button', { name: COPY.form.discard.cancel }));
    expect(isOpen()).toBe(true);
    await click(screen.getByTestId('task-cancel'));
    await click(within(question('edit')!).getByTestId('confirm-dialog-confirm'));
    expect(isOpen()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    await click(screen.getByTestId('open'));
    expect(title()).toHaveValue('milk');
    expect(day()).toHaveValue('2027-01-05');
  });

  it('will not take the day off one that repeats', async () => {
    await openDialog(REPEATING);
    await click(quick(COPY.form.day.none));
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.form.day.needed);
    await submit();
    expect(save).not.toHaveBeenCalled();
    await click(quick(COPY.form.day.tomorrow));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await submit();
    expect(save.mock.calls[0]![0]).toEqual({ title: 'milk', day: '2027-01-01' });
  });

  it('opened again before the list is read, it holds what was just saved', async () => {
    await openDialog(TASK);
    await type('milk and eggs');
    await submit();
    await click(screen.getByTestId('open'));
    expect(title()).toHaveValue('milk and eggs');
  });

  it.each([
    ['failed', COPY.edit.error],
    ['gone', COPY.edit.gone],
  ] as const)('closed while saving, it comes back when it has %s', async (result, message) => {
    let answer: (value: TaskWriteResult) => void = () => {};
    save.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await openDialog(TASK);
    await type('milk and eggs');
    await submit();
    await click(screen.getByTestId('task-cancel'));
    expect(question('edit')).toBeNull();
    expect(isOpen()).toBe(false);
    await act(async () => answer(result));
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(title()).toHaveValue('milk and eggs');
  });

  it('says which text was lost when the page was left', async () => {
    let answer: (value: TaskWriteResult) => void = () => {};
    save.mockReturnValueOnce(new Promise((done) => (answer = done)));
    const { unmount } = await openDialog(TASK);
    await type('milk and eggs');
    await submit();
    unmount();
    await act(async () => answer('failed'));
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('milk and eggs'));
  });
});
