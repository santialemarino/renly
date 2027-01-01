import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useForm } from 'react-hook-form';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EditConflictNotice } from '@/components/edit-conflict-notice';
import { useEntityFormDialog } from '@/lib/hooks/use-entity-form-dialog';
import messages from '../../translations/en.json';

/*
 * An edit dialog whose record changed after it was opened: the save is refused with the dialog still open
 * and the typed text in it, and loading the newer version fills the form with it and makes it the version
 * the next save starts from.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

interface Plan {
  id: number;
  name: string;
  updatedAt: string;
}

const OPENED: Plan = { id: 7, name: 'Opened', updatedAt: 'v1' };
const NEWER: Plan = { id: 7, name: 'Newer', updatedAt: 'v2' };
const OTHER: Plan = { id: 8, name: 'Other', updatedAt: 'v1' };
const REASON = 'Changed meanwhile.';
const CONFLICT = { ok: false, conflictDetail: REASON, editConflict: true };

const save = vi.fn();
const loadLatest = vi.fn();
const onEditConflict = vi.fn();
const onOpenChange = vi.fn();
const onSuccess = vi.fn();

function Dialog({
  plan,
  open = true,
  canLoad = true,
}: {
  plan?: Plan;
  open?: boolean;
  canLoad?: boolean;
}) {
  const form = useForm({ defaultValues: { name: '' } });
  const { submitWithLifecycle, current, editConflict } = useEntityFormDialog({
    open,
    onOpenChange,
    form,
    entity: plan,
    toValues: (p) => ({ name: p?.name ?? '' }),
    onSuccess,
    loadLatest: canLoad ? loadLatest : undefined,
    onEditConflict,
  });
  return (
    <form
      onSubmit={form.handleSubmit(({ name }) =>
        submitWithLifecycle(() => save(name, current?.updatedAt), 'Saved', 'Failed'),
      )}
    >
      <input aria-label="name" {...form.register('name')} />
      {editConflict && <EditConflictNotice conflict={editConflict} />}
      <button type="submit">Save</button>
    </form>
  );
}

const inIntl = (children: ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    {children}
  </NextIntlClientProvider>
);

const nameField = () => screen.getByLabelText<HTMLInputElement>('name');
const loadButton = () => screen.getByRole('button', { name: messages.common.editConflict.load });

async function typeAndSave(text: string) {
  await userEvent.clear(nameField());
  await userEvent.type(nameField(), text);
  await userEvent.click(screen.getByText('Save'));
}

beforeEach(() => {
  vi.clearAllMocks();
  save.mockResolvedValue(CONFLICT);
  loadLatest.mockResolvedValue(NEWER);
});

describe('an edit refused because the record changed', () => {
  it('stays open with what was typed, says why, and refreshes the list behind', async () => {
    render(inIntl(<Dialog plan={OPENED} />));
    await typeAndSave('Mine');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `${REASON} ${messages.common.editConflict.replaces}`,
    );
    expect(save).toHaveBeenCalledWith('Mine', 'v1');
    expect(nameField().value).toBe('Mine');
    expect(onEditConflict).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  // A live region reads what is added to it, and the same text set again adds nothing.
  it('puts the message in again when a second save is refused', async () => {
    render(inIntl(<Dialog plan={OPENED} />));
    await typeAndSave('Mine');
    const alert = await screen.findByRole('alert');
    const first = alert.firstElementChild;

    await userEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(alert.firstElementChild).not.toBe(first));
    expect(screen.getByRole('alert')).toBe(alert);
    expect(alert).toHaveTextContent(`${REASON} ${messages.common.editConflict.replaces}`);
    expect(alert.childElementCount).toBe(1);
  });

  it('loads the newer version, and the next save starts from it', async () => {
    render(inIntl(<Dialog plan={OPENED} />));
    await typeAndSave('Mine');
    await userEvent.click(loadButton());

    await waitFor(() => expect(nameField().value).toBe('Newer'));
    expect(loadLatest).toHaveBeenCalledWith(OPENED);
    expect(screen.queryByRole('alert')).toBeNull();

    save.mockResolvedValue({ ok: true });
    await typeAndSave('Mine again');
    expect(save).toHaveBeenLastCalledWith('Mine again', 'v2');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it.each([
    ['is gone', () => loadLatest.mockResolvedValue(null), messages.apiErrors.not_found],
    [
      'cannot be read',
      () => loadLatest.mockRejectedValue(new Error('x')),
      messages.common.form.errors.serverError,
    ],
  ])('keeps the text and the way on when the record %s', async (_case, arrange, copy) => {
    arrange();
    render(inIntl(<Dialog plan={OPENED} />));
    await typeAndSave('Mine');
    await userEvent.click(loadButton());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy));
    expect(nameField().value).toBe('Mine');
    expect(loadButton()).toBeEnabled();
  });

  it('forgets the conflict and the loaded version when the dialog opens again', async () => {
    const view = render(inIntl(<Dialog plan={OPENED} />));
    await typeAndSave('Mine');
    await userEvent.click(loadButton());
    await waitFor(() => expect(nameField().value).toBe('Newer'));
    await typeAndSave('Mine');
    expect(screen.getByRole('alert')).toBeInTheDocument();

    view.rerender(inIntl(<Dialog plan={OPENED} open={false} />));
    view.rerender(inIntl(<Dialog plan={OPENED} />));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(nameField().value).toBe('Opened');
  });

  it('never shows on another record', async () => {
    const view = render(inIntl(<Dialog plan={OPENED} />));
    await typeAndSave('Mine');
    view.rerender(inIntl(<Dialog plan={OTHER} />));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(nameField().value).toBe('Other');
  });

  it('is a toast in a dialog that cannot load the newer version', async () => {
    render(inIntl(<Dialog plan={OPENED} canLoad={false} />));
    await typeAndSave('Mine');
    expect(toast.error).toHaveBeenCalledWith(REASON);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// A list refreshed behind an open dialog re-renders it with the same record: the text must survive.
it('keeps what was typed when the dialog renders again', async () => {
  const view = render(inIntl(<Dialog plan={OPENED} />));
  await userEvent.clear(nameField());
  await userEvent.type(nameField(), 'Typing');
  view.rerender(inIntl(<Dialog plan={OPENED} />));
  expect(nameField().value).toBe('Typing');
});
