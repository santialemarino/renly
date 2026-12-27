// The least share of its track a bar takes, in percent, so it can be seen on a phone.
const LEAST_BAR = 1;

export interface Bar {
  // Both in percent of the track.
  left: number;
  width: number;
  // Drawn longer than it is; whoever draws it says so beside it.
  isEnlarged: boolean;
}

// A bar along a track, from one point of it to another. Nothing to show stays nothing.
export function barOf(from: number, to: number): Bar {
  const width = to - from;
  if (width <= 0) return { left: from, width: 0, isEnlarged: false };
  if (width >= LEAST_BAR) return { left: from, width, isEnlarged: false };
  return { left: Math.min(from, 100 - LEAST_BAR), width: LEAST_BAR, isEnlarged: true };
}
