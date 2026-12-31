import { MODULES, type APP_MODULES, type AppModule } from '@/config/modules';
import { SETTINGS_GROUP, type NavItem, type NavMenu, type SettingsNavItem } from '@/config/nav';

export interface SettingsSection {
  // The module the pages belong to, or null for the ones about the whole app.
  module: string | null;
  items: readonly SettingsNavItem[];
}

/*
 * The modules a person has, in the registry's order. Keys this version does not know are dropped, and
 * a list with nothing left (or a settings read that failed) falls back to the first module, so the
 * shell always has a menu.
 */
export function resolveModules(keys: readonly string[]): readonly AppModule[] {
  const enabled = MODULES.filter(({ key }) => keys.includes(key));
  return enabled.length > 0 ? enabled : MODULES.slice(0, 1);
}

// Whether a person has a module, from the keys their settings hold.
export function hasModule(keys: readonly string[], key: (typeof APP_MODULES)[number]): boolean {
  return resolveModules(keys).some((module) => module.key === key);
}

// Every item of a menu, at any depth.
function menuItems({ home, links = [], groups }: NavMenu): NavItem[] {
  return [
    home,
    ...links,
    ...groups.flatMap(({ items, subgroup }) => [...items, ...(subgroup?.items ?? [])]),
  ];
}

const isWithin = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

/*
 * The module a page belongs to, or null when it belongs to none of the given ones: account,
 * notifications and admin are about the whole app.
 */
export function moduleForPath(pathname: string, modules: readonly AppModule[]): AppModule | null {
  return (
    modules.find(({ key, menu }) =>
      [...menuItems(menu), ...SETTINGS_GROUP.filter(({ module }) => module === key)].some(
        ({ href }) => isWithin(pathname, href),
      ),
    ) ?? null
  );
}

// Whether a menu hides anything from a first-run newcomer, so "Show more" has something to show.
export function hasAdvancedItems(menu: NavMenu): boolean {
  return (
    menuItems(menu).some(({ advanced }) => advanced) ||
    menu.groups.some(({ subgroup }) => subgroup?.advanced)
  );
}

/*
 * The settings pages for the modules a person has. One module: a single unlabelled list, in the order
 * `SETTINGS_GROUP` declares. More: the pages about the whole app first, then each module's own.
 */
export function settingsSections(modules: readonly AppModule[]): SettingsSection[] {
  const ownedBy = (key: string | null) =>
    SETTINGS_GROUP.filter(({ module }) => (module ?? null) === key);

  if (modules.length === 1) {
    const only = modules[0]!.key;
    return [
      { module: null, items: SETTINGS_GROUP.filter(({ module }) => !module || module === only) },
    ];
  }
  return [null, ...modules.map(({ key }) => key)]
    .map((module) => ({ module, items: ownedBy(module) }))
    .filter(({ items }) => items.length > 0);
}
