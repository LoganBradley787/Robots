/**
 * What a parachute or a balloon looks like, worked out from its few simulated points as plain shapes (polygons and
 * lines in world meters, y up), back to front. No pixi here: `CanopiesView` paints them, tests measure them, and
 * `scripts/draw-canopies.ts` draws sample sheets from them.
 *
 * A parachute is a dome of cloth: `GORES` strips running from the hem to the vent at the top. Every point of the cloth
 * has two numbers, `a` (across, -1 one edge of the hem to 1 the other) and `b` (0 the hem to 1 the vent), and one
 * function says where that point is. The cloth keeps its length from hem to vent whatever its shape, which is what
 * makes one function draw all of it: with its mouth shut it is a long streamer, opening it grows a bulb at the top and
 * then the full dome, and lying down it is the same strips in a low heap.
 */

import type { CanopyView } from '@robots/sim-core';

export interface Pt {
  x: number;
  y: number;
}

export type Shape =
  | { kind: 'fill'; pts: Pt[]; color: number; alpha: number }
  | { kind: 'line'; pts: Pt[]; color: number; alpha: number; width: number; closed?: boolean };

export interface ChutePose {
  /** The simulated points, one edge of the canopy to the other. */
  nodes: readonly Pt[];
  /** Where its lines meet on its robot, or undefined once loose. */
  tie?: Pt;
  /** The way the canopy points, from its mouth to its vent (length 1). */
  up: Pt;
  /** 0 a streaming bundle, 1 full. */
  fill: number;
  /** 0 in the air, 1 lying in a heap. */
  limp: number;
  /** Its width when full and the length of its lines, m. */
  width: number;
  line: number;
  /** Health of the cloth between neighbor points, 0 (torn) to 1. */
  panels: readonly number[];
  /** Seconds, for the flutter. */
  time: number;
  /** The height of the ground, where it is flat: nothing hangs through it. */
  floor?: number;
}

export const GORES = 8;
/** Points along each strip's seam, hem to vent. */
const ROWS = 14;
/** Cloth from hem to vent over the width of the full canopy. */
const CLOTH = 0.7;
/** How far the line ends reach along the way to the hem before they spread: the gathered part at the pack. */
const GATHER = 0.13;

export const RED = 0xcf4a2c;
export const CREAM = 0xefe6d2;
export const OUTLINE = 0x3a2a26;
const INSIDE = 0x6e2a1f;
const INSIDE_CREAM = 0x9a8f7e;
const SHADE = 0x2a1320;
const LIGHT = 0xffffff;
const LINE = 0xd9d2c0;
const LINE_DARK = 0x4a453c;

/** Where the light comes from: up and to the left, as on every part's sprite. */
const SUN: Pt = { x: -0.5, y: 0.866 };

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Half the cloth's angle of seam `i` of `GORES` around the dome: -90 to 90 degrees. */
const seam = (i: number): number => -Math.PI / 2 + (Math.PI * i) / GORES;

export interface ChuteFrame {
  /** Where the cloth's point (a, b) is. */
  at(a: number, b: number): Pt;
  /** The middle of the mouth, the way across it (length 1), and half its width as drawn. */
  mouth: Pt;
  across: Pt;
  half: number;
  /** From the mouth to the vent. */
  height: number;
}

