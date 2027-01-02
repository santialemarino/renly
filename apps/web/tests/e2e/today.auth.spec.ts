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
import { wordsRunOut } from './helpers/note-text';
import { findClippedText, isAllowedTruncation } from './helpers/text-clipping';
import { TEXT_SWEEP_WIDTHS } from './helpers/text-pages';

/*
 * The Today page of "Your day".
 *
 * It shows the tasks to do by today, the ones done today folded below them, and the notes written today; each
 * is acted on from here as on its own page. Side by side on a computer, its two halves start level, and on a
 * phone one is under the other. Someone without the module gets the not-found page.
 *
 * It runs as the admin account, so the ordinary one the other specs share keeps the module off, and puts its
 * modules back afterwards, in order: the module is one setting of one account. The account's own tasks and notes are left
 * alone, so each test looks only at the ones it made.
 */

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const TODAY = '/today';

const NARROWEST = 320;
const PAGE_SIZE = 25;
const TIME_ZONE = 'America/Argentina/Buenos_Aires';
const COMPUTER = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const EMPTY = {
  en: { tasks: 'Nothing for today', notes: 'Nothing saved today' },
  es: { tasks: 'No hay nada para hoy', notes: 'Hoy no guardaste nada' },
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
    await page.goto(TODAY);
    await expect(page.getByTestId('not-found')).toBeVisible();
    await expect(page.locator(`a[href^="${TODAY}"]`)).toHaveCount(0);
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
  test.use({ storageState: ADMIN_AUTH_STATE_PATH, viewport: COMPUTER });

  let api: APIRequestContext;
  let before: { modules: string[]; timezone: string | null; timezone_mode: string | null };
  // What every task and note a test makes starts with, so they can all be removed after it.
  let marker = '';

  interface Stored {
    id: number;
    title?: string;
    body?: string;
    due_on?: string | null;
  }

  async function stored(kind: 'tasks' | 'notes', done = false): Promise<Stored[]> {
    const found: Stored[] = [];
    for (let page = 1; ; page += 1) {
      const res = await api.get(`/${kind}?done=${done}&page=${page}`);
      const { items, total } = (await res.json()) as { items: Stored[]; total: number };
      found.push(...items.filter(({ title, body }) => (title ?? body)!.startsWith(marker)));
      if (page * PAGE_SIZE >= total) return found;
    }
  }

  async function seed(kind: 'tasks' | 'notes', data: object): Promise<number> {
    const saved = await api.post(`/${kind}`, { data: { client_id: crypto.randomUUID(), ...data } });
    expect(saved.ok(), await saved.text()).toBe(true);
    return ((await saved.json()) as { id: number }).id;
  }
  const seedTask = (name: string, day: string | null) =>
    seed('tasks', { title: `${marker} ${name}`, due_on: day });
  const seedNote = (name: string) => seed('notes', { body: `${marker} ${name}` });

  const tasks = (page: Page) => page.getByTestId('today-tasks');
  const notes = (page: Page) => page.getByTestId('today-notes');
  const task = (page: Page, name = ''): Locator =>
    tasks(page)
      .getByTestId('task')
      .filter({ hasText: `${marker} ${name}`.trim() });
  const note = (page: Page, name = ''): Locator =>
    notes(page)
      .getByTestId('note')
      .filter({ hasText: `${marker} ${name}`.trim() });
  const taskIn = (page: Page, section: string, name: string): Locator =>
    page.locator(`[data-task-day="${section}"]`).getByTestId('task').filter({ hasText: name });
  const fold = (page: Page) => page.getByTestId('today-done');
  const errorToast = (page: Page) => page.locator('[data-sonner-toast][data-type="error"]');

  async function openToday(page: Page) {
    await page.goto(TODAY);
    await waitForHydration(tasks(page).getByTestId('task-new'));
  }

  // The cookie notice stays over the bottom of the window, where the fold can end up.
  const withoutCookieNotice = (page: Page) =>
    page.addInitScript(() => localStorage.setItem('cookie-consent-dismissed', 'true'));

  const inLocale = (page: Page, locale: string) =>
    page
      .context()
      .addCookies([{ name: 'NEXT_LOCALE', value: locale, domain: 'localhost', path: '/' }]);

  test.beforeAll(async () => {
    api = await apiFor(ADMIN_AUTH_STATE_PATH);
    const settings = (await (await api.get('/settings')).json()) as typeof before;
    before = {
      modules: settings.modules,
      timezone: settings.timezone,
      timezone_mode: settings.timezone_mode,
    };
    // Pinned, or the first page read would put the browser's zone over it, which is on another day for
    // some hours of every day.
    const data = { modules: ['money', 'day'], timezone: TIME_ZONE, timezone_mode: 'manual' };
    expect((await api.put('/settings', { data })).ok()).toBe(true);
  });

  // The API answers one account 100 requests a minute on each list, reads and writes together, and one test
  // may use up to 40 of either.
  test.beforeEach(async () => {
    marker = testMarker('today');
    for (const path of ['/tasks', '/notes']) {
      const headers = (await api.get(path)).headers();
      if (Number(headers['x-ratelimit-remaining']) > 40) continue;
      const reset = Number(headers['x-ratelimit-reset']) * 1000;
      test.setTimeout(test.info().timeout + 60_000);
      await new Promise((done) => setTimeout(done, Math.max(0, reset - Date.now()) + 1000));
    }
  });

  test.afterEach(async () => {
    for (const kind of ['tasks', 'notes'] as const) {
      for (const done of [false, true]) {
        for (const { id } of await stored(kind, done)) await api.delete(`/${kind}/${id}`);
      }
    }
  });

  test.afterAll(async () => {
    if (!api) return;
    await api.put('/settings', { data: before });
    await api.dispose();
  });

  test('it holds what is due by today and what was written today, and nothing else', async ({
    page,
  }) => {
    await seedTask('gone by', dayFromToday(-2));
    await seedTask('now', dayFromToday(0));
    await seedTask('tomorrow', dayFromToday(1));
    await seedTask('someday', null);
    await seedNote('kept');
    const done = await seedNote('dealt with');
    expect((await api.post(`/notes/${done}/done`)).ok()).toBe(true);

    await openToday(page);
    await expect(taskIn(page, 'earlier', `${marker} gone by`)).toBeVisible();
    await expect(taskIn(page, 'today', `${marker} now`)).toBeVisible();
    await expect(task(page)).toHaveCount(2);
    await expect(note(page, 'kept')).toBeVisible();
    await expect(note(page)).toHaveCount(1);

    await task(page, 'gone by').getByTestId('task-move').click();
    await expect(taskIn(page, 'today', `${marker} gone by`)).toBeVisible();
    await expect
      .poll(async () => (await stored('tasks')).map(({ due_on }) => due_on).sort())
      .toEqual([dayFromToday(0), dayFromToday(0), dayFromToday(1), null].sort());

    await tasks(page).locator('a[href="/tasks"]').click();
    await expect(page).toHaveURL('/tasks');
    await page.goBack();
    await notes(page).locator('a[href="/notes"]').click();
    await expect(page).toHaveURL('/notes');
  });

  test('a task is added for today, ticked into the done ones and put back', async ({ page }) => {
    await withoutCookieNotice(page);
    await openToday(page);
    await tasks(page).getByTestId('task-new').click();
    const title = page.getByTestId('task-title');
    await expect(title).toBeFocused();
    await expect(page.getByTestId('task-dialog').getByRole('radio').first()).toBeChecked();
    await title.fill(`${marker} bread`);
    await title.press('Enter');
    await expect(title).toHaveCount(0);
    await expect(taskIn(page, 'today', `${marker} bread`)).toBeVisible();

    await task(page).getByTestId('task-tick').click();
    await expect(fold(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(task(page)).toHaveCount(0);
    await expect.poll(async () => (await stored('tasks', true)).length).toBe(1);

    await fold(page).click();
    await expect(task(page)).toHaveCount(1);
    await task(page).getByTestId('task-tick').click();
    await expect(taskIn(page, 'today', `${marker} bread`)).toBeVisible();
    await expect.poll(async () => (await stored('tasks')).length).toBe(1);
    await expect(errorToast(page)).toHaveCount(0);
  });

  test('a note is edited, marked as done and deleted from here', async ({ page }) => {
    await seedNote('first');
    await seedNote('second');
    await openToday(page);

    await note(page, 'first').getByTestId('note-edit').click();
    await page.getByTestId('note-edit-body').fill(`${marker} first, longer`);
    await page.getByTestId('note-edit-save').click();
    await expect(note(page, 'first, longer')).toBeVisible();

    await note(page, 'first, longer').getByTestId('note-done').click();
    await expect(note(page)).toHaveCount(1);
    await expect.poll(async () => (await stored('notes', true)).length).toBe(1);

    await note(page, 'second').getByTestId('note-delete').click();
    await page.getByTestId('confirm-dialog-confirm').click();
    await expect(note(page)).toHaveCount(0);
    await expect.poll(async () => (await stored('notes')).length).toBe(0);
    await expect(errorToast(page)).toHaveCount(0);
  });

  test('the two halves start level side by side, and stack on a phone', async ({ page }) => {
    await seedTask('gone by', dayFromToday(-2));
    await seedNote('kept');
    await openToday(page);
    const top = async (box: Locator) => (await box.boundingBox())!.y;
    const firstTask = tasks(page).getByTestId('task').first();
    const firstNote = notes(page).getByTestId('note').first();

    const level = async (left: Locator, right: Locator) =>
      Math.abs((await top(left)) - (await top(right)));
    expect(await level(tasks(page).locator('h2'), notes(page).locator('h2'))).toBeLessThan(1);
    expect(
      await level(tasks(page).locator('h3').first(), notes(page).locator('h3').first()),
    ).toBeLessThan(1);
    expect(await level(firstTask, firstNote)).toBeLessThan(1);

    await page.setViewportSize(PHONE);
    const tasksBox = (await tasks(page).boundingBox())!;
    expect(await top(notes(page))).toBeGreaterThan(tasksBox.y + tasksBox.height);
  });

  for (const locale of A11Y_LOCALES) {
    test(`says so when there is nothing for today (${locale})`, async ({ page }) => {
      await inLocale(page, locale);
      await openToday(page);
      const own = (await tasks(page).getByTestId('task').count()) + (await fold(page).count());
      test.skip(
        own + (await notes(page).getByTestId('note').count()) > 0,
        'the account has tasks or notes of its own for today',
      );
      await expect(page.getByText(EMPTY[locale].tasks)).toBeVisible();
      await expect(page.getByText(EMPTY[locale].notes)).toBeVisible();
    });

    test(`long and unbroken text fits, down to ${NARROWEST}px (${locale})`, async ({ page }) => {
      const done = await seedTask('done', dayFromToday(0));
      expect((await api.post(`/tasks/${done}/done`)).ok()).toBe(true);
      await seedTask(`words ${'some words '.repeat(38)}`, dayFromToday(-2));
      await seedTask(`unbroken ${'x'.repeat(420)}`, dayFromToday(0));
      await seedNote(`words ${'some words to read '.repeat(100)}`);
      await seedNote(`unbroken ${'x'.repeat(2_000)}`);
      await withoutCookieNotice(page);
      await inLocale(page, locale);
      await openToday(page);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(task(page)).toHaveCount(2);
      await expect(note(page)).toHaveCount(2);
      await fold(page).click();
      await expect(task(page)).toHaveCount(3);

      const failures: string[] = [];
      for (const width of [NARROWEST, ...TEXT_SWEEP_WIDTHS]) {
        await page.setViewportSize({ width, height: 900 });
        for (const clipping of (await findClippedText(page)).clipped) {
          if (isAllowedTruncation(clipping) || !(await wordsRunOut(page, clipping))) continue;
          failures.push(`@${width}px: "${clipping.text.slice(0, 40)}" ${clipping.reason}`);
        }
        const overflow = await page.evaluate(() =>
          Math.max(
            ...[document.documentElement, document.querySelector('main')!].map(
              (box) => box.scrollWidth - box.clientWidth,
            ),
          ),
        );
        if (overflow > 0) failures.push(`@${width}px: ${overflow}px of sideways scroll`);
      }
      expect(failures).toEqual([]);
    });

    test(
      `${TODAY} has no axe violations (${locale})`,
      { tag: '@a11y' },
      async ({ page, makeAxeBuilder }, info) => {
        const scan = async (name: string) =>
          expectNoA11yViolations(
            page,
            await makeAxeBuilder().analyze(),
            info,
            scanName(name, locale),
            { wholePage: true },
          );
        await openForScan(page, TODAY, locale);
        await scan(`${TODAY}-before`);

        const done = await seedTask('done', dayFromToday(0));
        expect((await api.post(`/tasks/${done}/done`)).ok()).toBe(true);
        await seedTask('gone by', dayFromToday(-1));
        await seedTask('now', dayFromToday(0));
        await seedNote('kept');
        await openForScan(page, TODAY, locale);
        await waitForHydration(fold(page));
        await fold(page).click();
        await expect(task(page)).toHaveCount(3);
        await expect(note(page)).toHaveCount(1);
        await settleForScan(page);
        await scan(TODAY);
      },
    );
  }
});
