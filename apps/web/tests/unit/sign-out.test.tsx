import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { LOGIN_ROUTE } from '@/config/routes';
import { useSignOut } from '@/lib/hooks/use-sign-out';
import { createQuickSaveDraftStore } from '@/lib/quick-save-draft';

/* Signing out leaves no draft behind, and there is one way to sign out. */

const mocks = vi.hoisted(() => ({ signOut: vi.fn(), push: vi.fn() }));
vi.mock('@/auth', () => ({ userSignOut: mocks.signOut }));
vi.mock('@/lib/hooks/use-pending-router', () => ({
  usePendingRouter: () => ({ push: mocks.push }),
}));

const draft = () => {
  const store = createQuickSaveDraftStore('1');
  store.pull();
  return store.get().body;
};

beforeEach(() => {
  mocks.push.mockReset();
  mocks.signOut.mockReset().mockResolvedValue(undefined);
  createQuickSaveDraftStore('1').write('milk');
});

it('clears the draft and goes to the login page', async () => {
  const { result } = renderHook(() => useSignOut());
  await result.current();
  expect(draft()).toBe('');
  expect(mocks.push).toHaveBeenCalledWith(LOGIN_ROUTE);
});

it('keeps the draft when signing out failed', async () => {
  mocks.signOut.mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useSignOut());
  await expect(result.current()).rejects.toThrow('offline');
  expect(draft()).toBe('milk');
  expect(mocks.push).not.toHaveBeenCalled();
});

// Through an import on one line or several, a namespace, or `auth.ts` loaded later.
const SIGNS_OUT = /\buserSignOut\b|\.signOut\b|\{[^{}]*\bsignOut\b[^{}]*\}\s*(from\b|=\s*await\b)/;

it('is the only way the app signs anybody out', () => {
  expect("import {\n  auth,\n  signOut,\n} from '@/auth';").toMatch(SIGNS_OUT);
  expect("const { signOut } = await import('@/auth');").toMatch(SIGNS_OUT);
  expect('const signOut = useSignOut();').not.toMatch(SIGNS_OUT);

  const web = join(__dirname, '..', '..');
  const callers = ['app', 'components', 'lib'].flatMap((dir) =>
    readdirSync(join(web, dir), { recursive: true, encoding: 'utf8' })
      .map((file) => join(web, dir, file))
      .filter((file) => /\.tsx?$/.test(file) && SIGNS_OUT.test(readFileSync(file, 'utf8')))
      .map((file) => relative(web, file)),
  );
  expect(callers).toEqual([join('lib', 'hooks', 'use-sign-out.ts')]);
});
