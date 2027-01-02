import { useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskDialog } from '@/app/(protected)/tasks/_components/task-dialog';
import type { TaskWriteResult } from '@/app/(protected)/tasks/tasks-actions';
import type { TaskFormValues } from '@/app/(protected)/tasks/tasks-form-schema';
import type { Task, TaskRepeat, TaskRepeatRule } from '@/lib/api/tasks';
import messages from '../../translations/en.json';

/*
 * The dialog that adds a task and edits one: the day's quick picks, how it repeats, what a failed save and
 * a close keep, and that the same task sent twice goes under one id. The real dialog's own ways of closing are checked in
 * the browser; here they are the one button that asks to close.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

// Radix cannot mount in this suite (a second React copy), so its parts are plain elements.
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
    Input: (props: ComponentProps<'input'> & { containerClassName?: string }) => (
      <input
        {...Object.fromEntries(
          Object.entries(props).filter(([name]) => name !== 'containerClassName'),
        )}
      />
    ),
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
vi.mock('@/components/form-combobox', () => ({
  FormCombobox: ({
    value,
    onValueChange,
    options,
    disabled,
    'data-testid': testId,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    options: { value: string; label: string }[];
    disabled?: boolean;
    'data-testid': string;
  }) => (
    <select
      value={value}
      disabled={disabled}
      data-testid={testId}
      onChange={(event) => onValueChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock('@/app/(protected)/tasks/_components/weekday-toggles', () => ({
  WeekdayToggles: ({
    value,
    onValueChange,
  }: {
    value: number[];
    onValueChange: (weekdays: number[]) => void;
  }) => (
    <input
      data-testid="task-repeat-weekdays"
      value={value.join()}
      onChange={(event) => onValueChange(event.target.value.split(',').filter(Boolean).map(Number))}
    />
  ),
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
const DAILY: TaskRepeatRule = {
  every: 1,
  unit: 'day',
  weekdays: null,
  monthBy: null,
  from: 'due',
  until: null,
  times: null,
};
const repeating = (rule: Partial<TaskRepeatRule> = {}, place: Partial<TaskRepeat> = {}): Task => ({
  ...TASK,
  repeat: {
    rule: { ...DAILY, ...rule },
    anchorOn: '2027-01-05',
    standsOn: '2027-01-05',
    position: null,
    nextOn: '2027-01-06',
    ...place,
  },
});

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
const field = (name: string) => screen.getByTestId<HTMLInputElement>(`task-repeat${name}`);
// Picks an option, or types, in one of the repeat's fields.
const choose = (name: string, value: string) =>
  act(async () => void fireEvent.change(field(name), { target: { value } }));
const summary = () => screen.queryByTestId('task-repeat-summary')?.textContent ?? null;
const sent = () => save.mock.calls.at(-1)![0];
const isOpen = () => screen.queryByTestId('task-title') !== null;

function question(mode: 'new' | 'edit') {
  const heading = screen.queryByRole('heading', { name: COPY[mode].discard.title });
  return heading?.closest<HTMLElement>('[role="dialog"]') ?? null;
}

function Harness({ task, startDay }: { task: Task | null; startDay?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <button type="button" data-testid="open" onClick={() => setOpen(true)} />
      <TaskDialog
        open={open}
        onOpenChange={setOpen}
        task={task}
        today={TODAY}
        startDay={startDay}
        save={save}
      />
    </NextIntlClientProvider>
  );
}

async function openDialog(task: Task | null = null, startDay?: string) {
  const view = render(<Harness task={task} startDay={startDay} />);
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

  it('starts on the day it is given, which is nothing to discard', async () => {
    await openDialog(null, TODAY);
    expect(picked()).toEqual([COPY.form.day.today]);
    await click(screen.getByTestId('task-cancel'));
    expect(question('new')).toBeNull();
    expect(isOpen()).toBe(false);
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
    expect(save.mock.calls[0]![0]).toEqual({ title: 'milk', day: TODAY, repeat: null });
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
    expect(screen.getByTestId('task-save')).toHaveAttribute('aria-disabled', 'true');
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
    await openDialog(repeating());
    await click(quick(COPY.form.day.none));
    expect(await screen.findByRole('alert')).toHaveTextContent(COPY.form.day.needed);
    await submit();
    expect(save).not.toHaveBeenCalled();
    await click(quick(COPY.form.day.tomorrow));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await submit();
    expect(sent()).toEqual({ title: 'milk', day: '2027-01-01', repeat: DAILY });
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

// 31 December 2026 is a Thursday.
describe('how it repeats', () => {
  it('is never until it is asked for, and shows nothing else', async () => {
    await openDialog();
    expect(field('')).toHaveValue('never');
    expect(screen.queryByTestId('task-repeat-ends')).toBeNull();
    expect(screen.queryByTestId('task-repeat-every')).toBeNull();
    expect(summary()).toBeNull();
  });

  it.each([
    ['day', {}, 'Every day. Next: Fri, Jan 1, 2027.'],
    [
      'weekdays',
      { unit: 'week', weekdays: [1, 2, 3, 4, 5] },
      'Every weekday. Next: Fri, Jan 1, 2027.',
    ],
    ['week', { unit: 'week', weekdays: [4] }, 'Every week on Thursday. Next: Thu, Jan 7, 2027.'],
    ['month', { unit: 'month', monthBy: 'day' }, 'Every month on day 31. Next: Sun, Jan 31, 2027.'],
    ['year', { unit: 'year' }, 'Every year on December 31. Next: Fri, Dec 31, 2027.'],
  ])('"%s" is a whole rule, told in words with its next day', async (choice, rule, words) => {
    await openDialog();
    await type('milk');
    await click(quick(COPY.form.day.today));
    await choose('', choice);
    expect(summary()).toBe(words);
    await submit();
    expect(sent()).toEqual({ title: 'milk', day: TODAY, repeat: { ...DAILY, ...rule } });
  });

  it('with no day, starts today and says so, until another day is picked', async () => {
    await openDialog();
    await choose('', 'day');
    expect(day()).toHaveValue(TODAY);
    expect(screen.getByText(COPY.repeat.dayFilled)).toBeInTheDocument();
    await choose('', 'never');
    expect(day()).toHaveValue('');
    await choose('', 'day');
    await click(quick(COPY.form.day.tomorrow));
    await waitFor(() => expect(screen.queryByText(COPY.repeat.dayFilled)).toBeNull());
    await choose('', 'never');
    expect(day()).toHaveValue('2027-01-01');
  });

  it('follows the weekday of its day, until the weekdays are picked by hand', async () => {
    await openDialog();
    await type('milk');
    await click(quick(COPY.form.day.today));
    await choose('', 'week');
    await choose('', 'custom');
    expect(field('-weekdays')).toHaveValue('4');
    await click(quick(COPY.form.day.tomorrow));
    expect(field('-weekdays')).toHaveValue('5');
    await choose('-weekdays', '1,4');
    await click(quick(COPY.form.day.today));
    await choose('-every', '2');
    expect(summary()).toBe('Every 2 weeks on Monday and Thursday. Next: Mon, Jan 11, 2027.');
    await submit();
    expect(sent().repeat).toEqual({ ...DAILY, every: 2, unit: 'week', weekdays: [1, 4] });
  });

  it('counts from the day it is done, with neither weekdays nor the same weekday', async () => {
    await openDialog();
    await type('milk');
    await choose('', 'custom');
    await choose('-every', '3');
    await choose('-from', 'done');
    await waitFor(() => expect(screen.queryByTestId('task-repeat-weekdays')).toBeNull());
    expect(summary()).toBe("3 weeks after it's done. Next: Thu, Jan 21, 2027, if you do it today.");
    await submit();
    expect(sent().repeat).toEqual({ ...DAILY, every: 3, unit: 'week', from: 'done' });
  });

  it('offers the date and the weekday of the month, where a fifth one is the last', async () => {
    await openDialog();
    await type('milk');
    await click(quick(COPY.form.day.today));
    await choose('', 'month');
    await choose('', 'custom');
    expect([...field('-month').querySelectorAll('option')].map((one) => one.text)).toEqual([
      'Day 31',
      'The last Thursday',
    ]);
    await choose('-month', 'weekday');
    expect(summary()).toBe('Every month on the last Thursday. Next: Thu, Jan 28, 2027.');
    await submit();
    expect(sent().repeat).toEqual({ ...DAILY, unit: 'month', monthBy: 'weekday' });
  });

  it('ends on a day or after so many times, and says when it is the last', async () => {
    await openDialog();
    await type('milk');
    await choose('', 'day');
    await choose('-ends', 'date');
    await waitFor(() => expect(summary()).toBeNull());
    await submit();
    expect(screen.getByRole('alert')).toHaveTextContent('This field is required');
    await choose('-until', TODAY);
    expect(summary()).toBe('Every day, until Dec 31, 2026. This is the last time.');
    await submit();
    expect(sent().repeat).toEqual({ ...DAILY, until: TODAY });

    await click(screen.getByTestId('open'));
    await type('milk');
    await choose('', 'day');
    await choose('-ends', 'times');
    await choose('-times', '12');
    expect(summary()).toBe('Every day, 12 times. Next: Fri, Jan 1, 2027.');
    await submit();
    expect(sent().repeat).toEqual({ ...DAILY, times: 12 });
  });

  it.each([
    ['a number too big', '-every', '1000', 'Enter a number from 1 to 999.'],
    ['zero', '-every', '0', 'Enter a number from 1 to 999.'],
    ['no weekday', '-weekdays', '', COPY.repeat.errors.weekdays],
  ])('says at once what is wrong with %s, and saves nothing', async (_, name, value, message) => {
    await openDialog();
    await type('milk');
    await choose('', 'custom');
    await choose(name, value);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    await waitFor(() => expect(summary()).toBeNull());
    await submit();
    expect(save).not.toHaveBeenCalled();
    // What is no longer asked for no longer counts.
    await choose('', 'day');
    await submit();
    expect(sent().repeat).toEqual(DAILY);
  });

  describe('of a task that already does', () => {
    // A Monday brought forward to the Friday before.
    const MONDAYS = repeating(
      { unit: 'week', weekdays: [1], times: 12 },
      { anchorOn: '2026-12-21', standsOn: '2027-01-04', position: 3 },
    );

    it('keeps its pattern and its place when only the day changes', async () => {
      await openDialog(MONDAYS);
      expect(field('')).toHaveValue('week');
      await click(quick(COPY.form.day.tomorrow));
      expect(summary()).toBe('Every week on Monday, 12 times. Next: Mon, Jan 11, 2027.');
      // Away and back is not a change, and Custom starts from what it means.
      await choose('', 'day');
      await choose('', 'week');
      expect(summary()).toBe('Every week on Monday, 12 times. Next: Mon, Jan 11, 2027.');
      await choose('', 'custom');
      expect(field('-weekdays')).toHaveValue('1');
      await submit();
      expect(sent()).toEqual({
        title: 'milk',
        day: '2027-01-01',
        repeat: MONDAYS.repeat!.rule,
      });
    });

    it('keeps its place under another number of times, which cannot be below it', async () => {
      await openDialog(MONDAYS);
      await choose('-times', '2');
      expect(await screen.findByRole('alert')).toHaveTextContent('This is already time 3');
      await submit();
      expect(save).not.toHaveBeenCalled();
      await choose('-times', '3');
      expect(summary()).toBe('Every week on Monday, 3 times. This is the last time.');
      await submit();
      expect(sent().repeat).toEqual({ ...MONDAYS.repeat!.rule, times: 3 });
      // Opened again before the list is read, it starts from what was saved.
      await click(screen.getByTestId('open'));
      expect(field('-times')).toHaveValue('3');
      expect(summary()).toBe('Every week on Monday, 3 times. This is the last time.');
    });

    it('drops what was wrong with a number once another pattern settles it', async () => {
      await openDialog(MONDAYS);
      await choose('-times', '2');
      expect(await screen.findByRole('alert')).toHaveTextContent('This is already time 3');
      await choose('', 'day');
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
      expect(summary()).toContain('Every day, 2 times.');
    });

    it('starts again from its day with another pattern', async () => {
      await openDialog(MONDAYS);
      await choose('', 'custom');
      await choose('-every', '2');
      await choose('-times', '2');
      // Counted from the week of Tuesday 5 January.
      expect(summary()).toBe('Every 2 weeks on Monday, 2 times. Next: Mon, Jan 18, 2027.');
      await submit();
      expect(sent().repeat).toEqual({ ...MONDAYS.repeat!.rule, every: 2, times: 2 });
    });

    it('may be moved past its end, which then cannot change to before its day', async () => {
      await openDialog(repeating({ until: '2027-01-06' }));
      await act(async () => void fireEvent.change(day(), { target: { value: '2027-01-08' } }));
      expect(screen.queryByRole('alert')).toBeNull();
      await choose('-until', '2027-01-07');
      expect(await screen.findByRole('alert')).toHaveTextContent(COPY.repeat.errors.early);
      await act(async () => void fireEvent.change(day(), { target: { value: '2027-01-07' } }));
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    });

    it('can stop repeating', async () => {
      await openDialog(MONDAYS);
      await choose('', 'never');
      await submit();
      expect(sent()).toEqual({ title: 'milk', day: '2027-01-05', repeat: null });
    });
  });
});
