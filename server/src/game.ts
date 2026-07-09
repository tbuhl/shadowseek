import type { Server } from 'socket.io';
import { CONFIG } from '../../shared/src/config';
import { MAP } from '../../shared/src/map';
import {
  angDiff,
  clamp,
  dist,
  hasLineOfSight,
  circleHitsRect,
  isInShadowZone,
  lightIntensity,
} from '../../shared/src/sim';
import type {
  GameStateSnapshot,
  PlayerSnapshot,
  RoomInfo,
  Winner,
} from '../../shared/src/types';
import { EVENTS } from '../../shared/src/types';
import { now, type Room, type ServerPlayer } from './state';

// ---------------------------------------------------------------------------
// Room info (lobby view)
// ---------------------------------------------------------------------------

export function roomInfo(room: Room): RoomInfo {
  return {
    code: room.code,
    phase: room.phase,
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      role: p.role,
      caught: p.caught,
    })),
  };
}

// ---------------------------------------------------------------------------
// Round lifecycle
// ---------------------------------------------------------------------------

export function startRound(room: Room, io: Server): void {
  const players = [...room.players.values()];
  const t = now();

  // Fresh state for everyone, including previous spectators.
  const seekerIndex = Math.floor(Math.random() * players.length);
  const spawns = shuffle([...MAP.shadowSpawns]);
  let spawnI = 0;

  players.forEach((p, i) => {
    p.caught = false;
    p.joinedMidRound = false;
    p.speed = 0;
    p.vis = 1;
    p.slowUntil = 0;
    p.lastTraceAt = 0;
    p.tagReadyAt = 0;
    p.input = { up: false, down: false, left: false, right: false, aim: p.input.aim };
    if (i === seekerIndex) {
      p.role = 'seeker';
      p.x = MAP.seekerSpawn.x;
      p.y = MAP.seekerSpawn.y;
      // Seeker starts with the pulse on a short warm-up, shadows with decoy ready soon.
      p.abilityReadyAt = t + CONFIG.COUNTDOWN_SECONDS + 3;
    } else {
      p.role = 'shadow';
      const s = spawns[spawnI % spawns.length];
      spawnI++;
      p.x = s.x;
      p.y = s.y;
      p.abilityReadyAt = t + CONFIG.COUNTDOWN_SECONDS + 1;
    }
  });

  room.decoys = [];
  room.pings = [];
  room.traces = [];
  room.effects = [];
  room.winner = null;
  room.winReason = '';
  room.phase = 'countdown';
  room.countdownEndsAt = t + CONFIG.COUNTDOWN_SECONDS;
  room.roundStartedAt = t + CONFIG.COUNTDOWN_SECONDS;
  room.roundEndsAt = room.roundStartedAt + CONFIG.ROUND_SECONDS;
  room.lastTick = t;

  io.to(room.code).emit(EVENTS.roomUpdate, roomInfo(room));
  startLoop(room, io);
}

export function startLoop(room: Room, io: Server): void {
  stopLoop(room);
  room.interval = setInterval(() => tick(room, io), 1000 / CONFIG.TICK_HZ);
}

export function stopLoop(room: Room): void {
  if (room.interval) {
    clearInterval(room.interval);
    room.interval = null;
  }
}

export function endRound(room: Room, winner: Winner, reason: string, io: Server): void {
  if (room.phase === 'ended') return;
  room.phase = 'ended';
  room.winner = winner;
  room.winReason = reason;
  broadcast(room, io);
  io.to(room.code).emit(EVENTS.roundEnded, { winner, reason });
  io.to(room.code).emit(EVENTS.roomUpdate, roomInfo(room));
  stopLoop(room);
}

// ---------------------------------------------------------------------------
// Simulation tick
// ---------------------------------------------------------------------------

function tick(room: Room, io: Server): void {
  const t = now();
  const dt = clamp(t - room.lastTick, 0, 0.1);
  room.lastTick = t;

  if (room.phase === 'countdown' && t >= room.countdownEndsAt) {
    room.phase = 'playing';
    room.roundStartedAt = t;
    room.roundEndsAt = t + CONFIG.ROUND_SECONDS;
  }

  if (room.phase === 'playing') {
    const tPlay = t - room.roundStartedAt;
    movePlayers(room, dt, t);
    moveDecoys(room, dt);
    expire(room, t);
    emitTraces(room, t);
    computeVisibilities(room, tPlay);
    checkWin(room, t, io);
  }

  if (room.phase !== 'ended') {
    broadcast(room, io);
  }
}

