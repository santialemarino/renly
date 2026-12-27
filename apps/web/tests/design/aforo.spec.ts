import { request as playwrightRequest, type Page } from '@playwright/test';

import { SETTINGS_GROUP } from '@/config/nav';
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
import { seedMoney } from '../e2e/helpers/money-seed';
import { NAV_TIMEOUT, sidebarRoutes } from '../e2e/helpers/navigation';
import { findSettledClipping } from '../e2e/helpers/overflow';

/*
 * The Aforo design over the real screens: what only a laid-out page can show. Its places, menus and
 * phone rows replace the app's own, so nothing else in the suite looks at them.
 *
 * The server must run with `DESIGN_PREVIEW=true`; every test here fails when the design does not resolve.
 */

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const DESKTOP = { width: 1440, height: 900 };

// Either side of every width where the bar changes what it holds, and the narrowest phone.
const BAR_WIDTHS = [320, 359, 360, 390, 639, 640, 999, 1000, 1239, 1240, 1440];

// One page of each place, whose strip lists the rest of it.
const PLACES = [ROUTES.dashboard, ROUTES.expenses, ROUTES.accounts, ROUTES.shared];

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

const TABS = 'places';

async function openAforo(page: Page, theme: 'light' | 'dark', route: string) {
  await page.context().addCookies(
    [
      [DESIGN_COOKIE, 'aforo'],
      [DESIGN_THEME_COOKIE, theme],
    ].map(([name, value]) => ({ name: name!, value: value!, url: WEB_BASE })),
  );
  await openForScan(page, route, 'es');
  await expect(
    page.locator('html'),
    'the server must run with DESIGN_PREVIEW=true',
  ).toHaveAttribute('data-design', 'aforo');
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

test.describe('design: Aforo', () => {
  for (const [name, viewport] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    test(`every destination of the menu is reachable on a ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openAforo(page, 'light', ROUTES.snapshots);

      const reached = new Set(await hrefsIn(page, TABS));
      for (const href of PLACES) {
        // Client navigation, as a visitor moves: the bar stays and the strip under it changes.
        // By keyboard: a dev server's own badge sits over the first of them on a phone.
        await page.getByTestId(TABS).locator(`a[href="${href}"]`).press('Enter');
        await page.waitForURL(`**${href}`, { timeout: NAV_TIMEOUT });
        if (href === ROUTES.shared) continue;
        const strip = page.getByTestId('page-tabs');
        await expect(strip.locator(`a[href="${href}"]`).first()).toBeAttached();
        const fold = strip.locator('summary');
        if (await fold.isVisible()) await fold.click();
        for (const shown of await hrefsIn(page, 'page-tabs')) reached.add(shown);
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

      // Feedback and logging out, then quick add, always in reach.
      await expect(panel.locator('button:not([aria-expanded])[class]')).not.toHaveCount(0);
      await panel.locator('button[aria-haspopup="dialog"]').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('quick-add-trigger')).toBeInViewport({ ratio: 1 });
    });
  }

  test('nothing in the bar is cut, covered or pushed off it at any width', async ({ page }) => {
    await openAforo(page, 'light', ROUTES.shared);
    for (const width of BAR_WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await expect(async () => {
        const faults = await page.evaluate(() => {
          const parts = [
            ...document.querySelectorAll(
              '.af-bar > *:not(nav), .af-places a, .af-zero-control button',
            ),
          ]
            .filter((part) => part.checkVisibility())
            .map((part) => ({ part, box: part.getBoundingClientRect() }))
            .filter(({ box }) => box.width > 1);
          const name = (part: Element) =>
            part.getAttribute('data-testid') ?? part.textContent ?? part.className;
          return parts.flatMap(({ part, box }) => {
            const isCut =
              box.left < -1 ||
              box.right > innerWidth + 1 ||
              (part.matches('.af-places a, button') && part.scrollWidth > part.clientWidth + 1);
            const over = parts.filter(
              (other) =>
                !other.part.contains(part) &&
                !part.contains(other.part) &&
                other.box.left < box.right - 1 &&
                other.box.right > box.left + 1 &&
                other.box.top < box.bottom - 1 &&
                other.box.bottom > box.top + 1,
            );
            return [
              ...(isCut ? [`${name(part)} is cut`] : []),
              ...over.map((other) => `${name(part)} meets ${name(other.part)}`),
            ];
          });
        });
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
          await openAforo(page, theme, route);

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
            `aforo-${theme}-${viewport.width}-${scanName(route, 'es')}`,
            { wholePage: false },
          );
        }
      });
    }
  }

  test('a row on a phone fits the screen, with its amount in view', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openAforo(page, 'light', ROUTES.expenses);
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
   * Every list a phone draws on stacked lines. What does not fit is clipped out of sight and kept for a
   * screen reader, so a control left inside would hold the keyboard's focus with nothing to show it.
   */
  test('no list on a phone scrolls sideways, loses a sort or hides a stop', async ({ page }) => {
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
        await openAforo(page, 'light', route);
        await expect(lists.first(), `no list on ${route}`).toBeVisible({ timeout: NAV_TIMEOUT });
        const wideSorts = await sorts.count();

        await page.setViewportSize(PHONE);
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
        expect(hidden, `stops nobody sees on ${route}`).toEqual([]);
        expect(wide, `lists wider than the phone on ${route}`).toEqual([]);
        expect(shownSorts, `sorts on ${route}`).toBe(wideSorts);
      }
    } finally {
      await group.cleanup();
    }
  });

  test('keyboard focus is drawn on every stop of the shell', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openAforo(page, 'dark', ROUTES.accounts);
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

  test('the page on screen shows its focus in the list of pages of a phone, in the dark', async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await openAforo(page, 'dark', ROUTES.dashboard);
    const fold = page.getByTestId('page-tabs').locator('details');
    const current = fold.locator('a[aria-current="page"]');
    await fold.locator('summary').press('Enter');
    await expect(current).toBeVisible();

    // The strongest contrast each pixel of the row's edges gains or loses when the row takes the focus.
    const box = (await current.boundingBox())!;
    const edges = async () => (await page.screenshot({ clip: box })).toString('base64');
    const still = await edges();
    await page.keyboard.press('Tab');
    await expect(current).toBeFocused();
    const focused = await edges();
    const marked = await page.evaluate(
      async ([before, after]) => {
        const lightness = async (data: string) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const { width, height } = image;
          const canvas = new OffscreenCanvas(width, height).getContext('2d')!;
          canvas.drawImage(image, 0, 0);
          const pixels = canvas.getImageData(0, 0, width, height).data;
          const linear = (index: number) => {
            const share = pixels[index]! / 255;
            return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
          };
          const at = (x: number, y: number) => {
            const index = (y * width + x) * 4;
            return 0.2126 * linear(index) + 0.7152 * linear(index + 1) + 0.0722 * linear(index + 2);
          };
          return { width, height, at };
        };
        const [one, other] = [await lightness(before!), await lightness(after!)];
        const contrast = (x: number, y: number) => {
          const [dark, light] = [one.at(x, y), other.at(x, y)].sort((a, b) => a - b);
          return (light! + 0.05) / (dark! + 0.05);
        };
        // How deep into the row an edge is looked for; its middle, where no text reaches either edge.
        const deep = Array.from({ length: 8 }, (_, index) => index);
        const [x, y] = [Math.floor(one.width * 0.7), Math.floor(one.height / 2)];
        const strongest = (points: number[][]) =>
          Math.max(...points.map(([px, py]) => contrast(px!, py!)));
        return {
          top: strongest(deep.map((step) => [x, step])),
          bottom: strongest(deep.map((step) => [x, one.height - 1 - step])),
          right: strongest(deep.map((step) => [one.width - 1 - step, y])),
          left: strongest(deep.map((step) => [step, y])),
        };
      },
      [still, focused],
    );
    for (const [edge, contrast] of Object.entries(marked)) {
      expect(contrast, `the ${edge} of the row`).toBeGreaterThanOrEqual(3);
    }
  });

  for (const [name, viewport] of Object.entries({ phone: PHONE, desktop: DESKTOP })) {
    test(`the menus are accessible and give the keyboard back on a ${name} @a11y`, async ({
      page,
      makeAxeBuilder,
    }, testInfo) => {
      await page.setViewportSize(viewport);
      await openAforo(page, 'light', ROUTES.accounts);
      await page.getByTestId('account-menu').click();
      const panel = page.getByTestId('account-menu-panel');
      await expect(panel).toBeVisible();
      await settleForScan(page);
      await expectNoA11yViolations(
        page,
        await makeAxeBuilder().analyze(),
        testInfo,
        `aforo-menu-${name}`,
        { wholePage: false },
      );
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(page.getByTestId('account-menu')).toBeFocused();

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
      await openAforo(page, 'light', ROUTES.dashboard);
      const figure = page.getByTestId('aforo-hero-figure').locator('[data-money]');
      await expect(figure).toBeInViewport({ ratio: 1 });

      // The largest type on the page, in ink, with its currency before it.
      const { size, largest, isInk, text } = await figure.evaluate((element) => {
        const sizeOf = (node: Element) => parseFloat(getComputedStyle(node).fontSize);
        const probe = document.body.appendChild(document.createElement('i'));
        probe.style.color = 'var(--af-ink)';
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
      expect(text).toMatch(/^[A-Z]{3}/);
    });
  }

  test('a net worth under the zero crosses no name and no amount', async ({ page }) => {
    test.slow();
    const seed = await seedMoney();
    const api = await playwrightRequest.newContext();
    const headers = { Authorization: `Bearer ${await apiToken()}` };
    const read = async (path: string) => {
      const response = await api.get(`${API_BASE}${path}`, { headers });
      expect(response.ok(), `GET ${path}: ${response.status()}`).toBe(true);
      return response.json();
    };
    try {
      const currency: string = (await read('/settings')).primary_currency ?? 'ARS';
      const netWorth = async () =>
        Number((await read(`/dashboard/overview?currency=${currency}`)).net_worth);
      for (const target of [-1_000_000, -3_000_000, -9_000_000]) {
        const created = await api.post(`${API_BASE}/accounts`, {
          headers,
          data: {
            name: testMarker('aforo-under'),
            type: 'bank',
            currency,
            opening_balance: (target - (await netWorth())).toFixed(2),
            opening_date: new Date().toISOString().slice(0, 10),
          },
        });
        expect(created.ok(), `POST /accounts: ${await created.text()}`).toBe(true);
        const { id } = (await created.json()) as { id: number };
        try {
          expect(await netWorth()).toBeCloseTo(target, 0);
          for (const viewport of [PHONE, DESKTOP]) {
            const at = `${target} at ${viewport.width}px`;
            await page.setViewportSize(viewport);
            await openAforo(page, 'light', ROUTES.dashboard);
            await settleForScan(page);
            const instrument = page.locator('.af-instrument');
            await instrument.evaluate((element) => element.scrollIntoView({ block: 'center' }));

            // Every line of text beside the staff, where it is painted.
            const lines = await instrument.evaluate((element) =>
              [...element.querySelectorAll('.af-parts, .af-zero-name, .af-level-name')].flatMap(
                (group) => {
                  const texts = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
                  const found = [];
                  while (texts.nextNode()) {
                    const range = document.createRange();
                    range.selectNodeContents(texts.currentNode);
                    const { x, y, width, height } = range.getBoundingClientRect();
                    if (width > 0)
                      found.push({ text: texts.currentNode.textContent!, x, y, width, height });
                  }
                  return found;
                },
              ),
            );
            expect(lines.length, at).toBeGreaterThan(4);
            const collisions = lines.flatMap((one, index) =>
              lines
                .slice(index + 1)
                .filter(
                  (other) =>
                    Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x) >
                      1 &&
                    Math.min(one.y + one.height, other.y + other.height) -
                      Math.max(one.y, other.y) >
                      1,
                )
                .map((other) => `${one.text} / ${other.text}`),
            );
            expect.soft(collisions, `text over text, ${at}`).toEqual([]);

            // Taking the level and the zero away changes no pixel of a text they do not cross.
            const rules = instrument.locator('.af-level, .af-zero');
            const shots = async () => {
              const taken: string[] = [];
              for (const { x, y, width, height } of lines)
                taken.push(
                  (await page.screenshot({ clip: { x, y, width, height } })).toString('base64'),
                );
              return taken;
            };
            const drawn = await shots();
            await rules.evaluateAll((elements) =>
              elements.forEach((element) => (element.style.visibility = 'hidden')),
            );
            const without = await shots();
            const crossed = lines.filter((_, index) => drawn[index] !== without[index]);
            expect
              .soft(
                crossed.map(({ text }) => text),
                `crossed by a line, ${at}`,
              )
              .toEqual([]);
          }
        } finally {
          await api.delete(`${API_BASE}/accounts/${id}`, { headers });
        }
      }
    } finally {
      await api.dispose();
      await seed.cleanup();
    }
  });

  test('a chart can be walked with the keyboard and read as a table', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openAforo(page, 'light', ROUTES.dashboard);
    const chart = page.getByTestId('aforo-chart-netWorth');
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
    await expect(chart.locator('.af-readout')).toContainText(month);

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
    await openAforo(page, 'light', ROUTES.dashboard);
    await page.getByTestId('quick-add-trigger').click();
    const dialog = page.getByRole('dialog');
    const amount = dialog.locator('.af-quick-figure input');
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

  test('the date of an account is asked for on one line on a phone', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await openAforo(page, 'light', ROUTES.accounts);
    await page.getByTestId('entity-list-add').click();
    const field = page.getByTestId('account-form-opening-date');
    await expect(field).toHaveText('Seleccioná una fecha', { timeout: NAV_TIMEOUT });
    const lines = await field.evaluate((element) => {
      const words = document.createRange();
      words.selectNodeContents(element.lastChild!);
      return words.getClientRects().length;
    });
    expect(lines).toBe(1);
  });

  test('a reconciliation ends on the figures it saved, and can be seen again', async ({
    page,
    makeAxeBuilder,
  }, testInfo) => {
    const marker = testMarker('aforo-moment');
    await page.setViewportSize(DESKTOP);
    await openAforo(page, 'light', ROUTES.accounts);
    try {
      await createAccount(page, marker, '1000');
      const reconcile = async (balance: string) => {
        await accountRow(page, marker).getByTestId('account-reconcile').click();
        await page.getByTestId('account-reconcile-balance').fill(balance);
        await page.getByTestId('account-reconcile-submit').click();
      };
      const moment = page.getByTestId('aforo-moment');

      await reconcile('1250');
      await expect(moment).toBeVisible({ timeout: NAV_TIMEOUT });
      const amounts = moment.locator('.af-moment-board [data-money]');
      await expect(amounts).toHaveText([/^1[.,]?000.* ARS$/, /^\+250.* ARS$/, /^ARS 1[.,]?250/]);
      await expect(moment.getByRole('status')).toContainText(/le[ií]d[oa] el .*\d{4}/i);
      await settleForScan(page);
      await expectNoA11yViolations(
        page,
        await makeAxeBuilder().analyze(),
        testInfo,
        'aforo-moment',
        { wholePage: false },
      );

      // With reduced motion the reading is taken from the start: nothing in the moment moves.
      const running = () =>
        moment.evaluate((element) => element.getAnimations({ subtree: true }).length);
      const again = moment.getByRole('button').first();
      await again.click();
      expect(await running()).toBeGreaterThan(0);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await again.click();
      expect(await running()).toBe(0);
      await page.emulateMedia({ reducedMotion: 'no-preference' });

      await moment.getByRole('button').last().click();
      await expect(moment).toBeHidden();

      // The day's second reading replaces the first, and finds what Renly had: it says so, with no zero.
      await reconcile('1000');
      await expect(moment).toBeVisible({ timeout: NAV_TIMEOUT });
      await expect(moment).toContainText(/coinciden al centavo/i);
      await expect(amounts).toHaveCount(1);
      await moment.getByRole('button').last().click();
      await expect(moment).toBeHidden();

      // The switcher draws the page again, and the last reading with it.
      const switcher = page.getByTestId('design-switcher');
      await switcher.locator('button[aria-expanded]').click();
      await switcher.locator('button:not([aria-expanded], [aria-pressed])').click();
      await expect(moment).toBeVisible({ timeout: NAV_TIMEOUT });
      await expect(amounts).toHaveText([/1[.,]?000/]);
      await page.keyboard.press('Escape');
      await expect(moment).toBeHidden();
    } finally {
      await deleteAccountByMarker(page, marker);
    }
  });

  test('the staff of a reconciliation names its unit clear of the balance on a phone', async ({
    page,
  }) => {
    const marker = testMarker('aforo-unit');
    await page.setViewportSize(PHONE);
    await openAforo(page, 'dark', ROUTES.accounts);
    try {
      await createAccount(page, marker, '12000');
      await accountRow(page, marker).getByTestId('account-reconcile').click();
      await page.getByTestId('account-reconcile-balance').fill('12500');
      await page.getByTestId('account-reconcile-submit').click();
      const moment = page.getByTestId('aforo-moment');
      const unit = moment.getByTestId('aforo-staff-unit');
      await expect(unit).toHaveText('Escala en miles de ARS', { timeout: NAV_TIMEOUT });
      const name = (await unit.boundingBox())!;
      const balance = (await moment.locator('.af-moment-after').boundingBox())!;
      const staff = (await moment.locator('.af-staff').boundingBox())!;
      expect(name.y + name.height).toBeLessThanOrEqual(balance.y);
      expect(name.x).toBeGreaterThanOrEqual(staff.x + staff.width);
    } finally {
      await deleteAccountByMarker(page, marker);
    }
  });

  test('a card statement is dated by the day it was checked, not by its period', async ({
    page,
  }) => {
    const marker = testMarker('aforo-card');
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
      await openAforo(page, 'light', ROUTES.creditCards);
      const row = page.getByRole('row').filter({ hasText: marker });
      await row.locator('button[aria-expanded]').click();
      const statement = page
        .locator('tr:has([data-af-mark]):not(:has(tr))')
        .filter({ has: page.getByRole('button', { name: /^(Conciliar|Reconcile)$/ }) })
        .first();
      const saved = page.waitForResponse((response) => response.request().method() === 'POST');
      await statement.getByRole('button').click();
      const dialog = page.getByRole('dialog');
      await dialog.locator('input[inputmode="decimal"]').fill('1200');
      await dialog.locator('button[type="submit"]').click();
      await saved;

      const moment = page.getByTestId('aforo-moment');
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
      await expect(moment.locator('.af-moment-board [data-money]')).toHaveCount(3);
      await page.keyboard.press('Escape');

      // The row it was opened from says the same day.
      await expect(page.locator('[data-af-mark="read"]').first()).toContainText(dayIn(text));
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

  test('reduced motion opens a menu in place; without it, it moves', async ({ page }) => {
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
    await openAforo(page, 'light', ROUTES.accounts);
    expect(await openingFrames()).toBeGreaterThan(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await openingFrames()).toBe(0);
  });
});
