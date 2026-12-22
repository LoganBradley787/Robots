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
import { partWorldPose } from '../src/metrics/robotMetrics';

const flat = parseWorldFile(flatJson);
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});
const bpFile = (file: string): string => readFileSync(new URL(`../../../blueprints/${file}`, import.meta.url), 'utf8');
const blueprint = (name: string): unknown => resolveScripts(JSON.parse(bpFile(`${name}.json`)), bpFile).raw;
const press = (robot: number, key: string): RobotInput => ({ robot, pressed: [key], released: [] });
const lift = (robot: number, key: string): RobotInput => ({ robot, pressed: [], released: [key] });
const core = (w: World, r: Robot): { x: number; y: number; angle: number } => partWorldPose(w, r, r.primaryCoreId as string);
const run = (w: World, seconds: number, each?: () => void): void => {
  for (let t = 0; t < seconds * 60; t++) {
    w.step();
    each?.();
  }
};

describe('servo-walker (servo: rotators with a target), done when', () => {
  it('explore', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(blueprint('servo-walker'), { x: -150, y: 7 });
    run(w, 2);
    w.step([press(r.id, 'd')]);
    run(w, 4);
    console.log('before', core(w, r));
    w.stripParts(r.id, ['rotator@3,2']);
    for (let s = 0; s < 8; s++) {
      run(w, 1);
      const c = core(w, r);
      console.log(s, c.x.toFixed(2), c.y.toFixed(2), ((c.angle * 180) / Math.PI).toFixed(1), r.parts.size);
    }
    console.log(w.events.filter((e) => e.kind === 'log' || e.kind === 'scriptError').slice(-5));
    w.dispose();
  });
});
