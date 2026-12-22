import { describe, expect, it } from 'vitest';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { parsePartDef } from '../src/parts/parsePartDef';
import { defaultRegistry } from '../src/parts/registry';
import { DEFAULT_LEGEND } from '../src/blueprint/legend';
import { validateBlueprint } from '../src/blueprint/validate';
import { HEAT_KNEE, heatLists, heatScale } from '../src/world/heat';
import { buildReplay, parseReplay, runReplay } from '../src/replay/replayFile';
import type { PartInstance, Robot } from '../src/world/Robot';

/** No gravity, a small ground far below, so nothing moves on its own. */
const space = parseWorldFile({ name: 'space', ground: { width: 10, thickness: 2 }, spawn: { x: 0, y: 100 } });
const FIRE = [{ key: 'f', mode: 'hold', target: 'laser', channel: 'fire', value: 1 }];
const GUNFIRE = [{ key: 'f', mode: 'hold', target: 'gun', channel: 'fire', value: 1 }];
/** Dense batteries, a core, and a laser pointing right: F fires. */
const BARE = { format: 1, name: 'bare', grid: ['Z Z C Lz> ='], bindings: FIRE };
/** The same with three radiators on its roof, fins up. */
const FINNED = { format: 1, name: 'finned', grid: ['Hr^ Hr^ Hr^ . .', 'Z Z C Lz> ='], bindings: FIRE };
/** Its radiators turned to face a plate laid over them: they cool nothing. */
const BLOCKED = { format: 1, name: 'blocked', grid: ['F F F F . .', 'F Hr^ Hr^ Hr^ . .', 'Z Z Z C Lz> ='], legend: { F: { part: 'frame' } }, bindings: FIRE };
/** A turret laser on a rotator, radiators on the body: the joint is no wall to heat. */
const TURRET = { format: 1, name: 'turret', grid: ['. F R> Lz> =', 'Hr< C . . .', '. Hrv . . .'], bindings: FIRE };
const GUN = { format: 1, name: 'gunrig', grid: ['Z C M>'], bindings: GUNFIRE };
const hold = (robot: number) => [{ robot, pressed: ['f'], released: [] }];
const letGo = (robot: number) => [{ robot, pressed: [], released: ['f'] }];

const laserOf = (r: Robot): PartInstance => [...r.parts.values()].find((p) => p.def.laser !== undefined) as PartInstance;

/** Fires the robot's laser (or gun) for `seconds` with Unlimited energy and Heat on, and returns the world. */
async function burn(bp: object, seconds: number, heat = true): Promise<{ w: World; r: Robot }> {
  const w = await World.create({ seed: 1, gravityY: 0 }, space);
  const r = w.spawnBlueprint(bp, { x: 0, y: 100 });
  w.setUnlimitedEnergy(true);
  if (heat) w.setHeat(true);
  w.step(hold(r.id));
  for (let i = 1; i < Math.round(seconds / w.dt); i++) w.step();
  return { w, r };
}

