'use client';

import { useLayoutEffect, useRef, useState } from 'react';

import { whenFramesArrive } from '@/designs/when-frames-arrive';

const DRAWN_KEY = 'renly-design-drawn';

function drawnBefore(id: string): boolean {
  // Each design draws its own, and a replay from the switcher counts as a new sheet.
  const { design, replay } = document.documentElement.dataset;
  const name = `${design}-${id}@${replay ?? 0}`;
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
 * The width a drawing has, and whether to draw it now: the first time this session that it is on screen.
 * It is made once the width is known, so the server sends its place and not a picture that would jump, and
 * it stands finished until the entrance can really play.
 */
export function useDrawing(id: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [isFirst, setIsFirst] = useState(false);
  const decided = useRef(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.round(element.clientWidth));
    measure();
    const size = new ResizeObserver(measure);
    size.observe(element);

    const decide = () => {
      decided.current = true;
      if (!drawnBefore(id)) whenFramesArrive(() => setIsFirst(true));
    };
    const isOnScreen = () => {
      const { top, bottom } = element.getBoundingClientRect();
      return top < window.innerHeight && bottom > 0;
    };
    // Already on screen it is settled before the first paint; further down, as its first line comes in.
    const arrival = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || decided.current) return;
      decide();
      arrival.disconnect();
    });
    if (!decided.current) {
      if (isOnScreen()) decide();
      else arrival.observe(element);
    }
    return () => {
      size.disconnect();
      arrival.disconnect();
    };
  }, [id]);

  return { ref, width, isFirst };
}
