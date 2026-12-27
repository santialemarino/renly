/*
 * Where a value goes on the staff, in pixels from its top. Nothing here makes up a figure: it only places
 * the ones the API sent.
 *
 * The staff starts at its zero and what is owed hangs under it. A debt too small to see is enlarged by a
 * whole factor, which whoever draws it must write beside it.
 */
export interface StaffScale {
  height: number;
  // The pixel of the zero.
  zero: number;
  // Pixels per unit of money above the zero; 0 when there is nothing to measure.
  unit: number;
  // How many times larger the side under the zero is drawn.
  factor: number;
}

const FACTORS = [100, 50, 20, 10, 5, 2, 1];
// What a debt drawn to scale leaves free under it.
const END_ROOM = 12;
// What the labels beside a debt need past the deepest it is enlarged to.
const LABEL_ROOM = 44;

interface StaffScaleInput {
  height: number;
  // Kept free above the highest value.
  top: number;
  // The highest value over the zero, and the least room its side takes.
  above: number;
  minAbove?: number;
  // What hangs under the zero, as a positive amount, and the least room its side takes.
  owed: number;
  minBelow: number;
}

export function staffScale({
  height,
  top,
  above,
  minAbove = 0,
  owed,
  minBelow,
}: StaffScaleInput): StaffScale {
  const room = height - top;
  if (above <= 0 && owed <= 0) return { height, zero: height - minBelow, unit: 0, factor: 1 };

  if (above > 0) {
    const unit = (room - minBelow) / above;
    const deepest = minBelow - LABEL_ROOM;
    if (owed * unit <= deepest) {
      const factor = owed > 0 ? FACTORS.find((times) => owed * unit * times <= deepest)! : 1;
      return { height, zero: height - minBelow, unit, factor };
    }
  }

  // The debt is large enough to be drawn to the same scale as everything else.
  const shared = (room - END_ROOM) / (above + owed);
  const over = Math.max(minAbove, Math.min(above * shared, room - minBelow));
  const unit = Math.min(above > 0 ? over / above : Infinity, (room - over - END_ROOM) / owed);
  return { height, zero: top + over, unit, factor: 1 };
}

export const staffY = ({ zero, unit, factor }: StaffScale, value: number) =>
  zero - value * unit * (value < 0 ? factor : 1);

// What keeps a debt off the line of the zero, and the least of it that can be seen.
const ZERO_GAP = 1.5;
const LEAST_OWED = 4;

/*
 * The bar of what is owed, from its top to its foot. Drawn at the least that can be seen it follows no
 * factor, so none may be written beside it.
 */
export function owedBar({ zero, unit, factor }: StaffScale, owed: number) {
  const drawn = owed * unit * factor - ZERO_GAP;
  return {
    top: zero + ZERO_GAP,
    height: Math.max(LEAST_OWED, drawn),
    isLeast: drawn < LEAST_OWED,
  };
}

// The next round step, 1, 2 or 5 times a power of ten, that is not under `least`.
export function niceStep(least: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(least));
  return [1, 2, 5, 10].map((nice) => nice * magnitude).find((nice) => nice >= least * 0.999)!;
}

// What the numbers on a scale count in, so they stay short: units, thousands or millions.
export function baseOf(largest: number): 1 | 1e3 | 1e6 {
  if (largest >= 2e6) return 1e6;
  return largest >= 2e3 ? 1e3 : 1;
}

// The least height of one division, and the least a number needs.
const LEAST_DIVISION = 4;
const NUMBER_ROOM = 34;
// The staff's own width in its drawing's units.
export const STAFF_WIDTH = 100;

export interface StaffMarks {
  // The part up to the level, the part over it, and the ticks under the zero.
  reached: string;
  beyond: string;
  under: string;
  numbers: { value: number; y: number }[];
}

const box = (width: number, from: number, to: number) =>
  `M0 ${from.toFixed(1)}h${width}V${to.toFixed(1)}h${-width}z`;

/*
 * The pattern of a surveyor's staff: ten divisions between two numbers, an E over the first five and plain
 * ticks over the rest. `level` splits it, so the part over the level reads quieter.
 */