/** The one function the whole parachute is drawn with (see the top of the file). */
export function chuteFrame(pose: ChutePose): ChuteFrame {
  const n = pose.nodes.length;
  const first = pose.nodes[0] as Pt;
  const last = pose.nodes[n - 1] as Pt;
  const up = pose.up;
  // Across the canopy, from its first point's side to its last's.
  let across: Pt = { x: up.y, y: -up.x };
  if ((last.x - first.x) * across.x + (last.y - first.y) * across.y < 0) across = { x: -across.x, y: -across.y };
  const fill = clamp01(pose.fill);
  const limp = smooth(clamp01(pose.limp));
  const mid = { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 };
  // How wide the simulated points stand, and never wider than the cloth is.
  const chord = Math.abs((last.x - first.x) * across.x + (last.y - first.y) * across.y);
  const half = Math.min(pose.width, Math.max(chord, 0.06 * pose.width)) / 2;
  // The cloth's length is fixed: what does not go into width goes into height. A bundle barely out of its pack is
  // still paying out, so it is no longer than the way it has come.
  let cloth = CLOTH * pose.width;
  if (pose.tie) cloth = Math.min(cloth, 0.8 * Math.hypot(mid.x - pose.tie.x, mid.y - pose.tie.y) + 0.2);
  const height = Math.sqrt(Math.max(0.12 * cloth * cloth, cloth * cloth - 1.1 * half * half));
  // The simulated points' own shape: how far each stands above or below an even dome, so gusts and swings show.
  const rise = pose.nodes.map((p) => (p.x - mid.x) * up.x + (p.y - mid.y) * up.y);
  const crown = rise[(n - 1) >> 1] ?? 0;
  const lean = ((pose.nodes[(n - 1) >> 1] as Pt).x - mid.x) * across.x + ((pose.nodes[(n - 1) >> 1] as Pt).y - mid.y) * across.y;
  const uneven = (a: number): number => {
    const k = ((a + 1) / 2) * (n - 1);
    const i = Math.min(n - 2, Math.max(0, Math.floor(k)));
    const r = mix(rise[i] ?? 0, rise[i + 1] ?? 0, k - i);
    return Math.max(-0.6, Math.min(0.6, r - crown * (1 - a * a)));
  };
  // Half open, the top fills first: a bulb over a narrow mouth.
  const bulb = 3.2 * fill * (1 - fill) * (1 - fill);
  const loose = (1 - fill) * (1 - fill);
  const dome = (a: number, b: number): Pt => {
    const phi = (b * Math.PI) / 2;
    const open = Math.cos(phi) + bulb * Math.sin(Math.PI * Math.min(1, b * 1.02)) * 1.6;
    // A streamer narrows only at its very end; the full dome closes in a round top.
    const taper = mix(Math.pow(Math.max(0, 1 - Math.pow(b, 5)), 0.6), open, clamp01(fill * 5));
    // A full canopy bellies out a little past its hem.
    const belly = 1 + 0.07 * fill * Math.sin(Math.PI * Math.min(1, b * 1.6)) * (b < 0.625 ? 1 : 0);
    const flap = loose * 0.09 * pose.width * b * Math.sin(5.2 * b - 9 * pose.time);
    const x = a * half * taper * belly + flap + lean * 0.8 * fill * b;
    const h = height * mix(b, Math.sin(phi), clamp01(fill * 3)) + uneven(a) * 0.6 * fill * (1 - b);
    return { x: mid.x + across.x * x + up.x * h, y: mid.y + across.y * x + up.y * h };
  };
  if (limp <= 0) return { at: dome, mouth: mid, across, half, height };
  // Lying down: a low heap on the ground under the points, its top flopped over to one side. The way across is along
  // the ground, whichever way the canopy pointed as it came down.
  const flat = Math.hypot(last.x - first.x, last.y - first.y) > 0.5 ? { x: Math.sign(last.x - first.x) || 1, y: 0 } : { x: across.x < 0 ? -1 : 1, y: 0 };
  const wide = Math.max(half, 0.29 * pose.width);
  const ground = (x: number): number => {
    // Under the points the ground is where they lie; past the outer ones, level with them.
    let below: Pt | undefined;
    let above: Pt | undefined;
    for (const p of pose.nodes) {
      if (p.x <= x && (!below || p.x > below.x)) below = p;
      if (p.x >= x && (!above || p.x < above.x)) above = p;
    }
    if (!below || !above) return (below ?? above ?? mid).y;
    return above.x > below.x ? mix(below.y, above.y, (x - below.x) / (above.x - below.x)) : below.y;
  };
  const heap = (a: number, b: number): Pt => {
    const x = mid.x + flat.x * (a * wide * (1 - 0.35 * b) + 0.3 * wide * b * b);
    const folds = 0.72 + 0.2 * Math.sin(5.1 * a + 0.8) + 0.12 * Math.sin(11.3 * a + 2.1);
    const h = 0.2 * pose.width * folds * Math.sqrt(Math.max(0, 1 - a * a * 0.92)) * Math.sin(Math.min(1, b * 1.15) * (Math.PI / 2));
    return { x, y: ground(x) + h };
  };
  return {
    at: (a, b) => {
      const p = dome(a, b);
      const q = heap(a, b);
      return { x: mix(p.x, q.x, limp), y: mix(p.y, q.y, limp) };
    },
    mouth: mid,
    across: { x: mix(across.x, flat.x, limp), y: mix(across.y, flat.y, limp) },
    half: mix(half, wide, limp),
    height: mix(height, 0.15 * pose.width, limp),
  };
}

