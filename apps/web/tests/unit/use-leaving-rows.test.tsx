import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useLeavingRows } from '@/lib/hooks/use-leaving-rows';

/*
 * A row leaves the screen on the click and is written behind it: a failure brings it back, focus goes to
 * the row beside it, and the page is read again once the last write under way has ended.
 */

const refreshPage = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: refreshPage }) }));

type Result = 'ok' | 'gone' | 'failed';
interface Write {
  id: number;
  answer: (result: Result) => Promise<void>;
  reject: () => Promise<void>;
}

// Every write sent, in order, each left unanswered until the test answers it.
let writes: Write[] = [];
// What each `leave` answered, in the order they ended.
let answers: (Result | null)[] = [];

function send(id: number): Promise<Result> {
  return new Promise((resolve, reject) => {
    writes.push({
      id,
      answer: (result) => act(async () => resolve(result)),
      reject: () => act(async () => reject(new Error('offline'))),
    });
  });
}

const rowsOf = (...ids: number[]) => ids.map((id) => ({ id }));

interface ListProps {
  rows: { id: number }[];
  tab?: string;
}

function List({ rows, tab = 'open' }: ListProps) {
  const { sectionRef, visible, leave, takeOff, write, refresh } = useLeavingRows({
    rows,
    tab,
    rowSelector: (id) => `[data-row="${id}"]`,
  });

  return (
    <>
      <button>outside</button>
      <section ref={sectionRef} tabIndex={-1} data-testid="section">
        {visible.map(({ id }) => (
          <div key={id} data-row={id} data-testid="row" tabIndex={-1}>
            <button
              onClick={async () => {
                answers.push(await leave(id, () => send(id)));
                refresh();
              }}
            >
              {`leave ${id}`}
            </button>
            <button
              onClick={async () => {
                await write(() => send(id));
                refresh();
              }}
            >
              {`change ${id}`}
            </button>
            <button onClick={() => takeOff(id)}>{`take off ${id}`}</button>
          </div>
        ))}
      </section>
    </>
  );
}

const shown = () => screen.queryAllByTestId('row').map((row) => Number(row.dataset.row));
const row = (id: number) => screen.getAllByTestId('row').find((el) => el.dataset.row === `${id}`)!;
const press = (name: string) => fireEvent.click(screen.getByText(name));
const pressFocused = (name: string) => {
  act(() => screen.getByText(name).focus());
  press(name);
};

beforeEach(() => {
  writes = [];
  answers = [];
  refreshPage.mockClear();
});

