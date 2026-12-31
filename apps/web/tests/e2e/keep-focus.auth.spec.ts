import { expect, test, type Page } from '@playwright/test';

import { tabTo } from './helpers/focus';
import { waitForHydration } from './helpers/hydration';

/*
 * Where the keyboard is after pressing a button that goes away with its own card: "Clear filters", "Go
 * to the first page", "Show all" and the error page's "Try again". The browser would drop the focus to
 * the top of the document, so the next Tab would start from the skip link and the whole menu again.
 */

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const EXPENSES = '/expenses';
const DASHBOARD = '/dashboard';

// The page's own content holds the focus, and the next Tab goes on from there.
async function expectFocusInPage(page: Page) {
  const place = () =>
    page.evaluate(() => {
      const main = document.querySelector('main');
      const active = document.activeElement;
      return main?.contains(active) ? 'page' : (active?.tagName.toLowerCase() ?? 'none');
    });
  await expect.poll(place).toBe('page');
  await page.keyboard.press('Tab');
  expect(await place()).toBe('page');
}

test.describe('focus after a button removes itself (signed in)', () => {
  const CASES = [
    ['Clear filters', `${EXPENSES}?search=zzz-nothing-matches-this`, 'list-empty-clear-filters'],
    ['Go to the first page', `${EXPENSES}?page=99`, 'list-empty-first-page'],
    // Two days no account has anything in.
    [
      'Show all',
      `${DASHBOARD}?start_date=1999-01-01&end_date=1999-01-02`,
      'dashboard-empty-show-all',
    ],
  ] as const;

  for (const [name, url, testId] of CASES) {
    test(`${name} leaves it in the page`, async ({ page }) => {
      await page.goto(url);
      const button = page.getByTestId(testId).first();
      await waitForHydration(button);
      await tabTo(page, button);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId(testId)).toHaveCount(0);
      await expectFocusInPage(page);
    });
  }

  test('Try again keeps it while the page loads, and leaves it in the page', async ({ page }) => {
    await page.goto(`${EXPENSES}?date_from=not-a-date`);
    const retry = page.getByTestId('error-boundary-retry');
    await waitForHydration(retry);
    await tabTo(page, retry);

    // The next read succeeds, and waits here until released.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === EXPENSES,
      async (route) => {
        await held;
        await route.continue();
      },
    );
    await page.evaluate((path) => window.history.replaceState(null, '', path), EXPENSES);
    await page.keyboard.press('Enter');
    await expect(retry).toHaveAttribute('aria-disabled', 'true');
    await expect(retry).toBeFocused();

    release();
    await expect(retry).toHaveCount(0);
    await expectFocusInPage(page);
  });
});
