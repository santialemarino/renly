import { expect, type Locator, type Page } from '@playwright/test';

/*
 * Browser-side measurements for the focus-system specs.
 *
 * Focus paints two marks: a 1px LINE (the control's border, or a 1px shadow where it has none) and a
 * soft GLOW around it. The line is what has to be seen, so the line is what is measured; the glow only
 * has to be there. Both are read from what the browser actually painted, never from a copied token: off
 * the focused element's computed border and `box-shadow`, with the surfaces off the computed
 * backgrounds and the `:root` custom properties. Every colour goes through a 1×1 canvas so the browser
 * itself resolves whatever syntax it is written in (oklch, color-mix, an alpha) and composites it over
 * the surface beneath: a half-alpha line is exactly the defect, and only compositing sees it.
 */

// WCAG 1.4.11: a focus indicator needs 3:1 against the colours adjacent to it.
export const RING_MIN_CONTRAST = 3;

// The surfaces a line can sit on, read from `:root` so a token change moves the check with it.
export const RING_SURFACE_TOKENS = [
  '--background',
  '--card',
  '--popover',
  '--muted',
  '--secondary',
  '--accent',
  '--input',
  '--sidebar',
  '--sidebar-hover',
  '--brand-subtle',
] as const;

export interface RingReport {
  line: string;
  // None where the line stands alone (a segmented control's option).
  glow: string | null;
  contrasts: { surface: string; ratio: number }[];
}

/*
 * The focused element's line against its own backdrop (every ancestor's background composited over
 * white, the surface around the element) and against each token surface. Throws, rather than reporting
 * a number, when the line or the glow is missing or a colour will not parse — a silent fallback there
 * would measure black and pass.
 */
export async function measureRing(
  target: Locator,
  { glow: wantsGlow = true } = {},
): Promise<RingReport> {
  // The ring transitions in (`transition-[border-color,box-shadow]`); measured mid-way it is a
  // fraction of its alpha, so wait for the element's running transitions to settle first.
  await target.evaluate((element) =>
    Promise.all(element.getAnimations().map((animation) => animation.finished)),
  );
  return target.evaluate(
    (element, { tokens, wantsGlow }) => {
      const SENTINEL = '#010203';
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('no 2d canvas');

      // Paints white, then each layer in order, and returns the pixel that results.
      const paint = (layers: string[]): [number, number, number] => {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, 1, 1);
        layers.forEach((layer) => {
          context.fillStyle = SENTINEL;
          context.fillStyle = layer;
          if (context.fillStyle === SENTINEL) throw new Error(`unparseable colour: ${layer}`);
          context.fillRect(0, 0, 1, 1);
        });
        const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
        return [r, g, b];
      };
      const luminance = ([r, g, b]: [number, number, number]) => {
        const linear = (channel: number) => {
          const c = channel / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
      };
      const contrast = (a: [number, number, number], b: [number, number, number]) => {
        const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
          number,
          number,
        ];
        return (light + 0.05) / (dark + 0.05);
      };

      // Splits a computed box-shadow list on its top-level commas (colours carry commas of their own).
      const shadows: string[] = [];
      let depth = 0;
      let current = '';
      for (const char of getComputedStyle(element).boxShadow) {
        if (char === '(') depth += 1;
        if (char === ')') depth -= 1;
        if (char === ',' && depth === 0) {
          shadows.push(current.trim());
          current = '';
        } else current += char;
      }
      shadows.push(current.trim());
      // A mark is a shadow with no offset and no blur, only a spread.
      const marks = shadows
        .map((shadow) => {
          const lengths = [...shadow.matchAll(/(-?[\d.]+)px/g)].map((match) => Number(match[1]));
          const colour = shadow
            .replace(/-?[\d.]+px/g, '')
            .replace(/\binset\b/, '')
            .trim();
          return { lengths, colour };
        })
        .filter(
          ({ lengths }) =>
            lengths.length === 4 &&
            lengths[0] === 0 &&
            lengths[1] === 0 &&
            lengths[2] === 0 &&
            (lengths[3] ?? 0) > 0,
        );
      const style = getComputedStyle(element);
      const spread = ({ lengths }: { lengths: number[] }) => lengths[3] ?? 0;
      const glow = marks.find((mark) => spread(mark) > 1);
      if (!glow && wantsGlow) throw new Error(`no glow on the focused element: ${style.boxShadow}`);
      const thin = marks.find((mark) => spread(mark) === 1);
      const bordered = style.borderTopStyle !== 'none' && parseFloat(style.borderTopWidth) > 0;
      const line = thin?.colour ?? (bordered ? style.borderTopColor : null);
      if (!line) throw new Error(`no line on the focused element: ${style.boxShadow}`);

      const backdrop: string[] = [];
      for (let node = element.parentElement; node; node = node.parentElement) {
        backdrop.unshift(getComputedStyle(node).backgroundColor);
      }
      const root = getComputedStyle(document.documentElement);
      const surfaces: [string, string[]][] = [
        ['backdrop', backdrop],
        ...tokens.map((token): [string, string[]] => [
          token,
          [root.getPropertyValue(token).trim()],
        ]),
      ];

      return {
        line,
        glow: glow?.colour ?? null,
        contrasts: surfaces.map(([surface, layers]) => ({
          surface,
          ratio: Number(contrast(paint(layers), paint([...layers, line])).toFixed(2)),
        })),
      };
    },
    { tokens: RING_SURFACE_TOKENS as readonly string[], wantsGlow },
  );
}

