import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/*
 * Every call this server makes to the API goes through serverApiFetch, which names the visitor the
 * call is for — so the API rate-limits the visitor, not this server. A call that forgot it would put
 * every visitor's login (or refresh, or signup read) into one shared bucket again.
 *
 * The population is derived, not listed: every raw `fetch(` in the app's source must sit either in
 * the helper itself or in the browser auth module (`lib/auth-api.ts`), whose calls the browser makes
 * directly and which therefore never see the secret. That exemption holds only while those calls stay
 * in the browser, so every module that imports one of them must be a client component — however it
 * imports it (named, namespace or dynamic, through the alias or a relative path) — and no module may
 * re-export one, which would hide the real caller from this check: neither `export { a } from` nor an
 * import handed on by a local `export { a }` / `export default a` / `export const b = a` (or `= ns.a`).
 *
 * A fetch whose address is written out from the root (`fetch('/api/notes'`) is the browser calling this
 * app's own endpoint (`//host` is another host's): it cannot reach the API, and on the server it would throw.
 */

const here = dirname(fileURLToPath(import.meta.url));
const WEB = join(here, '..', '..');
const HELPER = 'lib/server-api-fetch.ts';
const BROWSER_MODULE = 'lib/auth-api.ts';
const SKIPPED_DIRS = new Set(['node_modules', '.next', 'tests', 'public', 'test-results']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return SKIPPED_DIRS.has(entry) ? [] : sourceFiles(full);
    return /\.tsx?$/.test(entry) && !entry.endsWith('.d.ts') ? [relative(WEB, full)] : [];
  });
}

const FILES = sourceFiles(WEB);
const read = (file: string) => readFileSync(join(WEB, file), 'utf8');

const RAW_FETCH = /\bfetch\((?!'\/(?![\\/]))/;

// Every raw fetch call site, as `file:line`.
function rawFetchSites(): string[] {
  return FILES.flatMap((file) =>
    read(file)
      .split('\n')
      .flatMap((line, index) => (RAW_FETCH.test(line) ? [`${file}:${index + 1}`] : [])),
  );
}

// Every call site of the helper (directly, or through authenticatedFetch, which wraps it).
function helperSites(): string[] {
  return FILES.flatMap((file) =>
    read(file)
      .split('\n')
      .flatMap((line, index) =>
        /\b(serverApiFetch|authenticatedFetch)\(/.test(line) && !/function /.test(line)
          ? [`${file}:${index + 1}`]
          : [],
      ),
  );
}

// The browser module's exported functions that call the API.
function browserCalls(): string[] {
  const source = read(BROWSER_MODULE);
  const exported = [...source.matchAll(/^export async function (\w+)/gm)];
  return exported.flatMap((match, i) => {
    const body = source.slice(match.index, exported[i + 1]?.index ?? source.length);
    return /\bfetch\(/.test(body) ? [match[1] as string] : [];
  });
}

const BROWSER_MODULE_ID = BROWSER_MODULE.replace(/\.tsx?$/, '');

// Whether a module specifier written in `file` names the browser module: through the `@/` alias or a
// relative path, with or without its extension (`lib/auth-api-server` is a different module).
function isBrowserModule(file: string, specifier: string): boolean {
  let target: string;
  if (specifier.startsWith('@/')) target = specifier.slice(2);
  else if (specifier.startsWith('.')) target = relative(WEB, join(WEB, dirname(file), specifier));
  else return false;
  return target.replace(/\.tsx?$/, '') === BROWSER_MODULE_ID;
}

// A static import or re-export: `import { a }`, `import * as ns`, `import x, { a }`, `export { a }`,
// `export * from`. Type-only statements carry no call and are skipped.
const STATEMENT =
  /\b(import|export)\s+(type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\}|\w+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+))?)\s+from\s+['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;

// A local re-export, which names no module: `export { a, b as c };` or `export default a;`.
const LOCAL_EXPORT = /\bexport\s+(?:\{([^}]*)\}(?!\s*from\b)|default\s+(\w+)\s*;)/g;
// A value handed on through an exported binding: `export const b = a;` or `export const b = ns.a;`.
const BOUND_EXPORT =
  /\bexport\s+(?:const|let|var)\s+\w+(?:\s*:[^=;]+)?\s*=\s*(\w+)(?:\s*\.\s*(\w+))?\s*;/g;

// The value names in a `{ … }` clause, each as [the name before `as`, the name after it].
function clauseNames(braces: string): [string, string][] {
  return braces
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith('type '))
    .map((name) => {
      const [before, after] = name.split(/\s+as\s+/) as [string, string | undefined];
      return [before, after ?? before];
    });
}

type BrowserModuleUse = { file: string; kind: 'import' | 'export'; names: string[] };

