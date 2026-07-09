/** Shared types for Shadow Seek — used by both server and client. */

export type RoomPhase = 'lobby' | 'countdown' | 'playing' | 'ended';
export type Role = 'seeker' | 'shadow' | 'spectator';
export type Winner = 'seeker' | 'shadows';

export interface Vec2 {
  x: number;
  y: number;
}

/** Raw input state a client sends to the server. Server is authoritative. */
export interface InputState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  /** Aim angle in radians (world space). Used for the Seeker's flashlight. */
  aim: number;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  isHost: boolean;
  role: Role;
  caught: boolean;
}

export interface RoomInfo {
  code: string;
  phase: RoomPhase;
  players: LobbyPlayer[];
}

/** One player as seen by a specific recipient (visibility is viewer-relative). */
export interface PlayerSnapshot {
  id: string;
  name: string;
  role: Role;
  x: number;
  y: number;
  aim: number;
  caught: boolean;
  /** 0..1 — how clearly the recipient can see this player. */
  visibility: number;
}

export interface DecoySnapshot {
  id: string;
  x: number;
  y: number;
}

export interface TraceSnapshot {
  x: number;
  y: number;
  /** 0 = fresh, 1 = about to fade out. */
  age: number;
}

export interface PingSnapshot {
  x: number;
  y: number;
  age: number;
}

export type EffectType =
  | 'pulse'      // seeker pulse scan wave origin
  | 'catch'      // a real shadow was tagged
  | 'decoyPop'   // a decoy was tagged and destroyed
  | 'tagWhiff'   // seeker tagged empty darkness
  | 'decoyPlaced'; // only sent to the shadow who placed it

export interface EffectEvent {
  type: EffectType;
  x: number;
  y: number;
}

/** Per-tick, per-recipient game state broadcast by the server. */
export interface GameStateSnapshot {
  phase: RoomPhase;
  /** Seconds elapsed since the round entered `playing`. Drives shadow zones etc. */
  t: number;
  /** Seconds remaining in the pre-round countdown (0 outside countdown). */
  countdown: number;
  /** Seconds remaining in the round. */
  timeLeft: number;
  players: PlayerSnapshot[];
  decoys: DecoySnapshot[];
  traces: TraceSnapshot[];
  pings: PingSnapshot[];
  effects: EffectEvent[];
  /** Recipient's own role + ability cooldown, so the HUD needs no extra lookups. */
  you: {
    id: string;
    role: Role;
    caught: boolean;
    cooldown: number;
    cooldownMax: number;
  };
  aliveShadows: number;
  winner: Winner | null;
  winReason: string;
}

export interface RoundEndedPayload {
  winner: Winner;
  reason: string;
}

export interface JoinAck {
  ok: boolean;
  error?: string;
  selfId?: string;
  room?: RoomInfo;
}

export interface SimpleAck {
  ok: boolean;
  error?: string;
}

/**
 * Socket.IO event names, in one place so client and server can't drift apart.
 * Client -> server: createRoom, joinRoom, startGame, input, useAbility, tag,
 *                   restartRound, leaveRoom
 * Server -> client: playerJoined, playerLeft, roomUpdate, gameState, roundEnded
 */
export const EVENTS = {
  createRoom: 'createRoom',
  joinRoom: 'joinRoom',
  startGame: 'startGame',
  input: 'input',
  useAbility: 'useAbility',
  tag: 'tag',
  restartRound: 'restartRound',
  leaveRoom: 'leaveRoom',
  playerJoined: 'playerJoined',
  playerLeft: 'playerLeft',
  roomUpdate: 'roomUpdate',
  gameState: 'gameState',
  roundEnded: 'roundEnded',
} as const;
