import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/notes/route';
import { POST as POST_TASK } from '@/app/api/tasks/route';

/* Who may save through the quick save box's two endpoints, which are one underneath, and what each sends on. */

const mocks = vi.hoisted(() => ({ session: vi.fn(), api: vi.fn() }));
vi.mock('@/lib/auth', async () => ({
  getSession: mocks.session,
  isAuthenticatedSession: (session: { user?: { error?: string } } | null) =>
    !!session?.user && !session.user.error,
}));
vi.mock('@/lib/server-api-fetch', () => ({ serverApiFetch: mocks.api }));

const NOTE = { userId: '7', clientId: 'an-id', body: ' milk ' };

const save = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request('http://localhost/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Host: 'renly.test', ...headers },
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

  it('takes a page of its own, straight or behind a proxy', async () => {
    const own: Record<string, string>[] = [
      { Origin: 'https://renly.test' },
      { Origin: 'https://renly.test', Host: 'web:3000', 'X-Forwarded-Host': 'renly.test, inner' },
      { 'Content-Type': 'application/json; charset=utf-8' },
    ];
    for (const headers of own) expect((await save(NOTE, headers)).status).toBe(201);
  });

  it.each([
    [403, "another site's page", { Origin: 'https://evil.test' }],
    [403, 'a page with no origin of its own', { Origin: 'null' }],
    [
      403,
      'a site named like the inner host',
      { Origin: 'https://web:3000', Host: 'web:3000', 'X-Forwarded-Host': 'renly.test' },
    ],
    [415, 'a plain form', { 'Content-Type': 'text/plain' }],
  ])('answers %i to %s, before anything is read', async (status, _, headers) => {
    expect((await save(NOTE, headers)).status).toBe(status);
    expect(mocks.session).not.toHaveBeenCalled();
    expect(mocks.api).not.toHaveBeenCalled();
  });

  it('looks at who is asking before the body', async () => {
    mocks.session.mockResolvedValue(null);
    expect((await save('not json')).status).toBe(401);
  });

  it('takes the longest note there can be, and nothing longer', async () => {
    // Six bytes each in JSON.
    expect((await save({ ...NOTE, body: '\x01'.repeat(10_000) })).status).toBe(201);
    mocks.api.mockClear();
    expect((await save({ ...NOTE, body: '\x01'.repeat(10_200) })).status).toBe(413);
    expect(mocks.api).not.toHaveBeenCalled();
  });
});

describe('POST /api/tasks', () => {
  const TASK = { ...NOTE, body: 'milk', day: '2027-01-04' };
  const saveTask = (body: unknown) =>
    POST_TASK(
      new Request('http://localhost/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Host: 'renly.test' },
        body: JSON.stringify(body),
      }),
    );

  it.each(['2027-01-04', null])('sends the task on with its day, %s', async (day) => {
    expect((await saveTask({ ...TASK, day })).status).toBe(201);
    const [path, init] = mocks.api.mock.calls[0]!;
    expect(path).toBe('/tasks');
    expect(init.headers.Authorization).toBe('Bearer token');
    expect(JSON.parse(init.body)).toEqual({ client_id: 'an-id', title: 'milk', due_on: day });
  });

  it('takes the longest task there can be, and nothing longer', async () => {
    expect((await saveTask({ ...TASK, body: '\x01'.repeat(500) })).status).toBe(201);
    expect((await saveTask({ ...TASK, body: '\x01'.repeat(700) })).status).toBe(413);
  });

  it('refuses it when somebody else is signed in', async () => {
    mocks.session.mockResolvedValue({ user: { id: '8', accessToken: 'token' } });
    expect((await saveTask(TASK)).status).toBe(401);
    expect(mocks.api).not.toHaveBeenCalled();
  });
});
