import { useEffect, useState } from 'react';
import type { GameStateSnapshot, Role } from '../../../shared/src/types';
import { getSnapshot, subscribeSnapshots } from '../store';

interface HudState {
  phase: string;
  timeLeft: number;
  alive: number;
  role: Role;
  caught: boolean;
  cooldown: number;
  cooldownMax: number;
}

function pick(s: GameStateSnapshot | null): HudState | null {
  if (!s) return null;
  return {
    phase: s.phase,
    timeLeft: s.timeLeft,
    alive: s.aliveShadows,
    role: s.you.role,
    caught: s.you.caught,
    cooldown: s.you.cooldown,
    cooldownMax: s.you.cooldownMax,
  };
}

export function Hud({ roomCode }: { roomCode: string }) {
  const [s, setS] = useState<HudState | null>(() => pick(getSnapshot()));

  useEffect(() => {
    let lastAt = 0;
    return subscribeSnapshots((snap) => {
      const now = performance.now();
      if (now - lastAt < 90) return; // ~10 Hz is plenty for the HUD
      lastAt = now;
      setS(pick(snap));
    });
  }, []);

  if (!s) return null;

  const total = Math.max(0, Math.ceil(s.timeLeft));
  const mm = Math.floor(total / 60);
  const ss = String(total % 60).padStart(2, '0');
  const ready = s.cooldownMax > 0 ? 1 - Math.min(1, s.cooldown / s.cooldownMax) : 1;
  const showAbility = s.phase === 'playing' && !s.caught && s.role !== 'spectator';

  return (
    <div className="hud">
      <div className="hud-top">
        <div className="chip mono">{roomCode}</div>
        <div className={`timer ${total <= 15 && s.phase === 'playing' ? 'urgent' : ''}`}>
          {mm}:{ss}
        </div>
        <div className="chip mono">
          {s.alive} {s.alive === 1 ? 'shadow' : 'shadows'} left
        </div>
      </div>

      {showAbility && (
        <div className="hud-bottom">
          <div className={`chip role-chip ${s.role}`}>
            {s.role === 'seeker' ? 'Seeker' : 'Shadow'}
          </div>
          <div className="ability">
            <div className="ability-label">
              {s.role === 'seeker' ? 'Pulse scan — space' : 'Decoy — space'}
            </div>
            <div className="cooldown">
              <div
                className={`cooldown-fill ${s.role} ${ready >= 1 ? 'ready' : ''}`}
                style={{ width: `${(ready * 100).toFixed(1)}%` }}
              />
            </div>
            {s.role === 'seeker' && <div className="ability-sub">Click to tag</div>}
          </div>
        </div>
      )}
    </div>
  );
}
