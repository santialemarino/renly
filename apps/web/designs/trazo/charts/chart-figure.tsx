'use client';

import { useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@repo/ui/components';

interface ChartFigureProps {
  title: string;
  // One sentence that says what the drawing shows, for everybody.
  summary: ReactNode;
  // The same data as rows, first cell the row's name; null where the drawing already prints every figure.
  table: { head: string[]; rows: ReactNode[][] } | null;
  controls?: ReactNode;
  legend?: ReactNode;
  footer?: ReactNode;
  // A single thing with nothing to compare it with: the figure is a line of its own, not a panel.
  isAlone?: boolean;
  testId: string;
  children: ReactNode;
}

// The sheet a drawing sits on: its name, what it says in words, and the same figures as a table.
export function ChartFigure({
  title,
  summary,
  table,
  controls,
  legend,
  footer,
  isAlone = false,
  testId,
  children,
}: ChartFigureProps) {
  const t = useTranslations('designPreview.trazo.chart');
  const id = useId();
  const [asTable, setAsTable] = useState(false);

  return (
    <figure
      className="tz-figure"
      aria-labelledby={id}
      data-testid={testId}
      data-alone={isAlone || undefined}
    >
      <div className="tz-figure-head">
        <h3 id={id}>{title}</h3>
        {controls}
        {table && (
          <button
            type="button"
            className="tz-figure-switch"
            aria-pressed={asTable}
            onClick={() => setAsTable(!asTable)}
          >
            {t('asTable')}
          </button>
        )}
      </div>
      <figcaption className="tz-figure-summary">{summary}</figcaption>
      {table && asTable ? (
        <div className="tz-figure-table" role="region" aria-label={title} tabIndex={0}>
          <Table label={title}>
            <TableHeader>
              <TableRow>
                {table.head.map((name) => (
                  <TableHead key={name}>{name}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.rows.map((cells, row) => (
                <TableRow key={row}>
                  {cells.map((cell, column) => (
                    <TableCell key={column}>{cell}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <>
          {children}
          {legend && <div className="tz-legend">{legend}</div>}
        </>
      )}
      {footer}
    </figure>
  );
}

interface EmptyFigureProps {
  title: string;
  label: string;
  controls?: ReactNode;
  footer?: ReactNode;
}

// Nothing to draw yet: the ground, ruled, and the words.
export function EmptyFigure({ title, label, controls, footer }: EmptyFigureProps) {
  return (
    <figure className="tz-figure">
      <div className="tz-figure-head">
        <h3>{title}</h3>
        {controls}
      </div>
      <p className="tz-figure-empty">{label}</p>
      {footer}
    </figure>
  );
}
