import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import type { World } from '@robots/sim-core';
import { interpolateState } from './interpolate';
import { PIXELS_PER_METER, toScreen } from './units';

/** Load ratio stops for the X-ray colors: blue at rest, yellow at 65%, white-hot at 100%, red past 150%. */
const STOPS: readonly [number, number][] = [
  [0, 0x1d3dff],
  [0.3, 0x18b4ff],
  [0.65, 0xffd23a],
  [1, 0xfff6e8],
  [1.5, 0xff3420],
];

function mixColor(a: number, b: number, t: number): number {
  const ch = (c: number, s: number): number => (c >> s) & 255;
  const m = (s: number): number => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}

/** The X-ray color of a seam at a load ratio. */
export function loadColor(ratio: number): number {
  if (ratio <= 0) return STOPS[0]![1];
  for (let i = 1; i < STOPS.length; i++) {
    const [r1, c1] = STOPS[i]!;
    const [r0, c0] = STOPS[i - 1]!;
    if (ratio <= r1) return mixColor(c0, c1, (ratio - r0) / (r1 - r0));
  }
  return STOPS[STOPS.length - 1]![1];
}

/** A seam as the view draws it this frame, for the hover readout. */
export interface SeamUnderPointer {
  robot: number;
  a: string;
  b: string;
  load: number;
  rating: number;
  ratio: number;
  fatigue: number;
}

type Bond = ReturnType<World['bondView']>[number];
interface Pose {
  x: number;
  y: number;
  c: number;
  s: number;
}

/** One body's seams as last solved, and its X-ray bars (one sprite a seam, in the body's own frame). */
interface BodySeams {
  body: number;
  robot: number;
  bonds: Bond[];
  root: Container;
  bars: Sprite[];
  glows: Sprite[];
  /** Bars over what they hold, which pulse. */
  over: Sprite[];
}

/** Ticks between reads of the loads: the sim solves each robot 10 times a second. */
const REFRESH = 6;

/**
 * Stress (prototype): draws every robot's seams under the `structure` rule. Always: cracks on tired seams (a hairline
 * past 25% fatigue, a wide crack past 60% that glows orange while loaded past its rating). With the X-ray on: robots
 * dim, and every seam is a bar across its joint colored by load over rating (blue, yellow, white-hot, red), cracks
 * in white. The loads are read only as often as the sim solves them, and the bars are sprites that move with their
 * body: a titan has thousands of seams, and drawing each one anew every frame was most of the frame. Cosmetic only:
 * Math.random and frame time are fine here.
 */
export class StressView {
  readonly root = new Container();
  private readonly bars = new Container();
  private readonly g = new Graphics();
  private t = 0;
  xray = false;
  /** The seam nearest the pointer (world meters) within half a cell, found while drawing. */
  hovered: SeamUnderPointer | undefined;
  private seams = new Map<number, BodySeams>();
  private world: World | undefined;
  private readAt = -1;
  private barsShown = false;

  constructor() {
    this.root.addChild(this.bars, this.g);
  }

  draw(world: World, alpha: number, dt: number, pointer: { x: number; y: number } | undefined): void {
    const g = this.g;
    g.clear();
    this.t += dt;
    this.hovered = undefined;
    if (!world.structure) {
      if (this.seams.size > 0) this.clear();
      return;
    }
    if (world !== this.world || world.tick < this.readAt || world.tick >= this.readAt + REFRESH || this.xray !== this.barsShown) this.read(world);
    this.bars.visible = this.xray;
    const pulse = 0.75 + 0.25 * Math.sin(this.t * 18);
    let bestD = 0.5 * 0.5;
    for (const s of this.seams.values()) {
      const pose = this.poseOf(world, s.body, alpha);
      s.root.visible = pose !== undefined;
      if (!pose) continue;
      if (this.xray) {
        const at = toScreen(pose);
        s.root.position.set(at.x, at.y);
        s.root.rotation = -Math.atan2(pose.s, pose.c);
        for (const bar of s.over) bar.alpha = 0.95 * pulse;
      }
      for (const b of s.bonds) if (b.fatigue > 0.25) this.crack(b, pose);
      if (!pointer) continue;
      const dx = pointer.x - pose.x;
      const dy = pointer.y - pose.y;
      const px = pose.c * dx + pose.s * dy;
      const py = -pose.s * dx + pose.c * dy;
      for (const b of s.bonds) {
        const d = (px - b.lx) * (px - b.lx) + (py - b.ly) * (py - b.ly);
        if (d < bestD) {
          bestD = d;
          this.hovered = { robot: s.robot, a: b.a, b: b.b, load: b.load, rating: b.rating, ratio: b.ratio, fatigue: b.fatigue };
        }
      }
    }
  }

