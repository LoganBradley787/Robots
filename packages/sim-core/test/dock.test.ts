import { describe, expect, it } from 'vitest';
import flatJson from '../../../worlds/flat.json';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { validateBlueprint } from '../src/blueprint/validate';
import { defaultRegistry } from '../src/parts/registry';

const flat = parseWorldFile(flatJson);
const press = (robot: number, ...keys: string[]) => [{ robot, pressed: keys, released: [] as string[] }];

/** A core with a dock socket on top (acts N), tagged `sock`. L holds the latch, R releases. */
const HOST = {
  format: 1,
  name: 'host',
  grid: ['F s F', 'F C F'],
  legend: { s: { part: 'docksocket', tags: ['sock'] } },
  bindings: [
    { key: 'l', mode: 'toggle', target: 'sock', channel: 'latch', value: 1 },
    { key: 'r', mode: 'hold', target: 'sock', channel: 'release', value: 1 },
  ],
};
/** A core over a plug that faces down. L latches the plug. */
const GUEST = {
  format: 1,
  name: 'guest',
  grid: ['F C', '. k'],
  legend: { k: { part: 'dockplug', rot: 180, tags: ['plug'] } },
  bindings: [{ key: 'l', mode: 'toggle', target: 'plug', channel: 'latch', value: 1 }],
};

async function dockScene(): Promise<{ w: World; host: number; guest: number }> {
  const w = await World.create({ seed: 1 }, flat);
  const host = w.spawnBlueprint(HOST, { x: -100, y: 0.5 });
  const guest = w.spawnBlueprint(GUEST, { x: -100, y: 4.5 });
  w.step([...press(host.id, 'l'), ...press(guest.id, 'l')]);
  return { w, host: host.id, guest: guest.id };
}

