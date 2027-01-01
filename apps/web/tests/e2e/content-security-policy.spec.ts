import { expect, test } from '@playwright/test';

import { LOGIN_ROUTE } from '@/config/routes';
import { cspViolations, recordCspViolations } from './helpers/csp';

/*
 * The Content-Security-Policy blocks code injected into a page. That every page still WORKS under it is
 * checked where every page is opened: `openForScan` in helpers/axe.ts fails on any blocked resource.
 */

const INJECTED = `
  <script>window.injected = 'inline script';</script>
  <img src="data:," onerror="window.injected = 'event handler'">
  <script src="https://example.com/injected.js"></script>`;

test('every response enforces a policy with a nonce of its own, which the page scripts carry', async ({
  request,
}) => {
  const nonces = [];
  for (let visit = 0; visit < 2; visit += 1) {
    const response = await request.get(LOGIN_ROUTE);
    const policy = response.headers()['content-security-policy'];
    const scripts = policy.split('; ').find((directive) => directive.startsWith('script-src'));
    const nonce = scripts?.match(/'nonce-([^']+)'/)?.[1];
    // A dev server adds 'unsafe-eval'; the unit test holds production to leaving it out.
    expect(scripts?.replace(" 'unsafe-eval'", '')).toBe(`script-src 'self' 'nonce-${nonce}'`);

    const tags = (await response.text()).match(/<script\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    expect(tags.filter((tag) => !tag.includes(`nonce="${nonce}"`))).toEqual([]);
    nonces.push(nonce);
  }
  expect(nonces[0]).not.toBe(nonces[1]);
});

test('code injected into the HTML never runs, and the page still does', async ({ page }) => {
  await recordCspViolations(page);
  let served = '';
  await page.route(`**${LOGIN_ROUTE}`, async (route) => {
    const response = await route.fetch();
    served = (await response.text()).replace('</body>', `${INJECTED}</body>`);
    await route.fulfill({ response, body: served });
  });

  await page.goto(LOGIN_ROUTE);
  // Mounted from an effect, so it is here only once the page's own scripts have run.
  await page.getByTestId('cookie-consent').waitFor();

  expect(served).toContain("window.injected = 'inline script'");
  expect(await page.evaluate(() => 'injected' in window)).toBe(false);
  expect((await cspViolations(page))?.toSorted()).toEqual([
    'script-src-attr: inline',
    'script-src-elem: https://example.com/injected.js',
    'script-src-elem: inline',
  ]);
});
