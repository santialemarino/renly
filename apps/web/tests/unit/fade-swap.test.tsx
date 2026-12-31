import { startTransition, useState } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { FadeSwap } from '@/components/fade-swap';

/*
 * A list that empties and fills again, by a fresh read of the page (a transition), at every moment around
 * the end of the fade. The real animations run, so nothing here is wrapped in `act`.
 */

const FIRST_MS = 100;
const LAST_MS = 300;

const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeEach(() => void (env.IS_REACT_ACT_ENVIRONMENT = false));
afterEach(() => void (env.IS_REACT_ACT_ENVIRONMENT = true));

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

it('shows the first view at once, and fades another in', async () => {
  env.IS_REACT_ACT_ENVIRONMENT = true;
  const { container, rerender } = render(<FadeSwap view="list">list</FadeSwap>);
  const opacity = () => (container.firstElementChild as HTMLElement).style.opacity;
  expect(opacity()).toBe('1');
  await act(async () => rerender(<FadeSwap view="empty">empty</FadeSwap>));
  expect(container).toHaveTextContent('empty');
  expect(Number(opacity())).toBeLessThan(1);
});

it('ends on the view it was last given, however soon that came', async () => {
  const fill: (() => void)[] = [];
  const empty: (() => void)[] = [];
  function List({ index }: { index: number }) {
    const [isEmpty, setIsEmpty] = useState(false);
    empty[index] = () => setIsEmpty(true);
    fill[index] = () => startTransition(() => setIsEmpty(false));
    const view = isEmpty ? 'empty' : 'list';
    return (
      <li>
        <FadeSwap view={view}>{view}</FadeSwap>
      </li>
    );
  }
  const moments = Array.from({ length: LAST_MS - FIRST_MS }, (_, index) => FIRST_MS + index);
  const { container } = render(
    <ul>
      {moments.map((moment, index) => (
        <List key={moment} index={index} />
      ))}
    </ul>,
  );
  await sleep(50);
  empty.forEach((run) => setTimeout(run, 0));
  fill.forEach((run, index) => setTimeout(run, moments[index]));
  await sleep(LAST_MS + 700);

  const wrong = [...container.querySelectorAll('li')].flatMap((item, index) => {
    const shown = item.firstElementChild as HTMLElement | null;
    return item.textContent === 'list' && shown?.style.opacity === '1' ? [] : [moments[index]];
  });
  expect(wrong).toEqual([]);
});
