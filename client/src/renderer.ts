import { CONFIG } from '../../shared/src/config';
import { MAP } from '../../shared/src/map';
import {
  angDiff,
  clamp,
  lightIntensity,
  phantomsAt,
  shadowZonesAt,
  TAU,
} from '../../shared/src/sim';
import type {
  EffectType,
  GameStateSnapshot,
  PingSnapshot,
  Role,
  RoomPhase,
  TraceSnapshot,
} from '../../shared/src/types';

const COLORS = {
  void: '#06070d',
  floor: '#0d1119',
  grid: 'rgba(123, 134, 152, 0.05)',
  obstacle: '#141927',
  obstacleEdge: '#232c42',
  bone: '#dbe2ec',
  ember: '#ffb454',
  emberHot: '#ff8a3c',
  wisp: '#a9b8ff',
  wispGlow: '#7c6cf0',
  blood: '#ff5d6c',
};

interface Ent {
  kind: 'player' | 'decoy';
  id: string;
  name: string;
  role: Role;
  // rendered (smoothed)
  x: number;
  y: number;
  aim: number;
  vis: number;
  // targets from the latest snapshot
  tx: number;
  ty: number;
  taim: number;
  tvis: number;
  lastSeen: number; // performance.now() ms
}

interface Fx {
  type: EffectType;
  x: number;
  y: number;
  born: number; // performance.now() ms
}

const FX_DURATION: Record<EffectType, number> = {
  pulse: 750,
  catch: 950,
  decoyPop: 600,
  tagWhiff: 380,
  decoyPlaced: 650,
};

