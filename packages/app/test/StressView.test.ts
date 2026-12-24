import { afterEach, describe, expect, it } from 'vitest';
import type { Container, Sprite } from 'pixi.js';
import { World, parseWorldFile } from '@robots/sim-core';
import flatJson from '../../../worlds/flat.json';
import { STRESS_SHOWN, StressView, loadColor } from '../src/render/StressView';
import { PIXELS_PER_METER } from '../src/render/units';

const row = { format: 1, name: 'row', grid: ['F F C F', 'F . . F'], legend: {} };

let w: World;
afterEach(() => w.dispose());

/** A robot under Structure, and the view reading its seams with the loads `load` gives them. */
async function setup(load: (i: number) => number) {
  w = await World.create({ seed: 1 }, parseWorldFile(flatJson));
  w.setStructure(true);
  const r = w.spawnBlueprint(row, { x: -100, y: 20 }, { rot: 90 } as never);
  for (let i = 0; i < 30; i++) w.step();
  const read = w.bondView.bind(w);
  const seen = { reads: 0, load };
  w.bondView = (id) => {
    seen.reads++;
    return read(id).map((b, i) => ({ ...b, ratio: seen.load(i) }));
  };
  const view = new StressView();
  view.xray = true;
  /** Each body's shown bars, with the body they are on. */
  const bars = (): { body: Container; bar: Sprite }[] =>
    ((view.root.children[0] as Container).children as Container[]).filter((b) => b.visible).flatMap((body) => ((body.children[1] as Container).children as Sprite[]).filter((s) => s.visible).map((bar) => ({ body, bar })));
  return { r, read, view, seen, bars };
}

describe('StressView', () => {
  it('lays a bar on every seam at 65% or more and nothing on the rest, along its joint, moving with the body', async () => {
    const { r, read, view, seen, bars } = await setup((i) => [0.2, 0.9, 0.64, 1.2][i % 4]!);
    const bonds = read(r.id);
    view.draw(w, 1, 1 / 60, { x: bonds[0]!.x, y: bonds[0]!.y });
    // The readout is there for any seam, marked or not.
    expect(view.hovered).toMatchObject({ a: bonds[0]!.a, b: bonds[0]!.b });
    const hot = bonds.filter((_, i) => seen.load(i) >= STRESS_SHOWN);
    expect(hot.length).toBeGreaterThan(0);
    expect(hot.length).toBeLessThan(bonds.length);
    const first = bars();
    expect(first).toHaveLength(hot.length);
    hot.forEach((b, i) => {
      const { body, bar } = first[i]!;
      const c = Math.cos(body.rotation);
      const s = Math.sin(body.rotation);
      expect(body.position.x + c * bar.position.x - s * bar.position.y).toBeCloseTo(b.x * PIXELS_PER_METER, 2);
      expect(body.position.y + s * bar.position.x + c * bar.position.y).toBeCloseTo(-b.y * PIXELS_PER_METER, 2);
      // Its long side runs across the seam's normal (screen y down).
      const turn = body.rotation + bar.rotation;
      expect(Math.cos(turn) * b.nx + Math.sin(turn) * -b.ny).toBeCloseTo(0, 6);
      expect(bar.width).toBeCloseTo(0.84 * PIXELS_PER_METER, 6);
      expect(bar.tint).toBe(loadColor(seen.load(bonds.indexOf(b))));
    });
    // Frames between solves reuse what was read, and the same sprites.
    for (let i = 0; i < 5; i++) {
      w.step();
      view.draw(w, 1, 1 / 60, undefined);
      view.sparkSpots(w);
      view.groanSpots(w);
    }
    expect(seen.reads).toBe(1);
    w.step();
    view.draw(w, 1, 1 / 60, undefined);
    expect(seen.reads).toBe(2);
    expect(bars()[0]!.bar).toBe(first[0]!.bar);
    w.setStructure(false);
    w.step();
    view.draw(w, 1, 1 / 60, undefined);
    expect((view.root.children[0] as Container).children).toHaveLength(0);
  });

  it('never goes blank while a robot is rebuilt: its bars are on its new bodies the same tick', async () => {
    const { r, view, bars } = await setup(() => 0.9);
    view.draw(w, 1, 1 / 60, undefined);
    const whole = bars().length;
    const body = r.groups[0]!.bodyId;
    [...r.parts.values()].find((p) => p.id !== r.primaryCoreId)!.health = 0;
    let rebuilt = false;
    for (let t = 0; t < 12; t++) {
      w.step();
      view.draw(w, 1, 1 / 60, undefined);
      rebuilt ||= r.groups[0]!.bodyId !== body;
      expect(bars().length).toBeGreaterThan(0);
    }
    expect(rebuilt).toBe(true);
    expect(bars().length).toBeLessThan(whole);
  });

  it('a load that drops fades its bar out over a few reads rather than blinking', async () => {
    const { view, seen, bars } = await setup(() => 1);
    const run = (ticks: number): void => {
      for (let i = 0; i < ticks; i++) w.step();
      view.draw(w, 1, 1 / 60, undefined);
    };
    run(0);
    const n = bars().length;
    seen.load = () => 0.5;
    run(6);
    expect(bars()).toHaveLength(n);
    run(60);
    expect(bars()).toHaveLength(0);
  });
});
