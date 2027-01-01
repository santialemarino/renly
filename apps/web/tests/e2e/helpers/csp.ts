import type { Page } from '@playwright/test';

declare global {
  interface Window {
    cspViolations?: string[];
  }
}

// Records everything the page's Content-Security-Policy blocks, from the first byte of the next load.
export async function recordCspViolations(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.cspViolations?.push(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });
}

// What was blocked on the current page; undefined when nothing was recording.
export function cspViolations(page: Page): Promise<string[] | undefined> {
  return page.evaluate(() => window.cspViolations);
}
