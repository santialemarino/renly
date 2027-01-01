// The request header that carries the page's nonce from proxy.ts to the root layout.
export const NONCE_HEADER = 'x-nonce';

// A code no one can guess, new for every request.
export function createNonce(): string {
  return btoa(crypto.randomUUID());
}

/*
 * The Content-Security-Policy every page is served with (SEC-10). The browser refuses whatever it does
 * not allow, so a script injected into a page never runs: an inline script needs this request's nonce,
 * and a script file has to come from this site.
 *
 * Inline STYLES stay allowed: charts, toasts and animations write them as they run, and a style cannot
 * execute code.
 */
export function contentSecurityPolicy(nonce: string, isDevelopment: boolean): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    // React rebuilds server errors with eval in development, and only there.
    `script-src 'self' 'nonce-${nonce}'${isDevelopment ? " 'unsafe-eval'" : ''}`,
    // The service worker (public/sw.js).
    "worker-src 'self'",
    // Sentry error ingestion (INFRA-5) when NEXT_PUBLIC_SENTRY_DSN is set; harmless when it isn't.
    "connect-src 'self' https://*.sentry.io",
  ].join('; ');
}