function movePlayers(room: Room, dt: number, t: number): void {
  for (const p of room.players.values()) {
    p.aim = p.input.aim;
    if (p.caught || p.role === 'spectator') {
      p.speed = 0;
      continue;
    }
    let dx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
    let dy = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
    if (dx === 0 && dy === 0) {
      p.speed = 0;
      continue;
    }
    const len = Math.hypot(dx, dy);
    dx /= len;
    dy /= len;
    let speed = p.role === 'seeker' ? CONFIG.SEEKER_SPEED : CONFIG.SHADOW_SPEED;
    if (p.slowUntil > t) speed *= CONFIG.DECOY_POP_SLOW_MULT;

    const fromX = p.x;
    const fromY = p.y;
    moveCircle(p, dx * speed * dt, dy * speed * dt);
    p.speed = dist(fromX, fromY, p.x, p.y) / Math.max(dt, 1e-4);
  }
}

/** Axis-separated movement with collision against obstacles and arena bounds. */
function moveCircle(p: { x: number; y: number }, dx: number, dy: number): void {
  const r = CONFIG.PLAYER_RADIUS;

  const tryX = clamp(p.x + dx, r, CONFIG.ARENA_W - r);
  if (!collides(tryX, p.y, r)) p.x = tryX;

  const tryY = clamp(p.y + dy, r, CONFIG.ARENA_H - r);
  if (!collides(p.x, tryY, r)) p.y = tryY;
}

function collides(x: number, y: number, r: number): boolean {
  for (const o of MAP.obstacles) {
    if (circleHitsRect(x, y, r, o)) return true;
  }
  return false;
}

function moveDecoys(room: Room, dt: number): void {
  for (const d of room.decoys) {
    if (d.dx === 0 && d.dy === 0) continue;
    const nx = clamp(d.x + d.dx * dt, CONFIG.PLAYER_RADIUS, CONFIG.ARENA_W - CONFIG.PLAYER_RADIUS);
    const ny = clamp(d.y + d.dy * dt, CONFIG.PLAYER_RADIUS, CONFIG.ARENA_H - CONFIG.PLAYER_RADIUS);
    if (collides(nx, ny, CONFIG.PLAYER_RADIUS) || (nx === d.x && ny === d.y)) {
      d.dx = 0;
      d.dy = 0;
    } else {
      d.x = nx;
      d.y = ny;
    }
  }
}

function expire(room: Room, t: number): void {
  room.decoys = room.decoys.filter((d) => d.diesAt > t);
  room.pings = room.pings.filter((p) => p.diesAt > t);
  room.traces = room.traces.filter((tr) => tr.diesAt > t);
}

function emitTraces(room: Room, t: number): void {
  for (const p of room.players.values()) {
    if (p.role !== 'shadow' || p.caught) continue;
    if (p.speed > CONFIG.TRACE_MIN_SPEED && t - p.lastTraceAt >= CONFIG.TRACE_INTERVAL) {
      p.lastTraceAt = t;
      room.traces.push({ x: p.x, y: p.y, bornAt: t, diesAt: t + CONFIG.TRACE_TTL });
      if (room.traces.length > CONFIG.TRACE_MAX) room.traces.shift();
    }
  }
}

// ---------------------------------------------------------------------------
// Visibility model — how clearly the seeker perceives each shadow
// ---------------------------------------------------------------------------

function computeVisibilities(room: Room, tPlay: number): void {
  const seeker = getSeeker(room);
  if (!seeker) return;

  for (const p of room.players.values()) {
    if (p.role !== 'shadow' || p.caught) continue;

    const inZone = isInShadowZone(p.x, p.y, tPlay);

    // Static lights (their flicker is deterministic and shared with the client).
    let lightMax = 0;
    MAP.lights.forEach((l, i) => {
      if (dist(p.x, p.y, l.x, l.y) < l.r * 0.9) {
        lightMax = Math.max(lightMax, lightIntensity(i, l.flicker, tPlay));
      }
    });

    let ambient: number = inZone ? CONFIG.ZONE_AMBIENT_VIS : CONFIG.AMBIENT_VIS;
    if (lightMax > 0.3) ambient = Math.max(ambient, CONFIG.LIGHT_VIS * lightMax);

    const moveBonus =
      Math.min(1, p.speed / CONFIG.SHADOW_SPEED) *
      (inZone ? CONFIG.ZONE_MOVE_VIS_BONUS : CONFIG.MOVE_VIS_BONUS);

    let vis = ambient + moveBonus;

    // Flashlight cone + close-range senses, both blocked by walls.
    const d = dist(seeker.x, seeker.y, p.x, p.y);
    let beam = 0;
    if (d < CONFIG.NEAR_SIGHT_RADIUS) {
      beam = 0.95;
    } else if (d < CONFIG.FLASHLIGHT_RANGE) {
      const ang = Math.abs(angDiff(Math.atan2(p.y - seeker.y, p.x - seeker.x), seeker.aim));
      if (ang < CONFIG.FLASHLIGHT_HALF_ANGLE) {
        const angFall = 1 - (ang / CONFIG.FLASHLIGHT_HALF_ANGLE) * 0.35;
        const distFall = 1 - (d / CONFIG.FLASHLIGHT_RANGE) * 0.5;
        beam = angFall * distFall;
      }
    }
    if (beam > 0 && hasLineOfSight(seeker.x, seeker.y, p.x, p.y)) {
      vis = Math.max(vis, beam * (inZone ? CONFIG.ZONE_FLASH_DAMPEN : 1));
    }

    p.vis = clamp(vis, 0, 1);
  }
}

