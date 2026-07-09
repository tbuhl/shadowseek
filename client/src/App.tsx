import { useEffect, useRef, useState } from 'react';
import type { GameStateSnapshot, JoinAck, RoomInfo } from '../../shared/src/types';
import { EVENTS } from '../../shared/src/types';
import { Landing } from './components/Landing';
import { Lobby } from './components/Lobby';
import { GameView } from './components/GameView';
import { emitAck, ensureConnected, socket } from './socket';
import { clearSnapshot, pushSnapshot } from './store';

type Screen = 'landing' | 'lobby' | 'game';

interface Toast {
  id: number;
  text: string;
}

const NAME_KEY = 'shadowseek.name';
let toastSeq = 1;

export default function App() {
  const [screen, setScreen] = useState<Screen>('landing');
  const [selfId, setSelfId] = useState('');
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const screenRef = useRef(screen);
  screenRef.current = screen;

  useEffect(() => {
    const onState = (s: GameStateSnapshot) => {
      pushSnapshot(s);
      // Any live snapshot means a round is (or was) running.
      setScreen((cur) => (cur === 'lobby' ? 'game' : cur));
    };
    const onRoomUpdate = (info: RoomInfo) => {
      setRoom(info);
      setScreen((cur) => (cur === 'game' && info.phase === 'lobby' ? 'lobby' : cur));
    };
    const onJoined = (p: { name: string }) => toast(`${p.name} joined`);
    const onLeft = (p: { name: string }) => toast(`${p.name} left`);
    const onDisconnect = () => {
      if (screenRef.current !== 'landing') {
        clearSnapshot();
        setRoom(null);
        setScreen('landing');
        setError('Connection lost. Create or join a room to play again.');
      }
    };

    socket.on(EVENTS.gameState, onState);
    socket.on(EVENTS.roomUpdate, onRoomUpdate);
    socket.on(EVENTS.playerJoined, onJoined);
    socket.on(EVENTS.playerLeft, onLeft);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off(EVENTS.gameState, onState);
      socket.off(EVENTS.roomUpdate, onRoomUpdate);
      socket.off(EVENTS.playerJoined, onJoined);
      socket.off(EVENTS.playerLeft, onLeft);
      socket.off('disconnect', onDisconnect);
    };
  }, []);

  function toast(text: string): void {
    const id = toastSeq++;
    setToasts((ts) => [...ts.slice(-3), { id, text }]);
    window.setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), 2600);
  }

  const create = async (name: string) => {
    setBusy(true);
    setError('');
    localStorage.setItem(NAME_KEY, name.trim());
    ensureConnected();
    const res = await emitAck<JoinAck>(EVENTS.createRoom, { name });
    setBusy(false);
    if (!res.ok || !res.room || !res.selfId) {
      setError(res.error ?? 'Could not create a room.');
      return;
    }
    setSelfId(res.selfId);
    setRoom(res.room);
    setScreen('lobby');
  };

  const join = async (name: string, code: string) => {
    setBusy(true);
    setError('');
    localStorage.setItem(NAME_KEY, name.trim());
    ensureConnected();
    const res = await emitAck<JoinAck>(EVENTS.joinRoom, { name, code });
    setBusy(false);
    if (!res.ok || !res.room || !res.selfId) {
      setError(res.error ?? 'Could not join that room.');
      return;
    }
    setSelfId(res.selfId);
    setRoom(res.room);
    // Joining mid-round drops you straight into the arena as a spectator.
    setScreen(res.room.phase === 'lobby' ? 'lobby' : 'game');
  };

  const leave = () => {
    socket.emit(EVENTS.leaveRoom);
    clearSnapshot();
    setRoom(null);
    setError('');
    setScreen('landing');
  };

  const isHost = !!room?.players.find((p) => p.id === selfId)?.isHost;

  return (
    <div className="app">
      <div className="bg-blobs" aria-hidden="true">
        <div className="blob b1" />
        <div className="blob b2" />
        <div className="blob b3" />
      </div>

      {screen === 'landing' && (
        <Landing
          initialName={localStorage.getItem(NAME_KEY) ?? ''}
          busy={busy}
          error={error}
          onCreate={create}
          onJoin={join}
        />
      )}
      {screen === 'lobby' && room && <Lobby room={room} selfId={selfId} onLeave={leave} />}
      {screen === 'game' && (
        <GameView selfId={selfId} roomCode={room?.code ?? ''} isHost={isHost} onLeave={leave} />
      )}

      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
