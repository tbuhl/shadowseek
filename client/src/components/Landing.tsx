import { useState } from 'react';

interface Props {
  initialName: string;
  busy: boolean;
  error: string;
  onCreate: (name: string) => void;
  onJoin: (name: string, code: string) => void;
}

export function Landing({ initialName, busy, error, onCreate, onJoin }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState('');

  const cleanCode = code.trim().toUpperCase();

  return (
    <div className="screen center">
      <h1 className="title" data-text="SHADOW SEEK">
        SHADOW SEEK
      </h1>
      <p className="tagline">Hide in moving darkness. Or drag it into the light.</p>

      <div className="panel">
        <label className="field">
          <span>Your name</span>
          <input
            value={name}
            maxLength={16}
            placeholder="Player"
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </label>

        <button className="btn primary wide" disabled={busy} onClick={() => onCreate(name)}>
          Create a room
        </button>

        <div className="divider">
          <span>or join one</span>
        </div>

        <div className="join-row">
          <input
            className="code-input"
            value={code}
            maxLength={4}
            placeholder="CODE"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && cleanCode.length === 4) onJoin(name, cleanCode);
            }}
          />
          <button
            className="btn"
            disabled={busy || cleanCode.length !== 4}
            onClick={() => onJoin(name, cleanCode)}
          >
            Join
          </button>
        </div>

        {error && <p className="error">{error}</p>}
      </div>

      <p className="controls-hint">
        Move <kbd>WASD</kbd> · Aim <kbd>mouse</kbd> · Ability <kbd>space</kbd> · 2–8 players
      </p>
    </div>
  );
}
