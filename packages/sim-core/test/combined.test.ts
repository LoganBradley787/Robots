import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import flatJson from '../../../worlds/flat.json';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { parseWorldFile, withTerrain } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { PartInstance, Robot } from '../src/world/Robot';
import { ionize } from '../src/weapons/ion';
import { heatLists } from '../src/world/heat';

// next/all: the features of the next builds meeting each other (remote, ion, dock, rope, terrain, heat, servo).

let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

const flat = parseWorldFile(flatJson);
const space = parseWorldFile({ name: 'space', ground: { width: 10, thickness: 2 }, spawn: { x: 0, y: 300 } });
const press = (robot: number, ...keys: string[]) => [{ robot, pressed: keys, released: [] as string[] }];
const run = (w: World, ticks: number): void => {
  for (let i = 0; i < ticks; i++) w.step();
};
const partOf = (r: Robot, kind: string): PartInstance => {
  const p = [...r.parts.values()].find((q) => q.def.id === kind);
  if (!p) throw new Error(`no ${kind} on ${r.name}`);
  return p;
};
/** Marks a part dead from an ion hit for `ticks`, as a burst would (the world lists it to clear later). */
const killFor = (w: World, part: PartInstance, ticks: number): void => {
  if (ionize(part, w.tick + ticks, false)) (w as unknown as { ionized: PartInstance[] }).ionized.push(part);
};

describe('ion against remote control', () => {
  /** Drives every remote robot it reaches: gyro spin is the frame number over 1000, so a held value shows a lost link. */
  const COMMAND = `function tick() { for (const d of remotes()) drive(d.id, 'gyro', 'spin', frame / 1000); }`;
  const COMMANDER = { format: 1, name: 'cmd', grid: ['C  N  B'], scripts: [{ id: 'c', source: COMMAND }] };
  const DRONE = { format: 1, name: 'drone', remote: true, grid: ['C  N  G'] };
  const spin = (w: World, r: Robot): number => w.channelValue(r.id, 'gyro@2,0', 'spin') ?? -1;
  /** Whether the drone took a new order over these ticks. */
  const driven = (w: World, r: Robot, ticks: number): boolean => {
    const was = spin(w, r);
    run(w, ticks);
    return spin(w, r) !== was;
  };

  it('a drone whose core is dead drops out of reach, and comes back when it lives again', async () => {
    const w = await World.create({ seed: 1, gravityY: 0, scripts: host }, space);
    w.spawnBlueprint(COMMANDER, { x: 0, y: 300 });
    const d = w.spawnBlueprint(DRONE, { x: 100, y: 300 });
    run(w, 5);
    expect(driven(w, d, 3)).toBe(true);
    killFor(w, partOf(d, 'core'), 30);
    run(w, 2);
    expect(driven(w, d, 20)).toBe(false);
    run(w, 15);
    expect(driven(w, d, 3)).toBe(true);
    w.dispose();
  });

  it('a dead radio drops the link too', async () => {
    const w = await World.create({ seed: 1, gravityY: 0, scripts: host }, space);
    w.spawnBlueprint(COMMANDER, { x: 0, y: 300 });
    const d = w.spawnBlueprint(DRONE, { x: 100, y: 300 });
    run(w, 5);
    expect(driven(w, d, 3)).toBe(true);
    killFor(w, partOf(d, 'radio'), 30);
    run(w, 2);
    expect(driven(w, d, 20)).toBe(false);
    run(w, 15);
    expect(driven(w, d, 3)).toBe(true);
    w.dispose();
  });
});

