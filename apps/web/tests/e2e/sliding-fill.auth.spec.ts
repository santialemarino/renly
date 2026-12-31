import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { API_BASE, apiToken } from './helpers/api';
import { testMarker } from './helpers/factories';
import { expectVisibleFocus, tabTo } from './helpers/focus';
import { waitForHydration } from './helpers/hydration';

/*
 * The brand fill of the segmented controls: it slides to the option picked, starting on the click and
 * not when the page answers. The slowness is made here, by holding the navigation's request in the
 * browser, so the test never depends on a slow machine.
 */

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const SNAPSHOTS = '/snapshots';
const DASHBOARD = '/dashboard';
const LOCALIZATION = '/localization';
const DESKTOP = { width: 1280, height: 800 };
const HINT_KEY = 'currency-hint-dismissed';

// An investment of this spec's own: the snapshots page shows no filters while it has nothing to filter.
// Without a snapshot, because one that has any can be archived but never deleted.
let api: APIRequestContext;
let investmentId: number;

test.beforeAll(async () => {
  api = await request.newContext({
    baseURL: API_BASE,
    extraHTTPHeaders: { Authorization: `Bearer ${await apiToken()}` },
  });
  const created = await api.post('/investments', {
    data: { name: testMarker('sliding'), category: 'stocks', base_currency: 'USD' },
  });
  expect(created.ok(), `seeding an investment failed with ${created.status()}`).toBe(true);
  ({ id: investmentId } = (await created.json()) as { id: number });
});

test.afterAll(async () => {
  const deleted = await api.delete(`/investments/${investmentId}`);
  expect(deleted.ok(), `removing the investment failed with ${deleted.status()}`).toBe(true);
  await api.dispose();
});

const fillIn = (group: Locator) => group.getByTestId('sliding-fill');
// Where a sliding part ends up. It is drawn anew in each option, so for an instant it can be in none.
const expectAt = (part: Locator, left: number) =>
  expect(async () => expect((await box(part)).x).toBeCloseTo(left, 0)).toPass({ timeout: 5000 });
const box = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) throw new Error('not on screen');
  return found;
};

// Holds every request that carries `param`, until released.
async function holdNavigation(page: Page, param: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let seen = 0;
  await page.route(
    (url) => url.searchParams.has(param),
    async (route) => {
      seen += 1;
      await held;
      await route.continue();
    },
  );
  return { release, seen: () => seen };
}

// Records where a sliding part's left edge is on every frame, from now on.
async function recordLefts(group: Locator, part: string) {
  await group.evaluate((element, testId) => {
    const lefts: number[] = [];
    ((window as unknown as { lefts: Record<string, number[]> }).lefts ??= {})[testId] = lefts;
    const sample = () => {
      const found = element.querySelector(`[data-testid="${testId}"]`);
      if (found) lefts.push(Math.round(found.getBoundingClientRect().left * 10) / 10);
      requestAnimationFrame(sample);
    };
    sample();
  }, part);
  return () =>
    group.evaluate(
      (_, testId) =>
        (window as unknown as { lefts: Record<string, number[]> }).lefts[testId]!.slice(),
      part,
    );
}

const strictlyBetween = (values: number[], a: number, b: number) =>
  values.filter((left) => left > Math.min(a, b) + 1 && left < Math.max(a, b) - 1);

// The snapshots interval; the scope filter sits before it for an account that is in a group.
const INTERVAL_PILLS = 'main [data-slot="toggle-group"] >> nth=-1';

