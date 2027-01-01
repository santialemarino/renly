import * as Sentry from '@sentry/nextjs';
import { config } from 'zod';

// This file runs before any page code, so before the first form schema exists. Zod otherwise tries to
// compile schemas with eval, which the Content-Security-Policy blocks and reports on every form page.
config({ jitless: true });

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

// Browser-side Sentry init (INFRA-5). Disabled unless NEXT_PUBLIC_SENTRY_DSN is set.
Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  environment: process.env.NODE_ENV,
  tracesSampleRate: 0,
});

// Lets Sentry tie performance spans to App Router client-side navigations.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
