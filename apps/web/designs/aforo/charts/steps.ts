/*
 * A level holds from halfway after the point before it to halfway before the next one, so its line is a
 * stair. At the ends, and either side of a gap in the dates, it holds for `half`.
 */
export function stepBounds(
  xs: number[],
  runs: [number, number][],
  half: number,
): [number, number][] {
  const bounds: [number, number][] = xs.map((x) => [x - half, x + half]);
  for (const [start, end] of runs) {
    for (let index = start; index < end; index += 1) {
      const middle = (xs[index]! + xs[index + 1]!) / 2;
      bounds[index]![1] = middle;
      bounds[index + 1]![0] = middle;
    }
  }
  return bounds;
}

// The treads of the points `isDrawn` keeps, with the risers between the points of a run when asked for.
export function stepPath(
  bounds: [number, number][],
  ys: number[],
  runs: [number, number][],
  isDrawn: (index: number) => boolean,
  hasRisers: boolean,
): string {
  return runs
    .flatMap(([start, end]) =>
      Array.from({ length: end - start + 1 }, (_, offset) => {
        const index = start + offset;
        const [from, to] = bounds[index]!;
        const y = ys[index]!.toFixed(1);
        const riser =
          hasRisers && index > start ? `M${from.toFixed(1)} ${ys[index - 1]!.toFixed(1)}V${y}` : '';
        return riser + (isDrawn(index) ? `M${from.toFixed(1)} ${y}H${to.toFixed(1)}` : '');
      }),
    )
    .join('');
}
