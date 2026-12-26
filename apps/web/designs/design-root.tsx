'use client';

import dynamic from 'next/dynamic';

/*
 * The preview's way in, rendered by the root layout only while the preview is on. The provider, the
 * switcher, the registry and the designs sit behind this one `import()`, so with the preview off no page
 * asks for any of them.
 */
export const DesignRoot = dynamic(() =>
  import('@/designs/design-provider').then((module) => module.DesignProvider),
);
