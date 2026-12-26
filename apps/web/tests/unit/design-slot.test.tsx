import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryFormLead } from '@/app/(protected)/_components/entry-form-lead';
import { DESIGN_COOKIE, DESIGN_THEME_COOKIE } from '@/designs/constants';
import { DesignSlotsContext } from '@/designs/design-context';
import { DesignProvider } from '@/designs/design-provider';
import { DesignSlot } from '@/designs/design-slot';
import { TableRowMark } from '@/designs/table-row-mark';
import type { DesignSlots } from '@/designs/types';
import { useReconcileMoment } from '@/designs/use-reconcile-moment';
import messages from '../../translations/en.json';
import { slots as fixtureSlots } from '../fixtures/designs/fixture/slots';

vi.mock('@/designs/slot-loaders', () => ({
  SLOT_LOADERS: { fixture: () => import('../fixtures/designs/fixture/slots') },
}));

// The running jsdom, which Vitest leaves on the global.
interface JsdomHandle {
  virtualConsole: {
    removeAllListeners: (event: string) => void;
    on: (event: string, listener: (error: Error) => void) => void;
  };
}

const TODAY_LOOK = '<span class="a">Renly</span><i>x</i>';

function Wordmark() {
  return (
    <DesignSlot name="wordmark" brandName="Renly" size="md">
      <span className="a">Renly</span>
      <i>x</i>
    </DesignSlot>
  );
}

const withSlots = (slots: DesignSlots | null, children: React.ReactNode) => (
  <DesignSlotsContext.Provider value={slots}>{children}</DesignSlotsContext.Provider>
);

describe('DesignSlot', () => {
  it('returns today’s look untouched with no design', () => {
    expect(render(<Wordmark />).container.innerHTML).toBe(TODAY_LOOK);
    expect(render(withSlots(null, <Wordmark />)).container.innerHTML).toBe(TODAY_LOOK);
  });

  it('returns it untouched when the design leaves the slot out', () => {
    expect(render(withSlots({}, <Wordmark />)).container.innerHTML).toBe(TODAY_LOOK);
  });

  it('draws the design’s component from the slot’s own props', () => {
    render(withSlots(fixtureSlots, <Wordmark />));
    expect(screen.getByTestId('fixture-wordmark').textContent).toBe('Renly md');
    expect(screen.queryByText('x')).toBeNull();
  });

  it('hands the component today’s look, to wrap', () => {
    render(
      withSlots(
        fixtureSlots,
        <DesignSlot name="pageHeader" title="Accounts" subtitle="All of them">
          <h1>Accounts</h1>
        </DesignSlot>,
      ),
    );
    expect(screen.getByTestId('fixture-header').innerHTML).toBe('<h1>Accounts</h1>');
  });
});

describe('TableRowMark', () => {
  const getProvenance = vi.fn(() => ({ status: 'checked', asOf: '2026-12-20', days: 6 }) as const);
  const mark = <TableRowMark kind="account" getProvenance={getProvenance} />;

  it('works nothing out, and adds nothing, with no design to draw it', () => {
    expect(render(mark).container.innerHTML).toBe('');
    expect(render(withSlots({}, mark)).container.innerHTML).toBe('');
    expect(getProvenance).not.toHaveBeenCalled();
  });

  it('hands the design the row’s provenance', () => {
    render(withSlots(fixtureSlots, mark));
    expect(screen.getByTestId('fixture-mark').textContent).toBe('account 2026-12-20');
  });
});

describe('EntryFormLead', () => {
  const fields = {
    controls: <u>controls</u>,
    date: <u>date</u>,
    currency: <u>currency</u>,
    amount: <u>amount</u>,
    getAmount: () => '',
    setAmount: () => undefined,
  };
  const rows = (element: React.ReactElement) =>
    [...render(element).container.children].map((child) =>
      child.tagName === 'DIV'
        ? [...child.children].map((field) => field.textContent)
        : child.textContent,
    );

  it('keeps today’s order in the private and the shared forms', () => {
    expect(rows(<EntryFormLead entryType="expense" {...fields} />)).toEqual([
      'controls',
      'date',
      ['currency', 'amount'],
    ]);
    expect(
      rows(<EntryFormLead entryType="income" isShared category={<u>category</u>} {...fields} />),
    ).toEqual(['controls', ['date', 'currency'], ['amount', 'category']]);
  });
});

