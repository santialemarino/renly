import { request as playwrightRequest, type Page } from '@playwright/test';

import { COMMITMENTS_GROUP, SETTINGS_GROUP } from '@/config/nav';
import { ROUTES, sharedGroupPath } from '@/config/routes';
import { DESIGN_COOKIE, DESIGN_THEME_COOKIE } from '@/designs/constants';
import { API_BASE, apiToken, WEB_BASE } from '../e2e/helpers/api';
import {
  expect,
  expectNoA11yViolations,
  openForScan,
  scanName,
  settleForScan,
  test,
} from '../e2e/helpers/axe';
import {
  accountRow,
  createAccount,
  deleteAccountByMarker,
  testMarker,
} from '../e2e/helpers/factories';
import { seedGroup } from '../e2e/helpers/group-seed';
import { NAV_TIMEOUT, sidebarRoutes } from '../e2e/helpers/navigation';
import { findSettledClipping } from '../e2e/helpers/overflow';

/*
 * The Trazo design over the real screens: what only a laid-out page can show. Its tabs, menus and phone
 * rows replace the app's own, so nothing else in the suite looks at them.
 *
 * The server must run with `DESIGN_PREVIEW=true`; every test here fails when the design does not resolve.
 */

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const DESKTOP = { width: 1440, height: 900 };

// Either side of every width where a tab joins or leaves the row, and the narrowest phone.
const DOCK_WIDTHS = [320, 390, 599, 600, 767, 768, 1023, 1024, 1119, 1120, 1440];

// One page per kind of layout this design draws its own way.
const PAGES = [
  ROUTES.dashboard,
  ROUTES.financeDashboard,
  ROUTES.expenses,
  ROUTES.accounts,
  ROUTES.investments,
  ROUTES.paymentsCalendar,
  ROUTES.creditCards,
];

const TABS = 'sheet-tabs';

async function openTrazo(page: Page, theme: 'light' | 'dark', route: string) {
  await page.context().addCookies(
    [
      [DESIGN_COOKIE, 'trazo'],
      [DESIGN_THEME_COOKIE, theme],
    ].map(([name, value]) => ({ name: name!, value: value!, url: WEB_BASE })),
  );
  await openForScan(page, route, 'es');
  await expect(
    page.locator('html'),
    'the server must run with DESIGN_PREVIEW=true',
  ).toHaveAttribute('data-design', 'trazo');
  await expect(page.getByTestId(TABS)).toBeVisible({ timeout: NAV_TIMEOUT });
}

// Of the links a visitor can see: a tab with no room stays in the document, hidden.
const hrefsIn = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .locator('a[href]')
    .evaluateAll((links) =>
      links
        .filter((link) => link.checkVisibility())
        .map((link) => new URL((link as HTMLAnchorElement).href).pathname),
    );