/** A strip's hem between two seams: pulled down at each line, arched up between them. */
function hem(f: ChuteFrame, a0: number, a1: number, up: Pt, arch: number, steps = 5): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = f.at(mix(a0, a1, t), 0);
    const rise = arch * 4 * t * (1 - t);
    out.push({ x: p.x + up.x * rise, y: p.y + up.y * rise });
  }
  return out;
}

/** A whole parachute, back to front. */
export function chuteShapes(pose: ChutePose): Shape[] {
  const f = chuteFrame(pose);
  const out: Shape[] = [];
  const fill = clamp01(pose.fill);
  const limp = smooth(clamp01(pose.limp));
  const up = { x: mix(pose.up.x, 0, limp), y: mix(pose.up.y, 1, limp) };
  const open = fill * (1 - limp);
  const edge = Array.from({ length: GORES + 1 }, (_, i) => Math.sin(seam(i)));
  const pitch = (2 * f.half) / GORES;
  const arch = pitch * 0.42 * open + 0.03;
  const whole = (i: number): number => pose.panels[Math.min(pose.panels.length - 1, Math.floor((i * pose.panels.length) / GORES))] ?? 1;

  // The far half of the hem, seen through the mouth: how deep the mouth looks from a little below.
  const deep = 0.13 * f.half * open;
  const far = (i: number, t = 0): Pt => {
    const a = mix(edge[i] ?? -1, edge[Math.min(GORES, i + 1)] ?? 1, t);
    const p = f.at(a, 0);
    const d = deep * Math.sqrt(Math.max(0, 1 - a * a));
    return { x: p.x + up.x * d, y: p.y + up.y * d };
  };
  lines(pose, f, out, edge, far, true, up);
  if (open > 0.05) {
    for (let i = 0; i < GORES; i++) {
      if (whole(i) <= 0) continue;
      const pts = [f.at(edge[i] as number, 0), far(i), far(i, 0.5), far(i + 1 > GORES ? GORES : i + 1), f.at(edge[i + 1] as number, 0)];
      // Up behind the front hem's arches, so no gap shows under them.
      const lift = arch * 1.3;
      const back = [pts[1], pts[2], pts[3]].map((p) => ({ x: (p as Pt).x + up.x * lift, y: (p as Pt).y + up.y * lift }));
      out.push({ kind: 'fill', pts: [pts[0] as Pt, ...back, pts[4] as Pt], color: i % 2 === 0 ? INSIDE_CREAM : INSIDE, alpha: 1 });
    }
  }

  const across = f.across;
  const seams = edge.map((a) => Array.from({ length: ROWS }, (_, k) => f.at(a, k / (ROWS - 1))));
  for (let i = 0; i < GORES; i++) {
    const left = seams[i] as Pt[];
    const right = seams[i + 1] as Pt[];
    const color = i % 2 === 0 ? RED : CREAM;
    const health = whole(i);
    if (health <= 0) {
      rags(f, out, edge[i] as number, edge[i + 1] as number, color, pose.time, up);
      continue;
    }
    const low = hem(f, edge[i] as number, edge[i + 1] as number, up, arch);
    const pts = [...low, ...right.slice(1), ...[...left].reverse().slice(0, -1)];
    out.push({ kind: 'fill', pts, color, alpha: 1 });
    // Which way this strip faces: out across the dome and up. The light side stays clean, the far side darkens.
    const mid = (seam(i) + seam(i + 1)) / 2;
    const nx = across.x * Math.sin(mid) + up.x * 0.55;
    const ny = across.y * Math.sin(mid) + up.y * 0.55;
    const lit = (nx * SUN.x + ny * SUN.y) / Math.hypot(nx, ny);
    if (lit < 0.75) out.push({ kind: 'fill', pts, color: SHADE, alpha: 0.38 * clamp01((0.75 - lit) / 1.4) });
    // Each strip bellies out between its seams: a light band up its sunny side, a soft shadow along the other.
    const a0 = edge[i] as number;
    const a1 = edge[i + 1] as number;
    const band = (t0: number, t1: number, b0: number, b1: number): Pt[] => {
      const p: Pt[] = [];
      for (let k = 0; k <= 9; k++) p.push(f.at(mix(a0, a1, t0), mix(b0, b1, k / 9)));
      for (let k = 9; k >= 0; k--) p.push(f.at(mix(a0, a1, t1), mix(b0, b1, k / 9)));
      return p;
    };
    const sunny = across.x * SUN.x + across.y * SUN.y < 0;
    const near = (t: number): number => (sunny ? t : 1 - t);
    if (lit > 0.1) out.push({ kind: 'fill', pts: band(near(0.16), near(0.42), 0.12, 0.86), color: LIGHT, alpha: 0.24 * lit });
    out.push({ kind: 'fill', pts: band(near(0.7), near(1), 0.05, 0.95), color: SHADE, alpha: 0.13 });
    if (health < 1) holes(f, out, a0, a1, 1 - health, i);
  }

  // Under the crown the cloth turns away from the light: a band along the hem. Then the seams, the hem and the outline.
  for (let i = 0; i < GORES; i++) {
    if (whole(i) <= 0) continue;
    const low = hem(f, edge[i] as number, edge[i + 1] as number, up, arch);
    for (const [b, alpha] of [[0.12, 0.07], [0.22, 0.05], [0.34, 0.04]] as const) {
      const top = low.map((_, k) => f.at(mix(edge[i] as number, edge[i + 1] as number, k / (low.length - 1)), b)).reverse();
      out.push({ kind: 'fill', pts: [...low, ...top], color: SHADE, alpha });
    }
    out.push({ kind: 'line', pts: low, color: OUTLINE, alpha: 0.95, width: 0.055 });
  }
  for (let i = 1; i < GORES; i++) {
    if (whole(i) <= 0 && whole(i - 1) <= 0) continue;
    // Beside a tear the seam is an edge.
    const torn = whole(i) <= 0 || whole(i - 1) <= 0;
    out.push({ kind: 'line', pts: seams[i] as Pt[], color: OUTLINE, alpha: torn ? 0.95 : 0.45, width: torn ? 0.05 : 0.03 });
  }
  if (whole(0) > 0) out.push({ kind: 'line', pts: seams[0] as Pt[], color: OUTLINE, alpha: 0.95, width: 0.06 });
  if (whole(GORES - 1) > 0) out.push({ kind: 'line', pts: seams[GORES] as Pt[], color: OUTLINE, alpha: 0.95, width: 0.06 });

  // The vent: a dark hole with a rim where the strips meet.
  const top = f.at(0, 1);
  const rim = 0.045 * pose.width * (0.45 + 0.55 * open) * (1 - 0.5 * limp);
  const vent = oval(top, across, up, rim * 1.5, rim * 0.62);
  out.push({ kind: 'fill', pts: vent, color: OUTLINE, alpha: 1 });
  out.push({ kind: 'line', pts: vent, color: CREAM, alpha: 0.9, width: 0.035, closed: true });
  lines(pose, f, out, edge, far, false, up);
  return out;
}

