import { NextResponse } from 'next/server';

import { auth } from '@/auth';
import { contentSecurityPolicy, createNonce, NONCE_HEADER } from '@/lib/content-security-policy';

/*
 * The auth gate (`authorized` in auth.config.ts) answers first; a request it lets through is then given
 * its Content-Security-Policy. The policy goes on the REQUEST too, which is where Next reads the nonce
 * it puts on its own scripts.
 */
export const proxy = auth((request) => {
  const nonce = createNonce();
  const policy = contentSecurityPolicy(nonce, process.env.NODE_ENV === 'development');

  const headers = new Headers(request.headers);
  headers.set(NONCE_HEADER, nonce);
  headers.set('Content-Security-Policy', policy);

  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
});

export const config = {
  /*
   * Run on all routes except Next.js internals, static files, and NextAuth API routes.
   *
   * `sw.js` is excluded by name rather than by extension: it is the service worker, served from
   * `public/` at the origin root, and it must be fetchable in every auth state — a worker that got a
   * redirect to the login page would register as an HTML document and silently receive nothing.
   * It already falls through today (the gate only redirects on known protected routes), so this keeps
   * the auth middleware off a static file rather than fixing a break.
   */
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|sw.js|api/auth|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
