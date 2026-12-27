// Two frames further apart than this are a page nobody is painting.
const LONGEST_FRAME_MS = 120;

/*
 * Starts an entrance only where it can be seen. A drawing is painted finished, and in a hidden or a
 * throttled page it stays so, never half drawn while it waits for frames.
 */
export function whenFramesArrive(start: () => void) {
  if (document.hidden) return;
  requestAnimationFrame((first) =>
    requestAnimationFrame((second) => {
      if (second - first < LONGEST_FRAME_MS) start();
    }),
  );
}
