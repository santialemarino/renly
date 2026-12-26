import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DESIGN_COOKIE, DESIGN_THEME_COOKIE } from '@/designs/constants';
import { getDesignPreview, isDesignActive, isDesignPreviewOn } from '@/lib/design-preview';
import { fixtureDesign } from '../fixtures/designs/fixture';

/*
 * The preview must be unreachable outside a developer's machine: off unless asked for, off on any origin
 * that is not local even when asked for, and today's look for any cookie that names no design.
 */

const jar = vi.hoisted(() => ({ values: new Map<string, string>(), reads: 0 }));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => {
    jar.reads += 1;
    return {
      get: (name: string) =>
        jar.values.has(name) ? { name, value: jar.values.get(name) } : undefined,
    };
  },
}));
vi.mock('@/designs/registry', async () => ({
  DESIGNS: [(await import('../fixtures/designs/fixture')).fixtureDesign],
}));

beforeEach(() => {
  jar.values.clear();
  jar.reads = 0;
  vi.stubEnv('DESIGN_PREVIEW', 'true');
  vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000');
});
afterEach(() => vi.unstubAllEnvs());

describe('the gate', () => {
  it.each([undefined, '', 'false', '1', 'TRUE', 'yes'])(
    'is off with DESIGN_PREVIEW=%s',
    (value) => {
      vi.stubEnv('DESIGN_PREVIEW', value);
      expect(isDesignPreviewOn()).toBe(false);
    },
  );

  it.each([
    'http://localhost:3000',
    'http://127.0.0.1:3100',
    'http://[::1]:3000',
    'http://renly.localhost:3000',
    'https://renly.test',
  ])('is on for the local origin %s', (origin) => {
    vi.stubEnv('NEXTAUTH_URL', origin);
    expect(isDesignPreviewOn()).toBe(true);
  });

  it.each([
    'https://renly.app',
    'https://localhost.renly.app',
    'https://notlocalhost',
    'https://contest',
    'http://192.168.0.10:3000',
    'https://renly.app/?host=localhost',
    'https://localhost@renly.app',
    'localhost:3000',
    'not a url',
  ])('is off for %s, whatever the variable says', (origin) => {
    vi.stubEnv('NEXTAUTH_URL', origin);
    expect(isDesignPreviewOn()).toBe(false);
  });

  it('reads an unset origin as localhost, except in a production build', () => {
    vi.stubEnv('NEXTAUTH_URL', undefined);
    expect(isDesignPreviewOn()).toBe(true);
    vi.stubEnv('NODE_ENV', 'production');
    expect(isDesignPreviewOn()).toBe(false);
  });
});

describe('the choice', () => {
  it('is null while off, without looking at the cookies', async () => {
    vi.stubEnv('DESIGN_PREVIEW', 'false');
    jar.values.set(DESIGN_COOKIE, 'fixture');
    expect(await getDesignPreview()).toBeNull();
    expect(await isDesignActive()).toBe(false);
    expect(jar.reads).toBe(0);
  });

  it('is the design the cookie names, in the theme it names', async () => {
    jar.values.set(DESIGN_COOKIE, 'fixture');
    jar.values.set(DESIGN_THEME_COOKIE, 'dark');
    expect(await getDesignPreview()).toEqual({ design: fixtureDesign, theme: 'dark' });
    expect(await isDesignActive()).toBe(true);
  });

  it.each([undefined, '', 'current', 'nope', 'Fixture', '../fixture', '__proto__', 'constructor'])(
    'is today’s look for the cookie %s',
    async (slug) => {
      if (slug !== undefined) jar.values.set(DESIGN_COOKIE, slug);
      expect(await getDesignPreview()).toEqual({ design: null, theme: 'light' });
      expect(await isDesignActive()).toBe(false);
    },
  );

  it('falls back to the first theme for one the design does not have', async () => {
    jar.values.set(DESIGN_COOKIE, 'fixture');
    jar.values.set(DESIGN_THEME_COOKIE, 'sepia');
    expect((await getDesignPreview())?.theme).toBe('light');
  });
});
