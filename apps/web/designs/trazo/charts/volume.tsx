import { Hatch } from '@/designs/trazo/charts/patterns';

// How a volume is drawn: `ink` checked, `pencil` worked out, `plain` with nothing on record.
export type VolumeVoice = 'ink' | 'pencil' | 'plain';

interface VolumeShapeProps {
  // Where its front stands: the left edge, and the ground under it.
  x: number;
  ground: number;
  front: number;
  height: number;
  depth: number;
  voice: VolumeVoice;
  // The id of the pencil hatch its side is shaded with, when it is in pencil.
  hatchId: string;
}

export const riseOf = (depth: number) => Math.round(depth * 0.7);

/*
 * One volume on the ground, seen from the front with its top and right side showing. Under it, the
 * pencil outline it rises inside of: it shows only while the drawing is being made.
 */
export function VolumeShape({ x, ground, front, height, depth, voice, hatchId }: VolumeShapeProps) {
  const rise = riseOf(depth);
  const right = x + front;
  const top = ground - height;
  const lid = `M${x} ${top}l${depth} ${-rise}h${front}l${-depth} ${rise}z`;
  const side = `M${right} ${top}l${depth} ${-rise}V${ground - rise}L${right} ${ground}z`;
  const face = `M${x} ${top}h${front}V${ground}H${x}z`;
  return (
    <g className="tz-volume" data-voice={voice}>
      <path className="tz-volume-trace" d={`${face}${lid}${side}`} />
      <g className="tz-volume-body">
        <path className="tz-volume-side" d={side} />
        {voice === 'pencil' && <path d={side} style={{ fill: `url(#${hatchId})` }} />}
        <path className="tz-volume-lid" d={lid} />
        <path className="tz-volume-face" d={face} />
      </g>
    </g>
  );
}

interface PitShapeProps {
  x: number;
  ground: number;
  front: number;
  height: number;
  hatchId: string;
}

// What is owed, dug under the ground line and shaded with the red pencil.
export function PitShape({ x, ground, front, height, hatchId }: PitShapeProps) {
  return (
    <g className="tz-pit">
      <path className="tz-pit-hole" d={`M${x} ${ground}h${front}v${height}h${-front}z`} />
      <path
        className="tz-pit-face"
        d={`M${x} ${ground}v${height}h${front}V${ground}`}
        fill={`url(#${hatchId})`}
      />
    </g>
  );
}

// Half the thickest outline, so none is cut at the edge of the drawing.
const EDGE = 2;

interface VolumeProps {
  id: string;
  voice: VolumeVoice;
  front: number;
  height: number;
  depth: number;
}

export function Volume({ id, voice, front, height, depth }: VolumeProps) {
  const width = front + depth + EDGE * 2;
  const ground = height + riseOf(depth) + EDGE;
  return (
    <svg aria-hidden width={width} height={ground} viewBox={`0 0 ${width} ${ground}`}>
      <defs>
        <Hatch id={id} tone="pencil" />
      </defs>
      <VolumeShape
        x={EDGE}
        ground={ground}
        front={front}
        height={height}
        depth={depth}
        voice={voice}
        hatchId={id}
      />
    </svg>
  );
}

interface PitProps {
  id: string;
  front: number;
  height: number;
}

export function Pit({ id, front, height }: PitProps) {
  const width = front + EDGE * 2;
  return (
    <svg aria-hidden width={width} height={height + EDGE} viewBox={`0 0 ${width} ${height + EDGE}`}>
      <defs>
        <Hatch id={id} tone="red" />
      </defs>
      <PitShape x={EDGE} ground={0} front={front} height={height} hatchId={id} />
    </svg>
  );
}