/**
 * Draws the arena. All positions are lightly smoothed toward the latest
 * server snapshot; shadow zones, phantoms and light flicker are computed
 * locally from round time with the same shared functions the server uses,
 * so what you see is exactly what the server judged.
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;

  private dpr = 1;
  private s = 1; // world -> device scale
  private ox = 0; // device px offsets
  private oy = 0;

  private ents = new Map<string, Ent>();
  private fx: Fx[] = [];
  private traces: TraceSnapshot[] = [];
  private pings: PingSnapshot[] = [];

  private phase: RoomPhase = 'lobby';
  private localT = 0;
  private viewerId = '';
  private viewerRole: Role = 'spectator';
  private viewerCaught = false;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
    this.ctx = ctx;
    this.overlay = document.createElement('canvas');
    this.overlay.width = CONFIG.ARENA_W;
    this.overlay.height = CONFIG.ARENA_H;
    const octx = this.overlay.getContext('2d');
    if (!octx) throw new Error('Canvas 2D is not available in this browser.');
    this.octx = octx;
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
    const sx = this.canvas.width / CONFIG.ARENA_W;
    const sy = this.canvas.height / CONFIG.ARENA_H;
    this.s = Math.min(sx, sy) * 0.97;
    this.ox = (this.canvas.width - CONFIG.ARENA_W * this.s) / 2;
    this.oy = (this.canvas.height - CONFIG.ARENA_H * this.s) / 2;
  }

  screenToWorld(cssX: number, cssY: number): { x: number; y: number } {
    return {
      x: (cssX * this.dpr - this.ox) / this.s,
      y: (cssY * this.dpr - this.oy) / this.s,
    };
  }

  smoothedPos(id: string): { x: number; y: number } | null {
    const e = this.ents.get(id);
    return e ? { x: e.x, y: e.y } : null;
  }

  /** Feed one fresh server snapshot. Call exactly once per received snapshot. */
  ingest(snap: GameStateSnapshot): void {
    const nowMs = performance.now();
    this.phase = snap.phase;
    this.viewerId = snap.you.id;
    this.viewerRole = snap.you.role;
    this.viewerCaught = snap.you.caught;

    // Gentle clock correction toward the server's round time.
    if (Math.abs(snap.t - this.localT) > 1.5) this.localT = snap.t;
    else this.localT += (snap.t - this.localT) * 0.2;

    const seen = new Set<string>();

    for (const p of snap.players) {
      seen.add(p.id);
      const e = this.ents.get(p.id);
      if (e) {
        e.tx = p.x;
        e.ty = p.y;
        e.taim = p.aim;
        e.tvis = p.visibility;
        e.role = p.role;
        e.name = p.name;
        e.lastSeen = nowMs;
      } else {
        this.ents.set(p.id, {
          kind: 'player',
          id: p.id,
          name: p.name,
          role: p.role,
          x: p.x,
          y: p.y,
          aim: p.aim,
          vis: 0,
          tx: p.x,
          ty: p.y,
          taim: p.aim,
          tvis: p.visibility,
          lastSeen: nowMs,
        });
      }
    }

    for (const d of snap.decoys) {
      const key = `decoy:${d.id}`;
      seen.add(key);
      const e = this.ents.get(key);
      if (e) {
        e.tx = d.x;
        e.ty = d.y;
        e.tvis = 1;
        e.lastSeen = nowMs;
      } else {
        this.ents.set(key, {
          kind: 'decoy',
          id: key,
          name: '',
          role: 'shadow',
          x: d.x,
          y: d.y,
          aim: 0,
          vis: 0,
          tx: d.x,
          ty: d.y,
          taim: 0,
          tvis: 1,
          lastSeen: nowMs,
        });
      }
    }

    // Anything missing from the snapshot melts back into the dark.
    for (const [key, e] of this.ents) {
      if (seen.has(key)) continue;
      e.tvis = 0;
      if (nowMs - e.lastSeen > 400 || snap.phase !== 'playing') this.ents.delete(key);
    }

    this.traces = snap.traces;
    this.pings = snap.pings;
    for (const ef of snap.effects) {
      this.fx.push({ type: ef.type, x: ef.x, y: ef.y, born: nowMs });
    }
    if (this.fx.length > 60) this.fx.splice(0, this.fx.length - 60);
  }

  /** Advance smoothing and draw one frame. `dt` in seconds. */
  frame(dt: number): void {
    if (this.phase === 'playing') this.localT += dt;
    const k = 1 - Math.exp(-14 * dt);
    for (const e of this.ents.values()) {
      e.x += (e.tx - e.x) * k;
      e.y += (e.ty - e.y) * k;
      e.vis += (e.tvis - e.vis) * Math.min(1, k * 1.15);
      e.aim += angDiff(e.taim, e.aim) * k;
    }
    this.draw();
  }

  // -------------------------------------------------------------------------

  private draw(): void {
    const { ctx } = this;
    const t = this.localT;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.void;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.s, 0, 0, this.s, this.ox, this.oy);

    this.drawFloor(ctx);
    this.drawObstacles(ctx);

    const seeker = this.findSeeker();
    if (seeker) this.drawConeTint(ctx, seeker);

    this.drawTraces(ctx);
    this.drawBodies(ctx, t);
    this.drawDarkness(ctx, t, seeker);
    this.drawZones(ctx, t);
    this.drawPings(ctx);
    this.drawFx(ctx);
    this.drawBorder(ctx);
  }

  private findSeeker(): Ent | null {
    for (const e of this.ents.values()) {
      if (e.kind === 'player' && e.role === 'seeker') return e;
    }
    return null;
  }

  private drawFloor(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = COLORS.floor;
    ctx.fillRect(0, 0, CONFIG.ARENA_W, CONFIG.ARENA_H);
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 64; x < CONFIG.ARENA_W; x += 64) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, CONFIG.ARENA_H);
    }
    for (let y = 64; y < CONFIG.ARENA_H; y += 64) {
      ctx.moveTo(0, y);
      ctx.lineTo(CONFIG.ARENA_W, y);
    }
    ctx.stroke();
  }

  private drawObstacles(ctx: CanvasRenderingContext2D): void {
    for (const o of MAP.obstacles) {
      ctx.fillStyle = COLORS.obstacle;
      ctx.fillRect(o.x, o.y, o.w, o.h);
      ctx.strokeStyle = COLORS.obstacleEdge;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(o.x + 0.75, o.y + 0.75, o.w - 1.5, o.h - 1.5);
    }
  }

  private drawConeTint(ctx: CanvasRenderingContext2D, seeker: Ent): void {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(seeker.x, seeker.y);
    ctx.arc(
      seeker.x,
      seeker.y,
      CONFIG.FLASHLIGHT_RANGE,
      seeker.aim - CONFIG.FLASHLIGHT_HALF_ANGLE,
      seeker.aim + CONFIG.FLASHLIGHT_HALF_ANGLE,
    );
    ctx.closePath();
    const g = ctx.createRadialGradient(
      seeker.x,
      seeker.y,
      10,
      seeker.x,
      seeker.y,
      CONFIG.FLASHLIGHT_RANGE,
    );
    g.addColorStop(0, 'rgba(255, 190, 110, 0.10)');
    g.addColorStop(1, 'rgba(255, 190, 110, 0)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  private drawTraces(ctx: CanvasRenderingContext2D): void {
    for (const tr of this.traces) {
      const a = (1 - tr.age) * 0.35;
      ctx.fillStyle = `rgba(140, 210, 255, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, 3, 0, TAU);
      ctx.fill();
    }
  }

  private drawBodies(ctx: CanvasRenderingContext2D, t: number): void {
    // Ambient phantoms — scripted fake silhouettes everyone can see.
    for (const ph of phantomsAt(t)) {
      this.drawSilhouette(ctx, ph.x, ph.y, 0.4 + ph.wobble * 0.1, COLORS.wisp, COLORS.wispGlow);
    }
    for (const e of this.ents.values()) {
      if (e.vis <= 0.02) continue;
      if (e.kind === 'decoy') {
        this.drawSilhouette(ctx, e.x, e.y, Math.min(e.vis, 0.9), COLORS.wisp, COLORS.wispGlow);
        continue;
      }
      this.drawPlayer(ctx, e);
    }
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, e: Ent): void {
    const isSeeker = e.role === 'seeker';
    const fill = isSeeker ? COLORS.ember : COLORS.wisp;
    const glow = isSeeker ? COLORS.emberHot : COLORS.wispGlow;
    this.drawSilhouette(ctx, e.x, e.y, isSeeker ? Math.max(0.92, e.vis) : e.vis, fill, glow);

    if (isSeeker) {
      ctx.save();
      ctx.strokeStyle = COLORS.emberHot;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(
        e.x + Math.cos(e.aim) * (CONFIG.PLAYER_RADIUS - 2),
        e.y + Math.sin(e.aim) * (CONFIG.PLAYER_RADIUS - 2),
      );
      ctx.lineTo(
        e.x + Math.cos(e.aim) * (CONFIG.PLAYER_RADIUS + 8),
        e.y + Math.sin(e.aim) * (CONFIG.PLAYER_RADIUS + 8),
      );
      ctx.stroke();
      ctx.restore();
    }

    if (e.id === this.viewerId) {
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = isSeeker ? COLORS.ember : COLORS.wisp;
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(e.x, e.y, CONFIG.PLAYER_RADIUS + 6, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    if (this.shouldShowName(e)) {
      ctx.save();
      ctx.globalAlpha = 0.8 * Math.max(0.45, e.vis);
      ctx.fillStyle = isSeeker ? COLORS.ember : COLORS.bone;
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      const label = e.id === this.viewerId ? `${e.name} · you` : e.name;
      ctx.fillText(label, e.x, e.y - CONFIG.PLAYER_RADIUS - 9);
      ctx.restore();
    }
  }

  private shouldShowName(e: Ent): boolean {
    if (e.kind !== 'player') return false;
    if (this.phase === 'countdown' || this.phase === 'ended') return true;
    if (e.id === this.viewerId) return true;
    // A hunting seeker never sees names on shadows — decoys must stay plausible.
    if (this.viewerRole === 'seeker' && !this.viewerCaught) return e.role === 'seeker';
    return true;
  }

  private drawSilhouette(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    alpha: number,
    fill: string,
    glow: string,
  ): void {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.shadowColor = glow;
    ctx.shadowBlur = 18;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, CONFIG.PLAYER_RADIUS, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  private drawDarkness(ctx: CanvasRenderingContext2D, t: number, seeker: Ent | null): void {
    const o = this.octx;
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalCompositeOperation = 'source-over';
    o.clearRect(0, 0, CONFIG.ARENA_W, CONFIG.ARENA_H);
    // The round is darker than the reveal moments around it.
    const base = this.phase === 'playing' ? 0.9 : 0.62;
    o.fillStyle = `rgba(4, 5, 12, ${base})`;
    o.fillRect(0, 0, CONFIG.ARENA_W, CONFIG.ARENA_H);

    o.globalCompositeOperation = 'destination-out';

    // Static lights, with the shared deterministic flicker.
    MAP.lights.forEach((l, i) => {
      const inten = this.phase === 'playing' ? lightIntensity(i, l.flicker, t) : 1;
      if (inten < 0.1) {
        this.eraseCircle(o, l.x, l.y, l.r * 0.2, 0.12); // a dying bulb still smoulders
        return;
      }
      this.eraseCircle(o, l.x, l.y, l.r * inten, 0.92 * inten);
    });

    // You can always see yourself.
    const self = this.ents.get(this.viewerId);
    if (self) this.eraseCircle(o, self.x, self.y, 44, 0.55);

    // The seeker's flashlight cone and close-range senses.
    if (seeker) {
      o.save();
      o.beginPath();
      o.moveTo(seeker.x, seeker.y);
      o.arc(
        seeker.x,
        seeker.y,
        CONFIG.FLASHLIGHT_RANGE,
        seeker.aim - CONFIG.FLASHLIGHT_HALF_ANGLE,
        seeker.aim + CONFIG.FLASHLIGHT_HALF_ANGLE,
      );
      o.closePath();
      o.clip();
      const g = o.createRadialGradient(
        seeker.x,
        seeker.y,
        16,
        seeker.x,
        seeker.y,
        CONFIG.FLASHLIGHT_RANGE,
      );
      g.addColorStop(0, 'rgba(0,0,0,0.92)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      o.fillStyle = g;
      o.fillRect(
        seeker.x - CONFIG.FLASHLIGHT_RANGE,
        seeker.y - CONFIG.FLASHLIGHT_RANGE,
        CONFIG.FLASHLIGHT_RANGE * 2,
        CONFIG.FLASHLIGHT_RANGE * 2,
      );
      o.restore();
      this.eraseCircle(o, seeker.x, seeker.y, CONFIG.NEAR_SIGHT_RADIUS, 0.5);
    }

    // Visible entities punch through the dark in proportion to their visibility.
    for (const e of this.ents.values()) {
      if (e.vis <= 0.02) continue;
      this.eraseCircle(o, e.x, e.y, 26, 0.75 * e.vis);
    }

    ctx.drawImage(this.overlay, 0, 0);
  }

  private eraseCircle(
    o: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    alpha: number,
  ): void {
    if (r <= 0) return;
    const g = o.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(0,0,0,${clamp(alpha, 0, 1).toFixed(3)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    o.fillStyle = g;
    o.beginPath();
    o.arc(x, y, r, 0, TAU);
    o.fill();
  }

  private drawZones(ctx: CanvasRenderingContext2D, t: number): void {
    for (const z of shadowZonesAt(t)) {
      const g = ctx.createRadialGradient(z.x, z.y, z.r * 0.15, z.x, z.y, z.r);
      g.addColorStop(0, 'rgba(3, 2, 10, 0.62)');
      g.addColorStop(0.8, 'rgba(3, 2, 10, 0.5)');
      g.addColorStop(1, 'rgba(3, 2, 10, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.r, 0, TAU);
      ctx.fill();
      // The rim marks the exact radius the server uses for hiding.
      ctx.strokeStyle = 'rgba(124, 108, 240, 0.07)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.r * 0.92, 0, TAU);
      ctx.stroke();
    }
  }

  private drawPings(ctx: CanvasRenderingContext2D): void {
    for (const p of this.pings) {
      const a = (1 - p.age) * 0.9;
      const r = 7 + p.age * 6;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = COLORS.ember;
      ctx.lineWidth = 2;
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.PI / 4);
      ctx.strokeRect(-r / 2, -r / 2, r, r);
      ctx.restore();
    }
  }

  private drawFx(ctx: CanvasRenderingContext2D): void {
    const nowMs = performance.now();
    this.fx = this.fx.filter((f) => nowMs - f.born < FX_DURATION[f.type]);
    for (const f of this.fx) {
      const age = (nowMs - f.born) / FX_DURATION[f.type];
      const fade = 1 - age;
      ctx.save();
      switch (f.type) {
        case 'pulse': {
          ctx.globalAlpha = fade * 0.7;
          ctx.strokeStyle = COLORS.ember;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(f.x, f.y, 24 + age * CONFIG.PULSE_RADIUS, 0, TAU);
          ctx.stroke();
          break;
        }
        case 'catch': {
          ctx.globalAlpha = fade;
          ctx.strokeStyle = COLORS.blood;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(f.x, f.y, 10 + age * 70, 0, TAU);
          ctx.stroke();
          ctx.globalAlpha = fade * 0.5;
          ctx.fillStyle = COLORS.blood;
          ctx.beginPath();
          ctx.arc(f.x, f.y, 12 * fade, 0, TAU);
          ctx.fill();
          break;
        }
        case 'decoyPop': {
          ctx.globalAlpha = fade * 0.85;
          ctx.strokeStyle = COLORS.wispGlow;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(f.x, f.y, 8 + age * 40, 0, TAU);
          ctx.stroke();
          break;
        }
        case 'tagWhiff': {
          ctx.globalAlpha = fade * 0.4;
          ctx.strokeStyle = COLORS.bone;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(f.x, f.y, 6 + age * 20, 0, TAU);
          ctx.stroke();
          break;
        }
        case 'decoyPlaced': {
          ctx.globalAlpha = fade * 0.8;
          ctx.strokeStyle = COLORS.wisp;
          ctx.setLineDash([3, 4]);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(f.x, f.y, 10 + age * 26, 0, TAU);
          ctx.stroke();
          break;
        }
      }
      ctx.restore();
    }
  }

  private drawBorder(ctx: CanvasRenderingContext2D): void {
    ctx.strokeStyle = COLORS.obstacleEdge;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, CONFIG.ARENA_W - 2, CONFIG.ARENA_H - 2);
  }
}
