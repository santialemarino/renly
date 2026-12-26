import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { DESIGNS } from '@/designs/registry';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI = '../../packages/ui/src';
const PROTECTED = 'app/(protected)';

/*
 * Where a preview design has to hook onto a utility class, for want of an attribute that names the thing, the class
 * is somebody else's to change, and a rule that stops matching says nothing. So each one is listed with
 * the file it was written for: change the class there and this fails.
 */
const HOOKS: Record<string, string> = {
  'animate-focus-bump': `${PROTECTED}/dashboard/_components/link-card.tsx`,
  'animate-pulse-scale': 'components/segmented-pills.tsx',
  'bg-background': `${PROTECTED}/snapshots/_components/snapshots-grid.tsx`,
  'bg-muted': `${PROTECTED}/investments/_components/investments-data-table.tsx`,
  'bg-muted/40': `${PROTECTED}/shared/_components/pot-share-rows.tsx`,
  'border-border': `${PROTECTED}/shared/[groupId]/_components/group-hub-header.tsx`,
  'hover:text-destructive': 'components/row-action-button.tsx',
  'lucide-calendar': 'components/date-picker-input.tsx',
  'opacity-0': `${UI}/components/input.tsx`,
  'p-8': `${PROTECTED}/dashboard/page.tsx`,
  'px-1.5': `${PROTECTED}/investments/_components/investments-data-table.tsx`,
  'px-2.5': 'components/combobox-multi-select.tsx',
  'rounded-1.5xl': `${PROTECTED}/shared/[groupId]/_components/group-hub-header.tsx`,
  'rounded-full': 'components/pill-toggle-group.tsx',
  'size-12': 'components/error-state.tsx',
  'text-brand': 'components/date-picker-input.tsx',
  'text-d': 'components/section-header.tsx',
  'text-muted-foreground': 'components/form-combobox.tsx',
  'text-success': `${PROTECTED}/payments-calendar/_components/payments-calendar-list.tsx`,
  'text-warning': `${PROTECTED}/credit-cards/_components/credit-card-reconciliations-section.tsx`,
  group: `${PROTECTED}/snapshots/_components/snapshots-grid.tsx`,
  sticky: `${PROTECTED}/snapshots/_components/snapshots-grid.tsx`,
};

// Steps of the type scale and shapes so common that no one file stands for them.
const EVERYWHERE = [
  '-medium',
  '-semibold',
  'rounded',
  'shadow',
  'text-danger',
  'text-destructive',
  'text-heading-',
  'text-paragraph',
  'text-paragraph-mini',
  'text-paragraph-sm',
  'text-paragraph-xs',
];

// What a class is called where the component that draws it does not write it out.
const WRITTEN_AS: Record<string, string> = { 'lucide-calendar': 'CalendarDays' };

const hooksIn = (css: string) =>
  [...css.matchAll(/\[class[~*^$|]?=['"]([^'"]+)['"]\]/g)].map((match) => match[1]!);

const used = new Set(
  DESIGNS.flatMap(({ slug, stylesheets }) =>
    stylesheets.flatMap((file) => hooksIn(readFileSync(join(WEB, 'designs', slug, file), 'utf8'))),
  ),
);

describe('the designs’ hooks onto utility classes', () => {
  it('are all listed here, and nothing else is', () => {
    expect([...used].sort()).toEqual([...Object.keys(HOOKS), ...EVERYWHERE].sort());
  });

  it.each(Object.entries(HOOKS))('%s is still written in the file it styles', (hook, file) => {
    const source = readFileSync(join(WEB, file), 'utf8');
    const name = (WRITTEN_AS[hook] ?? hook).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Whole, or the start of a longer step where the stylesheet matches a part of the class.
    expect(source).toMatch(new RegExp(`(^|[\\s"'\`:])${name}`));
  });
});
