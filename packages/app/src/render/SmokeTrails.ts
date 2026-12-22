import { Graphics } from 'pixi.js';
import type { PartInstance, Robot, World } from '@robots/sim-core';
import { interpolateState } from './interpolate';
import { toScreen } from './units';

/** Where a part's cell center is drawn this frame, interpolated with its body, in meters (and its body's velocity). */
export function partScreenPos(world: World, robot: Robot, part: PartInstance, alpha: number): { x: number; y: number; vx: number; vy: number } | undefined {
  const g = robot.groups[part.group];
  if (!g) return undefined;
  const s = interpolateState(world.physics.prevState(g.bodyId), world.physics.state(g.bodyId), alpha);
  const c = Math.cos(s.angle);
  const n = Math.sin(s.angle);
  return { x: s.x + c * part.localX - n * part.localY, y: s.y + n * part.localX + c * part.localY, vx: s.vx, vy: s.vy };
}

interface Puff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  life: number;
  size: number;
  dark: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  life: number;
  size: number;
  color: number;
}

/** Puffs alive at once at most. */
const CAP = 2500;
/** Sparks alive at once at most. */
const MAX_SPARKS = 400;
/** A robot with more parts than this has its emitters sampled: each frame looks at about this many of its parts. */
const SAMPLE = 400;
/** Parts under this share of health smoke; under DARK it is black smoke. */
const SMOKES_BELOW = 0.7;
const DARK_BELOW = 0.3;

/**
 * The look of the world rule Limping: every part under 70 percent health puffs smoke, more the more it is hurt, grey
 * turning black under 30 percent, and a sputtering part (`World.sputteringNow`) throws a burst of sparks. Puffs live in
 * world space and drift up and grow, so a moving robot draws a trail across the sky. Pooled and capped; a titan's
 * parts are sampled. Drawn only while the rule is on, so a fight without it looks as it did. Smoke goes behind the
 * robots (`back`), sparks in front (`front`). Cosmetic only: Math.random is fine here, the app is not the sim.
 */
export class SmokeTrails {
  readonly back = new Graphics();
  readonly front = new Graphics();
  private puffs: Puff[] = [];
  private sparks: Spark[] = [];
  /** Where each big robot's sampling walk is up to, by robot id. */
  private readonly cursor = new Map<number, number>();

  clear(): void {
    this.puffs = [];
    this.sparks = [];
    this.back.clear();
    this.front.clear();
  }

  draw(world: World, alpha: number, dt: number): void {
    const g = this.back.clear();
    const f = this.front.clear();
    if (world.limpOn) {
      this.emit(world, alpha, dt);
      this.throwSparks(world, alpha, dt);
    }
    if (this.puffs.length > 0) {
      this.puffs = this.puffs.filter((p) => {
        p.t += dt;
        if (p.t >= p.life) return false;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.exp(-1.6 * dt);
        p.vy = p.vy * Math.exp(-1.6 * dt) + 0.9 * dt;
        return true;
      });
      for (const p of this.puffs) {
        const s = toScreen(p);
        const k = p.t / p.life;
        const r = p.size * (0.5 + k * 1.6);
        const shade = Math.round(150 - 110 * p.dark);
        const color = (shade << 16) | (shade << 8) | Math.min(255, shade + 8);
        g.circle(s.x, s.y, r).fill({ color, alpha: (0.42 + 0.25 * p.dark) * (1 - k) * Math.min(1, p.t * 8) });
      }
    }
    if (this.sparks.length > 0) {
      this.sparks = this.sparks.filter((p) => {
        p.t += dt;
        if (p.t >= p.life) return false;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy -= 12 * dt;
        p.vx *= Math.exp(-1.5 * dt);
        p.vy *= Math.exp(-1.5 * dt);
        return true;
      });
      for (const p of this.sparks) {
        const s = toScreen(p);
        const k = p.t / p.life;
        const tail = toScreen({ x: p.x - p.vx * 0.04, y: p.y - p.vy * 0.04 });
        f.moveTo(tail.x, tail.y).lineTo(s.x, s.y).stroke({ color: p.color, width: p.size * (1 - k * 0.5), alpha: 1 - k });
      }
    }
  }

  private emit(world: World, alpha: number, dt: number): void {
    for (const robot of world.robots) {
      const n = robot.parts.size;
      if (n === 0) continue;
      // A big robot: look at SAMPLE parts this frame, scaling their rates up so the whole still puffs as much.
      const scale = n > SAMPLE ? n / SAMPLE : 1;
      const start = n > SAMPLE ? (this.cursor.get(robot.id) ?? 0) % n : 0;
      const look = Math.min(n, SAMPLE);
      if (n > SAMPLE) this.cursor.set(robot.id, start + look);
      let i = 0;
      for (const part of robot.parts.values()) {
        const idx = i++;
        if (n > SAMPLE && (idx - start + n) % n >= look) continue;
        const h = part.def.health > 0 ? part.health / part.def.health : 1;
        if (h >= SMOKES_BELOW) continue;
        if (this.puffs.length >= CAP) return;
        // Puffs a second: a few just under 70 percent, a lot near 0. Many small dark wisps (big pale discs read as soap
        // bubbles at close zoom).
        const rate = (6 + 24 * (1 - h / SMOKES_BELOW)) * scale;
        if (Math.random() > rate * dt) continue;
        const at = partScreenPos(world, robot, part, alpha);
        if (!at) continue;
        const dark = h < DARK_BELOW ? 0.8 : 0.45 + 0.3 * (1 - h / SMOKES_BELOW);
        this.puffs.push({
          x: at.x + (Math.random() - 0.5) * 0.5,
          y: at.y + (Math.random() - 0.5) * 0.5,
          // The puff leaves with a little of the part's speed, so it lags behind: a trail.
          vx: at.vx * 0.15 + (Math.random() - 0.5) * 0.6,
          vy: at.vy * 0.15 + 0.4 + Math.random() * 0.6,
          t: 0,
          life: 1.2 + Math.random() * 1.0,
          size: 2.5 + Math.random() * 2.5,
          dark,
        });
      }
    }
  }

  /** Sputtering parts (cut out this tick) throw a burst of sparks. */
  private throwSparks(world: World, alpha: number, dt: number): void {
    for (const robot of world.robots) {
      for (const part of robot.parts.values()) {
        if (part.status?.sputter === undefined || !world.sputteringNow(part)) continue;
        if (this.sparks.length >= MAX_SPARKS || Math.random() > dt * 40) continue;
        const at = partScreenPos(world, robot, part, alpha);
        if (!at) continue;
        // A burst big enough to catch the eye: a cut out lasts only 2 to 6 ticks.
        for (let k = 0; k < 10; k++) {
          const a = Math.random() * Math.PI * 2;
          const v = 4 + Math.random() * 9;
          this.sparks.push({ x: at.x, y: at.y, vx: at.vx + Math.cos(a) * v, vy: at.vy + Math.sin(a) * v, t: 0, life: 0.35 + Math.random() * 0.4, size: 3 + Math.random() * 2.5, color: Math.random() < 0.5 ? 0xfff3b0 : 0xffa030 });
        }
      }
    }
  }
}
