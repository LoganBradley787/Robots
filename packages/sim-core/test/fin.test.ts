import { describe, expect, it } from 'vitest';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { fin, wingCoefficients } from '../src/behaviors/fin';
import { defaultRegistry } from '../src/parts/registry';
import type { BehaviorContext } from '../src/behaviors/registry';
import type { BodyState } from '../src/physics/PhysicsWorld';

const sky = parseWorldFile({ name: 'sky', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });
const DEFLECT = [{ key: 'f', mode: 'hold', target: 'fin', channel: 'deflect', value: 1 }];
/** A rod with a core on top and a fin on each side of its tail. */
const ROD = { format: 1, name: 'rod', grid: ['.  C  .', '.  F  .', 'L^ F  L^'], bindings: DEFLECT };
const hold = (robot: number, key: string) => [{ robot, pressed: [key], released: [] }];

/** Runs the fin behavior against a fake body: returns the force it applies, or undefined when it applies none. */
function forceOn(state: Partial<BodyState>, opts: { deflect?: number; rot?: 0 | 90 | 180 | 270; localY?: number; inertia?: number; others?: number } = {}) {
  const def = defaultRegistry().get('fin');
  let force: { fx: number; fy: number; px: number; py: number } | undefined;
  const s: BodyState = { x: 0, y: 0, angle: 0, vx: 0, vy: 0, w: 0, ...state };
  let damping = 0;
  const ctx = {
    dt: 1 / 60,
    physics: {
      state: () => s,
      massProperties: () => ({ mass: 3, comX: 0, comY: 0, inertia: opts.inertia ?? 12 }),
      addForceAt: (_id: number, fx: number, fy: number, px: number, py: number) => {
        force = { fx, fy, px, py };
      },
      addDamping: (_id: number, rate: number) => {
        damping += rate + (opts.others ?? 0);
      },
      damping: () => damping,
    },
    part: { def, rot: opts.rot ?? 0, localX: 0, localY: opts.localY ?? -2 },
    group: { bodyId: 1 },
    value: () => opts.deflect ?? 0,
    config: (key: string) => def.behaviorConfig?.[key] ?? 0,
  } as unknown as BehaviorContext;
  fin.plan(ctx)?.run(1);
  return force;
}

