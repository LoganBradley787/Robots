import { describe, expect, it } from 'vitest';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { limpFactor, limpSpread, sputtering } from '../src/damage/limp';
import type { PartInstance, Robot } from '../src/world/Robot';
import { parsePartDef } from '../src/parts/parsePartDef';
import { buildReplay, parseReplay, runReplay } from '../src/replay/replayFile';
import thrusterJson from '../src/parts/defs/thruster.json';
import batteryJson from '../src/parts/defs/battery.json';

const space = parseWorldFile({ name: 'space', ground: { width: 10, thickness: 2 }, spawn: { x: 0, y: 100 } });
/** A propeller on a core, held at full throttle. */
const PROP = { format: 1, name: 'prop', grid: ['P', 'C'] };

function partOf(robot: Robot, type: string): PartInstance {
  for (const p of robot.parts.values()) if (p.def.id === type) return p;
  throw new Error(type);
}

describe('limp (world rule)', () => {
  it('the curve: whole is 1, then a straight line down to the floor at 0 health', async () => {
    const w = await World.create({ seed: 1, gravityY: 0 }, space);
    const r = w.spawnBlueprint(PROP, { x: 0, y: 100 });
    const p = partOf(r, 'propeller');
    expect(limpFactor(p)).toBe(1);
    p.health = 10; // two thirds of 15
    expect(limpFactor(p)).toBeCloseTo(0.4 + 0.6 * (2 / 3));
    p.health = 0.0001;
    expect(limpFactor(p)).toBeCloseTo(0.4, 3);
    expect(limpFactor(partOf(r, 'core'))).toBe(1);
  });

  it('a gun spreads wider as it is hurt', async () => {
    const w = await World.create({ seed: 1, gravityY: 0 }, space);
    const r = w.spawnBlueprint({ format: 1, name: 'g', grid: ['C  M>'] }, { x: 0, y: 100 });
    const g = partOf(r, 'gun');
    const whole = limpSpread(g, 1);
    g.health = 1;
    expect(whole).toBe(1);
    expect(limpSpread(g, 1)).toBeGreaterThan(3.5);
  });

  it('sputtering is deterministic and only below the line', async () => {
    const w = await World.create({ seed: 1, gravityY: 0 }, space);
    const r = w.spawnBlueprint(PROP, { x: 0, y: 100 });
    const p = partOf(r, 'propeller');
    const roll = (): boolean[] => {
      delete p.status;
      const out: boolean[] = [];
      for (let t = 0; t < 400; t++) out.push(sputtering(p, r, 5, t));
      return out;
    };
    expect(roll().some(Boolean)).toBe(false);
    p.health = 1;
    const a = roll();
    expect(a.some(Boolean)).toBe(true);
    expect(roll()).toEqual(a);
  });

  it('a hurt propeller pushes less with the rule on, the same with it off', async () => {
    const climb = async (limp: boolean): Promise<number> => {
      const w = await World.create({ seed: 1, gravityY: 0 }, space);
      const r = w.spawnBlueprint(PROP, { x: 0, y: 100 });
      if (limp) w.setLimp(true);
      partOf(r, 'propeller').health = 5;
      w.step([{ robot: r.id, pressed: ['w'], released: [] }]);
      for (let i = 0; i < 59; i++) w.step();
      const core = partOf(r, 'core');
      return w.physics.state(r.groups[core.group]!.bodyId).vy;
    };
    const off = await climb(false);
    const on = await climb(true);
    expect(off).toBeGreaterThan(0);
    expect(on).toBeLessThan(off * 0.85);
  });

  it('the rule is off by default, logged when set, and a replay plays it back to the same hash', async () => {
    const w = await World.create({ seed: 2 }, space);
    expect(w.limpOn).toBe(false);
    const r = w.spawnBlueprint(PROP, { x: 0, y: 100 });
    w.step([{ robot: r.id, pressed: ['w'], released: [] }]);
    const off = w.hash();
    w.setLimp(true);
    expect(w.limpOn).toBe(true);
    for (let i = 0; i < 120; i++) w.step();
    const p = partOf(r, 'propeller');
    expect(w.limpOf(p)).toBe(1);
    p.health = 2;
    expect(w.limpOf(p)).toBeLessThan(0.5);
    p.health = p.def.health;
    expect(w.limpOf(partOf(r, 'core'))).toBe(1);
    const replay = parseReplay(JSON.parse(JSON.stringify(buildReplay(w))));
    expect(replay.inputs.some((e) => e.world?.limp === true)).toBe(true);
    const played = await runReplay(replay);
    expect(played.matches).toBe(true);
    expect(played.hash).toBe(w.hash());
    expect(off).not.toBe(w.hash());
    played.world.dispose();
    w.dispose();
  });

  it('with the rule off a hurt part is untouched: limpOf is 1 and nothing sputters', async () => {
    const w = await World.create({ seed: 2, gravityY: 0 }, space);
    const r = w.spawnBlueprint(PROP, { x: 0, y: 100 });
    const p = partOf(r, 'propeller');
    p.health = 1;
    w.step([{ robot: r.id, pressed: ['w'], released: [] }]);
    for (let i = 0; i < 200; i++) w.step();
    expect(w.limpOf(p)).toBe(1);
    expect(p.status).toBeUndefined();
    w.dispose();
  });

  it('a hurt battery leaks only while the rule is on', async () => {
    const leftAfter = async (limp: boolean): Promise<number> => {
      const w = await World.create({ seed: 1, gravityY: 0 }, space);
      const r = w.spawnBlueprint({ format: 1, name: 'b', grid: ['B C'] }, { x: 0, y: 100 });
      if (limp) w.setLimp(true);
      const b = partOf(r, 'battery');
      b.health = b.def.health / 2;
      const had = b.stored ?? 0;
      for (let i = 0; i < 60; i++) w.step();
      const left = b.stored ?? 0;
      w.dispose();
      return had - left;
    };
    expect(await leftAfter(false)).toBe(0);
    expect(await leftAfter(true)).toBeGreaterThan(0);
  });

  it('a bad limp block says what to fix', () => {
    const bad = (limp: unknown, base: object = thrusterJson): string => {
      try {
        parsePartDef({ ...base, limp }, 'x.json');
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };
    expect(bad({ floor: 2 })).toMatch(/limp\.floor must be 0 to 1/);
    expect(bad({ floor: 0.5, start: 0 })).toMatch(/limp\.start must be above 0/);
    expect(bad({ floor: 0.5, spreadAt0: 4 })).toMatch(/limp\.spreadAt0 is for guns/);
    expect(bad({ floor: 0.5, leak: 0.1 })).toMatch(/limp\.leak is for containers/);
    expect(bad({ floor: 0.5, wobble: 1 })).toMatch(/wobble/);
    expect(bad({ floor: 1, leak: 0.02 }, batteryJson)).toBe('');
  });
});