test.describe('the sliding fill (signed in)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  // The page, the control on it, the parameter its navigation carries.
  const URL_CONTROLS = [
    ['the toolbar pills', SNAPSHOTS, INTERVAL_PILLS, 'interval'],
    [
      'the toggle group',
      DASHBOARD,
      '[data-testid="dashboard-period-picker"] [data-slot="toggle-group"]',
      'period',
    ],
  ] as const;

  for (const [name, route, selector, param] of URL_CONTROLS) {
    test(`${name}: slides on the click, before the page answers`, async ({ page }) => {
      await page.goto(route);
      const group = page.locator(selector).first();
      const options = group.locator('button');
      await waitForHydration(options.first());
      const fill = fillIn(group);
      await expect(fill).toHaveCount(1);
      const start = await box(fill);
      // An option that is not the one selected.
      const target = group.locator('[data-state="off"]').first();
      const goal = await box(target);
      const picked = options.filter({ hasText: (await target.innerText()).trim() }).first();
      expect(Math.abs(goal.x - start.x)).toBeGreaterThan(10);

      const navigation = await holdNavigation(page, param);
      const lefts = await recordLefts(group, 'sliding-fill');
      await picked.click();
      // In place on the picked option while the page is still held.
      await expect.poll(async () => (await box(fill)).x).toBeCloseTo(goal.x, 0);
      expect((await box(fill)).width).toBeCloseTo(goal.width, 0);
      await expect.poll(navigation.seen).toBeGreaterThan(0);
      expect(new URL(page.url()).searchParams.has(param)).toBe(false);
      expect(strictlyBetween(await lefts(), start.x, goal.x).length).toBeGreaterThan(1);

      navigation.release();
      await expect(page).toHaveURL(new RegExp(`${param}=`));
      expect((await box(fill)).x).toBeCloseTo(goal.x, 0);
    });
  }

  test('does not animate when the page first shows it', async ({ page }) => {
    await page.addInitScript(() => {
      const lefts: number[] = [];
      (window as unknown as { fillLefts: number[] }).fillLefts = lefts;
      const sample = () => {
        const fill = document.querySelector('main [data-testid="sliding-fill"]');
        if (fill) lefts.push(fill.getBoundingClientRect().left);
        requestAnimationFrame(sample);
      };
      sample();
    });
    await page.goto(`${SNAPSHOTS}?interval=weekly`);
    const group = page.locator(INTERVAL_PILLS);
    await waitForHydration(group.locator('button').first());
    await page.waitForTimeout(400);
    const lefts = await page.evaluate(
      () => (window as unknown as { fillLefts: number[] }).fillLefts,
    );
    expect(lefts.length).toBeGreaterThan(5);
    expect(new Set(lefts).size).toBe(1);
  });

  test('stays on its option when the control changes size', async ({ page }) => {
    await page.goto(DASHBOARD);
    const group = page.locator(
      '[data-testid="dashboard-period-picker"] [data-slot="toggle-group"]',
    );
    const selected = group.locator('[data-state="on"]');
    await waitForHydration(selected);
    const before = await box(selected);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => Math.abs((await box(selected)).x - before.x)).toBeGreaterThan(10);
    const [fill, option] = [await box(fillIn(group)), await box(selected)];
    expect(fill.x).toBeCloseTo(option.x, 0);
    expect(fill.width).toBeCloseTo(option.width, 0);
  });

  for (const [name, route, selector, param] of URL_CONTROLS) {
    test(`${name}: focus outlines the control, and nothing is drawn over the next option`, async ({
      page,
    }) => {
      await page.goto(route);
      const group = page.locator(selector).first();
      const options = group.getByRole('radio');
      await waitForHydration(options.first());
      const boxes = await Promise.all((await options.all()).map(box));
      expect(boxes.length).toBeGreaterThan(1);
      boxes.slice(1).forEach((option, index) => {
        const before = boxes[index]!;
        expect(option.x - before.x - before.width).toBeGreaterThan(1.9);
      });

      const highlight = group.getByTestId('sliding-highlight');
      for (const option of await options.all()) {
        await expectVisibleFocus(page, option, group);
        // The highlight is where the focus is, shown, and under the fill when that is the picked one.
        await expectAt(highlight, (await box(option)).x);
        await expect(highlight.locator('span')).not.toHaveCSS(
          'background-color',
          'rgba(0, 0, 0, 0)',
        );
        await expect(highlight.locator('span')).toHaveCSS('opacity', '1');
        const marks = await option.evaluate((element) =>
          [element, ...element.querySelectorAll('*')]
            .map((node) => getComputedStyle(node))
            .filter(
              ({ boxShadow, outlineStyle }) =>
                outlineStyle !== 'none' || /[1-9][\d.]*px/.test(boxShadow),
            ),
        );
        expect(marks).toHaveLength(0);
        await option.evaluate((element) => (element as HTMLElement).blur());
        await expect(highlight.locator('span')).toHaveCSS('opacity', '0');
      }
    });

    test(`${name}: the highlight slides with the arrows and the fill stays`, async ({ page }) => {
      await page.goto(route);
      const group = page.locator(selector).first();
      const options = group.getByRole('radio');
      await waitForHydration(options.first());
      await tabTo(page, group.getByRole('radio', { checked: true }));
      await page.keyboard.press('Home');
      const highlight = group.getByTestId('sliding-highlight');
      const [start, goal] = [await box(options.first()), await box(options.nth(1))];
      await expectAt(highlight, start.x);

      const fills = await recordLefts(group, 'sliding-fill');
      const lefts = await recordLefts(group, 'sliding-highlight');
      await page.keyboard.press('ArrowRight');
      await expectAt(highlight, goal.x);
      expect(strictlyBetween(await lefts(), start.x, goal.x).length).toBeGreaterThan(1);
      expect(new Set(await fills()).size).toBe(1);
    });

    test(`${name}: the highlight passes under the fill`, async ({ page }) => {
      await page.goto(route);
      const group = page.locator(selector).first();
      const picked = group.getByRole('radio', { checked: true });
      await waitForHydration(picked);
      await tabTo(page, picked);
      await expectAt(group.getByTestId('sliding-highlight'), (await box(picked)).x);
      // Both cover the picked option now; what the browser paints on top, labels aside, is the blue.
      const order = await picked.evaluate((element) => {
        const { left, top, height } = element.getBoundingClientRect();
        const parts = [...element.querySelectorAll<HTMLElement>('[data-testid^="sliding-"]')];
        parts.forEach((part) => (part.style.pointerEvents = 'auto'));
        return document
          .elementsFromPoint(left + 4, top + height / 2)
          .map((hit) => hit.closest<HTMLElement>('[data-testid^="sliding-"]')?.dataset.testid)
          .filter(Boolean);
      });
      expect([...new Set(order)]).toEqual(['sliding-fill', 'sliding-highlight']);
    });

    test(`${name}: high contrast outlines the focused option, picked or not`, async ({ page }) => {
      await page.emulateMedia({ forcedColors: 'active' });
      await page.goto(route);
      const group = page.locator(selector).first();
      const options = group.getByRole('radio');
      const picked = group.getByRole('radio', { checked: true });
      await waitForHydration(picked);
      // Each part draws its own: the fill covers the highlight, so an outline there would not be seen.
      const fill = fillIn(group);
      const highlight = group.getByTestId('sliding-highlight').locator('span');
      await expect(fill).toHaveCSS('outline-style', 'none');
      await tabTo(page, picked);
      await expect(fill).toHaveCSS('outline-style', 'solid');
      await expect(fill).toHaveCSS('outline-width', '2px');
      // The far end from the one picked: only the highlight can mark it.
      const toEnd = await options.first().isChecked();
      const other = toEnd ? options.last() : options.first();
      await page.keyboard.press(toEnd ? 'End' : 'Home');
      await expect(other).toBeFocused();
      await expectAt(highlight, (await box(other)).x);
      await expect(highlight).toHaveCSS('outline-style', 'solid');
      await expect(highlight).toHaveCSS('outline-width', '2px');
      await expect(highlight).toHaveCSS('opacity', '1');
      await expect(fill).toHaveCSS('outline-style', 'none');
    });

    test(`${name}: coming back to the control slides nothing`, async ({ page }) => {
      await page.goto(route);
      const group = page.locator(selector).first();
      const options = group.getByRole('radio');
      await waitForHydration(options.first());
      const picked = group.getByRole('radio', { checked: true });
      await tabTo(page, picked);
      // The far end from the one picked, left without picking it.
      const from = (await options.first().isChecked()) ? options.last() : options.first();
      await page.keyboard.press((await options.first().isChecked()) ? 'End' : 'Home');
      await expect(from).toBeFocused();
      const highlight = group.getByTestId('sliding-highlight');
      await expectAt(highlight, (await box(from)).x);
      await page.keyboard.press('Shift+Tab');
      await expect(group.locator(':focus')).toHaveCount(0);

      const lefts = await recordLefts(group, 'sliding-highlight');
      await page.keyboard.press('Tab');
      await expect(picked).toBeFocused();
      const [start, goal] = [await box(from), await box(picked)];
      await expectAt(highlight, goal.x);
      expect(strictlyBetween(await lefts(), start.x, goal.x)).toEqual([]);
    });

    test(`${name}: one Tab stop, arrows move and Enter picks`, async ({ page }) => {
      await page.goto(route);
      const group = page.locator(selector).first();
      const options = group.getByRole('radio');
      await waitForHydration(options.first());
      const picked = group.getByRole('radio', { checked: true });
      const start = (await picked.innerText()).trim();
      const last = (await options.count()) - 1;

      await tabTo(page, picked);
      await page.keyboard.press('Tab');
      await expect(group.locator(':focus')).toHaveCount(0);
      await page.keyboard.press('Shift+Tab');
      await expect(picked).toBeFocused();

      // Home and the arrows move the focus alone.
      await page.keyboard.press('Home');
      await expect(options.first()).toBeFocused();
      await page.keyboard.press('ArrowRight');
      await expect(options.nth(1)).toBeFocused();
      await page.keyboard.press('ArrowLeft');
      await expect(options.first()).toBeFocused();
      await expect(picked).toHaveText(start);
      expect(new URL(page.url()).searchParams.has(param)).toBe(false);

      // The far end from the one picked, so Enter always changes it.
      const target = (await options.first().innerText()).trim() === start ? last : 0;
      await page.keyboard.press(target === 0 ? 'Home' : 'End');
      await expect(options.nth(target)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(options.nth(target)).toBeChecked();
      await expect(options.nth(target)).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`${param}=`));
    });
  }

  test('looks the same in both controls but for the corners', async ({ page }) => {
    const looks = [];
    for (const [, route, selector] of URL_CONTROLS) {
      await page.goto(route);
      const group = page.locator(selector).first();
      await expect(fillIn(group)).toHaveCount(1);
      looks.push(
        await group.evaluate((element) => {
          const pick = (target: Element | null, names: string[]) => {
            const style = getComputedStyle(target!);
            return names.map((name) => `${name}: ${style.getPropertyValue(name)}`);
          };
          const text = ['color', 'font-size', 'font-weight', 'line-height'];
          return [
            ...pick(element, ['height', 'padding', 'column-gap', 'background-color', 'border']),
            ...pick(element, ['box-shadow']),
            ...pick(element.querySelector('[data-state="off"]'), [
              ...text,
              'height',
              'background-color',
            ]),
            ...pick(element.querySelector('[data-state="on"]'), text),
          ];
        }),
      );
    }
    expect(looks).toHaveLength(2);
    expect(looks[0]).toEqual(looks[1]);
  });

  test('is as tall as the filters beside it', async ({ page }) => {
    await page.goto(SNAPSHOTS);
    const pills = page.locator(INTERVAL_PILLS);
    expect((await box(pills)).height).toBe(36);
    expect((await box(page.getByTestId('filter-combobox-trigger').first())).height).toBe(36);
  });

  test.describe('reduced motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });

    test('moves at once', async ({ page }) => {
      await page.goto(LOCALIZATION);
      const group = page.locator('main [data-slot="toggle-group"]').first();
      await waitForHydration(group.locator('button').first());
      const start = await box(fillIn(group));
      const target = group.locator('[data-state="off"]').first();
      const goal = await box(target);
      const lefts = await recordLefts(group, 'sliding-fill');
      await target.click();
      await expect.poll(async () => (await box(fillIn(group))).x).toBeCloseTo(goal.x, 0);
      await page.waitForTimeout(300);
      expect(strictlyBetween(await lefts(), start.x, goal.x)).toEqual([]);
      // The labels change colour at once too.
      expect(await target.evaluate((element) => getComputedStyle(element).transitionProperty)).toBe(
        'none',
      );
    });

    test('the highlight moves at once with the arrows', async ({ page }) => {
      await page.goto(DASHBOARD);
      const group = page.locator(URL_CONTROLS[1][2]).first();
      const options = group.getByRole('radio');
      await waitForHydration(options.first());
      await tabTo(page, group.getByRole('radio', { checked: true }));
      await page.keyboard.press('Home');
      const highlight = group.getByTestId('sliding-highlight');
      const [start, goal] = [await box(options.first()), await box(options.nth(1))];
      await expectAt(highlight, start.x);
      const lefts = await recordLefts(group, 'sliding-highlight');
      await page.keyboard.press('ArrowRight');
      await expectAt(highlight, goal.x);
      await page.waitForTimeout(300);
      expect(strictlyBetween(await lefts(), start.x, goal.x)).toEqual([]);
      // Nor does it fade in.
      await expect(highlight.locator('span')).toHaveCSS('transition-property', 'none');
    });
  });
});

