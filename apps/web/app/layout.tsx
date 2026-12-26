import './globals.css';

import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { Toaster } from 'sonner';

import { UiLabelsProvider } from '@repo/ui/components';
import { cn } from '@repo/ui/lib';
import { CookieConsent } from '@/components/cookie-consent';
import { MotionProvider } from '@/components/motion-provider';
import { OG_SITE_DEFAULTS, siteConfig, TWITTER_SITE_DEFAULTS } from '@/config/site';
import { CURRENT_DESIGN, DESIGN_ASSETS_PATH } from '@/designs/constants';
import { DesignRoot } from '@/designs/design-root';
import { DESIGNS } from '@/designs/registry';
import { BRAND_SURFACE } from '@/lib/constants/brand';
import { getDesignPreview } from '@/lib/design-preview';
import { plusJakartaSans } from '@/lib/fonts/plus-jakarta-sans';
import { getLocaleDirection } from '@/lib/i18n/locales';

// Absolute base for resolving the favicon / Open Graph image URLs. Reuses NEXTAUTH_URL, the app's
// canonical web origin (see docs/technical/env-vars.md) — a runtime env, so it carries the real
// domain on every (dynamic) page render without a build arg. `||` (not `??`) so an empty value also
// falls back — new URL('') would throw here in the root layout and take down every page.
const siteUrl = process.env.NEXTAUTH_URL || 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: siteConfig.name,
  description: siteConfig.description,
  applicationName: siteConfig.name,
  appleWebApp: { capable: true, title: siteConfig.name, statusBarStyle: 'default' },
  openGraph: {
    ...OG_SITE_DEFAULTS,
    title: siteConfig.name,
    description: siteConfig.description,
  },
  twitter: {
    ...TWITTER_SITE_DEFAULTS,
    title: siteConfig.name,
    description: siteConfig.description,
  },
};

// How long (ms) a message stays up in a preview design, where it can also be closed.
const DESIGN_TOAST_MS = 5000;

// Browser/PWA chrome tint = the app's white surface, not the brand blue: iOS Safari ignores a custom
// theme-color (it tints from the page background) and an iOS home-screen app's status bar has no
// custom-color option — so white is what most users actually see. Keeps the chrome consistent
// instead of a blue bar that only Android would render.
export const viewport: Viewport = {
  themeColor: BRAND_SURFACE,
};

interface RootLayoutProps {
  children: React.ReactNode;
}

export default async function RootLayout({ children }: Readonly<RootLayoutProps>) {
  const locale = await getLocale();
  const messages = await getMessages();
  const t = await getTranslations('common.ui');
  // Null unless the design preview is on, and then nothing below adds anything to the page.
  const preview = await getDesignPreview();
  const design = preview?.design ?? null;

  /*
   * The accessible names @repo/ui renders itself (a dialog's close ✕, a search field's clear button,
   * the pagination arrows). They cannot arrive as props without every call site passing them, so the
   * package reads them from one context — defaulted to English — and this is the single place the app
   * translates them. A test asserts these keys, the package's defaults and both locales all agree.
   */
  const uiLabels = {
    close: t('close'),
    clear: t('clear'),
    pagination: t('pagination'),
    previousPage: t('previousPage'),
    nextPage: t('nextPage'),
    toggleSidebar: t('toggleSidebar'),
    sidebarTitle: t('sidebarTitle'),
    sidebarDescription: t('sidebarDescription'),
  };

  return (
    <html
      className={cn(plusJakartaSans.className, plusJakartaSans.variable)}
      dir={getLocaleDirection(locale)}
      lang={locale}
      {...(design && { 'data-design': design.slug, 'data-theme': preview?.theme })}
    >
      <body
        className={cn(
          'min-h-safe-bottom md:min-h-screen w-full bg-muted/30 antialiased overflow-x-hidden',
        )}
      >
        {design?.stylesheets.map((path) => (
          <link
            key={path}
            rel="stylesheet"
            href={`${DESIGN_ASSETS_PATH}/${design.slug}/${path}`}
            precedence="design"
          />
        ))}
        <MotionProvider>
          <NextIntlClientProvider messages={messages}>
            <UiLabelsProvider labels={uiLabels}>
              {preview ? (
                <DesignRoot
                  design={design?.slug ?? CURRENT_DESIGN}
                  theme={preview.theme}
                  options={DESIGNS.map(({ slug, label, themes }) => ({ slug, label, themes }))}
                >
                  {children}
                </DesignRoot>
              ) : (
                children
              )}
              <CookieConsent />
              <Toaster
                richColors
                {...(design && {
                  closeButton: true,
                  duration: DESIGN_TOAST_MS,
                  toastOptions: { closeButtonAriaLabel: t('close') },
                })}
              />
            </UiLabelsProvider>
          </NextIntlClientProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
