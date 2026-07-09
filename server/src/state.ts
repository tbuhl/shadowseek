import type { EffectType, InputState, Role, RoomPhase, Winner } from '../../shared/src/types';

export interface ServerPlayer {
  id: string; // socket id
  name: string;
  isHost: boolean;
  role: Role;
  caught: boolean;
  /** True if the player joined mid-round; they play from the next round. */
  joinedMidRound: boolean;
  x: number;
  y: number;
  aim: number;
  input: InputState;
  /** Measured speed last tick (px/s) — drives visibility and traces. */
  speed: number;
  /** Server-relative timestamps (seconds). */
  abilityReadyAt: number;
  tagReadyAt: number;
  slowUntil: number;
  lastTraceAt: number;
  /** Visibility relative to the current seeker, refreshed every tick. */
  vis: number;
}

export interface Decoy {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  dx: number;
  dy: number;
  diesAt: number;
}

export interface Ping {
  x: number;
  y: number;
  bornAt: number;
  diesAt: number;
}

export interface Trace {
  x: number;
  y: number;
  bornAt: number;
  diesAt: number;
}

export interface Effect {
  type: EffectType;
  x: number;
  y: number;
  /** When set, only this socket receives the effect. */
  onlyFor?: string;
}

export interface Room {
  code: string;
  phase: RoomPhase;
  players: Map<string, ServerPlayer>;
  decoys: Decoy[];
  pings: Ping[];
  traces: Trace[];
  effects: Effect[];
  /** Server-relative timestamps (seconds). */
  countdownEndsAt: number;
  roundStartedAt: number;
  roundEndsAt: number;
  lastTick: number;
  winner: Winner | null;
  winReason: string;
  interval: NodeJS.Timeout | null;
  decoySeq: number;
}

/** Monotonic-ish server clock in seconds. */
export function now(): number {
  return Date.now() / 1000;
}
