import { Container, Graphics, Text } from 'pixi.js';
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

/**
 * Stress (prototype): draws every robot's seams under the `structure` rule. Always: cracks on tired seams (a hairline
 * past 25% fatigue, a wide crack past 60% that glows orange while loaded past its rating). With the X-ray on: robots
 * dim, and every seam is a bar across its joint colored by load over rating (blue, yellow, white-hot, red), cracks
 * in white. Cosmetic only: Math.random and frame time are fine here.
 */
export class StressView {
  readonly root = new Container();
  private readonly g = new Graphics();
  private t = 0;
  xray = false;
  /** The seam nearest the pointer (world meters) within half a cell, found while drawing. */
  hovered: SeamUnderPointer | undefined;

  constructor() {
    this.root.addChild(this.g);
  }

  draw(world: World, alpha: number, dt: number, pointer: { x: number; y: number } | undefined): void {
    const g = this.g;
    g.clear();
    this.t += dt;
    this.hovered = undefined;
    if (!world.structure) return;
    let bestD = 0.5 * 0.5;
    for (const robot of world.robots) {
      const bonds = world.bondView(robot.id);
      if (bonds.length === 0) continue;
      const poses = new Map<number, { x: number; y: number; c: number; s: number }>();
      for (const b of bonds) {
        let pose = poses.get(b.body);
        if (!pose) {
          if (!world.physics.hasBody(b.body)) continue;
          const st = interpolateState(world.physics.prevState(b.body), world.physics.state(b.body), alpha);
          pose = { x: st.x, y: st.y, c: Math.cos(st.angle), s: Math.sin(st.angle) };
          poses.set(b.body, pose);
        }
        const wx = pose.x + pose.c * b.lx - pose.s * b.ly;
        const wy = pose.y + pose.s * b.lx + pose.c * b.ly;
        const nx = pose.c * b.lnx - pose.s * b.lny;
        const ny = pose.s * b.lnx + pose.c * b.lny;
        // The seam's ends along the joint line (world meters), then on screen.
        const tx = -ny;
        const ty = nx;
        const a = toScreen({ x: wx - tx * 0.42, y: wy - ty * 0.42 });
        const e = toScreen({ x: wx + tx * 0.42, y: wy + ty * 0.42 });
        const ax = a.x;
        const ay = a.y;
        const bx = e.x;
        const by = e.y;
        // Across the seam on screen (y flipped).
        const sx = nx;
        const sy = -ny;
        if (this.xray) {
          const w = 0.22 * PIXELS_PER_METER;
          const over = b.ratio > 1;
          const pulse = over ? 0.75 + 0.25 * Math.sin(this.t * 18) : 1;
          g.moveTo(ax, ay).lineTo(bx, by).stroke({ color: loadColor(b.ratio), width: w * (over ? 1.25 : 1), alpha: 0.95 * pulse, cap: 'round' });
          // A soft glow under hot seams.
          if (b.ratio > 0.65) g.moveTo(ax, ay).lineTo(bx, by).stroke({ color: loadColor(b.ratio), width: w * 2.6, alpha: 0.18 * Math.min(1, b.ratio), cap: 'round' });
        }
        if (b.fatigue > 0.25) {
          const wide = b.fatigue > 0.6;
          // A jagged crack along the seam: a few kinks, fixed per seam (from its position along the seam).
          const kinks = 5;
          const jag = (wide ? 0.09 : 0.05) * PIXELS_PER_METER;
          g.moveTo(ax, ay);
          for (let k = 1; k < kinks; k++) {
            const u = k / kinks;
            const side = (k % 2 === 0 ? 1 : -1) * jag;
            g.lineTo(ax + (bx - ax) * u + sx * side, ay + (by - ay) * u + sy * side);
          }
          g.lineTo(bx, by);
          const hot = wide && b.ratio > 1;
          const color = this.xray ? 0xffffff : hot ? 0xff8a2a : 0x14110f;
          g.stroke({ color, width: wide ? 3 : 1.4, alpha: this.xray ? 0.95 : hot ? 0.75 + 0.25 * Math.sin(this.t * 22) : 0.85 });
          if (hot && !this.xray) g.moveTo(ax, ay).lineTo(bx, by).stroke({ color: 0xff6a1a, width: 9, alpha: 0.25, cap: 'round' });
        }
        if (pointer) {
          const dx = pointer.x - wx;
          const dy = pointer.y - wy;
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            this.hovered = { robot: robot.id, a: b.a, b: b.b, load: b.load, rating: b.rating, ratio: b.ratio, fatigue: b.fatigue };
          }
        }
      }
    }
  }

  /** Seams cracking under load throw a few sparks a second: where, for the effects layer. */
  sparkSpots(world: World): { x: number; y: number }[] {
    if (!world.structure) return [];
    const out: { x: number; y: number }[] = [];
    for (const robot of world.robots) {
      for (const b of world.bondView(robot.id)) if (b.fatigue > 0.6 && b.ratio > 1) out.push({ x: b.x, y: b.y });
    }
    return out;
  }

  /** Where each robot groans: its worst seam, when that is over its rating (the creak sound), with its load ratio. */
  groanSpots(world: World): { x: number; y: number; ratio: number }[] {
    if (!world.structure) return [];
    const out: { x: number; y: number; ratio: number }[] = [];
    for (const robot of world.robots) {
      let worst: { x: number; y: number; ratio: number } | undefined;
      for (const b of world.bondView(robot.id)) if (b.ratio > 1 && (!worst || b.ratio > worst.ratio)) worst = { x: b.x, y: b.y, ratio: b.ratio };
      if (worst) out.push(worst);
    }
    return out;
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
