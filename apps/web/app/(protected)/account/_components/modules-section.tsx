'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Label, Separator, Switch } from '@repo/ui/components';
import { useEnabledModules } from '@/app/(protected)/_components/enabled-modules';
import { saveModulesAction } from '@/app/(protected)/account/account-actions';
import { SectionHeader } from '@/components/section-header';
import type { APP_MODULES } from '@/config/modules';
import { useAutosaveToggles } from '@/lib/hooks/use-autosave-toggles';

// The modules with a switch. Money has none: it is always on.
const OPTIONAL_MODULES = ['day'] as const satisfies readonly (typeof APP_MODULES)[number][];

interface ModuleSwitchesProps {
  isAdmin: boolean;
  initialModules: readonly string[];
}

function ModuleSwitches({ isAdmin, initialModules }: ModuleSwitchesProps) {
  const t = useTranslations('account.modules');
  const router = useRouter();
  const [, startTransition] = useTransition();
  const id = useId();
  const [modules, setModules] = useState(initialModules);

  const toggles = useAutosaveToggles<boolean>({
    confirmed: (key) => modules.includes(key),
    write: async (key, on) => {
      const others = modules.filter((module) => module !== key);
      setModules(await saveModulesAction(on ? [...others, key] : others));
      toast.success(t(`${key as (typeof OPTIONAL_MODULES)[number]}.${on ? 'on' : 'off'}`), {
        id: `module-${key}`,
      });
    },
    onError: (key) => toast.error(t('error'), { id: `module-${key}` }),
    // The menu comes from the layout, which has to be read again to show or drop the module. Also when the
    // person has moved on by then: they are told to look for it there.
    onSettled: () => startTransition(() => router.refresh()),
  });

  return (
    <section className="flex flex-col gap-y-4" data-testid="account-modules">
      <SectionHeader title={t('title')} description={t('description')} />
      {OPTIONAL_MODULES.map((key) => (
        <div key={key} className="flex w-full items-start justify-between gap-x-6">
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={`${id}-${key}`} className="text-paragraph-sm-medium">
              {t(`${key}.label`)}
            </Label>
            <span
              id={`${id}-${key}-description`}
              className="text-paragraph-xs text-muted-foreground"
            >
              {t(`${key}.description`)}
            </span>
          </div>
          <Switch
            brand
            surface
            id={`${id}-${key}`}
            aria-describedby={`${id}-${key}-description`}
            checked={toggles.value(key)}
            disabled={!isAdmin && !toggles.value(key)}
            onCheckedChange={(on) => toggles.set(key, on)}
            data-testid={`module-switch-${key}`}
          />
        </div>
      ))}
    </section>
  );
}

interface ModulesSectionProps {
  isAdmin: boolean;
}

/*
 * Turns the optional parts of the app on and off. For admins only while "Your day" is not ready for
 * everyone, and the API refuses anyone else. Someone who was an admin when they turned one on still gets
 * to turn it off.
 */
export function ModulesSection({ isAdmin }: ModulesSectionProps) {
  const modules = useEnabledModules();
  if (!modules || !(isAdmin || OPTIONAL_MODULES.some((key) => modules.includes(key)))) return null;

  return (
    <>
      <ModuleSwitches isAdmin={isAdmin} initialModules={modules} />
      <Separator />
    </>
  );
}