test.describe('a dismissable hint arrives with the page (signed in)', () => {
  const hint = `[data-testid="hint-${HINT_KEY}"]`;

  // Records, on every frame from the first, the hint's height and where the page's last cards sit.
  async function recordFrames(page: Page, dismissed: boolean) {
    await page.addInitScript(
      ({ key, value, selector }) => {
        if (value) localStorage.setItem(key, 'true');
        else localStorage.removeItem(key);
        const frames: { hint: number; below: number }[] = [];
        (window as unknown as { hintFrames: typeof frames }).hintFrames = frames;
        const sample = () => {
          const below = document.querySelector('main a:has(> [data-slot="card"])');
          if (below)
            frames.push({
              hint: document.querySelector(selector)?.getBoundingClientRect().height ?? 0,
              below: below.getBoundingClientRect().top,
            });
          requestAnimationFrame(sample);
        };
        sample();
      },
      { key: HINT_KEY, value: dismissed, selector: hint },
    );
    await page.goto(DASHBOARD);
    await waitForHydration(page.getByTestId('dashboard-period-picker').locator('button').first());
    await page.waitForTimeout(500);
    return page.evaluate(
      () => (window as unknown as { hintFrames: { hint: number; below: number }[] }).hintFrames,
    );
  }

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  test('at its full height from the first frame, moving nothing', async ({ page }) => {
    const frames = await recordFrames(page, false);
    expect(frames.length).toBeGreaterThan(5);
    expect(frames[0]?.hint).toBeGreaterThan(20);
    expect(new Set(frames.map(({ hint: height }) => height)).size).toBe(1);
    expect(new Set(frames.map(({ below }) => below)).size).toBe(1);
  });

  test('and never shows for someone who dismissed it', async ({ page }) => {
    const frames = await recordFrames(page, true);
    expect(frames.length).toBeGreaterThan(5);
    expect(frames.filter(({ hint: height }) => height > 0)).toEqual([]);
    expect(new Set(frames.map(({ below }) => below)).size).toBe(1);
    await expect(page.locator(hint)).toHaveCount(0);
  });
});
