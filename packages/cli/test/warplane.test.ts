import { describe, expect, it } from 'vitest';
import { parseWorldFile } from '@robots/sim-core';
import arenaJson from '../../../worlds/arena.json';
import { runSim } from '../src/commands/run';
import { parseDrop } from '../src/drops';
import { loadBlueprintFile, resolveBlueprint } from '../src/blueprintFiles';
import { orientRaw, defaultRegistry } from '@robots/sim-core';

const arena = parseWorldFile(arenaJson);
const plane = loadBlueprintFile(resolveBlueprint('warplane'));

describe('the warplane', () => {
  it('takes off on its wheels and flies back and forth by itself for three minutes, unharmed', { timeout: 120_000 }, async () => {
    const r = await runSim(arena, plane, { seconds: 180, seed: 1, at: { x: 0, y: 8 } });
    expect(r.destruction.destroyed).toEqual([]);
    expect(r.scriptCrashes).toEqual([]);
    const flying = r.samples.slice(12);
    // Never near the ground again, never far off, fast, and as often flying left as right.
    expect(Math.min(...flying.map((s) => s.coreY))).toBeGreaterThan(20);
    expect(Math.max(...flying.map((s) => Math.abs(s.coreX)))).toBeLessThan(900);
    expect(Math.max(...flying.map((s) => s.speed))).toBeGreaterThan(65);
    const right = flying.filter((s, i) => i > 0 && s.coreX > (flying[i - 1]?.coreX ?? 0)).length;
    expect(right / flying.length).toBeGreaterThan(0.3);
    expect(right / flying.length).toBeLessThan(0.7);
  });

  it('hits a car on the ground going right and going left, and bombs it, built facing either way', { timeout: 120_000 }, async () => {
    for (const flip of [false, true]) {
      const raw = flip ? orientRaw(plane, { flip: true, rot: 0, team: 0 } as never, defaultRegistry()) : plane;
      const r = await runSim(arena, raw, { seconds: 60, seed: 1, at: { x: flip ? 400 : -400, y: 8 }, drops: [parseDrop(flip ? 'armored-car@0:0,2:enemy' : 'armored-car@0:0,2:enemy:flip')] });
      const said = r.events.map((e) => JSON.stringify(e)).join('\n');
      expect(said).toMatch(/pass \d+ going right/);
      expect(said).toMatch(/pass \d+ going left/);
      expect(r.guns?.find((g) => g.robot === Math.min(...(r.guns ?? []).map((x) => x.robot)))?.hits ?? 0).toBeGreaterThan(40);
      expect(r.destruction.destroyed.filter((p) => p.startsWith('frame')).length).toBeGreaterThan(3);
    }
  });
});