// Asserts every measured contrast clears 3:1, naming the surfaces that do not.
export function expectRingContrast(report: RingReport) {
  const failing = report.contrasts.filter(({ ratio }) => ratio < RING_MIN_CONTRAST);
  expect(failing, `focus line ${report.line} below ${RING_MIN_CONTRAST}:1`).toEqual([]);
  // The token list really was measured, not skipped.
  expect(report.contrasts).toHaveLength(RING_SURFACE_TOKENS.length + 1);
}

/*
 * That keyboard focus on `target` shows, and shows as focus: none of the marks at rest or hovered, both
 * once focused, the line at 3:1. `on` is where the marks are drawn when that is not the control itself.
 */
export async function expectVisibleFocus(page: Page, target: Locator, on: Locator = target) {
  await target.scrollIntoViewIfNeeded();
  await target.hover();
  await expect(measureRing(on), 'no focus mark while hovered').rejects.toThrow(/no glow/);
  await page.mouse.move(0, 0);
  // A key press first, so the focus that follows counts as a keyboard one (:focus-visible).
  await page.keyboard.press('Shift');
  await target.focus();
  expect(await target.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  expectRingContrast(await measureRing(on));
}

/*
 * The same for an option of a segmented control, whose focus is a line on its own border and nothing
 * else, so nothing reaches the option beside it.
 */
export async function expectVisibleFocusLine(page: Page, target: Locator) {
  const border = () => target.evaluate((element) => getComputedStyle(element).borderTopColor);
  await target.scrollIntoViewIfNeeded();
  await target.hover();
  expect(await border(), 'no focus line while hovered').toBe('rgba(0, 0, 0, 0)');
  await page.mouse.move(0, 0);
  await page.keyboard.press('Shift');
  await target.focus();
  expect(await target.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  const report = await measureRing(target, { glow: false });
  expectRingContrast(report);
  expect(report.glow).toBeNull();
}

// Presses Tab until `target` holds focus, so the focus is a KEYBOARD one (:focus-visible applies).
export async function tabTo(page: Page, target: Locator, maxStops = 60) {
  for (let stop = 0; stop < maxStops; stop += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`not reached within ${maxStops} tab stops`);
}

/*
 * An icon button's keyboard cue is the focus-bump on its icon, and it is NOT its hover cue: focused,
 * the icon plays `focus-bump` and the button does not grow; hovered, the button grows (`scale`, which
 * Tailwind v4's `scale-*` sets instead of `transform`) and the icon does not bump. `control` must be
 * reachable by Tab from wherever focus is now.
 */
export async function expectFocusCueDiffersFromHover(page: Page, control: Locator, icon: Locator) {
  const state = async () => ({
    scale: await control.evaluate((element) => getComputedStyle(element).scale),
    animation: await icon.evaluate((element) => getComputedStyle(element).animationName),
  });

  await tabTo(page, control);
  expect(await control.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  const focused = await state();
  expect(focused.animation).toBe('focus-bump');
  // Unscaled: `none`, or `1` where the control carries an explicit `scale-100` (the clear ✕ does).
  expect(['none', '1']).toContain(focused.scale);

  await page.keyboard.press('Tab');
  await control.hover();
  await expect.poll(async () => (await state()).scale).toBe('1.1');
  const hovered = await state();
  expect(hovered.animation).toBe('none');
  expect(focused).not.toEqual(hovered);
}
