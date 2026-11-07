import { describe, expect, it } from 'vitest';
import { orientRaw, parseWorldFile, partWorldPose, World } from '@robots/sim-core';
import arenaJson from '../../../worlds/arena.json';
import { readBlueprint, resolveBlueprint } from '../src/blueprintFiles';
import { scriptHost } from '../src/scriptHost';

/** The blueprint with its scripts on, as `duel` deploys it. */
function scriptsOn(raw: unknown): unknown {
  const bp = structuredClone(raw) as { scripts?: { enabled?: boolean }[] };
  for (const s of bp.scripts ?? []) s.enabled = true;
  return bp;
}

describe('titan-bastion in a mirror match', () => {
  // Parts reached a script in reading order, left to right, whichever way the robot faced. Walked in that order, the
  // left seat let its darts go from its back first and the right seat from its front, and the left seat lost every
  // mirror duel measured (2026-11). The pilot takes its orders in its own frame, and since 2026-11-06 a flipped robot
  // keeps its parts in the order it was built (`orientRaw`), so both hold.
  it.each(['titan-bastion-r', 'titan-bastion'])('%s: both seats let their first darts go from mirrored bays', async (name) => {
    const world = await World.create({ seed: 1, scripts: await scriptHost(), arena: null }, parseWorldFile(arenaJson));
    try {
      const raw = scriptsOn(readBlueprint(resolveBlueprint(name)).raw);
      const flipped = orientRaw(raw, { flip: true }, world.registry);
      const spot = (r: unknown, x: number): { x: number; y: number } => {
        const at = world.lowestPlace(r, x);
        if (!at.ok) throw new Error(at.reason);
        return { x, y: at.y };
      };
      const left = world.spawnBlueprint(raw, spot(raw, -400), { team: 0 });
      const right = world.spawnBlueprint(flipped, spot(flipped, 400), { team: 1 });
      const lets: Record<number, number[]> = { [left.id]: [], [right.id]: [] };
      let seen = world.events.length;
      while (world.tick < 600 && Math.min(lets[left.id]!.length, lets[right.id]!.length) < 3) {
        world.step();
        for (; seen < world.events.length; seen++) {
          const e = world.events[seen]!;
          if (e.kind !== 'released' || !(e.robot in lets)) continue;
          const robot = e.robot === left.id ? left : right;
          lets[e.robot]!.push(partWorldPose(world, robot, e.part).x);
        }
      }
      const l = lets[left.id]!.slice(0, 3);
      const r = lets[right.id]!.slice(0, 3);
      expect(l).toHaveLength(3);
      for (let i = 0; i < 3; i++) expect(l[i]!).toBeCloseTo(-r[i]!, 2);
    } finally {
      world.dispose();
    }
  }, 120_000);
});
