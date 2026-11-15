import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { readFileSync } from 'node:fs';
import flatJson from '../../../worlds/flat.json';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { resolveScripts } from '../src/blueprint/scripts';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { Robot } from '../src/world/Robot';

/**
 * The nano drone (nanotech): it makes the weapon the target calls for from its modules and sells what it does not
 * want, and makes propellers where they fit when it cannot put them back where they were.
 */
const flat = parseWorldFile(flatJson);
const bpFile = (file: string): string => readFileSync(new URL(`../../../blueprints/${file}`, import.meta.url), 'utf8');
const load = (name: string): Record<string, unknown> => resolveScripts(JSON.parse(bpFile(`${name}.json`)), bpFile).raw as Record<string, unknown>;
const nano = load('nano-drone');
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

async function flying(): Promise<{ w: World; r: Robot }> {
  const w = await World.create({ seed: 1, scripts: host }, flat);
  const r = w.spawnBlueprint(nano, { x: -150, y: 40 });
  for (let i = 0; i < 180; i++) w.step();
  return { w, r };
}
const steps = (w: World, seconds: number): void => {
  for (let i = 0; i < Math.round(seconds * 60); i++) w.step();
};
const count = (r: Robot, type: string): number => [...r.parts.values()].filter((p) => p.def.id === type).length;
const logs = (w: World): string[] => w.scriptLogs.map((l) => l.text);

describe('nano drone', () => {
  it('with nothing about, it sells its laser into its tank', async () => {
    const { w, r } = await flying();
    steps(w, 12);
    expect(count(r, 'laser')).toBe(0);
    expect(count(r, 'rotator')).toBe(0);
    expect(r.repair?.tank).toBeCloseTo(21.5, 5);
    // Sold and forgotten: the layout does not keep them for build() to make again.
    expect(r.blueprint.parts.some((p) => p.part === 'laser' || p.part === 'rotator')).toBe(false);
    w.dispose();
  });

  it('a target on the ground below: the laser goes, a gun pod is made under each end', async () => {
    const { w, r } = await flying();
    w.spawnBlueprint(load('armored-car'), { x: -60, y: 2 }, { team: 1 });
    steps(w, 4);
    expect(count(r, 'laser')).toBe(0);
    expect(count(r, 'gun')).toBe(2);
    const guns = [...r.parts.values()].filter((p) => p.def.id === 'gun');
    expect(guns.map((p) => [p.x, p.y, p.rot])).toEqual([
      [1, -2, 180],
      [11, -2, 180],
    ]);
    expect(guns.map((p) => p.tags.find((t) => t.endsWith('.gun')))).toEqual(['pod1.gun', 'pod2.gun']);
    w.dispose();
  });

  it('a target level with it after it sold the laser: the laser is made again, from the module', async () => {
    const { w, r } = await flying();
    steps(w, 12);
    expect(count(r, 'laser')).toBe(0);
    w.spawnBlueprint(load('enemy-drone'), { x: 100, y: 60 }, { team: 1 });
    steps(w, 4);
    expect(count(r, 'laser')).toBe(1);
    const laser = [...r.parts.values()].find((p) => p.def.id === 'laser');
    expect(laser).toMatchObject({ x: 6, y: 5 });
    expect(laser?.id).toMatch(/^n\d+$/);
    expect(laser?.tags).toContain('laser-turret1.laser');
    w.dispose();
  });

  it('a cell that eats what it makes there: a propeller goes somewhere new', async () => {
    const { w, r } = await flying();
    const left = (id: string): boolean => /^propeller@[1-5],2$/.test(id) || /^propeller@[2-5],0$/.test(id);
    // Whatever it puts back in those cells goes again as soon as it lands: they are under fire.
    for (let k = 0; k < 8; k++) {
      for (const p of r.parts.values()) if (left(p.id)) p.health = 0;
      steps(w, 0.5);
    }
    steps(w, 4);
    const fresh = [...r.parts.values()].filter((p) => p.def.id === 'propeller' && /^n\d+$/.test(p.id));
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((p) => p.tags.includes('lprop') && p.x < 6)).toBe(true);
    // At least one where no propeller ever was: beside the mast.
    expect(fresh.some((p) => p.y === 3)).toBe(true);
    expect(logs(w).some((t) => t.startsWith('make propeller at'))).toBe(true);
    w.dispose();
  });
});
