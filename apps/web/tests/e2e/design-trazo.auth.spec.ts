import type { Page } from '@playwright/test';

import { COMMITMENTS_GROUP, SETTINGS_GROUP } from '@/config/nav';
import { ROUTES } from '@/config/routes';
import { DESIGN_COOKIE, DESIGN_THEME_COOKIE } from '@/designs/constants';
import { WEB_BASE } from './helpers/api';
import { expect, expectNoA11yViolations, openForScan, scanName, test } from './helpers/axe';
import { NAV_TIMEOUT, sidebarRoutes } from './helpers/navigation';
import { findSettledClipping } from './helpers/overflow';

/*
 * The Trazo design over the real screens: what only a laid-out page can show. Its tabs, menus and phone
 * rows replace the app's own, so nothing else in the suite looks at them.
 *
 * The design preview is off unless the server runs with `DESIGN_PREVIEW=true`; then every test here skips.
 */

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const DESKTOP = { width: 1440, height: 900 };

// Either side of every width where a tab joins or leaves the row, and the narrowest phone.
const DOCK_WIDTHS = [320, 390, 767, 768, 1023, 1024, 1119, 1120, 1440];

// One page per kind of layout this design draws its own way.
const PAGES = [ROUTES.dashboard, ROUTES.expenses, ROUTES.accounts, ROUTES.investments];

const TABS = 'sheet-tabs';

async function openTrazo(page: Page, theme: 'light' | 'dark', route: string) {
  await page.context().addCookies(
    [
      [DESIGN_COOKIE, 'trazo'],
      [DESIGN_THEME_COOKIE, theme],
    ].map(([name, value]) => ({ name: name!, value: value!, url: WEB_BASE })),
  );
  await openForScan(page, route, 'es');
  const design = await page.locator('html').getAttribute('data-design');
  test.skip(design === null, 'the server runs without DESIGN_PREVIEW=true');
  await expect(page.getByTestId(TABS)).toBeVisible({ timeout: NAV_TIMEOUT });
}

const hrefsIn = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .locator('a[href]')
    .evaluateAll((links) =>
      links.map((link) => new URL((link as HTMLAnchorElement).href).pathname),
    );