export function getSeeker(room: Room): ServerPlayer | undefined {
  for (const p of room.players.values()) {
    if (p.role === 'seeker') return p;
  }
  return undefined;
}

export function aliveShadows(room: Room): ServerPlayer[] {
  return [...room.players.values()].filter((p) => p.role === 'shadow' && !p.caught);
}

function checkWin(room: Room, t: number, io: Server): void {
  const alive = aliveShadows(room).length;
  if (alive === 0) {
    endRound(room, 'seeker', 'Every shadow was dragged into the light.', io);
    return;
  }
  if (t >= room.roundEndsAt) {
    endRound(
      room,
      'shadows',
      alive === 1 ? 'One shadow outlasted the light.' : `${alive} shadows outlasted the light.`,
      io,
    );
  }
}

// ---------------------------------------------------------------------------
// Player actions (validated server-side)
// ---------------------------------------------------------------------------

export function handleTag(room: Room, player: ServerPlayer, io: Server): void {
  const t = now();
  if (room.phase !== 'playing' || player.role !== 'seeker' || player.caught) return;
  if (t < player.tagReadyAt) return;
  player.tagReadyAt = t + CONFIG.TAG_COOLDOWN;

  const reach = CONFIG.TAG_RANGE + CONFIG.PLAYER_RADIUS;

  // Nearest reachable real shadow.
  let bestShadow: ServerPlayer | null = null;
  let bestShadowD = Infinity;
  for (const q of aliveShadows(room)) {
    const d = dist(player.x, player.y, q.x, q.y);
    if (d > reach) continue;
    if (!hasLineOfSight(player.x, player.y, q.x, q.y)) continue;
    if (q.vis < CONFIG.TAG_MIN_VISIBILITY && d > CONFIG.TAG_POINT_BLANK) continue;
    if (d < bestShadowD) {
      bestShadow = q;
      bestShadowD = d;
    }
  }

  // Nearest reachable decoy.
  let bestDecoyI = -1;
  let bestDecoyD = Infinity;
  room.decoys.forEach((d, i) => {
    const dd = dist(player.x, player.y, d.x, d.y);
    if (dd > reach + 8) return;
    if (!hasLineOfSight(player.x, player.y, d.x, d.y)) return;
    if (dd < bestDecoyD) {
      bestDecoyI = i;
      bestDecoyD = dd;
    }
  });

  if (bestShadow && bestShadowD <= bestDecoyD) {
    bestShadow.caught = true;
    bestShadow.vis = 0;
    room.effects.push({ type: 'catch', x: bestShadow.x, y: bestShadow.y });
    io.to(room.code).emit(EVENTS.roomUpdate, roomInfo(room));
    return; // win check happens on the next tick
  }

  if (bestDecoyI >= 0) {
    const d = room.decoys[bestDecoyI];
    room.decoys.splice(bestDecoyI, 1);
    room.effects.push({ type: 'decoyPop', x: d.x, y: d.y });
    player.slowUntil = t + CONFIG.DECOY_POP_SLOW_TIME;
    return;
  }

  room.effects.push({
    type: 'tagWhiff',
    x: player.x + Math.cos(player.aim) * CONFIG.TAG_RANGE * 0.7,
    y: player.y + Math.sin(player.aim) * CONFIG.TAG_RANGE * 0.7,
  });
}

