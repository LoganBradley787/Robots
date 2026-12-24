import { Container, Graphics } from 'pixi.js';
import type { DrillView } from '@robots/sim-core';
import { PIXELS_PER_METER, toScreen } from './units';

const M = PIXELS_PER_METER;
const FLUTE = 0x23272e;
const EDGE = 0xe8edf2;
const HOT = 0xff8a2a;
const EARTH = 0x4a321d;
const DUST = 0x9a7046;
/** The bit on the drill's sprite, meters: how long its cone is, and how wide it is where it meets the collar. */
const CONE = 0.97;
const BASE = 0.56;
/** Turns of the flutes a second at full power, and how far apart they are (m). */
const SPIN = 5;
const PITCH = 0.19;

/**
 * Drills at work, drawn fresh every frame from `World.liveDrills`: the bit's flutes run toward its tip so it reads as
 * turning, a shadow and grit show on every dirt cell it is cutting, and the part it is grinding heats up, cracks and
 * shakes more the less of it is left, so it is plain what goes next. Read-only.
 */
export class DrillsView {
  readonly root = new Container();
  private readonly under = new Graphics();
  private readonly glow = new Graphics();
  private readonly over = new Graphics();
  private t = 0;

  constructor() {
    this.glow.blendMode = 'add';
    this.root.addChild(this.under, this.glow, this.over);
  }

  /** `dt`: sim time since the last frame (s), 0 while paused. */
  draw(drills: readonly DrillView[], dt: number): void {
    const { under, glow, over } = this;
    under.clear();
    glow.clear();
    over.clear();
    this.t += dt;
    drills.forEach((d, n) => {
      for (const [i, c] of d.dirt.entries()) this.cutDirt(d, c, n * 7 + i);
      if (d.part) this.cutPart(d, d.part, n);
      this.bit(d);
    });
  }

  /** The turning bit: dark flutes slanted across the cone, sliding to its tip, each with a light edge. */
  private bit(d: DrillView): void {
    const g = this.over;
    const slide = (this.t * SPIN * PITCH * 2 * d.on) % PITCH;
    // Meters back from the tip, and to its left, to the screen.
    const at = (back: number, side: number): { x: number; y: number } => toScreen({ x: d.x - d.dx * back - d.dy * side, y: d.y - d.dy * back + d.dx * side });
    const half = (back: number): number => (BASE * Math.max(0, Math.min(CONE, back))) / CONE;
    for (let back = CONE - slide; back > 0.08; back -= PITCH) {
      const lead = Math.max(0, back - 0.13);
      const a = at(back, half(back));
      const b = at(lead, -half(lead));
      const w = 0.075 * M * (0.4 + back);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ color: FLUTE, width: w, alpha: 0.9 });
      const c = at(back - 0.05, half(back - 0.05));
      const e = at(Math.max(0, lead - 0.05), -half(lead - 0.05));
      g.moveTo(c.x, c.y).lineTo(e.x, e.y).stroke({ color: EDGE, width: w * 0.35, alpha: 0.7 });
    }
  }

  /** A dirt cell under the bit: darkened, with grit streaming off it back past the drill. */
  private cutDirt(d: DrillView, c: { x: number; y: number }, seed: number): void {
    const p = toScreen(c);
    this.under.rect(p.x - M / 2, p.y - M / 2, M, M).fill({ color: EARTH, alpha: 0.45 });
    for (let k = 0; k < 3; k++) {
      const h = hash(seed * 31 + k * 17);
      const u = (this.t * (2.2 + h) + h * 5) % 1;
      const side = (hash(seed * 13 + k * 7) - 0.5) * 1.1;
      const back = u * 1.8;
      const g = toScreen({ x: c.x - d.dx * back - d.dy * side, y: c.y - d.dy * back + d.dx * side });
      this.under.circle(g.x, g.y, (0.06 + 0.07 * h) * M).fill({ color: k === 0 ? DUST : EARTH, alpha: 0.9 * (1 - u) });
    }
  }

  /** The part being ground: hot where the bit is, cracks that grow from there, all of it shaking. */
  private cutPart(d: DrillView, part: NonNullable<DrillView['part']>, n: number): void {
    const gone = Math.max(0, Math.min(1, 1 - part.left));
    const shake = 0.05 * M * gone;
    const p = toScreen({ x: part.x, y: part.y });
    const cx = p.x + Math.sin(this.t * 95 + n) * shake;
    const cy = p.y + Math.cos(this.t * 83 + n) * shake;
    const hit = toScreen({ x: part.hitX, y: part.hitY });
    // The cell it bites into, squared up with the drill.
    const corner = (a: number, b: number): number[] => [cx + (d.dx * a + d.dy * b) * M * 0.48, cy + (-d.dy * a + d.dx * b) * M * 0.48];
    this.glow.poly([...corner(1, 1), ...corner(1, -1), ...corner(-1, -1), ...corner(-1, 1)]).fill({ color: HOT, alpha: 0.12 + 0.5 * gone });
    this.glow.circle(hit.x, hit.y, (0.22 + 0.3 * gone) * M).fill({ color: 0xffd27a, alpha: 0.6 });
    const reach = (0.35 + 0.75 * gone) * M;
    for (let k = 0; k < 5; k++) {
      // Fanned out the way the drill points.
      const a = Math.atan2(-d.dy, d.dx) + (k - 2) * 0.55;
      const bend = (hash(n * 5 + k) - 0.5) * 0.9;
      const mx = hit.x + Math.cos(a) * reach * 0.5;
      const my = hit.y + Math.sin(a) * reach * 0.5;
      this.over.moveTo(hit.x, hit.y).lineTo(mx, my).lineTo(mx + Math.cos(a + bend) * reach * 0.5, my + Math.sin(a + bend) * reach * 0.5).stroke({ color: 0x15110d, width: 2 + 2 * gone, alpha: 0.9 });
    }
  }
}

/** 0 to 1 from an integer, the same every frame. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
}
