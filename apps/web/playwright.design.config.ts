import { defineConfig, devices } from '@playwright/test';

import base from './playwright.config';
import { AUTH_STATE_PATH, e2eCredentials } from './tests/e2e/helpers/auth';

/*
 * The design preview's own specs, on a server started with `DESIGN_PREVIEW=true`. Apart from the e2e
 * suite, whose CI run has the preview off and refuses any spec that skips. Nothing here skips: with no
 * account to sign in as, or a server without the preview, the run fails and says so.
 */
if (!e2eCredentials()) {
  throw new Error('Set E2E_EMAIL and E2E_PASSWORD: every design spec runs signed in.');
}

export default defineConfig({
  ...base,
  testDir: './tests/design',
  projects: [
    {
      name: 'design',
      use: { ...devices['Desktop Chrome'], storageState: AUTH_STATE_PATH },
    },
  ],
});