  /** Seams cracking under load throw a few sparks a second: where, for the effects layer. */
  sparkSpots(world: World): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    if (!world.structure || world !== this.world) return out;
    for (const s of this.seams.values()) {
      for (const b of s.bonds) if (b.fatigue > 0.6 && b.ratio > 1) out.push(this.spot(world, b));
    }
    return out;
  }

  /** Where each robot groans: its worst seam, when that is over its rating (the creak sound), with its load ratio. */
  groanSpots(world: World): { x: number; y: number; ratio: number }[] {
    if (!world.structure || world !== this.world) return [];
    const worst = new Map<number, Bond>();
    for (const s of this.seams.values()) {
      for (const b of s.bonds) if (b.ratio > 1 && b.ratio > (worst.get(s.robot)?.ratio ?? 0)) worst.set(s.robot, b);
    }
    return [...worst.values()].map((b) => ({ ...this.spot(world, b), ratio: b.ratio }));
  }

  /** Reads every robot's seams as last solved, sorts them by body and, with the X-ray on, colors their bars. */
  private read(world: World): void {
    this.world = world;
    this.readAt = world.tick;
    this.barsShown = this.xray;
    const seen = new Set<number>();
    for (const robot of world.robots) {
      const lists = new Map<number, Bond[]>();
      for (const b of world.bondView(robot.id)) {
        const list = lists.get(b.body);
        if (list) list.push(b);
        else lists.set(b.body, [b]);
      }
      for (const [body, bonds] of lists) {
        seen.add(body);
        let s = this.seams.get(body);
        if (!s) {
          s = { body, robot: robot.id, bonds, root: new Container(), bars: [], glows: [], over: [] };
          this.bars.addChild(s.root);
          this.seams.set(body, s);
        }
        s.robot = robot.id;
        s.bonds = bonds;
        if (this.xray) this.color(s);
      }
    }
    for (const [body, s] of this.seams) {
      if (seen.has(body)) continue;
      s.root.destroy({ children: true });
      this.seams.delete(body);
    }
  }

  private color(s: BodySeams): void {
    s.over = [];
    let hot = 0;
    s.bonds.forEach((b, i) => {
      const over = b.ratio > 1;
      const tint = loadColor(b.ratio);
      const bar = (s.bars[i] ??= this.sprite(s.root));
      this.place(bar, b, 0.84, over ? 0.275 : 0.22);
      bar.tint = tint;
      bar.alpha = 0.95;
      if (over) s.over.push(bar);
      if (b.ratio <= 0.65) return;
      // A soft glow over hot seams.
      const glow = (s.glows[hot++] ??= this.sprite(s.root));
      this.place(glow, b, 1.1, 0.57);
      glow.tint = tint;
      glow.alpha = 0.18 * Math.min(1, b.ratio);
    });
    for (const [list, used] of [[s.bars, s.bonds.length], [s.glows, hot]] as const) for (let i = used; i < list.length; i++) (list[i] as Sprite).visible = false;
  }

  private sprite(root: Container): Sprite {
    const sprite = new Sprite(Texture.WHITE);
    sprite.anchor.set(0.5);
    root.addChild(sprite);
    return sprite;
  }

  /** Lays a sprite along a seam's joint line, in its body's frame (`long` and `wide` in meters). */
  private place(sprite: Sprite, b: Bond, long: number, wide: number): void {
    const at = toScreen({ x: b.lx, y: b.ly });
    sprite.position.set(at.x, at.y);
    // Along the joint: a quarter turn from the seam's normal (screen y points down).
    sprite.rotation = Math.atan2(-b.lny, b.lnx) + Math.PI / 2;
    sprite.width = long * PIXELS_PER_METER;
    sprite.height = wide * PIXELS_PER_METER;
    sprite.visible = true;
  }

  /** A jagged crack along a tired seam: a few kinks, the same every frame. */
  private crack(b: Bond, pose: Pose): void {
    const g = this.g;
    const wx = pose.x + pose.c * b.lx - pose.s * b.ly;
    const wy = pose.y + pose.s * b.lx + pose.c * b.ly;
    const nx = pose.c * b.lnx - pose.s * b.lny;
    const ny = pose.s * b.lnx + pose.c * b.lny;
    const a = toScreen({ x: wx + ny * 0.42, y: wy - nx * 0.42 });
    const e = toScreen({ x: wx - ny * 0.42, y: wy + nx * 0.42 });
    const wide = b.fatigue > 0.6;
    const kinks = 5;
    const jag = (wide ? 0.09 : 0.05) * PIXELS_PER_METER;
    g.moveTo(a.x, a.y);
    for (let k = 1; k < kinks; k++) {
      const u = k / kinks;
      const side = (k % 2 === 0 ? 1 : -1) * jag;
      g.lineTo(a.x + (e.x - a.x) * u + nx * side, a.y + (e.y - a.y) * u - ny * side);
    }
    g.lineTo(e.x, e.y);
    const hot = wide && b.ratio > 1;
    const color = this.xray ? 0xffffff : hot ? 0xff8a2a : 0x14110f;
    g.stroke({ color, width: wide ? 3 : 1.4, alpha: this.xray ? 0.95 : hot ? 0.75 + 0.25 * Math.sin(this.t * 22) : 0.85 });
    if (hot && !this.xray) g.moveTo(a.x, a.y).lineTo(e.x, e.y).stroke({ color: 0xff6a1a, width: 9, alpha: 0.25, cap: 'round' });
  }

  private poseOf(world: World, body: number, alpha: number): Pose | undefined {
    if (!world.physics.hasBody(body)) return undefined;
    const st = interpolateState(world.physics.prevState(body), world.physics.state(body), alpha);
    return { x: st.x, y: st.y, c: Math.cos(st.angle), s: Math.sin(st.angle) };
  }

  /** Where a seam is now (world meters), or where it was solved when its body is gone. */
  private spot(world: World, b: Bond): { x: number; y: number } {
    const p = this.poseOf(world, b.body, 1);
    return p ? { x: p.x + p.c * b.lx - p.s * b.ly, y: p.y + p.s * b.lx + p.c * b.ly } : { x: b.x, y: b.y };
  }

  private clear(): void {
    for (const s of this.seams.values()) s.root.destroy({ children: true });
    this.seams.clear();
    this.readAt = -1;
  }
}

