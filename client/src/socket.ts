import { io, type Socket } from 'socket.io-client';

/**
 * In dev the client runs on Vite (:5173) and talks to the game server on :3001.
 * In production the server serves the built client itself, so same origin works.
 * Override with VITE_SERVER_URL when hosting the two separately.
 */
const url =
  (import.meta.env.VITE_SERVER_URL as string | undefined) ??
  (import.meta.env.PROD
    ? window.location.origin
    : `${window.location.protocol}//${window.location.hostname}:3001`);

export const socket: Socket = io(url, { autoConnect: false });

export function ensureConnected(): void {
  if (!socket.connected) socket.connect();
}

/** Emit with an acknowledgement and a 5 s timeout, resolved as `{ ok:false }` on timeout. */
export function emitAck<T extends { ok: boolean; error?: string }>(
  event: string,
  payload?: unknown,
): Promise<T> {
  return new Promise((resolve) => {
    const cb = (err: Error | null, res?: T) => {
      if (err || !res) {
        resolve({ ok: false, error: 'The server did not respond. Try again.' } as T);
      } else {
        resolve(res);
      }
    };
    if (payload === undefined) socket.timeout(5000).emit(event, cb);
    else socket.timeout(5000).emit(event, payload, cb);
  });
}
