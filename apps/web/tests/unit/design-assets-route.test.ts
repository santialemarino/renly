import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@/app/design-assets/[...path]/route';

/*
 * The route that hands out a design's files serves exactly the ones its manifest lists, only while the
 * preview is on. Everything else is one and the same 404, a file that does exist included.
 */

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/designs/registry', async () => ({
  DESIGNS: [(await import('../fixtures/designs/fixture')).fixtureDesign],
}));

const request = (...path: string[]) =>
  GET(new Request('http://localhost/design-assets'), { params: Promise.resolve({ path }) });

beforeEach(() => {
  // The route reads `designs/` under the app's root, which here is the fixtures folder.
  vi.spyOn(process, 'cwd').mockReturnValue(FIXTURES);
  vi.stubEnv('DESIGN_PREVIEW', 'true');
  vi.stubEnv('NEXTAUTH_URL', 'http://localhost:3000');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('design assets', () => {
  it('serves a listed file, uncached, with its type', async () => {
    const response = await request('fixture', 'design.css');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/css; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).toBe(
      readFileSync(join(FIXTURES, 'designs', 'fixture', 'design.css'), 'utf8'),
    );
  });

  it.each([
    ['off', 'false', 'http://localhost:3000'],
    ['on a public origin', 'true', 'https://renly.app'],
  ])('serves nothing with the preview %s', async (_name, flag, origin) => {
    vi.stubEnv('DESIGN_PREVIEW', flag);
    vi.stubEnv('NEXTAUTH_URL', origin);
    expect((await request('fixture', 'design.css')).status).toBe(404);
  });

  it.each([
    // On disk, but not listed.
    [['fixture', 'not-listed.txt']],
    [['fixture', 'index.ts']],
    [['fixture', 'slots', 'index.tsx']],
    [['fixture']],
    [['other', 'design.css']],
    // Each would reach a real file if the path were ever joined to the folder.
    [['fixture', '..', 'fixture', 'design.css']],
    [['fixture', '.', 'design.css']],
    [['..', 'designs', 'fixture', 'design.css']],
    [['fixture', '../../../../package.json']],
    [['fixture', '..%2f..%2f..%2f..%2fpackage.json']],
    [['fixture', 'design.css', '']],
    [['', 'fixture', 'design.css']],
    [['fixture', 'DESIGN.CSS']],
    [['fixture', 'design.css\0']],
    [['__proto__']],
  ])('refuses %j', async (path) => {
    expect((await request(...path)).status).toBe(404);
  });
});