test.describe('design: Trazo', () => {
  for (const [name, viewport] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    test(`every destination of the menu is reachable on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openTrazo(page, 'light', ROUTES.snapshots);

      const reached = new Set(await hrefsIn(page, TABS));
      if (viewport === PHONE) {
        await page.getByTestId('more-sheets').click();
        for (const href of await hrefsIn(page, 'more-sheets-panel')) reached.add(href);
        await page.keyboard.press('Escape');
      } else {
        // Wide enough for every tab, a sheet of several pages lists them above the page.
        for (const href of await hrefsIn(page, 'page-tabs')) reached.add(href);
        await page.goto(ROUTES.expenses);
        await expect(page.getByTestId('page-tabs')).toBeVisible({ timeout: NAV_TIMEOUT });
        for (const href of await hrefsIn(page, 'page-tabs')) reached.add(href);
        const commitments = page
          .getByTestId(TABS)
          .locator(`a[href="${COMMITMENTS_GROUP[0]!.href}"]`);
        if ((await commitments.count()) > 0) {
          await commitments.click();
          await page.waitForURL(`**${COMMITMENTS_GROUP[0]!.href}`, { timeout: NAV_TIMEOUT });
          await expect(
            page.getByTestId('page-tabs').locator(`a[href="${COMMITMENTS_GROUP[0]!.href}"]`),
          ).toBeVisible();
          for (const href of await hrefsIn(page, 'page-tabs')) reached.add(href);
        }
      }

      await page.getByTestId('account-menu').click();
      const panel = page.getByTestId('account-menu-panel');
      await expect(panel).toBeVisible();
      for (const href of await hrefsIn(page, 'account-menu-panel')) reached.add(href);

      // An account that has not finished setting up is not offered the advanced pages.
      const isNewcomer = (await panel.locator('button[aria-expanded="false"]').count()) > 0;
      if (!isNewcomer) {
        expect(sidebarRoutes().filter((route) => !reached.has(route))).toEqual([]);
      }
      for (const { href } of SETTINGS_GROUP) expect(reached).toContain(href);
      expect(reached).toContain(ROUTES.help);

      // Feedback and logging out, then quick add at the end of the tabs.
      await expect(panel.locator('button:not([aria-expanded])[class]')).not.toHaveCount(0);
      await panel.locator('button[aria-haspopup="dialog"]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('quick-add-trigger')).toBeInViewport({ ratio: 1 });
    });
  }

  test('no tab is cut, covered or pushed off the row at any width', async ({ page }) => {
    await openTrazo(page, 'light', ROUTES.shared);
    for (const width of DOCK_WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await expect(async () => {
        const faults = await page.evaluate((tabs) => {
          const dock = document.querySelector(`[data-testid="${tabs}"]`)!;
          const quickAdd = document
            .querySelector('[data-testid="quick-add-trigger"]')!
            .getBoundingClientRect();
          const boxes = [...dock.children]
            .map((tab) => ({ tab, box: tab.getBoundingClientRect() }))
            .filter(({ box }) => box.width > 0);
          return boxes.flatMap(({ tab, box }, index) => {
            const next = boxes[index + 1]?.box.left ?? quickAdd.left;
            const text = [...tab.children].map((child) => child.getBoundingClientRect());
            const visible = text.filter(({ width }) => width > 1);
            const isInside = visible.every(
              ({ left, right }) => left >= box.left - 1 && right <= box.right + 1,
            );
            return box.left >= 0 && box.right <= next + 1 && isInside ? [] : [tab.textContent];
          });
        }, TABS);
        expect(faults, `at ${width}px`).toEqual([]);
      }).toPass({ timeout: 5_000 });
    }
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const viewport of [PHONE, TABLET, DESKTOP]) {
      test(`${theme} at ${viewport.width}px: nothing cut, nothing past the edge, accessible @a11y`, async ({
        page,
        makeAxeBuilder,
      }, testInfo) => {
        test.slow();
        await page.setViewportSize(viewport);
        for (const route of PAGES) {
          await openTrazo(page, theme, route);

          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow, `${route} is wider than the screen`).toBeLessThanOrEqual(1);

          const { clipped } = await findSettledClipping(page, '[data-money]');
          expect(
            clipped.map(({ text, reason }) => `${text}: ${reason}`),
            `figures cut on ${route}`,
          ).toEqual([]);

          await expectNoA11yViolations(
            page,
            await makeAxeBuilder().analyze(),
            testInfo,
            `trazo-${theme}-${viewport.width}-${scanName(route, 'es')}`,
            { wholePage: false },
          );
        }
      });
    }
  }

  test('a row on a phone fits the screen, with its amount in view', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openTrazo(page, 'light', ROUTES.expenses);
    const rows = page.locator(
      '[data-list="expenses"] tbody tr:has([data-money]):has(td:nth-child(3))',
    );
    test.skip((await rows.count()) === 0, 'the account has no expenses');
    const table = page.locator('[data-slot="table-container"]:has([data-list="expenses"])');
    expect(
      await table.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
    await rows.first().locator('[data-money]').first().scrollIntoViewIfNeeded();
    await expect(rows.first().locator('[data-money]').first()).toBeInViewport({ ratio: 1 });
  });

  test('keyboard focus is drawn on every stop of the shell', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openTrazo(page, 'dark', ROUTES.accounts);
    await page.getByTestId('cookie-consent').getByRole('button').click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const unmarked: string[] = [];
    let stops = 0;
    for (let press = 0; press < 24; press += 1) {
      await page.keyboard.press('Tab');
      const { name, isMarked } = await page.evaluate(() => {
        const isDrawn = (element: Element | null) => {
          if (!element) return false;
          const { outlineStyle, outlineWidth } = getComputedStyle(element);
          return outlineStyle === 'solid' && parseFloat(outlineWidth) >= 2;
        };
        const active = document.activeElement;
        return {
          name: `${active?.tagName} ${active?.getAttribute('aria-label') ?? active?.textContent}`,
          // A field draws it on its frame, around the input and what sits inside with it.
          isMarked: isDrawn(active) || isDrawn(active?.parentElement ?? null),
        };
      });
      // The page itself, once per lap, and a dev server's own badge.
      if (/^(BODY|NEXTJS-PORTAL)/.test(name)) continue;
      stops += 1;
      if (!isMarked) unmarked.push(name);
    }
    expect(stops).toBeGreaterThan(15);
    expect(unmarked).toEqual([]);
  });

  test('reduced motion opens paper in place; without it, it rises', async ({ page }) => {
    const openingFrames = async () => {
      await page.getByTestId('account-menu').click();
      const panel = page.getByTestId('account-menu-panel');
      await expect(panel).toBeVisible();
      const durations = await panel.evaluate((element) =>
        getComputedStyle(element).animationDuration.split(',').map(parseFloat),
      );
      await page.keyboard.press('Escape');
      return Math.max(...durations);
    };
    await page.setViewportSize(DESKTOP);
    await openTrazo(page, 'light', ROUTES.accounts);
    expect(await openingFrames()).toBeGreaterThan(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await openingFrames()).toBe(0);
  });
});
