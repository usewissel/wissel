import { useSyncExternalStore } from 'react';

function subscribe(listener: () => void): () => void {
  window.addEventListener('resize', listener);

  return () => window.removeEventListener('resize', listener);
}

/** The inner height of the window, in pixels, rendered again whenever the window is resized. */
export function useWindowHeight(): number {
  return useSyncExternalStore(subscribe, () => window.innerHeight);
}