describe('combine (dock parts)', () => {
  it('pulls a latched plug onto a latched socket and welds the guest in, CLANK', async () => {
    const { w, host, guest } = await dockScene();
    for (let i = 0; i < 240 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    const docked = w.events.find((e) => e.kind === 'docked');
    expect(docked).toMatchObject({ robot: host, guest, name: 'guest', scope: 'sock' });
    expect(w.robotById(guest)).toBeUndefined();
    const h = w.robotById(host);
    // One robot, one body, every part of both.
    expect(h?.groups.length).toBe(1);
    expect(h?.parts.size).toBe(9);
    expect([...(h?.parts.values() ?? [])].filter((p) => p.tags.includes('sock.plug')).length).toBe(1);
    w.step();
    expect(w.partOutput(host, 'docksocket@1,1', 'docked')).toBe(1);
    w.dispose();
  });

  it('docks a guest with joints (a gun on a rotator): the rebuild gives the host its joint, and a release takes it back', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const host = w.spawnBlueprint(HOST, { x: -100, y: 0.5 });
    const TURRET = { ...GUEST, name: 'turret', grid: ['g .', 'r .', 'F C', '. k'], legend: { ...GUEST.legend, r: { part: 'rotator' }, g: { part: 'gun' } } };
    const guest = w.spawnBlueprint(TURRET, { x: -100, y: 4.5 });
    expect(guest.groups.length).toBe(2);
    w.step([...press(host.id, 'l'), ...press(guest.id, 'l')]);
    for (let i = 0; i < 240 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    expect(w.events.find((e) => e.kind === 'dockBlocked')).toBeUndefined();
    expect(w.events.find((e) => e.kind === 'docked')).toMatchObject({ robot: host.id, guest: guest.id });
    w.step();
    const h = w.robotById(host.id)!;
    expect(h.groups.length).toBe(2);
    expect(h.parts.size).toBe(11);
    for (let i = 0; i < 30; i++) w.step();
    w.step(press(host.id, 'r'));
    w.step();
    const woke = w.events.find((e) => e.kind === 'coreWoke') as { robot: number } | undefined;
    const back = w.robotById(woke?.robot ?? -1);
    expect(back?.name).toBe('turret');
    expect(back?.groups.length).toBe(2);
    w.dispose();
  });

  it('lets the guest go on release: it wakes as itself, with its own name, tags and controls', async () => {
    const { w, host } = await dockScene();
    for (let i = 0; i < 240 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    for (let i = 0; i < 30; i++) w.step();
    w.step(press(host, 'r'));
    w.step();
    const woke = w.events.find((e) => e.kind === 'coreWoke');
    expect(woke).toBeDefined();
    const back = w.robotById((woke as { robot: number }).robot);
    expect(back?.name).toBe('guest');
    expect(back?.woke).toBeUndefined();
    expect([...(back?.parts.values() ?? [])].some((p) => p.tags.includes('plug'))).toBe(true);
    expect([...(back?.parts.values() ?? [])].every((p) => !p.tags.some((t) => t.startsWith('sock')))).toBe(true);
    expect(back?.blueprint.bindings.length).toBe(1);
    expect(w.robotById(host)?.parts.size).toBe(6);
    // It can dock again: latch both and it comes back.
    w.step([...press(host, 'l'), ...press(host, 'l'), ...press(back?.id ?? 0, 'l'), ...press(back?.id ?? 0, 'l')]);
    w.dispose();
  });

  it('hangs a wide guest on its plug alone: faces touching the hull are cut, so a release lets all of it go', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const host = w.spawnBlueprint(HOST, { x: -100, y: 0.5 });
    const guest = w.spawnBlueprint({ ...GUEST, grid: ['F C F', 'F k F'] }, { x: -100, y: 4.5 });
    w.step([...press(host.id, 'l'), ...press(guest.id, 'l')]);
    for (let i = 0; i < 300 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    expect(w.events.some((e) => e.kind === 'docked')).toBe(true);
    const h = w.robotById(host.id);
    const cutFrames = [...(h?.parts.values() ?? [])].filter((p) => p.tags.includes('sock') && p.def.id === 'frame' && (p.cut ?? []).includes('S'));
    expect(cutFrames.length).toBe(2);
    for (let i = 0; i < 30; i++) w.step();
    w.step(press(host.id, 'r'));
    w.step();
    expect(w.robotById(host.id)?.parts.size).toBe(6);
    expect(w.events.some((e) => e.kind === 'coreWoke')).toBe(true);
    w.dispose();
  });

  it('is deterministic: the same docking twice gives the same hash', async () => {
    const run = async (): Promise<string> => {
      const { w, host } = await dockScene();
      for (let i = 0; i < 200; i++) w.step();
      w.step(press(host, 'r'));
      for (let i = 0; i < 60; i++) w.step();
      const h = w.hash();
      w.dispose();
      return h;
    };
    expect(await run()).toBe(await run());
  });

  it('spawns a robot with guests already docked (docked field), and they burst off as themselves', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const combined = { ...HOST, docked: [{ socket: 'sock', recipe: 'guest' }], recipes: { guest: GUEST } };
    const h = w.spawnBlueprint(combined, { x: -100, y: 0.5 });
    expect(h.parts.size).toBe(9);
    expect([...h.parts.values()].filter((p) => p.guestOf?.name === 'guest').length).toBe(1);
    w.step();
    w.step();
    expect(w.partOutput(h.id, 'docksocket@1,1', 'docked')).toBe(1);
    w.step(press(h.id, 'r'));
    w.step();
    const woke = w.events.find((e) => e.kind === 'coreWoke');
    expect(w.robotById((woke as { robot: number }).robot)?.name).toBe('guest');
    w.dispose();
  });

  it('says what is wrong with a docked list it cannot place', () => {
    const r = defaultRegistry();
    const bad = validateBlueprint({ ...HOST, docked: [{ socket: 'nope', recipe: 'guest' }], recipes: { guest: GUEST } }, r);
    expect(bad.issues.find((i) => i.code === 'BAD_DOCKED')?.message).toMatch(/socket 'nope'.*sock/);
    const missing = validateBlueprint({ ...HOST, docked: [{ socket: 'sock', recipe: 'other' }], recipes: { guest: GUEST } }, r);
    expect(missing.issues.find((i) => i.code === 'BAD_DOCKED')?.message).toMatch(/no recipe named 'other'/);
    const overlap = validateBlueprint({ ...HOST, grid: ['. F .', 'F s F', 'F C F'], docked: [{ socket: 'sock', recipe: 'guest' }], recipes: { guest: GUEST } }, r);
    expect(overlap.issues.find((i) => i.code === 'BAD_DOCKED')?.message).toMatch(/overlap/);
  });
});