describe('useReconcileMoment', () => {
  const figures = {
    kind: 'account',
    accountName: 'Bank',
    currencyCode: 'ARS',
    asOf: '2026-12-26',
    before: '100',
    after: '90',
    difference: '-10',
  } as const;
  const moment = (slots: DesignSlots | null, onOpenChange: (open: boolean) => void) =>
    renderHook(({ open }) => useReconcileMoment(open, onOpenChange), {
      initialProps: { open: true },
      wrapper: ({ children }) => withSlots(slots, children),
    });

  it('closes the dialog at once when no design draws it', () => {
    const onOpenChange = vi.fn();
    const { result } = moment(null, onOpenChange);
    act(() => result.current.finish(figures));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(result.current.figures).toBeNull();
  });

  it('closes it when the save came back with no figures, design or not', () => {
    const onOpenChange = vi.fn();
    const { result } = moment({ reconcileMoment: () => null }, onOpenChange);
    act(() => result.current.finish(null));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('keeps it open on the figures when one does, and forgets them on the next opening', () => {
    const onOpenChange = vi.fn();
    const { result, rerender } = moment({ reconcileMoment: () => null }, onOpenChange);
    act(() => result.current.finish(figures));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(result.current.figures).toEqual(figures);
    rerender({ open: false });
    expect(result.current.figures).toEqual(figures);
    rerender({ open: true });
    expect(result.current.figures).toBeNull();
  });
});

describe('DesignProvider', () => {
  const root = document.documentElement;
  const mounts = vi.fn();
  function Page() {
    return (
      <>
        <Wordmark />
        <input aria-label="note" ref={(node) => void (node && mounts())} />
      </>
    );
  }
  const mount = async (design: string) => {
    await act(async () => {
      render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <DesignProvider
            design={design}
            theme="light"
            options={[{ slug: 'fixture', label: 'Fixture', themes: ['light', 'dark'] }]}
          >
            <Page />
          </DesignProvider>
        </NextIntlClientProvider>,
      );
    });
    fireEvent.click(screen.getByRole('button', { name: 'Design preview' }));
  };

  beforeEach(() => mounts.mockClear());
  afterEach(() => {
    delete root.dataset.theme;
    delete root.dataset.replay;
    [DESIGN_COOKIE, DESIGN_THEME_COOKIE].forEach((name) => {
      document.cookie = `${name}=; path=/; max-age=0`;
    });
  });

  it('draws the page in the design', async () => {
    await mount('fixture');
    expect(screen.getByTestId('fixture-wordmark')).toBeTruthy();
  });

  it('draws today’s look, with no theme to choose, for current', async () => {
    await mount('current');
    expect(screen.queryByTestId('fixture-wordmark')).toBeNull();
    expect(screen.getByText('x')).toBeTruthy();
    for (const name of ['Light', 'Dark']) {
      const button = screen.getByRole<HTMLButtonElement>('button', { name });
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-pressed')).toBe('false');
    }
  });

  it('changes the theme live and remembers it', async () => {
    await mount('fixture');
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(root.dataset.theme).toBe('dark');
    expect(document.cookie).toContain(`${DESIGN_THEME_COOKIE}=dark`);
    expect(screen.getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true');
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('remounts the page to replay its motion', async () => {
    await mount('fixture');
    fireEvent.click(screen.getByRole('button', { name: 'Replay motion' }));
    expect(mounts).toHaveBeenCalledTimes(2);
    expect(root.dataset.replay).toBe('1');
  });

  it('remembers another design and loads it from the server', async () => {
    // jsdom cannot navigate: it reports the attempt, and that report is the evidence of the reload.
    const { virtualConsole } = (globalThis as unknown as { jsdom: JsdomHandle }).jsdom;
    const reported = vi.fn();
    virtualConsole.removeAllListeners('jsdomError');
    virtualConsole.on('jsdomError', (error) => reported(error.message));
    await mount('current');
    fireEvent.change(screen.getByRole('combobox', { name: 'Design' }), {
      target: { value: 'fixture' },
    });
    expect(document.cookie).toContain(`${DESIGN_COOKIE}=fixture`);
    expect(reported).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('navigation'));
  });

  it('closes on Escape and gives the focus back', async () => {
    await mount('fixture');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Design preview' }));
  });
});
