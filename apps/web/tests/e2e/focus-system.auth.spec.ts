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
import {
  expectFocusCueDiffersFromHover,
  expectRingContrast,
  expectVisibleFocus,
  measureRing,
  tabTo,
} from './helpers/focus';
import { waitForHydration } from './helpers/hydration';

// Route literals mirror apps/web/config/routes.ts, like every spec's.
const EXPENSES = '/expenses';
const SUBSCRIPTIONS = '/subscriptions';
const PAYMENT_OBLIGATIONS = '/payment-obligations';
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

// An expense of this spec's own: a list with no rows shows no search box or filters to focus.
let api: APIRequestContext;
let expenseId: number;

test.beforeAll(async () => {
  api = await request.newContext({
    baseURL: API_BASE,
    extraHTTPHeaders: { Authorization: `Bearer ${await apiToken()}` },
  });
  const created = await api.post('/expenses', {
    data: {
      date: new Date().toISOString().slice(0, 10),
      amount: '1.00',
      currency: 'USD',
      notes: testMarker('focus'),
      payment_method: 'cash',
    },
  });
  expect(created.ok(), `seeding an expense failed with ${created.status()}`).toBe(true);
  ({ id: expenseId } = (await created.json()) as { id: number });
});

test.afterAll(async () => {
  const deleted = await api.delete(`/expenses/${expenseId}`);
  expect(deleted.ok(), `removing the expense failed with ${deleted.status()}`).toBe(true);
  await api.dispose();
});

/*
 * The quick-add awaits six reads and preloads five chunks before it opens anything, and a dev server
 * compiles those chunks on the first open — the same measured budget `helpers/factories.ts` gives it.
 */
const QUICK_ADD_OPEN_MS = 20_000;

/*
 * Where focus goes when an overlay closes, for every KIND of overlay the app has.
 *
 * The defect: after Escape (or ✕, or Cancel) `document.activeElement` was <body> while the trigger was
 * still on the page, because Radix returns focus only to its own `Dialog.Trigger` and every dialog
 * here is controlled. The fix lives in the two base wrappers, so the cases below are one per PATH
 * into them rather than one per dialog: a plain controlled dialog closed three ways, a popover inside
 * it (Radix's own trigger path, which must keep working), a toolbar popover, the quick-add (whose
 * trigger disables itself while loading, so nothing holds focus when the dialog mounts) and its swap,
 * the same from the phone nav sheet, a type-to-confirm delete (its input takes focus with `autoFocus`,
 * which makes Radix skip its open event), a follow-up dialog opened from a closing form (the only
 * case that needs the opener CHAIN — the others are the recent-interaction scan) and the phone nav
 * sheet (its hamburger sits outside any Dialog.Trigger). `tests/unit/focus-system.test.ts` proves
 * every Radix dialog in the codebase goes through those wrappers; `use-return-focus.test.tsx` covers
 * the hook's logic case by case.
 *
 * Every key pressed or click made on a freshly loaded page first waits for React to hydrate its
 * target: a server-rendered trigger is focusable and clickable before it has handlers, and an Enter,
 * a keystroke or a click that lands in that window does nothing (see `helpers/hydration.ts`).
 */
