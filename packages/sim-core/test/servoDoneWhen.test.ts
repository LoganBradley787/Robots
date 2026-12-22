import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { readFileSync } from 'node:fs';
import flatJson from '../../../worlds/flat.json';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { Robot } from '../src/world/Robot';
import type { RobotInput } from '../src/control/types';
import { resolveScripts } from '../src/blueprint/scripts';
import { expandBlueprint } from '../src/blueprint/expand';
import { partWorldPose } from '../src/metrics/robotMetrics';
import { defaultRegistry } from '../src/parts/registry';
import { parsePartDef } from '../src/parts/parsePartDef';

const flat = parseWorldFile(flatJson);
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});
const bpFile = (file: string): string => readFileSync(new URL(`../../../blueprints/${file}`, import.meta.url), 'utf8');
const blueprint = (name: string): Record<string, unknown> => resolveScripts(JSON.parse(bpFile(`${name}.json`)), bpFile).raw as Record<string, unknown>;
const press = (robot: number, key: string): RobotInput => ({ robot, pressed: [key], released: [] });
const lift = (robot: number, key: string): RobotInput => ({ robot, pressed: [], released: [key] });
const pose = (w: World, r: Robot, id = r.primaryCoreId as string): { x: number; y: number; angle: number } => partWorldPose(w, r, id);
const deg = (rad: number): number => (rad * 180) / Math.PI;
/** Steps `seconds`, keeping the largest core tilt seen (degrees). */
const run = (w: World, r: Robot, seconds: number): number => {
  let tilt = 0;
  for (let t = 0; t < seconds * 60; t++) {
    w.step();
    if (r.primaryCoreId && r.parts.has(r.primaryCoreId)) tilt = Math.max(tilt, Math.abs(deg(pose(w, r).angle)));
  }
  return tilt;
};
const lost = (w: World, r: Robot): number => w.events.filter((e) => e.kind === 'partDestroyed' && e.robot === r.id).length;

describe('servo: a rotator with a target', () => {
  it('an input with a null default has no value (NaN) until written; an output may not', () => {
    const rot = defaultRegistry().get('rotator');
    const target = rot.inputs.find((c) => c.name === 'target');
    expect(target?.default).toBeNaN();
    const minimal = JSON.parse(readFileSync(new URL('../src/parts/defs/frame.json', import.meta.url), 'utf8'));
    expect(() => parsePartDef({ ...minimal, outputs: [{ name: 'x', min: 0, max: 1, default: null }] }, 'thing.json')).toThrow();
  });

  it('limbsPass is true or false', () => {
    expect(expandBlueprint({ format: 1, name: 'x', grid: ['C'], limbsPass: 'yes' }).issues[0]?.code).toBe('BAD_FORMAT');
    expect(expandBlueprint({ format: 1, name: 'x', grid: ['C'], limbsPass: true }).blueprint?.limbsPass).toBe(true);
  });

  it('holds a 4 m arm level and swings it 90 degrees in well under a second', async () => {
    // A hull with armor for ballast on the ground (lighter, the arm's swing tips it over), a rotator on its right end
    // carrying four frames out to the right.
    const bp = {
      format: 1,
      name: 'arm',
      grid: ['A A C A r a a a a', 'A A A A . . . . .'],
      legend: { A: { part: 'armorplate' }, r: { part: 'rotator', rot: 270, tags: ['arm'], auto: false }, a: { part: 'frame' } },
      scripts: [{ id: 's', params: {}, source: "function tick() { set('arm', 'target', time < 2 ? 0 : 1); }" }],
    };
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(bp, { x: -100, y: 1.5 });
    run(w, r, 1.9);
    // Level, against 4 frames of weight at up to 4.5 m (at the plain rotator's gains a heavy arm sags).
    expect(Math.abs(deg(pose(w, r, 'rotator@4,1').angle))).toBeLessThan(2);
    run(w, r, 0.8);
    expect(deg(pose(w, r, 'rotator@4,1').angle)).toBeGreaterThan(85);
    // It stops there: no more than a few degrees past, and settled within half a second more.
    let most = 0;
    for (let t = 0; t < 30; t++) {
      w.step();
      most = Math.max(most, deg(pose(w, r, 'rotator@4,1').angle));
    }
    expect(most).toBeLessThan(95);
    expect(Math.abs(deg(pose(w, r, 'rotator@4,1').angle) - 90)).toBeLessThan(2);
    w.dispose();
  });
});

