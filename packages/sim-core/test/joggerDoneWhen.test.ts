import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { readFileSync } from 'node:fs';
import flatJson from '../../../worlds/flat.json';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { Robot } from '../src/world/Robot';
import { resolveScripts } from '../src/blueprint/scripts';
import { partWorldPose } from '../src/metrics/robotMetrics';

const flat = parseWorldFile(flatJson);
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});
const bpFile = (file: string): string => readFileSync(new URL(`../../../blueprints/${file}`, import.meta.url), 'utf8');
const blueprint = (name: string): Record<string, unknown> => resolveScripts(JSON.parse(bpFile(`${name}.json`)), bpFile).raw as Record<string, unknown>;

interface Row {
  x: number;
  tilt: number;
  /** The lowest corner of anything on the robot, meters over the ground. */
  low: number;
}

/** Steps with keys held as `held(t)` says, one row a tick. */
function play(w: World, r: Robot, seconds: number, held: (t: number) => string): Row[] {
  const rows: Row[] = [];
  let was = '';
  for (let i = 0; i < seconds * 60; i++) {
    const now = held(i / 60);
    w.step(now === was ? [] : [{ robot: r.id, pressed: now ? [now] : [], released: was ? [was] : [] }]);
    was = now;
    const core = partWorldPose(w, r, r.primaryCoreId as string);
    let low = Infinity;
    for (const id of r.parts.keys()) {
      const p = partWorldPose(w, r, id);
      low = Math.min(low, p.y - 0.5 * (Math.abs(Math.cos(p.angle)) + Math.abs(Math.sin(p.angle))));
    }
    rows.push({ x: core.x, tilt: Math.abs((core.angle * 180) / Math.PI), low });
  }
  return rows;
}
const between = (rows: Row[], a: number, b: number): Row[] => rows.slice(a * 60, b * 60);
const speed = (rows: Row[], a: number, b: number): number => ((rows[b * 60 - 1] as Row).x - (rows[a * 60] as Row).x) / (b - a);
const inAir = (rows: Row[]): number => rows.filter((q) => q.low > 0.02).length / rows.length;
const worst = (rows: Row[]): number => Math.max(...rows.map((q) => q.tilt));

describe('jogger (two legs of heavy rotators and frames, a heavy gyro, a gait script), done when', () => {
  it('stands still on two feet without creeping', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(blueprint('jogger'), { x: -400, y: 5.3 });
    const rows = play(w, r, 10, () => '');
    expect(Math.abs(speed(rows, 4, 10))).toBeLessThan(0.01);
    expect(worst(rows)).toBeLessThan(5);
    w.dispose();
  });

  it('jogs, stops, jogs back and turns on the run for a minute, both feet off the ground between steps, and does not fall', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(blueprint('jogger'), { x: -400, y: 5.3 });
    const held = (t: number): string => (t < 2 ? '' : t < 13 ? 'd' : t < 20 ? '' : t < 32 ? 'a' : t < 33 ? '' : t < 42 ? 'd' : t < 51 ? 'a' : '');
    const rows = play(w, r, 60, held);
    // Clearly faster than the servo-walker's 2.3 m/s, both ways.
    expect(speed(rows, 6, 13)).toBeGreaterThan(2.8);
    expect(speed(rows, 24, 32)).toBeLessThan(-2.8);
    // A real flight phase: nothing touches the ground for a third of the time or more.
    expect(inAir(between(rows, 6, 13))).toBeGreaterThan(0.33);
    expect(inAir(between(rows, 24, 32))).toBeGreaterThan(0.33);
    // Stops when let go, and stands at the end.
    expect(Math.abs(speed(rows, 19, 20))).toBeLessThan(0.15);
    expect(Math.abs(speed(rows, 58, 60))).toBeLessThan(0.05);
    expect(worst(rows)).toBeLessThan(45);
    expect(w.events.filter((e) => e.kind === 'partDestroyed')).toHaveLength(0);
    w.dispose();
  });

  it('hops on one leg when the other is taken off', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(blueprint('jogger'), { x: -400, y: 5.3 });
    play(w, r, 8, (t) => (t < 2 ? '' : 'd'));
    w.stripParts(r.id, ['heavyrotator@2,3']);
    // The key is still down.
    const rows = play(w, r, 8, () => '');
    expect(worst(rows)).toBeLessThan(60);
    expect(speed(rows, 3, 8)).toBeGreaterThan(0.3);
    w.dispose();
  });
});