// The names one module takes from the browser module, as values: an import (`kind: 'import'`) or a
// re-export (`kind: 'export'`) — `export … from`, or an imported name handed on by a local export or an
// exported binding. A namespace import, `export *` or a dynamic import takes every name.
function browserModuleUses(file: string, source: string, everything: string[]): BrowserModuleUse[] {
  // The local binding each imported browser call lives under in this file.
  const locals = new Map<string, string[]>();
  const statements = [...source.matchAll(STATEMENT)]
    .filter((match) => !match[2] && isBrowserModule(file, match[4] as string))
    .map((match) => {
      const kind = match[1] as 'import' | 'export';
      const clause = match[3] as string;
      const braces = clause.match(/\{([^}]*)\}/);
      const namespace = clause.match(/\*\s+as\s+(\w+)/);
      const pairs = braces ? clauseNames(braces[1] as string) : [];
      if (kind === 'import') {
        pairs.forEach(([name, local]) => locals.set(local, [name]));
        if (namespace) locals.set(namespace[1] as string, everything);
      }
      const names = clause.includes('*') ? everything : pairs.map(([name]) => name);
      return { file, kind, names };
    });
  const handedOn = [...source.matchAll(LOCAL_EXPORT)].map((match) =>
    (match[1] !== undefined
      ? clauseNames(match[1]).map(([local]) => local)
      : [match[2] as string]
    ).flatMap((local) => locals.get(local) ?? []),
  );
  // `= ns.member` hands on that one member of a namespace import; `= local` the whole binding.
  const bound = [...source.matchAll(BOUND_EXPORT)].map((match) => {
    const taken = locals.get(match[1] as string) ?? [];
    const member = match[2];
    return member === undefined ? taken : taken.filter((name) => name === member);
  });
  const exported = [...handedOn, ...bound]
    .filter((names) => names.length > 0)
    .map((names) => ({ file, kind: 'export' as const, names }));
  const dynamic = [...source.matchAll(DYNAMIC_IMPORT)]
    .filter((match) => isBrowserModule(file, match[1] as string))
    .map(() => ({ file, kind: 'import' as const, names: everything }));
  return [...statements, ...exported, ...dynamic];
}

// Every module's uses of the browser module.
function browserModuleImports(): BrowserModuleUse[] {
  const everything = browserCalls();
  return FILES.flatMap((file) => browserModuleUses(file, read(file), everything));
}

// The browser calls a module hands on, for the fixtures below.
function reExported(source: string): string[] {
  return browserModuleUses('lib/fixture.ts', source, ['registerRequest', 'forgotPasswordRequest'])
    .filter(({ kind }) => kind === 'export')
    .flatMap(({ names }) => names);
}

describe('server-side API calls', () => {
  it('derives a population to check', () => {
    const sites = helperSites();
    console.info(
      `[server-api-calls] ${sites.length} helper call sites, browser calls: ${browserCalls().join(', ')}, ${browserModuleImports().length} value imports of the browser module`,
    );
    expect(sites.length).toBeGreaterThan(0);
    expect(browserCalls().length).toBeGreaterThan(0);
    expect(browserModuleImports().length).toBeGreaterThan(0);
  });

  it("lets through only this app's own addresses", () => {
    expect(RAW_FETCH.test("fetch('/api/notes', {")).toBe(false);
    for (const address of [
      "'//api.example/notes'",
      "'/\\\\api.example/notes'",
      "'https://api'",
      'url',
    ]) {
      expect(RAW_FETCH.test(`fetch(${address})`), address).toBe(true);
    }
  });

  it('makes no raw fetch outside the helper and the browser module', () => {
    const stray = rawFetchSites().filter(
      (site) => !site.startsWith(`${HELPER}:`) && !site.startsWith(`${BROWSER_MODULE}:`),
    );
    expect(stray, 'call the API through serverApiFetch (lib/server-api-fetch.ts)').toEqual([]);
  });

  it('the helper is the only raw fetch on the server side and is server-only', () => {
    expect(rawFetchSites().filter((site) => site.startsWith(`${HELPER}:`))).toHaveLength(1);
    expect(read(HELPER)).toMatch(/^import 'server-only';/);
  });

  it("the browser module's calls are imported only by client components", () => {
    const calls = new Set(browserCalls());
    const serverImports = browserModuleImports()
      .filter(({ file, kind }) => kind === 'import' && !/^\s*'use client';/.test(read(file)))
      .flatMap(({ file, names }) =>
        names.filter((name) => calls.has(name)).map((name) => `${file}: ${name}`),
      );
    expect(serverImports, 'a server-side caller must use lib/auth-api-server.ts').toEqual([]);
  });

  it("the browser module's calls are never re-exported", () => {
    const calls = new Set(browserCalls());
    const reExports = browserModuleImports()
      .filter(({ kind }) => kind === 'export')
      .flatMap(({ file, names }) =>
        names.filter((name) => calls.has(name)).map((name) => `${file}: ${name}`),
      );
    expect(
      reExports,
      'import a browser call from lib/auth-api.ts itself, not through a re-export',
    ).toEqual([]);
  });

  it('recognises every way a module can hand a browser call on', () => {
    const named = "import { registerRequest } from '@/lib/auth-api';\n";
    const namespace = "import * as authApi from './auth-api';\n";
    expect(reExported("export { registerRequest } from '@/lib/auth-api';")).toEqual([
      'registerRequest',
    ]);
    expect(reExported(`${named}export { registerRequest as register };`)).toEqual([
      'registerRequest',
    ]);
    expect(reExported(`${named}export default registerRequest;`)).toEqual(['registerRequest']);
    expect(reExported(`${named}export const register = registerRequest;`)).toEqual([
      'registerRequest',
    ]);
    expect(
      reExported(`${named}export const register: typeof registerRequest = registerRequest;`),
    ).toEqual(['registerRequest']);
    expect(reExported(`${namespace}export const register = authApi.registerRequest;`)).toEqual([
      'registerRequest',
    ]);
    expect(reExported(`${namespace}export let api = authApi;`)).toEqual([
      'registerRequest',
      'forgotPasswordRequest',
    ]);
    // A call of the browser function, or a binding that names something else, hands nothing on.
    expect(reExported(`${named}export const done = registerRequest(data);`)).toEqual([]);
    expect(reExported(`${named}export const other = somethingElse;`)).toEqual([]);
    expect(reExported(`${named}const register = registerRequest;`)).toEqual([]);
  });

  it('the browser module never reads the secret', () => {
    expect(read(BROWSER_MODULE)).not.toMatch(/INTERNAL_API_SECRET/);
  });
});