/** The lines from the hem to the pack: the far ones first (`back`), then the near ones and the gathered riser. */
function lines(pose: ChutePose, f: ChuteFrame, out: Shape[], edge: readonly number[], far: (i: number) => Pt, back: boolean, up: Pt): void {
  const limp = clamp01(pose.limp);
  const floor = Math.min(...pose.nodes.map((p) => p.y));
  let knot: Pt;
  if (pose.tie) {
    const dx = f.mouth.x - pose.tie.x;
    const dy = f.mouth.y - pose.tie.y;
    knot = { x: pose.tie.x + dx * GATHER, y: pose.tie.y + dy * GATHER };
  } else {
    // Loose: the ends trail under it, and lie beside the heap once it is down.
    const long = 0.6 * pose.line;
    const hang = { x: f.mouth.x - pose.up.x * long, y: f.mouth.y - pose.up.y * long };
    const side = f.across.x < 0 ? 1 : -1;
    const lying = { x: f.mouth.x + side * (f.half + 0.3 * pose.line), y: floor + 0.04 };
    knot = { x: mix(hang.x, lying.x, limp), y: mix(hang.y, lying.y, limp) };
    if (limp > 0) knot.y = Math.max(knot.y, floor + 0.04);
    if (pose.floor !== undefined) knot.y = Math.max(knot.y, pose.floor + 0.04);
  }
  for (let i = 0; i <= GORES; i++) {
    const near = i % 2 === 0;
    if (near === back) continue;
    const to = back ? far(i) : f.at(edge[i] as number, 0);
    const d = Math.hypot(to.x - knot.x, to.y - knot.y);
    // What is left of the line's length hangs down as a sag.
    const spare = Math.max(0, pose.line * (1 - GATHER) * (pose.tie ? Math.min(1, 0.4 + pose.fill) : 0.62) - d);
    const sag = Math.min(1.6, 0.55 * Math.sqrt(spare * d * 0.4)) * (0.8 + 0.4 * ((i * 7) % 5) / 4);
    const bow = 0.012 * d * Math.sin(3 * pose.time + i);
    const pts: Pt[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const belly = 4 * t * (1 - t);
      const p = { x: mix(knot.x, to.x, t) + bow * belly * up.y, y: mix(knot.y, to.y, t) - sag * belly };
      if (limp > 0.2 || (pose.tie && spare > 0.5)) p.y = Math.max(p.y, Math.min(floor + 0.03, to.y, knot.y));
      if (pose.floor !== undefined) p.y = Math.max(p.y, pose.floor + 0.03);
      pts.push(p);
    }
    out.push({ kind: 'line', pts, color: back ? LINE_DARK : LINE, alpha: back ? 0.7 : 0.95, width: back ? 0.025 : 0.035 });
  }
  if (back || !pose.tie) return;
  out.push({ kind: 'line', pts: [pose.tie, knot], color: LINE_DARK, alpha: 0.9, width: 0.13 });
  out.push({ kind: 'line', pts: [pose.tie, knot], color: LINE, alpha: 1, width: 0.075 });
}

