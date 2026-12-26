import { Hatch } from '@/designs/trazo/charts/patterns';

// How a volume is drawn: `ink` checked, `pencil` worked out, `plain` with nothing on record.
export type VolumeVoice = 'ink' | 'pencil' | 'plain';

interface VolumeProps {
  id: string;
  voice: VolumeVoice;
  front: number;
  height: number;
  depth: number;
}

// How far a pencil line runs past its corner, and the room that needs around the volume.
const OVERRUN = 7;
export const VOLUME_ROOM = 9;

/*
 * One volume on the ground, seen from the front with its top and right side showing. The height is the
 * figure, to the same scale as the others; the top is always there, so the smallest still shows.
 */
export function Volume({ id, voice, front, height, depth }: VolumeProps) {
  const rise = Math.round(depth * 0.7);
  const left = VOLUME_ROOM;
  const right = left + front;
  const top = VOLUME_ROOM + rise;
  const ground = top + height;
  const lid = `M${left} ${top}l${depth} ${-rise}h${front}l${-depth} ${rise}z`;
  const side = `M${right} ${top}l${depth} ${-rise}V${ground - rise}L${right} ${ground}z`;
  const face = `M${left} ${top}h${front}V${ground}H${left}z`;

  return (
    <svg
      aria-hidden
      className="tz-volume"
      data-voice={voice}
      width={left + front + depth + VOLUME_ROOM}
      height={ground}
      viewBox={`0 0 ${left + front + depth + VOLUME_ROOM} ${ground}`}
    >
      {voice === 'pencil' && (
        <defs>
          <Hatch id={id} tone="pencil" />
        </defs>
      )}
      <path className="tz-volume-face" d={face} />
      <path className="tz-volume-lid" d={lid} />
      <path
        className="tz-volume-side"
        d={side}
        style={voice === 'pencil' ? { fill: `url(#${id})` } : undefined}
      />
      {voice === 'pencil' && (
        <path
          className="tz-volume-overrun"
          d={`M${left - OVERRUN} ${top}h${front + OVERRUN * 2}M${left} ${top - OVERRUN}V${ground}M${right} ${top - OVERRUN}V${ground}M${left + depth - OVERRUN} ${top - rise}h${front + OVERRUN * 2}`}
        />
      )}
    </svg>
  );
}

interface PitProps {
  id: string;
  front: number;
  height: number;
}

// What is owed, dug under the ground line to the same scale.
export function Pit({ id, front, height }: PitProps) {
  return (
    <svg
      aria-hidden
      className="tz-pit"
      width={front + VOLUME_ROOM * 2}
      height={height + 2}
      viewBox={`0 0 ${front + VOLUME_ROOM * 2} ${height + 2}`}
    >
      <defs>
        <Hatch id={id} tone="red" />
      </defs>
      <path
        d={`M${VOLUME_ROOM} 0V${height}h${front}V0`}
        fill={`url(#${id})`}
        className="tz-pit-face"
      />
    </svg>
  );
}
