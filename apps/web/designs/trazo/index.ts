import type { DesignManifest } from '@/designs/types';

export const trazo: DesignManifest = {
  slug: 'trazo',
  label: 'Trazo',
  themes: ['light', 'dark'],
  assets: [
    { path: 'tokens.css', contentType: 'text/css; charset=utf-8' },
    { path: 'components.css', contentType: 'text/css; charset=utf-8' },
    { path: 'tables.css', contentType: 'text/css; charset=utf-8' },
    { path: 'shell.css', contentType: 'text/css; charset=utf-8' },
    { path: 'charts.css', contentType: 'text/css; charset=utf-8' },
    { path: 'screens.css', contentType: 'text/css; charset=utf-8' },
    { path: 'landing.css', contentType: 'text/css; charset=utf-8' },
    { path: 'fonts/recursive.woff2', contentType: 'font/woff2' },
  ],
  stylesheets: [
    'tokens.css',
    'components.css',
    'tables.css',
    'shell.css',
    'charts.css',
    'screens.css',
    'landing.css',
  ],
};