// How many parts of a table the browser exposes, read from its own accessibility tree.
async function spokenTable(page: Page) {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send('Accessibility.getFullAXTree');
  await session.detach();
  const count = (...roles: string[]) =>
    nodes.filter(({ role, ignored }) => !ignored && roles.includes(role?.value)).length;
  return {
    columnheader: count('columnheader'),
    cell: count('cell', 'gridcell'),
    row: count('row'),
  };
}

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

  test('from 600 px the tabs are whole words that fill the bar', async ({ page }) => {
    await openTrazo(page, 'light', ROUTES.dashboard);
    for (const width of [600, 660, 767]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(async () => {
        const [gap, tabs, words] = await page.evaluate((testId) => {
          const dock = document.querySelector(`[data-testid="${testId}"]`)!;
          const tabs = [...dock.children].filter((tab) => tab.getBoundingClientRect().width > 0);
          const quickAdd = document.querySelector('[data-testid="quick-add-trigger"]')!;
          return [
            quickAdd.getBoundingClientRect().left - tabs.at(-1)!.getBoundingClientRect().right,
            tabs.length,
            tabs.filter((tab) => tab.querySelector('.tz-tab-full')?.checkVisibility()).length,
          ];
        }, TABS);
        expect(gap, `room left at ${width}px`).toBeLessThanOrEqual(12);
        expect(words, `whole words at ${width}px`).toBe(tabs);
      }).toPass({ timeout: 5_000 });
    }
  });

  test('a theme change shows its colours at once', async ({ page }) => {
    await openTrazo(page, 'light', ROUTES.dashboard);
    const switcher = page.getByTestId('design-switcher');
    await switcher.locator('button[aria-expanded]').click();
    const colours = await switcher
      .locator('button[aria-pressed="false"]')
      .evaluate(async (button: HTMLButtonElement) => {
        const read = () =>
          ['body', 'main button[data-size][data-variant]', '.tz-page-header h1'].map((selector) => {
            const { color, backgroundColor } = getComputedStyle(document.querySelector(selector)!);
            return `${color} ${backgroundColor}`;
          });
        const changed = new Promise((resolve) => {
          new MutationObserver(resolve).observe(document.documentElement, {
            attributeFilter: ['data-theme'],
          });
        });
        button.click();
        await changed;
        const first = read();
        await new Promise((resolve) => setTimeout(resolve, 600));
        return { first, last: read() };
      });
    expect(colours.first).toEqual(colours.last);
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

          const { clipped, matched } = await findSettledClipping(page, '[data-money]');
          // An account with no holdings has no figure on the investments page.
          if (route !== ROUTES.investments) {
            expect(matched, `no figure to measure on ${route}`).toBeGreaterThan(0);
          }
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
    await expect(rows, 'the account needs an expense to show').not.toHaveCount(0);
    const table = page.locator('[data-slot="table-container"]:has([data-list="expenses"])');

    // What the browser itself tells a screen reader, whatever the layout did to the table.
    const spoken = await spokenTable(page);
    expect(spoken.columnheader).toBe(await table.locator('th').count());
    expect(spoken.cell).toBe(await table.locator('td').count());
    expect(spoken.row).toBe(await table.locator('tr').count());

    expect(
      await table.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
    await rows.first().locator('[data-money]').first().scrollIntoViewIfNeeded();
    await expect(rows.first().locator('[data-money]').first()).toBeInViewport({ ratio: 1 });
  });

  /*
   * Every list a phone draws on two lines. What does not fit is clipped out of sight and kept for a
   * screen reader, so a control left inside would hold the keyboard's focus with nothing to show it.
   */
  test('no list scrolls sideways, loses a sort or hides a stop below a desk', async ({ page }) => {
    test.slow();
    const group = await seedGroup();
    try {
      const routes = [
        ROUTES.expenses,
        ROUTES.income,
        ROUTES.investments,
        ROUTES.investorDashboard,
        ROUTES.subscriptions,
        ROUTES.installments,
        ROUTES.paymentObligations,
        ROUTES.shared,
        sharedGroupPath(group.groupId),
      ];
      const lists = page.locator('[data-slot="table"][data-list]');
      const sorts = lists.locator('th button');
      for (const route of routes) {
        await page.setViewportSize(DESKTOP);
        await openTrazo(page, 'light', route);
        await expect(lists.first(), `no list on ${route}`).toBeVisible({ timeout: NAV_TIMEOUT });
        const wideSorts = await sorts.count();

        for (const width of [PHONE.width, 600]) {
          await page.setViewportSize({ width, height: 844 });
          const { hidden, wide, shownSorts } = await lists.evaluateAll((tables) => {
            const isClipped = (element: Element) => {
              const cell = element.closest('th, td');
              return !!cell && cell.getBoundingClientRect().width <= 1;
            };
            const name = (element: Element) =>
              `${element.closest('[data-list]')!.getAttribute('data-list')}: ${element.textContent}`;
            const stops = tables
              .flatMap((table) => [...table.querySelectorAll('button, a[href], [tabindex="0"]')])
              .filter((stop) => stop.checkVisibility({ visibilityProperty: true }));
            return {
              hidden: stops.filter(isClipped).map(name),
              wide: tables
                .filter((table) => {
                  const container = table.closest('[data-slot="table-container"]')!;
                  return container.scrollWidth - container.clientWidth > 1;
                })
                .map((table) => table.getAttribute('data-list')),
              shownSorts: stops.filter((stop) => stop.matches('th button') && !isClipped(stop))
                .length,
            };
          });
          expect(hidden, `stops nobody sees on ${route} at ${width}px`).toEqual([]);
          expect(wide, `lists wider than ${width}px on ${route}`).toEqual([]);
          expect(shownSorts, `sorts on ${route} at ${width}px`).toBe(wideSorts);
        }
      }
    } finally {
      await group.cleanup();
    }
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

  for (const [name, viewport] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    test(`the menus are accessible and give the keyboard back on a ${name} @a11y`, async ({
      page,
      makeAxeBuilder,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await openTrazo(page, 'light', ROUTES.accounts);
      const menus = viewport === PHONE ? ['more-sheets', 'account-menu'] : ['account-menu'];
      for (const menu of menus) {
        await page.getByTestId(menu).click();
        const panel = page.getByTestId(`${menu}-panel`);
        await expect(panel).toBeVisible();
        if (menu === 'more-sheets') {
          await expect(panel.locator('[aria-current="page"]')).toHaveAttribute(
            'href',
            ROUTES.accounts,
          );
        }
        await settleForScan(page);
        await expectNoA11yViolations(
          page,
          await makeAxeBuilder().analyze(),
          testInfo,
          `trazo-menu-${menu}-${name}`,
          { wholePage: false },
        );
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        await expect(page.getByTestId(menu)).toBeFocused();
      }

      // The two dialogs the shell opens: each returns to the button the visitor pressed.
      await page.getByTestId('account-menu').click();
      await page
        .getByTestId('account-menu-panel')
        .locator('button[aria-haspopup="dialog"]')
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByTestId('account-menu-panel')).toBeHidden();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(page.getByTestId('account-menu')).toBeFocused();

      await page.getByTestId('quick-add-trigger').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(page.getByTestId('quick-add-trigger')).toBeFocused();
    });
  }

  for (const [name, viewport] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    test(`the net worth leads the first screen on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openTrazo(page, 'light', ROUTES.dashboard);
      const figure = page.getByTestId('trazo-hero-figure').locator('[data-money]');
      await expect(figure).toBeInViewport({ ratio: 1 });

      // The largest type on the page, in ink and not in pencil, with its currency beside it.
      const { size, largest, isInk, text } = await figure.evaluate((element) => {
        const sizeOf = (node: Element) => parseFloat(getComputedStyle(node).fontSize);
        const probe = document.body.appendChild(document.createElement('i'));
        probe.style.color = 'var(--tz-ink)';
        const ink = getComputedStyle(probe).color;
        probe.remove();
        return {
          size: sizeOf(element),
          largest: Math.max(
            ...[...document.querySelectorAll('[data-money], h1, h2, h3')].map(sizeOf),
          ),
          isInk: getComputedStyle(element).color === ink,
          text: element.textContent ?? '',
        };
      });
      expect(size).toBe(largest);
      expect(isInk).toBe(true);
      expect(text).toMatch(/[A-Z]{3}$/);

      // The ledger closes on the same figure.
      const total = page.getByTestId('dashboard-metrics').locator('dl [data-money]').last();
      expect(text).toContain((await total.textContent())!);
    });
  }

  test('a chart can be walked with the keyboard and read as a table', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openTrazo(page, 'light', ROUTES.dashboard);
    const chart = page.getByTestId('trazo-chart-netWorth');
    const plot = chart.getByRole('slider');
    await plot.focus();
    const last = Number(await plot.getAttribute('aria-valuemax'));
    expect(last, 'the account needs two months of history').toBeGreaterThan(0);
    await expect(plot).toHaveAttribute('aria-valuenow', String(last));

    const latest = await plot.getAttribute('aria-valuetext');
    await page.keyboard.press('ArrowLeft');
    await expect(plot).toHaveAttribute('aria-valuenow', String(last - 1));
    expect(await plot.getAttribute('aria-valuetext')).not.toBe(latest);
    // What is seen and what is heard name the same month.
    const month = (await plot.getAttribute('aria-valuetext'))!.split(',')[0]!;
    await expect(chart.locator('.tz-readout')).toContainText(month);

    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowLeft');
    await expect(plot).toHaveAttribute('aria-valuenow', '0');
    await page.keyboard.press('End');
    await expect(plot).toHaveAttribute('aria-valuenow', String(last));

    await chart.getByRole('button', { pressed: false }).click();
    await expect(chart.locator('tbody tr')).toHaveCount(last + 1);
  });

  test('quick add starts with the amount and keeps its button in view', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openTrazo(page, 'light', ROUTES.dashboard);
    await page.getByTestId('quick-add-trigger').click();
    const dialog = page.getByRole('dialog');
    const amount = dialog.locator('.tz-quick-figure input');
    await expect(amount).toBeVisible({ timeout: NAV_TIMEOUT });
    await expect(amount).toBeFocused();
    const submit = dialog.locator('button[type="submit"]');
    await expect(submit).toBeInViewport({ ratio: 1 });

    await page.keyboard.type('123456789012');
    expect(
      await amount.evaluate((element) => element.scrollWidth - element.clientWidth),
      'a long amount is cut',
    ).toBeLessThanOrEqual(1);

    // The last field of the form, scrolled to, still leaves the button where it was.
    await dialog.getByTestId('expense-form-notes').scrollIntoViewIfNeeded();
    await expect(submit).toBeInViewport({ ratio: 1 });
  });

  test('a reconciliation ends on the figures it saved, and can be seen again', async ({
    page,
    makeAxeBuilder,
  }, testInfo) => {
    const marker = testMarker('trazo-moment');
    await page.setViewportSize(DESKTOP);
    await openTrazo(page, 'light', ROUTES.accounts);
    try {
      await createAccount(page, marker, '1000');
      const reconcile = async (balance: string) => {
        await accountRow(page, marker).getByTestId('account-reconcile').click();
        await page.getByTestId('account-reconcile-balance').fill(balance);
        await page.getByTestId('account-reconcile-submit').click();
      };
      const moment = page.getByTestId('trazo-moment');

      await reconcile('1250');
      await expect(moment).toBeVisible({ timeout: NAV_TIMEOUT });
      const amounts = moment.locator('dl [data-money]');
      await expect(amounts).toHaveText([/^1[.,]?000/, /^1[.,]?250/, /^\+250/]);

      // Nothing says it is checked while the ink is still on its way.
      const opacityAt = (ms: number) =>
        moment.evaluate((element, ms) => {
          for (const animation of element.getAnimations({ subtree: true })) {
            animation.pause();
            animation.currentTime = ms;
          }
          return ['.tz-moment-check', '.tz-scene-checked'].map(
            (selector) => getComputedStyle(element.querySelector(selector)!).opacity,
          );
        }, ms);
      await moment.getByRole('button').first().click();
      expect(await opacityAt(1_200)).toEqual(['0', '0']);
      expect(await opacityAt(2_500)).toEqual(['1', '1']);
      await expect(moment.getByRole('status')).toContainText(/(verificado el|checked on) .*\d{4}/i);
      await settleForScan(page);
      await expectNoA11yViolations(
        page,
        await makeAxeBuilder().analyze(),
        testInfo,
        'trazo-moment',
        { wholePage: false },
      );

      // With reduced motion the drawing is finished from the start, the red measure included.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await moment.getByRole('button').first().click();
      expect(
        await moment
          .locator('.tz-moment-sheet')
          .evaluate((sheet) => sheet.getAnimations({ subtree: true }).length),
      ).toBe(0);
      await page.emulateMedia({ reducedMotion: 'no-preference' });

      await moment.getByRole('button').last().click();
      await expect(moment).toBeHidden();

      // The day's second check replaces the first, and finds what Renly had: it says so, with no zero.
      await reconcile('1000');
      await expect(moment).toBeVisible({ timeout: NAV_TIMEOUT });
      await expect(moment).toContainText(/ninguna|none/i);
      await expect(amounts).toHaveCount(2);
      await moment.getByRole('button').last().click();
      await expect(moment).toBeHidden();

      // The switcher draws the page again, and the last check with it.
      const switcher = page.getByTestId('design-switcher');
      await switcher.locator('button[aria-expanded]').click();
      await switcher.locator('button:not([aria-expanded], [aria-pressed])').click();
      await expect(moment).toBeVisible({ timeout: NAV_TIMEOUT });
      await expect(amounts).toHaveText([/^1[.,]?000/, /^1[.,]?000/]);
      await page.keyboard.press('Escape');
      await expect(moment).toBeHidden();
    } finally {
      await deleteAccountByMarker(page, marker);
    }
  });

  test('a card statement is dated by the day it was checked, not by its period', async ({
    page,
  }) => {
    const marker = testMarker('trazo-card');
    const api = await playwrightRequest.newContext();
    const headers = { Authorization: `Bearer ${await apiToken()}` };
    const isoDaysAgo = (days: number) =>
      new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const post = async (path: string, data: object): Promise<{ id: number }> => {
      const response = await api.post(`${API_BASE}${path}`, { headers, data });
      expect(response.ok(), `POST ${path}: ${response.status()} ${await response.text()}`).toBe(
        true,
      );
      return response.json();
    };
    // Closed ten days ago, so its last statement ended on a day that is neither today nor near it.
    const closingDay = Math.min(28, new Date(isoDaysAgo(10)).getUTCDate());
    const card = await post('/credit-cards', {
      name: marker,
      currency: 'ARS',
      closing_day: closingDay,
      due_day: closingDay,
    });
    const expense = await post('/expenses', {
      date: isoDaysAgo(45),
      amount: '1000.00',
      currency: 'ARS',
      category: 'food',
      notes: marker,
      payment_method: 'credit_card',
      credit_card_id: card.id,
    });
    try {
      await page.setViewportSize(DESKTOP);
      await openTrazo(page, 'light', ROUTES.creditCards);
      const row = page.getByRole('row').filter({ hasText: marker });
      await row.locator('button[aria-expanded]').click();
      const statement = page
        .locator('tr:has([data-tz-mark]):not(:has(tr))')
        .filter({ has: page.getByRole('button', { name: /^(Conciliar|Reconcile)$/ }) })
        .first();
      const saved = page.waitForResponse((response) => response.request().method() === 'POST');
      await statement.getByRole('button').click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('input[inputmode="decimal"]').fill('1200');
      await dialog.locator('button[type="submit"]').click();
      await saved;

      const moment = page.getByTestId('trazo-moment');
      await expect(moment).toBeVisible({ timeout: NAV_TIMEOUT });
      const listed = await api.get(`${API_BASE}/credit-cards/${card.id}/statements?currency=ARS`, {
        headers,
      });
      const [reconciled] = (
        (await listed.json()) as { period_end: string; reconciliation: object | null }[]
      ).filter(({ reconciliation }) => reconciliation !== null);
      const spoken = (date: string, timeZone: string) =>
        new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', timeZone }).format(
          new Date(date),
        );
      const timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
      const text = (await moment.getByRole('status').textContent())!;
      const dayIn = (words: string) => words.match(/\d+/)![0];
      expect(dayIn(text)).toBe(dayIn(spoken(new Date().toISOString(), timeZone)));
      expect(dayIn(text)).not.toBe(dayIn(spoken(`${reconciled!.period_end}T12:00:00Z`, 'UTC')));
      await expect(moment.locator('dl [data-money]')).toHaveCount(3);
      await page.keyboard.press('Escape');

      // The row it was opened from says the same day.
      await expect(page.locator('[data-tz-mark="checked"]').first()).toContainText(dayIn(text));
    } finally {
      const statements = (await (
        await api.get(`${API_BASE}/credit-cards/${card.id}/statements?currency=ARS`, { headers })
      ).json()) as { reconciliation: { id: number } | null }[];
      for (const { reconciliation } of statements) {
        if (reconciliation)
          await api.delete(
            `${API_BASE}/credit-cards/${card.id}/reconciliations/${reconciliation.id}`,
            { headers },
          );
      }
      await api.delete(`${API_BASE}/expenses/${expense.id}`, { headers });
      await api.delete(`${API_BASE}/credit-cards/${card.id}`, { headers });
      await api.dispose();
    }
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
