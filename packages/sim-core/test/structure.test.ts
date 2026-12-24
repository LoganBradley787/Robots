import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import flatJson from '../../../worlds/flat.json';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { buildReplay, parseReplay, runReplay } from '../src/replay/replayFile';
import { buildGraph, fatigueStep, mendSeams, shareGround, solveGroup, staticStress, strengthOf, STRENGTH_PER_HEALTH } from '../src/structure/structure';
import { expandBlueprint } from '../src/blueprint/expand';
import { defaultRegistry } from '../src/parts/registry';
import type { Robot } from '../src/world/Robot';
import { repairCall, type RepairHost } from '../src/repair/repair';

const flat = parseWorldFile(flatJson);
const bp = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../blueprints/${name}.json`, import.meta.url), 'utf8'));

/** A robot spawned in the air with the rule on, for its graph. */
async function spawned(grid: string[], legend: Record<string, unknown> = {}): Promise<{ w: World; r: Robot }> {
  const w = await World.create({ seed: 1 }, flat);
  w.setStructure(true);
  const r = w.spawnBlueprint({ format: 1, name: 't', grid, legend }, { x: -100, y: 20 });
  return { w, r };
}

/** Hangs a robot's single group by one part (a pin holding the weight) and solves it, as if at rest. Load ratios by seam. */
function hangBy(r: Robot, partId: string): Map<string, number> {
  const g = buildGraph(r).groups[0]!;
  const i = g.nodes.findIndex((p) => p.id === partId);
  let m = 0;
  for (let k = 0; k < g.nodes.length; k++) m += g.mass[k]!;
  g.fy[g.nodeCells[i]![0]!] = m * 9.81;
  solveGroup(g, { w: 0, gravity: -9.81, cos: 1, sin: 0, dt: 1, ticks: 1 });
  return new Map(g.bonds.map((b) => [`${b.a.id}|${b.b.id}`, b.ratio]));
}

/** A demo blueprint on auto controls (no script host in these tests: S lights stress-wing's down-pushing boosters). */
function onAuto(name: string): unknown {
  const raw = bp(name) as { legend: Record<string, { auto?: boolean }>; scripts?: unknown; bindings?: unknown };
  for (const k of Object.keys(raw.legend)) raw.legend[k] = { ...raw.legend[k], auto: true };
  delete raw.scripts;
  delete raw.bindings;
  return raw;
}

describe('structure (stress)', () => {
  it('a 1-wide cantilever: the root face holds the moment of everything outboard, exactly, and more than further out', async () => {
    // Symmetric, hung by its middle, so it does not turn: each arm is a cantilever of 5 frames.
    const { r } = await spawned(['F F F F F C F F F F F']);
    const ratios = hangBy(r, 'core@5,0');
    // Moment at the root: 5 frames of 1 kg at 0.5 to 4.5 m, 12.5 m kg g; a 1 m face holds bending at a sixth of its
    // pull, so the pull at its edge is 6 M. Shear is the 5 frames' weight. The seam holds what the core does (50 health).
    const M = 12.5 * 9.81;
    expect(ratios.get('core@5,0|frame@6,0')!).toBeCloseTo(Math.hypot(6 * M, 5 * 9.81) / (50 * STRENGTH_PER_HEALTH), 6);
    expect(ratios.get('core@5,0|frame@6,0')!).toBeGreaterThan(2 * ratios.get('frame@8,0|frame@9,0')!);
  });

  it('a wider arm holds bending as width squared: two rows carry twice the weight at half the ratio', async () => {
    const thin = hangBy((await spawned(['F F F F F C F F F F F'])).r, 'core@5,0');
    const wide = hangBy((await spawned(['F F F F F C F F F F F', 'F F F F F F F F F F F'])).r, 'core@5,1');
    const t = thin.get('frame@6,0|frame@7,0')!;
    const w = Math.max(wide.get('frame@6,1|frame@7,1')!, wide.get('frame@6,0|frame@7,0')!);
    expect(w).toBeLessThan(0.6 * t);
  });

  it('a seam holds what its weaker part holds, and less as that part is damaged', async () => {
    const { r } = await spawned(['C F']);
    const frame = r.parts.get('frame@1,0')!;
    expect(strengthOf(frame)).toBe(60 * STRENGTH_PER_HEALTH);
    frame.health = 30;
    expect(strengthOf(frame)).toBe(37.5 * STRENGTH_PER_HEALTH);
    // Just made by repair, at 1 percent: it still holds a quarter, so a wall can be rebuilt.
    frame.health = 0.6;
    expect(strengthOf(frame)).toBeCloseTo((0.25 + 0.75 * 0.01) * 60 * STRENGTH_PER_HEALTH, 6);
  });

  it('a wing that holds its engines whole gives way at the root once the root part is shot down', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const r = w.spawnBlueprint(onAuto('stress-wing'), { x: -100, y: 30 });
    const solve = (): number => {
      const g = buildGraph(r).groups[0]!;
      // The tip boosters at half throttle (200 N each, down), free flight.
      g.nodes.forEach((p, i) => {
        if (p.def.id === 'booster') g.fy[g.nodeCells[i]![0]!] = -200;
      });
      solveGroup(g, { w: 0, gravity: -9.81, cos: 1, sin: 0, dt: 1, ticks: 1 });
      return g.bonds.find((b) => b.a.id === 'frame@12,3' && b.b.id === 'frame@13,3')!.ratio;
    };
    const whole = solve();
    expect(whole).toBeLessThan(1);
    r.parts.get('frame@12,3')!.health = 15; // a quarter of its 60: it holds 0.25 + 0.75 / 4 of what it did (HURT_HOLDS)
    expect(solve()).toBeCloseTo(whole / 0.4375, 6);
    expect(solve()).toBeGreaterThan(1);
    w.dispose();
  });

  it('fatigue grows as the fourth power past the rating, and not at all at or under it', () => {
    expect(fatigueStep(1, 1)).toBe(0);
    expect(fatigueStep(0.5, 1)).toBe(0);
    expect(fatigueStep(2, 1)).toBeCloseTo(0.8, 10);
    expect(fatigueStep(1.1, 1)).toBeGreaterThan(0);
  });

  it('stress-wing (on its stand) snaps both wings at the root, the braced twin holds, and the same seed snaps the same way twice', async () => {
    const run = async (name: string): Promise<{ snaps: string[]; hash: string; robots: number }> => {
      const w = await World.create({ seed: 1 }, flat);
      w.setStructure(true);
      const r = w.spawnBlueprint(onAuto(name), { x: -100, y: 2 });
      w.step([{ robot: r.id, pressed: ['s'], released: [] }]);
      for (let t = 0; t < 360; t++) w.step();
      return { snaps: w.events.flatMap((e) => (e.kind === 'snap' ? [`${e.tick} ${e.a}|${e.b}`] : [])), hash: w.hash(), robots: w.robots.length };
    };
    const a = await run('stress-wing');
    expect(a.snaps.map((s) => s.split(' ')[1]).sort()).toEqual(['frame@12,3|frame@13,3', 'frame@17,3|frame@18,3']);
    expect(a.robots).toBeGreaterThan(1);
    expect(await run('stress-wing')).toEqual(a);
    expect((await run('stress-wing-braced')).snaps).toEqual([]);
  });

  it('with the rule off nothing snaps and the hash has no structure in it', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const r = w.spawnBlueprint(onAuto('stress-wing'), { x: -100, y: 2 });
    w.step([{ robot: r.id, pressed: ['s'], released: [] }]);
    for (let t = 0; t < 360; t++) w.step();
    expect(w.events.some((e) => e.kind === 'snap')).toBe(false);
    expect(w.bondView(r.id)).toEqual([]);
  });

  it('the seams of a robot that keeps losing parts are there every tick, on the bodies it has now', async () => {
    const { w, r } = await spawned(['F F F C F F F']);
    for (let t = 0; t < 12; t++) w.step();
    const whole = w.bondView(r.id).length;
    expect(whole).toBe(6);
    let bodies = 0;
    let body = r.groups[0]!.bodyId;
    for (const [n, id] of ['frame@0,0', 'frame@6,0', 'frame@1,0'].entries()) {
      r.parts.get(id)!.health = 0;
      for (let t = 0; t < 8; t++) {
        w.step();
        if (r.groups[0]!.bodyId !== body) bodies++;
        body = r.groups[0]!.bodyId;
        const seams = w.bondView(r.id);
        expect(seams).toHaveLength(whole - n - 1);
        for (const b of seams) {
          expect(b.body).toBe(body);
          // Midway between its two parts, wherever the new body has them.
          const [p, q] = [r.parts.get(b.a)!, r.parts.get(b.b)!];
          expect(b.lx).toBeCloseTo((p.localX + q.localX) / 2, 9);
          expect(b.ly).toBeCloseTo((p.localY + q.localY) / 2, 9);
        }
      }
    }
    expect(bodies).toBe(3);
  });

  it('the bench solve (builder X-ray, show --stress) puts the thin wing root past what it holds and the braced one under', () => {
    const worst = (name: string): number => Math.max(...staticStress(expandBlueprint(bp(name)).blueprint!, defaultRegistry())!.map((s) => s.ratio));
    expect(worst('stress-wing')).toBeGreaterThan(1);
    expect(worst('stress-wing-braced')).toBeLessThan(1);
  });

  it('a heal mends the cracks on the healed part by the share of health it gained (fork 4 A)', async () => {
    const { r } = await spawned(['C F F']);
    const core = r.parts.get('core@0,0')!;
    const frame = r.parts.get('frame@1,0')!;
    core.strain = new Map([['frame@1,0', 0.7]]);
    frame.strain = new Map([['core@0,0', 0.7], ['frame@2,0', 0.4]]);
    r.parts.get('frame@2,0')!.strain = new Map([['frame@1,0', 0.4]]);
    mendSeams(r, frame, 0.5);
    expect(core.strain.get('frame@1,0')).toBeCloseTo(0.2, 10);
    expect(frame.strain.get('core@0,0')).toBeCloseTo(0.2, 10);
    expect(frame.strain.has('frame@2,0')).toBe(false);
    expect(r.parts.get('frame@2,0')!.strain!.has('frame@1,0')).toBe(false);
  });

  it('a heal order on a whole but cracked part mends it, paid from the tank; whole and uncracked it is refused', async () => {
    const { w, r } = await spawned(['C F F']);
    const host = (w as unknown as { rh(): RepairHost }).rh();
    const frame = r.parts.get('frame@1,0')!;
    const heal = (id: string): { ok: boolean; why?: string } => JSON.parse(repairCall(host, r, 'heal', JSON.stringify([id, 1]))) as { ok: boolean; why?: string };
    r.repair = { tank: 10, jobs: [] };
    expect(heal('frame@1,0')).toMatchObject({ ok: false, why: 'full' });
    frame.strain = new Map([['frame@2,0', 0.5]]);
    r.parts.get('frame@2,0')!.strain = new Map([['frame@1,0', 0.5]]);
    expect(heal('frame@1,0').ok).toBe(true);
    for (let i = 0; i < 240 && (r.repair?.jobs.length ?? 0) > 0; i++) w.step();
    expect(frame.strain.get('frame@2,0') ?? 0).toBeLessThan(0.05);
    expect(frame.health).toBe(frame.def.health);
    expect(r.repair!.tank).toBeLessThan(10);
  });

  it('turning the rule on is logged, so a replay through JSON plays the same way, snaps included', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const r = w.spawnBlueprint(onAuto('stress-wing'), { x: -100, y: 2 });
    for (let i = 0; i < 400; i++) {
      if (i === 20) w.setStructure(true);
      w.step(i === 10 ? [{ robot: r.id, pressed: ['s'], released: [] }] : []);
    }
    expect(w.inputLog.toJSON().filter((e) => e.world).map((e) => [e.tick, e.world])).toEqual([[20, { structure: true }]]);
    expect(w.events.some((e) => e.kind === 'snap')).toBe(true);
    const replay = parseReplay(JSON.parse(JSON.stringify(buildReplay(w))));
    const back = await runReplay(replay);
    expect(back.matches).toBe(true);
    expect(back.hash).toBe(w.hash());
    back.world.dispose();
    w.dispose();
  });

  it("a part's own cells hold together whatever faces it offers to others (a fab bay, a drill)", async () => {
    // Its bare cells used to count as loose bits, whose weight then bent the rest of the robot.
    const { r } = await spawned(['. .', 'Dr^ .', 'F F', 'C F'], { 'Dr^': { part: 'drill', rot: 0 } });
    const g = buildGraph(r).groups[0]!;
    const root = g.cx.reduce<number[]>((a, _, i) => [...a, i], []);
    const find = (i: number): number => (root[i] === i ? i : find(root[i]!));
    for (let f = 0; f < g.fu.length; f++) root[find(g.fu[f]!)] = find(g.fv[f]!);
    expect(new Set(root.map((_, i) => find(i))).size).toBe(1);
  });

  it('the ground carries what is above it, with the true total and balance point', () => {
    const sum = (a: number[]): number => a.reduce((p, q) => p + q, 0);
    const x = [0, 1, 2, 3];
    // At rest under an uneven load: each cell holds its own.
    expect(shareGround(x, [10, 1, 1, 10], 22, 33)).toEqual([10, 1, 1, 10]);
    // More push than the load, off center: total and balance point kept.
    const s = shareGround(x, [5, 5, 5, 5], 40, 70);
    expect(sum(s)).toBeCloseTo(40, 9);
    expect(s[0]! * 0 + s[1]! * 1 + s[2]! * 2 + s[3]! * 3).toBeCloseTo(70, 9);
    // Balanced past the last cell (it stands on one end): all of it there, and no cell ever pulls.
    expect(shareGround(x, [5, 5, 5, 5], 20, 80)).toEqual([0, 0, 0, 20]);
    expect(Math.min(...shareGround(x, [5, 5, 5, 5], 20, 52))).toBeGreaterThanOrEqual(0);
  });

  it('a 180 m hull lying on flat ground is not bent (titan-woodpecker), and one resting on a step is', async () => {
    const worst = async (x: number, y: number): Promise<{ peak: number; snaps: number }> => {
      const w = await World.create({ seed: 1 }, flat);
      w.setStructure(true);
      const r = w.spawnBlueprint(bp('titan-woodpecker'), { x, y });
      let peak = 0;
      for (let t = 0; t < 240; t++) {
        w.step();
        if (t % 30 === 0) for (const b of w.bondView(r.id)) peak = Math.max(peak, b.ratio);
      }
      const snaps = w.events.filter((e) => e.kind === 'snap').length;
      w.dispose();
      return { peak, snaps };
    };
    const lying = await worst(-300, 0.5);
    expect(lying.snaps).toBe(0);
    expect(lying.peak).toBeLessThan(0.3);
    // The flat world's 2 m step at x = 8, under the middle of the hull: balanced on it, it breaks.
    expect((await worst(0, 2.5)).snaps).toBeGreaterThan(0);
  }, 60000);
});
