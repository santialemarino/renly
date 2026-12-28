import type { ComponentProps, ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RestoreSection } from '@/app/(protected)/data/_components/restore-section';
import { MAX_RESTORE_FILE_BYTES } from '@/lib/constants/restore';
import en from '../../translations/en.json';
import es from '../../translations/es.json';

const actions = vi.hoisted(() => ({ previewRestore: vi.fn(), confirmRestore: vi.fn() }));
vi.mock('@/app/(protected)/data/data-actions', () => actions);

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

vi.mock('@/lib/i18n/formatters', () => ({ useFormatters: () => ({ list: String }) }));

vi.mock('@repo/ui/components', () => {
  const passthrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({ children, onClick, disabled }: ComponentProps<'button'>) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    Table: passthrough,
    TableBody: passthrough,
    TableCell: passthrough,
    TableHead: passthrough,
    TableHeader: passthrough,
    TableRow: passthrough,
  };
});

const PREVIEW = {
  recognized: true,
  exportedAt: null,
  entities: [{ entity: 'expense_entries', restore: 3, skippedUnresolved: 0 }],
  skippedEntities: [],
};

function backup(size: number): File {
  const file = new File(['{}'], 'renly-export.json', { type: 'application/json' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function setup(locale: 'en' | 'es' = 'en') {
  const { container } = render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : es} timeZone="UTC">
      <RestoreSection />
    </NextIntlClientProvider>,
  );
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  return (size: number) => fireEvent.change(input, { target: { files: [backup(size)] } });
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('RestoreSection', () => {
  it('sends a file of exactly the limit', async () => {
    actions.previewRestore.mockResolvedValue({ data: PREVIEW });
    setup()(MAX_RESTORE_FILE_BYTES);
    await screen.findByText('3 rows ready to restore.');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ['en', 'This file is too big to restore. The limit is 8 MB.'],
    ['es', 'Este archivo es demasiado grande para restaurarlo. El límite es 8 MB.'],
  ] as const)('refuses one byte more without sending it (%s)', (locale, message) => {
    setup(locale)(MAX_RESTORE_FILE_BYTES + 1);
    expect(toast.error).toHaveBeenCalledWith(message);
    expect(actions.previewRestore).not.toHaveBeenCalled();
  });

  it('stops loading and says so when the preview request itself fails', async () => {
    actions.previewRestore.mockRejectedValue(new Error('Body exceeded 9mb limit.'));
    setup()(100);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.data.restore.previewError));
    expect(screen.getByText(en.data.restore.upload.cta)).toBeInTheDocument();
  });

  it('keeps the preview and says so when the restore request itself fails', async () => {
    actions.previewRestore.mockResolvedValue({ data: PREVIEW });
    actions.confirmRestore.mockRejectedValue(new Error('fetch failed'));
    setup()(100);
    const confirm = await screen.findByRole('button', { name: /^Restore/ });
    fireEvent.click(confirm);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.data.restore.confirmError));
    expect(confirm).toBeEnabled();
  });

  it('shows its own message when the action has no reason to give', async () => {
    actions.previewRestore.mockResolvedValueOnce({ error: null });
    const choose = setup();
    choose(100);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.data.restore.previewError));
    actions.previewRestore.mockResolvedValue({ data: PREVIEW });
    actions.confirmRestore.mockResolvedValue({ error: null });
    choose(100);
    fireEvent.click(await screen.findByRole('button', { name: /^Restore/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.data.restore.confirmError));
  });

  it('clears the input, so the same file can be chosen again', () => {
    const choose = setup();
    const cleared = vi.spyOn(document.querySelector('input') as HTMLInputElement, 'value', 'set');
    choose(MAX_RESTORE_FILE_BYTES + 1);
    expect(cleared).toHaveBeenCalledWith('');
  });
});
