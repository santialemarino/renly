// Chart configuration constants.
// All visual properties for Recharts-based charts live here so they can be
// tweaked in one place and verified instantly via hot-reload.

// --- Colors ---

/*
 * Every colour here is a token from the UI token file (`packages/ui/src/styles/index.css`). Recharts
 * passes these straight to SVG `fill` / `stroke` / `stop-color` and to the legend's swatch style, where
 * a CSS variable resolves like any colour.
 */
export const CHART_COLOR_PRIMARY = 'var(--chart-primary)';
/*
 * The second series where two of them are the SAME measure at two scopes — a total and a part of it,
 * like a pot's value and one member's share. Deliberately the same hue several steps lighter rather
 * than a different one: a part-of-whole pair reads as related, and separating them by lightness is
 * also the most colour-vision-robust axis there is (measured: deuteranopia ΔE 25.9, normal 28.5,
 * against a target of 8). Two genuinely independent categories should not use this pair.
 */
export const CHART_COLOR_SECONDARY = 'var(--chart-secondary)';
/*
 * Gain / loss marks are the status tokens' chart steps (`--chart-gain` / `--chart-loss`), so a status hue
 * is written in one place.
 */
export const CHART_COLOR_POSITIVE = 'var(--chart-gain)';
/*
 * A second asset segment that belongs WITH cash rather than beside it — money owed to you is money on
 * its way to your account, not a holding. Same hue at the far (dark) end of the scale, for the reason
 * CHART_COLOR_SECONDARY gives: relatedness reads, and lightness is the colour-vision-robust axis. No
 * step lighter than the gain colour clears the 3:1 a chart mark needs on white.
 *
 * It is deliberately NOT CHART_COLOR_SECONDARY, which has the same value as
 * DONUT_COLORS[3] — a donut with four investment categories would have drawn two different things in
 * exactly the same colour, and identity is never colour alone.
 */
export const CHART_COLOR_POSITIVE_SOFT = 'var(--chart-gain-soft)';
export const CHART_COLOR_NEGATIVE = 'var(--chart-loss)';

// --- Layout ---

export const CHART_HEIGHT = 300;
export const CHART_MARGIN = { top: 4, right: 4, bottom: 0, left: 4 } as const;

// --- Axis ---

export const AXIS_TICK_MARGIN = 8;
export const AXIS_FONT_SIZE = 12;
export const AXIS_TICK_LINE = false;
export const AXIS_LINE = false;
/*
 * Sized by Recharts to the longest tick label, not fixed. A fixed 50px fit the English compact labels
 * ("-45B") and cut the Spanish ones ("-45 mil M", 51px) off at the chart's left edge — the leading
 * sign and digit of a negative figure gone, reading as a different value.
 */
export const Y_AXIS_WIDTH = 'auto';

// --- Grid ---

export const GRID_VERTICAL = false;
export const GRID_STROKE_DASHARRAY = '3 3';

// --- Area / Line ---

export const AREA_STROKE_WIDTH = 2;
export const AREA_CURVE_TYPE = 'monotone' as const;
export const AREA_FILL_GRADIENT_ID = 'fillValue';
export const AREA_GRADIENT_START_OPACITY = 0.3;
export const AREA_GRADIENT_END_OPACITY = 0.05;
export const AREA_GRADIENT_START_OFFSET = '5%';
export const AREA_GRADIENT_END_OFFSET = '95%';

// Point markers. Needed wherever a series may legitimately have GAPS: a lone valued point between two
// unknowns draws no line segment at all, so without a dot it is simply invisible.
export const POINT_DOT_RADIUS = 4;
export const POINT_DOT_RADIUS_ACTIVE = 6;

// --- Legend ---

export const LEGEND_FONT_SIZE = 12;
/*
 * Stated rather than measured. An unsized recharts <Legend> is laid out first and measured after, so
 * the plot area above it reflows once the legend's real height is known — a layout shift on every
 * chart that has one. Naming the height reserves the space up front instead.
 */
export const LEGEND_HEIGHT = 28;

// --- Tooltip ---

export const TOOLTIP_BG = 'var(--color-foreground)';
export const TOOLTIP_TEXT = 'var(--color-background)';
export const TOOLTIP_BORDER_RADIUS = '6px';
export const TOOLTIP_FONT_SIZE = '12px';
export const TOOLTIP_BORDER = 'none';
export const TOOLTIP_CURSOR_STROKE_WIDTH = 1;

// --- Donut / Pie ---

export const DONUT_HEIGHT = 280;
export const DONUT_INNER_RADIUS = 70;
export const DONUT_OUTER_RADIUS = 110;
export const DONUT_PADDING_ANGLE = 2;
export const DONUT_STROKE_WIDTH = 0;

// Palette for donut slices — ordered to give good contrast between adjacent slices.
export const DONUT_COLORS = [
  'var(--chart-slice-1)',
  'var(--chart-slice-2)',
  'var(--chart-slice-3)',
  'var(--chart-slice-4)',
  'var(--chart-slice-5)',
  'var(--chart-slice-6)',
  'var(--chart-slice-7)',
  'var(--chart-slice-8)',
  'var(--chart-slice-9)',
] as const;

// --- Animation ---

export const CHART_ANIMATION_DURATION = 800;
export const CHART_ANIMATION_EASING = 'ease-in-out' as const;
export const TOOLTIP_ANIMATION_DURATION = 150;
