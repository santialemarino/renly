import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { CURRENT_DESIGN } from '@/designs/constants';
import { DESIGNS } from '@/designs/registry';
import type { DesignManifest } from '@/designs/types';
import { fixtureDesign } from '../fixtures/designs/fixture';

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', '..');
const DESIGNS_DIR = join(WEB, 'designs');
const FIXTURE_DIR = join(here, '..', 'fixtures', 'designs');

// Every selector of a stylesheet, without comments, at-rule preludes and keyframe steps.
function selectorsOf(css: string): string[] {
  const bare = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '')
    .replace(/@font-face\s*\{[^}]*\}/g, '');
  return [...bare.matchAll(/([^{};]+)\{/g)]
    .map((match) => match[1]!.trim())
    .filter((prelude) => !prelude.startsWith('@'))
    .flatMap((prelude) => prelude.split(/,(?![^(]*\))/))
    .map((selector) => selector.trim());
}

/*
 * What is wrong between a folder of designs and the list that offers them. A function, so the same check
 * is shown to fail on the fixture below: with no design registered it would otherwise pass on nothing.
 */
function problemsIn(dir: string, designs: readonly DesignManifest[]): string[] {
  const folders = readdirSync(dir).filter((entry) => statSync(join(dir, entry)).isDirectory());
  const slugs = designs.map((design) => design.slug);
  return [
    ...folders.filter((name) => !slugs.includes(name)).map((name) => `${name}: not registered`),
    ...slugs.filter((slug) => !folders.includes(slug)).map((slug) => `${slug}: no folder`),
    ...slugs
      .filter((slug, index) => slugs.indexOf(slug) !== index)
      .map((slug) => `${slug}: registered twice`),
    ...designs.flatMap(({ slug, assets, stylesheets }) => {
      const paths = assets.map((asset) => asset.path);
      return [
        ...(slug === CURRENT_DESIGN || !/^[a-z][a-z0-9-]*$/.test(slug) ? [`${slug}: slug`] : []),
        ...paths
          .filter((path) => path.split('/').includes('..') || !existsSync(join(dir, slug, path)))
          .map((path) => `${slug}/${path}: no such file`),
        ...stylesheets
          .filter((path) => !paths.includes(path))
          .map((path) => `${slug}/${path}: stylesheet not among the assets`),
        ...stylesheets
          .filter((path) => existsSync(join(dir, slug, path)))
          .flatMap((path) =>
            selectorsOf(readFileSync(join(dir, slug, path), 'utf8'))
              .filter((selector) => !selector.includes(`[data-design='${slug}']`))
              .map((selector) => `${slug}/${path}: unscoped selector ${selector}`),
          ),
      ];
    }),
  ];
}

describe('designs and their registry', () => {
  it('agree', () => {
    expect(problemsIn(DESIGNS_DIR, DESIGNS)).toEqual([]);
  });

  it('would not agree with a folder or a line missing, or a file unlisted', () => {
    expect(problemsIn(FIXTURE_DIR, [fixtureDesign])).toEqual([]);
    expect(problemsIn(FIXTURE_DIR, [])).toEqual(['fixture: not registered']);
    expect(problemsIn(DESIGNS_DIR, [fixtureDesign])).toContain('fixture: no folder');
    expect(problemsIn(FIXTURE_DIR, [fixtureDesign, fixtureDesign])).toContain(
      'fixture: registered twice',
    );
    const assets = [{ path: 'gone.woff2', contentType: 'font/woff2' }];
    expect(problemsIn(FIXTURE_DIR, [{ ...fixtureDesign, assets }])).toEqual([
      'fixture/gone.woff2: no such file',
      'fixture/design.css: stylesheet not among the assets',
    ]);
  });

  it('would catch a rule that reaches today’s look', () => {
    const css = `/* a { } */ @font-face { font-family: 'X'; }
      @keyframes rise { from { top: 0; } to { top: 1px; } }
      [data-design='x'] .card, .card:is(a, b) { color: red; }
      @media (min-width: 1px) { [data-design='x'] p { color: red; } body { color: red; } }`;
    expect(selectorsOf(css)).toEqual([
      "[data-design='x'] .card",
      '.card:is(a, b)',
      "[data-design='x'] p",
      'body',
    ]);
  });
});

/*
 * With the preview off nobody may download any of it. The provider, the switcher and the registry are
 * reached by the browser through one `import()` only, so nothing else may import them statically.
 */
describe('the preview’s code', () => {
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        return entry === 'node_modules' || entry === 'tests' || entry.startsWith('.')
          ? []
          : sources(full);
      }
      return /\.tsx?$/.test(entry) ? [full] : [];
    });
  const importersOf = (module: string) =>
    sources(WEB)
      .filter((file) => readFileSync(file, 'utf8').includes(`from '@/designs/${module}'`))
      .map((file) => relative(WEB, file))
      .sort();

  it('is imported statically by nothing the browser loads with it off', () => {
    expect(importersOf('design-provider')).toEqual([]);
    expect(importersOf('design-switcher')).toEqual(['designs/design-provider.tsx']);
    // Server modules, bar the provider behind the `import()`.
    expect(importersOf('registry')).toEqual([
      'app/design-assets/[...path]/route.ts',
      'app/layout.tsx',
      'designs/design-provider.tsx',
      'lib/design-preview.ts',
    ]);
    expect(readFileSync(join(DESIGNS_DIR, 'design-root.tsx'), 'utf8')).toContain(
      "import('@/designs/design-provider')",
    );
  });
});
