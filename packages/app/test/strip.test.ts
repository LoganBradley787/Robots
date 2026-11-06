import { describe, expect, it } from 'vitest';
import { partAtPoint, partOnCell, pointsAlong, stripCells, type StripPart } from '../src/world/strip';

const one = [{ x: 0, y: 0 }];
const part = (id: string, group: number, localX: number, localY: number, extra: Partial<StripPart> = {}): StripPart => ({ id, group, localX, localY, rot: 0, def: { footprint: one }, ...extra });

describe('strip: the part under the cursor', () => {
  const parts = [
    part('core', 0, 0, 0, { def: { footprint: one, role: 'core' } }),
    part('plate', 0, 1, 0),
    // A 1 by 2 part turned a quarter: its second cell goes up.
    part('gun', 0, -1, 0, { rot: 90, def: { footprint: [{ x: 0, y: 0 }, { x: 1, y: 0 }] } }),
    part('arm', 1, 0, 0),
  ];
  const map = stripCells(parts);

  it('finds a part by any of its cells, and never the core', () => {
    expect(partOnCell(map, 0, 1.3, 0.2)).toBe('plate');
    expect(partOnCell(map, 0, -1, 0.9)).toBe('gun');
    expect(partOnCell(map, 0, 0, 0)).toBeUndefined();
    expect(partOnCell(map, 0, 5, 0)).toBeUndefined();
    expect(partOnCell(map, 1, 0, 0)).toBe('arm');
  });

  it('looks in each body as it is in the world', () => {
    // Body 0 sits at (10, 5) turned a quarter: its cell (1, 0) is at (10, 6). Body 1 is at (20, 0).
    const poses = [{ x: 10, y: 5, angle: Math.PI / 2 }, { x: 20, y: 0, angle: 0 }];
    expect(partAtPoint(map, poses, 10, 6)).toBe('plate');
    expect(partAtPoint(map, poses, 20.4, -0.3)).toBe('arm');
    expect(partAtPoint(map, poses, 10, 5)).toBeUndefined();
  });

  it('a fast drag crosses every cell between two pointer events', () => {
    expect(pointsAlong({ x: 0, y: 0 }, { x: 2, y: 0 }, 0.5)).toEqual([
      { x: 0.5, y: 0 },
      { x: 1, y: 0 },
      { x: 1.5, y: 0 },
      { x: 2, y: 0 },
    ]);
    expect(pointsAlong({ x: 3, y: 3 }, { x: 3, y: 3 }, 0.5)).toEqual([{ x: 3, y: 3 }]);
  });
});
