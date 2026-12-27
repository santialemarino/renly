import { aforo } from '@/designs/aforo';
import { trazo } from '@/designs/trazo';
import type { DesignManifest } from '@/designs/types';

// Every design the preview offers, in the switcher's order. One line per folder of `designs/`,
// and another in `slot-loaders.ts`.
export const DESIGNS: readonly DesignManifest[] = [trazo, aforo];
