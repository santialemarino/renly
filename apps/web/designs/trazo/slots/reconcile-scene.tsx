import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

import { useFormatters } from '@/lib/i18n/formatters';

const HEIGHT = 196;
const LEFT = 5;
const BASE = HEIGHT - 28;
const MIDDLE = 84;
// How far apart the two levels stand, whatever the difference: room for the three figures beside them.
const STEP = 80;
// A figure of the type size used here, per character, and what stands between the line and the figures.
const CHARACTER = 8.8;
const GAP = 34;

interface ReconcileSceneProps {
  // Written out already, as they are read everywhere else.
  before: string;
  after: string;
  // Null when both match.
  difference: string | null;
  isUp: boolean;
  asOf: string;
}

/*
 * The line from what Renly had worked out to what there is, with the difference measured beside it. A
 * drawing of the same three figures the list under it has, so it is hidden from a screen reader.
 */
export function ReconcileScene({ before, after, difference, isUp, asOf }: ReconcileSceneProps) {
  const t = useTranslations('designPreview.trazo.moment');
  const fmt = useFormatters();
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const size = new ResizeObserver(measure);
    size.observe(element);
    return () => size.disconnect();
  }, []);

  const drop = difference === null ? 0 : isUp ? -STEP : STEP;
  const from = MIDDLE - drop / 2;
  const to = from + drop;
  const right = width - Math.max(before.length + 2, after.length) * CHARACTER - GAP;
  const measureX = right + 18;
  const textX = right + GAP;
  const line = `M${LEFT} ${from}L${right} ${to}`;
  const step = { '--tz-from': `${from}px`, '--tz-back': `${-drop}px` } as React.CSSProperties;

  return (
    <div ref={ref} aria-hidden className="tz-scene" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} style={step}>
          <path className="tz-scene-base" d={`M${LEFT} ${BASE}H${right}`} />
          <path className="tz-scene-pencil" d={line} />
          <g className="tz-scene-ink">
            <path className="tz-area" d={`${line}V${BASE}H${LEFT}Z`} />
            <path className="tz-scene-line" d={line} />
          </g>
          <circle className="tz-scene-start" cx={LEFT} cy={from} r={4.5} />
          {/* On the side the line does not go to. */}
          <text x={0} y={isUp ? from + 24 : from - 14} className="tz-scene-note">
            {t('workedOut')}
          </text>
          {difference !== null && (
            <>
              <path
                className="tz-scene-red"
                data-level
                d={`M${right - 6} ${from}H${measureX + 6}`}
              />
              <path
                className="tz-scene-red"
                data-measure
                d={`M${measureX} ${from}V${to}M${measureX - 5} ${from + 5}l10 -10M${measureX - 5} ${to + 5}l10 -10`}
              />
              <text x={textX} y={from + 5} className="tz-scene-before">
                ≈ {before}
              </text>
              <text x={textX} y={MIDDLE + 5} className="tz-scene-gap">
                {difference}
              </text>
            </>
          )}
          <circle className="tz-scene-end" cx={right} cy={to} r={4.5} />
          <g className="tz-scene-typed">
            <text x={textX} y={to + 5}>
              {after}
            </text>
          </g>
          <g className="tz-scene-checked">
            <rect x={right - 5} y={to - 5} width={10} height={10} />
            <text x={textX} y={to + 5}>
              {after}
            </text>
            <text x={right} y={HEIGHT - 8} textAnchor="middle" className="tz-scene-note">
              {fmt.dayMonth(asOf)}
            </text>
          </g>
        </svg>
      )}
    </div>
  );
}