/** A torn strip: what is left at the vent and along the hem, the hem's band hanging in tatters. */
function rags(f: ChuteFrame, out: Shape[], a0: number, a1: number, color: number, time: number, up: Pt): void {
  const crown: Pt[] = [];
  const teeth = 3;
  for (let k = 0; k <= teeth * 2; k++) {
    const t = k / (teeth * 2);
    crown.push(f.at(mix(a0, a1, t), k % 2 === 0 ? 0.6 + 0.08 * Math.sin(k * 2.3 + a0 * 5) : 0.76));
  }
  crown.push(f.at(a1, 1), f.at(a0, 1));
  out.push({ kind: 'fill', pts: crown, color, alpha: 1 });
  out.push({ kind: 'line', pts: crown.slice(0, -2), color: OUTLINE, alpha: 0.9, width: 0.04 });
  for (const [t, long] of [[0.08, 0.5], [0.45, 0.28], [0.86, 0.42]] as const) {
    const root = f.at(mix(a0, a1, t), 0.01);
    const root2 = f.at(mix(a0, a1, Math.min(1, t + 0.16)), 0.01);
    const w = 0.09 * Math.sin(11 * time + t * 9 + a0 * 4);
    const tip = { x: root.x + up.x * long + up.y * w, y: root.y + up.y * long - up.x * w };
    out.push({ kind: 'fill', pts: [root, tip, root2], color, alpha: 1 });
    out.push({ kind: 'line', pts: [root, tip, root2], color: OUTLINE, alpha: 0.8, width: 0.03 });
  }
}

/** Shell holes in a hurt strip: more of them, and bigger, the more it is hurt. */
function holes(f: ChuteFrame, out: Shape[], a0: number, a1: number, hurt: number, seed: number): void {
  const count = 1 + Math.floor(hurt * 3.5);
  for (let k = 0; k < count; k++) {
    const t = 0.5 + 0.28 * Math.sin(seed * 2.7 + k * 4.1);
    const b = 0.2 + 0.5 * Math.abs(Math.sin(seed * 1.3 + k * 2.3));
    const c = f.at(mix(a0, a1, t), b);
    const r = Math.min(0.32 * Math.abs(a1 - a0) * f.half, 0.05 + 0.1 * hurt);
    const pts: Pt[] = [];
    for (let j = 0; j < 7; j++) {
      const rr = r * (j % 2 === 0 ? 1 : 0.65);
      const w = (j / 7) * 2 * Math.PI + seed;
      pts.push({ x: c.x + rr * Math.cos(w), y: c.y + rr * Math.sin(w) });
    }
    out.push({ kind: 'fill', pts, color: OUTLINE, alpha: 0.9 });
  }
}

