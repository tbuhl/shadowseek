import { useState } from 'react';
import { CONFIG } from '../../../shared/src/config';
import type { RoomInfo, SimpleAck } from '../../../shared/src/types';
import { EVENTS } from '../../../shared/src/types';
import { emitAck } from '../socket';

interface Props {
  room: RoomInfo;
  selfId: string;
  onLeave: () => void;
}

export function Lobby({ room, selfId, onLeave }: Props) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const me = room.players.find((p) => p.id === selfId);
  const host = room.players.find((p) => p.isHost);
  const isHost = !!me?.isHost;
  const enough = room.players.length >= CONFIG.MIN_PLAYERS;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (http, permissions) — the code is on screen anyway.
    }
  };

  const start = async () => {
    setBusy(true);
    setError('');
    const res = await emitAck<SimpleAck>(EVENTS.startGame);
    setBusy(false);
    if (!res.ok) setError(res.error ?? 'Could not start the round.');
  };

  return (
    <div className="screen center">
      <div className="panel lobby">
        <div className="code-eyebrow">Room code</div>
        <button className="code-tag" onClick={copy} title="Copy the room code">
          {room.code}
        </button>
        <div className="code-sub">{copied ? 'Copied' : 'Share it with the other players'}</div>

        <ul className="player-list">
          {room.players.map((p) => (
            <li key={p.id}>
              <span className="dot" />
              <span className="pname">{p.name}</span>
              {p.id === selfId && <span className="tag">you</span>}
              {p.isHost && <span className="tag host">host</span>}
            </li>
          ))}
        </ul>

        <div className="lobby-meta">
          {room.players.length} / {CONFIG.MAX_PLAYERS} players
          {!enough && ` — need at least ${CONFIG.MIN_PLAYERS} to start`}
        </div>

        {isHost ? (
          <button className="btn primary wide" disabled={busy || !enough} onClick={start}>
            Start round
          </button>
        ) : (
          <p className="dim">Waiting for {host?.name ?? 'the host'} to start…</p>
        )}

        {error && <p className="error">{error}</p>}

        <button className="btn ghost wide" onClick={onLeave}>
          Leave room
        </button>
      </div>

      <p className="controls-hint">
        One of you becomes the <span className="ember">seeker</span>. Everyone else hides as{' '}
        <span className="wisp">shadows</span>.
      </p>
    </div>
  );
}
