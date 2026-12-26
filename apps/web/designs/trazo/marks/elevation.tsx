/*
 * An elevation, as an architect draws one: volumes on a ground line, the checked ones in ink and the others
 * still in pencil, their lines running past the corners. Decoration, so it stands for no figure.
 */
interface Volume {
  x: number;
  width: number;
  height: number;
  isInk: boolean;
}

const GROUND = 300;
const DEPTH_X = 34;
const DEPTH_Y = 24;
const OVERRUN = 9;

const VOLUMES: Volume[] = [
  { x: 40, width: 74, height: 62, isInk: true },
  { x: 168, width: 74, height: 40, isInk: false },
  { x: 296, width: 74, height: 118, isInk: true },
  { x: 424, width: 74, height: 78, isInk: false },
  { x: 552, width: 74, height: 176, isInk: true },
  { x: 680, width: 74, height: 262, isInk: true },
];

function InkVolume({ x, width, height }: Volume) {
  const top = GROUND - height;
  return (
    <>
      <path
        className="tz-face"
        pathLength={1}
        d={`M${x} ${top}l${DEPTH_X} ${-DEPTH_Y}h${width}l${-DEPTH_X} ${DEPTH_Y}zM${x} ${top}h${width}V${GROUND}H${x}z`}
      />
      <path
        className="tz-side"
        d={`M${x + width} ${top}l${DEPTH_X} ${-DEPTH_Y}V${GROUND - DEPTH_Y}L${x + width} ${GROUND}z`}
      />
    </>
  );
}

function PencilVolume({ x, width, height }: Volume) {
  const top = GROUND - height;
  const right = x + width;
  const lines = [
    `M${x - OVERRUN} ${top}H${right + OVERRUN}`,
    `M${x} ${top - OVERRUN}V${GROUND + OVERRUN}`,
    `M${right} ${top - OVERRUN}V${GROUND + OVERRUN}`,
    `M${x - 6} ${top + 4}l${DEPTH_X + 12} ${-DEPTH_Y - 8}`,
    `M${right - 6} ${top + 4}l${DEPTH_X + 12} ${-DEPTH_Y - 8}`,
    `M${x + DEPTH_X - OVERRUN} ${top - DEPTH_Y}H${right + DEPTH_X + OVERRUN}`,
    `M${right + DEPTH_X} ${top - DEPTH_Y - OVERRUN}V${GROUND - DEPTH_Y + 4}`,
  ];
  return (
    <>
      <path
        fill="url(#tz-hatch)"
        d={`M${right} ${top}l${DEPTH_X} ${-DEPTH_Y}V${GROUND - DEPTH_Y}L${right} ${GROUND}z`}
      />
      {lines.map((d) => (
        <path key={d} className="tz-pencil-line" pathLength={1} d={d} />
      ))}
    </>
  );
}

export function Elevation() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 800 322"
      preserveAspectRatio="xMaxYMax meet"
      className="tz-elevation"
    >
      <defs>
        <pattern
          id="tz-hatch"
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <path d="M0 0V6" className="tz-hatch-line" />
        </pattern>
      </defs>
      {VOLUMES.map((volume, index) => (
        <g key={volume.x} style={{ '--tz-step': index } as React.CSSProperties}>
          {volume.isInk ? <InkVolume {...volume} /> : <PencilVolume {...volume} />}
        </g>
      ))}
      <rect x="-2000" y={GROUND} width="4800" height="16" fill="url(#tz-hatch)" />
      <path className="tz-ground-line" d={`M-2000 ${GROUND}H2800`} />
    </svg>
  );
}
