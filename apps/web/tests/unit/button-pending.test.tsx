import type { ComponentProps, ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useForm } from 'react-hook-form';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Button, Dialog, DialogContent, DialogTitle } from '@repo/ui/components';

/*
 * A button's `pending` state: the focus stays on Save through a refused save, and nothing pressed while
 * the save runs, or while the dialog it closed is fading out, sends the form a second time.
 */

/*
 * Radix cannot mount in this suite (a second React copy), so the dialog's parts are plain elements that stay
 * on screen closed, as the real ones do while they fade out. The real fade is checked in the browser.
 */
vi.mock('../../../../packages/ui/node_modules/@radix-ui/react-dialog', async () => {
  const { createContext, useContext } = await import('react');
  const Open = createContext(false);
  const part = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Root: ({ open, children }: { open: boolean; children: ReactNode }) => (
      <Open.Provider value={open}>{children}</Open.Provider>
    ),
    Portal: part,
    Overlay: () => null,
    Title: part,
    Description: part,
    Trigger: () => null,
    Close: () => null,
    Content: ({
      children,
      onClickCapture,
      onSubmitCapture,
      onKeyDownCapture,
    }: ComponentProps<'div'>) => (
      <div
        data-state={useContext(Open) ? 'open' : 'closed'}
        onClickCapture={onClickCapture}
        onSubmitCapture={onSubmitCapture}
        onKeyDownCapture={onKeyDownCapture}
      >
        {children}
      </div>
    ),
  };
});

const save = vi.fn<(name: string) => Promise<void>>();
let finish: () => void;

beforeEach(() => {
  save.mockReset();
  save.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
});

function Form({ onDone }: { onDone?: () => void }) {
  const form = useForm({ defaultValues: { name: 'Rent' } });
  return (
    <form
      onSubmit={form.handleSubmit(async ({ name }) => {
        await save(name);
        onDone?.();
      })}
    >
      <input aria-label="name" {...form.register('name')} />
      <Button type="submit" pending={form.formState.isSubmitting}>
        Save
      </Button>
    </form>
  );
}

const button = () => screen.getByRole('button', { name: 'Save' });

describe('a pending button', () => {
  it('keeps the focus while it waits, and the next Enter sends the form again', async () => {
    render(<Form />);
    act(() => button().focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'true'));
    expect(button()).toHaveFocus();

    await act(async () => finish());
    expect(button()).not.toHaveAttribute('aria-disabled');
    expect(button()).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('sends the form once, however it is pressed while it waits', async () => {
    render(<Form />);
    act(() => button().focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(button()).toHaveAttribute('aria-disabled', 'true'));

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    act(() => button().click());
    await userEvent.type(screen.getByLabelText('name'), '{Enter}');
    expect(save).toHaveBeenCalledOnce();
  });

  // The browser clicks the button again for each repeat it is not told to skip.
  it('takes a held Enter as one press', () => {
    render(<Form />);
    expect(fireEvent.keyDown(button(), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(button(), { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button(), { key: 'Tab', repeat: true })).toBe(true);
  });

  it('calls no handler of its own while it waits', async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button pending onClick={onClick}>
        Save
      </Button>,
    );
    act(() => button().click());
    expect(onClick).not.toHaveBeenCalled();

    rerender(
      <Button pending={false} onClick={onClick}>
        Save
      </Button>,
    );
    act(() => button().click());
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('calls no handler of the link it renders as', () => {
    const onClick = vi.fn();
    const link = (pending: boolean) => (
      <Button asChild pending={pending}>
        <a href="#next" onClick={onClick}>
          Save
        </a>
      </Button>
    );
    const { rerender } = render(link(true));
    const element = screen.getByText('Save');
    expect(element).toHaveAttribute('aria-busy', 'true');
    expect(fireEvent.click(element)).toBe(false);
    expect(onClick).not.toHaveBeenCalled();

    rerender(link(false));
    expect(element).not.toHaveAttribute('aria-busy');
    fireEvent.click(element);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('looks like a disabled one', () => {
    render(<Button pending>Save</Button>);
    expect(button()).toHaveClass('pointer-events-none', 'opacity-50');
    expect(button()).toHaveClass('disabled:pointer-events-none', 'disabled:opacity-50');
  });
});

describe('a dialog fading out', () => {
  it('sends nothing more, from Save or from a field', async () => {
    const content = (open: boolean) => (
      <Dialog open={open}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>New expense</DialogTitle>
          <Form />
        </DialogContent>
      </Dialog>
    );
    save.mockResolvedValue();
    const { rerender } = render(content(true));
    act(() => button().focus());
    await userEvent.keyboard('{Enter}');
    expect(save).toHaveBeenCalledOnce();

    rerender(content(false));
    await act(async () => button().click());
    await act(async () => {
      screen.getByLabelText<HTMLInputElement>('name').form?.requestSubmit();
    });
    expect(save).toHaveBeenCalledOnce();

    // Open again, it saves as before.
    rerender(content(true));
    await act(async () => button().click());
    expect(save).toHaveBeenCalledTimes(2);
  });
  it('still calls a caller’s own handlers, while it is open', () => {
    const onClickCapture = vi.fn();
    const onSubmitCapture = vi.fn((event: React.FormEvent) => event.preventDefault());
    const content = (open: boolean) => (
      <Dialog open={open}>
        <DialogContent
          aria-describedby={undefined}
          onClickCapture={onClickCapture}
          onSubmitCapture={onSubmitCapture}
        >
          <DialogTitle>New expense</DialogTitle>
          <form aria-label="form">
            <button type="button">Press</button>
          </form>
        </DialogContent>
      </Dialog>
    );
    const { rerender } = render(content(true));
    fireEvent.click(screen.getByText('Press'));
    fireEvent.submit(screen.getByLabelText('form'));
    rerender(content(false));
    fireEvent.click(screen.getByText('Press'));
    fireEvent.submit(screen.getByLabelText('form'));
    expect(onClickCapture).toHaveBeenCalledOnce();
    expect(onSubmitCapture).toHaveBeenCalledOnce();
  });
});

describe('an Enter held down since before a dialog opened', () => {
  it('presses nothing in it, and still types in a text', () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Delete it?</DialogTitle>
          <textarea aria-label="text" />
          <input aria-label="amount" />
          <Button>Keep</Button>
        </DialogContent>
      </Dialog>,
    );
    const held = { key: 'Enter', repeat: true };
    expect(fireEvent.keyDown(screen.getByText('Keep'), held)).toBe(false);
    expect(fireEvent.keyDown(screen.getByText('Keep'), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(screen.getByLabelText('text'), held)).toBe(true);
    // A field would send its form.
    expect(fireEvent.keyDown(screen.getByLabelText('amount'), held)).toBe(false);
    expect(fireEvent.keyDown(screen.getByLabelText('amount'), { key: 'Enter' })).toBe(true);
  });
});
