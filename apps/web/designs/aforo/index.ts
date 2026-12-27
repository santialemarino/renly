import type { DesignManifest } from '@/designs/types';

const STYLESHEETS = [
  'tokens.css',
  'components.css',
  'tables.css',
  'shell.css',
  'charts.css',
  'screens.css',
  'landing.css',
];

export const aforo: DesignManifest = {
  slug: 'aforo',
  label: 'Aforo',
  themes: ['light', 'dark'],
  assets: [
    ...STYLESHEETS.map((path) => ({ path, contentType: 'text/css; charset=utf-8' })),
    { path: 'fonts/strichpunkt-sans.woff2', contentType: 'font/woff2' },
    { path: 'fonts/instrument-sans-digits.woff2', contentType: 'font/woff2' },
  ],
  stylesheets: STYLESHEETS,
};
