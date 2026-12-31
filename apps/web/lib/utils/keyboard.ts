// What someone types into. A focused checkbox or button is not one.
const TYPING_SELECTOR =
  'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"]), textarea, select, [contenteditable]:not([contenteditable="false"])';

// Whether this is a Mac, iPhone or iPad, where shortcuts use Command instead of Control.
export function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
}

/*
 * Whether a key press is Command (Control off Apple) plus a letter, meant for the page rather than for
 * what has focus: not while typing in a field, not under an open dialog or popover, and once per press.
 */
export function isPageShortcut(event: KeyboardEvent, letter: string): boolean {
  const apple = isApplePlatform();
  const modifier = apple ? event.metaKey : event.ctrlKey;
  const otherModifier = apple ? event.ctrlKey : event.metaKey;
  if (!modifier || otherModifier || event.altKey || event.shiftKey) return false;
  if (event.key.toLowerCase() !== letter || event.repeat || event.defaultPrevented) return false;
  if (event.target instanceof Element && event.target.closest(TYPING_SELECTOR)) return false;
  return !document.querySelector('[role="dialog"], [role="alertdialog"]');
}
