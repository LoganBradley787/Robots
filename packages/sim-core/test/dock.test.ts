import { describe, expect, it } from 'vitest';
import flatJson from '../../../worlds/flat.json';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { validateBlueprint } from '../src/blueprint/validate';
import { defaultRegistry } from '../src/parts/registry';

const flat = parseWorldFile(flatJson);
const press = (robot: number, ...keys: string[]) => [{ robot, pressed: keys, released: [] as string[] }];

/** A heavier core robot with a dock port on top (acts N), tagged `sock`. L holds the latch, R releases. */
const HOST = {
  format: 1,
  name: 'host',
  grid: ['F s F', 'F C F'],
  legend: { s: { part: 'dockport', tags: ['sock'] } },
  bindings: [
    { key: 'l', mode: 'toggle', target: 'sock', channel: 'latch', value: 1 },
    { key: 'r', mode: 'hold', target: 'sock', channel: 'release', value: 1 },
  ],
};
/** A lighter core robot over a port that faces down. L latches it. */
const GUEST = {
  format: 1,
  name: 'guest',
  grid: ['F C', '. k'],
  legend: { k: { part: 'dockport', rot: 180, tags: ['plug'] } },
  bindings: [{ key: 'l', mode: 'toggle', target: 'plug', channel: 'latch', value: 1 }],
};

async function dockScene(): Promise<{ w: World; host: number; guest: number }> {
  const w = await World.create({ seed: 1 }, flat);
  const host = w.spawnBlueprint(HOST, { x: -100, y: 0.5 });
  const guest = w.spawnBlueprint(GUEST, { x: -100, y: 4.5 });
  w.step([...press(host.id, 'l'), ...press(guest.id, 'l')]);
  return { w, host: host.id, guest: guest.id };
}

describe('combine (dock ports)', () => {
  it('pulls two latched ports together and welds the lighter robot into the heavier, CLANK', async () => {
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
    expect(w.partOutput(host, 'dockport@1,1', 'docked')).toBe(1);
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

  it('hangs a wide guest on its port alone: faces touching the hull are cut, so a release lets all of it go', async () => {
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
    const combined = { ...HOST, docked: [{ port: 'sock', recipe: 'guest' }], recipes: { guest: GUEST } };
    const h = w.spawnBlueprint(combined, { x: -100, y: 0.5 });
    expect(h.parts.size).toBe(9);
    expect([...h.parts.values()].filter((p) => p.guestOf?.name === 'guest').length).toBe(1);
    w.step();
    w.step();
    expect(w.partOutput(h.id, 'dockport@1,1', 'docked')).toBe(1);
    w.step(press(h.id, 'r'));
    w.step();
    const woke = w.events.find((e) => e.kind === 'coreWoke');
    expect(w.robotById((woke as { robot: number }).robot)?.name).toBe('guest');
    w.dispose();
  });

  it('says what is wrong with a docked list it cannot place', () => {
    const r = defaultRegistry();
    const bad = validateBlueprint({ ...HOST, docked: [{ port: 'nope', recipe: 'guest' }], recipes: { guest: GUEST } }, r);
    expect(bad.issues.find((i) => i.code === 'BAD_DOCKED')?.message).toMatch(/port 'nope'.*sock/);
    const missing = validateBlueprint({ ...HOST, docked: [{ port: 'sock', recipe: 'other' }], recipes: { guest: GUEST } }, r);
    expect(missing.issues.find((i) => i.code === 'BAD_DOCKED')?.message).toMatch(/no recipe named 'other'/);
    const overlap = validateBlueprint({ ...HOST, grid: ['. F .', 'F s F', 'F C F'], docked: [{ port: 'sock', recipe: 'guest' }], recipes: { guest: GUEST } }, r);
    expect(overlap.issues.find((i) => i.code === 'BAD_DOCKED')?.message).toMatch(/overlap/);
  });

  it('lets the heavier robot host, whichever one came to whom', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const light = w.spawnBlueprint(HOST, { x: -100, y: 0.5 });
    // The same guest with a battery block: heavier than the robot under it.
    const heavy = w.spawnBlueprint({ ...GUEST, name: 'heavy', grid: ['B B B', 'B B B', 'F C .', '. k .'], legend: { ...GUEST.legend, B: { part: 'battery' } } }, { x: -100, y: 4.5 });
    w.step([...press(light.id, 'l'), ...press(heavy.id, 'l')]);
    for (let i = 0; i < 300 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    expect(w.events.find((e) => e.kind === 'docked')).toMatchObject({ robot: heavy.id, guest: light.id, name: 'host' });
    expect(w.robotById(light.id)).toBeUndefined();
    w.dispose();
  });

  it('a release is an undocking: the woken guest is marked undocked, both ports rest, and the two get clear', async () => {
    const { w, host } = await dockScene();
    for (let i = 0; i < 240 && !w.events.some((e) => e.kind === 'docked'); i++) w.step();
    for (let i = 0; i < 30; i++) w.step();
    w.step(press(host, 'r'));
    w.step();
    const woke = w.events.find((e) => e.kind === 'coreWoke') as { robot: number; undocked?: true } | undefined;
    expect(woke?.undocked).toBe(true);
    const back = woke?.robot ?? -1;
    w.step();
    expect(w.partOutput(host, 'dockport@1,1', 'resting')).toBeGreaterThan(1.5);
    // Both still latched (the toggles stay on), but nothing pulls while they rest: they come apart.
    for (let i = 0; i < 60; i++) w.step();
    expect(w.events.filter((e) => e.kind === 'docked').length).toBe(1);
    const gap = (): number => {
      const a = w.robotById(host)!.groups[0]!.bodyId;
      const b = w.robotById(back)!.groups[0]!.bodyId;
      return Math.hypot(w.physics.state(a).x - w.physics.state(b).x, w.physics.state(a).y - w.physics.state(b).y);
    };
    expect(gap()).toBeGreaterThan(1.6);
    w.dispose();
  });

  it('treats two ports built face to face in one blueprint as docked, and lets go of the piece on release', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const BOTH = {
      format: 1,
      name: 'both',
      grid: ['. F .', '. b .', 'F a F', 'F C F'],
      legend: { a: { part: 'dockport', tags: ['low'] }, b: { part: 'dockport', rot: 180, tags: ['high'] } },
      bindings: [{ key: 'r', mode: 'hold', target: 'low', channel: 'release', value: 1 }],
    };
    const r = w.spawnBlueprint(BOTH, { x: -100, y: 0.5 });
    w.step();
    w.step();
    expect(w.partOutput(r.id, 'dockport@1,1', 'docked')).toBe(1);
    expect(w.partOutput(r.id, 'dockport@1,2', 'docked')).toBe(1);
    w.step(press(r.id, 'r'));
    w.step();
    expect(w.robots.length).toBe(2);
    w.dispose();
  });
});
