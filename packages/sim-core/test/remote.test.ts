import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { Robot } from '../src/world/Robot';
import { validateBlueprint } from '../src/blueprint/validate';
import { defaultRegistry } from '../src/parts/registry';

// Remote control and radio messages (2026-12-21, `04`, Remote control). No gravity, everything at y 300, so a
// drone's inputs are all that matter; the radio's range is 1500 m.

let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

const space = parseWorldFile({ name: 'space', ground: { width: 10, thickness: 2 }, spawn: { x: 0, y: 300 } });
async function world(): Promise<World> {
  return World.create({ seed: 1, gravityY: 0, scripts: host }, space);
}
function run(w: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) w.step();
}
function logs(w: World, r: Robot): string[] {
  return w.scriptLogs.filter((l) => l.robot === r.id).map((l) => l.text);
}

/** A remote drone: a radio and a gyro, no script. */
const DRONE = { format: 1, name: 'drone', remote: true, grid: ['C  N  G'] };
/** Lists what it reaches on frames 1 to 3, and spins every drone it reaches: 0.5 for 10 frames, then -0.25. */
const COMMAND = `
  function tick() {
    const r = remotes();
    if (frame <= 3) log(JSON.stringify(r.map(function (d) { return [d.id, d.name, Math.round(d.pos.x), d.parts]; })));
    for (const d of r) drive(d.id, 'gyro', 'spin', frame < 10 ? 0.5 : -0.25);
  }`;
const COMMANDER = { format: 1, name: 'cmd', grid: ['C  N  B'], scripts: [{ id: 'c', source: COMMAND }] };
const spinOf = (w: World, r: Robot): number | undefined => w.channelValue(r.id, 'gyro@2,0', 'spin');

