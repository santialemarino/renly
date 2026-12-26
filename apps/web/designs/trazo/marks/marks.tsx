/*
 * The two marks of the system. A tick is something compared with the real balance, and always has its date
 * beside it; the waves are something Renly worked out. Drawn, not typed: the font's subset has neither.
 */

export function Tick() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="tz-mark">
      <path d="M2 9l4 4.5L14 3" pathLength={1} />
    </svg>
  );
}

export function Approx() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="tz-mark tz-mark-pen">
      <path d="M2 7.2C4 4.6 6 4.6 8 6.200S12 7.800 14 5.200" />
      <path d="M2 11.800C4 9.200 6 9.200 8 10.800S12 12.400 14 9.800" />
    </svg>
  );
}
