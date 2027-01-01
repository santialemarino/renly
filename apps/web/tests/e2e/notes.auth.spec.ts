import {
  request as playwrightRequest,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { A11Y_LOCALES } from './helpers/a11y-routes';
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
import { tabTo } from './helpers/focus';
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
const TASKS = '/tasks';
// A Money page that never starts the welcome tour, as the dashboard may: its dialog holds the shortcut back.
const MONEY_PAGE = '/snapshots';
const DONE = '/notes?tab=done';

// The quick save box: every button that opens it, its shortcut, and the endpoints it saves to. Control on any
// machine, because the config's Desktop Chrome says it is Windows.
const BOX_BUTTONS = '[data-testid^="quick-save-"]';
const SHORTCUT = 'Control+i';
const SAVE_ENDPOINT = '/api/notes';
const TASK_ENDPOINT = '/api/tasks';

const PHONE = { width: 390, height: 844 };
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
      await page.goto(MONEY_PAGE);
      await expect(page.locator(BOX_BUTTONS)).toHaveCount(0);
      await waitForHydration(page.getByTestId('quick-add-trigger'));
      await page.keyboard.press(SHORTCUT);
      await expect(page.getByRole('dialog')).toHaveCount(0);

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
    page.locator('main [role="group"]').getByRole('radio').nth(index);

  async function openNotes(page: Page, path = NOTES) {
    await page.goto(path);
    await waitForHydration(pill(page, 0));
  }

  /*
   * Every write of the page is a Server Action: a POST to its own address. Holds them all until `release`,
   * then fails the first `failing` of them. `sent` counts the ones that left the page.
   */
  async function holdWrites(page: Page, failing: number) {
    let release = () => {};
    const released = new Promise<void>((done) => (release = done));
    const writes = { sent: 0, release };
    await page.route(
      (url) => url.pathname === NOTES,
      async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        writes.sent += 1;
        const fails = writes.sent <= failing;
        await released;
        await (fails ? route.abort('connectionreset') : route.continue());
      },
    );
    return writes;
  }

  test.beforeAll(async () => {
    api = await apiFor(ADMIN_AUTH_STATE_PATH);
    modulesBefore = ((await (await api.get('/settings')).json()) as { modules: string[] }).modules;
    await setModules(['money', 'day']);
  });

  // The API answers one account 100 requests a minute on `/notes`, reads and writes together, and a fast
  // machine gets through several tests in one. One test may use up to 40, so it starts on a
  // new minute when fewer are left.
  test.beforeEach(async () => {
    const headers = (await api.get('/notes')).headers();
    if (Number(headers['x-ratelimit-remaining']) > 40) return;
    const reset = Number(headers['x-ratelimit-reset']) * 1000;
    test.setTimeout(test.info().timeout + 60_000);
    await new Promise((done) => setTimeout(done, Math.max(0, reset - Date.now()) + 1000));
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

  test('the menu is right for someone who flips the switch and leaves at once', async ({
    page,
  }) => {
    const switcher = page.getByTestId('module-switcher');
    try {
      await page.goto(ACCOUNT);
      const toggle = page.getByTestId('module-switch-day');
      await waitForHydration(toggle);
      // In one turn, so the page is left before the switch saves.
      await toggle.evaluate((element: HTMLElement) => {
        element.click();
        document.querySelector<HTMLElement>('a[href="/notifications/settings"]')!.click();
      });
      await expect(page).toHaveURL('/notifications/settings');
      await expect(switcher).toHaveCount(0);
      await expect(page.locator(BOX_BUTTONS)).toHaveCount(0);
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

    // Three in a row, none of them saved until the last one is off the list.
    const writes = await holdWrites(page, 0);
    for (const text of [first, second, third]) {
      await card(page, text).getByTestId('note-done').click();
    }
    await expect(card(page, marker)).toHaveCount(0);
    writes.release();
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
    await expect(page.getByRole('dialog')).toContainText(`"${first} edited"`);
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
    const writes = await holdWrites(page, Infinity);

    // Off the list at once, and back when the write fails. A double click is one write and one message.
    await card(page, text).getByTestId('note-done').dblclick();
    await expect(card(page, text)).toHaveCount(0);
    writes.release();
    await expect(card(page, text)).toBeVisible();
    await expect(errorToast(page)).toHaveCount(1);
    expect(writes.sent).toBe(1);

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

  test('an edit asks before it is dropped, however it is closed', async ({ page }) => {
    const text = testMarker('note-discard');
    await seed(text);
    await openNotes(page);
    const edit = card(page, text).getByTestId('note-edit');
    const field = page.getByTestId('note-edit-body');
    const dialog = page.getByTestId('note-edit-dialog');
    const discard = page.getByTestId('confirm-dialog-confirm');

    await edit.click();
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(field).toHaveCount(0);
    await expect(edit).toBeFocused();

    await edit.click();
    await expect(field).toBeFocused();
    await page.keyboard.type(' and more');
    await expect(field).toHaveValue(`${text} and more`);
    const closers = {
      Escape: () => page.keyboard.press('Escape'),
      'a click outside': () => page.mouse.click(5, 5),
      '✕': () => dialog.locator('[data-slot="dialog-close"]').click(),
      Cancel: () => page.getByTestId('note-edit-cancel').click(),
    };
    for (const [name, close] of Object.entries(closers)) {
      await test.step(name, async () => {
        await close();
        await expect(discard).toBeVisible();
        // The question goes and the edit stays.
        await page.keyboard.press('Escape');
        await expect(discard).toHaveCount(0);
        await expect(field).toHaveValue(`${text} and more`);
      });
    }

    await page.getByTestId('note-edit-cancel').click();
    await discard.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(edit).toBeFocused();
    await edit.click();
    await expect(field).toHaveValue(text);
  });

  test('an edit closed while it saves comes back if the save fails', async ({ page }) => {
    const text = testMarker('note-edit-closed');
    await seed(text);
    await openNotes(page);
    const writes = await holdWrites(page, 1);
    const field = page.getByTestId('note-edit-body');

    await card(page, text).getByTestId('note-edit').click();
    await field.fill(`${text} edited`);
    await page.keyboard.press('Control+Enter');
    await expect.poll(() => writes.sent).toBe(1);
    await page.getByTestId('note-edit-cancel').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    writes.release();
    await expect(errorToast(page)).toHaveCount(1);
    await expect(field).toHaveValue(`${text} edited`);
    await expect(field).toBeFocused();

    await page.keyboard.press('Control+Enter');
    await expect(field).toHaveCount(0);
    await expect(card(page, `${text} edited`)).toBeVisible();
  });

  test('a write that fails brings back its own note only', async ({ page }) => {
    const marker = testMarker('note-mixed');
    await seed(`${marker} saved`, `${marker} failed`);
    await openNotes(page);
    const writes = await holdWrites(page, 1);
    await card(page, `${marker} failed`).getByTestId('note-done').click();
    await card(page, `${marker} saved`).getByTestId('note-done').click();
    await expect(card(page, marker)).toHaveCount(0);
    writes.release();
    await expect(card(page, `${marker} failed`)).toBeVisible();
    await expect(errorToast(page)).toHaveCount(1);

    await openNotes(page, DONE);
    await expect(card(page, marker)).toHaveCount(1);
    await expect(card(page, `${marker} saved`)).toBeVisible();
  });

  test('after a delete, focus moves to the note beside it', async ({ page }) => {
    const marker = testMarker('note-delete-focus');
    const [older, newer] = await seed(`${marker} older`, `${marker} newer`);
    await openNotes(page);
    await page.locator(`[data-note-id="${newer}"]`).getByTestId('note-delete').focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('confirm-dialog-confirm').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(`[data-note-id="${newer}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-note-id="${older}"]`)).toBeFocused();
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

  test('focus goes to the note beside one that was deleted somewhere else', async ({ page }) => {
    const marker = crypto.randomUUID().slice(0, 8);
    const [beside, gone] = await seed(`${marker} beside`, `${marker} gone`);
    await openNotes(page);
    await page.locator(`[data-note-id="${gone}"]`).getByTestId('note-edit').focus();
    await page.keyboard.press('Enter');
    const text = page.getByTestId('note-edit-body');
    await expect(text).toBeFocused();
    await text.fill(`${marker} too late`);
    expect((await api.delete(`/notes/${gone}`)).ok()).toBe(true);
    await page.getByTestId('note-edit-save').click();
    await expect(page.locator(`[data-note-id="${gone}"]`)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator(`[data-note-id="${beside}"]`)).toBeFocused();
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

    test(
      `${NOTES} has no axe violations (${locale})`,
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

        await openForScan(page, NOTES, locale);
        await expect(card(page, marker)).toHaveCount(1);
        await scan(NOTES);
        await openForScan(page, DONE, locale);
        await expect(card(page, marker)).toHaveCount(1);
        await scan(`${NOTES}-done`);

        await waitForHydration(card(page, marker).getByTestId('note-edit'));
        await card(page, marker).getByTestId('note-edit').click();
        await expect(page.getByTestId('note-edit-body')).toBeVisible();
        await settleForScan(page);
        await scan(`${NOTES}-edit`, false);
      },
    );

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

  test.describe('the quick save box', () => {
    const body = (page: Page) => page.getByTestId('quick-save-body');
    const submit = (page: Page) => page.getByTestId('quick-save-submit');
    const problem = (page: Page) => page.getByTestId('quick-save').getByRole('alert');
    const marked: string[] = [];

    function mark(name: string): string {
      const marker = testMarker(name);
      marked.push(marker);
      return marker;
    }

    async function stored(marker: string): Promise<{ id: number; body: string }[]> {
      const { items } = (await (await api.get('/notes')).json()) as {
        items: { id: number; body: string }[];
      };
      return items.filter((note) => note.body.includes(marker));
    }

    async function storedTasks(
      marker: string,
    ): Promise<{ id: number; title: string; due_on: string | null }[]> {
      const { items } = (await (await api.get('/tasks')).json()) as {
        items: { id: number; title: string; due_on: string | null }[];
      };
      return items.filter((task) => task.title.includes(marker));
    }

    // The two kinds come first, then the three quick picks of the day.
    const option = (page: Page, index: 0 | 1 | 2 | 3 | 4) =>
      page.getByTestId('quick-save').getByRole('radio').nth(index);
    const [NOTE, TASK, TOMORROW, NO_DAY] = [0, 1, 3, 4] as const;

    async function openBox(page: Page, path = MONEY_PAGE) {
      await page.goto(path);
      const button = page.getByTestId('quick-save-sidebar');
      await waitForHydration(button);
      await button.click();
      await expect(body(page)).toBeFocused();
    }

    test.afterEach(async () => {
      for (const marker of marked.splice(0)) {
        for (const { id } of await stored(marker)) await api.delete(`/notes/${id}`);
        for (const { id } of await storedTasks(marker)) await api.delete(`/tasks/${id}?scope=all`);
      }
    });

    test('opens on a Money page and is ready to type before anything else happens', async ({
      page,
    }) => {
      const marker = mark('box-money');
      await page.goto(MONEY_PAGE);
      const button = page.getByTestId('quick-save-sidebar');
      await waitForHydration(button);
      // In the same turn as the click: nothing is fetched or awaited, and a phone brings its keyboard up.
      const ready = await button.evaluate((element: HTMLElement) => {
        element.focus();
        element.click();
        return document.activeElement?.getAttribute('data-testid');
      });
      expect(ready).toBe('quick-save-body');

      await page.keyboard.press('Escape');
      await expect(body(page)).toHaveCount(0);
      await expect(button).toBeFocused();

      await page.keyboard.press(SHORTCUT);
      await expect(body(page)).toBeFocused();
      await page.keyboard.type(marker);
      await submit(page).dblclick();
      await expect(page.locator('[data-sonner-toast][data-type="success"]')).toHaveCount(1);
      await expect(body(page)).toHaveCount(0);
      expect(await stored(marker)).toHaveLength(1);

      await page.keyboard.press(SHORTCUT);
      await expect(body(page)).toHaveValue('');
    });

    test('the shortcut leaves a field and an open dialog alone', async ({ page }) => {
      await page.goto(ACCOUNT);
      const name = page.getByTestId('account-name-input');
      await waitForHydration(name);
      await name.focus();
      await page.keyboard.press(SHORTCUT);
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.goto(NOTES);
      await waitForHydration(page.getByTestId('module-switcher'));
      await page.getByTestId('module-switcher').click();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await page.keyboard.press(SHORTCUT);
      await expect(body(page)).toHaveCount(0);
    });

    test('on a phone, from the top bar; the new note shows on the Notes page', async ({ page }) => {
      const marker = mark('box-notes');
      await page.setViewportSize(PHONE);
      await openNotes(page);
      await page.getByTestId('quick-save-bar').click();
      await expect(body(page)).toBeFocused();
      await body(page).fill(`${marker} first`);
      await submit(page).click();
      await expect(card(page, `${marker} first`)).toBeVisible();

      // The page's own button would be a second one here.
      await expect(page.getByTestId('quick-save-page')).toBeHidden();
      await page.getByTestId('quick-save-bar').click();
      await body(page).fill(`${marker} second`);
      await page.keyboard.press('Control+Enter');
      await expect(page.getByTestId('note').first()).toContainText(`${marker} second`);
    });

    test('its field is the one of the edit dialog', async ({ page }) => {
      const text = testMarker('note-field');
      await seed(text);
      const look = (field: Locator) =>
        field.evaluate((element) => {
          const { fontSize, height, resize, padding } = getComputedStyle(element);
          return { fontSize, height, resize, padding };
        });
      for (const [viewport, fontSize] of [
        [{ width: 1280, height: 900 }, '14px'],
        [PHONE, '16px'],
      ] as const) {
        await page.setViewportSize(viewport);
        await openNotes(page);
        await page
          .locator('[data-testid="quick-save-bar"], [data-testid="quick-save-page"]')
          .filter({ visible: true })
          .click();
        const box = await look(body(page));
        // Less than 16px and Safari zooms the page on a phone.
        expect(box.fontSize).toBe(fontSize);
        await page.getByTestId('quick-save-cancel').click();
        await expect(body(page)).toHaveCount(0);
        await card(page, text).getByTestId('note-edit').click();
        expect(await look(page.getByTestId('note-edit-body'))).toEqual(box);
      }
    });

    test('a failed save, closing and reloading all keep the text', async ({ page }) => {
      const marker = mark('box-kept');
      await openBox(page);
      await page.route(SAVE_ENDPOINT, (route) => route.abort('connectionreset'));
      await body(page).fill(marker);
      await submit(page).click();
      await expect(problem(page)).toBeVisible();
      await expect(body(page)).toHaveValue(marker);

      await page.getByTestId('quick-save-cancel').click();
      await expect(body(page)).toHaveCount(0);
      await page.unroute(SAVE_ENDPOINT);
      await openBox(page, ACCOUNT);
      await expect(body(page)).toHaveValue(marker);
      await expect(problem(page)).toHaveCount(0);
      expect(await stored(marker)).toHaveLength(0);
      await submit(page).click();
      await expect(body(page)).toHaveCount(0);
      expect(await stored(marker)).toHaveLength(1);
    });

    test('saved from the keyboard, Save keeps the focus while it waits and when it fails', async ({
      page,
    }) => {
      const marker = mark('box-focus');
      await openBox(page);
      let sent = 0;
      let fail = () => {};
      const failed = new Promise<void>((done) => (fail = done));
      await page.route(SAVE_ENDPOINT, async (route) => {
        sent += 1;
        await failed;
        await route.abort('connectionreset');
      });
      await body(page).fill(marker);
      await tabTo(page, submit(page));
      await page.keyboard.press('Enter');
      await expect(submit(page)).toHaveAttribute('aria-disabled', 'true');
      await expect(submit(page)).toBeFocused();
      await page.keyboard.press('Enter');
      fail();
      await expect(problem(page)).toBeVisible();
      await expect(submit(page)).toBeFocused();
      expect(sent).toBe(1);

      await page.unroute(SAVE_ENDPOINT);
      await page.keyboard.press('Enter');
      await expect(body(page)).toHaveCount(0);
      expect(await stored(marker)).toHaveLength(1);
    });

    // The box gives up on a save after a second instead of fifteen.
    async function shortenTimeout(page: Page) {
      await page.addInitScript(() => {
        const timeout = AbortSignal.timeout.bind(AbortSignal);
        AbortSignal.timeout = () => timeout(1_000);
      });
    }

    test('an attempt that arrives after its edited retry undoes nothing', async ({ page }) => {
      const marker = mark('box-late');
      await shortenTimeout(page);
      await openBox(page);
      let release = () => {};
      const released = new Promise<void>((done) => (release = done));
      let arrived: Promise<number> | null = null;
      await page.route(SAVE_ENDPOINT, async (route) => {
        if (arrived) return route.fallback();
        arrived = released.then(async () => (await route.fetch()).status());
        await arrived;
      });
      await body(page).fill(`${marker} milk`);
      await submit(page).click();
      await expect(problem(page)).toBeVisible();
      await body(page).fill(`${marker} milk and eggs`);
      await submit(page).click();
      await expect(body(page)).toHaveCount(0);

      release();
      expect(await arrived).toBe(201);
      expect((await stored(marker)).map((note) => note.body)).toContain(`${marker} milk and eggs`);
    });

    test('a text written over one that timed out but arrived leaves both', async ({ page }) => {
      const marker = mark('box-replaced');
      await shortenTimeout(page);
      await openBox(page);
      await page.route(SAVE_ENDPOINT, async (route) => {
        await route.fetch();
      });
      await body(page).fill(`${marker} call the plumber`);
      await submit(page).click();
      await expect(problem(page)).toBeVisible();
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await body(page).fill(`${marker} buy a present`);
      await submit(page).click();
      await expect(body(page)).toHaveCount(0);
      expect((await stored(marker)).map((note) => note.body)).toEqual([
        `${marker} buy a present`,
        `${marker} call the plumber`,
      ]);
    });

    test('a save that timed out but arrived is one note, even retried after a reload', async ({
      page,
    }) => {
      const marker = mark('box-timeout');
      await shortenTimeout(page);
      await openBox(page);
      // The note reaches the server and its answer never comes back.
      await page.route(SAVE_ENDPOINT, async (route) => {
        await route.fetch();
      });
      await body(page).fill(marker);
      await submit(page).click();
      await expect(problem(page)).toBeVisible();
      expect(await stored(marker)).toHaveLength(1);

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await openBox(page);
      await expect(body(page)).toHaveValue(marker);
      await submit(page).click();
      await expect(body(page)).toHaveCount(0);
      expect(await stored(marker)).toHaveLength(1);
    });

    test('two tabs share the draft, and neither writes over what the other saved', async ({
      page,
      context,
    }) => {
      const marker = mark('box-tabs');
      const other = await context.newPage();
      await openBox(page);
      await openBox(other);
      await body(page).fill(`${marker} one`);
      await expect(body(other)).toHaveValue(`${marker} one`);

      await submit(page).click();
      await expect(body(page)).toHaveCount(0);
      await expect(body(other)).toHaveValue('');
      await body(other).fill(`${marker} two`);
      await submit(other).click();
      await expect(body(other)).toHaveCount(0);
      expect((await stored(marker)).map((note) => note.body)).toEqual([
        `${marker} two`,
        `${marker} one`,
      ]);
    });

    test('a blank or too long text is refused, and kept', async ({ page }) => {
      await openBox(page);
      await submit(page).click();
      await expect(problem(page)).toBeVisible();
      await expect(body(page)).toBeFocused();
      const long = 'x'.repeat(10_001);
      await body(page).fill(long);
      await expect(problem(page)).toContainText('10,000');
      await submit(page).click();
      await expect(body(page)).toHaveValue(long);
      await body(page).fill('');
    });

    test('logging out clears it from the device', async ({ page, context }) => {
      await openBox(page);
      await body(page).fill('nobody else should read this');
      await page.keyboard.press('Escape');
      const onDevice = () => page.evaluate(() => JSON.stringify({ ...localStorage }));
      expect(await onDevice()).toContain('nobody else should read this');

      // A real logout ends every session of the account, the ones other specs are using too. So the action
      // is answered here as the server answers it, and only this browser loses its cookie.
      await page.route(MONEY_PAGE, async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        await context.clearCookies();
        await route.fulfill({
          contentType: 'text/x-component',
          body: '0:{"a":"$undefined","f":""}\n',
        });
      });
      await page.locator('[data-sidebar="footer"] button').last().click();
      await expect(page).toHaveURL(/\/login/);
      expect(await onDevice()).not.toContain('nobody else should read this');
    });

    for (const kind of [NOTE, TASK] as const) {
      test(`stays above the phone's keyboard, as a ${kind === TASK ? 'task' : 'note'}`, async ({
        page,
      }) => {
        await page.setViewportSize(PHONE);
        await page.goto(NOTES);
        await waitForHydration(page.getByTestId('quick-save-bar'));
        await page.getByTestId('quick-save-bar').click();
        await expect(body(page)).toBeFocused();
        // What an open keyboard does: the page keeps its size and the visual viewport loses its lower half.
        const visible = { top: 40, height: 360 };
        await page.evaluate(({ top, height }) => {
          const viewport = window.visualViewport!;
          Object.defineProperty(viewport, 'offsetTop', { value: top });
          Object.defineProperty(viewport, 'height', { value: height });
          viewport.dispatchEvent(new Event('resize'));
        }, visible);
        await option(page, kind).click();
        // The press leaves the focus, and so the keyboard, where it was.
        await expect(body(page)).toBeFocused();
        const inReach = () =>
          expect
            .poll(async () => {
              const box = (await page.getByTestId('quick-save').boundingBox())!;
              const save = (await submit(page).boundingBox())!;
              return (
                box.y >= visible.top &&
                box.y + box.height <= visible.top + visible.height &&
                save.y + save.height < box.y + box.height
              );
            })
            .toBe(true);
        await inReach();
        const text = (await body(page).boundingBox())!;
        expect(text.y + text.height).toBeLessThanOrEqual((await submit(page).boundingBox())!.y);
        if (kind === NOTE) return;
        // Again until it stays: it moves while the day is still opening.
        await expect(async () => {
          await page.getByTestId('task-day').scrollIntoViewIfNeeded();
          await expect(page.getByTestId('task-day')).toBeInViewport({ ratio: 1, timeout: 300 });
        }).toPass();
        // Only the fields scroll: Save is where it was.
        await page.getByTestId('quick-save').evaluate((box) => box.scrollTo(0, 0));
        await inReach();
      });
    }

    test('saves a task for tomorrow, which shows at once on the Tasks page', async ({ page }) => {
      const marker = mark('box-task');
      await page.goto(TASKS);
      await waitForHydration(page.getByTestId('task-new'));
      await page.keyboard.press(SHORTCUT);
      await expect(option(page, NOTE)).toBeChecked();
      await body(page).fill(`${marker} one\n\n  two`);
      await option(page, TASK).click();
      await expect(body(page)).toHaveValue(`${marker} one\n\n  two`);
      await expect(option(page, NO_DAY)).toBeChecked();
      await option(page, TOMORROW).click();
      await submit(page).dblclick();
      await expect(page.locator('[data-sonner-toast][data-type="success"]')).toHaveCount(1);
      await expect(
        page.locator('[data-task-day="tomorrow"]').getByText(`${marker} one two`),
      ).toBeVisible();
      expect(await storedTasks(marker)).toHaveLength(1);
      expect(await stored(marker)).toHaveLength(0);

      await expect(body(page)).toHaveCount(0);
      await page.keyboard.press(SHORTCUT);
      await expect(option(page, NOTE)).toBeChecked();
      await expect(body(page)).toHaveValue('');
    });

    test('from the keyboard alone: the switch keeps the focus, and Enter saves the task', async ({
      page,
    }) => {
      const marker = mark('box-keys');
      await openBox(page);
      await page.keyboard.type(marker);
      await page.keyboard.press('Shift+Tab');
      await expect(option(page, NOTE)).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(option(page, TASK)).toBeFocused();
      await expect(option(page, NOTE)).toBeChecked();
      await page.keyboard.press('Space');
      await expect(option(page, TASK)).toBeChecked();
      await expect(option(page, TASK)).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(body(page)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(body(page)).toHaveCount(0);
      expect(await storedTasks(marker)).toMatchObject([{ title: marker, due_on: null }]);
    });

    test('a task that timed out but arrived is one task, even retried after a reload', async ({
      page,
    }) => {
      const marker = mark('box-task-timeout');
      await shortenTimeout(page);
      await openBox(page);
      await page.route(TASK_ENDPOINT, async (route) => {
        await route.fetch();
      });
      await body(page).fill(marker);
      await option(page, TASK).click();
      await option(page, TOMORROW).click();
      await submit(page).click();
      await expect(problem(page)).toBeVisible();
      expect(await storedTasks(marker)).toHaveLength(1);

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await openBox(page);
      // On Note it would be a second one, and the box says so.
      await expect(page.getByTestId('quick-save-maybe-saved')).toBeVisible();
      await option(page, TASK).click();
      await expect(option(page, TOMORROW)).toBeChecked();
      await expect(page.getByTestId('quick-save-maybe-saved')).toHaveCount(0);
      await submit(page).click();
      await expect(body(page)).toHaveCount(0);
      expect(await storedTasks(marker)).toHaveLength(1);
      expect(await stored(marker)).toHaveLength(0);
    });

    test('a note that timed out but arrived is never turned into the task saved after it', async ({
      page,
    }) => {
      const marker = mark('box-both');
      await shortenTimeout(page);
      await openBox(page);
      await page.route(SAVE_ENDPOINT, async (route) => {
        await route.fetch();
      });
      await body(page).fill(marker);
      await submit(page).click();
      await expect(problem(page)).toBeVisible();
      await option(page, TASK).click();
      await expect(page.getByTestId('quick-save-maybe-saved')).toBeVisible();
      await submit(page).click();
      await expect(body(page)).toHaveCount(0);
      expect(await stored(marker)).toHaveLength(1);
      expect(await storedTasks(marker)).toHaveLength(1);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    });

    test('two tabs share the day, and each has its own side of the switch', async ({
      page,
      context,
    }) => {
      const marker = mark('box-task-tabs');
      const other = await context.newPage();
      await openBox(page);
      await openBox(other);
      await body(page).fill(marker);
      await option(page, TASK).click();
      await option(page, TOMORROW).click();
      await expect(body(other)).toHaveValue(marker);
      await expect(option(other, NOTE)).toBeChecked();
      await option(other, TASK).click();
      await expect(option(other, TOMORROW)).toBeChecked();
      await submit(page).click();
      await expect(body(page)).toHaveCount(0);
      await expect(body(other)).toHaveValue('');
      await expect(option(other, NO_DAY)).toBeChecked();
    });

    // The heights of the box in every frame of a switch, and whether its insides ever spilled.
    async function watchSwitch(page: Page, to: 0 | 1) {
      return option(page, to).evaluate(async (button: HTMLElement) => {
        const box = button.closest<HTMLElement>('[data-testid="quick-save"]')!;
        const form = box.querySelector('form')!;
        const heights = [box.offsetHeight];
        let spilled = 0;
        button.click();
        const start = performance.now();
        while (performance.now() - start < 500) {
          await new Promise(requestAnimationFrame);
          heights.push(box.offsetHeight);
          spilled = Math.max(spilled, form.scrollHeight - form.clientHeight);
        }
        return { heights, spilled };
      });
    }

    test('the switch changes the height in steps, both ways', async ({ page }) => {
      await openBox(page);
      // Once the box has come in: it grows while it does.
      await page
        .getByTestId('quick-save')
        .evaluate((box) => Promise.all(box.getAnimations().map(({ finished }) => finished)));
      for (const to of [TASK, NOTE] as const) {
        const { heights, spilled } = await watchSwitch(page, to);
        const way = to === TASK ? -1 : 1;
        const ordered = [...heights].sort((a, b) => (a - b) * way);
        expect(heights).toEqual(ordered);
        expect(new Set(heights).size).toBeGreaterThan(4);
        expect(spilled).toBeLessThanOrEqual(1);
      }
    });

    test('the switch is at once for someone who asked for less motion', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await openBox(page);
      const { heights } = await watchSwitch(page, TASK);
      expect(new Set(heights).size).toBeLessThanOrEqual(2);
    });

    for (const locale of A11Y_LOCALES) {
      test(
        `has no axe violations and fits at ${NARROWEST}px (${locale})`,
        { tag: '@a11y' },
        async ({ page, makeAxeBuilder }, info) => {
          await openForScan(page, NOTES, locale);
          const button = page.getByTestId('quick-save-page');
          await waitForHydration(button);
          await button.click();
          await body(page).fill('x'.repeat(10_001));
          await expect(problem(page)).toBeVisible();
          await settleForScan(page);
          await expectNoA11yViolations(
            page,
            await makeAxeBuilder().include('[role="dialog"]').analyze(),
            info,
            scanName('quick-save', locale),
            { wholePage: false },
          );

          await page.setViewportSize({ width: NARROWEST, height: 700 });
          const spill = await page
            .getByTestId('quick-save')
            .evaluate((box) => [
              box.scrollWidth - box.clientWidth,
              box.scrollHeight - box.clientHeight,
            ]);
          expect(spill).toEqual([0, 0]);
          await body(page).fill('');
        },
      );
    }

    for (const locale of A11Y_LOCALES) {
      test(
        `as a task, it has no axe violations and fits at ${NARROWEST}px (${locale})`,
        { tag: '@a11y' },
        async ({ page, makeAxeBuilder }, info) => {
          await openForScan(page, NOTES, locale);
          const button = page.getByTestId('quick-save-page');
          await waitForHydration(button);
          await button.click();
          await body(page).fill('x'.repeat(501));
          await option(page, TASK).click();
          await expect(problem(page)).toContainText('500');
          await expect(page.getByTestId('task-day')).toBeVisible();
          await settleForScan(page);
          await expectNoA11yViolations(
            page,
            await makeAxeBuilder().include('[role="dialog"]').analyze(),
            info,
            scanName('quick-save-task', locale),
            { wholePage: false },
          );

          await page.setViewportSize({ width: NARROWEST, height: 700 });
          const spill = await page
            .getByTestId('quick-save')
            .evaluate((box) => [
              box.scrollWidth - box.clientWidth,
              box.scrollHeight - box.clientHeight,
            ]);
          expect(spill).toEqual([0, 0]);
          await body(page).fill('');
        },
      );
    }
  });
});
