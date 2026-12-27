import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { CURRENT_DESIGN } from '@/designs/constants';
import { DESIGNS } from '@/designs/registry';
import { SLOT_LOADERS } from '@/designs/slot-loaders';
import type { DesignManifest } from '@/designs/types';
import { fixtureDesign } from '../fixtures/designs/fixture';

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', '..');
const DESIGNS_DIR = join(WEB, 'designs');
const FIXTURE_DIR = join(here, '..', 'fixtures', 'designs');

// Every stylesheet and font inside a design's folder, as its manifest names them.
const filesToServe = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((path) => path.split(sep).join('/'))
    .filter((path) => /\.(css|woff2?|ttf|otf)$/.test(path))
    .sort();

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
function problemsIn(dir: string, designs: readonly DesignManifest[], loaders: string[]): string[] {
  const folders = readdirSync(dir).filter((entry) => statSync(join(dir, entry)).isDirectory());
  const slugs = designs.map((design) => design.slug);
  return [
    ...slugs.filter((slug) => !loaders.includes(slug)).map((slug) => `${slug}: no slot loader`),
    ...loaders
      .filter((slug) => !slugs.includes(slug))
      .map((slug) => `${slug}: slot loader of no design`),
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
        ...(existsSync(join(dir, slug)) ? filesToServe(join(dir, slug)) : [])
          .filter((path) => !(path.endsWith('.css') ? stylesheets : paths).includes(path))
          .map((path) => `${slug}/${path}: on disk, not in the manifest`),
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
    expect(problemsIn(DESIGNS_DIR, DESIGNS, Object.keys(SLOT_LOADERS))).toEqual([]);
  });

  it('would not agree with a folder or a line missing, or a file unlisted', () => {
    expect(problemsIn(FIXTURE_DIR, [fixtureDesign], ['fixture'])).toEqual([]);
    expect(problemsIn(FIXTURE_DIR, [], [])).toEqual(['fixture: not registered']);
    expect(problemsIn(DESIGNS_DIR, [fixtureDesign], ['fixture'])).toContain('fixture: no folder');
    expect(problemsIn(FIXTURE_DIR, [fixtureDesign, fixtureDesign], ['fixture'])).toContain(
      'fixture: registered twice',
    );
    expect(problemsIn(FIXTURE_DIR, [fixtureDesign], [])).toEqual(['fixture: no slot loader']);
    expect(problemsIn(FIXTURE_DIR, [fixtureDesign], ['fixture', 'gone'])).toEqual([
      'gone: slot loader of no design',
    ]);
    const assets = [{ path: 'gone.woff2', contentType: 'font/woff2' }];
    expect(problemsIn(FIXTURE_DIR, [{ ...fixtureDesign, assets }], ['fixture'])).toEqual([
      'fixture/gone.woff2: no such file',
      'fixture/design.css: stylesheet not among the assets',
    ]);
    expect(problemsIn(FIXTURE_DIR, [{ ...fixtureDesign, stylesheets: [] }], ['fixture'])).toEqual([
      'fixture/design.css: on disk, not in the manifest',
    ]);
    const [aforo] = DESIGNS.filter(({ slug }) => slug === 'aforo');
    const withoutFonts = aforo!.assets.filter(({ path }) => path.endsWith('.css'));
    expect(problemsIn(DESIGNS_DIR, [{ ...aforo!, assets: withoutFonts }], ['aforo'])).toEqual([
      ...DESIGNS.filter(({ slug }) => slug !== 'aforo').map(
        ({ slug }) => `${slug}: not registered`,
      ),
      'aforo/fonts/instrument-sans-digits.woff2: on disk, not in the manifest',
      'aforo/fonts/strichpunkt-sans.woff2: on disk, not in the manifest',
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
 * With the preview off nobody may download any of it. What decides that is the import graph: whatever a
 * server module reaches, an `import()` included, joins the scripts of every page. So a design's slots are
 * reached through one chain only, which starts at the `import()` in `design-root`.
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

  // The module a specifier names, without its extension or `/index`, or null for a package.
  function resolveModule(from: string, specifier: string): string | null {
    const target = specifier.startsWith('@/')
      ? join(WEB, specifier.slice(2))
      : specifier.startsWith('.')
        ? join(dirname(from), specifier)
        : null;
    return target && withoutIndex(target);
  }
  const withoutIndex = (path: string) => path.replace(/\.tsx?$/, '').replace(/\/index$/, '');

  // Every module a source names: `from '…'` (re-exports too), `import '…'` and `import('…')`. A
  // type-only import is erased, so it does not count.
  function importsOf(file: string, code: string): string[] {
    const bare = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const runtime = bare.replace(/\b(?:import|export)\s+type\s[^;]*?from\s*['"][^'"]+['"]/g, '');
    return [...runtime.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)].flatMap(
      (match) => resolveModule(file, match[1]!) ?? [],
    );
  }

  const graph = sources(WEB).map((file) => ({
    file: relative(WEB, file),
    imports: importsOf(file, readFileSync(file, 'utf8')),
  }));
  const importersOf = (matches: (module: string) => boolean) =>
    graph
      .filter(({ imports }) => imports.some((path) => matches(relative(WEB, path))))
      .map(({ file }) => file)
      .sort();

  it('is reached through one chain only', () => {
    const importers = (name: string) => importersOf((path) => path === `designs/${name}`);
    expect(importers('design-provider')).toEqual(['designs/design-root.tsx']);
    expect(importers('design-switcher')).toEqual(['designs/design-provider.tsx']);
    expect(importers('slot-loaders')).toEqual(['designs/design-provider.tsx']);
    expect(importers('registry')).toEqual([
      'app/design-assets/[...path]/route.ts',
      'app/layout.tsx',
      'lib/design-preview.ts',
    ]);
    // Read as text: a static import resolves to the same module, and would ship it.
    expect(readFileSync(join(DESIGNS_DIR, 'design-root.tsx'), 'utf8')).not.toMatch(
      /from\s*['"][^'"]*design-provider['"]/,
    );
  });

  it('keeps a design’s slots out of its manifest and of everything but the loaders', () => {
    const outside = importersOf((path) => /^designs\/[^/]+\/slots(\/|$)/.test(path)).filter(
      (file) => !/^designs\/[^/]+\/slots\//.test(file),
    );
    expect(outside.filter((file) => file !== 'designs/slot-loaders.ts')).toEqual([]);
  });

  it('sees an import however it is written', () => {
    const from = join(DESIGNS_DIR, 'x', 'index.ts');
    const slots = join(DESIGNS_DIR, 'x', 'slots');
    for (const code of [
      `import { slots } from './slots';`,
      `import { slots } from "../x/slots/index";`,
      `export { slots } from '@/designs/x/slots';`,
      `import './slots';`,
      `const load = () => import('./slots');`,
      `const load = () => import(\n  './slots/index.tsx'\n);`,
      `import type { A } from '@/designs/types';\nimport { slots } from './slots';`,
    ]) {
      expect(importsOf(from, code), code).toEqual([slots]);
    }
    for (const code of [
      `import type { A } from './slots';`,
      `// import './slots';`,
      `import 'react';`,
    ]) {
      expect(importsOf(from, code), code).toEqual([]);
    }
  });
});
