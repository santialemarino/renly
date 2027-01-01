import { createElement, type ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Controller } from 'react-hook-form';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SnapshotFormDialog } from '@/app/(protected)/snapshots/_components/snapshot-form-dialog';
import messages from '../../translations/en.json';

/*
 * The snapshot form looks a price up for the date it is on. Refused by the rate limit, it says so rather
 * than that the price does not exist, and the snapshot can still be typed by hand and saved, even with the
 * form left on "enter as quantity", where the value is otherwise worked out and cannot be typed.
 *
 * The form's own controls are Radix ones, which cannot render here (see the testing skill), so they are
 * stood in for by plain elements and the form is submitted as the browser would.
 */

const actions = vi.hoisted(() => ({
  fetchPriceForDate: vi.fn(),
  upsertSnapshot: vi.fn(),
  createTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  deleteTransaction: vi.fn(),
}));
vi.mock('@/app/(protected)/snapshots/snapshots-actions', () => actions);
const plain = vi.hoisted(
  () =>
    ({ children }: { children?: unknown }) =>
      children ?? null,
);
vi.mock('@repo/ui/components', () => ({
  ...Object.fromEntries(
    ['DialogContent', 'DialogFooter', 'DialogHeader', 'DialogTitle', 'Label'].map((name) => [
      name,
      plain,
    ]),
  ),
  Dialog: plain,
  Checkbox: () => null,
  Button: () => null,
  Switch: ({ id, onCheckedChange }: { id: string; onCheckedChange: (on: boolean) => void }) =>
    createElement('button', {
      type: 'button',
      'data-testid': id,
      onClick: () => onCheckedChange(true),
    }),
}));
vi.mock('@/components/form', () => ({
  Form: plain,
  FormField: Controller,
  FormItem: ({ inert, children }: { inert?: boolean; children?: ReactNode }) =>
    createElement('div', { inert }, children),
  FormLabel: plain,
  FormControl: plain,
  FormMessage: () => null,
}));
vi.mock('@/components/form-combobox', () => ({ FormCombobox: () => null }));
vi.mock('@/components/styled-hint', () => ({ InfoHint: () => null, WarningHint: () => null }));
vi.mock('@/components/locale-amount-input', () => ({
  LocaleAmountInput: ({
    name,
    value,
    onChange,
  }: {
    name: string;
    value: string;
    onChange: (v: string) => void;
  }) =>
    createElement('input', {
      'data-testid': name,
      value,
      onChange: (e: { target: { value: string } }) => onChange(e.target.value),
    }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/components/date-picker-input', () => ({
  DatePickerInput: ({ value, onChange }: { value: string; onChange: (v: string) => void }) =>
    createElement('input', {
      'data-testid': 'date',
      value,
      onChange: (e: { target: { value: string } }) => onChange(e.target.value),
    }),
}));

const FORM = messages.snapshots.form;
const LIMITED = 'Too many attempts. Try again in 1 minute.';

describe('the snapshot form when a price lookup is refused', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says why, and still takes and saves a value typed by hand', async () => {
    actions.fetchPriceForDate
      .mockResolvedValueOnce({
        price: { price: 10, currency: 'USD', convertedPrice: null, convertedCurrency: null },
        message: null,
      })
      .mockResolvedValue({ price: null, message: LIMITED });
    const onSuccess = vi.fn();
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <SnapshotFormDialog
          open
          onOpenChange={vi.fn()}
          investmentId={7}
          investmentName="Apple"
          baseCurrency="USD"
          ticker="AAPL"
          category="stocks"
          cedearRatio={null}
          existingDates={['2026-01-31']}
          onSuccess={onSuccess}
        />
      </NextIntlClientProvider>,
    );
    const value = () => screen.getByTestId('value');

    fireEvent.change(screen.getByTestId('date'), { target: { value: '2026-02-27' } });
    fireEvent.click(await screen.findByTestId('quantity-mode', undefined, { timeout: 3000 }));
    expect(value().closest('[inert]')).not.toBeNull();

    fireEvent.change(screen.getByTestId('date'), { target: { value: '2026-03-31' } });
    expect(await screen.findByText(LIMITED, undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText(FORM.price.notFound)).toBeNull();
    expect(value().closest('[inert]')).toBeNull();

    fireEvent.change(value(), { target: { value: '250' } });
    fireEvent.submit(document.getElementById('snapshot-form')!);
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(actions.upsertSnapshot).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ date: '2026-03-31', value: '250' }),
    );
  });
});
