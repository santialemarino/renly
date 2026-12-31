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
import { waitForHydration } from './helpers/hydration';
import { findClippedText, isAllowedTruncation } from './helpers/text-clipping';
import { TEXT_SWEEP_WIDTHS } from './helpers/text-pages';

/*
 * The Tasks page of "Your day".
 *
 * Tasks are added, edited, ticked, put back, moved to today and deleted, with the mouse and with the
 * keyboard alone; a write that fails loses nothing; and the page holds the longest text at the narrowest
 * width, in both languages. Someone without the module gets the not-found page.
 *
 * Only an admin can turn the module on, so it runs as the admin account and puts its modules back
 * afterwards, in order: the module is one setting of one account. The account's own tasks are left alone,
 * so each test looks only at the ones it made.
 */

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const TASKS = '/tasks';
const DONE = '/tasks?tab=done';

const NARROWEST = 320;
const PAGE_SIZE = 25;
const TIME_ZONE = 'America/Argentina/Buenos_Aires';

const EMPTY = {
  en: { todo: 'Nothing to do', done: 'Nothing done yet' },
  es: { todo: 'No tenés nada pendiente', done: 'Todavía no hay tareas hechas' },
};

async function apiFor(statePath: string): Promise<APIRequestContext> {
  return playwrightRequest.newContext({
    baseURL: API_BASE,
    extraHTTPHeaders: { Authorization: `Bearer ${await apiToken(statePath)}` },
  });
}

// The day that many days from today, as the account's timezone has it (YYYY-MM-DD).
function dayFromToday(days: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date());
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

test('someone without Your day gets the not-found page', async ({ page }) => {
  const api = await apiFor(AUTH_STATE_PATH);
  try {
    const settings = (await (await api.get('/settings')).json()) as { modules: string[] };
    expect(settings.modules).toEqual(['money']);
    for (const path of [TASKS, DONE]) {
      await page.goto(path);
      await expect(page.getByTestId('not-found')).toBeVisible();
    }
    await expect(page.locator(`a[href^="${TASKS}"]`)).toHaveCount(0);
  } finally {
    await api.dispose();
  }
});

