'use client';

import { useLayoutEffect, useRef, useState } from 'react';

const DRAWN_KEY = 'renly-trazo-drawn';

function drawnBefore(id: string): boolean {
  // A replay from the switcher counts as a new sheet.
  const name = `${id}@${document.documentElement.dataset.replay ?? 0}`;
  try {
    const drawn = sessionStorage.getItem(DRAWN_KEY)?.split(' ') ?? [];
    if (drawn.includes(name)) return true;
    sessionStorage.setItem(DRAWN_KEY, [...drawn, name].join(' '));
    return false;
  } catch {
    return true;
  }
}

/*
 * The width a drawing has, and whether this is the first time this session that it is drawn. A drawing is
 * made once the width is known, so the server sends its place and not a picture that would then jump.
 */
export function useDrawing(id: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [isFirst, setIsFirst] = useState(false);
  const asked = useRef(false);

  useLayoutEffect(() => {
    if (!asked.current) {
      asked.current = true;
      setIsFirst(!drawnBefore(id));
    }
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.round(element.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [id]);

  return { ref, width, isFirst };
}
