import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { API_BASE, apiToken } from './helpers/api';
import { e2eRenameCredentials, RENAME_AUTH_STATE_PATH } from './helpers/auth';
import { testMarker } from './helpers/factories';
import { listPages } from './helpers/list-pages';

/*
 * Every list toolbar's controls are reachable: at each width, a click at the centre of every visible
 * control lands on THAT control, no two controls' boxes overlap or spill out of the toolbar, and every
 * control is the same height.
 *
 * The failure this exists for was invisible to every other check. A hand-rolled toolbar kept a
 * `min-w-0` search item after `EntityListToolbar` had moved to `min-w-48`, so the flex item shrank
 * while the 192px input inside it did not — it overflowed rightwards and painted over the first
 * filter. At 1024px `elementFromPoint` at the centre of the snapshots scope pills returned the search
 * INPUT: the pills rendered, looked fine in a screenshot, and could not be clicked. The same row cut
 * 9.3px into /collections' add button at 390px.
 *
 * The pages are DERIVED (every page that reads a `search` param, see `helpers/list-pages.ts`), and
 * each must render exactly one `EntityListToolbar` — so a new list page is swept without anybody
 * adding it here, and a page whose toolbar is not the shared one fails by name. Both locales run
 * because Spanish labels are 20-30% longer, which is where a row that fits in English stops fitting.
 */

const WIDTHS = [390, 1024, 1280] as const;
const LOCALES = ['en', 'es'] as const;
const PAGES = listPages();

// Keeps the search and the filters on screen: a list that holds nothing leaves them out until one is on.
const FILTER = '?search=e2e-toolbar-layout';

// The height every control in the row shares.
const CONTROL_HEIGHT = 36;

interface Fixture {
  token: string;
  collectionId: number;
  groupId: number;
}

/*
 * The fullest toolbar the app has, whatever account runs this: /snapshots shows its scope filter only
 * to a member of some group and its collections filter only when a collection exists. Without both,
 * it renders two filters instead of four and cannot reproduce the overflow at all — so the spec makes
 * its own, marked, and deletes them afterwards.
 */
async function seed(request: APIRequestContext): Promise<Fixture> {
  const token = await apiToken();
  const headers = { Authorization: `Bearer ${token}` };
  const marker = testMarker('toolbar');
  const collection = await request.post(`${API_BASE}/collections`, {
    headers,
    data: { name: marker },
  });
  expect(collection.ok(), `creating the collection failed with ${collection.status()}`).toBe(true);
  const group = await request.post(`${API_BASE}/groups`, {
    headers,
    data: { name: marker, kind: 'other' },
  });
  expect(group.ok(), `creating the group failed with ${group.status()}`).toBe(true);
  return { token, collectionId: (await collection.json()).id, groupId: (await group.json()).id };
}

// Never throws: a cleanup raising from `afterAll` would replace the failure that actually happened.
async function unseed(request: APIRequestContext, fixture: Fixture | undefined) {
  if (!fixture) return;
  const headers = { Authorization: `Bearer ${fixture.token}` };
  for (const path of [`/groups/${fixture.groupId}`, `/collections/${fixture.collectionId}`]) {
    const outcome = await request
      .delete(`${API_BASE}${path}`, { headers })
      .then((response) => (response.ok() ? null : `HTTP ${response.status()}`))
      .catch((error: Error) => error.message);
    if (outcome) console.warn(`e2e cleanup: DELETE ${path} did not succeed (${outcome})`);
  }
}

interface ToolbarReport {
  controls: string[];
  groups: number;
  // Every control that is not CONTROL_HEIGHT high, the segments of a segmented filter aside.
  heights: string[];
  problems: string[];
}

/*
 * Measures the toolbar in the page. "Control" is every visible, pointer-reachable input, button, link
 * or combobox that is not itself inside another one; the search field's clear button is excluded
 * while the field is empty because it is then `pointer-events: none` by design. With a search in the
 * field that button must be reachable like any other, but it sits inside the field, so it neither counts
 * as overlapping it nor shares the row's height.
 */
function measure(root: Element, height: number): ToolbarReport {
  const candidates = [...root.querySelectorAll('input, button, a[href], [role="combobox"]')].filter(
    (el) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return (
        box.width > 0 &&
        box.height > 0 &&
        style.pointerEvents !== 'none' &&
        style.visibility !== 'hidden'
      );
    },
  );
  const controls = candidates.filter((el) => !candidates.some((o) => o !== el && o.contains(el)));
  const name = (el: Element) =>
    (
      el.getAttribute('aria-label') ||
      el.getAttribute('placeholder') ||
      el.textContent ||
      el.tagName
    )
      .trim()
      .slice(0, 40);
  const inField = (el: Element) => el.matches('[data-close-kind="field"]');
  // A text field draws its border on the box around it.
  const framed = (el: Element) => (el.tagName === 'INPUT' ? el.parentElement! : el);
  const problems: string[] = [];
  const bounds = root.getBoundingClientRect();

  for (const el of controls) {
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (!hit || !el.contains(hit)) {
      problems.push(
        `"${name(el)}" is covered by ${hit ? `<${hit.tagName}> "${name(hit)}"` : 'nothing'}`,
      );
    }
    if (box.left < bounds.left - 0.5 || box.right > bounds.right + 0.5) {
      problems.push(`"${name(el)}" spills out of the toolbar`);
    }
  }
  for (let i = 0; i < controls.length; i++) {
    for (let j = i + 1; j < controls.length; j++) {
      const [first, second] = [controls[i]!, controls[j]!];
      if ([first, second].some(inField) && framed(first).contains(second)) continue;
      const a = controls[i]!.getBoundingClientRect();
      const b = controls[j]!.getBoundingClientRect();
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (width > 0.5 && height > 0.5) {
        problems.push(
          `"${name(controls[i]!)}" and "${name(controls[j]!)}" overlap by ${width.toFixed(1)}px`,
        );
      }
    }
  }
  return {
    controls: controls.map(name),
    groups: root.querySelectorAll('[role="group"]').length,
    heights: controls
      .filter((el) => !el.closest('[role="group"]') && !inField(el))
      .map(framed)
      .map((el) => `${name(el)}: ${el.getBoundingClientRect().height}`)
      .filter((line) => !line.endsWith(`: ${height}`)),
    problems,
  };
}