export function staffMarks(scale: StaffScale, level: number): StaffMarks {
  const { height, zero, unit, factor } = scale;
  if (unit === 0) return { reached: '', beyond: '', under: '', numbers: [] };

  const step = niceStep(LEAST_DIVISION / unit);
  const split = Math.min(zero, staffY(scale, level));
  const numbers: StaffMarks['numbers'] = [];
  let reached = '';
  let beyond = '';
  const add = (width: number, from: number, to: number) => {
    const top = Math.max(0, from);
    if (to <= top) return;
    const cut = Math.max(top, Math.min(to, split));
    if (to > cut) reached += box(width, cut, to);
    if (cut > top) beyond += box(width, top, cut);
  };

  const every = step * 10 * unit < NUMBER_ROOM ? 20 : 10;
  for (let index = 0; staffY(scale, index * step) > 0; index += 1) {
    const place = index % 10;
    const bottom = staffY(scale, index * step);
    const top = staffY(scale, (index + 1) * step);
    if (place < 5) add(place % 2 === 0 ? 30 : 8, top, bottom);
    else if (place > 5) add(15, bottom - 1.2, bottom);
    if (place === 0 && index > 0) {
      add(STAFF_WIDTH, bottom - 1.2, bottom);
      if (index % every === 0) numbers.push({ value: index * step, y: bottom });
    }
  }

  let under = '';
  const deep = niceStep(6 / (unit * factor));
  for (let index = 1; zero + index * deep * unit * factor < height - 3; index += 1) {
    const y = zero + index * deep * unit * factor;
    under += box(index % 5 === 0 ? 30 : 15, y - 0.6, y + 0.6);
  }
  return { reached, beyond, under, numbers };
}

export interface PlacedPart {
  top: number;
  bottom: number;
  // Drawn taller than it is, or it could not be seen.
  isEnlarged: boolean;
}

const LEAST_PART = 7;

/*
 * What is owned, stacked over the zero in the order given. `covered` is how much of it only makes up for
 * what is owed: that part sits under the zero, where the debt is drawn, so the stack ends at the net level.
 */
export function stackParts(scale: StaffScale, values: number[], covered: number): PlacedPart[] {
  let from = -covered;
  const heights = values.map((value) => {
    const to = from + value;
    const seen = Math.max(0, to) - Math.max(0, from);
    from = to;
    return seen * scale.unit;
  });
  const isEnlarged = heights.map((height) => height < LEAST_PART);
  const largest = heights.indexOf(Math.max(...heights));
  const drawn = heights.map((height) => Math.max(LEAST_PART, height));
  const extra = heights.reduce((sum, height, index) => sum + drawn[index]! - height, 0);
  if (largest >= 0) drawn[largest] = Math.max(LEAST_PART, drawn[largest]! - extra);

  let bottom = scale.zero;
  return drawn.map((height, index) => {
    const part = { top: bottom - height, bottom, isEnlarged: isEnlarged[index]! };
    bottom -= height;
    return part;
  });
}

/*
 * Labels beside what they name, top to bottom, moved just enough that none touches the next and all stay
 * between `from` and `to`. Returns the top of each.
 */
export function placeLabels(
  labels: { center: number; height: number }[],
  from: number,
  to: number,
  gap: number,
): number[] {
  const tops: number[] = [];
  let next = from;
  for (const { center, height } of labels) {
    const top = Math.max(next, center - height / 2);
    tops.push(top);
    next = top + height + gap;
  }
  let limit = to;
  for (let index = labels.length - 1; index >= 0; index -= 1) {
    tops[index] = Math.min(tops[index]!, limit - labels[index]!.height);
    limit = tops[index]! - gap;
  }
  return tops;
}

export interface LyingMark {
  value: number;
  // 0 to 100, along the scale.
  at: number;
  size: 'minor' | 'middle' | 'major';
}

// A staff laid on its side: plain ticks, about `count` of them, the round ones taller.
export function lyingMarks(start: number, end: number, count = 40): LyingMark[] {
  if (!(end > start)) return [];
  const step = niceStep((end - start) / count);
  const marks: LyingMark[] = [];
  for (let index = Math.ceil(start / step - 1e-9); index * step <= end * (1 + 1e-9); index += 1) {
    marks.push({
      // Never a minus on the zero.
      value: index * step || 0,
      at: ((index * step - start) / (end - start)) * 100 || 0,
      size: index % 10 === 0 ? 'major' : index % 5 === 0 ? 'middle' : 'minor',
    });
  }
  return marks;
}
