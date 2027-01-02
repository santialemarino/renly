import { CalendarDays } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';

import { APP_MODULES, MODULES, type AppModule } from '@/config/modules';
import { ADMIN_GROUP, MONEY_MENU, SETTINGS_GROUP } from '@/config/nav';
import { ROUTES } from '@/config/routes';
import {
  hasAdvancedItems,
  hasModule,
  moduleForPath,
  resolveModules,
  settingsSections,
} from '@/lib/modules';
import en from '../../translations/en.json';
import es from '../../translations/es.json';

// A second module that exists only in this file, added to the registry the functions read.
const SAMPLE = vi.hoisted(() => ({ key: 'sample' }) as AppModule);
vi.mock('@/config/modules', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/config/modules')>();
  Object.assign(SAMPLE, {
    icon: CalendarDays,
    hasMoneyTools: false,
    menu: { home: { key: 'sample', href: '/sample', icon: CalendarDays }, groups: [] },
  });
  return { ...original, MODULES: [...original.MODULES, SAMPLE] };
});

const MONEY = MODULES[0]!;
const keys = (items: readonly { key: string }[]) => items.map(({ key }) => key);

describe('the registry', () => {
  it('has one entry per declared module, each named in both locales', () => {
    const shipped = MODULES.filter((module) => module !== SAMPLE).map(({ key }) => key);
    expect(shipped).toEqual([...APP_MODULES]);
    expect(Object.keys(en.sidebar.modules.names)).toEqual(shipped);
    expect(Object.keys(es.sidebar.modules.names)).toEqual(shipped);
  });

  it('names a real module on every settings page that belongs to one', () => {
    const owners = SETTINGS_GROUP.flatMap(({ module }) => module ?? []);
    expect(owners.length).toBeGreaterThan(0);
    expect(owners.filter((owner) => !(APP_MODULES as readonly string[]).includes(owner))).toEqual(
      [],
    );
  });
});

describe('resolveModules', () => {
  it.each([[[]], [['gone']], [['money']], [['money', 'gone', 'money']]])(
    '%j is Money alone',
    (stored) => {
      expect(resolveModules(stored)).toEqual([MONEY]);
    },
  );

  it('keeps the registry order, whatever order was stored', () => {
    expect(resolveModules(['sample', 'money'])).toEqual([MONEY, SAMPLE]);
  });

  it('leaves Money out for someone who turned it off', () => {
    expect(resolveModules(['sample'])).toEqual([SAMPLE]);
  });
});

describe('hasModule', () => {
  it.each([
    [[], false],
    [['money'], false],
    [['gone'], false],
    [['money', 'day'], true],
  ])('%j has Your day: %s', (stored, expected) => {
    expect(hasModule(stored, 'day')).toBe(expected);
  });

  it('says yes to Money for someone who never chose', () => {
    expect(hasModule([], 'money')).toBe(true);
  });
});

describe('Your day', () => {
  const day = MODULES.find(({ key }) => key === 'day')!;

  it('opens on Today and shows no money tools', () => {
    expect(day.menu.home.href).toBe(ROUTES.today);
    expect(day.hasMoneyTools).toBe(false);
  });

  it.each([ROUTES.today, ROUTES.notes, ROUTES.tasks])(
    'owns %s only for someone who has it',
    (path) => {
      expect(moduleForPath(path, [MONEY, day])).toBe(day);
      expect(moduleForPath(path, [MONEY])).toBeNull();
    },
  );
});

describe('moduleForPath', () => {
  const both = [MONEY, SAMPLE];

  it.each([
    ROUTES.dashboard,
    ROUTES.expenses,
    ROUTES.subscriptions,
    `${ROUTES.accounts}/3`,
    `${ROUTES.shared}/pots/5`,
    ROUTES.preferences,
    ROUTES.alerts,
  ])('%s is Money', (path) => {
    expect(moduleForPath(path, both)).toBe(MONEY);
  });

  it('finds the second module, and does not match on a shared prefix', () => {
    expect(moduleForPath('/sample/1', both)).toBe(SAMPLE);
    expect(moduleForPath('/samples', both)).toBeNull();
  });

  it.each([
    ROUTES.account,
    ROUTES.notifications,
    ROUTES.notificationSettings,
    ROUTES.localization,
    ...ADMIN_GROUP.map(({ href }) => href),
  ])('%s belongs to no module', (path) => {
    expect(moduleForPath(path, both)).toBeNull();
  });

  it('ignores a module the person does not have', () => {
    expect(moduleForPath(ROUTES.expenses, [SAMPLE])).toBeNull();
  });
});

describe('settingsSections', () => {
  it('is one unlabelled list in the declared order with Money alone', () => {
    expect(settingsSections([MONEY])).toEqual([{ module: null, items: SETTINGS_GROUP }]);
  });

  it('puts the whole-app pages first and then each module, losing no page', () => {
    const sections = settingsSections([MONEY, SAMPLE]);
    expect(sections.map(({ module }) => module)).toEqual([null, 'money']);
    expect(keys(sections[1]!.items)).toEqual(['preferences', 'alerts']);
    expect(sections.flatMap(({ items }) => keys(items)).sort()).toEqual(
      keys(SETTINGS_GROUP).sort(),
    );
  });

  it('hides the pages of a module that is off', () => {
    const [only] = settingsSections([SAMPLE]);
    expect(keys(only!.items)).not.toContain('preferences');
    expect(keys(only!.items)).toContain('account');
  });
});

describe('hasAdvancedItems', () => {
  it('is true for the money menu and false for one that hides nothing', () => {
    expect(hasAdvancedItems(MONEY_MENU)).toBe(true);
    expect(hasAdvancedItems(SAMPLE.menu)).toBe(false);
  });
});
