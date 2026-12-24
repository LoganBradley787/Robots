import { describe, expect, it } from 'vitest';
import type { Graphics } from 'pixi.js';
import { DrillsView } from '../src/render/DrillsView';
import { PIXELS_PER_METER } from '../src/render/units';

describe('DrillsView', () => {
  it('draws the bit within the drill, marks the cells it cuts, and heats the part it grinds', () => {
    const view = new DrillsView();
    const [under, glow, over] = view.root.children as Graphics[];
    const drill = { x: 10, y: 5, dx: 1, dy: 0, width: 2, on: 1 };
    for (let i = 0; i < 40; i++) {
      view.draw([{ ...drill, dirt: [] }], 1 / 60);
      // The flutes stay on the cone: from the tip back a meter, no wider than the drill.
      const b = over!.getLocalBounds();
      expect(b.maxX).toBeLessThanOrEqual(10.1 * PIXELS_PER_METER);
      expect(b.minX).toBeGreaterThanOrEqual(8.9 * PIXELS_PER_METER);
      expect(b.height).toBeLessThanOrEqual(1.5 * PIXELS_PER_METER);
    }
    expect(under!.getLocalBounds().width).toBe(0);
    view.draw([{ ...drill, dirt: [{ x: 10.5, y: 5.5 }], part: { x: 10.5, y: 5, hitX: 10, hitY: 5, left: 0.3 } }], 1 / 60);
    expect(under!.getLocalBounds().width).toBeGreaterThanOrEqual(PIXELS_PER_METER);
    expect(glow!.getLocalBounds().width).toBeGreaterThan(0.9 * PIXELS_PER_METER);
    view.draw([], 1 / 60);
    expect(over!.getLocalBounds().width).toBe(0);
  });
});
