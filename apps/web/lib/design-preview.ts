import 'server-only';

import { cookies } from 'next/headers';

import { DESIGN_COOKIE, DESIGN_THEME_COOKIE } from '@/designs/constants';
import { DESIGNS } from '@/designs/registry';
import type { DesignManifest, DesignTheme } from '@/designs/types';

/*
 * The design preview's gate: the same screens in another look, on a developer's machine only.
 *
 * On needs BOTH `DESIGN_PREVIEW=true` and a local origin, so a deployment that sets the variable by
 * mistake still serves today's look. Off, the cookies are not even read.
 */

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
const LOCAL_SUFFIXES = ['.localhost', '.test'];

// An unset origin is localhost, as it is for the rest of the app — except in a production build, where
// it means a deployment that did not say where it lives.
function isLocalOrigin(): boolean {
  const origin = process.env.NEXTAUTH_URL;
  if (!origin) return process.env.NODE_ENV !== 'production';
  if (!URL.canParse(origin)) return false;
  const { hostname } = new URL(origin);
  return (
    LOCAL_HOSTNAMES.has(hostname) || LOCAL_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  );
}

export function isDesignPreviewOn(): boolean {
  return process.env.DESIGN_PREVIEW === 'true' && isLocalOrigin();
}

export interface DesignPreview {
  // Null for today's look, which is also what any unknown cookie value gives.
  design: DesignManifest | null;
  theme: DesignTheme;
}

// The visitor's preview choice, or null while the preview is off.
export async function getDesignPreview(): Promise<DesignPreview | null> {
  if (!isDesignPreviewOn()) return null;
  const cookieStore = await cookies();
  const slug = cookieStore.get(DESIGN_COOKIE)?.value;
  const design = DESIGNS.find((candidate) => candidate.slug === slug) ?? null;
  const savedTheme = cookieStore.get(DESIGN_THEME_COOKIE)?.value;
  const themes = design?.themes ?? (['light'] as const);
  return { design, theme: themes.find((theme) => theme === savedTheme) ?? themes[0] };
}

// Whether another look is on screen, for a read only a design uses.
export async function isDesignActive(): Promise<boolean> {
  return Boolean((await getDesignPreview())?.design);
}