describe('servo-walker (rotators, frames, a core and a battery; a gait script), done when', () => {
  it('walks right on D and left on A, turning its knees round, upright, nothing lost', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(blueprint('servo-walker'), { x: -150, y: 7 });
    let tilt = run(w, r, 1);
    const start = pose(w, r).x;
    w.step([press(r.id, 'd')]);
    tilt = Math.max(tilt, run(w, r, 9));
    w.step([lift(r.id, 'd')]);
    const east = pose(w, r).x;
    expect(east - start).toBeGreaterThan(12);
    w.step([press(r.id, 'a')]);
    tilt = Math.max(tilt, run(w, r, 12));
    w.step([lift(r.id, 'a')]);
    expect(pose(w, r).x).toBeLessThan(east - 10);
    expect(tilt).toBeLessThan(15);
    expect(pose(w, r).y).toBeGreaterThan(5);
    expect(lost(w, r)).toBe(0);
    w.dispose();
  });

  it('limps on when a knee is shot off', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(blueprint('servo-walker'), { x: -150, y: 7 });
    run(w, r, 1);
    w.step([press(r.id, 'd')]);
    run(w, r, 4);
    const before = pose(w, r).x;
    w.stripParts(r.id, ['rotator@2,2']);
    const tilt = run(w, r, 6);
    expect(pose(w, r).x - before).toBeGreaterThan(4);
    expect(tilt).toBeLessThan(25);
    w.dispose();
  });

  it('runs the same twice', async () => {
    const hashes: string[] = [];
    for (let k = 0; k < 2; k++) {
      const w = await World.create({ seed: 3, scripts: host }, flat);
      const r = w.spawnBlueprint(blueprint('servo-walker'), { x: -150, y: 7 });
      w.step([press(r.id, 'a')]);
      run(w, r, 5);
      hashes.push(w.hash());
      w.dispose();
    }
    expect(hashes[0]).toBe(hashes[1]);
  });
});

describe('limbsPass', () => {
  it('two arms swung into each other pass with it and block each other without', async () => {
    const reach = async (pass: boolean): Promise<number> => {
      // Two rotators on a hull, each carrying a 3 m arm straight up; they swing toward each other, flat over the hull.
      const bp = {
        format: 1,
        name: 'arms',
        ...(pass ? { limbsPass: true } : {}),
        grid: ['a . . . b', 'a . . . b', 'a . . . b', 'l . . . r', 'F F C F F'],
        legend: {
          l: { part: 'rotator', tags: ['left'], auto: false },
          r: { part: 'rotator', tags: ['right'], auto: false },
          a: { part: 'frame' },
          b: { part: 'frame' },
        },
        scripts: [{ id: 's', params: {}, source: "function tick() { set('left', 'target', -1); set('right', 'target', 1); }" }],
      };
      const w = await World.create({ seed: 1, scripts: host }, flat);
      const r = w.spawnBlueprint(bp, { x: -100, y: 0.5 });
      run(w, r, 2);
      const left = -deg(pose(w, r, 'rotator@0,1').angle);
      w.dispose();
      return left;
    };
    // The left arm swings clockwise: down to 90 degrees when it can pass, stopped on the right arm when it cannot.
    expect(await reach(true)).toBeGreaterThan(85);
    expect(await reach(false)).toBeLessThan(80);
  });
});

describe('servo-flipper, done when', () => {
  it('throws a car parked on its arm into the air and stays on its wheels', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(blueprint('servo-flipper'), { x: -100, y: 1 });
    const car = w.spawnBlueprint(JSON.parse(bpFile('car.json')), { x: -93, y: 2 });
    run(w, r, 2);
    w.step([press(r.id, 'f')]);
    let high = 0;
    for (let t = 0; t < 90; t++) {
      w.step();
      high = Math.max(high, pose(w, car).y);
    }
    w.step([lift(r.id, 'f')]);
    run(w, r, 2);
    expect(high).toBeGreaterThan(4);
    expect(Math.abs(deg(pose(w, r).angle))).toBeLessThan(10);
    w.dispose();
  });
});
