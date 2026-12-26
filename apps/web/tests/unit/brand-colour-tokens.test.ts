import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * The brand colour and the greys come from the semantic tokens (`bg-brand`, `text-brand-interactive`,
 * `hover:bg-sidebar-hover`, `text-mid`…), never from a raw palette shade.
 *
 * A look changes the brand by overriding `--brand*` in one place, so one raw `text-blue-800` left behind
 * stays blue on every other brand. Nothing visible breaks today, which is why this reads the source: every
 * `.ts`, `.tsx` and `.css` under `apps/web/{app,components,lib}` and `packages/ui/src`, refusing outside
 * the token files:
 *
 *   1. a palette shade of any hue that is not a status hue, as a utility (`text-blue-800`,
 *      `hover:bg-gray-100`, `ring-blue-800/50`) or as a variable (`var(--color-blue-800)`);
 *   2. a colour literal (`oklch(…)`, `#hex`, `rgb(…)`, `hsl(…)`) whose hue is blue or violet;
 *   3. `text-white` on a brand fill, where the text takes `text-brand-foreground`.
 *
 * Status hues have their own guard, `status-colour-tokens.test.ts`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', '..');
const REPO = join(WEB, '..', '..');
const STYLES = join('packages', 'ui', 'src', 'styles');
// Where the tokens are written, and their mapping onto Tailwind's `--color-*` names.
const TOKEN_FILES = [join(STYLES, 'index.css'), join(STYLES, 'theme.css')];

// Files that may hold brand literals, each with why it cannot read a CSS variable.
const LITERAL_EXEMPTIONS: Record<string, string> = {
  [join('apps', 'web', 'lib', 'constants', 'brand.ts')]:
    'feeds the web manifest and the social image, neither of which has a stylesheet',
  [join('apps', 'web', 'app', 'opengraph-image.tsx')]:
    'next/og draws an image from inline styles, outside any stylesheet',
};

function readSources(root: string): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === 'tests' || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(tsx?|css)$/.test(entry))
        out.push([relative(REPO, full), readFileSync(full, 'utf8')]);
    }
  };
  walk(root);
  return out;
}

const SOURCES = [
  ...readSources(join(WEB, 'app')),
  ...readSources(join(WEB, 'components')),
  ...readSources(join(WEB, 'lib')),
  ...readSources(join(REPO, 'packages', 'ui', 'src')),
];
const POLICED = SOURCES.filter(([path]) => !TOKEN_FILES.includes(path));

// Every match of `pattern` in `source` that `keep` accepts, as `path:line text`.
function offenders(
  path: string,
  source: string,
  pattern: RegExp,
  keep: (match: RegExpMatchArray) => boolean = () => true,
): string[] {
  return [...source.matchAll(pattern)]
    .filter(keep)
    .map((match) => `${path}:${source.slice(0, match.index).split('\n').length} ${match[0]}`);
}

// Any utility or variable ending in a palette shade. The leading `<letters>-` is what tells a class
// or a `--color-*` name from the same shade named in prose.
const PALETTE_SHADE =
  /[\w-]*[a-z]-(?:slate|gray|zinc|neutral|stone|cyan|sky|blue|indigo|violet|purple|fuchsia|pink)-(?:50|[1-9]00|950)(?![\w-])/g;
