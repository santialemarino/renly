'use client';

import { useLayoutEffect } from 'react';

// A dialog at the top on a phone and centred from `sm`, always within what the keyboard leaves.
export const IN_VISIBLE_AREA =
  'flex flex-col max-h-[calc(var(--visible-height,100dvh)-2rem)] top-[calc(var(--visible-top,0px)+1rem)] sm:top-[calc(var(--visible-top,0px)+var(--visible-height,100dvh)/2)] translate-y-0 sm:translate-y-[-50%]';

/*
 * Keeps an `IN_VISIBLE_AREA` dialog inside the part of the screen the phone's keyboard leaves free, for as
 * long as the caller is mounted. The keyboard covers the page without resizing it, so only the visual
 * viewport knows. Not while zoomed in, which shrinks it too.
 */
export function useVisibleArea() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const { style } = document.documentElement;
    const measure = () => {
      if (viewport.scale > 1.01) return;
      style.setProperty('--visible-top', `${viewport.offsetTop}px`);
      style.setProperty('--visible-height', `${viewport.height}px`);
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
      style.removeProperty('--visible-top');
      style.removeProperty('--visible-height');
    };
  }, []);
}
