/**
 * Deterministic map data. The arena is 1280x800 (see CONFIG).
 * Shadow zones and phantoms are defined as closed drift paths evaluated as a
 * pure function of round time (see sim.ts), so server and client always agree
 * without the zones ever being sent over the wire.
 */

export interface RectDef {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LightDef {
  x: number;
  y: number;
  r: number;
  /** 0 = steady, 1 = violently unreliable. Drives synced flicker. */
  flicker: number;
}

export interface DriftDef {
  cx: number;
  cy: number;
  ax: number;
  ay: number;
  sx: number;
  sy: number;
  px: number;
  py: number;
}

export interface ZoneDef extends DriftDef {
  r: number;
  /** Radius "breathing" amplitude. */
  rv: number;
}

export const MAP = {
  /** Interior obstacles. Outer bounds are enforced separately. */
  obstacles: [
    // long corridor walls
    { x: 250, y: 170, w: 300, h: 26 },
    { x: 730, y: 604, w: 300, h: 26 },
    // vertical baffles
    { x: 180, y: 470, w: 26, h: 200 },
    { x: 1074, y: 130, w: 26, h: 200 },
    // broken ring around the lit centre
    { x: 560, y: 300, w: 160, h: 26 },
    { x: 560, y: 474, w: 160, h: 26 },
    { x: 432, y: 352, w: 26, h: 96 },
    { x: 822, y: 352, w: 26, h: 96 },
    // corner crates
    { x: 120, y: 120, w: 70, h: 70 },
    { x: 1090, y: 610, w: 70, h: 70 },
  ] as RectDef[],

  /** Static lights. Flickery ones create synced moments of darkness. */
  lights: [
    { x: 640, y: 400, r: 180, flicker: 0.15 },
    { x: 210, y: 210, r: 135, flicker: 0.65 },
    { x: 1070, y: 590, r: 145, flicker: 0.5 },
    { x: 1040, y: 180, r: 120, flicker: 0 },
    { x: 230, y: 620, r: 120, flicker: 0.85 },
  ] as LightDef[],

  seekerSpawn: { x: 640, y: 400 },

  shadowSpawns: [
    { x: 90, y: 90 },
    { x: 1190, y: 90 },
    { x: 90, y: 710 },
    { x: 1190, y: 710 },
    { x: 640, y: 80 },
    { x: 640, y: 720 },
    { x: 80, y: 400 },
    { x: 1200, y: 400 },
  ],

  /** Moving pools of deeper darkness — the main hiding mechanic. */
  zones: [
    { cx: 340, cy: 300, ax: 200, ay: 150, sx: 0.1, sy: 0.07, px: 0.0, py: 1.3, r: 120, rv: 14 },
    { cx: 940, cy: 480, ax: 220, ay: 160, sx: 0.08, sy: 0.11, px: 2.1, py: 0.4, r: 130, rv: 16 },
    { cx: 640, cy: 640, ax: 260, ay: 90, sx: 0.06, sy: 0.09, px: 4.0, py: 2.2, r: 110, rv: 12 },
    { cx: 640, cy: 170, ax: 240, ay: 70, sx: 0.09, sy: 0.05, px: 1.0, py: 3.1, r: 100, rv: 10 },
  ] as ZoneDef[],

  /** Ambient fake silhouettes that wander slowly. Pure noise for the seeker. */
  phantoms: [
    { cx: 420, cy: 560, ax: 120, ay: 80, sx: 0.16, sy: 0.11, px: 0.5, py: 2.0 },
    { cx: 900, cy: 250, ax: 140, ay: 90, sx: 0.12, sy: 0.17, px: 3.1, py: 1.1 },
    { cx: 640, cy: 430, ax: 180, ay: 60, sx: 0.1, sy: 0.14, px: 5.2, py: 0.2 },
  ] as DriftDef[],
} as const;
