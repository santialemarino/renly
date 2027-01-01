import { getSession, isAuthenticatedSession } from '@/lib/auth';
import { serverApiFetch } from '@/lib/server-api-fetch';

const refuse = (status: number) => new Response(null, { status });

// Whether another site's page sent it, told the way Next tells it for a Server Action: behind a proxy the
// host the browser asked for is the forwarded one. Only a browser sends an Origin.
function isCrossOrigin({ headers }: Request): boolean {
  const origin = headers.get('origin');
  if (origin === null) return false;
  const host = headers.get('x-forwarded-host')?.split(',')[0]?.trim() || headers.get('host');
  return !URL.canParse(origin) || new URL(origin).host !== host;
}

// The body as text, or null as soon as it is longer than `maxBytes`.
async function readBounded(request: Request, maxBytes: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// What the box sends, as JSON from outside: the API is what checks each field.
type SentFields = Record<'clientId' | 'body' | 'day', unknown>;

interface QuickSaveEndpoint {
  // The API's endpoint, and its request body from what the box sent.
  path: string;
  toRequest: (sent: SentFields) => object;
  // The longest text it takes, in characters.
  maxText: number;
}

/*
 * The endpoint that saves for the box that opens from any page, and answers with the API's status alone.
 *
 * An endpoint rather than a Server Action because the box needs a save it can give up on. Next runs a
 * page's actions one after the other and drops them on a navigation, so a save stuck on a dead connection
 * would hold up its own retry, and one still going when the person moves on might never answer. So the
 * checks an action gets from Next are made here.
 */
export function quickSaveEndpoint({ path, toRequest, maxText }: QuickSaveEndpoint) {
  // The longest there can be: JSON writes a character in six bytes at most, and the rest needs little.
  const maxBytes = maxText * 6 + 1_000;

  return async function POST(request: Request): Promise<Response> {
    if (isCrossOrigin(request)) return refuse(403);
    if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) {
      return refuse(415);
    }
    const session = await getSession();
    if (!session || !isAuthenticatedSession(session)) return refuse(401);

    const text = await readBounded(request, maxBytes);
    if (text === null) return refuse(413);
    const sent = parse(text);
    if (!sent) return refuse(400);
    // Another tab may have signed in as somebody else. The text is its writer's only.
    if (session.user.id !== sent.userId) return refuse(401);

    const saved = await serverApiFetch(path, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.user.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(toRequest(sent)),
      cache: 'no-store',
    });
    return new Response(null, { status: saved.status });
  };
}