test.describe('focus returns to what opened an overlay (signed in)', () => {
  const dialog = (page: Page) => page.getByRole('dialog');

  async function openAddExpense(page: Page): Promise<Locator> {
    const add = page.getByTestId('entity-list-add');
    await waitForHydration(add);
    await add.focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
    return add;
  }

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  test('a controlled dialog, closed by Escape, by ✕ and by Cancel', async ({ page }) => {
    await page.goto(EXPENSES);

    let add = await openAddExpense(page);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(add).toBeFocused();

    add = await openAddExpense(page);
    await dialog(page).locator('[data-slot="dialog-close"]').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(add).toBeFocused();

    add = await openAddExpense(page);
    await dialog(page).locator('[data-slot="dialog-footer"] [data-variant="outline"]').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(add).toBeFocused();
  });

  test('a popover inside a dialog returns to its trigger and leaves the dialog open', async ({
    page,
  }) => {
    await page.goto(EXPENSES);
    await openAddExpense(page);

    const combobox = dialog(page).locator('button[role="combobox"]').first();
    await combobox.focus();
    await page.keyboard.press('Enter');
    await expect(combobox).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');

    await expect(combobox).toHaveAttribute('aria-expanded', 'false');
    await expect(combobox).toBeFocused();
    await expect(dialog(page)).toBeVisible();
  });

  test('a toolbar popover returns to its trigger', async ({ page }) => {
    await page.goto(EXPENSES);
    const filter = page.getByTestId('filter-combobox-trigger').first();
    await waitForHydration(filter);
    await filter.focus();
    await page.keyboard.press('Enter');
    await expect(filter).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('Escape');
    await expect(filter).toHaveAttribute('aria-expanded', 'false');
    await expect(filter).toBeFocused();
  });

  test('the quick-add, and a form it swapped in, return to the quick-add', async ({ page }) => {
    await page.goto(EXPENSES);
    const quickAdd = page.getByTestId('quick-add-trigger');

    await waitForHydration(quickAdd);
    await quickAdd.click();
    await expect(page.getByTestId('expense-form-notes')).toBeVisible({
      timeout: QUICK_ADD_OPEN_MS,
    });
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(quickAdd).toBeFocused();

    await quickAdd.click();
    await expect(page.getByTestId('expense-form-notes')).toBeVisible({
      timeout: QUICK_ADD_OPEN_MS,
    });
    // The swap: the income form is opened from INSIDE the expense form, which then goes away.
    await dialog(page)
      .getByRole('radio', { name: /^(Income|Ingreso)$/ })
      .click();
    await expect(page.locator('form#income-form')).toBeVisible();
    await expect(page.getByTestId('expense-form-notes')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(quickAdd).toBeFocused();
  });

  test('a type-to-confirm delete, which autofocuses its input, returns to the row’s Delete', async ({
    page,
  }) => {
    // Seeded through the API so the spec owns its row; the list is the subscriptions page, one of the
    // seven type-to-confirm deletes.
    const marker = testMarker('focus-type-to-confirm');
    const token = await apiToken();
    const api = await request.newContext({
      baseURL: API_BASE,
      extraHTTPHeaders: { Authorization: `Bearer ${token}` },
    });
    const created = await api.post('/subscriptions', {
      data: {
        name: marker,
        amount: '9.99',
        currency: 'USD',
        billing_cycle: 'monthly',
        next_billing_date: new Date().toISOString().slice(0, 10),
      },
    });
    expect(created.ok(), `seeding a subscription failed with ${created.status()}`).toBe(true);
    const { id } = (await created.json()) as { id: number };

    try {
      await page.goto(SUBSCRIPTIONS);
      // The row's last action is its Delete (the RowActionButton order is edit, archive, delete).
      const remove = page.getByRole('row').filter({ hasText: marker }).getByRole('button').last();
      await waitForHydration(remove);
      const open = async () => {
        await remove.focus();
        await page.keyboard.press('Enter');
        // Premise: the dialog's own input took focus, the case Radix never reports as an open.
        await expect(dialog(page).locator('input#type-to-confirm')).toBeFocused();
      };

      await open();
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);
      await expect(remove).toBeFocused();

      await open();
      await dialog(page).locator('[data-slot="dialog-footer"] [data-variant="outline"]').click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(remove).toBeFocused();
    } finally {
      await api.delete(`/subscriptions/${id}`);
      await api.dispose();
    }
  });

  test('a follow-up dialog opened from a closing form returns to the form’s opener', async ({
    page,
  }) => {
    /*
     * The one path the opener CHAIN exists for. Saving a "mark paid" expense at a different amount
     * than its obligation opens the amount-mismatch prompt while the expense form is still animating
     * out with focus on its Save button — so the prompt's own opener is Save, which is gone by the
     * time the prompt closes. Only the form's chain (its opener, the row's Mark paid) is left.
     */
    const marker = testMarker('focus-follow-up');
    const token = await apiToken();
    const api = await request.newContext({
      baseURL: API_BASE,
      extraHTTPHeaders: { Authorization: `Bearer ${token}` },
    });
    const created = await api.post('/payment-obligations', {
      data: {
        name: marker,
        amount: '100.00',
        currency: 'USD',
        next_due_date: new Date().toISOString().slice(0, 10),
        payment_method: 'cash',
        // Recurring, so marking it paid advances it and its row (and Mark paid) stay on the page.
        // A one-off would complete and leave the list, taking the opener with it.
        recurrence: 'monthly',
      },
    });
    expect(created.ok(), `seeding an obligation failed with ${created.status()}`).toBe(true);
    const { id } = (await created.json()) as { id: number };

    try {
      await page.goto(PAYMENT_OBLIGATIONS);
      // The row's first action is Mark paid.
      const markPaid = page
        .getByRole('row')
        .filter({ hasText: marker })
        .getByRole('button')
        .first();
      await waitForHydration(markPaid);
      await markPaid.focus();
      await page.keyboard.press('Enter');
      const form = dialog(page);
      await expect(page.getByTestId('expense-form-amount')).toBeVisible();

      // The form opens with the obligation's amount and no date: pick today, change the amount.
      await form.locator('button[aria-haspopup="dialog"]').first().click();
      await page.locator('.rdp-today button').first().click();
      const amount = page.getByTestId('expense-form-amount');
      await amount.focus();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.press('Backspace');
      await page.keyboard.type('250');
      await page.getByTestId('expense-form-notes').fill(marker);
      await page.getByTestId('expense-form-submit').click();

      // Premise: the prompt is up and the expense form has gone.
      await expect(page.getByTestId('expense-form-notes')).toHaveCount(0);
      await expect(dialog(page)).toHaveCount(1);

      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);
      await expect(markPaid).toBeFocused();
    } finally {
      const listed = await api.get('/expenses', { params: { search: marker } });
      const items = listed.ok()
        ? (((await listed.json()) as { items: { id: number }[] }).items ?? [])
        : [];
      for (const expense of items) await api.delete(`/expenses/${expense.id}`);
      await api.delete(`/payment-obligations/${id}`);
      await api.dispose();
    }
  });

  test('a clear button’s keyboard cue is not its hover cue', async ({ page }) => {
    // The search field's clear ✕, one of the four icon buttons that used to scale on focus exactly
    // as on hover. It only joins the tab order once the field has a value.
    await page.goto(EXPENSES);
    const search = page.locator('main [data-slot="input"]').first();
    await waitForHydration(search);
    await search.focus();
    await page.keyboard.type('x');
    const clear = search.locator('xpath=..').locator('button');
    await expect(clear).toHaveAttribute('tabindex', '0');
    await search.focus();
    await expectFocusCueDiffersFromHover(page, clear, clear.locator('svg'));
  });

  test.describe('below the breakpoint', () => {
    const TRIGGER = '[data-sidebar="trigger"]';
    const NAV = '[data-testid="sidebar-nav"]';

    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(PHONE);
    });

    test('the nav sheet returns to the hamburger', async ({ page }) => {
      await page.goto(EXPENSES);
      const hamburger = page.locator(TRIGGER);
      await waitForHydration(hamburger);
      await hamburger.click();
      await expect(page.locator(NAV)).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(page.locator(NAV)).toHaveCount(0);
      await expect(hamburger).toBeFocused();
    });

    test('the quick-add opened from the sheet returns to the hamburger', async ({ page }) => {
      // The form's trigger lives in the sheet, which is gone (trigger with it) before the form
      // mounts; the trigger disabled itself while loading, so nothing held focus either. The
      // recent-interaction scan skips the vanished trigger and finds the hamburger directly.
      await page.goto(EXPENSES);
      const hamburger = page.locator(TRIGGER);
      await waitForHydration(hamburger);
      await hamburger.click();
      await page.getByTestId('quick-add-trigger').click();
      await expect(page.getByTestId('expense-form-notes')).toBeVisible({
        timeout: QUICK_ADD_OPEN_MS,
      });
      // Premises: the sheet (and the trigger with it) is gone, and the form stayed open.
      await expect(page.locator(NAV)).toHaveCount(0);
      await expect(page.getByTestId('quick-add-trigger')).toHaveCount(0);
      await expect(dialog(page)).toHaveCount(1);

      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);
      await expect(hamburger).toBeFocused();
    });
  });
});