function oval(c: Pt, across: Pt, up: Pt, rx: number, ry: number): Pt[] {
  const pts: Pt[] = [];
  for (let k = 0; k < 14; k++) {
    const w = (k / 14) * 2 * Math.PI;
    const x = rx * Math.cos(w);
    const y = ry * Math.sin(w);
    pts.push({ x: c.x + across.x * x + up.x * y, y: c.y + across.y * x + up.y * y });
  }
  return pts;
}

/**
 * A balloon, back to front, in the parachute's cloth: strips in the same two colors around a round bag that narrows to
 * a tied neck, on one line with the slack hanging in it.
 */
export function balloonShapes(at: Pt, radius: number, tie: Pt | undefined, line: number, time: number): Shape[] {
  const out: Shape[] = [];
  // The bag leans the way its line pulls: its neck toward its tie.
  let up = { x: 0, y: 1 };
  if (tie) {
    const dx = at.x - tie.x;
    const dy = at.y - tie.y + 0.6 * line;
    const l = Math.hypot(dx, dy);
    if (l > 0) up = { x: dx / l, y: dy / l };
  }
  const across = { x: up.y, y: -up.x };
  const strips = 6;
  // Around the bag: w 0 at the neck, 1 at the crown.
  const point = (a: number, w: number): Pt => {
    const p = Math.PI * w;
    const x = a * radius * 0.96 * Math.sin(p) * (1 + 0.1 * Math.cos(p) * -1);
    const y = radius * (-1.02 * Math.cos(p) - (w < 0.25 ? 0.16 * Math.pow(1 - w / 0.25, 2) : 0));
    return { x: at.x + across.x * x + up.x * y, y: at.y + across.y * x + up.y * y };
  };
  const neck = point(0, 0);
  if (tie) {
    const d = Math.hypot(neck.x - tie.x, neck.y - tie.y);
    const sag = Math.min(1, 0.5 * Math.sqrt(Math.max(0, line - radius - d) * d * 0.4));
    const pts: Pt[] = [];
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      const w = 4 * t * (1 - t);
      pts.push({ x: mix(tie.x, neck.x, t) + 0.05 * w * Math.sin(2 * time + at.x), y: mix(tie.y, neck.y, t) - sag * w });
    }
    out.push({ kind: 'line', pts, color: LINE_DARK, alpha: 0.7, width: 0.085 });
    out.push({ kind: 'line', pts, color: LINE, alpha: 1, width: 0.045 });
  }
  const knot = [
    neck,
    { x: neck.x - across.x * 0.13 - up.x * 0.17, y: neck.y - across.y * 0.13 - up.y * 0.17 },
    { x: neck.x + across.x * 0.13 - up.x * 0.17, y: neck.y + across.y * 0.13 - up.y * 0.17 },
  ];
  out.push({ kind: 'fill', pts: knot, color: RED, alpha: 1 });
  out.push({ kind: 'line', pts: knot, color: OUTLINE, alpha: 0.95, width: 0.05, closed: true });
  const edges = Array.from({ length: strips + 1 }, (_, i) => Math.sin(-Math.PI / 2 + (Math.PI * i) / strips));
  const rows = 14;
  const side = (a: number): Pt[] => Array.from({ length: rows + 1 }, (_, k) => point(a, k / rows));
  for (let i = 0; i < strips; i++) {
    const a0 = edges[i] as number;
    const a1 = edges[i + 1] as number;
    const pts = [...side(a0), ...side(a1).reverse()];
    out.push({ kind: 'fill', pts, color: i % 2 === 0 ? RED : CREAM, alpha: 1 });
    const mid = -Math.PI / 2 + (Math.PI * (i + 0.5)) / strips;
    const lit = across.x * Math.sin(mid) * SUN.x + (across.y * Math.sin(mid) + 0.4) * SUN.y;
    if (lit < 0.6) out.push({ kind: 'fill', pts, color: SHADE, alpha: 0.32 * clamp01((0.6 - lit) / 1.1) });
  }
  // Round: the underside in shadow, and a shine toward the light.
  const under: Pt[] = [];
  for (let k = 0; k <= 10; k++) under.push(point(mix(-1, 1, k / 10), 0.36 - 0.06 * Math.sin((k / 10) * Math.PI)));
  const low = [...side(1).slice(0, 5)].reverse();
  out.push({ kind: 'fill', pts: [...under, ...low, ...side(-1).slice(0, 5)], color: SHADE, alpha: 0.16 });
  out.push({ kind: 'fill', pts: oval({ x: at.x + SUN.x * radius * 0.62, y: at.y + SUN.y * radius * 0.56 }, { x: 0.8, y: 0.6 }, { x: -0.6, y: 0.8 }, radius * 0.24, radius * 0.13), color: LIGHT, alpha: 0.5 });
  for (let i = 1; i < strips; i++) out.push({ kind: 'line', pts: side(edges[i] as number), color: OUTLINE, alpha: 0.45, width: 0.03 });
  out.push({ kind: 'line', pts: [...side(-1), ...side(1).reverse()], color: OUTLINE, alpha: 0.95, width: 0.06, closed: true });
  return out;
}

