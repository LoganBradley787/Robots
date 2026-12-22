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

describe('heat with the other features', () => {
  /** Radiators, a battery and the core on the left, a decoupler, then a battery with a laser on it (pointing up). */
  const SPLITTER = {
    format: 1,
    name: 'splitter',
    grid: ['Hr^ Hr^ .  z', 'B   C   d  B'],
    legend: { z: { part: 'laser', tags: ['zap'] }, d: { part: 'decoupler', rot: 270, tags: ['cut'] } },
    bindings: [
      { key: 'l', mode: 'hold', target: 'zap', channel: 'fire', value: 1 },
      { key: 'k', mode: 'pulse', target: 'cut', channel: 'fire', value: 1 },
    ],
  };

  it('a hot laser keeps its heat when its robot splits, and cools on in its piece without the radiators it left behind', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const r = w.spawnBlueprint(SPLITTER, { x: -100, y: 0.5 });
    w.setHeat(true);
    w.step(press(r.id, 'l'));
    run(w, 150);
    const laser = partOf(r, 'laser');
    const hot = laser.temp ?? 0;
    expect(hot).toBeGreaterThan(0.2);
    w.step([{ robot: r.id, pressed: ['k'], released: ['l'] }]);
    run(w, 2);
    const piece = w.robots.find((q) => q !== r && [...q.parts.values()].includes(laser));
    expect(piece).toBeDefined();
    expect(laser.temp ?? 0).toBeGreaterThan(hot * 0.9);
    // Left alone it cools only by its own shedding: slower than it would with the two radiators.
    expect(heatLists(piece!).open.length).toBe(0);
    const at = laser.temp ?? 0;
    run(w, 120);
    expect(laser.temp ?? 0).toBeLessThan(at);
    expect(laser.temp ?? 0).toBeGreaterThan(0);
    w.dispose();
  });
});

describe('air with the other features', () => {
  /** A box with a parachute on top, O opens it. */
  const DROP = {
    format: 1,
    name: 'drop',
    grid: ['.  Pc^ .', 'F  C   F'],
    legend: { 'Pc^': { part: 'parachute', tags: ['chute'] } },
    bindings: [{ key: 'o', mode: 'hold', target: 'chute', channel: 'open', value: 1 }],
  };

  it('on a terrain grid a canopy lands on the dirt and falls into a hole dug in it', async () => {
    const w = await World.create({ seed: 1 }, withTerrain(flat, 'flat:w400:d20'));
    const g = w.terra!.grid;
    w.editTerrain(0.5, -4, 4, ' ');
    w.step();
    const r = w.spawnBlueprint(DROP, { x: 0.5, y: 40 });
    w.step(press(r.id, 'o'));
    run(w, 2400);
    const views = w.liveCanopies();
    expect(views.length).toBe(1);
    const nodes = views[0]!.nodes;
    // Down in the hole (its floor is about 8 m down), and never inside a dirt cell.
    expect(Math.min(...nodes.map((p) => p.y))).toBeLessThan(-2);
    for (const p of nodes) expect(g.solidAt(p.x, p.y)).toBe(false);
    w.dispose();
  });

  it('a packed parachute on a docked guest is still packed when it wakes, and opens', async () => {
    const w = await World.create({ seed: 1 }, flat);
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
      grid: ['Pc^ .', 'F   C', '.   k'],
      legend: { k: { part: 'dockport', rot: 180, tags: ['plug'] }, 'Pc^': { part: 'parachute', tags: ['chute'] } },
      bindings: [
        { key: 'l', mode: 'toggle', target: 'plug', channel: 'latch', value: 1 },
        { key: 'o', mode: 'hold', target: 'chute', channel: 'open', value: 1 },
      ],
    };
    const h = w.spawnBlueprint(HOST, { x: -100, y: 0.5 });
    const g = w.spawnBlueprint(GUEST, { x: -100, y: 5.5 });
    w.step([...press(h.id, 'l'), ...press(g.id, 'l')]);
    for (let i = 0; i < 300 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    expect(w.events.some((e) => e.kind === 'docked')).toBe(true);
    run(w, 30);
    expect(w.liveCanopies().length).toBe(0);
    w.step(press(h.id, 'r'));
    w.step();
    const woke = w.events.find((e) => e.kind === 'coreWoke') as { robot: number } | undefined;
    expect(w.robotById(woke?.robot ?? -1)?.name).toBe('guest');
    w.step(press(woke!.robot, 'o'));
    run(w, 5);
    expect(w.liveCanopies().length).toBe(1);
    w.dispose();
  });
});