describe('heat (world rule)', () => {
  it('ships one new part, the radiator: 1 cell, 0.5 kg, 30 health, mounts by S, fins N, legend Hr', () => {
    const d = defaultRegistry().get('radiator');
    expect(d).toMatchObject({ mass: 0.5, health: 30, acts: 'N', radiator: { shed: 600 } });
    expect(d.footprint).toEqual([{ x: 0, y: 0, faces: ['S'] }]);
    expect(DEFAULT_LEGEND['Hr^']).toEqual({ part: 'radiator', rot: 0 });
    expect(DEFAULT_LEGEND['Hr<']).toEqual({ part: 'radiator', rot: 90 });
    expect(defaultRegistry().get('laser').heat).toEqual({ hold: 4000, make: 1200, shot: 0, shed: 300 });
    expect(defaultRegistry().get('gun').heat).toEqual({ hold: 4000, make: 0, shot: 40, shed: 300 });
  });

  it('the parser checks the heat and radiator blocks with errors that say what is wrong', () => {
    const laser = JSON.parse(JSON.stringify(defaultRegistry().get('laser')));
    expect(() => parsePartDef({ ...laser, heat: { hold: 4000, make: 0, shed: 300 } }, 'x.json')).toThrow('needs "make"');
    expect(() => parsePartDef({ ...laser, heat: { hold: 4000, shot: 5, shed: 300 } }, 'x.json')).toThrow('only a gun warms by the shot');
    expect(() => parsePartDef({ ...laser, heat: { hold: 0, make: 1, shed: 300 } }, 'x.json')).toThrow('heat.hold');
    expect(() => parsePartDef({ ...laser, heat: { hold: 1, make: 1, shed: -1 } }, 'x.json')).toThrow('heat.shed');
    const rad = JSON.parse(JSON.stringify(defaultRegistry().get('radiator')));
    expect(() => parsePartDef({ ...rad, acts: undefined }, 'x.json')).toThrow('a radiator needs "acts"');
    expect(() => parsePartDef({ ...rad, radiator: { shed: 0 } }, 'x.json')).toThrow('radiator.shed');
  });

  it('heatScale: full strength up to the knee, evenly down to nothing when full; no heat (rule off) is full', () => {
    const p = { temp: undefined } as unknown as PartInstance;
    expect(heatScale(p)).toBe(1);
    for (const [t, s] of [[0, 1], [HEAT_KNEE, 1], [0.75, 0.5], [1, 0], [1.2, 0]] as const) {
      p.temp = t;
      expect(heatScale(p)).toBeCloseTo(s, 12);
    }
  });

  it('is off by default: a laser held 10 s never warms and burns in full', async () => {
    const { w, r } = await burn(BARE, 10, false);
    expect(w.heat).toBe(false);
    expect(laserOf(r).temp).toBeUndefined();
    expect(laserOf(r).beam).toBe(1);
    expect(w.partOutput(r.id, laserOf(r).id, 'heat')).toBe(0);
    w.dispose();
  });

  it('a bare laser warms, slows past half after about 2 s, and settles near a quarter strength; let go, it cools', async () => {
    const { w, r } = await burn(BARE, 1.5);
    const laser = laserOf(r);
    expect(laser.temp).toBeGreaterThan(0.35);
    expect(laser.temp).toBeLessThan(HEAT_KNEE);
    expect(laser.beam).toBe(1);
    // Scripts read it as the laser's `heat` output.
    expect(w.partOutput(r.id, laser.id, 'heat')).toBe(laser.temp);
    for (let i = 0; i < 60 * 10; i++) w.step();
    expect(laser.temp).toBeGreaterThan(0.85);
    expect(laser.beam).toBeGreaterThan(0.15);
    expect(laser.beam).toBeLessThan(0.3);
    const hot = laser.temp ?? 0;
    w.step(letGo(r.id));
    for (let i = 0; i < 60 * 5; i++) w.step();
    expect(laser.beam).toBe(0);
    expect(laser.temp).toBeLessThan(hot - 0.2);
    w.dispose();
  });

  it('a slowed laser asks for less energy: the beam and the draw fall together', async () => {
    const w = await World.create({ seed: 1, gravityY: 0 }, space);
    const r = w.spawnBlueprint(BARE, { x: 0, y: 100 });
    w.setHeat(true);
    w.step(hold(r.id));
    for (let i = 1; i < 60 * 8; i++) w.step();
    const before = w.energy(r.id)?.stored ?? 0;
    w.step();
    const used = before - (w.energy(r.id)?.stored ?? 0);
    const beam = laserOf(r).beam ?? 0;
    expect(beam).toBeLessThan(0.4);
    expect(used).toBeCloseTo(2400 * beam * w.dt, 6);
    w.dispose();
  });

  it('three radiators keep a laser near full strength; the same radiators facing a plate do nothing', async () => {
    const finned = await burn(FINNED, 12);
    expect(laserOf(finned.r).beam).toBeGreaterThan(0.9);
    expect(heatLists(finned.r).open).toHaveLength(3);
    // The radiators glow at the heat they work at (for drawing).
    const rad = [...finned.r.parts.values()].find((p) => p.def.radiator !== undefined) as PartInstance;
    expect(rad.temp).toBeCloseTo(laserOf(finned.r).temp ?? 0, 1);
    const blocked = await burn(BLOCKED, 12);
    expect(heatLists(blocked.r).open).toHaveLength(0);
    expect(heatLists(blocked.r).blocked).toHaveLength(3);
    expect(laserOf(blocked.r).beam).toBeLessThan(0.3);
    finned.w.dispose();
    blocked.w.dispose();
  });

  it('radiators on the body cool a laser on a turret: no pipes, no joint in the way', async () => {
    const { w, r } = await burn(TURRET, 12);
    expect(heatLists(r).open).toHaveLength(2);
    expect(laserOf(r).temp).toBeLessThan(0.75);
    expect(laserOf(r).beam).toBeGreaterThan(0.5);
    w.dispose();
  });

  it('a gun warms by the shot and fires slower when hot, never stopping while it sheds', async () => {
    const shots = async (heat: boolean): Promise<number> => {
      const { w, r } = await burn(GUN, 20, heat);
      const n = w.shotsBy(r.id);
      w.dispose();
      return n;
    };
    const cold = await shots(false);
    const hot = await shots(true);
    expect(cold).toBeGreaterThan(190);
    expect(hot).toBeLessThan(cold * 0.85);
    expect(hot).toBeGreaterThan(cold * 0.45);
  });

  it('the validator warns about a radiator whose fins face its own part', () => {
    const v = validateBlueprint(BLOCKED, defaultRegistry());
    expect(v.ok).toBe(true);
    const w = v.issues.filter((i) => i.code === 'RADIATOR_BLOCKED');
    expect(w).toHaveLength(3);
    expect(w[0]?.message).toContain("radiator@1,1's fins face frame@1,2");
    expect(validateBlueprint(FINNED, defaultRegistry()).issues).toEqual([]);
  });

  it('is hashed only while on, forgets all heat when turned off, and is logged so a replay through JSON matches', async () => {
    const flat = parseWorldFile({ name: 'flat', ground: { width: 400, thickness: 2 }, spawn: { x: 0, y: 2 } });
    const run = async (turn: boolean): Promise<{ w: World; hashes: string[] }> => {
      const w = await World.create({ seed: 1 }, flat);
      const r = w.spawnBlueprint(FINNED, { x: 0, y: 1 });
      const hashes: string[] = [];
      for (let i = 0; i < 300; i++) {
        if (turn && i === 30) w.setHeat(true);
        if (turn && i === 250) w.setHeat(false);
        w.step(i === 1 ? hold(r.id) : []);
        hashes.push(w.hash());
      }
      if (turn) expect(laserOf(r).temp).toBeUndefined();
      return { w, hashes };
    };
    const plain = await run(false);
    const turned = await run(true);
    expect(turned.hashes.slice(0, 30)).toEqual(plain.hashes.slice(0, 30));
    expect(turned.hashes[30]).not.toBe(plain.hashes[30]);
    expect(turned.w.inputLog.toJSON().filter((e) => e.world).map((e) => [e.tick, e.world])).toEqual([
      [30, { heat: true }],
      [250, { heat: false }],
    ]);
    const replay = parseReplay(JSON.parse(JSON.stringify(buildReplay(turned.w))));
    const r = await runReplay(replay);
    expect(r.matches).toBe(true);
    expect(r.hash).toBe(turned.w.hash());
    r.world.dispose();
    plain.w.dispose();
    turned.w.dispose();
  });

  it('a wrong value in a replay is refused', () => {
    const ok = { format: 1, world: space, seed: 1, spawns: [], inputs: [{ tick: 0, inputs: [], world: { heat: true } }], endTick: 0, endHash: 'x' };
    expect(parseReplay(ok).inputs[0]?.world).toEqual({ heat: true });
    expect(() => parseReplay({ ...ok, inputs: [{ tick: 0, inputs: [], world: { heat: 1 } }] })).toThrow('inputs[0].world.heat must be true or false');
  });
});
