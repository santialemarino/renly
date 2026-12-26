import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DESIGNS } from '@/designs/registry';
import { isDesignPreviewOn } from '@/lib/design-preview';

export const dynamic = 'force-dynamic';

/*
 * The active design's stylesheet and fonts. A route rather than an import, because imported CSS would
 * ship to every visitor.
 *
 * The URL is only ever a key into the files the manifests list: what reaches the disk comes from the
 * manifest, never from the request.
 */
const FILES = new Map(
  DESIGNS.flatMap(({ slug, assets }) =>
    assets.map(({ path, contentType }) => [`${slug}/${path}`, { slug, path, contentType }]),
  ),
);

interface DesignAssetContext {
  params: Promise<{ path: string[] }>;
}

export async function GET(_request: Request, { params }: DesignAssetContext) {
  const file = isDesignPreviewOn() ? FILES.get((await params).path.join('/')) : undefined;
  if (!file) return new Response(null, { status: 404 });

  // Read where the sources are; the bundler must not try to trace the folder.
  const body = await readFile(
    join(/* turbopackIgnore: true */ process.cwd(), 'designs', file.slug, file.path),
  );
  return new Response(new Uint8Array(body), {
    headers: { 'Content-Type': file.contentType, 'Cache-Control': 'no-store' },
  });
}
