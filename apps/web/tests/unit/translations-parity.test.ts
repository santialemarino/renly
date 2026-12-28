import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';

import { FEATURE_ICONS } from '@/app/(public)/_components/landing-features';
import type { ProseSectionData } from '@/app/(public)/_components/prose-section';
import { MODULES } from '@/config/modules';
import { SIDEBAR_NAV_KEYS } from '@/config/nav';
import { HELP_ANCHORS } from '@/config/routes';
import { ENTRY_TYPES } from '@/lib/constants/entries';
import { withErrorBoundaryMessages } from '@/lib/i18n/error-boundary-messages';
import en from '../../translations/en.json';
import ebEn from '../../translations/error-boundary/en.json';
import ebEs from '../../translations/error-boundary/es.json';
import es from '../../translations/es.json';

/*
 * Flattens a nested message object into dotted leaf key paths (e.g. "form.language.label"). Arrays
 * recurse with their index as a path segment ("help.sections.1.paragraphs.2"), so a section or a
 * paragraph present in one locale and not the other shows up as a missing key like any other —
 * stopping at arrays would report each one as a single opaque leaf.
 */
function flattenKeys(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value)) {
    // The array's own path is emitted too, so an empty array still registers as a key.
    return [prefix, ...value.flatMap((item, index) => flattenKeys(item, `${prefix}.${index}`))];
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) =>
      flattenKeys(child, prefix ? `${prefix}.${key}` : key),
    );
  }
  return [prefix];
}

/*
 * Flattens to dotted path -> string value, for checks that need the MESSAGE rather than just its key.
 * Non-string leaves (numbers, booleans, nulls) are skipped: nothing here asks anything of them.
 */
function flattenLeaves(value: unknown, prefix = ''): Record<string, string> {
  if (typeof value === 'string') return prefix ? { [prefix]: value } : {};
  if (Array.isArray(value)) {
    return Object.assign(
      {},
      ...value.map((item, index) => flattenLeaves(item, `${prefix}.${index}`)),
    );
  }
  if (value && typeof value === 'object') {
    return Object.assign(
      {},
      ...Object.entries(value).map(([key, child]) =>
        flattenLeaves(child, prefix ? `${prefix}.${key}` : key),
      ),
    );
  }
  return {};
}

describe('translation keyset parity', () => {
  const enKeys = new Set(flattenKeys(en));
  const esKeys = new Set(flattenKeys(es));

  it('has no EN keys missing from ES', () => {
    const missing = [...enKeys].filter((k) => !esKeys.has(k));
    expect(missing).toEqual([]);
  });

  it('has no orphan ES keys absent from EN', () => {
    const orphan = [...esKeys].filter((k) => !enKeys.has(k));
    expect(orphan).toEqual([]);
  });

  it('shares the same top-level namespaces', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort());
  });
});

/*
 * The error boundaries' copy lives in its own file per locale (so `app/global-error.tsx` can import it
 * statically) and is merged into `common` for every other render. Its two files must agree with each
 * other, and it must exist in exactly ONE place: a second copy left in the main files would be shadowed
 * by the merge and drift silently.
 */
describe('error-boundary messages', () => {
  it('has the same keys in both locales', () => {
    expect(flattenKeys(ebEs).sort()).toEqual(flattenKeys(ebEn).sort());
  });

  it('is not also declared in the main translation files', () => {
    expect('errorBoundary' in en.common).toBe(false);
    expect('errorBoundary' in es.common).toBe(false);
  });

  it('is merged into common for every locale', () => {
    expect(withErrorBoundaryMessages(en, 'en').common.errorBoundary).toEqual(ebEn);
    expect(withErrorBoundaryMessages(es, 'es').common.errorBoundary).toEqual(ebEs);
    // The rest of `common` survives the merge.
    expect(withErrorBoundaryMessages(en, 'en').common.goToDashboard).toBe(en.common.goToDashboard);
  });
});

/*
 * Every interpolated message in either locale must actually RENDER. next-intl parses ICU lazily, so a
 * malformed placeholder — an unbalanced brace, a plural with no `other` branch, a misspelled keyword —
 * fails only when that one message is used, and an error-code message can go a long time without being.
 * That is the break the keyset checks above structurally cannot see: both locales have the key, and one
 * of them is unusable.
 *
 * Deliberately scoped by "contains a brace" rather than by an ICU-shaped regex. A regex looking for
 * `plural,` stops matching the moment someone typos it — so the very edit most likely to break a
 * message would also remove it from the set being checked, which reads as coverage and is the opposite.
 */