test.describe('the skip link (signed in)', () => {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`is the first Tab stop and lands in main at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(EXPENSES);
      const skip = page.getByTestId('skip-link');
      await waitForHydration(skip);
      /*
       * The page's own control, hydrated: Enter on the skip link moves focus into `main`, and the next
       * Tab must land on that control rather than on whatever follows in the document.
       */
      const firstControl = page.locator('main [data-slot="input"]').first();
      await expect(firstControl).toBeVisible({ timeout: 20_000 });
      await waitForHydration(firstControl);

      await page.keyboard.press('Tab');
      await expect(skip).toBeFocused();
      expect((await skip.boundingBox())?.width ?? 0).toBeGreaterThan(40);

      await page.keyboard.press('Enter');
      await expect(page.locator('main')).toBeFocused();
      expect(new URL(page.url()).hash).toBe('');

      // One more Tab reaches the page's own first control — the whole sidebar was skipped.
      await page.keyboard.press('Tab');
      const landed = await page.evaluate(() => ({
        inMain: document.querySelector('main')?.contains(document.activeElement) ?? false,
        element: document.activeElement?.outerHTML.slice(0, 160) ?? '',
      }));
      expect(landed.inMain, `Tab after the skip link landed on ${landed.element}`).toBe(true);
    });
  }
});

/*
 * The default focus as the app's own controls draw it: the search field (the Input wrapper's
 * `focus-within`), a toolbar filter (a hand-styled outline trigger) and a dialog's Cancel (the
 * base Button, on the dialog surface). Each measured against its real backdrop and every token surface.
 */
test('the focus line clears 3:1 on the app’s controls (signed in)', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(EXPENSES);

  const search = page.locator('main [data-slot="input"]').first();
  await tabTo(page, search);
  expectRingContrast(await measureRing(search.locator('xpath=..')));

  const filter = page.getByTestId('filter-combobox-trigger').first();
  await tabTo(page, filter);
  expect(await filter.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  expectRingContrast(await measureRing(filter));

  const add = page.getByTestId('entity-list-add');
  await waitForHydration(add);
  await add.focus();
  await page.keyboard.press('Enter');
  const cancel = page
    .getByRole('dialog')
    .locator('[data-slot="dialog-footer"] [data-variant="outline"]');
  await tabTo(page, cancel);
  expect(await cancel.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  expectRingContrast(await measureRing(cancel));
});

/*
 * One of each KIND of ✕ (packages/ui/src/lib/close-control.ts), each reached by Tab: its icon plays the
 * focus-bump, and the line (at 3:1) and glow are painted — on the control itself, or, for a field's ✕,
 * on the field it clears. `tests/unit/close-controls.test.ts` holds every ✕ in the code to one of these
 * kinds; this is where the paint is measured.
 */
test.describe('every kind of ✕ shows a line and a bump on keyboard focus (signed in)', () => {
  async function expectCloseFocus(page: Page, control: Locator, ringOn: Locator = control) {
    await tabTo(page, control);
    expect(await control.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
    expect(
      await control.locator('svg').evaluate((element) => getComputedStyle(element).animationName),
    ).toBe('focus-bump');
    // Let the control's own transitions (a hint's opacity, a panel still sliding in) come to rest
    // before the marks are read; one can be cancelled mid-way, so wait for none to be running.
    await expect.poll(() => ringOn.evaluate((element) => element.getAnimations().length)).toBe(0);
    expectRingContrast(await measureRing(ringOn));
  }

  test('surface: a dialog’s ✕', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(EXPENSES);
    const add = page.getByTestId('entity-list-add');
    await waitForHydration(add);
    await add.click();
    const close = page.getByRole('dialog').locator('[data-close-kind="surface"]');
    await expect(close).toBeVisible();
    await expectCloseFocus(page, close);
  });

  // The nav sheet hides its ✕ (the sidebar closes on navigation); the notification panel is the sheet
  // whose ✕ shows.
  test('surface: the phone notification panel’s ✕', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(EXPENSES);
    // Below `md` the bell lives in the nav sheet.
    const hamburger = page.locator('[data-sidebar="trigger"]');
    await waitForHydration(hamburger);
    await hamburger.click();
    // Opened from the keyboard, so the focus the panel moves inside it is a keyboard focus.
    const bell = page.getByTestId('notification-bell');
    await bell.focus();
    await page.keyboard.press('Enter');
    const close = page.getByTestId('notification-panel').locator('[data-close-kind="surface"]');
    await expect(close).toBeVisible();
    await expectCloseFocus(page, close);
  });

  test('inline: a hint’s dismiss', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/dashboard');
    const dismiss = page
      .getByTestId('hint-currency-hint-dismissed')
      .locator('[data-close-kind="inline"]');
    await waitForHydration(dismiss);
    await expectCloseFocus(page, dismiss);
  });

  test('field: the search box’s clear, marked on the field', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(EXPENSES);
    const search = page.locator('main [data-slot="input"]').first();
    await waitForHydration(search);
    await search.focus();
    await page.keyboard.type('x');
    const clear = search.locator('xpath=..').locator('[data-close-kind="field"]');
    await expect(clear).toHaveAttribute('tabindex', '0');
    await search.focus();
    await expectCloseFocus(page, clear, search.locator('xpath=..'));
  });

  test('chip: a selected item’s remove, marked on the chip', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const marker = testMarker('focus-chip');
    const created = await api.post('/investments', {
      data: { name: marker, category: 'stocks', base_currency: 'USD' },
    });
    expect(created.ok(), `seeding an investment failed with ${created.status()}`).toBe(true);
    const { id } = (await created.json()) as { id: number };
    try {
      await page.goto('/collections');
      const add = page.getByTestId('entity-list-add');
      await waitForHydration(add);
      await add.click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: /Search investments/ }).click();
      await page.getByRole('option', { name: marker }).click();
      await page.keyboard.press('Escape');
      const remove = dialog.locator('[data-close-kind="chip"]');
      await expect(remove).toBeVisible();
      await expectCloseFocus(page, remove, remove.locator('xpath=..'));
      expect(await remove.evaluate((element) => getComputedStyle(element).boxShadow)).toBe('none');
      // Nothing clips the glow, 3px outside the chip.
      const clip = await remove.evaluate((element) => {
        const chip = element.parentElement!.getBoundingClientRect();
        let box = element.parentElement!.parentElement;
        while (box && getComputedStyle(box).overflow !== 'hidden') box = box.parentElement;
        const edge = box!.getBoundingClientRect();
        return [chip.left - edge.left, chip.top - edge.top, edge.bottom - chip.bottom];
      });
      clip.forEach((room) => expect(room).toBeGreaterThanOrEqual(3));
      // High contrast mode drops the glow; an outline stays.
      await page.emulateMedia({ forcedColors: 'active' });
      expect(
        await remove
          .locator('xpath=..')
          .evaluate((element) => getComputedStyle(element).outlineStyle),
      ).toBe('solid');
    } finally {
      await api.delete(`/investments/${id}`);
    }
  });
});

/*
 * The controls that once showed nothing on keyboard focus, or only what hover shows. Each is hovered
 * first (no mark), then focused from the keyboard (the line and the glow).
 */
test.describe('keyboard focus shows on the quiet controls (signed in)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    // The cookie notice covers the foot of the page, where some of these are.
    await page.addInitScript(() => localStorage.setItem('cookie-consent-dismissed', 'true'));
  });

  test('sidebar rows, the open page’s row and Log out', async ({ page }) => {
    await page.goto(EXPENSES);
    const nav = page.getByTestId('sidebar-nav');
    const row = nav.locator('a[data-sidebar][data-active="false"]').first();
    await waitForHydration(row);
    await expectVisibleFocus(page, row);
    await expectVisibleFocus(page, nav.locator('a[data-sidebar][data-active="true"]').first());
    await expectVisibleFocus(page, page.getByTestId('sidebar-logout'));
    await expectVisibleFocus(
      page,
      page.getByTestId('currency-switcher').locator('button[aria-expanded]'),
    );
  });

  test('the round toggle’s options', async ({ page }) => {
    await page.goto('/localization');
    const options = page.locator('main [data-slot="toggle-group-item"]');
    await waitForHydration(options.first());
    await expectVisibleFocus(
      page,
      options.and(page.locator('[data-state="off"]')).first(),
      page.locator('main [data-slot="toggle-group"]').first(),
    );
  });

  test('the dashboard’s link cards', async ({ page }) => {
    await page.goto('/dashboard');
    const card = page.locator('main a:has(> [data-slot="card"])').first();
    await waitForHydration(card);
    await expectVisibleFocus(page, card, card.locator('[data-slot="card"]'));
  });

  test('the file drop areas', async ({ page }) => {
    await page.goto('/data');
    const areas = page.locator('main button:has(input[type="file"])');
    await waitForHydration(areas.first());
    await expect(areas).toHaveCount(2);
    await expectVisibleFocus(page, areas.first());
    await expectVisibleFocus(page, areas.last());
  });

  test('a sort header keeps an underline after the bump', async ({ page }) => {
    const token = await apiToken();
    const api = await request.newContext({
      baseURL: API_BASE,
      extraHTTPHeaders: { Authorization: `Bearer ${token}` },
    });
    const created = await api.post('/subscriptions', {
      data: {
        name: testMarker('focus-sort-header'),
        amount: '9.99',
        currency: 'USD',
        billing_cycle: 'monthly',
        next_billing_date: new Date().toISOString().slice(0, 10),
      },
    });
    expect(created.ok(), `seeding a subscription failed with ${created.status()}`).toBe(true);
    const { id } = (await created.json()) as { id: number };
    try {
      await page.goto(SUBSCRIPTIONS);
      const header = page.locator('main th button').first();
      await waitForHydration(header);
      const look = async () => {
        await header.evaluate((element) =>
          Promise.all(
            element.getAnimations({ subtree: true }).map((animation) => animation.finished),
          ),
        );
        return header.evaluate((element) => {
          const style = getComputedStyle(element);
          return { underline: style.textDecorationColor, text: style.color };
        });
      };
      await header.hover();
      const hovered = await look();
      expect(hovered.underline).not.toBe(hovered.text);
      await page.mouse.move(0, 0);
      await page.keyboard.press('Shift');
      await header.focus();
      const focused = await look();
      expect(focused.underline).toBe(focused.text);
    } finally {
      await api.delete(`/subscriptions/${id}`);
      await api.dispose();
    }
  });

  test('a disclosure', async ({ page }) => {
    await page.goto('/integrations');
    const disclosure = page
      .locator('main button[aria-controls][aria-expanded]:not([aria-haspopup])')
      .first();
    await waitForHydration(disclosure);
    await expectVisibleFocus(page, disclosure);
  });
});

test.describe('a field in error still shows focus (signed in)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  // The border colour and whether a glow is painted, once any transition has finished.
  const look = async (field: Locator) => {
    await field.evaluate((element) =>
      Promise.all(element.getAnimations().map((animation) => animation.finished)),
    );
    return field.evaluate((element) => {
      const style = getComputedStyle(element);
      return { border: style.borderTopColor, glow: / 3px(?!\d)/.test(style.boxShadow) };
    });
  };

  test('the text area turns red, and red with a glow when focused', async ({ page }) => {
    await page.goto(EXPENSES);
    await page.getByTestId('sidebar-nav').waitFor();
    const support = page.getByRole('button', { name: /^(Support|Soporte)$/ });
    await waitForHydration(support);
    await support.click();
    await page.getByRole('button', { name: /^(Send feedback|Enviar comentarios)$/i }).click();
    const dialog = page.getByRole('dialog');
    const field = dialog.locator('textarea');
    await expect(field).toBeVisible();
    await dialog.locator('[data-slot="dialog-close"]').focus();
    const valid = await look(field);
    await dialog.locator('[data-slot="dialog-footer"] button').last().click();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await dialog.locator('[data-slot="dialog-close"]').focus();
    const atRest = await look(field);
    expect(atRest.border).not.toBe(valid.border);
    expect(atRest.glow).toBe(false);
    await field.focus();
    expect(await look(field)).toEqual({ border: atRest.border, glow: true });
  });

  test('a form dropdown keeps its red border and gains a glow', async ({ page }) => {
    await page.goto('/investments');
    const add = page.getByTestId('entity-list-add');
    await waitForHydration(add);
    await add.click();
    await page.getByRole('dialog').locator('[data-slot="dialog-footer"] button').last().click();
    const field = page.getByRole('dialog').locator('button[role="combobox"][aria-invalid="true"]');
    await expect(field.first()).toBeVisible();
    await page.getByRole('dialog').locator('[data-slot="dialog-close"]').focus();
    const atRest = await look(field.first());
    expect(atRest.glow).toBe(false);
    await page.keyboard.press('Shift');
    await field.first().focus();
    expect(await look(field.first())).toEqual({ border: atRest.border, glow: true });
  });
});

test.describe('the calendar’s focused day (signed in)', () => {
  test('opens on the chosen day, and looks the same pressed as tabbed to', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(EXPENSES);
    const add = page.getByTestId('entity-list-add');
    await waitForHydration(add);
    await add.click();
    const trigger = page
      .getByRole('dialog')
      .locator('button[aria-haspopup="dialog"]:not([role="combobox"])')
      .first();
    await trigger.focus();
    await page.keyboard.press('Enter');
    // The form starts on today. Then a day of another month, which is where it opens next.
    await expect(page.locator('.rdp-today button')).toBeFocused();
    await page.locator('.rdp-button_previous').click();
    const tenth = page.locator('td[data-day$="-10"]:not([data-outside]) button');
    const picked = await tenth.locator('xpath=..').getAttribute('data-day');
    await tenth.click();
    // Gone, not only closing: reopened mid-exit it would be the same calendar, still on its way out.
    await expect(page.locator('.rdp-root')).toHaveCount(0);
    await trigger.focus();
    await page.keyboard.press('Enter');
    const day = page.locator(`td[data-day="${picked}"] button`);
    await expect(day).toBeFocused();

    await page.keyboard.press('ArrowLeft');
    const other = page.locator('td[data-focused="true"] button');
    await expect(other).toBeFocused();
    const byKeyboard = await measureRing(other);
    expectRingContrast(byKeyboard);
    const box = await day.boundingBox();
    await page.mouse.move(box!.x + 5, box!.y + 5);
    // Pressed and not released, since releasing picks the day and closes the calendar.
    await page.mouse.down();
    await expect(day).toBeFocused();
    expect(await measureRing(day)).toEqual(byKeyboard);
    await page.mouse.up();
  });
});
