import { describe, expect, it } from 'vitest';
import { blankBlueprint, defaultRegistry, placePart, staticStats } from '@robots/sim-core';
import { boundsOf, massProfile } from '../src/builder/measure';
import { createCamera, screenToWorld, zoomAt } from '../src/render/camera';

const registry = defaultRegistry();

describe('builder measurements', () => {
  it('leaves an empty grid unmeasured', () => {
    expect(boundsOf([], registry)).toBeUndefined();
    expect(massProfile([], registry)).toBeUndefined();
  });

  it('counts every cell of a rotated, stretched bay, once per occupied column for selection', () => {
    const bay = { id: 'bay', part: 'fabbay', x: -2, y: 3, rot: 90 as const, tags: [], size: [5, 2] as [number, number] };
    const profile = massProfile([bay], registry)!;
    expect(profile.bounds.width).toBe(3);
    expect(profile.bounds.height).toBe(7);
    expect(profile.columns.map(c => c.mass).sort()).toEqual([2, 2, 7]);
    for (const c of profile.columns) expect(c.ids).toEqual(['bay']);
  });

  it('groups distant columns without losing parts or mass', () => {
    const bp = placePart(placePart(blankBlueprint('wide'), registry, 'core', -91, 0, 0), registry, 'frame', 950, 0, 0);
    const { columns } = massProfile(bp.parts, registry)!;
    expect(columns.length).toBe(48);
    expect(columns.flatMap(c => c.ids)).toEqual(bp.parts.map(p => p.id));
    expect(columns.reduce((total, c) => total + c.mass, 0)).toBeCloseTo(staticStats(bp, registry).massKg);
    expect(columns[0]?.left).toBe(-91);
    expect(columns.at(-1)?.right).toBe(950);
  });

  it('keeps the world point under the pointer at both zoom limits', () => {
    const cam = createCamera(-3, 12);
    const before = screenToWorld(cam, 217, 309, 800, 600);
    for (const factor of [0.001, 2, 100]) {
      const after = screenToWorld(zoomAt(cam, factor, -183, 9), 217, 309, 800, 600);
      expect(after.x).toBeCloseTo(before.x);
      expect(after.y).toBeCloseTo(before.y);
    }
  });
});