describe('remote control', () => {
  it('a commander lists the remote drones in radio reach and drives their inputs', async () => {
    const w = await world();
    const cmd = w.spawnBlueprint(COMMANDER, { x: 0, y: 300 });
    const near = w.spawnBlueprint(DRONE, { x: 1000, y: 300 });
    const far = w.spawnBlueprint(DRONE, { x: 1600, y: 300 });
    run(w, 5);
    expect(JSON.parse(logs(w, cmd).at(-1) ?? 'null')).toEqual([[near.id, 'drone', 1000, 3]]);
    expect(spinOf(w, near)).toBe(0.5);
    // A radio works from the tick after it was first powered, so the first frame lists nothing.
    expect(logs(w, cmd)[0]).toBe('[]');
    // Out of reach: never told anything.
    expect(spinOf(w, far)).toBe(0);
    w.dispose();
  });

  it('a drone that loses its link holds the last inputs it got, and takes new ones when it is back in reach', async () => {
    const w = await world();
    const cmd = w.spawnBlueprint(COMMANDER, { x: 0, y: 300 });
    const d = w.spawnBlueprint(DRONE, { x: 100, y: 300 });
    run(w, 5);
    expect(spinOf(w, d)).toBe(0.5);
    // The commander goes 2 km away: from frame 10 it says -0.25, which the drone does not hear.
    w.moveRobot(cmd.id, -2000, 300, 0);
    run(w, 10);
    expect(spinOf(w, d)).toBe(0.5);
    w.moveRobot(cmd.id, 0, 300, 0);
    run(w, 3);
    expect(spinOf(w, d)).toBe(-0.25);
    w.dispose();
  });

  it('a jammed radio cuts the link, and an enemy cannot drive a drone', async () => {
    const w = await world();
    w.spawnBlueprint(COMMANDER, { x: 0, y: 300 });
    const JAMMED = { ...DRONE, name: 'jammed', grid: ['C  N  G  J'], bindings: [{ key: 'j', mode: 'pulse', target: 'jammer', channel: 'ignite', value: 1 }] };
    const jammed = w.spawnBlueprint(JAMMED, { x: 100, y: 300 });
    const theirs = w.spawnBlueprint(DRONE, { x: 200, y: 300 }, { team: 1 });
    const ours = w.spawnBlueprint(DRONE, { x: 300, y: 300 });
    w.step([{ robot: jammed.id, pressed: ['j'], released: [] }]);
    run(w, 5);
    expect(spinOf(w, jammed)).toBe(0);
    expect(spinOf(w, theirs)).toBe(0);
    expect(spinOf(w, ours)).toBe(0.5);
    w.dispose();
  });

  it('scan(id) of a linked remote teammate gives its parts, seen or not; out of reach it is null', async () => {
    const w = await world();
    const SCAN = "function tick() { if (frame === 3) for (const d of remotes()) log(JSON.stringify(scan(d.id).map(function (p) { return p.type; }))); if (frame === 3) log(String(scan(99) === null)); }";
    const cmd = w.spawnBlueprint({ ...COMMANDER, scripts: [{ id: 'c', source: SCAN }] }, { x: 0, y: 300 });
    w.spawnBlueprint(DRONE, { x: 100, y: 300 });
    run(w, 5);
    expect(logs(w, cmd)).toEqual([JSON.stringify(['core', 'radio', 'gyro']), 'true']);
    w.dispose();
  });

  it('is deterministic: two runs end in the same hash', async () => {
    const once = async (): Promise<string> => {
      const w = await world();
      w.spawnBlueprint(COMMANDER, { x: 0, y: 300 });
      w.spawnBlueprint(DRONE, { x: 100, y: 300 });
      const d = w.spawnBlueprint(DRONE, { x: 200, y: 300 });
      run(w, 5);
      w.moveRobot(d.id, 3000, 300, 0);
      run(w, 20);
      const h = w.hash();
      w.dispose();
      return h;
    };
    expect(await once()).toBe(await once());
  });

  it('the validator refuses scripts on a remote core and warns when nothing on it can hear', () => {
    const bad = validateBlueprint({ ...DRONE, scripts: [{ id: 's', source: 'function tick() {}' }] }, defaultRegistry());
    expect(bad.issues.map((i) => i.code)).toContain('REMOTE_SCRIPTS');
    const deaf = validateBlueprint({ ...DRONE, grid: ['C  G'] }, defaultRegistry());
    expect(deaf.issues.map((i) => i.code)).toContain('REMOTE_NO_RADIO');
    expect(validateBlueprint(DRONE, defaultRegistry()).issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

describe('radio messages', () => {
  /** Sends on frame 2 to `to`, and logs what it sent. */
  const sender = (to: string): object => ({ format: 1, name: 'sender', grid: ['C  N  B'], scripts: [{ id: 's', source: `function tick() { if (frame === 2) log(String(send(${JSON.stringify(to)}, { hi: 1 }))); }` }] });
  /** Logs every message it gets as [robot, data.hi]. */
  const LISTEN = "function tick() { for (const m of inbox) log(JSON.stringify([m.robot, m.data.hi])); }";
  const listener = (tags: string[] = [], radio = true): object => ({
    format: 1,
    name: 'listener',
    grid: [radio ? 'K  N  B' : 'K  B'],
    legend: { K: { part: 'core', tags } },
    scripts: [{ id: 'l', source: LISTEN }],
  });

  it("send('*') reaches every teammate with a radio in reach, and only them", async () => {
    const w = await world();
    const s = w.spawnBlueprint(sender('*'), { x: 0, y: 300 });
    const a = w.spawnBlueprint(listener(), { x: 500, y: 300 });
    const enemy = w.spawnBlueprint(listener(), { x: 600, y: 300 }, { team: 1 });
    const deaf = w.spawnBlueprint(listener([], false), { x: 700, y: 300 });
    const far = w.spawnBlueprint(listener(), { x: 1800, y: 300 });
    run(w, 5);
    expect(logs(w, s)).toEqual(['true']);
    expect(logs(w, a)).toEqual([JSON.stringify([s.id, 1])]);
    for (const r of [enemy, deaf, far]) expect(logs(w, r)).toEqual([]);
    w.dispose();
  });

  it('send to a robot id reaches that robot; send to a tag reaches the cores that carry it', async () => {
    const w = await world();
    const a = w.spawnBlueprint(listener(['wing']), { x: 500, y: 300 });
    const b = w.spawnBlueprint(listener(['wing']), { x: 600, y: 300 });
    const c = w.spawnBlueprint(listener(), { x: 700, y: 300 });
    const toWing = w.spawnBlueprint(sender('wing'), { x: 0, y: 300 });
    const toC = w.spawnBlueprint(sender(String(c.id)), { x: 0, y: 310 });
    run(w, 5);
    expect(logs(w, a)).toEqual([JSON.stringify([toWing.id, 1])]);
    expect(logs(w, b)).toEqual([JSON.stringify([toWing.id, 1])]);
    expect(logs(w, c)).toEqual([JSON.stringify([toC.id, 1])]);
    w.dispose();
  });

  it('a jammed sender reaches nobody', async () => {
    const w = await world();
    const JAMMED = { format: 1, name: 'jammed', grid: ['C  N  B  J'], scripts: [{ id: 's', source: "function tick() { set('jammer', 'ignite', 1); if (frame === 3) log(String(send('*', { hi: 1 }))); }" }] };
    const s = w.spawnBlueprint(JAMMED, { x: 0, y: 300 });
    const a = w.spawnBlueprint(listener(), { x: 500, y: 300 });
    run(w, 6);
    expect(logs(w, s)).toEqual(['false']);
    expect(logs(w, a)).toEqual([]);
    w.dispose();
  });
});
