import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { World } from '@robots/sim-core';
import { interpolateState } from './interpolate';
import { PIXELS_PER_METER, toScreen } from './units';

/** Seams loaded less than this share of what they hold are not drawn: most of a robot, most of the time. */
export const STRESS_SHOWN = 0.65;

/** Load ratio stops for the X-ray colors: yellow at 65%, orange at 100%, red from 150%. */
const STOPS: readonly [number, number][] = [
  [STRESS_SHOWN, 0xffd23a],
  [1, 0xff8a1a],
  [1.5, 0xff2410],
];

function mixColor(a: number, b: number, t: number): number {
  const ch = (c: number, s: number): number => (c >> s) & 255;
  const m = (s: number): number => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * t);
  return (m(16) << 16) | (m(8) << 8) | m(0);
}

/** The X-ray color of a seam at a load ratio. */
export function loadColor(ratio: number): number {
  if (ratio <= STRESS_SHOWN) return STOPS[0]![1];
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

/** One body's seams as last read, and its X-ray bars (one sprite a loaded seam over a dark edge, in the body's frame). */
interface BodySeams {
  body: number;
  bonds: Bond[];
  root: Container;
  edges: Container;
  bars: Container;
}

/** One robot's seams, by body, when they were read, and the loads its bars show (by seam, only those drawn). */
interface RobotSeams {
  at: number;
  xray: boolean;
  bodies: BodySeams[];
  shown: Map<string, number>;
}

/** Ticks between reads of the loads: the sim solves each robot 10 times a second. */
const REFRESH = 6;
/** A bar's load rises at once and falls this slowly (s), and fades in over this much load: no blinking at the edge. */
const FALL = 0.3;
const FADE_IN = 0.1;

/**
 * Stress (prototype): draws every robot's seams under the `structure` rule. Always: cracks on tired seams (a hairline
 * past 25% fatigue, a wide crack past 60% that glows orange while loaded past its rating). With the X-ray on: a bar
 * across every seam at STRESS_SHOWN of what it holds or more, colored by load (yellow, orange, red), over the robot as
 * it is. A robot's loads are read as often as the sim solves them, and at once when it was rebuilt (a part lost or
 * made: all its bodies are new). The bars are sprites that move with their body. Cosmetic only: Math.random and
 * frame time are fine here.
 */
export class StressView {
  readonly root = new Container();
  private readonly bars = new Container();
  private readonly g = new Graphics();
  private t = 0;
  xray = false;
  /** The seam nearest the pointer (world meters) within half a cell, found while drawing. */
  hovered: SeamUnderPointer | undefined;
  private robots = new Map<number, RobotSeams>();
  private world: World | undefined;

  constructor() {
    this.root.addChild(this.bars, this.g);
  }

  draw(world: World, alpha: number, dt: number, pointer: { x: number; y: number } | undefined): void {
    const g = this.g;
    g.clear();
    this.t += dt;
    this.hovered = undefined;
    if (!world.structure || world !== this.world) this.clear();
    this.world = world;
    if (!world.structure) return;
    this.read(world);
    this.bars.visible = this.xray;
    let bestD = 0.5 * 0.5;
    for (const [robot, r] of this.robots) {
      for (const s of r.bodies) {
        const pose = this.poseOf(world, s.body, alpha);
        s.root.visible = pose !== undefined;
        if (!pose) continue;
        if (this.xray) {
          const at = toScreen(pose);
          s.root.position.set(at.x, at.y);
          s.root.rotation = -Math.atan2(pose.s, pose.c);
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
            this.hovered = { robot, a: b.a, b: b.b, load: b.load, rating: b.rating, ratio: b.ratio, fatigue: b.fatigue };
          }
        }
      }
    }
  }

  /** Seams cracking under load throw a few sparks a second: where, for the effects layer. */
  sparkSpots(world: World): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    if (!world.structure || world !== this.world) return out;
    for (const r of this.robots.values()) {
      for (const s of r.bodies) for (const b of s.bonds) if (b.fatigue > 0.6 && b.ratio > 1) out.push(this.spot(world, b));
    }
    return out;
  }

  /** Where each robot groans: its worst seam, when that is over its rating (the creak sound), with its load ratio. */
  groanSpots(world: World): { x: number; y: number; ratio: number }[] {
    if (!world.structure || world !== this.world) return [];
    const out: { x: number; y: number; ratio: number }[] = [];
    for (const r of this.robots.values()) {
      let worst: Bond | undefined;
      for (const s of r.bodies) for (const b of s.bonds) if (b.ratio > 1 && b.ratio > (worst?.ratio ?? 0)) worst = b;
      if (worst) out.push({ ...this.spot(world, worst), ratio: worst.ratio });
    }
    return out;
  }

  /** Reads the seams of every robot that is due: REFRESH ticks on, rebuilt since (a body gone), or not solved yet. */
  private read(world: World): void {
    const live = new Set<number>();
    for (const robot of world.robots) {
      live.add(robot.id);
      const old = this.robots.get(robot.id);
      const due =
        !old ||
        world.tick < old.at ||
        world.tick >= old.at + REFRESH ||
        old.xray !== this.xray ||
        (world.tick > old.at && (old.bodies.length === 0 ? robot.parts.size > 1 : old.bodies.some((s) => !world.physics.hasBody(s.body))));
      if (!due) continue;
      const lists = new Map<number, Bond[]>();
      for (const b of world.bondView(robot.id)) {
        const list = lists.get(b.body);
        if (list) list.push(b);
        else lists.set(b.body, [b]);
      }
      const bodies: BodySeams[] = [];
      for (const s of old?.bodies ?? []) {
        const bonds = lists.get(s.body);
        if (bonds) {
          s.bonds = bonds;
          bodies.push(s);
          lists.delete(s.body);
        } else s.root.destroy({ children: true });
      }
      for (const [body, bonds] of lists) {
        const s: BodySeams = { body, bonds, root: new Container(), edges: new Container(), bars: new Container() };
        s.root.addChild(s.edges, s.bars);
        this.bars.addChild(s.root);
        bodies.push(s);
      }
      const r: RobotSeams = { at: world.tick, xray: this.xray, bodies, shown: new Map() };
      if (this.xray) {
        const keep = old ? Math.exp((-Math.max(0, world.tick - old.at) * world.dt) / FALL) : 0;
        for (const s of bodies) this.color(s, old?.shown, r.shown, keep);
      }
      this.robots.set(robot.id, r);
    }
    for (const [id, r] of this.robots) {
      if (live.has(id)) continue;
      for (const s of r.bodies) s.root.destroy({ children: true });
      this.robots.delete(id);
    }
  }

  /** Lays a body's bars: its seams showing STRESS_SHOWN or more, where `keep` is how much of a fallen load still shows. */
  private color(s: BodySeams, was: Map<string, number> | undefined, shown: Map<string, number>, keep: number): void {
    const falling = was !== undefined && was.size > 0;
    let used = 0;
    for (const b of s.bonds) {
      if (!falling && b.ratio <= STRESS_SHOWN) continue;
      const key = `${b.a}|${b.b}`;
      const before = was?.get(key) ?? 0;
      const load = before > b.ratio ? b.ratio + (before - b.ratio) * keep : b.ratio;
      if (load <= STRESS_SHOWN) continue;
      shown.set(key, load);
      const alpha = Math.min(1, (load - STRESS_SHOWN) / FADE_IN);
      const edge = this.sprite(s.edges, used);
      this.place(edge, b, 0.92, 0.32);
      edge.tint = 0x14110f;
      edge.alpha = 0.6 * alpha;
      const bar = this.sprite(s.bars, used);
      this.place(bar, b, 0.84, 0.22);
      bar.tint = loadColor(load);
      bar.alpha = alpha;
      used++;
    }
    for (const list of [s.edges, s.bars]) for (let i = used; i < list.children.length; i++) list.children[i]!.visible = false;
  }

  /** The `i`th sprite of a layer, made when it has none yet. */
  private sprite(layer: Container, i: number): Sprite {
    const had = layer.children[i] as Sprite | undefined;
    if (had) return had;
    const sprite = new Sprite(Texture.WHITE);
    sprite.anchor.set(0.5);
    layer.addChild(sprite);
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
    g.stroke({ color: hot ? 0xff8a2a : 0x14110f, width: wide ? 3 : 1.4, alpha: hot ? 0.75 + 0.25 * Math.sin(this.t * 22) : 0.85 });
    if (hot) g.moveTo(a.x, a.y).lineTo(e.x, e.y).stroke({ color: 0xff6a1a, width: 9, alpha: 0.25, cap: 'round' });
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
    for (const r of this.robots.values()) for (const s of r.bodies) s.root.destroy({ children: true });
    this.robots.clear();
  }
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
