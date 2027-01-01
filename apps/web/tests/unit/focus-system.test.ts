import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { cn } from '@repo/ui/lib';

/*
 * Structural guards over the focus system, reading source text across the app and `packages/ui`.
 *
 * Each one pins a CLASS rather than the instances fixed with it, by walking the tree for the shape the
 * defect takes, so a new call site is covered the day it is written. What these cannot see is
 * behaviour — whether the line actually clears 3:1, whether focus actually comes back — and that lives in
 * the browser, in `tests/e2e/focus-system*.spec.ts`. These catch the regressions a render would only
 * show on the one page somebody happened to open.
 */

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', '..');
const REPO = join(WEB, '..', '..');
const UI = join(REPO, 'packages', 'ui', 'src');

function readSources(root: string, extensions: string[]): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (extensions.some((extension) => entry.endsWith(extension)))
        out.push([relative(REPO, full), readFileSync(full, 'utf8')]);
    }
  };
  walk(root);
  return out;
}

/*
 * Each JSX opening tag matching `start`, up to the `>` that closes it — found by tracking brace depth,
 * because a prop like `onClick={(e) => …}` carries a `>` of its own.
 */
function openingTags(source: string, start: RegExp): string[] {
  return [...source.matchAll(start)].map((match) => {
    let depth = 0;
    for (let index = match.index; index < source.length; index += 1) {
      const char = source[index];
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      else if (char === '>' && depth === 0) return source.slice(match.index, index + 1);
    }
    return source.slice(match.index);
  });
}

const APP = [
  ...readSources(join(WEB, 'app'), ['.tsx', '.ts', '.css']),
  ...readSources(join(WEB, 'components'), ['.tsx', '.ts']),
  ...readSources(join(WEB, 'lib'), ['.tsx', '.ts']),
];
const STYLED = [...APP, ...readSources(UI, ['.tsx', '.ts', '.css'])];