describe('dock ports with the other features', () => {
  const HOST = {
    format: 1,
    name: 'host',
    grid: ['F s F', 'F C F', 'A A A'],
    legend: { s: { part: 'dockport', tags: ['sock'] } },
    bindings: [
      { key: 'l', mode: 'toggle', target: 'sock', channel: 'latch', value: 1 },
      { key: 'r', mode: 'hold', target: 'sock', channel: 'release', value: 1 },
    ],
  };
  const GUEST = {
    format: 1,
    name: 'guest',
    grid: ['Hr^ .', 'F   C', '.   k'],
    legend: { k: { part: 'dockport', rot: 180, tags: ['plug'] } },
    bindings: [{ key: 'l', mode: 'toggle', target: 'plug', channel: 'latch', value: 1 }],
  };
  async function docked(guest: object): Promise<{ w: World; hostId: number }> {
    const w = await World.create({ seed: 1 }, flat);
    const h = w.spawnBlueprint(HOST, { x: -100, y: 0.5 });
    const g = w.spawnBlueprint(guest, { x: -100, y: 5.5 });
    w.step([...press(h.id, 'l'), ...press(g.id, 'l')]);
    for (let i = 0; i < 300 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    expect(w.events.some((e) => e.kind === 'docked')).toBe(true);
    w.step();
    return { w, hostId: h.id };
  }

  it('ports dead from an ion hit keep the weld', async () => {
    const { w, hostId } = await docked(GUEST);
    const h = w.robotById(hostId)!;
    const size = h.parts.size;
    for (const p of h.parts.values()) if (p.def.id === 'dockport') killFor(w, p, 120);
    run(w, 150);
    expect(w.robotById(hostId)?.parts.size).toBe(size);
    expect(w.events.some((e) => e.kind === 'coreWoke' || e.kind === 'split')).toBe(false);
    w.dispose();
  });

  it("a guest's radiator cools the joined robot (heat lists go by the robot it is part of now)", async () => {
    const { w, hostId } = await docked(GUEST);
    expect(heatLists(w.robotById(hostId)!).open.map((p) => p.def.id)).toEqual(['radiator']);
    w.dispose();
  });

  it("a guest wakes with its own remote and limbsPass, not the host's", async () => {
    const { w, hostId } = await docked({ ...GUEST, remote: true, limbsPass: true });
    for (let i = 0; i < 30; i++) w.step();
    w.step(press(hostId, 'r'));
    w.step();
    const woke = w.events.find((e) => e.kind === 'coreWoke') as { robot: number } | undefined;
    const back = w.robotById(woke?.robot ?? -1);
    expect(back?.name).toBe('guest');
    expect(back?.blueprint.remote).toBe(true);
    expect(back?.blueprint.limbsPass).toBe(true);
    expect(w.robotById(hostId)?.blueprint.remote).toBeUndefined();
    w.dispose();
  });
});

describe('rope against terrain', () => {
  const HOOK = {
    format: 1,
    name: 'hooker',
    grid: ['C', 'Gpv'],
    bindings: [{ key: 'f', mode: 'hold', target: 'grapple', channel: 'fire', value: 1 }],
  };

  it('an end stuck in dirt holds while other cells of its chunk are dug, and lets go when its own cell is', async () => {
    const w = await World.create({ seed: 1, gravityY: 0 }, withTerrain(flat, 'flat:w400:d20'));
    const me = w.spawnBlueprint(HOOK, { x: 0.5, y: 12 });
    const gid = [...me.parts.keys()].find((k) => k.startsWith('grapple')) as string;
    w.step(press(me.id, 'f'));
    for (let i = 0; i < 60 && w.partOutput(me.id, gid, 'hooked') !== 1; i++) w.step();
    expect(w.partOutput(me.id, gid, 'hooked')).toBe(1);
    const rope = w.liveRopes()[0]!;
    const ex = rope.pts[rope.pts.length - 2] as number;
    // Dig two cells a few meters off, in the same 32 m chunk: the chunk is meshed again, the rope holds.
    w.editTerrain(ex + 4, -0.5, 0.6, ' ');
    w.editTerrain(ex - 4, -0.5, 0.6, ' ');
    run(w, 10);
    expect(w.events.some((e) => e.kind === 'terrain')).toBe(true);
    expect(w.partOutput(me.id, gid, 'hooked')).toBe(1);
    // Dig the cell the end is in: it lets go.
    w.editTerrain(ex, -0.5, 1.2, ' ');
    run(w, 5);
    expect(w.partOutput(me.id, gid, 'hooked')).toBe(0);
    expect(w.events.some((e) => e.kind === 'unhooked')).toBe(true);
    w.dispose();
  });
});
