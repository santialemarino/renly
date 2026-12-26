import type { DesignManifest } from '@/designs/types';

// A design that exists for the tests only: it is not in the registry, so the app never offers it.
export const fixtureDesign: DesignManifest = {
  slug: 'fixture',
  label: 'Fixture',
  themes: ['light', 'dark'],
  assets: [{ path: 'design.css', contentType: 'text/css; charset=utf-8' }],
  stylesheets: ['design.css'],
  loadSlots: () => import('./slots'),
};