describe('wings (fins)', () => {
  const k = 0.5 * 1.2 * 0.3;
  const shape = { lift: 5, stall: 14, soft: 8, cd0: 0.03, induced: 0.06 };

  it('is a 0.3 kg, 10 health wing cell with a deflect input and no power draw', () => {
    const d = defaultRegistry().get('fin');
    expect(d).toMatchObject({ name: 'Wing', mass: 0.3, health: 10, powerDraw: 0, acts: 'N', behavior: 'fin' });
    expect(d.inputs).toEqual([{ name: 'deflect', min: -1, max: 1, default: 0 }]);
  });

  it('the lift is a straight line to the stall, then falls to a flat plate', () => {
    const deg = Math.PI / 180;
    expect(wingCoefficients(0, shape)).toEqual({ cl: 0, cd: 0.03, stalled: 0 });
    expect(wingCoefficients(10 * deg, shape).cl).toBeCloseTo(5 * 10 * deg, 12);
    expect(wingCoefficients(-10 * deg, shape).cl).toBeCloseTo(-5 * 10 * deg, 12);
    // The most lift is at the stall; past it the lift falls, and broadside there is none, only drag.
    const atStall = wingCoefficients(14 * deg, shape).cl;
    expect(wingCoefficients(18 * deg, shape).cl).toBeLessThan(atStall);
    expect(wingCoefficients(30 * deg, shape).cl).toBeCloseTo(Math.sin(60 * deg), 12);
    expect(wingCoefficients(90 * deg, shape).cl).toBeCloseTo(0, 12);
    expect(wingCoefficients(90 * deg, shape).cd).toBeCloseTo(2.03, 12);
  });

  it('a still wing does nothing; one moving along its plate only drags', () => {
    expect(forceOn({})).toBeUndefined();
    const along = forceOn({ vy: 50 });
    expect(along?.fx).toBeCloseTo(0, 9);
    expect(along?.fy).toBeCloseTo(-k * 0.03 * 2500, 9);
  });

  it('lifts across the air, the same either way along the plate and either side of it (symmetric)', () => {
    // A horizontal plate (rotation 90) moving right and a little down: the air comes from below, lift is up.
    const right = forceOn({ vx: 30, vy: -2 }, { rot: 90 });
    const left = forceOn({ vx: -30, vy: -2 }, { rot: 90 });
    const rising = forceOn({ vx: 30, vy: 2 }, { rot: 90 });
    expect(right?.fy).toBeGreaterThan(0);
    expect(left?.fy).toBeCloseTo(right?.fy ?? 0, 9);
    expect(left?.fx).toBeCloseTo(-(right?.fx ?? 0), 9);
    expect(rising?.fy).toBeCloseTo(-(right?.fy ?? 0), 9);
  });

  it('the force is 0.5 * 1.2 * area * v^2 times the coefficients, at the cell', () => {
    const v = { vx: 40, vy: -3 };
    const speed2 = 40 * 40 + 9;
    const alpha = Math.atan2(3, 40);
    const co = wingCoefficients(alpha, shape);
    const f = forceOn(v, { rot: 90 });
    const sp = Math.sqrt(speed2);
    // Lift across the motion (up and a little forward), drag against it.
    expect(f?.fx).toBeCloseTo(k * speed2 * (co.cl * (3 / sp) - co.cd * (40 / sp)), 9);
    expect(f?.fy).toBeCloseTo(k * speed2 * (co.cl * (40 / sp) - co.cd * (-3 / sp)), 9);
    expect(f).toMatchObject({ px: 0, py: -2 });
  });

  it('the air velocity is the body velocity at the cell: spin adds to it', () => {
    // Spinning counterclockwise at 5 rad/s, the cell 2 m below the center moves at +10 m/s in x: across a vertical plate.
    expect(forceOn({ w: 5 })?.fx).toBeCloseTo(forceOn({ vx: 10 })?.fx ?? 0, 9);
  });

  it('deflecting turns the plate up to 20 degrees, counterclockwise positive', () => {
    // A vertical plate moving straight up, turned counterclockwise: its leading edge leans left, so it lifts toward -x.
    const up = forceOn({ vy: 30 }, { deflect: 1 });
    const down = forceOn({ vy: 30 }, { deflect: -1 });
    expect(up?.fx).toBeLessThan(0);
    expect(down?.fx).toBeCloseTo(-(up?.fx ?? 0), 9);
    // Beyond the range it stops at 20 degrees.
    expect(forceOn({ vy: 30 }, { deflect: 5 })?.fx).toBeCloseTo(up?.fx ?? 0, 9);
    // A quarter is 5 degrees, on the straight part of the curve; 20 degrees is past the stall (14), mushing.
    expect(Math.abs(forceOn({ vy: 30 }, { deflect: 0.25 })?.fx ?? 0)).toBeLessThan(Math.abs(up?.fx ?? 0));
  });

  it('a wing that would more than stop the motion across it in one tick is scaled to just stop it', () => {
    const plain = forceOn({ vx: 40, vy: 1 });
    const rate = (1 / 60) * k * (5 + 1 + (wingCoefficients(Math.atan2(40, 1), shape).cd)) * Math.hypot(40, 1) * (1 / 3 + 4 / 1);
    expect(rate).toBeGreaterThan(1);
    expect(forceOn({ vx: 40, vy: 1 }, { inertia: 1 })?.fx).toBeCloseTo((plain?.fx ?? 0) / rate, 9);
    // Other wings on the same body count too: together they share the limit.
    expect(forceOn({ vx: 40, vy: 1 }, { others: 5 })?.fx).toBeLessThan(0);
    expect(Math.abs(forceOn({ vx: 40, vy: 1 }, { others: 5 })?.fx ?? 0)).toBeLessThan(Math.abs(plain?.fx ?? 0));
  });

  describe('in a world', () => {
    async function rod() {
      const w = await World.create({ seed: 1, gravityY: 0 }, sky);
      const r = w.spawnBlueprint(ROD, { x: 0, y: 100 });
      const body = r.groups[0]?.bodyId as number;
      return { w, r, body };
    }

    it('a still rod with fins stays where it is', async () => {
      const { w, body } = await rod();
      const s0 = w.physics.state(body);
      for (let i = 0; i < 120; i++) w.step();
      const s = w.physics.state(body);
      expect(s.x).toBeCloseTo(s0.x, 9);
      expect(s.y).toBeCloseTo(s0.y, 9);
      expect(s.angle).toBeCloseTo(0, 9);
      w.dispose();
    });

    it('fins at the tail keep the nose into the wind', async () => {
      const finned = await rod();
      const bare = await World.create({ seed: 1, gravityY: 0 }, sky);
      const plain = bare.spawnBlueprint({ format: 1, name: 'rod', grid: ['.  C  .', '.  F  .', 'F  F  F'] }, { x: 0, y: 100 });
      // Thrown sideways at 60 m/s with its nose up (kickRobot: a raw physics kick reads as a crash).
      finned.w.kickRobot(finned.r, 60, 0);
      bare.kickRobot(plain, 60, 0);
      for (let i = 0; i < 40; i++) {
        finned.w.step();
        bare.step();
      }
      // The wind comes from the right, so the nose swings right (clockwise, negative); the bare rod does not turn.
      expect(finned.w.physics.state(finned.body).angle).toBeLessThan(-0.05);
      expect(Math.abs(bare.physics.state(plain.groups[0]?.bodyId as number).angle)).toBeLessThan(1e-6);
      finned.w.dispose();
      bare.dispose();
    });

    it('a fin at speed pushes sideways with the square of the speed', async () => {
      // One tick from a fast start: the sideways speed lost is force over mass, so four times as much at double speed.
      const lost = async (v: number): Promise<number> => {
        const { w, r, body } = await rod();
        w.kickRobot(r, v, 0);
        w.step();
        w.step();
        const s = w.physics.state(body);
        w.dispose();
        return v - s.vx;
      };
      const slow = await lost(20);
      const fast = await lost(40);
      expect(slow).toBeGreaterThan(0.01);
      // Air drag on the body is quadratic too, so the ratio holds for the sum.
      expect(fast / slow).toBeGreaterThan(3.5);
      expect(fast / slow).toBeLessThan(4.5);
    });

    it('deflecting the fins turns a free-flying body', async () => {
      const steer = async (press: boolean) => {
        const { w, r, body } = await rod();
        w.kickRobot(r, 0, 100);
        w.step(press ? hold(r.id, 'f') : []);
        for (let i = 0; i < 30; i++) w.step();
        const s = w.physics.state(body);
        w.dispose();
        return s;
      };
      const free = await steer(false);
      const steered = await steer(true);
      expect(Math.abs(free.angle)).toBeLessThan(1e-6);
      expect(Math.abs(free.vx)).toBeLessThan(1e-6);
      // Both tail fins turned counterclockwise push the tail left, so the nose swings right (clockwise, negative).
      expect(steered.angle).toBeLessThan(-0.02);
      expect(steered.vx).not.toBeCloseTo(0, 2);
    });

    it('light fins flying fast never throw the body back faster than it came (docs/speed-cap-and-fin.md)', async () => {
      // A 2 kg core with 8 fins (4.4 kg) flying along its plates at 300 m/s, 1% off: the fins take away at least
      // dt * 8 * 0.36 * 300 / 4.4 = 3.3 times the sideways speed a tick. Unscaled, that flips the sideways speed and
      // grows it every tick until Rapier's 400 m/s cap holds the body, flipping. Scaled, it is gone in a tick or two.
      const w = await World.create({ seed: 1, gravityY: 0 }, sky);
      const r = w.spawnBlueprint({ format: 1, name: 'dart', grid: ['L^ L^ L^', 'L^ C  L^', 'L^ L^ L^'] }, { x: 0, y: 100 });
      const body = r.groups[0]?.bodyId as number;
      w.kickRobot(r, 3, 300);
      w.step();
      let most = 0;
      for (let i = 0; i < 60; i++) {
        w.step();
        const s = w.physics.state(body);
        most = Math.max(most, Math.hypot(s.vx, s.vy));
        expect(Math.abs(s.vx)).toBeLessThan(3);
      }
      expect(most).toBeLessThanOrEqual(Math.hypot(3, 300));
      expect(Math.abs(w.physics.state(body).vx)).toBeLessThan(0.01);
      w.dispose();
    });

    it('is deterministic with fins in it', async () => {
      const run = async (): Promise<string> => {
        const { w, r } = await rod();
        w.kickRobot(r, 30, 80);
        w.step(hold(r.id, 'f'));
        for (let i = 0; i < 60; i++) w.step();
        const h = w.hash();
        w.dispose();
        return h;
      };
      expect(await run()).toBe(await run());
    });
  });
});
