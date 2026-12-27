import { baseOf, niceStep } from '@/designs/aforo/staff/scale';

/*
 * A length of staff around two readings, wherever they are on it: the reconcile moment looks at a balance
 * from close, so its zero is usually off the picture.
 */
export interface StaffWindow {
  height: number;
  // The value at the foot, and the pixels per unit of money.
  from: number;
  unit: number;
}

// The two readings stand this share of the height apart, so the gap reads whatever its size.
const GAP_SHARE = 0.34;
// With both the same, the window takes this share of the balance.
const SAME_SHARE = 0.05;
const LEAST_DIVISION = 4;

export function staffWindow(height: number, one: number, other: number): StaffWindow {
  const gap = Math.abs(one - other) || Math.max(1, Math.abs(one) * SAME_SHARE);
  const unit = (height * GAP_SHARE) / gap;
  return { height, from: (one + other) / 2 - height / 2 / unit, unit };
}

export const windowY = ({ height, from, unit }: StaffWindow, value: number) =>
  height - (value - from) * unit;

const box = (width: number, y: number, height: number) =>
  `M0 ${y.toFixed(1)}h${width}v${height.toFixed(1)}h${-width}z`;

export interface WindowMarks {
  // The pattern over the zero, and the plain ticks under it.
  over: string;
  under: string;
  numbers: { value: number; y: number }[];
  base: number;
}

export function windowMarks(view: StaffWindow, isClear: (y: number) => boolean): WindowMarks {
  const { height, from, unit } = view;
  const step = niceStep(LEAST_DIVISION / unit);
  const to = from + height / unit;
  const numbers: WindowMarks['numbers'] = [];
  let over = '';
  let under = '';
  for (let index = Math.floor(from / step); index * step <= to; index += 1) {
    const y = windowY(view, index * step);
    const place = ((index % 10) + 10) % 10;
    if (index < 0) under += box(place === 0 ? 100 : place === 5 ? 30 : 15, y - 0.6, 1.2);
    else if (place < 5) over += box(place % 2 === 0 ? 30 : 8, y - step * unit, step * unit);
    else if (place > 5) over += box(15, y - 1.2, 1.2);
    if (place !== 0) continue;
    if (index > 0) over += box(100, y - 1.2, 1.2);
    if (index !== 0 && y > 28 && y < height && isClear(y - 13)) {
      numbers.push({ value: index * step, y });
    }
  }
  const largest = baseOf(Math.max(Math.abs(from), Math.abs(to)));
  // Counted in thousands or millions only while that still tells two neighbours apart.
  const base = [1e6, 1e3].find((nice) => nice <= largest && step * 10 >= nice / 10) ?? 1;
  return { over, under, numbers, base };
}
