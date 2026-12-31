import { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { useKeepFocusNear } from '@/lib/hooks/use-keep-focus-near';

/*
 * A button that removes itself hands the focus to the closest container left on the page, and only when
 * it was pressed and still had it.
 */

interface PanelProps {
  keeps?: boolean;
  onPress?: () => void;
}

function Panel({ keeps = true, onPress }: PanelProps) {
  const [shown, setShown] = useState(true);
  const { ref, keepFocus } = useKeepFocusNear<HTMLButtonElement>();

  return (
    <div data-testid="page">
      <button>before</button>
      <div data-testid="scroller">
        <table>
          <tbody>
            <tr>
              <td>
                {shown ? (
                  <div>
                    <button
                      ref={ref}
                      onClick={() => {
                        if (keeps) keepFocus();
                        onPress?.();
                        setShown(false);
                      }}
                    >
                      clear
                    </button>
                  </div>
                ) : (
                  <button>first row</button>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

const pressClear = async (user: ReturnType<typeof userEvent.setup>) => {
  act(() => screen.getByText('clear').focus());
  await user.keyboard('{Enter}');
};

describe('useKeepFocusNear', () => {
  it('focuses the closest container that stays, never a table part', async () => {
    render(<Panel />);
    await pressClear(userEvent.setup());
    expect(screen.getByTestId('scroller')).toHaveFocus();
  });

  it('puts the next Tab on what replaced the button, and leaves the container as it was', async () => {
    const user = userEvent.setup();
    render(<Panel />);
    await pressClear(user);
    await user.tab();
    expect(screen.getByText('first row')).toHaveFocus();
    expect(screen.getByTestId('scroller')).not.toHaveAttribute('tabindex');
    expect(screen.getByTestId('scroller').style.outline).toBe('');
  });

  it('leaves the focus alone when the button was not pressed for this', async () => {
    render(<Panel keeps={false} />);
    await pressClear(userEvent.setup());
    expect(document.body).toHaveFocus();
  });

  it('does not pull back a reader who has moved on', async () => {
    render(<Panel onPress={() => screen.getByText('before').focus()} />);
    await pressClear(userEvent.setup());
    expect(screen.getByText('before')).toHaveFocus();
  });
});
