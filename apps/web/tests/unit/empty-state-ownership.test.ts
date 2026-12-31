import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import en from '../../translations/en.json';
import es from '../../translations/es.json';
import { WEB_ROOT } from '../e2e/helpers/list-pages';

/*
 * An empty place never shows a bare line of text: it goes through the empty-state components, which
 * always carry an icon.
 *
 * The messages to follow are derived from the translation files: every key whose last part is `empty*`,
 * `noData` or `noResults`. Each use of one must sit inside an empty-state component, or be handed to one
 * of the props a dropdown or a chart passes on to it; those props are followed in turn, so a component
 * that takes one and prints it in a paragraph fails too.
 *
 * Limit: an empty line under a key of another name is not seen.
 */

const EMPTY_KEY = /^(empty.*|noData|noResults)$/i;

// The components that draw an icon beside the text they are given.
const EMPTY_COMPONENTS = new Set([
  'CommandEmpty',
  'DashboardEmptyState',
  'EmptyState',
  'ListEmptyState',
  'TableEmptyRow',
]);

// Props through which a component takes the text of its own empty state.
const EMPTY_PROPS = new Set([
  'emptyLabel',
  'emptyList',
  'emptyMessage',
  'emptyText',
  'emptyTitle',
  'noResults',
]);

// Plain text elements, which no empty state's own text may sit directly in.
const BARE_TAGS = new Set(['p', 'motion.p', 'td']);

function keysOf(messages: object, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [prefix + key] : keysOf(value as object, `${prefix}${key}.`),
  );
}

const emptyKeys = (messages: object) =>
  keysOf(messages).filter((key) => EMPTY_KEY.test(key.split('.').at(-1) ?? ''));

const EN_KEYS = emptyKeys(en);
const ES_KEYS = emptyKeys(es);

// Every way a namespaced translator can name one of them: `a.b.empty`, `b.empty` and `empty`.
const KEY_ENDINGS = new Set(
  EN_KEYS.flatMap((key) => {
    const parts = key.split('.');
    return parts.map((_, from) => parts.slice(from).join('.'));
  }),
);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sources(full);
    return entry.endsWith('.tsx') ? [full] : [];
  });
}

// The JSX the value lands in, innermost first: `<p>` for a child, `<EmptyState title>` for a prop.
function landings(node: ts.Node): { tag: string; prop?: string }[] {
  const found: { tag: string; prop?: string }[] = [];
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxAttribute(current)) {
      const tag = current.parent.parent.tagName.getText();
      found.push({ tag, prop: current.name.getText() });
      // The element that owns the prop is not one the value is a child of.
      current = current.parent.parent;
      if (ts.isJsxOpeningElement(current)) current = current.parent;
    } else if (ts.isJsxElement(current)) {
      found.push({ tag: current.openingElement.tagName.getText() });
    }
  }
  return found;
}

function isAllowed(node: ts.Node): boolean {
  const places = landings(node);
  if (places[0] && !places[0].prop && BARE_TAGS.has(places[0].tag)) return false;
  return places.some(
    ({ tag, prop }) => EMPTY_COMPONENTS.has(tag) || (prop !== undefined && EMPTY_PROPS.has(prop)),
  );
}

// Whether the node is an argument of a translator call, however the key is chosen.
function isTranslated(node: ts.Node): boolean {
  let current = node;
  while (
    ts.isConditionalExpression(current.parent) ||
    ts.isParenthesizedExpression(current.parent)
  ) {
    current = current.parent;
  }
  return (
    ts.isCallExpression(current.parent) &&
    current.parent.arguments[0] === current &&
    /^t([A-Z]\w*)?(\.\w+)?$/.test(current.parent.expression.getText())
  );
}

