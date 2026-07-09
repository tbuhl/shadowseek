/**
 * Pure, deterministic helpers shared by server (authoritative simulation)
 * and client (rendering). No state, no randomness — everything is a function
 * of positions and round time so both sides always agree.
 */
import { MAP, type RectDef } from './map';

export const TAU = Math.PI * 2;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

/** Smallest signed difference between two angles, in (-PI, PI]. */
export function angDiff(a: number, b: number): number {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function circleHitsRect(cx: number, cy: number, r: number, rect: RectDef): boolean {
  const nx = clamp(cx, rect.x, rect.x + rect.w);
  const ny = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy < r * r;
}

/** Liang–Barsky segment vs. AABB intersection. */
export function segmentHitsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: RectDef,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - rect.x, rect.x + rect.w - x1, y1 - rect.y, rect.y + rect.h - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return true;
}

export function hasLineOfSight(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obstacles: readonly RectDef[] = MAP.obstacles,
): boolean {
  for (const o of obstacles) {
    if (segmentHitsRect(x1, y1, x2, y2, o)) return false;
  }
  return true;
}

export interface ZoneAt {
  x: number;
  y: number;
  r: number;
}

/** Positions of the moving shadow zones at round time `t` (seconds). */
export function shadowZonesAt(t: number): ZoneAt[] {
  return MAP.zones.map((z) => ({
    x: z.cx + Math.cos(t * z.sx + z.px) * z.ax,
    y: z.cy + Math.sin(t * z.sy + z.py) * z.ay,
    r: z.r + Math.sin(t * 0.6 + z.px) * z.rv,
  }));
}

export function isInShadowZone(x: number, y: number, t: number): boolean {
  for (const z of shadowZonesAt(t)) {
    // Slightly inside the visual edge so the mechanic feels fair.
    if (dist(x, y, z.x, z.y) < z.r * 0.92) return true;
  }
  return false;
}

export interface PhantomAt {
  x: number;
  y: number;
  /** -1..1 slow wobble, handy for rendering. */
  wobble: number;
  /** Approximate speed in px/s, used by the pulse scan. */
  speed: number;
}

/** Positions of the ambient fake silhouettes at round time `t`. */
export function phantomsAt(t: number): PhantomAt[] {
  return MAP.phantoms.map((p, i) => {
    const x = p.cx + Math.cos(t * p.sx + p.px) * p.ax;
    const y = p.cy + Math.sin(t * p.sy + p.py) * p.ay;
    const vx = -Math.sin(t * p.sx + p.px) * p.ax * p.sx;
    const vy = Math.cos(t * p.sy + p.py) * p.ay * p.sy;
    return { x, y, wobble: Math.sin(t * 1.7 + i * 2.4), speed: Math.hypot(vx, vy) };
  });
}

/**
 * Deterministic flicker: intensity of light `index` at time `t`.
 * Returns ~1 when on, ~0.07 during a dropout. Both sides compute the same
 * value, so a blackout is a real, synced hiding opportunity.
 */
export function lightIntensity(index: number, flicker: number, t: number): number {
  if (flicker <= 0) return 1;
  const n =
    Math.sin(t * 11.3 + index * 37.7) *
    Math.sin(t * 5.9 + index * 17.3) *
    Math.sin(t * 2.9 + index * 7.1);
  const drop = n < -(1 - flicker * 0.9);
  return drop ? 0.07 : 1 - flicker * 0.18;
}
