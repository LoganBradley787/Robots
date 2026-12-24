import { describe, expect, it } from 'vitest';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { airDensity } from '../src/world/canopy';

const sky = parseWorldFile({ name: 'sky', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });

/** A 13 kg car with a parachute on top: `o` opens it, `k` cuts it. */
const CAR = {
  format: 1,
  name: 'para-car',
  grid: ['.  .  Pc^ .  .  .', 'F  F  C   B  F  F', 'W  .  .   .  .  W'],
  legend: { W: { part: 'wheel', tags: ['wheels'] } },
  bindings: [
    { key: 'o', mode: 'hold', target: 'parachute', channel: 'open', value: 1 },
    { key: 'k', mode: 'hold', target: 'parachute', channel: 'cut', value: 1 },
  ],
};
const press = (robot: number, key: string) => [{ robot, pressed: [key], released: [] }];

async function drop(y = 300) {
  const w = await World.create({ seed: 1 }, sky);
  const r = w.spawnBlueprint(CAR, { x: 0, y });
  const body = r.groups[0]?.bodyId as number;
  return { w, r, body };
}

const steps = (w: World, n: number) => {
  for (let i = 0; i < n; i++) w.step();
};

describe('parachutes and balloons (air)', () => {
  it('a packed chute is in its part: nothing out, and the car falls as if it had none', async () => {
    const { w, body } = await drop();
    steps(w, 120);
    expect(w.liveCanopies()).toEqual([]);
    // Two seconds of free fall: about 19.6 m/s, a little less for the body's own air drag.
    expect(w.physics.state(body).vy).toBeLessThan(-19);
    w.dispose();
  });

  it('opened, it streams out, fills, and holds the car to a slow fall from its own point, above it', async () => {
    const { w, r, body } = await drop();
    steps(w, 180);
    w.step(press(r.id, 'o'));
    const first = w.liveCanopies()[0];
    expect(first?.fill).toBe(0);
    steps(w, 90);
    const later = w.liveCanopies()[0];
    expect(later?.fill).toBeGreaterThan(0.9);
    steps(w, 240);
    const s = w.physics.state(body);
    // About 5 m/s down under 12 square meters, from about 30 m/s at the opening.
    expect(s.vy).toBeGreaterThan(-7);
    expect(s.vy).toBeLessThan(-3);
    const cp = w.liveCanopies()[0];
    expect(cp?.tie).toBeDefined();
    const mid = (cp?.nodes ?? []).reduce((a, p) => a + p.y, 0) / (cp?.nodes.length ?? 1);
    // Spread out in order, edge to edge: not folded back on itself (it once hung as a zigzag one panel wide).
    const xs = (cp?.nodes ?? []).map((p) => p.x);
    expect(Math.abs((xs[4] ?? 0) - (xs[0] ?? 0))).toBeGreaterThan(4);
    const way = Math.sign((xs[4] ?? 0) - (xs[0] ?? 0));
    for (let i = 0; i < 4; i++) expect(((xs[i + 1] ?? 0) - (xs[i] ?? 0)) * way).toBeGreaterThan(0.8);
    // The canopy trails the fall: above its tie, about a line's length up.
    expect(mid - (cp?.tie?.y ?? 0)).toBeGreaterThan(5);
    expect(cp?.nodes.length).toBe(5);
    expect(w.events.some((e) => e.kind === 'canopyOpen')).toBe(true);
    w.dispose();
  });

  it('cut loose, the canopy flies off on its own and the car falls free again', async () => {
    const { w, r, body } = await drop();
    steps(w, 60);
    w.step(press(r.id, 'o'));
    steps(w, 300);
    const slow = w.physics.state(body).vy;
    w.step(press(r.id, 'k'));
    steps(w, 120);
    expect(w.physics.state(body).vy).toBeLessThan(slow - 10);
    const cp = w.liveCanopies()[0];
    expect(cp?.tie).toBeUndefined();
    expect(w.events.some((e) => e.kind === 'canopyLoose')).toBe(true);
    w.dispose();
  });

  it('a shell through a panel tears it, and the torn chute drags less', async () => {
    const fall = async (tear: boolean): Promise<number> => {
      const { w, r, body } = await drop();
      steps(w, 60);
      w.step(press(r.id, 'o'));
      steps(w, 240);
      if (tear) {
        // Through every panel, from the side, as a burst of shells would: each takes all of a panel's health.
        const cp = w.liveCanopies()[0];
        const ys = (cp?.nodes ?? []).map((p) => p.y);
        const y = ys.reduce((a, b) => a + b, 0) / ys.length;
        const canopies = (w as unknown as { canopies: { hit: (...a: unknown[]) => void } }).canopies;
        const host = (w as unknown as { ch: () => unknown }).ch();
        for (let k = 0; k < 4; k++) canopies.hit(host, -20, y, 20, y, 20, 99);
      }
      steps(w, 240);
      const vy = w.physics.state(body).vy;
      if (tear) expect(w.events.filter((e) => e.kind === 'canopyTorn').length).toBeGreaterThan(0);
      w.dispose();
      return vy;
    };
    const whole = await fall(false);
    const torn = await fall(true);
    expect(torn).toBeLessThan(whole - 1);
  });

  it('shooting off its part lets it go', async () => {
    const { w, r } = await drop();
    steps(w, 60);
    w.step(press(r.id, 'o'));
    steps(w, 60);
    const chute = r.parts.get('parachute@2,2');
    expect(chute).toBeDefined();
    if (chute) chute.health = 0;
    steps(w, 2);
    expect(w.liveCanopies()[0]?.tie).toBeUndefined();
    w.dispose();
  });

  it('balloons float a robot where their lift meets its weight, and the air thins with height', async () => {
    expect(airDensity(0)).toBe(1.2);
    expect(airDensity(300)).toBeCloseTo(0.6, 12);
    const w = await World.create({ seed: 1 }, sky);
    const bp = { format: 1, name: 'lifter', grid: ['Bl^ .  Bl^ .  Bl^', 'F   B  C   F  B'] };
    const r = w.spawnBlueprint(bp, { x: 0, y: 3 });
    const body = r.groups[0]?.bodyId as number;
    steps(w, 60 * 150);
    const s = w.physics.state(body);
    // 3 balloons of 6 m3 against 12.1 kg (11.2 of parts, 0.9 of bags): (rho - 0.17) * 18 * 9.81 = 12.1 * 9.81 at rho
    // 0.842, 128 m up. It creeps up to it.
    expect(s.y).toBeGreaterThan(90);
    expect(s.y).toBeLessThan(135);
    expect(Math.abs(s.vy)).toBeLessThan(1);
    expect(w.liveCanopies().length).toBe(3);
    w.dispose();
  });

  it('a popped balloon is gone', async () => {
    const w = await World.create({ seed: 1 }, sky);
    const r = w.spawnBlueprint({ format: 1, name: 'one', grid: ['Bl^', 'C'] }, { x: 0, y: 3 });
    w.step();
    const bag = w.liveCanopies()[0]?.nodes[0];
    expect(bag).toBeDefined();
    const canopies = (w as unknown as { canopies: { hit: (...a: unknown[]) => void } }).canopies;
    const host = (w as unknown as { ch: () => unknown }).ch();
    canopies.hit(host, (bag?.x ?? 0) - 5, bag?.y ?? 0, (bag?.x ?? 0) + 5, bag?.y ?? 0, 5, 2);
    w.step();
    expect(w.liveCanopies()).toEqual([]);
    expect(w.events.some((e) => e.kind === 'canopyPopped')).toBe(true);
    void r;
    w.dispose();
  });

  it('is deterministic with chutes and balloons in it', async () => {
    const run = async (): Promise<string> => {
      const { w, r } = await drop(120);
      w.spawnBlueprint({ format: 1, name: 'lifter', grid: ['Bl^ .  Bl^', 'F   C  F'] }, { x: 30, y: 3 });
      steps(w, 30);
      w.step(press(r.id, 'o'));
      steps(w, 200);
      const h = w.hash();
      w.dispose();
      return h;
    };
    expect(await run()).toBe(await run());
  });
});
