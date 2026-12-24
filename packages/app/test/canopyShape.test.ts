import { describe, expect, it } from 'vitest';
import type { CanopyView } from '@robots/sim-core';
import { CREAM, CanopyDrawing, GORES, RED, balloonShapes, chuteFrame, chuteShapes, type ChutePose, type Pt, type Shape } from '../src/render/canopyShape';

/** A full 5 m canopy straight over its pack at (0, 0). */
const full: ChutePose = {
  nodes: [-2.4, -1.22, 0, 1.22, 2.4].map((x) => ({ x, y: Math.sqrt(49 - x * x) })),
  tie: { x: 0, y: 0 },
  up: { x: 0, y: 1 },
  fill: 1,
  limp: 0,
  width: 5,
  line: 7,
  panels: [1, 1, 1, 1],
  time: 0,
};
const bundle: ChutePose = { ...full, nodes: [-0.3, -0.15, 0, 0.15, 0.3].map((x) => ({ x, y: 7 })), fill: 0 };
const box = (shapes: readonly Shape[], pick: (s: Shape) => boolean) => {
  const pts = shapes.filter(pick).flatMap((s) => s.pts);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { left: Math.min(...xs), right: Math.max(...xs), low: Math.min(...ys), high: Math.max(...ys) };
};
const cloth = (s: Shape): boolean => s.kind === 'fill' && (s.color === RED || s.color === CREAM) && s.alpha === 1;
const finite = (shapes: readonly Shape[]): boolean => shapes.every((s) => s.pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
/** The biggest turn (radians) between two steps along a line. */
const kink = (pts: readonly Pt[]): number => {
  let most = 0;
  for (let i = 1; i + 1 < pts.length; i++) {
    const [a, b, c] = [pts[i - 1] as Pt, pts[i] as Pt, pts[i + 1] as Pt];
    const d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
    most = Math.max(most, Math.abs(Math.atan2(Math.sin(d), Math.cos(d))));
  }
  return most;
};

describe('the parachute as cloth', () => {
  it('full, it is one smooth dome of strips in two colors that meet at the vent', () => {
    const shapes = chuteShapes(full);
    expect(finite(shapes)).toBe(true);
    expect(shapes.filter(cloth)).toHaveLength(GORES);
    const b = box(shapes, cloth);
    // About as wide as the simulated points stand, bellied out a little, and about twice as wide as high.
    expect(b.right - b.left).toBeGreaterThan(4.7);
    expect(b.right - b.left).toBeLessThan(5.4);
    expect((b.right - b.left) / (b.high - b.low)).toBeGreaterThan(1.6);
    expect((b.right - b.left) / (b.high - b.low)).toBeLessThan(2.8);
    const f = chuteFrame(full);
    for (const a of [-1, -0.5, 0.7, 1]) expect(Math.hypot(f.at(a, 1).x - f.at(0, 1).x, f.at(a, 1).y - f.at(0, 1).y)).toBeLessThan(0.01);
    // No corners along a seam.
    for (const a of [-1, -0.7, 0, 0.7, 1]) expect(kink(Array.from({ length: 14 }, (_, k) => f.at(a, k / 13)))).toBeLessThan(0.35);
  });

  it('has a scalloped hem: pulled down at the lines, arched up between them', () => {
    const hems = chuteShapes(full).filter((s) => s.kind === 'line' && s.pts.length === 6);
    expect(hems).toHaveLength(GORES);
    for (const h of hems) {
      const ends = Math.max((h.pts[0] as Pt).y, (h.pts[5] as Pt).y);
      expect(Math.max(...h.pts.map((p) => p.y))).toBeGreaterThan(ends + 0.05);
    }
  });

  it('gathers every line at one point just over the pack', () => {
    const lines = chuteShapes(full).filter((s) => s.kind === 'line' && s.pts.length === 9);
    expect(lines).toHaveLength(GORES + 1);
    for (const l of lines) {
      expect((l.pts[0] as Pt).x).toBeCloseTo(0, 6);
      expect((l.pts[0] as Pt).y).toBeGreaterThan(0.5);
      expect((l.pts[0] as Pt).y).toBeLessThan(1.2);
    }
  });

  it('keeps its cloth: a long thin streamer with its mouth shut, shorter and wider as it opens', () => {
    const size = (p: ChutePose) => {
      const b = box(chuteShapes(p), cloth);
      return { w: b.right - b.left, h: b.high - b.low };
    };
    const shut = size(bundle);
    const open = size(full);
    expect(shut.h).toBeGreaterThan(3 * shut.w);
    expect(shut.h).toBeGreaterThan(1.3 * open.h);
    // Half open, the top is wider than the mouth.
    const half: ChutePose = { ...full, nodes: [-1, -0.5, 0, 0.5, 1].map((x) => ({ x, y: 7 })), fill: 0.35 };
    const f = chuteFrame(half);
    expect(f.at(1, 0.4).x).toBeGreaterThan(1.15 * f.at(1, 0).x);
  });

  it('lying down it is a low heap on the ground, nothing under it', () => {
    const shapes = chuteShapes({ ...bundle, nodes: bundle.nodes.map((p) => ({ x: p.x, y: 0 })), limp: 1, floor: 0 });
    const b = box(shapes, cloth);
    expect(finite(shapes)).toBe(true);
    expect(b.low).toBeGreaterThan(-0.01);
    expect(b.high).toBeLessThan(1.4);
    expect(b.right - b.left).toBeGreaterThan(2.4);
    const loose = { ...bundle, nodes: bundle.nodes.map((p) => ({ x: p.x, y: 0 })), limp: 1, floor: 0 };
    delete (loose as { tie?: Pt }).tie;
    expect(box(chuteShapes(loose), (s) => s.kind === 'line').low).toBeGreaterThan(-0.01);
  });

  it('a torn panel is a gap with rags, a hurt one has holes', () => {
    const torn = chuteShapes({ ...full, panels: [1, 0, 1, 1] });
    // The two strips of the torn panel are gone from the middle of the canopy on its side.
    const inside = (p: Pt, pts: readonly Pt[]): boolean => {
      let hit = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const a = pts[i] as Pt;
        const b = pts[j] as Pt;
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
      }
      return hit;
    };
    const f = chuteFrame(full);
    const covered = (shapes: readonly Shape[], a: number): boolean => shapes.filter(cloth).some((s) => inside(f.at(a, 0.4), s.pts));
    for (const a of [-0.55, -0.2]) {
      expect(covered(chuteShapes(full), a)).toBe(true);
      expect(covered(torn, a)).toBe(false);
    }
    expect(covered(torn, 0.5)).toBe(true);
    expect(chuteShapes({ ...full, panels: [1, 1, 0.4, 1] }).length).toBeGreaterThan(chuteShapes(full).length);
  });

  it('a balloon is a round bag in the same two colors, neck toward its string', () => {
    const shapes = balloonShapes({ x: 0, y: 10 }, 1.3, { x: 0, y: 5 }, 4, 0);
    expect(finite(shapes)).toBe(true);
    const b = box(shapes, cloth);
    expect(b.right - b.left).toBeGreaterThan(2.2);
    expect(b.right - b.left).toBeLessThan(2.8);
    expect(shapes.some((s) => s.kind === 'fill' && s.color === RED)).toBe(true);
    expect(shapes.some((s) => s.kind === 'fill' && s.color === CREAM)).toBe(true);
  });

  it('settles over some frames, not at once, and forgets a canopy that is gone', () => {
    const view = (down: number): CanopyView => ({ nodes: bundle.nodes.map((p) => ({ x: p.x, y: down ? 0 : 5, px: p.x, py: down ? 0 : 5 })), panels: [1, 1, 1, 1], fill: 0, radius: 0, id: 3, width: 5, line: 7, down, floor: 0, left: 10 });
    const d = new CanopyDrawing();
    const high = (v: CanopyView): number => {
      const b = box(d.frame([v], 1, 0, 1 / 60)[0]?.shapes ?? [], cloth);
      return b.high - b.low;
    };
    const air = high(view(0));
    const first = high(view(1));
    expect(first).toBeGreaterThan(0.8 * air);
    let last = first;
    for (let i = 0; i < 180; i++) last = high(view(1));
    expect(last).toBeLessThan(0.45 * air);
    expect(d.frame([], 1, 0, 1 / 60)).toEqual([]);
  });
});
