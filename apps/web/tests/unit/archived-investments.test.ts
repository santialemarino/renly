import { beforeEach, expect, it, vi } from 'vitest';

import { hasArchivedInvestments } from '@/lib/api/investments';

/*
 * The endpoint reads only private investments unless told otherwise, so a page that also lists the
 * co-owned ones has to say so: without it, a reader whose co-owned investments are all archived is told
 * there are none.
 */

vi.mock('server-only', () => ({}));

const api = vi.hoisted(() => ({ total: 0, ok: true, urls: [] as string[] }));
vi.mock('@/lib/authenticated-fetch', () => ({
  authenticatedFetch: async (url: string) => {
    api.urls.push(url);
    return {
      ok: api.ok,
      json: async () => ({ items: [], total: api.total, page: 1, page_size: 1, sections: [] }),
    };
  },
}));

beforeEach(() => {
  Object.assign(api, { total: 0, ok: true, urls: [] });
});

it('counts the archived ones in the scope the page reads', async () => {
  api.total = 1;
  expect(await hasArchivedInvestments('all')).toBe(true);
  const query = new URL(api.urls[0]!, 'http://api').searchParams;
  expect(query.get('scope')).toBe('all');
  expect(query.get('active_only')).toBe('false');
});

it('answers no when there are none, or when the read fails', async () => {
  expect(await hasArchivedInvestments('private')).toBe(false);
  Object.assign(api, { total: 1, ok: false });
  expect(await hasArchivedInvestments('private')).toBe(false);
});
