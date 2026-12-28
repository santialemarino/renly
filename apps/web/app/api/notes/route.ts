import { getSession, isAuthenticatedSession } from '@/lib/auth';
import { serverApiFetch } from '@/lib/server-api-fetch';

/*
 * Saves a note for the box that opens from any page, and answers with the API's status alone.
 *
 * An endpoint rather than a Server Action because the box needs a save it can give up on. Next runs a
 * page's actions one after the other and drops them on a navigation, so a save stuck on a dead connection
 * would hold up its own retry, and one still going when the person moves on might never answer.
 */
export async function POST(request: Request): Promise<Response> {
  const note = await request.json().catch(() => null);
  if (!note) return new Response(null, { status: 400 });

  // Another tab may have signed out, or signed in as somebody else. The text is its writer's only.
  const session = await getSession();
  if (!session || !isAuthenticatedSession(session) || session.user.id !== note.userId) {
    return new Response(null, { status: 401 });
  }

  const saved = await serverApiFetch('/notes', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.user.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ client_id: note.clientId, body: note.body }),
    cache: 'no-store',
  });
  return new Response(null, { status: saved.status });
}
