import type { GameStateSnapshot } from '../../shared/src/types';

/**
 * Snapshots arrive at the server tick rate (30 Hz) — far too fast to route
 * through React state. The canvas reads the latest snapshot from here every
 * animation frame; UI components subscribe and throttle themselves.
 */

type Listener = (s: GameStateSnapshot) => void;

let latest: GameStateSnapshot | null = null;
const listeners = new Set<Listener>();

export function pushSnapshot(s: GameStateSnapshot): void {
  latest = s;
  for (const l of listeners) l(s);
}

export function getSnapshot(): GameStateSnapshot | null {
  return latest;
}

export function subscribeSnapshots(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function clearSnapshot(): void {
  latest = null;
}
