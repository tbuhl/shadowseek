import { useEffect, useRef, useState } from 'react';
import { CONFIG } from '../../../shared/src/config';
import type { GameStateSnapshot, Role, Winner } from '../../../shared/src/types';
import { EVENTS } from '../../../shared/src/types';
import { InputManager } from '../input';
import { Renderer } from '../renderer';
import { socket } from '../socket';
import { getSnapshot, subscribeSnapshots } from '../store';
import { Hud } from './Hud';
import { Results } from './Results';

interface Props {
  selfId: string;
  roomCode: string;
  isHost: boolean;
  onLeave: () => void;
}

interface UiState {
  phase: string;
  countdown: number;
  role: Role;
  caught: boolean;
  winner: Winner | null;
  winReason: string;
}

function deriveUi(s: GameStateSnapshot | null): UiState {
  if (!s) {
    return { phase: 'countdown', countdown: 0, role: 'spectator', caught: false, winner: null, winReason: '' };
  }
  return {
    phase: s.phase,
    countdown: Math.ceil(s.countdown),
    role: s.you.role,
    caught: s.you.caught,
    winner: s.winner,
    winReason: s.winReason,
  };
}

function sameUi(a: UiState, b: UiState): boolean {
  return (
    a.phase === b.phase &&
    a.countdown === b.countdown &&
    a.role === b.role &&
    a.caught === b.caught &&
    a.winner === b.winner &&
    a.winReason === b.winReason
  );
}

export function GameView({ selfId, roomCode, isHost, onLeave }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ui, setUi] = useState<UiState>(() => deriveUi(getSnapshot()));

  // Low-frequency UI state derived from snapshots (phase, countdown, verdict).
  useEffect(
    () =>
      subscribeSnapshots((s) => {
        const next = deriveUi(s);
        setUi((prev) => (sameUi(prev, next) ? prev : next));
      }),
    [],
  );

  // Canvas render loop + input wiring.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new Renderer(canvas);
    const input = new InputManager();
    input.attach(canvas);

    const unsub = subscribeSnapshots((s) => renderer.ingest(s));
    const first = getSnapshot();
    if (first) renderer.ingest(first);

    input.onAbility = () => socket.emit(EVENTS.useAbility);
    input.onTag = () => {
      const s = getSnapshot();
      if (s?.you.role === 'seeker' && !s.you.caught) socket.emit(EVENTS.tag);
    };

    const onResize = () => renderer.resize();
    window.addEventListener('resize', onResize);

    let raf = 0;
    let last = performance.now();
    const loop = (nowMs: number) => {
      const dt = Math.min(0.05, (nowMs - last) / 1000);
      last = nowMs;
      renderer.frame(dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    // Ship the current input state to the server at a fixed rate.
    const send = window.setInterval(() => {
      const s = getSnapshot();
      if (!s || (s.phase !== 'playing' && s.phase !== 'countdown')) return;
      let aim = 0;
      const self = renderer.smoothedPos(selfId);
      if (self) {
        const w = renderer.screenToWorld(input.mouse.x, input.mouse.y);
        aim = Math.atan2(w.y - self.y, w.x - self.x);
      }
      socket.emit(EVENTS.input, { ...input.keys, aim });
    }, 1000 / CONFIG.INPUT_SEND_HZ);

    return () => {
      cancelAnimationFrame(raf);
      window.clearInterval(send);
      window.removeEventListener('resize', onResize);
      input.detach();
      unsub();
    };
  }, [selfId]);

  return (
    <div className="game">
      <canvas ref={canvasRef} className="arena" />
      <div className="vignette" />
      <Hud roomCode={roomCode} />

      {ui.phase === 'countdown' && (
        <div className="overlay countdown">
          <div className="count-num">{ui.countdown > 0 ? ui.countdown : ''}</div>
          <RoleReveal role={ui.role} />
        </div>
      )}

      {ui.phase === 'playing' && ui.caught && (
        <div className="banner">Caught — spectating the rest of the round</div>
      )}
      {ui.phase === 'playing' && ui.role === 'spectator' && (
        <div className="banner">Spectating — you join the next round</div>
      )}

      {ui.phase === 'ended' && (
        <Results winner={ui.winner} reason={ui.winReason} isHost={isHost} onLeave={onLeave} />
      )}
    </div>
  );
}

function RoleReveal({ role }: { role: Role }) {
  if (role === 'seeker') {
    return (
      <div className="role-card seeker">
        <div className="role-eyebrow">Your role</div>
        <div className="role-name">Seeker</div>
        <p className="role-hint">
          Sweep the dark with your light. Click to tag. Space fires a pulse scan.
        </p>
      </div>
    );
  }
  if (role === 'shadow') {
    return (
      <div className="role-card shadow">
        <div className="role-eyebrow">Your role</div>
        <div className="role-name">Shadow</div>
        <p className="role-hint">
          Stay still in moving darkness. Space drops a decoy. Survive two minutes.
        </p>
      </div>
    );
  }
  return (
    <div className="role-card">
      <div className="role-eyebrow">Spectating</div>
      <div className="role-name">Next round</div>
      <p className="role-hint">You joined mid-round — you play from the next one.</p>
    </div>
  );
}
