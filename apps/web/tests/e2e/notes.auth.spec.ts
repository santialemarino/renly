import {
  request as playwrightRequest,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { A11Y_LOCALES, DAY_ROUTES } from './helpers/a11y-routes';
import { API_BASE, apiToken } from './helpers/api';
import { ADMIN_AUTH_STATE_PATH, AUTH_STATE_PATH, e2eAdminCredentials } from './helpers/auth';
import {
  expect,
  expectNoA11yViolations,
  openForScan,
  scanName,
  settleForScan,
  test,
} from './helpers/axe';
import { testMarker } from './helpers/factories';
import { waitForHydration } from './helpers/hydration';
import type { Clipping } from './helpers/overflow';
import {
  CLIPPED_MARK_ATTRIBUTE,
  findClippedText,
  isAllowedTruncation,
} from './helpers/text-clipping';
import { TEXT_SWEEP_WIDTHS } from './helpers/text-pages';

/*
 * The Notes page and the module it belongs to, "Your day".
 *
 * Someone without the module sees today's app: no switcher, no link, the not-found page on /notes and no
 * switch to turn it on. Someone with it reads, edits, finishes, puts back and deletes notes; a write that
 * fails loses nothing; and the page holds the longest text at the narrowest width.
 *
 * Only an admin can turn the module on, so the second half runs as the admin account and puts its modules
 * back afterwards. All of it is in this file, in order, because the module is one setting of one account:
 * a spec that needs it on must not run beside the one that turns it off.
 */

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const ACCOUNT = '/account';
const DASHBOARD = '/dashboard';
const NOTES = '/notes';
const DONE = '/notes?tab=done';

const NARROWEST = 320;
const PAGE_SIZE = 25;

async function apiFor(statePath: string): Promise<APIRequestContext> {
  return playwrightRequest.newContext({
    baseURL: API_BASE,
    extraHTTPHeaders: { Authorization: `Bearer ${await apiToken(statePath)}` },
  });
}

test.describe('without Your day', () => {
  test('the app shows no trace of it', async ({ page }) => {
    const api = await apiFor(AUTH_STATE_PATH);
    try {
      const settings = (await (await api.get('/settings')).json()) as { modules: string[] };
      expect(settings.modules).toEqual(['money']);

      await page.goto(DASHBOARD);
      await expect(page.getByTestId('sidebar-nav')).toBeVisible();
      await expect(page.getByTestId('quick-add-trigger')).toBeVisible();
      await expect(page.getByTestId('module-switcher')).toHaveCount(0);
      await expect(page.locator(`a[href^="${NOTES}"]`)).toHaveCount(0);

      await page.goto(ACCOUNT);
      await expect(page.getByTestId('account-name-input')).toBeVisible();
      await expect(page.getByTestId('account-modules')).toHaveCount(0);

      await page.goto(NOTES);
      await expect(page.getByTestId('not-found')).toBeVisible();

      const refused = await api.put('/settings', { data: { modules: ['money', 'day'] } });
      expect(refused.status()).toBe(403);
    } finally {
      await api.dispose();
    }
  });
});

test.describe('with Your day', () => {
  test.describe.configure({ mode: 'default' });
  test.skip(
    e2eAdminCredentials() === null,
    'E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD are unset (CI seeds an admin account)',
  );
  test.use({ storageState: ADMIN_AUTH_STATE_PATH });

  let api: APIRequestContext;
  let modulesBefore: string[] = ['money'];
  const seeded: number[] = [];

  async function setModules(modules: string[]) {
    expect((await api.put('/settings', { data: { modules } })).ok()).toBe(true);
  }

  // Saves notes in the order given, so the last one is the newest and heads the list.
  async function seed(...bodies: string[]): Promise<number[]> {
    const ids: number[] = [];
    for (const body of bodies) {
      const saved = await api.post('/notes', { data: { client_id: crypto.randomUUID(), body } });
      expect(saved.ok(), await saved.text()).toBe(true);
      ids.push(((await saved.json()) as { id: number }).id);
    }
    seeded.push(...ids);
    return ids;
  }

  async function removeSeeded() {
    for (const id of seeded.splice(0)) await api.delete(`/notes/${id}`);
  }

  const card = (page: Page, text: string): Locator =>
    page.getByTestId('note').filter({ hasText: text });
  const errorToast = (page: Page) => page.locator('[data-sonner-toast][data-type="error"]');
  /*
   * Whether a note's text really leaves its box. The clipping sweep measures every character, and in text
   * that keeps its spaces the one at the end of a line hangs past the edge: invisible, and nothing is cut.
   */
  async function wordsRunOut(page: Page, clipping: Clipping): Promise<boolean> {
    return page.locator(`[${CLIPPED_MARK_ATTRIBUTE}="${clipping.index}"]`).evaluate((element) => {
      const text = element.firstChild;
      if (!(text instanceof Text)) return true;
      const edge = element.getBoundingClientRect().right;
      return [...text.data.matchAll(/\S+/g)].some(({ 0: word, index }) => {
        const range = document.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        return [...range.getClientRects()].some(({ right }) => right > edge + 1);
      });
    });
  }
  const pill = (page: Page, index: 0 | 1) =>
    page.locator('main [role="group"]').getByRole('button').nth(index);

  async function openNotes(page: Page, path = NOTES) {
    await page.goto(path);
    await waitForHydration(pill(page, 0));
  }

  // Every write of the page is a Server Action: a POST to its own address.
  async function failWrites(page: Page) {
    await page.route(
      (url) => url.pathname === NOTES,
      (route) =>
        route.request().method() === 'POST' ? route.abort('connectionreset') : route.fallback(),
    );
  }

  test.beforeAll(async () => {
    api = await apiFor(ADMIN_AUTH_STATE_PATH);
    modulesBefore = ((await (await api.get('/settings')).json()) as { modules: string[] }).modules;
    await setModules(['money', 'day']);
  });

  test.afterEach(removeSeeded);

  test.afterAll(async () => {
    if (!api) return;
    await setModules(modulesBefore);
    await api.dispose();
  });

  test('the switch on /account brings the module and its page, and hides them again', async ({
    page,
  }) => {
    const text = testMarker('note-kept');
    await seed(text);
    const switcher = page.getByTestId('module-switcher');
    try {
      await page.goto(ACCOUNT);
      const toggle = page.getByTestId('module-switch-day');
      await expect(toggle).toBeChecked();
      await expect(switcher).toBeVisible();
      await waitForHydration(toggle);

      await toggle.click();
      await expect(switcher).toHaveCount(0);
      await page.goto(NOTES);
      await expect(page.getByTestId('not-found')).toBeVisible();

      await page.goto(ACCOUNT);
      await expect(toggle).not.toBeChecked();
      await waitForHydration(toggle);
      await toggle.click();
      await switcher.click();
      await page.locator(`[data-slot="popover-content"] a[href="${NOTES}"]`).click();
      await expect(page).toHaveURL(NOTES);

      // The note outlived the switch, and the money tools stay behind.
      await expect(card(page, text)).toBeVisible();
      await expect(page.getByTestId('sidebar-nav').locator(`a[href="${NOTES}"]`)).toBeVisible();
      await expect(page.getByTestId('quick-add-trigger')).toHaveCount(0);
    } finally {
      await setModules(['money', 'day']);
    }
  });

  test('notes are finished, put back, edited and deleted', async ({ page }) => {
    const marker = testMarker('note');
    const [first, second, third] = ['one', 'two', 'three'].map((name) => `${marker} ${name}`) as [
      string,
      string,
      string,
    ];
    await seed(first, `${second}\n\n  with an indented line`, third);
    await openNotes(page);
    await expect(page.getByTestId('note').filter({ hasText: marker })).toHaveCount(3);
    await expect(page.getByTestId('note').first()).toContainText(third);
    // Line breaks and spaces as they were typed.
    expect(await card(page, second).locator('p').innerText()).toBe(
      `${second}\n\n  with an indented line`,
    );

    // Three in a row, each before the one ahead of it is saved.
    for (const text of [first, second, third]) {
      await card(page, text).getByTestId('note-done').click();
    }
    await expect(card(page, marker)).toHaveCount(0);
    await expect
      .poll(async () => {
        const done = (await (await api.get('/notes?done=true')).json()) as {
          items: { body: string }[];
        };
        return done.items.filter(({ body }) => body.startsWith(marker)).length;
      })
      .toBe(3);

    await pill(page, 1).click();
    await expect(page).toHaveURL(DONE);
    await expect(card(page, marker)).toHaveCount(3);
    await card(page, first).getByTestId('note-put-back').click();
    await expect(card(page, marker)).toHaveCount(2);

    await pill(page, 0).click();
    await expect(card(page, marker)).toHaveCount(1);
    await card(page, first).getByTestId('note-edit').click();
    const field = page.getByTestId('note-edit-body');
    await expect(field).toHaveValue(first);
    await field.fill(`${first} edited`);
    await page.getByTestId('note-edit-save').click();
    await expect(field).toHaveCount(0);
    await expect(card(page, `${first} edited`)).toBeVisible();

    await card(page, first).getByTestId('note-delete').click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(card(page, marker)).toHaveCount(0);
    await page.reload();
    await expect(card(page, marker)).toHaveCount(0);
    await expect(errorToast(page)).toHaveCount(0);
  });

  test('a write that fails loses nothing', async ({ page }) => {
    const text = testMarker('note-failing');
    await seed(text);
    await openNotes(page);
    await failWrites(page);

    await card(page, text).getByTestId('note-done').click();
    await expect(errorToast(page)).toHaveCount(1);
    await expect(card(page, text)).toBeVisible();

    await card(page, text).getByTestId('note-edit').click();
    const field = page.getByTestId('note-edit-body');
    await field.fill(`${text} and what I just typed`);
    await page.getByTestId('note-edit-save').click();
    await expect(errorToast(page)).toHaveCount(2);
    await expect(field).toHaveValue(`${text} and what I just typed`);

    // And the same press works once the connection is back.
    await page.unroute((url) => url.pathname === NOTES);
    await page.unrouteAll();
    await page.getByTestId('note-edit-save').click();
    await expect(field).toHaveCount(0);
    await expect(card(page, `${text} and what I just typed`)).toBeVisible();
  });

  test('from the keyboard, focus moves to the note beside the one that left', async ({ page }) => {
    const marker = testMarker('note-focus');
    const [older, newer] = await seed(`${marker} older`, `${marker} newer`);
    await openNotes(page);
    await page.locator(`[data-note-id="${newer}"]`).getByTestId('note-done').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(`[data-note-id="${newer}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-note-id="${older}"]`)).toBeFocused();
  });

  test('deleting the last note of the last page goes back a page', async ({ page }) => {
    const marker = testMarker('note-page');
    const before = (await (await api.get('/notes')).json()) as { total: number };
    // Enough to leave exactly one note alone on the last page.
    const missing = PAGE_SIZE - (before.total % PAGE_SIZE) + 1;
    await seed(...Array.from({ length: missing }, (_, i) => `${marker} ${i}`));
    const last = (before.total + missing - 1) / PAGE_SIZE + 1;

    await openNotes(page, `${NOTES}?page=${last}`);
    await expect(page.getByTestId('note')).toHaveCount(1);
    await page.getByTestId('note-delete').click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(page.getByTestId('note')).toHaveCount(PAGE_SIZE);
    expect(new URL(page.url()).searchParams.get('page')).toBe(last > 2 ? String(last - 1) : null);
  });

  for (const locale of A11Y_LOCALES) {
    test(`long and unbroken text fits, down to ${NARROWEST}px (${locale})`, async ({ page }) => {
      const marker = testMarker('note-long');
      await seed(
        `${marker} words ${'some words to read '.repeat(500)}`,
        `${marker} unbroken ${'x'.repeat(9_900)}`,
        `${marker} lines\n${Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')}`,
      );
      await page
        .context()
        .addCookies([{ name: 'NEXT_LOCALE', value: locale, domain: 'localhost', path: '/' }]);
      await openNotes(page);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(card(page, marker)).toHaveCount(3);

      const failures: string[] = [];
      for (const state of ['shortened', 'whole']) {
        if (state === 'whole') {
          for (const toggle of await card(page, marker).locator('button[aria-expanded]').all()) {
            await toggle.click();
          }
          await expect(
            page.getByTestId('note').locator('button[aria-expanded="true"]'),
          ).toHaveCount(3);
        }
        for (const width of [NARROWEST, ...TEXT_SWEEP_WIDTHS]) {
          await page.setViewportSize({ width, height: 900 });
          const { clipped } = await findClippedText(page);
          for (const clipping of clipped) {
            if (isAllowedTruncation(clipping) || !(await wordsRunOut(page, clipping))) continue;
            const { text, reason } = clipping;
            failures.push(`${state} @${width}px: "${text.slice(0, 40)}" ${reason}`);
          }
          const overflow = await page.evaluate(() => {
            const main = document.querySelector('main')!;
            return Math.max(
              document.documentElement.scrollWidth - document.documentElement.clientWidth,
              main.scrollWidth - main.clientWidth,
            );
          });
          if (overflow > 0) failures.push(`${state} @${width}px: ${overflow}px of sideways scroll`);
        }
      }
      expect(failures).toEqual([]);

      // The edit box holds the same text without stretching its dialog.
      await page.setViewportSize({ width: NARROWEST, height: 900 });
      await card(page, `${marker} unbroken`).getByTestId('note-edit').click();
      const field = page.getByTestId('note-edit-body');
      await expect(field).toHaveValue(/x{9900}$/);
      const box = await field.boundingBox();
      expect(box!.x).toBeGreaterThan(0);
      expect(box!.x + box!.width).toBeLessThan(NARROWEST);
    });

    for (const route of DAY_ROUTES) {
      test(
        `${route} has no axe violations (${locale})`,
        { tag: '@a11y' },
        async ({ page, makeAxeBuilder }, info) => {
          const marker = testMarker('note-a11y');
          const [done] = await seed(`${marker} done`, `${marker} ${'long '.repeat(200)}`);
          expect((await api.post(`/notes/${done}/done`)).ok()).toBe(true);

          const scan = async (name: string, wholePage = true) =>
            expectNoA11yViolations(
              page,
              await makeAxeBuilder().analyze(),
              info,
              scanName(name, locale),
              { wholePage },
            );

          await openForScan(page, route, locale);
          await expect(card(page, marker)).toHaveCount(1);
          await scan(route);
          await openForScan(page, `${route}?tab=done`, locale);
          await expect(card(page, marker)).toHaveCount(1);
          await scan(`${route}-done`);

          await waitForHydration(card(page, marker).getByTestId('note-edit'));
          await card(page, marker).getByTestId('note-edit').click();
          await expect(page.getByTestId('note-edit-body')).toBeVisible();
          await settleForScan(page);
          await scan(`${route}-edit`, false);
        },
      );
    }

    test(
      `the switch on /account has no axe violations (${locale})`,
      { tag: '@a11y' },
      async ({ page, makeAxeBuilder }, info) => {
        await openForScan(page, ACCOUNT, locale);
        await expect(page.getByTestId('account-modules')).toBeVisible();
        await expectNoA11yViolations(
          page,
          await makeAxeBuilder().analyze(),
          info,
          scanName('account-modules', locale),
          { wholePage: true },
        );
      },
    );
  }
});
