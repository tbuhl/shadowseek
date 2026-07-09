import { useState } from 'react';
import type { SimpleAck, Winner } from '../../../shared/src/types';
import { EVENTS } from '../../../shared/src/types';
import { emitAck } from '../socket';

interface Props {
  winner: Winner | null;
  reason: string;
  isHost: boolean;
  onLeave: () => void;
}

export function Results({ winner, reason, isHost, onLeave }: Props) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const playAgain = async () => {
    setBusy(true);
    setError('');
    const res = await emitAck<SimpleAck>(EVENTS.restartRound);
    setBusy(false);
    if (!res.ok) setError(res.error ?? 'Could not start a new round.');
  };

  return (
    <div className="overlay results">
      <div className={`verdict ${winner === 'seeker' ? 'seeker' : 'shadows'}`}>
        {winner === 'seeker' ? 'Seeker prevails' : 'Shadows survive'}
      </div>
      <p className="reason">{reason}</p>
      <div className="row">
        {isHost ? (
          <button className="btn primary" onClick={playAgain} disabled={busy}>
            Play again
          </button>
        ) : (
          <p className="dim">Waiting for the host to start the next round…</p>
        )}
        <button className="btn" onClick={onLeave}>
          Leave room
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
