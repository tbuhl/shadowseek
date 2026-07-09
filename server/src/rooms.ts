import type { Server, Socket } from 'socket.io';
import { CONFIG } from '../../shared/src/config';
import { MAP } from '../../shared/src/map';
import type { InputState, JoinAck, SimpleAck } from '../../shared/src/types';
import { EVENTS } from '../../shared/src/types';
import {
  endRound,
  getSeeker,
  aliveShadows,
  handleAbility,
  handleTag,
  roomInfo,
  startRound,
  stopLoop,
} from './game';
import { now, type Room, type ServerPlayer } from './state';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
const CODE_LENGTH = 4;

export class RoomManager {
  private rooms = new Map<string, Room>();
  private memberOf = new Map<string, string>(); // socket id -> room code

  constructor(private io: Server) {}

  attach(socket: Socket): void {
    socket.on(EVENTS.createRoom, (payload: unknown, cb: unknown) =>
      this.createRoom(socket, payload, ackFn<JoinAck>(cb)),
    );
    socket.on(EVENTS.joinRoom, (payload: unknown, cb: unknown) =>
      this.joinRoom(socket, payload, ackFn<JoinAck>(cb)),
    );
    socket.on(EVENTS.startGame, (cb: unknown) =>
      this.startGame(socket, ackFn<SimpleAck>(cb)),
    );
    socket.on(EVENTS.restartRound, (cb: unknown) =>
      this.startGame(socket, ackFn<SimpleAck>(cb)),
    );
    socket.on(EVENTS.input, (input: unknown) => this.onInput(socket, input));
    socket.on(EVENTS.useAbility, () => this.onAbility(socket));
    socket.on(EVENTS.tag, () => this.onTag(socket));
    socket.on(EVENTS.leaveRoom, () => this.removePlayer(socket.id, 'left the room'));
    socket.on('disconnect', () => this.removePlayer(socket.id, 'disconnected'));
  }

  // -------------------------------------------------------------------------

  private createRoom(socket: Socket, payload: unknown, ack: (a: JoinAck) => void): void {
    const name = cleanName((payload as { name?: string })?.name);
    const code = this.freshCode();
    const room: Room = {
      code,
      phase: 'lobby',
      players: new Map(),
      decoys: [],
      pings: [],
      traces: [],
      effects: [],
      countdownEndsAt: 0,
      roundStartedAt: 0,
      roundEndsAt: 0,
      lastTick: now(),
      winner: null,
      winReason: '',
      interval: null,
      decoySeq: 0,
    };
    this.rooms.set(code, room);
    this.addPlayer(room, socket, name, true);
    console.log(`[room ${code}] created by ${name}`);
    ack({ ok: true, selfId: socket.id, room: roomInfo(room) });
  }

  private joinRoom(socket: Socket, payload: unknown, ack: (a: JoinAck) => void): void {
    const p = payload as { code?: string; name?: string } | undefined;
    const code = String(p?.code ?? '').trim().toUpperCase();
    const name = cleanName(p?.name);
    const room = this.rooms.get(code);
    if (!room) {
      ack({ ok: false, error: 'No room with that code. Check it and try again.' });
      return;
    }
    if (room.players.size >= CONFIG.MAX_PLAYERS) {
      ack({ ok: false, error: `Room is full (${CONFIG.MAX_PLAYERS} players max).` });
      return;
    }
    this.addPlayer(room, socket, name, false);
    console.log(`[room ${code}] ${name} joined (${room.players.size} players)`);
    ack({ ok: true, selfId: socket.id, room: roomInfo(room) });
  }

  private addPlayer(room: Room, socket: Socket, name: string, isHost: boolean): void {
    // Leaving any previous room first keeps state consistent.
    this.removePlayer(socket.id, 'switched rooms');

    const midRound = room.phase !== 'lobby';
    const player: ServerPlayer = {
      id: socket.id,
      name,
      isHost,
      role: midRound ? 'spectator' : 'shadow',
      caught: false,
      joinedMidRound: midRound,
      x: MAP.seekerSpawn.x,
      y: MAP.seekerSpawn.y,
      aim: 0,
      input: { up: false, down: false, left: false, right: false, aim: 0 },
      speed: 0,
      abilityReadyAt: 0,
      tagReadyAt: 0,
      slowUntil: 0,
      lastTraceAt: 0,
      vis: 1,
    };
    room.players.set(socket.id, player);
    this.memberOf.set(socket.id, room.code);
    socket.join(room.code);

    socket.to(room.code).emit(EVENTS.playerJoined, { id: socket.id, name });
    this.io.to(room.code).emit(EVENTS.roomUpdate, roomInfo(room));
  }

