import { describe, expect, it } from 'vitest';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { PartInstance, Robot } from '../src/world/Robot';
import { parsePartDef } from '../src/parts/parsePartDef';
import { buildReplay, parseReplay, runReplay } from '../src/replay/replayFile';
import { isElectric } from '../src/weapons/ion';
import gunJson from '../src/parts/defs/gun.json';

const space = parseWorldFile({ name: 'space', ground: { width: 10, thickness: 2 }, spawn: { x: 0, y: 100 } });
/** An ion cannon on a core and two batteries, firing right while F is held; `s` turns it to surge shots. */
const SHOOTER = { format: 1, name: 'shooter', grid: ['B C Io>', 'B B B'], bindings: [{ key: 'f', mode: 'hold', target: 'ioncannon', channel: 'fire', value: 1 }, { key: 's', mode: 'hold', target: 'ioncannon', channel: 'surge', value: 1 }] };
/** A propeller (lifting while W is held) on a core and a battery. */
const TARGET = { format: 1, name: 'target', grid: ['P', 'C', 'B'] };

function partOf(robot: Robot, type: string): PartInstance {
  for (const p of robot.parts.values()) if (p.def.id === type) return p;
  throw new Error(type);
}

function vy(w: World, r: Robot): number {
  return w.physics.state(r.groups[partOf(r, 'core').group]!.bodyId).vy;
}

async function setup(opts: { faraday?: boolean; target?: object; surge?: boolean; gravity?: boolean } = {}) {
  // A replay keeps the world file and seed, not a gravity override: the replay test runs with gravity.
  const w = await World.create({ seed: 1, ...(opts.gravity ? {} : { gravityY: 0 }) }, space);
  const a = w.spawnBlueprint(SHOOTER, { x: 0, y: 100 });
  const b = w.spawnBlueprint(opts.target ?? TARGET, { x: 20, y: 100 }, { team: 1 });
  if (opts.faraday) w.setFaraday(true);
  w.step([{ robot: a.id, pressed: opts.surge ? ['f', 's'] : ['f'], released: [] }]);
  // The bolt flies 40 m/s: about half a second to cross 20 m.
  let burst = -1;
  for (let i = 0; i < 120 && burst < 0; i++) {
    w.step();
    if (w.events.some((e) => e.kind === 'ionBurst')) burst = w.tick;
  }
  return { w, a, b, burst };
}

describe('ion cannon', () => {
  it('its def: a gun with an ion block, no damage, energy per shot, no drop', async () => {
    const w = await World.create({ seed: 1 }, space);
    const d = w.registry.get('ioncannon');
    expect(d.ion).toEqual({ radius: 6, seconds: 2 });
    expect(d.gun?.damage).toBe(0);
    expect(d.gun?.energy).toBe(400);
    expect(d.gun?.gravity).toBe(0);
    expect(isElectric(d)).toBe(true);
    expect(isElectric(w.registry.get('frame'))).toBe(false);
    expect(isElectric(w.registry.get('warhead'))).toBe(false);
    expect(isElectric(w.registry.get('battery'))).toBe(true);
    expect(() => parsePartDef({ ...gunJson, id: 'x', gun: undefined, ion: { radius: 6, seconds: 2 } }, 'x.json')).toThrow(/ion is for guns/);
    w.dispose();
  });

  it('a hit cuts power to every electric part in reach for 2 s, hurts nothing, and the shot costs 400 J', async () => {
    const { w, a, b, burst } = await setup();
    expect(burst).toBeGreaterThan(0);
    const ev = w.events.find((e) => e.kind === 'ionBurst');
    expect(ev && ev.kind === 'ionBurst' && ev.parts).toBe(3);
    for (const p of b.parts.values()) {
      expect(p.status?.ion).toBeDefined();
      expect(p.health).toBe(p.def.health);
    }
    // The shooter paid for its shot (and maybe a second one by now: one every 2.5 s).
    expect(w.energy(a.id)!.stored).toBeLessThanOrEqual(600 + 4 * 1500 - 400 + 1e-6);
    // Dead: the target's pool is empty to it, and holding W lifts nothing.
    expect(w.energy(b.id)!.stored).toBe(0);
    w.step([{ robot: b.id, pressed: ['w'], released: [] }]);
    for (let i = 0; i < 30; i++) w.step();
    expect(Math.abs(vy(w, b))).toBeLessThan(0.05);
    // Back after 2 s: still holding W, it climbs; the mark is gone with nothing left in the status.
    for (let i = 0; i < 120; i++) w.step();
    expect(partOf(b, 'propeller').status).toBeUndefined();
    expect(w.energy(b.id)!.stored).toBeGreaterThan(0);
    expect(vy(w, b)).toBeGreaterThan(0.1);
    w.dispose();
  });

  it('a surge shot holds the parts at full: the target climbs with no key held', async () => {
    const { w, b } = await setup({ surge: true });
    const ev = w.events.find((e) => e.kind === 'ionBurst');
    expect(ev && ev.kind === 'ionBurst' && ev.surge).toBe(true);
    expect(partOf(b, 'propeller').status?.surge).toBeDefined();
    for (let i = 0; i < 30; i++) w.step();
    expect(vy(w, b)).toBeGreaterThan(0.5);
    w.dispose();
  });

  it('Faraday rule: an armor plate in front shields what is behind it, and only with the rule on', async () => {
    const shielded = { format: 1, name: 'shielded', grid: ['A P', 'A C', 'A B'] };
    const off = await setup({ target: shielded });
    expect(partOf(off.b, 'core').status?.ion).toBeDefined();
    off.w.dispose();
    const on = await setup({ target: shielded, faraday: true });
    expect(on.burst).toBeGreaterThan(0);
    expect(partOf(on.b, 'core').status).toBeUndefined();
    expect(partOf(on.b, 'battery').status).toBeUndefined();
    on.w.dispose();
  });

  it('replays to the same hash, the Faraday rule logged', async () => {
    const { w, burst } = await setup({ faraday: true, gravity: true });
    expect(burst).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) w.step();
    const replay = parseReplay(JSON.parse(JSON.stringify(buildReplay(w))));
    expect(replay.inputs.some((e) => e.world?.faraday === true)).toBe(true);
    const played = await runReplay(replay);
    expect(played.matches).toBe(true);
    expect(played.hash).toBe(w.hash());
    played.world.dispose();
    w.dispose();
  });
});