describe('useLeavingRows', () => {
  it('takes the row off before its write is answered, and keeps it off once it is', async () => {
    render(<List rows={rowsOf(1, 2, 3)} />);
    press('leave 2');
    expect(shown()).toEqual([1, 3]);
    expect(writes.map(({ id }) => id)).toEqual([2]);
    await writes[0]!.answer('ok');
    expect(shown()).toEqual([1, 3]);
    expect(answers).toEqual(['ok']);
  });

  it('keeps a row off when the write says it is already gone', async () => {
    render(<List rows={rowsOf(1, 2)} />);
    press('leave 2');
    await writes[0]!.answer('gone');
    expect(shown()).toEqual([1]);
    expect(answers).toEqual(['gone']);
  });

  it('brings back, in its place, only the row whose write failed', async () => {
    render(<List rows={rowsOf(1, 2, 3)} />);
    press('leave 1');
    press('leave 2');
    await writes[1]!.answer('failed');
    expect(shown()).toEqual([2, 3]);
    await writes[0]!.answer('ok');
    expect(shown()).toEqual([2, 3]);
    expect(answers).toEqual(['failed', 'ok']);
  });

  it('counts a write that throws as failed, and lets the row leave again', async () => {
    render(<List rows={rowsOf(1, 2)} />);
    press('leave 2');
    await writes[0]!.reject();
    expect(shown()).toEqual([1, 2]);
    expect(answers).toEqual(['failed']);
    press('leave 2');
    expect(shown()).toEqual([1]);
    expect(writes).toHaveLength(2);
  });

  it('ignores a second click on a row already leaving', async () => {
    render(<List rows={rowsOf(1, 2)} />);
    const button = screen.getByText('leave 2');
    // Both in one batch, so the second click still runs the handler of the first render.
    await act(async () => {
      button.click();
      button.click();
    });
    expect(writes).toHaveLength(1);
    expect(answers).toEqual([null]);
  });

  describe('focus', () => {
    it('goes to the next row', () => {
      render(<List rows={rowsOf(1, 2, 3)} />);
      pressFocused('leave 2');
      expect(row(3)).toHaveFocus();
    });

    it('goes to the previous row after the last one', () => {
      render(<List rows={rowsOf(1, 2, 3)} />);
      pressFocused('leave 3');
      expect(row(2)).toHaveFocus();
    });

    it('goes to the section when no row is left', () => {
      render(<List rows={rowsOf(1)} />);
      pressFocused('leave 1');
      expect(screen.getByTestId('section')).toHaveFocus();
    });

    it('skips a row that has already left', () => {
      render(<List rows={rowsOf(1, 2, 3)} />);
      press('leave 2');
      pressFocused('leave 1');
      expect(row(3)).toHaveFocus();
    });

    it('stays where it is when it is not in the row that leaves', () => {
      render(<List rows={rowsOf(1, 2)} />);
      act(() => screen.getByText('outside').focus());
      press('leave 1');
      expect(screen.getByText('outside')).toHaveFocus();
    });

    it('is placed when nothing has it, as after a dialog closes', () => {
      render(<List rows={rowsOf(1, 2)} />);
      expect(document.body).toHaveFocus();
      press('take off 1');
      expect(shown()).toEqual([2]);
      expect(row(2)).toHaveFocus();
      expect(writes).toEqual([]);
    });
  });

  describe('reading the page again', () => {
    it('waits for the last write under way, whatever its kind', async () => {
      render(<List rows={rowsOf(1, 2, 3)} />);
      press('leave 1');
      press('change 3');
      await writes[0]!.answer('ok');
      expect(refreshPage).not.toHaveBeenCalled();
      await writes[1]!.answer('ok');
      expect(refreshPage).toHaveBeenCalledTimes(1);
      expect(shown()).toEqual([2, 3]);
    });

    it('still happens when the last write fails after another went through', async () => {
      render(<List rows={rowsOf(1, 2)} />);
      press('leave 1');
      press('leave 2');
      await writes[0]!.answer('ok');
      await writes[1]!.answer('failed');
      expect(refreshPage).toHaveBeenCalledTimes(1);
    });

    it('happens once per change, and never for a failure alone', async () => {
      render(<List rows={rowsOf(1, 2)} />);
      press('leave 1');
      await writes[0]!.answer('failed');
      expect(refreshPage).not.toHaveBeenCalled();
      press('leave 1');
      await writes[1]!.answer('ok');
      press('leave 2');
      await writes[2]!.answer('failed');
      expect(refreshPage).toHaveBeenCalledTimes(1);
    });
  });

  describe('a new list from the server', () => {
    it('keeps hiding a row it still holds, and shows one it adds', () => {
      const { rerender } = render(<List rows={rowsOf(1, 2)} />);
      press('leave 2');
      rerender(<List rows={rowsOf(1, 2, 4)} />);
      expect(shown()).toEqual([1, 4]);
    });

    it('shows a row again once a list has come without it', async () => {
      const { rerender } = render(<List rows={rowsOf(1, 2)} />);
      press('leave 2');
      await writes[0]!.answer('ok');
      rerender(<List rows={rowsOf(1)} />);
      expect(shown()).toEqual([1]);
      rerender(<List rows={rowsOf(1, 2)} />);
      expect(shown()).toEqual([1, 2]);
    });
  });

  it('shows on another tab a row that left this one', async () => {
    const { rerender } = render(<List rows={rowsOf(1, 2)} />);
    press('leave 2');
    await writes[0]!.answer('ok');
    rerender(<List rows={rowsOf(2, 5)} tab="done" />);
    expect(shown()).toEqual([2, 5]);
    press('leave 5');
    expect(shown()).toEqual([2]);
  });
});
