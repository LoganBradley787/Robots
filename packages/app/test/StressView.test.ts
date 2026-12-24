import { describe, expect, it } from 'vitest';
import type { Container, Sprite } from 'pixi.js';
import { World, parseWorldFile } from '@robots/sim-core';
import flatJson from '../../../worlds/flat.json';
import { StressView, loadColor } from '../src/render/StressView';
import { PIXELS_PER_METER } from '../src/render/units';

const row = { format: 1, name: 'row', grid: ['F F C F', 'F . . F'], legend: {} };

describe('StressView', () => {
  it('lays one bar on every seam, along its joint, moving with the body, and reads the loads only when solved', async () => {
    const w = await World.create({ seed: 1 }, parseWorldFile(flatJson));
    w.setStructure(true);
    const r = w.spawnBlueprint(row, { x: -100, y: 20 }, { rot: 90 } as never);
    for (let i = 0; i < 30; i++) w.step();
    const view = new StressView();
    view.xray = true;
    let reads = 0;
    const read = w.bondView.bind(w);
    w.bondView = (id) => {
      reads++;
      return read(id);
    };
    const bonds = read(r.id);
    view.draw(w, 1, 1 / 60, { x: bonds[0]!.x, y: bonds[0]!.y });
    expect(view.hovered).toMatchObject({ a: bonds[0]!.a, b: bonds[0]!.b });
    const body = (view.root.children[0] as Container).children[0] as Container;
    const bars = body.children as Sprite[];
    expect(bars.filter((b) => b.visible)).toHaveLength(bonds.length);
    bonds.forEach((b, i) => {
      const bar = bars[i]!;
      const c = Math.cos(body.rotation);
      const s = Math.sin(body.rotation);
      expect(body.position.x + c * bar.position.x - s * bar.position.y).toBeCloseTo(b.x * PIXELS_PER_METER, 2);
      expect(body.position.y + s * bar.position.x + c * bar.position.y).toBeCloseTo(-b.y * PIXELS_PER_METER, 2);
      // Its long side runs across the seam's normal (screen y down).
      const turn = body.rotation + bar.rotation;
      expect(Math.cos(turn) * b.nx + Math.sin(turn) * -b.ny).toBeCloseTo(0, 6);
      expect(bar.width).toBeCloseTo(0.84 * PIXELS_PER_METER, 6);
      expect(bar.tint).toBe(loadColor(b.ratio));
    });
    // Frames between solves reuse what was read, and the same sprites.
    const first = bars[0];
    for (let i = 0; i < 5; i++) {
      w.step();
      view.draw(w, 1, 1 / 60, undefined);
      view.sparkSpots(w);
      view.groanSpots(w);
    }
    expect(reads).toBe(1);
    w.step();
    view.draw(w, 1, 1 / 60, undefined);
    expect(reads).toBe(2);
    expect(body.children[0]).toBe(first);
    w.setStructure(false);
    w.step();
    view.draw(w, 1, 1 / 60, undefined);
    expect((view.root.children[0] as Container).children).toHaveLength(0);
    w.dispose();
  });
});
