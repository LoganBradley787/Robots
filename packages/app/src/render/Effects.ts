import { Container, Graphics } from 'pixi.js';
import { PIXELS_PER_METER, toScreen } from './units';

/** One short-lived visual. `t` counts up in seconds; the effect is removed after `life`. */
interface Effect {
  g: Graphics;
  t: number;
  life: number;
  draw(g: Graphics, t: number): void;
}

const FLASH = 0xfff1b8;
const FIRE = 0xff9a3c;
const SMOKE = 0x57514c;
const DUST = 0x8a8178;
const LASER_RED = 0xff1630;
const LASER_HOT = 0xff8a6a;
const BOLT_BLUE = 0x4fc8ff;
const BOLT_PALE = 0xd6f4ff;
const POOF = 0x8fa3b0;

/**
 * Cosmetic effects on top of the robots, driven by world events (M6): a blast's flash, fireball, shock ring, and
 * smoke; a puff where a part breaks. Nothing here touches the simulation, so wall-clock time and Math.random are
 * fine. Positions are in meters (physics frame).
 */
export class Effects {
  readonly root = new Container();
  private readonly live: Effect[] = [];

  explosion(x: number, y: number, radius: number): void {
    const p = toScreen({ x, y });
    const r = radius * PIXELS_PER_METER;
    this.add(p, 0.12, (g, t) => {
      const k = t / 0.12;
      g.circle(0, 0, r * (0.35 + 0.3 * k)).fill({ color: FLASH, alpha: 0.9 * (1 - k) });
    });
    this.add(p, 0.45, (g, t) => {
      const k = t / 0.45;
      g.circle(0, 0, r * (0.25 + 0.45 * Math.sqrt(k))).fill({ color: FIRE, alpha: 0.75 * (1 - k) ** 1.5 });
    });
    this.add(p, 0.35, (g, t) => {
      const k = t / 0.35;
      g.circle(0, 0, r * (0.3 + 1.1 * k)).stroke({ color: FLASH, width: 3 * (1 - k) + 1, alpha: 0.6 * (1 - k) });
    });
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = (0.4 + Math.random() * 0.8) * r;
      const size = (0.15 + Math.random() * 0.2) * r;
      const life = 1 + Math.random() * 0.8;
      this.add(p, life, (g, t) => {
        const k = t / life;
        const drift = 1 - (1 - k) ** 2;
        // Screen y points down: smoke rises, so it drifts toward negative y.
        g.circle(Math.cos(a) * speed * drift, Math.sin(a) * speed * drift * 0.6 - r * 0.6 * k, size * (0.6 + 0.8 * k)).fill({ color: SMOKE, alpha: 0.55 * (1 - k) });
      });
    }
  }

  /**
   * Ion burst: a violet flash and a ring that grows to the burst's radius and hangs there a moment, so the reach of
   * the cut is seen; gold for a surge. Crackles of arcs inside it.
   */
  ionBurst(x: number, y: number, radius: number, surge: boolean): void {
    const p = toScreen({ x, y });
    const r = radius * PIXELS_PER_METER;
    const color = surge ? 0xffc94a : 0xb26bff;
    const core = surge ? 0xfff3c4 : 0xe9d6ff;
    this.add(p, 0.15, (g, t) => {
      const k = t / 0.15;
      g.circle(0, 0, r * (0.15 + 0.25 * k)).fill({ color: core, alpha: 0.9 * (1 - k) });
    });
    this.add(p, 0.9, (g, t) => {
      const k = t / 0.9;
      const grow = Math.min(1, k / 0.25);
      g.circle(0, 0, r * grow).fill({ color, alpha: 0.12 * (1 - k) }).stroke({ color, width: 3, alpha: 0.85 * (1 - k * k) });
    });
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const len = (0.4 + Math.random() * 0.6) * r;
      const life = 0.2 + Math.random() * 0.25;
      this.add(p, life, (g, t) => {
        const k = t / life;
        g.moveTo(0, 0);
        const steps = 4;
        for (let j = 1; j <= steps; j++) {
          const d = (len * j) / steps;
          const off = (Math.random() - 0.5) * 0.25 * r;
          g.lineTo(Math.cos(a) * d - Math.sin(a) * off, Math.sin(a) * d + Math.cos(a) * off);
        }
        g.stroke({ color: core, width: 2, alpha: 0.9 * (1 - k) });
      });
    }
  }

  /** A part broke: a small burst of dust and a few chips. */
  breakPuff(x: number, y: number): void {
    const p = toScreen({ x, y });
    const r = 0.6 * PIXELS_PER_METER;
    this.add(p, 0.5, (g, t) => {
      const k = t / 0.5;
      g.circle(0, 0, r * (0.4 + 0.6 * k)).fill({ color: DUST, alpha: 0.5 * (1 - k) });
    });
    for (let i = 0; i < 4; i++) {
      const vx = (Math.random() - 0.5) * 4 * r;
      const vy = -(0.5 + Math.random()) * 2.5 * r;
      const life = 0.5 + Math.random() * 0.3;
      this.add(p, life, (g, t) => {
        // A chip flies out and falls (screen y down is +).
        g.rect(vx * t - 2, vy * t + 9 * r * t * t - 2, 4, 4).fill({ color: DUST, alpha: 1 - t / life });
      });
    }
  }

  /** A terrain cell crumbled: a puff and a few grains in its material's color. */
  dirt(x: number, y: number, color: number, big = false): void {
    const p = toScreen({ x, y });
    const r = (big ? 1.2 : 0.55) * PIXELS_PER_METER;
    this.add(p, 0.6, (g, t) => {
      const k = t / 0.6;
      g.circle(0, -r * 0.3 * k, r * (0.5 + 0.7 * k)).fill({ color: DUST, alpha: 0.45 * (1 - k) });
    });
    for (let i = 0; i < (big ? 8 : 3); i++) {
      const vx = (Math.random() - 0.5) * 3 * r;
      const vy = -(0.3 + Math.random()) * 2 * r;
      const life = 0.4 + Math.random() * 0.4;
      const size = 2 + Math.random() * 3;
      this.add(p, life, (g, t) => {
        g.rect(vx * t - size / 2, vy * t + 9 * r * t * t - size / 2, size, size).fill({ color, alpha: 1 - t / life });
      });
    }
  }

  /** A decoupler fired: a quick spark at its release face. */
  spark(x: number, y: number): void {
    const p = toScreen({ x, y });
    const r = 0.4 * PIXELS_PER_METER;
    this.add(p, 0.18, (g, t) => {
      const k = t / 0.18;
      g.circle(0, 0, r * (0.5 + k)).fill({ color: FLASH, alpha: 0.8 * (1 - k) });
    });
  }

  /**
   * Combine: a guest docked, CLANK: a white flash, a blue ring snapping shut, and a burst of sparks off the seam.
   */
  clank(x: number, y: number): void {
    const p = toScreen({ x, y });
    const r = PIXELS_PER_METER;
    this.add(p, 0.14, (g, t) => {
      const k = t / 0.14;
      g.circle(0, 0, r * (0.6 + 1.2 * k)).fill({ color: 0xffffff, alpha: 0.95 * (1 - k) });
    }, true);
    this.add(p, 0.4, (g, t) => {
      const k = t / 0.4;
      // A ring that closes in, the magnet clamping.
      g.circle(0, 0, r * (2.4 - 1.8 * k)).stroke({ color: BOLT_BLUE, width: 6 * (1 - k) + 1, alpha: 0.9 * (1 - k) });
      g.circle(0, 0, r * (0.4 + 2.5 * k)).stroke({ color: BOLT_PALE, width: 3, alpha: 0.7 * (1 - k) });
    }, true);
    const sparks = Array.from({ length: 22 }, () => ({ a: Math.random() * Math.PI * 2, speed: (3 + Math.random() * 5) * r, life: 0.25 + Math.random() * 0.35 }));
    this.add(p, 0.6, (g, t) => {
      for (const { a, speed, life } of sparks) {
        if (t >= life) continue;
        const k = t / life;
        const d = speed * t;
        const tail = Math.max(0, d - 0.3 * r);
        g.moveTo(Math.cos(a) * tail, Math.sin(a) * tail + 5 * r * t * t)
          .lineTo(Math.cos(a) * d, Math.sin(a) * d + 5 * r * t * t)
          .stroke({ color: 0xffe2a0, width: 3, alpha: 1 - k });
      }
    }, true);
  }

  /** Combine: a snap refused (the guest would overlap): a few red sparks. */
  refused(x: number, y: number): void {
    const p = toScreen({ x, y });
    const r = 0.5 * PIXELS_PER_METER;
    this.add(p, 0.3, (g, t) => {
      const k = t / 0.3;
      g.circle(0, 0, r * (0.4 + k)).stroke({ color: 0xff3030, width: 3, alpha: 1 - k });
    }, true);
  }

  /** A drill grinding a part: a few hot chips thrown off where the bit meets it, `seed` picks their way. */
  grind(x: number, y: number, seed: number): void {
    const p = toScreen({ x, y });
    for (let n = 0; n < 2; n++) {
      const a = ((seed * 7 + n * 3) % 16) * (Math.PI / 8);
      const v = (0.6 + ((seed + n) % 5) * 0.25) * PIXELS_PER_METER;
      this.add(p, 0.22, (g, t) => {
        const k = t / 0.22;
        g.circle(Math.cos(a) * v * k, -Math.sin(a) * v * k + 0.8 * PIXELS_PER_METER * k * k, 0.07 * PIXELS_PER_METER).fill({ color: n === 0 ? 0xffd27a : 0xff9a3c, alpha: 1 - k });
      }, true);
    }
  }

  /**
   * Stress: a seam snapped at (x, y), its normal (nx, ny) (meters, physics frame). A white flash along the seam, a
   * fan of hot sparks thrown out both ways across it, and a puff of dust.
   */
  snap(x: number, y: number, nx: number, ny: number): void {
    const p = toScreen({ x, y });
    const r = PIXELS_PER_METER;
    // Screen frame: y flipped.
    const sx = nx;
    const sy = -ny;
    const tx = -sy;
    const ty = sx;
    this.add(p, 0.16, (g, t) => {
      const k = t / 0.16;
      g.moveTo(-tx * r * 0.6, -ty * r * 0.6).lineTo(tx * r * 0.6, ty * r * 0.6).stroke({ color: 0xffffff, width: 10 * (1 - k) + 2, alpha: 1 - k, cap: 'round' });
      g.circle(0, 0, r * (0.3 + 0.9 * k)).fill({ color: FLASH, alpha: 0.7 * (1 - k) });
    }, true);
    for (let i = 0; i < 18; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const along = (Math.random() - 0.5) * 1.6;
      const speed = (3 + Math.random() * 7) * r;
      const vx = (sx * side + tx * along) * speed;
      const vy = (sy * side + ty * along) * speed;
      const life = 0.35 + Math.random() * 0.45;
      const color = Math.random() < 0.5 ? 0xffd27a : 0xfff4d8;
      this.add(p, life, (g, t) => {
        const k = t / life;
        const x1 = vx * t;
        const y1 = vy * t + 6 * r * t * t;
        g.moveTo(x1 - vx * 0.025, y1 - vy * 0.025).lineTo(x1, y1).stroke({ color, width: 2.2, alpha: 1 - k });
      }, true);
    }
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2;
      const life = 0.8 + Math.random() * 0.5;
      this.add(p, life, (g, t) => {
        const k = t / life;
        g.circle(Math.cos(a) * r * 0.8 * k, Math.sin(a) * r * 0.5 * k - r * 0.4 * k, r * (0.25 + 0.4 * k)).fill({ color: DUST, alpha: 0.45 * (1 - k) });
      });
    }
  }

  /** Stress: a cracked seam working under load: one small spark spat out of it. */
  creak(x: number, y: number): void {
    const p = toScreen({ x, y });
    const r = PIXELS_PER_METER;
    const a = Math.random() * Math.PI * 2;
    const speed = (1 + Math.random() * 2) * r;
    const life = 0.25 + Math.random() * 0.2;
    this.add(p, life, (g, t) => {
      const k = t / life;
      g.circle(Math.cos(a) * speed * t, Math.sin(a) * speed * t + 4 * r * t * t, 1.8).fill({ color: 0xffb347, alpha: 1 - k });
    }, true);
  }

  /** A shell hit something (M13): a tiny spark. */
  hit(x: number, y: number): void {
    const p = toScreen({ x, y });
    const r = 0.25 * PIXELS_PER_METER;
    this.add(p, 0.1, (g, t) => {
      const k = t / 0.1;
      g.circle(0, 0, r * (0.4 + k)).fill({ color: FLASH, alpha: 0.9 * (1 - k) });
    });
  }

  /**
   * A laser blew up (M14, Logan: "it explodes, cuz laser"): on top of the usual blast, a white flash, a red bloom, two
   * shock rings racing out, and a burst of sparks, all glowing (added light).
   */
  laserBlast(x: number, y: number, radius: number, bloom = LASER_RED, hot = LASER_HOT): void {
    const p = toScreen({ x, y });
    const r = radius * PIXELS_PER_METER;
    this.add(p, 0.16, (g, t) => {
      const k = t / 0.16;
      g.circle(0, 0, r * (1.2 + 2.2 * k)).fill({ color: 0xffffff, alpha: 0.95 * (1 - k) });
    }, true);
    this.add(p, 0.8, (g, t) => {
      const k = t / 0.8;
      g.circle(0, 0, r * (1.5 + 3 * Math.sqrt(k))).fill({ color: bloom, alpha: 0.55 * (1 - k) ** 1.4 });
      g.circle(0, 0, r * (0.8 + 1.5 * Math.sqrt(k))).fill({ color: hot, alpha: 0.65 * (1 - k) ** 2 });
    }, true);
    for (const [life, reach, color] of [[0.5, 8, 0xffffff], [0.8, 5.5, bloom]] as const) {
      this.add(p, life, (g, t) => {
        const k = t / life;
        g.circle(0, 0, r * (0.5 + reach * k)).stroke({ color, width: 12 * (1 - k) + 2, alpha: 0.85 * (1 - k) });
      }, true);
    }
    // 40 sparks in one drawing, each with its own direction, speed, and life.
    const sparks = Array.from({ length: 40 }, () => ({ a: Math.random() * Math.PI * 2, speed: (4 + Math.random() * 6) * r, life: 0.35 + Math.random() * 0.45 }));
    this.add(p, 0.8, (g, t) => {
      for (const { a, speed, life } of sparks) {
        if (t >= life) continue;
        const k = t / life;
        const d = speed * t * (1 - 0.4 * k);
        const tail = Math.max(0, d - 0.35 * r);
        g.moveTo(Math.cos(a) * tail, Math.sin(a) * tail + 4 * r * t * t)
          .lineTo(Math.cos(a) * d, Math.sin(a) * d + 4 * r * t * t)
          .stroke({ color: 0xffd890, width: 4, alpha: 1 - k });
      }
    }, true);
  }

  /** A charged gun fired (M15): a white flash and a light blue ring bursting off the barrel. `scale` 1 for a lance. */
  boltFlash(x: number, y: number, scale: number): void {
    const p = toScreen({ x, y });
    const r = scale * PIXELS_PER_METER;
    this.add(p, 0.14, (g, t) => {
      const k = t / 0.14;
      g.circle(0, 0, r * (0.8 + 1.6 * k)).fill({ color: 0xffffff, alpha: 0.9 * (1 - k) });
    }, true);
    this.add(p, 0.4, (g, t) => {
      const k = t / 0.4;
      g.circle(0, 0, r * (0.6 + 1.4 * Math.sqrt(k))).fill({ color: BOLT_BLUE, alpha: 0.5 * (1 - k) ** 1.5 });
      g.circle(0, 0, r * (0.5 + 3.5 * k)).stroke({ color: BOLT_PALE, width: 6 * (1 - k) + 1, alpha: 0.8 * (1 - k) });
    }, true);
  }

  /** A bolt took a part (M15): a blue-white burst and sparks, bigger the more it took. */
  boltHit(x: number, y: number, damage: number): void {
    const p = toScreen({ x, y });
    const r = (0.5 + Math.min(1.5, damage / 200)) * PIXELS_PER_METER;
    this.add(p, 0.12, (g, t) => {
      const k = t / 0.12;
      g.circle(0, 0, r * (0.5 + k)).fill({ color: 0xffffff, alpha: 0.9 * (1 - k) });
    }, true);
    this.add(p, 0.35, (g, t) => {
      const k = t / 0.35;
      g.circle(0, 0, r * (0.4 + 1.2 * Math.sqrt(k))).fill({ color: BOLT_BLUE, alpha: 0.55 * (1 - k) ** 1.5 });
    }, true);
    const sparks = Array.from({ length: 8 }, () => ({ a: Math.random() * Math.PI * 2, speed: (3 + Math.random() * 5) * r, life: 0.2 + Math.random() * 0.3 }));
    this.add(p, 0.5, (g, t) => {
      for (const { a, speed, life } of sparks) {
        if (t >= life) continue;
        const k = t / life;
        const d = speed * t * (1 - 0.4 * k);
        const tail = Math.max(0, d - 0.3 * r);
        g.moveTo(Math.cos(a) * tail, Math.sin(a) * tail + 4 * r * t * t)
          .lineTo(Math.cos(a) * d, Math.sin(a) * d + 4 * r * t * t)
          .stroke({ color: BOLT_PALE, width: 3, alpha: 1 - k });
      }
    }, true);
  }

  /** A charged gun was held too long (M15, Logan: "it just goes poof"): grey-blue puffs drifting off the barrel. */
  backfire(x: number, y: number, scale: number): void {
    const p = toScreen({ x, y });
    const r = scale * PIXELS_PER_METER;
    this.add(p, 0.2, (g, t) => {
      const k = t / 0.2;
      g.circle(0, 0, r * (0.5 + k)).fill({ color: BOLT_PALE, alpha: 0.5 * (1 - k) });
    }, true);
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = (0.6 + Math.random() * 1.2) * r;
      const size = (0.3 + Math.random() * 0.35) * r;
      const life = 0.8 + Math.random() * 0.7;
      this.add(p, life, (g, t) => {
        const k = t / life;
        const drift = 1 - (1 - k) ** 2;
        g.circle(Math.cos(a) * speed * drift, Math.sin(a) * speed * drift * 0.6 - r * 0.8 * k, size * (0.6 + 0.9 * k)).fill({ color: POOF, alpha: 0.6 * (1 - k) });
      });
    }
  }

  /** Advances every effect by `dt` seconds and drops finished ones. */
  update(dt: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const e = this.live[i] as Effect;
      e.t += dt;
      if (e.t >= e.life) {
        e.g.destroy();
        this.live.splice(i, 1);
        continue;
      }
      e.g.clear();
      e.draw(e.g, e.t);
    }
  }

  clear(): void {
    for (const e of this.live) e.g.destroy();
    this.live.length = 0;
  }

  private add(at: { x: number; y: number }, life: number, draw: (g: Graphics, t: number) => void, glow = false): void {
    const g = new Graphics();
    if (glow) g.blendMode = 'add';
    g.position.set(at.x, at.y);
    this.root.addChild(g);
    const e: Effect = { g, t: 0, life, draw };
    draw(g, 0);
    this.live.push(e);
  }
}