/** What the drawing remembers of one canopy between frames, so it turns and settles smoothly. Never simulation state. */
interface Memory {
  up: Pt;
  limp: number;
  frame: number;
}

/** Every canopy's shapes, frame after frame: eases which way each points and how far it has settled on the ground. */
export class CanopyDrawing {
  private readonly memory = new Map<number, Memory>();
  private count = 0;

  /** `alpha` between the last tick and this one, `time` seconds of simulation, `dt` seconds since the last frame. */
  frame(canopies: readonly CanopyView[], alpha: number, time: number, dt: number): { shapes: Shape[]; left: number | undefined }[] {
    this.count++;
    const out = canopies.map((cp) => ({ shapes: canopyShapes(cp, alpha, time, this.remember(cp, alpha, dt)), left: cp.left }));
    for (const [id, m] of this.memory) if (m.frame !== this.count) this.memory.delete(id);
    return out;
  }

  private remember(cp: CanopyView, alpha: number, dt: number): Memory {
    const want = canopyUp(cp, alpha);
    let m = this.memory.get(cp.id);
    if (!m) {
      m = { up: want, limp: cp.down >= 0.6 ? 1 : 0, frame: this.count };
      this.memory.set(cp.id, m);
    }
    m.frame = this.count;
    // A held canopy points along its lines at once; a loose one turns over slowly. It slumps as its points come down.
    const turn = Math.min(1, dt * (cp.tie && cp.down === 0 ? 30 : 4));
    const x = m.up.x + (want.x - m.up.x) * turn;
    const y = m.up.y + (want.y - m.up.y) * turn;
    const l = Math.hypot(x, y);
    if (l > 1e-3) m.up = { x: x / l, y: y / l };
    m.limp += (Math.min(1, cp.down * 1.25) - m.limp) * Math.min(1, dt * 3);
    return m;
  }
}

const between = (p: { x: number; y: number; px: number; py: number }, alpha: number): Pt => ({ x: p.px + (p.x - p.px) * alpha, y: p.py + (p.y - p.py) * alpha });

/** The way a canopy points, mouth to vent: away from its robot, or loose, away from the way it is falling. */
function canopyUp(cp: CanopyView, alpha: number): Pt {
  let x = 0;
  let y = 0;
  let vx = 0;
  let vy = 0;
  const n = Math.max(1, cp.nodes.length);
  for (const p of cp.nodes) {
    const q = between(p, alpha);
    x += q.x / n;
    y += q.y / n;
    vx += ((p.x - p.px) * 60) / n;
    vy += ((p.y - p.py) * 60) / n;
  }
  if (cp.tie) {
    const t = between(cp.tie, alpha);
    x -= t.x;
    y -= t.y;
  } else {
    x = -vx;
    y = 1.5 - vy;
  }
  const l = Math.hypot(x, y);
  return l > 1e-3 ? { x: x / l, y: y / l } : { x: 0, y: 1 };
}

/** One canopy's shapes this frame. */
function canopyShapes(cp: CanopyView, alpha: number, time: number, how: { up: Pt; limp: number }): Shape[] {
  const nodes = cp.nodes.map((p) => between(p, alpha));
  const tie = cp.tie ? between(cp.tie, alpha) : undefined;
  if (cp.radius > 0) return nodes[0] ? balloonShapes(nodes[0], cp.radius, tie, cp.line, time) : [];
  if (nodes.length < 2) return [];
  return chuteShapes({ nodes, ...(tie ? { tie } : {}), up: how.up, fill: cp.fill, limp: how.limp, width: cp.width, line: cp.line, panels: cp.panels, time, ...(cp.floor !== undefined ? { floor: cp.floor } : {}) });
}