describe('the focus line is solid and thin', () => {
  it('finds sources to check', () => {
    // A guard on the guard: an empty walk would pass every assertion below.
    expect(STYLED.length).toBeGreaterThan(150);
    expect(STYLED.some(([path]) => path.endsWith(join('styles', 'index.css')))).toBe(true);
  });

  /*
   * `--ring` is just dark enough to clear 3:1 on its own; halving its alpha is what took an old ring
   * to 1.2:1, so every spelling of an alpha on it is refused: the named utility (`ring-ring/50`), the
   * CSS-variable utility (`ring-(--ring)/50`, `ring-[var(--ring)]/50`), and a `color-mix` naming the token
   * with a percentage on EITHER side. The variant-tinted rings (`ring-danger/50`, `ring-brand/50`)
   * are other tokens and keep their alpha.
   */
  it('never draws the ring token at a reduced alpha', () => {
    const TOKEN = '--(?:sidebar-)?ring';
    const patterns = [
      /\b(?:ring|border|outline)-(?:sidebar-)?ring\/[\d[(]/g,
      new RegExp(`\\b(?:ring|border|outline)-(?:\\(${TOKEN}\\)|\\[var\\(${TOKEN}\\)\\])\\/`, 'g'),
    ];
    // A whole `color-mix(...)` call (one level of nested parens, as in `var()` / `oklch()`) that names
    // the token AND carries a percentage anywhere in its arguments.
    const mixes = /color-mix\((?:[^()]|\([^()]*\))*\)/g;
    const ringToken = new RegExp(`var\\(${TOKEN}\\)`);
    const offenders = STYLED.flatMap(([path, source]) => [
      ...patterns
        .flatMap((pattern) => [...source.matchAll(pattern)])
        .map((match) => `${path}: ${match[0]}`),
      ...[...source.matchAll(mixes)]
        .filter(([mix]) => ringToken.test(mix) && /\d%/.test(mix))
        .map(([mix]) => `${path}: ${mix}`),
    ]);
    expect(offenders).toEqual([]);
  });

  /*
   * `--ring` is the 1px line; the band around it is `--ring-glow`. A ring utility (or a shadow of more
   * than 1px) in the line's colour is the heavy grey band the glow replaced.
   */
  const BANDS = [
    /\bring-(?:sidebar-)?ring(?![\w-])/g,
    /\bring-(?:\(--(?:sidebar-)?ring\)|\[var\(--(?:sidebar-)?ring\)\])/g,
    /\b(?:[2-9]|\d{2,})(?:\.\d+)?px\s+var\(--(?:sidebar-)?ring\)/g,
  ];
  const bandsIn = (source: string) =>
    BANDS.flatMap((pattern) => [...source.matchAll(pattern)].map(([match]) => match));

  it('never draws the line’s colour as a band', () => {
    expect(bandsIn('focus-visible:ring-3 focus-visible:ring-ring')).toHaveLength(1);
    expect(bandsIn('box-shadow: 0 0 0 3px var(--ring);')).toHaveLength(1);
    expect(bandsIn('ring-3 ring-ring-glow; box-shadow: 0 0 0 1px var(--ring)')).toEqual([]);
    expect(STYLED.flatMap(([path, source]) => bandsIn(source).map((b) => `${path}: ${b}`))).toEqual(
      [],
    );
  });

  it('lets a variant’s own ring and the focus line replace each other', () => {
    expect(cn('focus-visible:ring-3', 'focus-visible:focus-line')).toBe('focus-visible:focus-line');
    expect(cn('focus-visible:focus-line', 'focus-visible:ring-3')).toBe('focus-visible:ring-3');
    // The brand button keeps its own tint and border over the default line and glow.
    const brand = cn(
      'focus-visible:border-ring focus-visible:ring-ring-glow',
      'focus-visible:ring-brand/50 focus-visible:border-brand/40',
    );
    expect(brand).toBe('focus-visible:ring-brand/50 focus-visible:border-brand/40');
  });

  // The ring token is the FOCUS colour; a hover that borrows it would paint hover as dark as focus.
  it('never uses the ring token as a hover border', () => {
    const offenders = STYLED.flatMap(([path, source]) =>
      [...source.matchAll(/\bhover:border-(?:sidebar-)?ring\b/g)].map(
        (match) => `${path}: ${match[0]}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  /*
   * Keyboard focus on an icon button plays the focus-bump on its icon (`group/<name>` +
   * `group-focus-visible/<name>:animate-focus-bump`); it never copies the hover's scale, which made
   * focus and hover indistinguishable on the password toggle and the four clear/dismiss buttons.
   */
  it('never scales a control on focus the way hover does', () => {
    const offenders = STYLED.flatMap(([path, source]) =>
      [...source.matchAll(/\bfocus-visible:scale-[\w[\].]+/g)].map(
        (match) => `${path}: ${match[0]}`,
      ),
    );
    expect(offenders).toEqual([]);
  });
});

/*
 * The browser takes the focus away from a button that turns `disabled`, so a Save disabled while its form
 * submits leaves the keyboard nowhere when the save is refused. It says `pending` instead (the shared
 * Button), and `disabled` stays for what can't be pressed yet.
 */
describe('a button waiting on its own press keeps the focus', () => {
  const buttons = APP.filter(([path]) => path.endsWith('.tsx')).flatMap(([path, source]) =>
    openingTags(source, /<Button\b/g).map((tag) => [path, tag] as const),
  );

  it('finds the buttons', () => {
    expect(
      buttons.filter(([, tag]) => /\bpending=\{[^}]*isSubmitting/.test(tag)).length,
    ).toBeGreaterThanOrEqual(35);
  });

  // What a button is called while its own press runs, under the names the app gives it.
  const BUSY =
    /(?<![-\w])disabled=\{[^}]*\b(?:isSubmitting|saving|loading|deleting|archiving|creating|confirming|updating|busy|pending|isPending)\b/;
  // Buttons that may turn `disabled` while they wait, by file and the word they wait on.
  const ELSEWHERE: Record<string, string> = {
    'quick-save.tsx': 'puts the focus back in the text itself',
    'quick-add-trigger.tsx': 'opens a form, which takes the focus',
  };
  const busy = buttons.filter(([, tag]) => BUSY.test(tag));

  it('never disables one while its own press runs', () => {
    const offenders = busy
      .filter(([path]) => !((path.split(sep).pop() ?? '') in ELSEWHERE))
      .map(([path, tag]) => `${path}: ${tag}`);
    expect(offenders).toEqual([]);
  });

  it('keeps every exemption pointing at a real button', () => {
    const files = busy.map(([path]) => path.split(sep).pop());
    expect(Object.keys(ELSEWHERE).filter((file) => !files.includes(file))).toEqual([]);
    expect(files).toHaveLength(Object.keys(ELSEWHERE).length);
  });
});

/*
 * An element that drops the browser's outline says what replaces it. The population is every opening
 * tag in the app that carries `outline-none` (or its `focus-visible:` form); it passes when the same tag
 * draws a mark on focus, or when only script can focus it (`tabIndex={-1}`).
 */
describe('nothing drops the browser outline without a mark of its own', () => {
  const MARK = /focus-visible(?:\/[\w-]+)?:(?:focus-line|ring-(?!0(?![\w.]))|decoration-)/;
  const SCRIPT_FOCUS = 'tabIndex={-1}';
  // Tags whose mark is drawn elsewhere, by file.
  const DRAWN_ELSEWHERE: Record<string, string> = {
    'link-card.tsx': 'the card inside the link draws it',
    'pill-toggle-group.tsx': 'the control around the options draws it',
    'form-combobox.tsx': 'the open list marks its highlighted option',
  };

  const tags = APP.filter(([path]) => path.endsWith('.tsx')).flatMap(([path, source]) =>
    openingTags(source, /<[A-Za-z][\w.]*(?=[\s>])/g)
      .filter((tag) => /outline-(?:none|hidden)/.test(tag))
      // The tag's own classes, not those of an element nested in one of its props.
      .filter((tag) => !/<[A-Za-z]/.test(tag.slice(1)))
      .map((tag) => [path, tag] as const),
  );

  it('finds the tags', () => {
    expect(tags.length).toBeGreaterThanOrEqual(15);
  });

  it('does not count a removed ring as a mark', () => {
    expect(MARK.test('outline-none focus-visible:ring-0')).toBe(false);
    expect(MARK.test('outline-none focus-visible:ring-3')).toBe(true);
  });

  // The bell's list scrolls and has no padding, so a line drawn outside the row would be cut off.
  it('draws the line of a notification inside its row', () => {
    const row = tags.find(([path]) => path.endsWith('notification-row.tsx'))?.[1] ?? '';
    expect(row).toMatch(/focus-visible:focus-line-inset\b/);
    expect(row).not.toMatch(/focus-visible:focus-line(?!-inset)/);
  });

  it('gives each one a visible focus', () => {
    const offenders = tags
      .filter(([path]) => !((path.split(sep).pop() ?? '') in DRAWN_ELSEWHERE))
      .filter(([, tag]) => !MARK.test(tag) && !tag.includes(SCRIPT_FOCUS))
      .map(([path, tag]) => `${path}: ${tag}`);
    expect(offenders).toEqual([]);
  });

  it('keeps every exemption pointing at a real tag', () => {
    const files = tags.map(([path]) => path.split(sep).pop());
    expect(Object.keys(DRAWN_ELSEWHERE).filter((file) => !files.includes(file))).toEqual([]);
  });
});

/*
 * Every Radix Dialog in the codebase is one of the base wrappers, and every wrapper returns focus.
 *
 * Radix returns focus only to its own `Dialog.Trigger`, and the app's dialogs are controlled, so a
 * wrapper that renders `<X.Content>` without `useReturnFocus` drops focus to <body> on every close. The
 * population is derived from the import: any file that pulls in the Radix dialog is a wrapper.
 */
describe('every dialog primitive returns focus to its opener', () => {
  // Both spellings of the Radix dialog: the scoped package and the `radix-ui` umbrella.
  const RADIX_DIALOG = /from '@radix-ui\/react-dialog'|import[^;]*\bDialog\b[^;]*from 'radix-ui'/;
  const wrappers = readSources(UI, ['.tsx']).filter(([, source]) => RADIX_DIALOG.test(source));

  it('finds the wrappers', () => {
    // Dialog and Sheet today. Missing either means the derivation broke, not that they went away.
    expect(wrappers.map(([path]) => path.split(sep).pop())).toEqual(
      expect.arrayContaining(['dialog.tsx', 'sheet.tsx']),
    );
  });

  /*
   * Three things, each a way the wiring can be silently undone:
   *   * the Content carries the hook's `ref` (where the opener is recorded) and close handler;
   *   * both come AFTER `{...props}` in the tag, so nothing a caller passes can replace them;
   *   * the caller's own `onCloseAutoFocus` and `ref` are pulled out of props and handed TO the hook,
   *     which composes them — otherwise the spread would drop them, or they would drop the hook's.
   */
  it('routes each wrapper’s content through useReturnFocus', () => {
    const offenders = wrappers.flatMap(([path, source]) => {
      const contents = openingTags(source, /<\w+\.Content\b/g);
      if (contents.length === 0) return [`${path}: renders no Content`];
      const problems = contents.flatMap((content) => {
        // The LAST spread is the one that decides: a second one after the wiring would override it.
        const spread = content.lastIndexOf('{...props}');
        return ['ref={returnFocus.ref}', 'onCloseAutoFocus={returnFocus.onCloseAutoFocus}'].flatMap(
          (wiring) => {
            const at = content.indexOf(wiring);
            if (at === -1) return [`${path}: Content lacks ${wiring}`];
            if (spread !== -1 && spread > at) return [`${path}: {...props} can override ${wiring}`];
            return [];
          },
        );
      });
      if (!/useReturnFocus\(\{\s*onCloseAutoFocus,\s*ref\s*\}\)/.test(source))
        problems.push(`${path}: the caller's onCloseAutoFocus/ref are not composed by the hook`);
      if (/\bonOpenAutoFocus\b/.test(source))
        problems.push(`${path}: onOpenAutoFocus is intercepted (Radix skips it under autoFocus)`);
      return problems;
    });
    expect(offenders).toEqual([]);
  });

  it('lets nothing in the app reach the Radix dialog directly', () => {
    const offenders = APP.filter(([, source]) => RADIX_DIALOG.test(source)).map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});

/*
 * Every layout that puts navigation ahead of its `<main>` opens with the skip link, and its `<main>` is
 * a place focus can land. Derived from the route tree: any `layout.tsx` rendering a `<main` — or a
 * component that renders the main for it (`MAIN_COMPONENTS`) — is in the population, and leaving one out
 * takes a written reason below.
 */
describe('every layout with a main offers a way to skip to it', () => {
  // Layouts whose `<main>` is the first thing on the page, so there is nothing to skip.
  const NOTHING_BEFORE_MAIN: Record<string, string> = {
    [join('apps', 'web', 'app', '(auth)', 'layout.tsx')]:
      'the auth card IS the main; no navigation precedes it',
  };

  // Components that render a layout's `<main>` for it, and the file whose `<main>` they render.
  const MAIN_COMPONENTS: Record<string, string> = {
    // The protected shell's main, which also shows a navigation in flight.
    PendingMain: join(WEB, 'app', '(protected)', '_components', 'navigation-pending.tsx'),
  };

  // The element itself, not a mention of it in a comment (those are written in backticks).
  const MAIN_ELEMENT = /(?<!`)<main[\s>]/g;
  const MAIN_COMPONENT = new RegExp(
    `(?<!\`)<(${Object.keys(MAIN_COMPONENTS).join('|')})[\\s>]`,
    'g',
  );
  const mainOf = (source: string) =>
    source.search(MAIN_ELEMENT) !== -1
      ? source.search(MAIN_ELEMENT)
      : source.search(MAIN_COMPONENT);
  const layouts = readSources(join(WEB, 'app'), ['layout.tsx']).filter(
    ([, source]) => mainOf(source) !== -1,
  );

  // The `<main …>` opening tag a layout renders: its own, or the one its main component renders.
  function mainTag(source: string): string {
    const own = openingTags(source, MAIN_ELEMENT)[0];
    if (own) return own;
    const component = [...source.matchAll(MAIN_COMPONENT)][0]?.[1] ?? '';
    return (
      openingTags(readFileSync(MAIN_COMPONENTS[component] ?? '', 'utf8'), MAIN_ELEMENT)[0] ?? ''
    );
  }

  it('finds the layouts', () => {
    expect(layouts.length).toBeGreaterThanOrEqual(3);
  });

  it('renders the skip link ahead of a main that can take focus', () => {
    const offenders = layouts
      .filter(([path]) => !(path in NOTHING_BEFORE_MAIN))
      .flatMap(([path, source]) => {
        const main = mainTag(source);
        const problems: string[] = [];
        // On a line of its own: a JSX child, not inside a `{cond && …}` expression.
        if (!/^\s*<SkipLink\s*\/>\s*$/m.test(source)) problems.push(`${path}: no <SkipLink />`);
        else if (source.indexOf('<SkipLink') > mainOf(source))
          problems.push(`${path}: the skip link comes after the main`);
        if (!main.includes('id={MAIN_CONTENT_ID}')) problems.push(`${path}: main has no target id`);
        if (!main.includes('tabIndex={-1}')) problems.push(`${path}: main cannot take focus`);
        return problems;
      });
    expect(offenders).toEqual([]);
  });

  it('keeps every exemption pointing at a real layout', () => {
    // A stale entry would silently exempt a layout later re-created at that path.
    const paths = layouts.map(([path]) => path);
    expect(Object.keys(NOTHING_BEFORE_MAIN).filter((path) => !paths.includes(path))).toEqual([]);
  });
});
