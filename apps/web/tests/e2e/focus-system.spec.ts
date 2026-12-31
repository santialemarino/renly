import { expect, test } from '@playwright/test';

import {
  expectFocusCueDiffersFromHover,
  expectRingContrast,
  measureRing,
  tabTo,
} from './helpers/focus';

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const LANDING = '/';
const LOGIN = '/login';

/*
 * The focus system on the signed-OUT surfaces: the public layout's skip link, the default focus as the
 * auth form and the public header draw it, and the password toggle's keyboard cue. The signed-in half
 * (the protected layout, every overlay's focus return) is `focus-system.auth.spec.ts`.
 */
test.describe('focus system (signed out)', () => {
  test('the first Tab on a public page is the skip link, and it lands in main', async ({
    page,
  }) => {
    await page.goto(LANDING);
    const skip = page.getByTestId('skip-link');

    // Hidden until focused: present for a keyboard, invisible to everyone else.
    await expect(skip).toHaveCount(1);
    expect((await skip.boundingBox())?.width ?? 0).toBeLessThanOrEqual(1);

    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    expect((await skip.boundingBox())?.width ?? 0).toBeGreaterThan(40);

    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
    // The jump moved focus without leaving a fragment in the address (and a history entry behind it).
    expect(new URL(page.url()).hash).toBe('');

    // And the next stop is the page's own content, not the header that was skipped.
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() => document.querySelector('main')?.contains(document.activeElement)),
    ).toBe(true);
  });

  test('the focus line clears 3:1 where the auth form and the public header draw it', async ({
    page,
  }) => {
    await page.goto(LOGIN);
    const email = page.getByTestId('login-email-input');
    await tabTo(page, email);
    // The Input's focus is on its wrapper (`focus-within`), the element that owns the border.
    expectRingContrast(await measureRing(email.locator('xpath=..')));

    await page.goto(LANDING);
    // The header's outline "Log in" link-button: the base Button, outline variant.
    const login = page.locator(`header a[href="${LOGIN}"]`);
    await tabTo(page, login);
    expect(await login.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
    expectRingContrast(await measureRing(login));
  });

  test('a text link keeps its underline after the bump', async ({ page }) => {
    await page.goto(LOGIN);
    const link = page.locator('a[href="/forgot-password"]');
    const underline = () =>
      link.evaluate((element) => getComputedStyle(element).textDecorationColor);
    const atRest = await underline();
    await tabTo(page, link);
    await link.evaluate((element) =>
      Promise.all(element.getAnimations().map((animation) => animation.finished)),
    );
    // Drawn in the link's own colour, where at rest it is transparent.
    expect(await underline()).not.toBe(atRest);
    expect(await underline()).toBe(
      await link.evaluate((element) => getComputedStyle(element).color),
    );
  });

  test('the password toggle’s keyboard cue is not its hover cue', async ({ page }) => {
    await page.goto(LOGIN);
    const password = page.getByTestId('login-password-input');
    const toggle = password.locator('xpath=..').locator('button[aria-pressed]');
    await expectFocusCueDiffersFromHover(page, toggle, toggle.locator('span').first());
  });

  test('a button keeps an outline in high contrast mode', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('/login');
    const login = page.locator('form button[type="submit"]');
    await expect(login).toHaveCSS('outline-style', 'none');
    await tabTo(page, login);
    await expect(login).toHaveCSS('outline-style', 'solid');
    await expect(login).toHaveCSS('outline-width', '2px');
  });
});
