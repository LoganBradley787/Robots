import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import flatJson from '../../../worlds/flat.json';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { buildReplay, parseReplay, runReplay } from '../src/replay/replayFile';
import { buildGraph, COMPRESSION, fatigueStep, mendSeams, seamLoad, solveGroup, staticStress } from '../src/structure/structure';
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

/** Hangs a robot's single group by one part (a pin holding the weight) and solves it, as if at rest. */
function hangBy(r: Robot, partId: string): Map<string, number> {
  const g = buildGraph(r).groups[0]!;
  const i = g.nodes.findIndex((p) => p.id === partId);
  let m = 0;
  for (let k = 0; k < g.nodes.length; k++) m += g.mass[k]!;
  g.fy[i] = m * 9.81;
  solveGroup(g, { angle: 0, w: 0, gravity: -9.81, cos: 1, sin: 0, dt: 1 });
  return new Map(g.bonds.map((b) => [`${b.a.id}|${b.b.id}`, b.load]));
}

describe('structure (stress prototype)', () => {
  it('a 1-wide cantilever carries everything outboard at its root, and more at the root than further out', async () => {
    // Symmetric, hung by its middle, so it does not turn: each arm is a cantilever.
    const { r } = await spawned(['F F F F F C F F F F F']);
    const loads = hangBy(r, 'core@5,0');
    const root = loads.get('core@5,0|frame@6,0')!;
    const mid = loads.get('frame@8,0|frame@9,0')!;
    // Shear 5 frames x 9.81 N, plus the lever: the moment over half a cell is far more.
    expect(root).toBeGreaterThan(5 * 9.81);
    expect(root).toBeGreaterThan(mid * 2);
  });

  it('a 1-wide arm is all bridges; a filled 3-wide section has none', async () => {
    const thin = buildGraph((await spawned(['C F F'])).r).groups[0]!;
    expect(thin.bonds.every((b) => b.bridge)).toBe(true);
    const wide = buildGraph((await spawned(['F F F', 'C F F', 'F F F'])).r).groups[0]!;
    expect(wide.bonds.some((b) => b.bridge)).toBe(false);
  });

  it('a seam feels tension and shear in full, compression barely', () => {
    // Normal (1, 0): a is left of b; the force is what b gets from a through the seam.
    expect(seamLoad(-100, 0, 1, 0, 0)).toBeCloseTo(100, 10); // b gets -x from a: pulled back toward a, tension
    expect(seamLoad(100, 0, 1, 0, 0)).toBeCloseTo(100 * COMPRESSION, 10); // a pushes b away: compression
    expect(seamLoad(0, 100, 1, 0, 0)).toBeCloseTo(100, 10); // shear
    expect(seamLoad(100, 0, 1, 0, 30)).toBeCloseTo(Math.hypot(100 * COMPRESSION, 30), 10); // bending still counts
  });

  it('fatigue grows as the fourth power past the rating, and not at all at or under it', () => {
    expect(fatigueStep(1, 1)).toBe(0);
    expect(fatigueStep(0.5, 1)).toBe(0);
    expect(fatigueStep(2, 1)).toBeCloseTo(0.8, 10);
    expect(fatigueStep(1.1, 1)).toBeGreaterThan(0);
  });

  it('overburn tears its own nose off, the girder twin holds, and the same seed snaps the same way twice', async () => {
    const run = async (name: string, bare = true): Promise<{ snaps: string[]; hash: string; robots: number }> => {
      const w = await World.create({ seed: 1 }, flat);
      w.setStructure(true);
      // No script host here: the boosters go back on auto controls (W) in place of the burn script.
      const raw = bp(name) as { legend: Record<string, { auto?: boolean }>; scripts?: unknown; bindings?: unknown };
      raw.legend.k = { ...raw.legend.k, auto: true };
      delete raw.scripts;
      delete raw.bindings;
      const r = w.spawnBlueprint(raw, { x: -100, y: 3 });
      // Material ratings only: no built-for floors (as the rule was before the review fix), so the frame neck is weak.
      if (bare) for (const p of r.parts.values()) p.bondFloor = new Map();
      w.step([{ robot: r.id, pressed: ['w'], released: [] }]);
      for (let t = 0; t < 300; t++) w.step();
      return { snaps: w.events.flatMap((e) => (e.kind === 'snap' ? [`${e.tick} ${e.a}|${e.b}`] : [])), hash: w.hash(), robots: w.robots.length };
    };
    const a = await run('overburn');
    const b = await run('overburn');
    expect(a.snaps.length).toBeGreaterThan(0);
    expect(a.robots).toBeGreaterThan(1);
    expect(b).toEqual(a);
    const g = await run('overburn-girder');
    expect(g.snaps).toEqual([]);
    // Rated as built: the same frame neck is built for its own full thrust and holds.
    expect((await run('overburn', false)).snaps).toEqual([]);
  });

  it('with the rule off nothing snaps and the hash has no structure in it', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const raw = bp('overburn') as { legend: Record<string, { auto?: boolean }>; scripts?: unknown; bindings?: unknown };
    raw.legend.k = { ...raw.legend.k, auto: true };
    delete raw.scripts;
    delete raw.bindings;
    const r = w.spawnBlueprint(raw, { x: -100, y: 3 });
    w.step([{ robot: r.id, pressed: ['w'], released: [] }]);
    for (let t = 0; t < 240; t++) w.step();
    expect(w.events.some((e) => e.kind === 'snap')).toBe(false);
    expect(w.bondView(r.id)).toEqual([]);
  });

  it('the strain gauge reads its seams', async () => {
    const w = await World.create({ seed: 1 }, flat);
    w.setStructure(true);
    const r = w.spawnBlueprint(bp('stress-kite'), { x: -100, y: 3 });
    for (let t = 0; t < 30; t++) w.step();
    const gauge = [...r.parts.values()].find((p) => p.def.id === 'straingauge')!;
    expect(w.partOutput(r.id, gauge.id, 'load')).toBeGreaterThan(0);
  });

  it('the bench solve (builder X-ray, show --stress) puts the overburn neck past its rating and the girder neck under', () => {
    const neck = (name: string): number => {
      const seams = staticStress(expandBlueprint(bp(name)).blueprint!, defaultRegistry())!;
      return Math.max(...seams.filter((s) => s.a === 'frame@8,3' || s.a === 'girder@8,3' || s.b === 'frame@8,2' || s.b === 'girder@8,2').map((s) => s.ratio));
    };
    expect(neck('overburn')).toBeGreaterThan(1.5);
    expect(neck('overburn-girder')).toBeLessThan(1);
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

  it('turning the rule on is logged, so a replay through JSON plays the same way (built-for floors included)', async () => {
    const w = await World.create({ seed: 1 }, flat);
    const raw = bp('overburn') as { legend: Record<string, { auto?: boolean }>; scripts?: unknown; bindings?: unknown };
    raw.legend.k = { ...raw.legend.k, auto: true };
    delete raw.scripts;
    delete raw.bindings;
    const r = w.spawnBlueprint(raw, { x: -100, y: 3 });
    for (let i = 0; i < 260; i++) {
      if (i === 20) w.setStructure(true);
      w.step(i === 10 ? [{ robot: r.id, pressed: ['w'], released: [] }] : []);
    }
    expect(w.inputLog.toJSON().filter((e) => e.world).map((e) => [e.tick, e.world])).toEqual([[20, { structure: true }]]);
    // Rated as built, overburn's neck holds now; the replay must still rebuild the same floors and fatigue.
    const replay = parseReplay(JSON.parse(JSON.stringify(buildReplay(w))));
    const back = await runReplay(replay);
    expect(back.matches).toBe(true);
    expect(back.hash).toBe(w.hash());
    back.world.dispose();
    w.dispose();
  });
});