/** The X-ray's key, in screen pixels: a color bar from 0 to 160% of rating with its marks. */
export function xrayLegend(): Container {
  const root = new Container();
  const g = new Graphics();
  const w = 260;
  const h = 12;
  g.roundRect(-10, -26, w + 20, 62, 6).fill({ color: 0x0b0d12, alpha: 0.72 });
  const steps = 64;
  for (let i = 0; i < steps; i++) g.rect((i * w) / steps, 0, w / steps + 0.5, h).fill(loadColor((1.6 * i) / steps));
  root.addChild(g);
  const style = { fontFamily: 'monospace', fontSize: 11, fill: 0xe8eef5 };
  const title = new Text({ text: 'X-ray  [/]   seam load / what it holds', style });
  title.position.set(0, -20);
  root.addChild(title);
  for (const [r, label] of [[0, '0%'], [0.65, '65%'], [1, '100%'], [1.5, '150%+']] as const) {
    const x = (r / 1.6) * w;
    g.rect(x - 0.5, h, 1, 4).fill(0xe8eef5);
    const t = new Text({ text: label, style });
    t.position.set(Math.min(w - 30, Math.max(0, x - 10)), h + 4);
    root.addChild(t);
  }
  const cracks = new Text({ text: 'white lines: cracks', style: { ...style, fill: 0xffffff } });
  cracks.position.set(w - 120, -20);
  root.addChild(cracks);
  return root;
}

/** The hover readout of a seam, as lines. */
export function seamText(s: SeamUnderPointer): string {
  const pct = Math.round(100 * s.ratio);
  const kn = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)} kN` : `${Math.round(n)} N`);
  // Fatigue per second at this load (as the sim grows it): 0.05 * ratio^4, and none at or under 100%.
  const r2 = s.ratio * s.ratio;
  const rate = s.ratio > 1 ? 0.05 * r2 * r2 : 0;
  const left = rate > 0 ? (1 - s.fatigue) / rate : Infinity;
  const when = s.ratio > 2.5 ? 'snapping now' : left < 3600 ? `snaps in about ${left < 10 ? left.toFixed(1) : Math.round(left)} s at this load` : 'holds at this load';
  const state = s.fatigue > 0.6 ? 'cracked' : s.fatigue > 0.25 ? 'cracking' : 'sound';
  return `${s.a} to ${s.b}\nworst face ${kn(s.load)} of the ${kn(s.rating)} it holds (${pct}%)\nfatigue ${Math.round(100 * s.fatigue)}%, ${state}\n${when}`;
}
