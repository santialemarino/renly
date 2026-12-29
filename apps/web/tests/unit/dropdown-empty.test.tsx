import type { ComponentProps, ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { Landmark, type LucideIcon } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { ComboboxMultiSelect } from '@/components/combobox-multi-select';
import { FormCombobox } from '@/components/form-combobox';
import en from '../../translations/en.json';

/*
 * A dropdown with nothing in it and a search that matched nothing are two facts, and each gets its own
 * text and icon: "No results found" about a list the reader has not filled blames a search.
 */

// Radix cannot mount in this suite (a second React copy). The stand-in keeps the icon it was given.
vi.mock('@repo/ui/components', () => {
  const passthrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({ children }: ComponentProps<'button'>) => <button type="button">{children}</button>,
    Command: passthrough,
    CommandEmpty: ({ icon: Icon, children }: { icon?: LucideIcon; children?: ReactNode }) => (
      <div data-testid="empty">
        {Icon && <Icon />}
        {children}
      </div>
    ),
    CommandGroup: passthrough,
    CommandInput: () => null,
    CommandItem: passthrough,
    CommandList: passthrough,
    Popover: passthrough,
    PopoverContent: passthrough,
    PopoverTrigger: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock('@/components/truncating-tooltip', () => ({
  TruncatingTooltip: ({ text }: { text: string }) => <span>{text}</span>,
}));

function wrap(children: ReactNode) {
  return render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      {children}
    </NextIntlClientProvider>,
  );
}

function multiSelect(items: { id: number; label: string }[]) {
  return wrap(
    <ComboboxMultiSelect
      items={items}
      selectedIds={[]}
      onToggle={() => {}}
      placeholder="Accounts"
      searchPlaceholder="Search"
      emptyList={{ icon: Landmark, text: 'No accounts to move' }}
    />,
  );
}

describe('ComboboxMultiSelect', () => {
  it('says what is missing when it has no items', () => {
    multiSelect([]);
    const empty = screen.getByTestId('empty');
    expect(empty).toHaveTextContent('No accounts to move');
    expect(empty.querySelector('.lucide-landmark')).not.toBeNull();
  });

  it('blames the search when it has some', () => {
    multiSelect([{ id: 1, label: 'Bank' }]);
    const empty = screen.getByTestId('empty');
    expect(empty).toHaveTextContent(en.common.combobox.empty);
    expect(empty.querySelector('.lucide-landmark')).toBeNull();
  });
});

describe('FormCombobox', () => {
  it('never shows the search icon, having no search', () => {
    wrap(<FormCombobox value="" onValueChange={() => {}} options={[]} />);
    expect(screen.getByTestId('empty').querySelector('.lucide-list-x')).not.toBeNull();
  });

  it('shows the icon and text of what is missing', () => {
    wrap(
      <FormCombobox
        value=""
        onValueChange={() => {}}
        options={[]}
        emptyText="You have no accounts yet"
        emptyIcon={Landmark}
      />,
    );
    const empty = screen.getByTestId('empty');
    expect(empty).toHaveTextContent('You have no accounts yet');
    expect(empty.querySelector('.lucide-landmark')).not.toBeNull();
  });
});