// Channels may be split by underscores inside a Tailwind arbitrary value.
const OKLCH = /oklch\(\s*[\d.]+%?[\s_]+([\d.]+)[\s_]+([\d.]+)/g;
// A hex colour where a colour goes, so an issue reference in prose (`#170`) is not one.
const HEX = /(?<=['"`[(,]|:\s?)#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/g;
const RGB = /rgba?\(\s*(\d+)[\s_,]+(\d+)[\s_,]+(\d+)/g;
const HSL = /hsla?\(\s*([\d.]+)(?:deg)?[\s_,]+([\d.]+)%/g;
// `text-white` in the same string as a brand fill (`bg-brand`, not its `-subtle` tint), either order.
const WHITE_ON_BRAND =
  /(['"`])(?:(?!\1).)*(?:bg-brand(?![\w/-])(?:(?!\1).)*text-white|text-white(?:(?!\1).)*bg-brand(?![\w/-]))/g;

function oklchIsBlue([, chroma, hue]: RegExpMatchArray): boolean {
  return Number(chroma) > 0.03 && Number(hue) >= 200 && Number(hue) < 340;
}

// Blue is the strongest channel and clearly above the weakest: a near-grey passes.
function isBlueRgb(r: number, g: number, b: number): boolean {
  return b >= Math.max(r, g) && b - Math.min(r, g) > 40;
}

function hexIsBlue([, digits]: RegExpMatchArray): boolean {
  const full = digits!.length <= 4 ? [...digits!].map((d) => d + d).join('') : digits!;
  const channel = (i: number) => parseInt(full.slice(i, i + 2), 16);
  return isBlueRgb(channel(0), channel(2), channel(4));
}

function rgbIsBlue([, r, g, b]: RegExpMatchArray): boolean {
  return isBlueRgb(Number(r), Number(g), Number(b));
}

function hslIsBlue([, hue, saturation]: RegExpMatchArray): boolean {
  return Number(saturation) >= 20 && Number(hue) >= 185 && Number(hue) < 330;
}

const literals = (path: string, source: string) => [
  ...offenders(path, source, OKLCH, oklchIsBlue),
  ...offenders(path, source, HEX, hexIsBlue),
  ...offenders(path, source, RGB, rgbIsBlue),
  ...offenders(path, source, HSL, hslIsBlue),
];

describe('the brand colour and the greys come from the semantic tokens', () => {
  it('walks the sources, the token files among them', () => {
    console.log(`brand-colour guard: ${POLICED.length} source files policed`);
    expect(POLICED.length).toBeGreaterThan(150);
    expect(SOURCES.length - POLICED.length).toBe(TOKEN_FILES.length);
    expect(POLICED.some(([path]) => path.includes(join('apps', 'web', 'app')))).toBe(true);
    expect(POLICED.some(([path]) => path.includes(join('packages', 'ui')))).toBe(true);
  });

  it('uses no raw palette shade, as a utility or as a variable', () => {
    expect(POLICED.flatMap(([path, source]) => offenders(path, source, PALETTE_SHADE))).toEqual([]);
  });

  it('writes no brand-hue literal outside the token files and the exemptions', () => {
    const found = POLICED.filter(([path]) => !(path in LITERAL_EXEMPTIONS)).flatMap(
      ([path, source]) => literals(path, source),
    );
    expect(found).toEqual([]);
  });

  it('keeps no exemption that is no longer needed', () => {
    for (const path of Object.keys(LITERAL_EXEMPTIONS)) {
      const source = SOURCES.find(([candidate]) => candidate === path)?.[1] ?? '';
      expect(literals(path, source), path).not.toEqual([]);
    }
  });

  it('draws text on a brand fill in the brand foreground', () => {
    expect(POLICED.flatMap(([path, source]) => offenders(path, source, WHITE_ON_BRAND))).toEqual(
      [],
    );
  });

  // The detectors themselves, on fixtures: a vacuous regex would pass every check above on any tree.
  it('catches every raw spelling and passes the legal neighbours', () => {
    const caught = (source: string) =>
      [
        ...offenders('x', source, PALETTE_SHADE),
        ...literals('x', source),
        ...offenders('x', source, WHITE_ON_BRAND),
      ].length > 0;
    for (const bad of [
      `'text-blue-800'`,
      `"flex hover:bg-gray-100 p-2"`,
      `'data-[state=on]:ring-blue-800/50'`,
      `'group-hover/row:text-neutral-950'`,
      `'border-t-blue-600'`,
      `'inset-ring-slate-200'`,
      `'bg-indigo-50/[0.4]'`,
      'background: var(--color-blue-800);',
      `'text-(--color-neutral-600)'`,
      `fill: 'oklch(0.424 0.199 265.638)'`,
      `'text-[oklch(42.4%_0.199_265.638)]'`,
      `color: '#1e40af'`,
      `'text-[#1d4ed8cc]'`,
      `'#22d'`,
      'box-shadow: 0 0 0 1px rgba(30, 64, 175, 0.55)',
      `'text-[hsl(221_83%_53%)]'`,
      `'bg-brand text-white'`,
      `'text-white hover:bg-brand'`,
    ])
      expect(caught(bad), bad).toBe(true);
    for (const good of [
      `'bg-brand text-brand-foreground hover:bg-brand-hover ring-brand/50'`,
      `'text-brand-interactive bg-brand-subtle border-brand-border'`,
      `'bg-danger-solid text-white'`,
      `'text-mid-alt bg-accent-2 border-border'`,
      `value: 'blue', labelKey: 'blue'`,
      '// Tailwind blue-800, once',
      'var(--chart-slice-1)',
      `'oklch(0.97 0 0)'`,
      `'#ffffff'`,
      `color: '#48505e'`,
      'rgb(0 0 0 / 0.18)',
      `cond ? 'bg-brand' : 'text-white'`,
    ])
      expect(caught(good), good).toBe(false);
  });
});
