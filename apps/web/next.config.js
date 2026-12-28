/* global process */
import path from 'node:path';
import { withSentryConfig } from '@sentry/nextjs/config';
import createNextIntlPlugin from 'next-intl/plugin';

// Content-Security-Policy value, served in report-only mode (SEC-10). Report-only collects
// violation reports without blocking anything, so it cannot break the app. A real, enforced
// CSP for Next.js requires a per-request script nonce injected via middleware so that
// 'unsafe-inline' can be dropped from script-src; Next's inline bootstrap/runtime scripts
// would otherwise be blocked. That nonce work — and flipping this to the enforcing
// Content-Security-Policy header — is deferred to a follow-up.
const contentSecurityPolicyReportOnly = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  // Sentry error ingestion (INFRA-5) when NEXT_PUBLIC_SENTRY_DSN is set; harmless when it isn't.
  "connect-src 'self' https://*.sentry.io",
].join('; ');

// HTTP security headers applied to every route (SEC-10).
const securityHeaders = [
  // Force HTTPS for two years, including subdomains. Browsers ignore this over plain HTTP
  // (e.g. local dev), so sending it everywhere is safe.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  // Stop the browser from MIME-sniffing a response away from the declared content type.
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // Disallow framing entirely (clickjacking protection). CSP frame-ancestors mirrors this
  // once CSP is enforced.
  { key: 'X-Frame-Options', value: 'DENY' },
  // Send the full URL same-origin, only the origin cross-origin, and nothing on downgrade.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Turn off powerful browser features the app never uses, so injected or third-party code
  // can't request them. Clipboard (used by the copy button) keeps its default same-origin
  // allowance since it isn't listed here.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy-Report-Only', value: contentSecurityPolicyReportOnly },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    serverActions: {
      // Applies to every server action; restoring a backup is the one that needs it. It has to stay
      // above MAX_RESTORE_FILE_BYTES plus the form's own overhead, and under the 10 MB at which Next
      // cuts off a request body on its way through proxy.ts.
      bodySizeLimit: '9mb',
    },
  },
  // Apply the security headers to all routes.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
    ];
  },
  turbopack: {
    root: path.resolve(import.meta.dirname, '../..'), // Workspace root for monorepo (fixes Docker build)
    rules: {
      '*.svg': {
        as: '*.js',
        loaders: ['@svgr/webpack'],
      },
    },
  },
};

const withNextIntl = createNextIntlPlugin();

// Sentry build-time options (INFRA-5). Error capture is gated at runtime on NEXT_PUBLIC_SENTRY_DSN
// (see the sentry.*.config + instrumentation files), so wrapping here is inert until a DSN is set.
// Source maps are only uploaded when SENTRY_AUTH_TOKEN is present (set in the deploy environment),
// so local and CI builds neither upload nor require Sentry credentials.
const sentryBuildOptions = {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  silent: true,
  widenClientFileUpload: true,
  webpack: { treeshake: { removeDebugLogging: true } },
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
};

export default withSentryConfig(withNextIntl(nextConfig), sentryBuildOptions);
