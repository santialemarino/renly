import { expect, request, test } from '@playwright/test';

import { ROUTES } from '@/config/routes';
import { API_BASE, apiToken } from './helpers/api';
import { testMarker } from './helpers/factories';

const STORAGE_KEY = 'accounts-reconcile-hint-dismissed';

/*
 * A dismissed hint is hidden by a small inline script before the page paints (components/
 * dismissable-hint.tsx), which the Content-Security-Policy only runs when it carries the request's
 * nonce. With the app's own files held back React never starts, so that script is all that can hide it.
 * The hint used is the accounts page's, which needs one account to exist.
 */
test('the policy lets the script that hides a dismissed hint run', async ({ page }) => {
  const api = await request.newContext({
    baseURL: API_BASE,
    extraHTTPHeaders: { Authorization: `Bearer ${await apiToken()}` },
  });
  const created = await api.post('/accounts', {
    data: {
      name: testMarker('csp'),
      type: 'bank',
      currency: 'ARS',
      opening_balance: '1000.00',
      opening_date: new Date().toISOString().slice(0, 10),
    },
  });
  expect(created.ok()).toBe(true);

  try {
    await page.route('**/_next/static/**/*.js*', (route) => route.abort());
    await page.goto(ROUTES.accounts);
    const hint = page.getByTestId(`hint-${STORAGE_KEY}`);
    await expect(hint).toBeVisible();

    await page.evaluate((key) => localStorage.setItem(key, 'true'), STORAGE_KEY);
    await page.reload();
    await expect(hint).toBeAttached();
    await expect(hint).toBeHidden();
  } finally {
    await api.delete(`/accounts/${(await created.json()).id}`);
    await api.dispose();
  }
});
