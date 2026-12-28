import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/notes/route';

/* Who may save through the note box's endpoint, and what it sends on. */

const mocks = vi.hoisted(() => ({ session: vi.fn(), api: vi.fn() }));
vi.mock('@/lib/auth', async () => ({
  getSession: mocks.session,
  isAuthenticatedSession: (session: { user?: { error?: string } } | null) =>
    !!session?.user && !session.user.error,
}));
vi.mock('@/lib/server-api-fetch', () => ({ serverApiFetch: mocks.api }));

const NOTE = { userId: '7', clientId: 'an-id', body: ' milk ' };

const save = (body: unknown) =>
  POST(
    new Request('http://localhost/api/notes', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  mocks.api.mockReset().mockResolvedValue(new Response('{}', { status: 201 }));
  mocks.session.mockReset().mockResolvedValue({ user: { id: '7', accessToken: 'token' } });
});

describe('POST /api/notes', () => {
  it("sends the note on under its writer's token", async () => {
    expect((await save(NOTE)).status).toBe(201);
    const [path, init] = mocks.api.mock.calls[0]!;
    expect(path).toBe('/notes');
    expect(init.headers.Authorization).toBe('Bearer token');
    expect(JSON.parse(init.body)).toEqual({ client_id: 'an-id', body: ' milk ' });
  });

  it.each([
    ['nobody is signed in', null],
    ['the session has ended', { user: { id: '7', accessToken: 'token', error: 'SessionExpired' } }],
    ['somebody else is signed in', { user: { id: '8', accessToken: 'token' } }],
  ])('refuses it when %s', async (_, session) => {
    mocks.session.mockResolvedValue(session);
    expect((await save(NOTE)).status).toBe(401);
    expect(mocks.api).not.toHaveBeenCalled();
  });

  it("answers with the API's refusal, and refuses what is not JSON", async () => {
    mocks.api.mockResolvedValue(new Response('{}', { status: 422 }));
    expect((await save(NOTE)).status).toBe(422);
    expect((await save('not json')).status).toBe(400);
  });
});