describe('interpolated messages render', () => {
  const interpolated = (locale: 'en' | 'es', messages: object) =>
    Object.entries(flattenLeaves(messages))
      .filter(([, value]) => value.includes('{'))
      .map(([key, value]) => ({ locale, key, value }));

  const cases = [...interpolated('en', en), ...interpolated('es', es)];

  it('finds messages to check', () => {
    // A guard on the guard: were the filter ever to match nothing, every assertion below would pass
    // vacuously.
    expect(cases.length).toBeGreaterThan(100);
  });

  it('renders every one of them, for one and for many', () => {
    /*
     * EVERY placeholder gets a value, not just a plural's: next-intl returns the bare key when any
     * argument is missing, which would report a perfectly good message as broken. `{name}` and
     * `{count,` both match; the prose inside a plural branch does not, because a word there is followed
     * by more prose rather than by a comma or a brace.
     */
    const broken = cases.flatMap(({ locale, key, value }) => {
      const names = [...value.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((match) => match[1]);
      // Rich-text tags (<bold>…</bold>) are arguments too — next-intl needs a renderer for each, and
      // returns the bare key without one. An identity renderer keeps the assertion about parsing.
      const tags = [...value.matchAll(/<(\w+)>/g)].map((match) => match[1]);
      const t = createTranslator({ locale, messages: locale === 'en' ? en : es });
      return [1, 3].flatMap((count) => {
        const args = {
          ...Object.fromEntries(names.map((name) => [name, count])),
          ...Object.fromEntries(tags.map((tag) => [tag, (chunks: unknown) => chunks])),
        };
        const rendered = String(t(key as never, args as never));
        // A message next-intl cannot parse comes back as the key itself rather than throwing, and a
        // leftover brace means a placeholder was never substituted.
        const failed = rendered === key || rendered.includes('{');
        return failed ? [`${locale}:${key} (n=${count}) -> ${rendered}`] : [];
      });
    });
    expect(broken).toEqual([]);
  });
});

/*
 * The placeholders an ICU message expects from its caller: every argument name (`{name}`, `{count,
 * plural, …}`, and any argument nested inside a plural or select branch) and every rich-text tag
 * (`<bold>`, reported as `<bold>`). Parsed rather than matched: a regex over braces reads a branch's own
 * prose — `one {item}` — as an argument named `item`, so EN's `{item}` and ES's `{elemento}` would
 * differ while both are correct. Throws on a message it cannot read, so a shape it does not know fails
 * loudly instead of contributing an empty set.
 */
function icuPlaceholders(message: string): string[] {
  const found = new Set<string>();
  let at = 0;

  // Message text up to the `}` that closes the enclosing branch (or the end).
  const readText = (): void => {
    while (at < message.length && message[at] !== '}') {
      if (message[at] === '{') {
        at += 1;
        readArgument();
        continue;
      }
      const tag = /^<\/?(\w+)>/.exec(message.slice(at));
      if (tag) {
        found.add(`<${tag[1]}>`);
        at += tag[0].length;
        continue;
      }
      at += 1;
    }
  };

  // One `{…}` argument, its opening brace already consumed; leaves `at` past its closing brace.
  const readArgument = (): void => {
    const head = /^\s*(\w+)\s*(?:,\s*(\w+)\s*)?/.exec(message.slice(at));
    if (!head) throw new Error(`unreadable argument at ${at}: ${message}`);
    found.add(head[1] as string);
    at += head[0].length;
    const type = head[2];
    if (type === 'plural' || type === 'select' || type === 'selectordinal') {
      if (message[at] !== ',') throw new Error(`${type} with no branches: ${message}`);
      at += 1;
      for (;;) {
        const selector = /^\s*(?:offset:\s*\d+\s+)?(=?[\w-]+)\s*/.exec(message.slice(at));
        if (selector) at += selector[0].length;
        if (message[at] === '}') break;
        if (!selector || message[at] !== '{')
          throw new Error(`unreadable ${type} branch at ${at}: ${message}`);
        at += 1;
        readText();
        if (message[at] !== '}') throw new Error(`unclosed ${type} branch: ${message}`);
        at += 1;
      }
    } else {
      // A simple argument, or a formatted one (`{amount, number, ::currency/USD}`): no nested message.
      const close = message.indexOf('}', at);
      if (close === -1) throw new Error(`unclosed argument: ${message}`);
      at = close;
    }
    at += 1;
  };

  readText();
  if (at < message.length) throw new Error(`unbalanced '}' at ${at}: ${message}`);
  return [...found].sort();
}

/*
 * The render check above feeds each locale the arguments ITS OWN message names, so an EN message reading
 * `{count}` beside an ES one reading `{total}` renders cleanly in both — and in production the caller
 * passes `count`, and Spanish users see a raw placeholder or a missing value. The keyset checks cannot see
 * it either: both locales have the key. So the placeholder SET of every message is compared across the
 * locales, key by key.
 */
describe('ICU placeholder parity', () => {
  const pairs = [
    { name: 'main', en: flattenLeaves(en), es: flattenLeaves(es) },
    { name: 'error-boundary', en: flattenLeaves(ebEn), es: flattenLeaves(ebEs) },
  ];

  it('reads placeholders the way the messages are written', () => {
    expect(icuPlaceholders('Hello {name}')).toEqual(['name']);
    expect(icuPlaceholders('{count, plural, one {# item} other {# items}}')).toEqual(['count']);
    // Branch prose in braces is text, not an argument; an argument inside a branch is one.
    expect(icuPlaceholders('{n, plural, =0 {none} one {{who} paid} other {# by {who}}}')).toEqual([
      'n',
      'who',
    ]);
    expect(
      icuPlaceholders('{kind, select, buy {Bought} other {Sold}} <bold>{amount}</bold>'),
    ).toEqual(['<bold>', 'amount', 'kind']);
    expect(icuPlaceholders('{amount, number, ::currency/USD}')).toEqual(['amount']);
    expect(() => icuPlaceholders('{count, plural, one {x}')).toThrow();
  });

  it('finds messages with placeholders to compare', () => {
    const withPlaceholders = Object.values(flattenLeaves(en)).filter(
      (message) => icuPlaceholders(message).length > 0,
    );
    expect(withPlaceholders.length).toBeGreaterThan(100);
  });

  it('gives every message the same placeholders in both locales', () => {
    const mismatched = pairs.flatMap(({ name, en: enLeaves, es: esLeaves }) =>
      Object.entries(enLeaves).flatMap(([key, enMessage]) => {
        const esMessage = esLeaves[key];
        if (esMessage === undefined) return [];
        const enSet = icuPlaceholders(enMessage);
        const esSet = icuPlaceholders(esMessage);
        return enSet.join() === esSet.join()
          ? []
          : [`${name}:${key} en=[${enSet.join()}] es=[${esSet.join()}]`];
      }),
    );
    expect(mismatched).toEqual([]);
  });
});

/*
 * Spanish writes a decimal with a comma, and the amount field (`LocaleAmountInput`) refuses a dot in
 * es — so a message showing "0.00" or "0.1" is an example the user cannot type. A dot followed by
 * exactly three digits is a thousands group ("1.000 filas", "$100.000") and is correct; any other dot
 * between digits, or one after a lone leading zero, is a decimal written the English way.
 */
const DOT_DECIMAL = /(?<!\d)0\.\d|\d\.(?!\d{3}(?!\d))\d/;

describe('Spanish number examples', () => {
  const esLeaves = { ...flattenLeaves(es), ...flattenLeaves(ebEs) };

  it('tells a dot decimal from a thousands group', () => {
    expect(DOT_DECIMAL.test('0.00')).toBe(true);
    expect(DOT_DECIMAL.test('entre 0.1 y 10')).toBe(true);
    expect(DOT_DECIMAL.test('1.5')).toBe(true);
    expect(DOT_DECIMAL.test('12.3456')).toBe(true);
    expect(DOT_DECIMAL.test('0.125')).toBe(true);
    expect(DOT_DECIMAL.test('0,00')).toBe(false);
    expect(DOT_DECIMAL.test('hasta 1.000 filas')).toBe(false);
    expect(DOT_DECIMAL.test('vale 100.000, tu lado son 60.000')).toBe(false);
    expect(DOT_DECIMAL.test('1.234.567,89')).toBe(false);
  });

  it('finds Spanish messages to check', () => {
    expect(Object.keys(esLeaves).length).toBeGreaterThan(1000);
  });

  it('writes every decimal with a comma', () => {
    const dotted = Object.entries(esLeaves)
      .filter(([, message]) => DOT_DECIMAL.test(message))
      .map(([key, message]) => `${key}: ${message}`);
    expect(dotted).toEqual([]);
  });
});

describe('help page anchors', () => {
  const enSections = en.help.sections as ProseSectionData[];
  const esSections = es.help.sections as ProseSectionData[];

  it('gives every section a non-empty id', () => {
    expect(enSections.filter((section) => !section.id).map((section) => section.heading)).toEqual(
      [],
    );
  });

  it('gives every section a unique id', () => {
    const ids = enSections.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('anchors the same sections in the same order in both locales', () => {
    expect(esSections.map((section) => section.id)).toEqual(
      enSections.map((section) => section.id),
    );
  });

  /*
   * A help section's id is a public URL fragment: rename one and every deep link to it breaks
   * silently (the browser simply does not scroll). HELP_ANCHORS is the single source those links are
   * built from, so asserting over its values covers every call site, including ones added later.
   */
  it('still defines every anchor the app links to', () => {
    const ids = new Set(enSections.map((section) => section.id));
    expect(Object.values(HELP_ANCHORS).filter((anchor) => !ids.has(anchor))).toEqual([]);
  });
});

describe('sidebar nav labels', () => {
  /*
   * Every item the sidebar renders has to have a label in both locales. Without this, a nav item added
   * without its translation renders its own key path — "sidebar.nav.notifications" — in the sidebar, and
   * nothing else catches it: not tsc, not ESLint, not the build, not any other test. It shipped exactly
   * once, which is why this exists.
   */
  it.each(['en', 'es'])('%s labels every nav item', (locale) => {
    const nav = (locale === 'en' ? en : es).sidebar.nav as Record<string, string>;
    const missing = SIDEBAR_NAV_KEYS.filter((key) => !nav[key]);
    expect(missing).toEqual([]);
  });

  // Read from the registry, so a new module's own menu is covered without anyone listing it here.
  it.each(['en', 'es'])('%s labels the home, items and groups of every module', (locale) => {
    const { nav, navGroups } = (locale === 'en' ? en : es).sidebar as {
      nav: Record<string, string>;
      navGroups: Record<string, string>;
    };
    const groups = MODULES.flatMap(({ menu }) =>
      menu.groups.flatMap((group) => (group.subgroup ? [group, group.subgroup] : [group])),
    );
    const items = [
      ...MODULES.map(({ menu }) => menu.home),
      ...groups.flatMap((group) => [...group.items]),
    ];
    expect(items.length).toBeGreaterThan(MODULES.length);
    expect(items.filter(({ key }) => !nav[key]).map(({ key }) => key)).toEqual([]);
    expect(groups.filter(({ key }) => !navGroups[key]).map(({ key }) => key)).toEqual([]);
  });

  it('has no nav label for an item the sidebar no longer renders', () => {
    // The other direction, so a removed item's label does not linger as copy nobody can reach.
    const known = new Set<string>(SIDEBAR_NAV_KEYS);
    expect(Object.keys(en.sidebar.nav).filter((key) => !known.has(key))).toEqual([]);
  });
});

describe('entry-type labels', () => {
  /*
   * The quick-add's type toggle resolves its labels DYNAMICALLY (`entryType.${type}` over
   * ENTRY_TYPES), which is exactly the shape the sidebar guard above exists for: a missing label
   * renders its own key path in the control, and nothing else notices — not tsc, not ESLint, not the
   * build. Both directions, so a removed value's copy does not linger either.
   */
  it.each(['en', 'es'])('%s labels every entry type', (locale) => {
    const labels = (locale === 'en' ? en : es).common.entryType as Record<string, string>;
    expect(ENTRY_TYPES.filter((type) => !labels[type])).toEqual([]);
  });

  it('has no entry-type label for a value the toggle no longer offers', () => {
    const known = new Set<string>([...ENTRY_TYPES, 'label']);
    expect(Object.keys(en.common.entryType).filter((key) => !known.has(key))).toEqual([]);
  });
});

describe('landing feature icons', () => {
  it('names an icon on every feature item, in both locales', () => {
    const missing = [...en.landing.features.items, ...es.landing.features.items].filter(
      (item) => !('icon' in item) || !item.icon,
    );
    expect(missing).toEqual([]);
  });

  it('names an icon that the component can actually resolve', () => {
    const known = new Set(Object.keys(FEATURE_ICONS));
    const unknown = [...en.landing.features.items, ...es.landing.features.items]
      .map((item) => item.icon)
      .filter((icon) => !known.has(icon));
    expect(unknown).toEqual([]);
  });

  it('gives each locale the same icons, so the two lists describe the same six cards', () => {
    const icons = (items: { icon: string }[]) => items.map((item) => item.icon);
    expect(icons(es.landing.features.items)).toEqual(icons(en.landing.features.items));
  });
});
