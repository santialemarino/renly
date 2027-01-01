import {
  cloneElement,
  createContext,
  forwardRef,
  useContext,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { DatePickerInput } from '@/components/date-picker-input';
import messages from '../../translations/en.json';

/*
 * Every date field in the app is this one component, and picking a day must close its calendar. Left
 * open, the calendar covered the field below it and swallowed the next click (the reader had to click
 * twice to reach the next field, in every form with a date).
 *
 * Radix cannot mount in this suite (a second React copy), so the popover is a small stand-in that
 * behaves like Radix's does: controlled when given `open`, holding its own state when not. The
 * calendar is a stand-in too, with one day to pick.
 */

const PopoverState = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({
  open: false,
  setOpen: () => {},
});

vi.mock('@repo/ui/components', () => ({
  Button: forwardRef<HTMLButtonElement, ComponentProps<'button'>>(function Button(props, ref) {
    return <button type="button" ref={ref} {...props} />;
  }),
  Popover: function Popover({
    open,
    onOpenChange,
    children,
  }: {
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    children: ReactNode;
  }) {
    const [own, setOwn] = useState(false);
    const isOpen = open ?? own;
    const setOpen = (next: boolean) => {
      onOpenChange?.(next);
      if (open === undefined) setOwn(next);
    };
    return (
      <PopoverState.Provider value={{ open: isOpen, setOpen }}>{children}</PopoverState.Provider>
    );
  },
  PopoverTrigger: function PopoverTrigger({
    children,
  }: {
    children: ReactElement<{ onClick?: () => void }>;
  }) {
    const { open, setOpen } = useContext(PopoverState);
    return cloneElement(children, { onClick: () => setOpen(!open) });
  },
  PopoverContent: function PopoverContent({ children }: { children: ReactNode }) {
    const { open } = useContext(PopoverState);
    return open ? <div data-testid="calendar-popover">{children}</div> : null;
  },
  focusCalendarDay: () => {},
  Calendar: ({
    defaultMonth,
    onSelect,
  }: {
    defaultMonth: Date;
    onSelect: (date: Date | undefined) => void;
  }) => (
    <>
      <p data-testid="month">{`${defaultMonth.getFullYear()}-${defaultMonth.getMonth() + 1}`}</p>
      <button type="button" onClick={() => onSelect(new Date(2026, 10, 5))}>
        5
      </button>
      <button type="button" onClick={() => onSelect(undefined)}>
        selected day
      </button>
    </>
  ),
}));

function picker(onChange: (value: string) => void, { value = '2026-11-01', minDate = '' } = {}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <DatePickerInput value={value} minDate={minDate} onChange={onChange} data-testid="date" />
    </NextIntlClientProvider>
  );
}

describe('DatePickerInput', () => {
  it('closes once a day is picked', () => {
    const onChange = vi.fn();
    render(picker(onChange));
    fireEvent.click(screen.getByTestId('date'));
    expect(screen.getByTestId('calendar-popover')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '5' }));
    expect(onChange).toHaveBeenCalledWith('2026-11-05');
    expect(screen.queryByTestId('calendar-popover')).not.toBeInTheDocument();
  });

  it('closes, keeping the value, when the chosen day is clicked again', () => {
    const onChange = vi.fn();
    render(picker(onChange));
    fireEvent.click(screen.getByTestId('date'));
    fireEvent.click(screen.getByRole('button', { name: 'selected day' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId('calendar-popover')).not.toBeInTheDocument();
  });

  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${now.getMonth() + 1}`;
  it.each([
    ['its own day', '2026-11-01', '', '2026-11'],
    ['its own day, after the first allowed', '2026-11-01', '2026-09-15', '2026-11'],
    ['the first day allowed, when its own is before it', '2026-11-01', '2031-03-15', '2031-3'],
    ['today with no day', '', '', thisMonth],
    ['today with no day, after the first allowed', '', '2020-01-15', thisMonth],
    ['the first day allowed with no day', '', '2099-03-15', '2099-3'],
  ])('opens on the month of %s', (_, value, minDate, month) => {
    render(picker(vi.fn(), { value, minDate }));
    fireEvent.click(screen.getByTestId('date'));
    expect(screen.getByTestId('month')).toHaveTextContent(month);
  });
});
