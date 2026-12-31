/*
 * Every ✕ in the app — a control that closes, dismisses, clears or removes something — is one of four
 * KINDS, and each kind looks and behaves one way wherever it appears. The classes live here, once, so a
 * new ✕ picks a kind rather than restyling one; `apps/web/tests/unit/close-controls.test.ts` refuses a
 * lucide X rendered any other way. The ux-motion skill explains why the kinds differ.
 *
 * Every kind shares the icon-button focus language: `outline-none`, the focus line and glow (the same two
 * marks every button draws) and the focus-bump on the icon, through the shared `group/close`. What
 * differs is size, colour and hover — and, for a ✕ inside a field or a chip, who draws the line:
 *
 *   surface  closes a whole surface: a dialog, a sheet, a dismissable card. A 24px box in the corner,
 *            16px icon, muted → foreground with the ghost button's muted wash on hover. Line + bump.
 *   inline   dismisses a one-line hint from inside it. A 24px box (pulled into the line so the hint
 *            keeps its height), 14px icon in the hint's own intent colour at half strength, full on
 *            hover or focus, and it grows on hover. Line + bump.
 *   field    clears a field it sits in or over (a search box, a combobox). Looks like `inline` in the
 *            field's muted colour. The line is the FIELD's — the field draws it while the ✕ has focus,
 *            as it does for the password toggle — so focus never shows one line inside another. Bump only.
 *   chip     removes one selection from inside its 20px pill. A 16px circle, 12px icon, muted → danger
 *            and growing on hover (it removes something). The line is the CHIP's, on its own border, for the
 *            field's reason. Bump only.
 *
 * `data-close-kind` names the kind on the element, for the field's and the chip's line and for the e2e focus spec.
 */
export type CloseControlKind = 'surface' | 'inline' | 'field' | 'chip';

export const CLOSE_CONTROL: Record<CloseControlKind, { button: string; icon: string }> = {
  surface: {
    button:
      'group/close inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground cursor-pointer outline-none transition-colors duration-200 hover:bg-muted hover:text-foreground focus-visible:text-foreground focus-visible:focus-line disabled:pointer-events-none',
    icon: 'size-4 group-focus-visible/close:animate-focus-bump',
  },
  inline: {
    button:
      'group/close inline-flex size-6 -my-1 shrink-0 items-center justify-center rounded-md opacity-50 cursor-pointer outline-none transition-[opacity,transform] duration-150 hover:opacity-100 hover:scale-110 focus-visible:opacity-100 focus-visible:focus-line',
    icon: 'size-3.5 group-focus-visible/close:animate-focus-bump',
  },
  field: {
    button:
      'group/close inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-50 cursor-pointer outline-none transition-[opacity,transform] duration-150 hover:opacity-100 hover:scale-110 focus-visible:opacity-100',
    icon: 'size-3.5 group-focus-visible/close:animate-focus-bump',
  },
  chip: {
    button:
      'group/close inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground cursor-pointer outline-none transition-[color,transform] duration-150 hover:scale-110 hover:text-danger focus-visible:text-foreground',
    icon: 'size-3 group-focus-visible/close:animate-focus-bump',
  },
};

// The line a field draws while the ✕ over it has keyboard focus (the `field` kind's).
export const FIELD_CLEAR_RING = 'has-[[data-close-kind=field]:focus-visible]:focus-line';

// The line a chip draws on its border while its ✕ has keyboard focus (the `chip` kind's). High contrast
// mode drops the glow and paints every border alike, so there it is an outline.
export const CHIP_REMOVE_RING =
  'forced-colors:has-[[data-close-kind=chip]:focus-visible]:outline-2 forced-colors:has-[[data-close-kind=chip]:focus-visible]:outline-solid has-[[data-close-kind=chip]:focus-visible]:border-ring has-[[data-close-kind=chip]:focus-visible]:ring-3 has-[[data-close-kind=chip]:focus-visible]:ring-ring-glow';
