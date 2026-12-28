import { beforeEach, describe, expect, it, vi } from 'vitest';

import { confirmRestore, previewRestore } from '@/app/(protected)/data/data-actions';
import en from '../../translations/en.json';

/*
 * The restore actions pass on a message only when the API refused the file. After a dropped connection
 * or a server error the rows may already be saved, so the client has to show its own warning instead.
 */

const authenticatedFetch = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => {
    const copy = en.apiErrors as Record<string, unknown>;
    return Object.assign((code: string) => copy[code], { has: (code: string) => code in copy });
  },
}));

beforeEach(() => {
  authenticatedFetch.mockReset();
});

describe.each([
  ['previewRestore', previewRestore],
  ['confirmRestore', confirmRestore],
])('%s', (_name, action) => {
  it('passes on the reason the API refused the file', async () => {
    authenticatedFetch.mockResolvedValue(
      Response.json({ detail: 'raw', code: 'request_too_large' }, { status: 413 }),
    );
    expect(await action(new FormData())).toEqual({ error: en.apiErrors.request_too_large });
  });

  it('gives no reason when the connection drops', async () => {
    authenticatedFetch.mockRejectedValue(new TypeError('fetch failed'));
    expect(await action(new FormData())).toEqual({ error: null });
  });

  it.each([
    ['a server error', Response.json({ detail: 'Internal server error.' }, { status: 500 })],
    ['an unreadable gateway page', new Response('<html>', { status: 502 })],
    ['an unreadable refusal', new Response('<html>', { status: 413 })],
  ])('gives no reason for %s', async (_case, response) => {
    authenticatedFetch.mockResolvedValue(response.clone());
    expect(await action(new FormData())).toEqual({ error: null });
  });
});
