/*
 * `onOpenAutoFocus` for a dialog that asks about a press just made. Its first button would take the focus,
 * and a fast second Enter would answer a question nobody has read: the title takes it instead, and a screen
 * reader reads it out.
 */
export function focusDialogTitle(event: Event) {
  const title = (event.currentTarget as HTMLElement).querySelector<HTMLElement>(
    '[data-slot="dialog-title"]',
  );
  if (!title) return;
  event.preventDefault();
  title.tabIndex = -1;
  title.style.outline = 'none';
  title.focus({ preventScroll: true });
}
