import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { usePageWrites } from '@/lib/hooks/use-page-writes';

/* When a page is read again: after a change, never with a write under way, and once however many ended. */

const refreshPage = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: refreshPage }) }));

// A write left unanswered until the returned function is called.
function start(writes: ReturnType<typeof usePageWrites>) {
  let answer: (result: 'ok' | 'failed') => void = () => {};
  const done = writes.write(() => new Promise<'ok' | 'failed'>((resolve) => (answer = resolve)));
  return (result: 'ok' | 'failed') =>
    act(async () => {
      answer(result);
      await done;
      writes.refresh();
    });
}

beforeEach(() => void refreshPage.mockReset());

describe('usePageWrites', () => {
  it('reads the page once, after the last of the writes under way', async () => {
    const { result } = renderHook(() => usePageWrites());
    const [first, second] = [start(result.current), start(result.current)];
    await first('ok');
    expect(refreshPage).not.toHaveBeenCalled();
    await second('failed');
    expect(refreshPage).toHaveBeenCalledTimes(1);
  });

  it('has nothing to read after a write that failed', async () => {
    const { result } = renderHook(() => usePageWrites());
    await start(result.current)('failed');
    expect(refreshPage).not.toHaveBeenCalled();
  });

  it('reads a page out of date at once, or after the write under way even if it fails', async () => {
    const { result } = renderHook(() => usePageWrites());
    act(() => result.current.reread());
    expect(refreshPage).toHaveBeenCalledTimes(1);
    const answer = start(result.current);
    act(() => result.current.reread());
    expect(refreshPage).toHaveBeenCalledTimes(1);
    await answer('failed');
    expect(refreshPage).toHaveBeenCalledTimes(2);
  });
});