export function handleAbility(room: Room, player: ServerPlayer): void {
  const t = now();
  if (room.phase !== 'playing' || player.caught || player.role === 'spectator') return;
  if (t < player.abilityReadyAt) return;

  if (player.role === 'seeker') {
    player.abilityReadyAt = t + CONFIG.PULSE_COOLDOWN;
    room.effects.push({ type: 'pulse', x: player.x, y: player.y });

    const jitter = () => (Math.random() * 2 - 1) * CONFIG.PULSE_JITTER;
    for (const q of aliveShadows(room)) {
      if (dist(player.x, player.y, q.x, q.y) > CONFIG.PULSE_RADIUS) continue;
      if (q.speed < CONFIG.PULSE_MIN_SPEED) continue;
      room.pings.push({
        x: clamp(q.x + jitter(), 0, CONFIG.ARENA_W),
        y: clamp(q.y + jitter(), 0, CONFIG.ARENA_H),
        bornAt: t,
        diesAt: t + CONFIG.PULSE_PING_TTL,
      });
    }
    // Drifting decoys register as suspicious movement too — by design.
    for (const d of room.decoys) {
      if (d.dx === 0 && d.dy === 0) continue;
      if (dist(player.x, player.y, d.x, d.y) > CONFIG.PULSE_RADIUS) continue;
      room.pings.push({
        x: clamp(d.x + jitter(), 0, CONFIG.ARENA_W),
        y: clamp(d.y + jitter(), 0, CONFIG.ARENA_H),
        bornAt: t,
        diesAt: t + CONFIG.PULSE_PING_TTL,
      });
    }
    return;
  }

  // Shadow: place a decoy at own position.
  player.abilityReadyAt = t + CONFIG.DECOY_COOLDOWN;
  room.decoys = room.decoys.filter((d) => d.ownerId !== player.id);
  const drifts = Math.random() < CONFIG.DECOY_DRIFT_CHANCE;
  const ang = Math.random() * Math.PI * 2;
  room.decoys.push({
    id: `d${room.decoySeq++}`,
    ownerId: player.id,
    x: player.x,
    y: player.y,
    dx: drifts ? Math.cos(ang) * CONFIG.DECOY_DRIFT_SPEED : 0,
    dy: drifts ? Math.sin(ang) * CONFIG.DECOY_DRIFT_SPEED : 0,
    diesAt: t + CONFIG.DECOY_LIFETIME,
  });
  room.effects.push({ type: 'decoyPlaced', x: player.x, y: player.y, onlyFor: player.id });
}

// ---------------------------------------------------------------------------
// Snapshots — per-recipient state (the seeker only receives what they can see)
// ---------------------------------------------------------------------------

export function broadcast(room: Room, io: Server): void {
  const t = now();
  for (const p of room.players.values()) {
    io.to(p.id).emit(EVENTS.gameState, buildSnapshot(room, p, t));
  }
  room.effects = [];
}

function buildSnapshot(room: Room, recipient: ServerPlayer, t: number): GameStateSnapshot {
  const tPlay = Math.max(0, t - room.roundStartedAt);
  const seekerHunting =
    recipient.role === 'seeker' && !recipient.caught && room.phase === 'playing';

  const players: PlayerSnapshot[] = [];
  for (const q of room.players.values()) {
    if (q.role === 'spectator' || q.caught) continue;
    if (seekerHunting && q.role === 'shadow' && q.vis < CONFIG.SEND_VIS_THRESHOLD) continue;
    players.push({
      id: q.id,
      name: q.name,
      role: q.role,
      x: round1(q.x),
      y: round1(q.y),
      aim: q.aim,
      caught: q.caught,
      visibility: seekerHunting && q.role === 'shadow' ? round2(q.vis) : 1,
    });
  }

  const seesIntel = !seekerHunting ? recipient.role !== 'shadow' || recipient.caught : true;

  return {
    phase: room.phase,
    t: round2(tPlay),
    countdown: room.phase === 'countdown' ? Math.max(0, room.countdownEndsAt - t) : 0,
    timeLeft:
      room.phase === 'playing'
        ? Math.max(0, room.roundEndsAt - t)
        : room.phase === 'countdown'
          ? CONFIG.ROUND_SECONDS
          : 0,
    players,
    decoys: room.decoys.map((d) => ({ id: d.id, x: round1(d.x), y: round1(d.y) })),
    traces: room.traces.map((tr) => ({
      x: round1(tr.x),
      y: round1(tr.y),
      age: clamp((t - tr.bornAt) / (tr.diesAt - tr.bornAt), 0, 1),
    })),
    pings: seesIntel
      ? room.pings.map((p) => ({
          x: round1(p.x),
          y: round1(p.y),
          age: clamp((t - p.bornAt) / (p.diesAt - p.bornAt), 0, 1),
        }))
      : [],
    effects: room.effects
      .filter((e) => !e.onlyFor || e.onlyFor === recipient.id)
      .map((e) => ({ type: e.type, x: round1(e.x), y: round1(e.y) })),
    you: {
      id: recipient.id,
      role: recipient.role,
      caught: recipient.caught,
      cooldown: Math.max(0, round2(recipient.abilityReadyAt - t)),
      cooldownMax:
        recipient.role === 'seeker' ? CONFIG.PULSE_COOLDOWN : CONFIG.DECOY_COOLDOWN,
    },
    aliveShadows: aliveShadows(room).length,
    winner: room.winner,
    winReason: room.winReason,
  };
}

// ---------------------------------------------------------------------------

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
