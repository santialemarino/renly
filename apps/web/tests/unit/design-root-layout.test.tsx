// @vitest-environment node
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import RootLayout from '@/app/layout';
import { DESIGN_COOKIE, DESIGN_THEME_COOKIE } from '@/designs/constants';

/*
 * The document the server sends: with the preview off, the page it always sent, whatever the cookies
 * say; with a design chosen, the attributes and the stylesheet that draw it before the first paint.
 */

const jar = vi.hoisted(() => new Map<string, string>());

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
  }),
}));
vi.mock('@/app/globals.css', () => ({}));
vi.mock('next/font/local', () => ({ default: () => ({ className: 'font' }) }));
vi.mock('next-intl', () => ({
  NextIntlClientProvider: ({ children }: { children: ReactNode }) => children,
  useTranslations: () => (key: string) => key,
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getMessages: async () => ({}),
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/designs/registry', async () => ({
  DESIGNS: [(await import('../fixtures/designs/fixture')).fixtureDesign],
}));
// Loaded on demand in the app, which a synchronous render cannot wait for.
vi.mock('@/designs/design-root', () => ({
  DesignRoot: ({ design, children }: { design: string; children: ReactNode }) => (
    <div data-testid="design-root" data-for={design}>
      {children}
    </div>
  ),
}));

const html = async () => renderToStaticMarkup(await RootLayout({ children: <p>page</p> }));
const openingTag = (markup: string) => /<html[^>]*>/.exec(markup)?.[0];

beforeEach(() => {
  vi.stubEnv('DESIGN_PREVIEW', 'true');
  vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000');
  jar.set(DESIGN_COOKIE, 'fixture');
  jar.set(DESIGN_THEME_COOKIE, 'dark');
});
afterEach(() => {
  vi.unstubAllEnvs();
  jar.clear();
});

describe('the root layout', () => {
  it.each([
    ['off', 'false', 'http://localhost:3000'],
    ['asked for on a public origin', 'true', 'https://renly.app'],
  ])('adds nothing with the preview %s', async (_name, flag, origin) => {
    vi.stubEnv('DESIGN_PREVIEW', flag);
    vi.stubEnv('NEXTAUTH_URL', origin);
    const markup = await html();
    expect(openingTag(markup)).toBe('<html class="font" dir="ltr" lang="en">');
    expect(markup).toContain('<p>page</p>');
    expect(markup).not.toMatch(/design|data-theme/);
  });

  it('draws the chosen design before the first paint', async () => {
    const markup = await html();
    expect(openingTag(markup)).toContain('data-design="fixture" data-theme="dark"');
    expect(markup).toMatch(/<link[^>]*href="\/design-assets\/fixture\/design.css"/);
    expect(markup).toContain('data-for="fixture"');
  });

  it('offers the switcher but marks nothing for today’s look', async () => {
    jar.set(DESIGN_COOKIE, 'tampered');
    const markup = await html();
    expect(openingTag(markup)).toBe('<html class="font" dir="ltr" lang="en">');
    expect(markup).not.toContain('design-assets');
    expect(markup).toContain('data-for="current"');
  });
});
