'use client';

import { useState, useSyncExternalStore } from 'react';

import { useNonce } from '@/components/nonce-provider';
import { StyledHint, type HintVariant } from '@/components/styled-hint';

const NEVER_CHANGES = () => () => {};

/*
 * Runs while the browser parses the server's HTML, before it paints: hides the hint just above it when
 * this browser dismissed it. The server cannot read localStorage, so it sends the hint to everyone.
 */
const hideIfDismissed = (storageKey: string) =>
  `try{localStorage.getItem(${JSON.stringify(storageKey)})==='true'&&(document.currentScript.previousElementSibling.hidden=true)}catch(e){}`;

interface DismissableHintProps {
  storageKey: string;
  children: React.ReactNode;
  variant?: HintVariant;
  show?: boolean;
  surface?: boolean;
  parentGap?: number;
  className?: string;
}

/*
 * A hint the user can dismiss permanently, keyed by `storageKey` in localStorage. Generalizes the
 * dismissible-currency-hint pattern so any contextual nudge reuses one dismissal mechanism. Defaults
 * (info + surface + parentGap=16) match the standard `gap-y-4` protected-page column, the only place
 * these nudges render today; override per call site if the surrounding layout differs.
 *
 * Its test id is DERIVED from the storage key rather than passed per call site, so every dismissable
 * hint in the app is reachable from one definition — the shared-primitive rule the e2e conventions
 * state, applied to the one prop that already distinguishes these hints from each other.
 *
 * It arrives WITH the page: it is in the server's HTML, so nothing grows in and pushes the page down.
 * For someone who dismissed it, an inline script hides it before the first paint (`hideIfDismissed`)
 * and React removes it once hydrated; a page opened from inside the app reads localStorage in its first
 * render and never renders it. Dismissing still animates out.
 */
export function DismissableHint({
  storageKey,
  children,
  variant = 'info',
  show = true,
  surface = true,
  parentGap = 16,
  className,
}: DismissableHintProps) {
  const nonce = useNonce();
  const stored = useSyncExternalStore(
    NEVER_CHANGES,
    () => localStorage.getItem(storageKey) === 'true',
    () => false,
  );
  // The server's render and the hydration that matches it: the only time the script is in the page.
  const fromServer = useSyncExternalStore(
    NEVER_CHANGES,
    () => false,
    () => true,
  );
  const [dismissedNow, setDismissedNow] = useState(false);

  const handleDismiss = () => {
    localStorage.setItem(storageKey, 'true');
    setDismissedNow(true);
  };

  return (
    <>
      <StyledHint
        variant={variant}
        show={show && !stored && !dismissedNow}
        surface={surface}
        parentGap={parentGap}
        onDismiss={handleDismiss}
        className={className}
        testId={`hint-${storageKey}`}
      >
        {children}
      </StyledHint>
      {show && fromServer && (
        // The browser empties the nonce attribute once it has read it, so hydration always sees it differ.
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: hideIfDismissed(storageKey) }}
        />
      )}
    </>
  );
}