// Whether the node is one of the pass-on props being put on screen, not named, typed or tested.
function isPropShown(node: ts.Node): boolean {
  if (!ts.isIdentifier(node) || !EMPTY_PROPS.has(node.text)) return false;
  let current: ts.Node = node;
  if (ts.isPropertyAccessExpression(current.parent)) {
    if (current.parent.expression !== current) return false;
    current = current.parent;
    // The icon beside the text.
    if ((current as ts.PropertyAccessExpression).name.text !== 'text') return false;
  }
  while (
    ts.isParenthesizedExpression(current.parent) ||
    (ts.isBinaryExpression(current.parent) &&
      (current.parent.right === current ||
        current.parent.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken)) ||
    (ts.isConditionalExpression(current.parent) && current.parent.condition !== current)
  ) {
    current = current.parent;
  }
  return ts.isJsxExpression(current.parent);
}

interface Uses {
  messages: string[];
  props: string[];
  offenders: string[];
}

function usesIn(path: string, source: string): Uses {
  const uses: Uses = { messages: [], props: [], offenders: [] };
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    const isMessage =
      ts.isStringLiteralLike(node) && KEY_ENDINGS.has(node.text) && isTranslated(node);
    const isProp = isPropShown(node);
    if (isMessage || isProp) {
      const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const where = `${path}:${line} ${node.getText()}`;
      uses[isMessage ? 'messages' : 'props'].push(where);
      if (!isAllowed(node)) uses.offenders.push(where);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return uses;
}

const USES = ['app', 'components']
  .flatMap((dir) => sources(join(WEB_ROOT, dir)))
  .map((full) => usesIn(relative(WEB_ROOT, full), readFileSync(full, 'utf8')));

describe('every empty place goes through an empty-state component', () => {
  it('follows real messages and real uses', () => {
    // A guard on the guard: an empty list of keys or uses would pass everything below.
    expect(EN_KEYS.length).toBeGreaterThan(80);
    expect(EN_KEYS).toContain('expenses.table.emptyTitle');
    expect(USES.flatMap(({ messages }) => messages).length).toBeGreaterThan(80);
    expect(USES.flatMap(({ props }) => props).length).toBeGreaterThanOrEqual(6);
  });

  it('never shows an empty message or an empty prop as bare text', () => {
    expect(USES.flatMap(({ offenders }) => offenders)).toEqual([]);
  });

  it('has every empty message in both languages', () => {
    expect([...ES_KEYS].sort()).toEqual([...EN_KEYS].sort());
  });

  it.each([
    ['a paragraph', `<p>{t('table.emptyTitle')}</p>`],
    ['an animated paragraph', `<motion.p key="empty">{t('settlements.empty')}</motion.p>`],
    ['a cell', `<td colSpan={3}>{t('table.emptyTitle')}</td>`],
    ['any other element', `<div><span>{t('table.emptyTitle')}</span></div>`],
    ['a paragraph, chosen by a condition', `<p>{t(mine ? 'form.empty' : 'table.emptyTitle')}</p>`],
    ['a paragraph inside an empty state', `<EmptyState action={<p>{t('table.emptyTitle')}</p>} />`],
    ['a prop that is not for it', `<Card title={t('table.emptyTitle')} />`],
    ['a component that prints its own prop', `<p>{emptyText ?? t('combobox.empty')}</p>`],
  ])('refuses %s', (_, jsx) => {
    expect(usesIn('case.tsx', `const x = ${jsx};`).offenders).not.toEqual([]);
  });

  it.each([
    ['the title of an empty state', `<EmptyState icon={X} title={t('table.emptyTitle')} />`],
    ['its action', `<EmptyState action={<Button><Link>{t('grid.emptyAction')}</Link></Button>} />`],
    ['a dropdown', `<CommandEmpty>{emptyText ?? t('combobox.empty')}</CommandEmpty>`],
    ['a prop handed on', `<FormCombobox emptyText={t('form.toAccount.empty')} />`],
  ])('accepts %s', (_, jsx) => {
    const uses = usesIn('case.tsx', `const x = ${jsx};`);
    expect(uses.messages.length).toBe(1);
    expect(uses.offenders).toEqual([]);
  });
});