test.describe('with Your day', () => {
  test.describe.configure({ mode: 'default' });
  test.skip(
    e2eAdminCredentials() === null,
    'E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD are unset (CI seeds an admin account)',
  );
  test.use({ storageState: ADMIN_AUTH_STATE_PATH });

  let api: APIRequestContext;
  let before: { modules: string[]; timezone: string | null };
  // What every task a test makes starts with, so they can all be removed after it.
  let marker = '';

  interface StoredTask {
    id: number;
    title: string;
    due_on: string | null;
    repeat: Record<string, unknown> | null;
  }

  async function stored(done = false): Promise<StoredTask[]> {
    const found: StoredTask[] = [];
    for (let page = 1; ; page += 1) {
      const res = await api.get(`/tasks?done=${done}&page=${page}`);
      const { items, total } = (await res.json()) as { items: StoredTask[]; total: number };
      found.push(...items.filter(({ title }) => title.startsWith(marker)));
      if (page * PAGE_SIZE >= total) return found;
    }
  }

  async function seed(name: string, day: string | null, repeat: object | null = null) {
    const saved = await api.post('/tasks', {
      data: { client_id: crypto.randomUUID(), title: `${marker} ${name}`, due_on: day, repeat },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
    return ((await saved.json()) as { id: number }).id;
  }

  const task = (page: Page, name = ''): Locator =>
    page.getByTestId('task').filter({ hasText: `${marker} ${name}`.trim() });
  // The task inside one section, by the section's key.
  const taskIn = (page: Page, section: string, name: string): Locator =>
    page.locator(`[data-task-day="${section}"]`).getByTestId('task').filter({ hasText: name });
  const pill = (page: Page, index: 0 | 1) =>
    page.locator('main [role="group"]').getByRole('radio').nth(index);
  // Today, Tomorrow and No day, in the dialog.
  const quickDay = (page: Page, index: 0 | 1 | 2) =>
    page.getByTestId('task-dialog').getByRole('radio').nth(index);
  const title = (page: Page) => page.getByTestId('task-title');
  const errorToast = (page: Page) => page.locator('[data-sonner-toast][data-type="error"]');
  const isTasks = (url: URL) => url.pathname === TASKS;

  async function openTasks(page: Page, path = TASKS) {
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
    await page.route(isTasks, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      writes.sent += 1;
      const fails = writes.sent <= failing;
      await released;
      await (fails ? route.abort('connectionreset') : route.continue());
    });
    return writes;
  }

  test.beforeAll(async () => {
    api = await apiFor(ADMIN_AUTH_STATE_PATH);
    const settings = (await (await api.get('/settings')).json()) as typeof before;
    before = { modules: settings.modules, timezone: settings.timezone };
    const data = { modules: ['money', 'day'], timezone: TIME_ZONE };
    expect((await api.put('/settings', { data })).ok()).toBe(true);
  });

  // The API answers one account 100 requests a minute on `/tasks`, reads and writes together, and one test
  // may use up to 60.
  test.beforeEach(async () => {
    marker = testMarker('task');
    const headers = (await api.get('/tasks')).headers();
    if (Number(headers['x-ratelimit-remaining']) > 60) return;
    const reset = Number(headers['x-ratelimit-reset']) * 1000;
    test.setTimeout(test.info().timeout + 60_000);
    await new Promise((done) => setTimeout(done, Math.max(0, reset - Date.now()) + 1000));
  });

  test.afterEach(async () => {
    for (const done of [false, true]) {
      for (const { id, repeat } of await stored(done)) {
        await api.delete(`/tasks/${id}${repeat ? '?scope=all' : ''}`);
      }
    }
  });

  test.afterAll(async () => {
    if (!api) return;
    await api.put('/settings', { data: before });
    await api.dispose();
  });

  test('tasks are added, edited, ticked, put back and deleted', async ({ page }) => {
    await openTasks(page);
    await page.getByTestId('task-new').click();
    await expect(title(page)).toBeFocused();
    await expect(quickDay(page, 2)).toBeChecked();
    await title(page).fill(`${marker} bread`);
    await quickDay(page, 1).click();
    await title(page).press('Enter');
    await expect(title(page)).toHaveCount(0);
    await expect(taskIn(page, 'tomorrow', `${marker} bread`)).toBeVisible();

    await task(page).getByTestId('task-edit').click();
    await expect(title(page)).toHaveValue(`${marker} bread`);
    await title(page).fill(`${marker} bread and milk`);
    await quickDay(page, 0).click();
    await page.getByTestId('task-save').click();
    await expect(taskIn(page, 'today', `${marker} bread and milk`)).toBeVisible();
    await expect(task(page)).toHaveCount(1);

    await task(page).getByTestId('task-tick').click();
    await expect(task(page)).toHaveCount(0);
    await expect.poll(async () => (await stored(true)).length).toBe(1);
    await pill(page, 1).click();
    await expect(page).toHaveURL(DONE);
    await expect(task(page)).toHaveCount(1);
    await expect(task(page).getByTestId('task-edit')).toHaveCount(0);
    await task(page).getByTestId('task-tick').click();
    await expect(task(page)).toHaveCount(0);

    await pill(page, 0).click();
    await expect(taskIn(page, 'today', marker)).toBeVisible();
    await task(page).getByTestId('task-delete').click();
    await expect(page.getByRole('dialog')).toContainText(`"${marker} bread and milk"`);
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(task(page)).toHaveCount(0);
    await page.reload();
    await expect(task(page)).toHaveCount(0);
    expect(await stored()).toEqual([]);
    await expect(errorToast(page)).toHaveCount(0);
  });

  test('each task is under its day, and one gone by moves to today in one press', async ({
    page,
  }) => {
    await seed('someday', null);
    await seed('later', dayFromToday(9));
    await seed('tomorrow', dayFromToday(1));
    await seed('now', dayFromToday(0));
    const gone = await seed('gone by', dayFromToday(-3));
    await openTasks(page);
    for (const [section, name] of [
      ['earlier', 'gone by'],
      ['today', 'now'],
      ['tomorrow', 'tomorrow'],
      [dayFromToday(9), 'later'],
      ['none', 'someday'],
    ] as const) {
      await expect(taskIn(page, section, `${marker} ${name}`)).toHaveCount(1);
    }
    await expect(page.getByTestId('task-move')).toHaveCount(
      await page.locator('[data-task-day="earlier"]').getByTestId('task').count(),
    );

    // Two clicks are one move and one message, and the task is there before it is written.
    const writes = await holdWrites(page, 0);
    await task(page, 'gone by').getByTestId('task-move').dblclick();
    await expect(taskIn(page, 'today', `${marker} gone by`)).toBeVisible();
    await expect(taskIn(page, 'earlier', marker)).toHaveCount(0);
    writes.release();
    await expect
      .poll(async () => (await stored()).find(({ id }) => id === gone)?.due_on)
      .toBe(dayFromToday(0));
    expect(writes.sent).toBe(1);
    await page.reload();
    await expect(taskIn(page, 'today', `${marker} gone by`)).toBeVisible();
  });

  test('a write that fails loses nothing', async ({ page }) => {
    await seed('gone by', dayFromToday(-1));
    await openTasks(page);
    const writes = await holdWrites(page, Infinity);
    await task(page).getByTestId('task-tick').click();
    await expect(task(page)).toHaveCount(0);
    writes.release();
    await expect(taskIn(page, 'earlier', marker)).toBeVisible();
    await expect(errorToast(page)).toHaveCount(1);

    await task(page).getByTestId('task-move').click();
    await expect(errorToast(page)).toHaveCount(2);
    await expect(taskIn(page, 'earlier', marker)).toBeVisible();

    await page.getByTestId('task-new').click();
    await title(page).fill(`${marker} typed`);
    await quickDay(page, 0).click();
    await title(page).press('Enter');
    await expect(errorToast(page)).toHaveCount(3);
    await expect(title(page)).toHaveValue(`${marker} typed`);
    await expect(quickDay(page, 0)).toBeChecked();

    // And the same press works once the connection is back.
    await page.unrouteAll();
    await title(page).press('Enter');
    await expect(title(page)).toHaveCount(0);
    await expect(taskIn(page, 'today', `${marker} typed`)).toBeVisible();
  });

  test('a new task whose answer was lost is stored once when it is sent again', async ({
    page,
  }) => {
    await openTasks(page);
    let lost = 0;
    await page.route(isTasks, async (route) => {
      if (route.request().method() !== 'POST' || lost > 0) return route.fallback();
      lost += 1;
      await route.fetch();
      await route.abort('connectionreset');
    });
    await page.getByTestId('task-new').click();
    await title(page).fill(`${marker} once`);
    await title(page).press('Enter');
    await expect(errorToast(page)).toHaveCount(1);
    expect(await stored()).toHaveLength(1);
    await title(page).press('Enter');
    await expect(title(page)).toHaveCount(0);
    await expect(task(page)).toHaveCount(1);
    expect(await stored()).toHaveLength(1);
  });

  test('the dialog asks before it drops what was typed, however it is closed', async ({ page }) => {
    await openTasks(page);
    const open = page.getByTestId('task-new');
    const dialog = page.getByTestId('task-dialog');
    const discard = page.getByTestId('confirm-dialog-confirm');
    await open.click();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();

    await open.click();
    await page.keyboard.type(`${marker} typed`);
    const closers = {
      Escape: () => page.keyboard.press('Escape'),
      'a click outside': () => page.mouse.click(5, 5),
      '✕': () => dialog.locator('[data-slot="dialog-close"]').click(),
      Cancel: () => page.getByTestId('task-cancel').click(),
    };
    for (const [name, close] of Object.entries(closers)) {
      await test.step(name, async () => {
        await close();
        await expect(discard).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(discard).toHaveCount(0);
        await expect(title(page)).toHaveValue(`${marker} typed`);
      });
    }
    await page.getByTestId('task-cancel').click();
    await discard.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await open.click();
    await expect(title(page)).toHaveValue('');
  });

  test('the keyboard alone does all of it, and focus is never lost', async ({ page }) => {
    const gone = await seed('gone by', dayFromToday(-1));
    const now = await seed('now', dayFromToday(0));
    await openTasks(page);
    const inSection = (section: string, id: number) =>
      page.locator(`[data-task-day="${section}"] [data-task-id="${id}"]`);

    // Moved: focus goes with it.
    await inSection('earlier', gone).getByTestId('task-move').focus();
    await page.keyboard.press('Enter');
    await expect(inSection('today', gone)).toBeFocused();
    await expect(inSection('earlier', gone)).toHaveCount(0);
    await expect(inSection('today', gone)).toBeFocused();
    // At rest nothing around it cuts its focus line.
    await expect(inSection('today', gone).locator('xpath=ancestor::li')).toHaveCSS(
      'overflow',
      'visible',
    );

    // Edited to another day: back on its Edit, in the new section.
    await page.keyboard.press('Tab');
    await expect(inSection('today', gone).getByTestId('task-tick')).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(title(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(quickDay(page, 0)).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(quickDay(page, 1)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(quickDay(page, 1)).toBeChecked();
    await page.getByTestId('task-save').focus();
    await page.keyboard.press('Enter');
    await expect(inSection('tomorrow', gone).getByTestId('task-edit')).toBeFocused();

    // Ticked and deleted: on to the task beside it.
    await inSection('today', now).getByTestId('task-tick').focus();
    await page.keyboard.press('Space');
    await expect(inSection('today', now)).toHaveCount(0);
    await expect(inSection('tomorrow', gone)).toBeFocused();
    await seed('beside', dayFromToday(1));
    await page.reload();
    await waitForHydration(pill(page, 0));
    await inSection('tomorrow', gone).getByTestId('task-delete').focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('confirm-dialog-confirm').focus();
    await page.keyboard.press('Enter');
    await expect(inSection('tomorrow', gone)).toHaveCount(0);
    await expect(task(page, 'beside')).toBeFocused();
  });

  test('a repeating task brings its next time, and keeps its repeat through an edit', async ({
    page,
  }) => {
    await seed('plants', dayFromToday(0), { every: 1, unit: 'day' });
    await openTasks(page);
    const { repeat } = (await stored())[0]!;
    await expect(task(page).getByTestId('task-repeats')).toBeVisible();

    await task(page).getByTestId('task-edit').click();
    await quickDay(page, 2).click();
    await page.getByTestId('task-save').click();
    await expect(page.getByTestId('task-dialog').getByRole('alert')).toBeVisible();
    await quickDay(page, 0).click();
    await title(page).fill(`${marker} the plants`);
    await page.getByTestId('task-save').click();
    await expect(title(page)).toHaveCount(0);
    expect((await stored())[0]!.repeat).toEqual(repeat);

    await task(page).getByTestId('task-tick').click();
    await expect(taskIn(page, 'tomorrow', marker)).toBeVisible();
    await expect(taskIn(page, 'today', marker)).toHaveCount(0);

    // Put back: the next time goes again, and there is one task.
    await openTasks(page, DONE);
    await task(page).getByTestId('task-tick').click();
    await expect(task(page)).toHaveCount(0);
    await pill(page, 0).click();
    await expect(taskIn(page, 'today', marker)).toBeVisible();
    await expect(task(page)).toHaveCount(1);

    // Deleted: only this time goes.
    await task(page).getByTestId('task-delete').click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(taskIn(page, 'tomorrow', marker)).toBeVisible();
    await expect(errorToast(page)).toHaveCount(0);
  });

  test('a section split between two pages has its heading on both, and an emptied last page goes back', async ({
    page,
  }) => {
    const total = async () => ((await (await api.get('/tasks')).json()) as { total: number }).total;
    // Enough, all with no day and so last, to leave exactly one alone on the last page.
    const missing = PAGE_SIZE - ((await total()) % PAGE_SIZE) + 1;
    for (let i = 0; i < missing; i += 1) await seed(`${i}`, null);
    const last = ((await total()) - 1) / PAGE_SIZE + 1;

    await openTasks(page, last > 2 ? `${TASKS}?page=${last - 1}` : TASKS);
    await expect(page.locator('[data-task-day="none"] h3')).toBeVisible();
    await openTasks(page, `${TASKS}?page=${last}`);
    await expect(page.locator('[data-task-day="none"] h3')).toBeVisible();
    await expect(page.getByTestId('task')).toHaveCount(1);
    await page.getByTestId('task-delete').click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(page.getByTestId('task')).toHaveCount(PAGE_SIZE);
    expect(new URL(page.url()).searchParams.get('page')).toBe(last > 2 ? String(last - 1) : null);
  });

  for (const locale of A11Y_LOCALES) {
    const inLocale = (page: Page) =>
      page
        .context()
        .addCookies([{ name: 'NEXT_LOCALE', value: locale, domain: 'localhost', path: '/' }]);

    test(`says so when a tab is empty (${locale})`, async ({ page }) => {
      const has = async (done: boolean) =>
        ((await (await api.get(`/tasks?done=${done}`)).json()) as { total: number }).total > 0;
      test.skip((await has(false)) || (await has(true)), 'the account has tasks of its own');
      await inLocale(page);
      await openTasks(page);
      await expect(page.getByText(EMPTY[locale].todo)).toBeVisible();
      await openTasks(page, DONE);
      await expect(page.getByText(EMPTY[locale].done)).toBeVisible();
    });

    test(`long and unbroken text fits, down to ${NARROWEST}px (${locale})`, async ({ page }) => {
      await seed(`words ${'some words '.repeat(38)}`, dayFromToday(-2));
      await seed(`unbroken ${'x'.repeat(420)}`, dayFromToday(0), { every: 1, unit: 'day' });
      await inLocale(page);
      await openTasks(page);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(task(page)).toHaveCount(2);

      const failures: string[] = [];
      for (const state of ['list', 'dialog']) {
        if (state === 'dialog') {
          await task(page, 'unbroken').getByTestId('task-edit').click();
          await quickDay(page, 2).click();
          await expect(page.getByTestId('task-dialog').getByRole('alert')).toBeVisible();
        }
        for (const width of [NARROWEST, ...TEXT_SWEEP_WIDTHS]) {
          await page.setViewportSize({ width, height: 900 });
          for (const clipping of (await findClippedText(page)).clipped) {
            if (isAllowedTruncation(clipping)) continue;
            failures.push(
              `${state} @${width}px: "${clipping.text.slice(0, 40)}" ${clipping.reason}`,
            );
          }
          const overflow = await page.evaluate(() =>
            Math.max(
              ...[
                document.documentElement,
                document.querySelector('main')!,
                document.querySelector('[role="dialog"]'),
              ].map((box) => (box ? box.scrollWidth - box.clientWidth : 0)),
            ),
          );
          if (overflow > 0) failures.push(`${state} @${width}px: ${overflow}px of sideways scroll`);
        }
      }
      expect(failures).toEqual([]);
    });

    test(
      `${TASKS} has no axe violations (${locale})`,
      { tag: '@a11y' },
      async ({ page, makeAxeBuilder }, info) => {
        const done = await seed('done', dayFromToday(-1));
        await seed('gone by', dayFromToday(-1), { every: 1, unit: 'day' });
        await seed('someday', null);
        expect((await api.post(`/tasks/${done}/done`)).ok()).toBe(true);
        const scan = async (name: string, wholePage = true) =>
          expectNoA11yViolations(
            page,
            await makeAxeBuilder().analyze(),
            info,
            scanName(name, locale),
            { wholePage },
          );

        await openForScan(page, TASKS, locale);
        await expect(task(page)).toHaveCount(2);
        await scan(TASKS);
        await openForScan(page, DONE, locale);
        await expect(task(page)).toHaveCount(1);
        await scan(`${TASKS}-done`);

        await openForScan(page, TASKS, locale);
        await waitForHydration(task(page, 'gone by').getByTestId('task-edit'));
        await task(page, 'gone by').getByTestId('task-edit').click();
        await quickDay(page, 2).click();
        await expect(page.getByTestId('task-dialog').getByRole('alert')).toBeVisible();
        await settleForScan(page);
        await scan(`${TASKS}-edit`, false);
      },
    );
  }
});
