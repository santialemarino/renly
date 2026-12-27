import { baseOf, staffMarks, staffY, type StaffScale } from '@/designs/aforo/staff/scale';
import type { WindowMarks } from '@/designs/aforo/staff/window';

type Format = (value: number) => string;

/*
 * The numbers as they are printed on a staff, and what they count in: `base` has to be named beside them.
 * It is 1 when they are whole amounts, or when none is printed.
 */
export interface StaffNumbers {
  base: number;
  numbers: { value: number; y: number; text: string }[];
}

// How close a line may come to the middle of a number.
export const NUMBER_CLEAR = 17;
// What fits across the staff of the net worth, and across the one a balance is read on.
const LONGEST = 6;
const LONGEST_IN_WINDOW = 8;

function printed(
  numbers: { value: number; y: number }[],
  base: number,
  format: Format,
  longest: number,
): StaffNumbers {
  const texts = numbers
    .map(({ value, y }) => ({ value, y, text: format(value / base) }))
    .filter(({ text }) => text.length <= longest);
  return { base: texts.length > 0 ? base : 1, numbers: texts };
}

// `crossings` are the pixels where another line crosses the staff: a number under one would be cut.
export function staffNumbers(
  scale: StaffScale,
  level: number,
  format: Format,
  crossings: number[] = [],
): StaffNumbers {
  const { numbers } = staffMarks(scale, level);
  const lines = [staffY(scale, level), ...crossings];
  const clear = numbers.filter(({ y }) => {
    const middle = y - 13;
    return middle >= 10 && lines.every((line) => Math.abs(line - middle) > NUMBER_CLEAR);
  });
  return printed(clear, baseOf(numbers.at(-1)?.value ?? 0), format, LONGEST);
}

export const windowNumbers = ({ numbers, base }: WindowMarks, format: Format): StaffNumbers =>
  printed(numbers, base, format, LONGEST_IN_WINDOW);
