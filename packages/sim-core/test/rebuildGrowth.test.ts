import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { Robot } from '../src/world/Robot';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';

/**
 * A robot that gains parts (repair landing them) is rebuilt from what it kept when each set of new parts welds into one
 * body group (`assembly/rebuild.ts`, `grownWhole`), else assembled from scratch. Both must give the same world: each
 * case runs with and without `fullRebuild` and the two are compared every tick, as `rebuild.test.ts` does for losses.
 */
const space = parseWorldFile({ name: 'space', ground: { width: 10, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

/** Everything a rebuild decides about a robot. */
function shape(r: Robot): unknown {
  return {
    id: r.id,
    rootId: r.rootId,
    core: r.primaryCoreId,
    version: r.version,
    parts: [...r.parts.values()].map((p) => [p.id, p.group, p.localX, p.localY]),
    groups: r.groups.map((g) => ({ ...g, partIds: [...g.partIds] })),
    chunks: r.chunks,
  };
}

/**
 * A pilot that sells parts of the robot for juice, then each tick makes parts of `kinds` at random cells around it and
 * now and then builds a lost one again: from a seeded generator of its own, so both worlds give the same orders.
 */
const pilot = (seed: number, kinds: string[], sell: string[]): { id: string; source: string } => ({
  id: 'pilot',
  source: `let seed = ${seed};
const KINDS = ${JSON.stringify(kinds)};
const SELL = ${JSON.stringify(sell)};
function rnd(n) { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; }
function tick() {
  if (frame === 2) { for (const id of SELL) scrap(id); return; }
  if (frame < 40) return;
  for (let k = 0; k < 6; k++) make({ part: KINDS[rnd(KINDS.length)], x: rnd(9) - 2, y: rnd(7) - 2, rot: [0, 90, 180, 270][rnd(4)] });
  if (frame % 3 === 0) { const l = lost(); if (l.length > 0) build(l[rnd(l.length)].id); }
}`,
});

/** A run of both worlds, compared every tick, and how many of the kept world's rebuilds were from what it kept when it only gained parts. */
async function compare(bp: Record<string, unknown>, seed: number, kinds: string[], sell: string[], ticks: number, lose: Record<number, string[]> = {}): Promise<{ kept: World; grownWhole: number }> {
  const make = async (full: boolean): Promise<World> => {
    const w = await World.create({ seed: 3, gravityY: 0, scripts: host, ...(full ? { fullRebuild: true } : {}) }, space);
    w.spawnBlueprint({ format: 1, name: 'grower', ...bp, scripts: [pilot(seed, kinds, sell)] }, { x: 0, y: 20 });
    return w;
  };
  const kept = await make(false);
  const full = await make(true);
  let grownWhole = 0;
  for (let t = 0; t < ticks; t++) {
    const had = new Set(kept.robots[0]?.parts.keys());
    const whole = kept.rebuilds.whole;
    for (const w of [kept, full]) {
      for (const id of lose[t] ?? []) {
        const p = w.robots[0]?.parts.get(id);
        if (p) p.health = 0;
      }
      w.step();
    }
    expect(kept.hash()).toBe(full.hash());
    expect(kept.robots.map(shape)).toEqual(full.robots.map(shape));
    for (const r of kept.robots) expect([...r.parts.keys()]).toEqual(r.blueprint.parts.map((q) => q.id).filter((id) => r.parts.has(id)));
    const now = [...(kept.robots[0]?.parts.keys() ?? [])];
    if (now.length > had.size && [...had].every((id) => kept.robots[0]?.parts.has(id)) && kept.rebuilds.whole > whole) grownWhole++;
  }
  expect(full.rebuilds.whole).toBe(0);
  return { kept, grownWhole };
}

const grew = (w: World): number => w.events.filter((e) => e.kind === 'partRebuilt').length;

describe('rebuilding a robot that gained parts', () => {
  it('a slab growing frames and batteries all round: rebuilt from what it kept', async () => {
    const slab = { grid: ['F F F F F F', 'F F F F F F', 'F F F F F F', 'C F F F F F'] };
    const sell = ['frame@5,3', 'frame@5,2', 'frame@5,1', 'frame@5,0', 'frame@4,3', 'frame@4,2', 'frame@4,1', 'frame@4,0', 'frame@3,3', 'frame@3,2', 'frame@2,3', 'frame@1,3'];
    const { kept, grownWhole } = await compare(slab, 11, ['frame', 'frame', 'battery'], sell, 600, { 300: ['frame@2,2', 'frame@3,0'] });
    expect(grew(kept)).toBeGreaterThanOrEqual(9);
    expect(grownWhole).toBeGreaterThanOrEqual(3);
  });

  it('a turret car: parts made on the turret, the base, across both, on a wheel, and wheels and rotators made', async () => {
    // The rotator sits on the core and carries the frame above it; the wheels hang from the base by their mounts.
    // A made wheel or rotator is a joint, and a part made across the turret and the base joins two bodies: assembled.
    const car = { grid: ['F . F F F', 'R . F F F', 'C B F F F', 'W . . . W'] };
    const sell = ['frame@4,3', 'frame@4,2', 'frame@4,1', 'frame@3,3', 'frame@3,2', 'frame@3,1', 'frame@2,3'];
    let landed = 0;
    let grownWhole = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const run = await compare(car, seed, ['frame', 'frame', 'frame', 'battery', 'wheel', 'rotator'], sell, 500, { 250: ['frame@0,3'], 350: ['frame@2,1'] });
      landed += grew(run.kept);
      grownWhole += run.grownWhole;
    }
    expect(landed).toBeGreaterThanOrEqual(25);
    expect(grownWhole).toBeGreaterThanOrEqual(3);
  });
});