/*
 * The toolbar's boxes, once they stop moving: every group in it is a `motion` layout item, and a
 * measurement taken mid-animation would report positions the row never settles at.
 *
 * Positions are RELATIVE to the toolbar, so a hint appearing above it — which moves the whole row
 * without changing the row — is not movement. The budget is generous because two of sixty cases
 * once needed more than 10s on a machine at load ~30; a row that is never still still fails.
 */
async function settledReport(page: Page): Promise<ToolbarReport> {
  const toolbar = page.getByTestId('entity-list-toolbar');
  let previous = '';
  await expect(async () => {
    const current = await toolbar.evaluate((root) => {
      const origin = root.getBoundingClientRect();
      return [...root.querySelectorAll('*')]
        .map((el) => {
          const box = el.getBoundingClientRect();
          return `${box.left - origin.left},${box.top - origin.top},${box.width},${box.height}`;
        })
        .join('|');
    });
    const stable = current === previous;
    previous = current;
    expect(stable).toBe(true);
  }).toPass({ intervals: [150], timeout: 30_000 });
  return toolbar.evaluate(measure, CONTROL_HEIGHT);
}

test.describe('list toolbars (signed in)', () => {
  let fixture: Fixture | undefined;

  test.beforeAll(async ({ request }) => {
    fixture = await seed(request);
  });

  test.afterAll(async ({ request }) => {
    await unseed(request, fixture);
  });

  test('derives the list pages', () => {
    expect(PAGES.map(({ route }) => route)).toContain('/snapshots');
    expect(PAGES.length).toBeGreaterThanOrEqual(10);
  });

  for (const { route } of PAGES) {
    for (const locale of LOCALES) {
      for (const width of WIDTHS) {
        test(`${route} toolbar controls are reachable at ${width}px in ${locale}`, async ({
          page,
        }) => {
          /*
           * A dev server renders a list route in ~2s warm, but a cold compile (or a loaded machine)
           * has been measured past 40s — longer than the default navigation budget. Patience, not
           * tolerance: the assertions below are unchanged by it.
           */
          test.setTimeout(120_000);
          await page
            .context()
            .addCookies([{ name: 'NEXT_LOCALE', value: locale, domain: 'localhost', path: '/' }]);
          // Tall enough that the whole toolbar sits inside the viewport, where `elementFromPoint` works.
          await page.setViewportSize({ width, height: 1000 });
          // `domcontentloaded`, not `load`: the toolbar and the fonts are awaited explicitly below, and
          // a dev server's first `load` of a route (every chunk and image) has been measured past 90s.
          await page.goto(`${route}${FILTER}`, { timeout: 90_000, waitUntil: 'domcontentloaded' });

          // Exactly one, and the shared one: a hand-rolled toolbar carries no such testid.
          await expect(page.getByTestId('entity-list-toolbar')).toHaveCount(1, { timeout: 20_000 });
          await page.evaluate(() => document.fonts.ready);
          const report = await settledReport(page);
          if (route === '/snapshots') {
            /*
             * The fixture's premise, checked rather than assumed: both segmented filters (scope and
             * interval) and the collections filter present, i.e. the four-filter row that overflowed.
             */
            expect(report.groups, '/snapshots lost a segmented filter').toBe(2);
            expect(report.controls.length, '/snapshots lost a filter').toBeGreaterThanOrEqual(9);
          }
          expect(report.problems).toEqual([]);
          expect(report.heights, 'controls of another height').toEqual([]);
        });
      }
    }
  }
});

/*
 * A list that holds nothing has no search to grow across the row, so its buttons keep the right-hand end
 * by themselves. Measured in the browser: a class the stylesheet does not carry leaves them on the left.
 *
 * Runs as the rename account, the one that never has an installment plan.
 */
test.describe('the toolbar of a blank list (signed in)', () => {
  test.skip(!e2eRenameCredentials(), 'needs E2E_RENAME_EMAIL / E2E_RENAME_PASSWORD');
  test.use({ storageState: RENAME_AUTH_STATE_PATH });

  test('keeps its buttons at the end of the row', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.goto('/installments');
    const toolbar = page.getByTestId('entity-list-toolbar');
    await expect(toolbar.getByTestId('entity-list-add')).toBeVisible();
    await expect(toolbar.getByRole('textbox'), 'the list is not blank').toHaveCount(0);
    const report = await settledReport(page);
    expect(report.problems).toEqual([]);
    const gap = await toolbar.evaluate((row) => {
      const buttons = [...row.querySelectorAll('button')].map((el) => el.getBoundingClientRect());
      const bounds = row.getBoundingClientRect();
      return {
        left: Math.min(...buttons.map((box) => box.left)) - bounds.left,
        right: bounds.right - Math.max(...buttons.map((box) => box.right)),
      };
    });
    expect(gap.right, 'space after the last button').toBeLessThanOrEqual(1);
    expect(gap.left, 'space before the first button').toBeGreaterThan(100);
  });
});