  private removePlayer(socketId: string, why: string): void {
    const code = this.memberOf.get(socketId);
    if (!code) return;
    const room = this.rooms.get(code);
    this.memberOf.delete(socketId);
    if (!room) return;

    const player = room.players.get(socketId);
    if (!player) return;
    room.players.delete(socketId);
    this.io.sockets.sockets.get(socketId)?.leave(code);
    console.log(`[room ${code}] ${player.name} ${why} (${room.players.size} players)`);

    if (room.players.size === 0) {
      stopLoop(room);
      this.rooms.delete(code);
      console.log(`[room ${code}] closed`);
      return;
    }

    // Host migration.
    if (player.isHost) {
      const next = room.players.values().next().value as ServerPlayer;
      next.isHost = true;
    }

    // Round integrity.
    if (room.phase === 'countdown' || room.phase === 'playing') {
      if (player.role === 'seeker') {
        endRound(room, 'shadows', 'The seeker abandoned the hunt.', this.io);
      } else if (aliveShadows(room).length === 0 && getSeeker(room)) {
        endRound(room, 'seeker', 'No shadows remain in the arena.', this.io);
      }
    }

    this.io.to(code).emit(EVENTS.playerLeft, { id: socketId, name: player.name });
    this.io.to(code).emit(EVENTS.roomUpdate, roomInfo(room));
  }

  // -------------------------------------------------------------------------

  private startGame(socket: Socket, ack: (a: SimpleAck) => void): void {
    const room = this.roomOf(socket.id);
    const player = room?.players.get(socket.id);
    if (!room || !player) {
      ack({ ok: false, error: 'You are not in a room.' });
      return;
    }
    if (!player.isHost) {
      ack({ ok: false, error: 'Only the host can start the round.' });
      return;
    }
    if (room.phase === 'countdown' || room.phase === 'playing') {
      ack({ ok: false, error: 'A round is already running.' });
      return;
    }
    if (room.players.size < CONFIG.MIN_PLAYERS) {
      ack({ ok: false, error: `Need at least ${CONFIG.MIN_PLAYERS} players.` });
      return;
    }
    console.log(`[room ${room.code}] round started with ${room.players.size} players`);
    startRound(room, this.io);
    ack({ ok: true });
  }

  private onInput(socket: Socket, raw: unknown): void {
    const room = this.roomOf(socket.id);
    const player = room?.players.get(socket.id);
    if (!room || !player) return;
    const i = raw as Partial<InputState> | undefined;
    if (!i) return;
    player.input = {
      up: !!i.up,
      down: !!i.down,
      left: !!i.left,
      right: !!i.right,
      aim: Number.isFinite(i.aim) ? (i.aim as number) : player.input.aim,
    };
  }

  private onAbility(socket: Socket): void {
    const room = this.roomOf(socket.id);
    const player = room?.players.get(socket.id);
    if (room && player) handleAbility(room, player);
  }

  private onTag(socket: Socket): void {
    const room = this.roomOf(socket.id);
    const player = room?.players.get(socket.id);
    if (room && player) handleTag(room, player, this.io);
  }

  // -------------------------------------------------------------------------

  private roomOf(socketId: string): Room | undefined {
    const code = this.memberOf.get(socketId);
    return code ? this.rooms.get(code) : undefined;
  }

  private freshCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) {
        code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
  }
}

function cleanName(raw: unknown): string {
  const s = String(raw ?? '').trim().slice(0, 16);
  return s.length > 0 ? s : 'Player';
}

function ackFn<T>(cb: unknown): (a: T) => void {
  return typeof cb === 'function' ? (cb as (a: T) => void) : () => undefined;
}
