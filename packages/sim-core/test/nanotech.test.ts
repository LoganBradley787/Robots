import { beforeAll, describe, expect, it, vi } from 'vitest';

// Timed in ticks at the classic speed, as `repair.test.ts` is.
vi.mock('../src/repair/numbers', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/repair/numbers')>();
  const classic = 3;
  return { ...real, TIME_SCALE: classic, jobSeconds: (...a: Parameters<typeof real.jobSeconds>) => (real.jobSeconds(...a) / real.TIME_SCALE) * classic };
});
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { parseWorldFile } from '../src/world/WorldFile';
import { World, type WorldEvent } from '../src/world/World';
import type { PartInstance, Robot } from '../src/world/Robot';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { createCost, jobSeconds, START_HEALTH } from '../src/repair/numbers';
import { defaultRegistry } from '../src/parts/registry';
import { validateBlueprint } from '../src/blueprint/validate';
import { toFileJson } from '../src/blueprint/serialize';
import { orientBlueprint } from '../src/blueprint/orient';

const open = parseWorldFile({ name: 'open', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });
const registry = defaultRegistry();
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

/** A script running `orders` on the ticks they name: each is a line of script whose answer is logged as JSON. */
const script = (orders: Record<number, string>): { id: string; source: string } => ({
  id: 'pilot',
  source: `const ORDERS = { ${Object.entries(orders)
    .map(([t, code]) => `${t}: () => (${code})`)
    .join(', ')} };
function tick() { const o = ORDERS[frame]; if (o) { const r = o(); log(JSON.stringify(r === undefined ? null : r)); } }`,
});

async function run(bp: Record<string, unknown>, orders: Record<number, string>, ticks: number, opts: { y?: number } = {}): Promise<{ w: World; r: Robot }> {
  const w = await World.create({ seed: 1, scripts: host }, open);
  const r = w.spawnBlueprint({ format: 1, name: 'bot', ...bp, scripts: [script(orders)] }, { x: 0, y: opts.y ?? 0.6 });
  for (let i = 0; i < ticks; i++) w.step();
  return { w, r };
}

const answers = (w: World): unknown[] => w.scriptLogs.filter((l) => !/^[a-zA-Z]+\(\)/.test(l.text)).map((l) => JSON.parse(l.text) as unknown);
const warnings = (w: World): string[] => w.scriptLogs.filter((l) => /^[a-zA-Z]+\(\)/.test(l.text)).map((l) => l.text);
const kinds = (w: World, kind: WorldEvent['kind']): WorldEvent[] => w.events.filter((e) => e.kind === kind);
const ticks = (seconds: number): number => Math.ceil(seconds * 60) + 2;
const SCRAP_PLATE = jobSeconds(registry.get('armorplate')) * 0.5;
const BUILD_FRAME = jobSeconds(registry.get('frame'));
const BUILD_LASER = jobSeconds(registry.get('laser'));
/** A plate to sell (5 juice), a core, and a frame either side. */
const BOT = { grid: ['A  F  C  F'] };
/** The tick after the plate is sold. */
const SOLD = 2 + ticks(SCRAP_PLATE);

describe('make', () => {
  it('makes any part at any free cell touching the robot, in its layout, at 1 percent health', async () => {
    const w = await World.create({ seed: 1, scripts: host }, open);
    const r = w.spawnBlueprint({ format: 1, name: 'bot', ...BOT, scripts: [script({ 3: "make({ part: 'laser', x: 2, y: 1, tags: ['top'] })" })] }, { x: 0, y: 0.6 });
    w.step();
    // A tank filled by hand: a laser is worth four plates, and selling is tested on its own.
    r.repair = { tank: 20, jobs: [] };
    for (let i = 0; i < 4 + ticks(BUILD_LASER); i++) w.step();
    expect(answers(w)).toMatchObject([{ ok: true, id: 'n1', seconds: BUILD_LASER, cost: createCost(20) }]);
    const laser = r.parts.get('n1') as PartInstance;
    expect(laser.def.id).toBe('laser');
    expect([laser.x, laser.y, laser.rot]).toEqual([2, 1, 0]);
    expect(laser.tags).toEqual(['top', 'n1']);
    expect(laser.health).toBeCloseTo(registry.get('laser').health * START_HEALTH, 10);
    expect(r.blueprint.parts.at(-1)).toMatchObject({ id: 'n1', part: 'laser', x: 2, y: 1, tags: ['top', 'n1'] });
    expect([...r.parts.keys()]).toEqual(r.blueprint.parts.filter((p) => r.parts.has(p.id)).map((p) => p.id));
    expect(r.repair?.tank).toBeCloseTo(20 - createCost(20), 10);
    expect(kinds(w, 'partRebuilt')).toMatchObject([{ part: 'n1', partType: 'laser' }]);
    // One body: it is welded on, not loose.
    expect(r.groups).toHaveLength(1);
    w.dispose();
  });

  it('says why it will not, in words a script can act on', async () => {
    const orders: Record<number, string> = {
      1: "make({ part: 'frame', x: 2, y: 1 })",
      2: "scrap('armorplate@0,0')",
      [SOLD]: "make({ part: 'nothing', x: 2, y: 1 })",
      [SOLD + 1]: "make({ part: 'frame', x: 2, y: 1, rot: 45 })",
      [SOLD + 2]: "make({ part: 'frame', x: 2.5, y: 1 })",
      [SOLD + 3]: "make({ part: 'frame', x: 2, y: 0 })",
      [SOLD + 4]: "make({ part: 'frame', x: 2, y: 5 })",
      [SOLD + 5]: "make({ part: 'frame', x: 2, y: 1, colour: 'red' })",
      [SOLD + 6]: "make({ part: 'frame', x: 2, y: 1, size: [2, 2] })",
      [SOLD + 7]: "make({ part: 'reactor', x: 2, y: 1 })",
      [SOLD + 8]: "make({ part: 'frame', x: 2, y: 1 })",
      [SOLD + 9]: "make({ part: 'frame', x: 2, y: 1 })",
      [SOLD + 10]: "make({ part: 'frame', x: 3, y: 1 })",
      [SOLD + 11]: "make('frame')",
    };
    const { w } = await run(BOT, orders, SOLD + 14);
    const reactor = createCost(registry.get('reactor').juice ?? registry.get('reactor').mass);
    expect(answers(w)).toEqual([
      { ok: false, why: 'tank short', needs: createCost(1), has: 0 },
      { ok: true, seconds: SCRAP_PLATE, cost: 0 },
      { ok: false, why: "no such part 'nothing'" },
      { ok: false, why: 'rot must be 0, 90, 180 or 270' },
      { ok: false, why: 'x and y must be whole cells' },
      { ok: false, why: 'cell 2,0 is taken by core@2,0' },
      { ok: false, why: 'not touching' },
      { ok: false, why: "unknown field 'colour' (expected part, x, y, rot, tags, size, makes, auto, armed, taken)" },
      { ok: false, why: 'a frame does not stretch; leave out size' },
      { ok: false, why: 'tank short', needs: reactor, has: 5 },
      { ok: true, id: 'n1', seconds: BUILD_FRAME, cost: createCost(1) },
      // Its cell is held while it is made, so nothing else is made into it.
      { ok: false, why: 'cell 2,1 is being made (n1)' },
      // Any number of jobs at once: the next cell starts too.
      { ok: true, id: 'n2', seconds: BUILD_FRAME, cost: createCost(1) },
      { ok: false, why: "give it { part, x, y, rot }, like { part: 'laser', x: 3, y: 5, rot: 90 }" },
    ]);
    w.dispose();
  });

  it('canMake answers as make would, and starts and takes nothing', async () => {
    const { w, r } = await run(BOT, { 1: "scrap('armorplate@0,0')", [SOLD]: "canMake({ part: 'frame', x: 2, y: 1 })", [SOLD + 1]: "canMake({ part: 'frame', x: 2, y: 0 })", [SOLD + 2]: 'jobs().jobs.length' }, SOLD + 4);
    expect(answers(w).slice(1)).toEqual([{ ok: true, seconds: BUILD_FRAME, cost: createCost(1) }, { ok: false, why: 'cell 2,0 is taken by core@2,0' }, 0]);
    expect(r.repair?.tank).toBeCloseTo(5, 10);
    w.dispose();
  });

  it('a part it made and lost is remembered: lost() lists it, build() makes it again, forget() drops it', async () => {
    const at = SOLD;
    const made = at + ticks(BUILD_FRAME) + 2;
    const w = await World.create({ seed: 1, scripts: host }, open);
    const orders = {
      1: "scrap('armorplate@0,0')",
      [at]: "make({ part: 'frame', x: 2, y: 1, tags: ['hat'] })",
      [made + 3]: "lost({ of: 'hat' }).map((p) => [p.id, p.type, p.x, p.y, p.touching])",
      [made + 4]: "build('n1')",
      [made + 5 + ticks(BUILD_FRAME)]: "scrap('n1')",
      [made + 10 + 2 * ticks(BUILD_FRAME)]: "lost({ of: 'hat' }).map((p) => p.id)",
      [made + 11 + 2 * ticks(BUILD_FRAME)]: "forget(['n1', 'frame@3,0', 'nope'])",
      [made + 12 + 2 * ticks(BUILD_FRAME)]: "lost({ of: 'hat' }).map((p) => p.id)",
      [made + 13 + 2 * ticks(BUILD_FRAME)]: "build('n1')",
    };
    const r = w.spawnBlueprint({ format: 1, name: 'bot', ...BOT, scripts: [script(orders)] }, { x: 0, y: 0.6 });
    for (let i = 0; i < made; i++) w.step();
    // Shot off.
    (r.parts.get('n1') as PartInstance).health = 0;
    for (let i = 0; i < 20 + 2 * ticks(BUILD_FRAME); i++) w.step();
    expect(answers(w).slice(2)).toEqual([
      [['n1', 'frame', 2, 1, true]],
      { ok: true, seconds: BUILD_FRAME, cost: createCost(1) },
      { ok: true, seconds: BUILD_FRAME * 0.5, cost: 0 },
      // Scrapped by its own script, it is still remembered.
      ['n1'],
      // frame@3,0 is still on the robot, and there is no part 'nope': only n1 goes.
      ['n1'],
      [],
      { ok: false, why: 'not a lost part' },
    ]);
    expect(r.blueprint.parts.some((p) => p.id === 'n1')).toBe(false);
    expect(r.repair?.made?.has('n1')).toBe(false);
    w.dispose();
  });

  it('ids go on past any the layout already holds', async () => {
    const { w } = await run({ grid: ['A  F  C  F'], legend: { F: { part: 'frame' } } }, { 1: "scrap('armorplate@0,0')", [SOLD]: "make({ part: 'frame', x: 2, y: 1 })", [SOLD + ticks(BUILD_FRAME) + 2]: "make({ part: 'frame', x: 2, y: 2 })" }, SOLD + 2 * ticks(BUILD_FRAME) + 6);
    expect(answers(w).slice(1)).toMatchObject([{ id: 'n1' }, { id: 'n2' }]);
    w.dispose();
  });

  it('a bay can be made to one of the robot\'s recipes, and a made core never takes charge', async () => {
    const recipes = { dart: { format: 1, name: 'dart', grid: ['F'] } };
    const w = await World.create({ seed: 1, scripts: host }, open);
    const bayAt = "make({ part: 'fabbay', x: 2, y: 1, makes: 'dart', tags: ['bay'] })";
    const r = w.spawnBlueprint({ format: 1, name: 'bot', grid: ['F  C  F'], recipes, scripts: [script({ 3: "make({ part: 'fabbay', x: 2, y: 1, makes: 'pie' })", 4: bayAt, 5: "make({ part: 'core', x: 0, y: 1 })" })] }, { x: 0, y: 0.6 });
    w.step();
    // A tank filled by hand: the sale is tested above.
    r.repair = { tank: 200, jobs: [] };
    for (let i = 0; i < 4 + ticks(jobSeconds(registry.get('fabbay'))); i++) w.step();
    expect(answers(w)).toMatchObject([{ ok: false, why: "no recipe 'pie' (recipes: dart)" }, { ok: true, id: 'n1' }, { ok: true, id: 'n2' }]);
    expect(r.blueprint.parts.find((p) => p.id === 'n1')).toMatchObject({ part: 'fabbay', makes: 'dart', tags: ['bay', 'n1'] });
    expect(r.parts.get('n1')?.built).toBe(0);
    w.dispose();

    const c = await World.create({ seed: 1, scripts: host }, open);
    const bot = c.spawnBlueprint({ format: 1, name: 'bot', grid: ['F  C  F'], scripts: [script({ 3: "make({ part: 'core', x: 1, y: 1 })" })] }, { x: 0, y: 0.6 });
    c.step();
    bot.repair = { tank: 100, jobs: [] };
    for (let i = 0; i < 4 + ticks(jobSeconds(registry.get('core'))); i++) c.step();
    expect(bot.parts.get('n1')?.def.id).toBe('core');
    expect(bot.primaryCoreId).toBe('core@1,0');
    (bot.parts.get('core@1,0') as PartInstance).health = 0;
    for (let i = 0; i < 5; i++) c.step();
    expect(kinds(c, 'coreLost')).toHaveLength(1);
    expect(bot.primaryCoreId).toBeUndefined();
    c.dispose();
  });

  it('a scripted shape from nothing but make(): a line of frames grown one after another', async () => {
    const grow = `(() => { if (jobs().jobs.length > 0) return null; const n = own({ of: 'snake' }).length; return n >= 4 ? 'done' : make({ part: 'frame', x: 4 + n, y: 0, tags: ['snake'] }).ok; })()`;
    const orders: Record<number, string> = { 1: "scrap('armorplate@0,0')" };
    for (let t = SOLD; t < SOLD + 6 * ticks(BUILD_FRAME); t += 10) orders[t] = grow;
    const { w, r } = await run(BOT, orders, SOLD + 6 * ticks(BUILD_FRAME) + 2);
    expect(['n1', 'n2', 'n3', 'n4'].map((id) => r.parts.get(id)?.x)).toEqual([4, 5, 6, 7]);
    expect(answers(w)).toContain('done');
    w.dispose();
  });

  it('juice never grows: made, healed to full and sold, a part gives back what it took', async () => {
    const at = SOLD;
    const made = at + ticks(BUILD_FRAME) + 2;
    const { w, r } = await run(BOT, { 1: "scrap('armorplate@0,0')", [at]: "make({ part: 'frame', x: 2, y: 1 })", [made]: "heal('n1')", [made + ticks(BUILD_FRAME) + 2]: "scrap('n1')" }, made + 2 * ticks(BUILD_FRAME) + 6);
    expect(r.parts.has('n1')).toBe(false);
    expect(r.repair?.tank).toBeCloseTo(5, 8);
    w.dispose();
  });

  it('own() gives each part its cell and turn', async () => {
    const { w } = await run({ grid: ['L  F  C'], legend: { L: { part: 'laser', rot: 90 } } }, { 1: "own().map((p) => [p.id, p.cell.x, p.cell.y, p.rot])" }, 3);
    expect(answers(w)).toEqual([
      [
        ['laser@0,0', 0, 0, 90],
        ['frame@1,0', 1, 0, 0],
        ['core@2,0', 2, 0, 0],
      ],
    ]);
    w.dispose();
  });
});

describe('modules', () => {
  // A pod: a gun on a frame, the frame below it. Its anchor is its first part in reading order: the gun.
  const modules = { pod: { grid: ['G', 'F'], legend: { G: { part: 'gun', tags: ['pod-gun'] } } } };

  it('module() turns and moves the layout, tags it, and orders it to grow from the robot', async () => {
    const brief = '(p) => [p.part, p.x, p.y, p.rot, p.tags, p.taken]';
    const { w } = await run({ grid: ['A  F  C  F'], modules }, { 1: `module('pod', { x: 2, y: 2 }).map(${brief})`, 2: `module('pod', { x: 4, y: 0, rot: 270 }).map(${brief})`, 3: `module('pod', { x: 3, y: 0 }).map(${brief})`, 4: "module('nope')" }, 6);
    const [up, side, over, none] = answers(w) as unknown[][];
    // The frame touches the core, so it comes first, then the gun on it.
    expect(up).toEqual([
      ['frame', 2, 1, 0, ['pod'], null],
      ['gun', 2, 2, 0, ['pod', 'pod-gun'], null],
    ]);
    // Turned a quarter clockwise around the gun: the frame would go to its left, on frame@3,0, and the gun, its base
    // now facing west, attaches to frame@3,0 itself.
    expect(side).toEqual([
      ['gun', 4, 0, 270, ['pod', 'pod-gun'], null],
      ['frame', 3, 0, 270, ['pod'], 'frame@3,0'],
    ]);
    // Over the robot: the gun's cell is frame@3,0's, the frame hangs under it.
    expect(over).toEqual([
      ['frame', 3, -1, 0, ['pod'], null],
      ['gun', 3, 0, 0, ['pod', 'pod-gun'], 'frame@3,0'],
    ]);
    expect(none).toBeNull();
    expect(warnings(w)).toContain("module(): no module 'nope' (modules: pod)");
    w.dispose();
  });

  it('every part of a module goes to make() as it is', async () => {
    const make = "module('pod', { x: 2, y: 2 }).map((p) => make(p))[0]";
    const { w, r } = await run({ grid: ['A  F  C  F'], modules }, { 1: "scrap('armorplate@0,0')", [SOLD]: make }, SOLD + ticks(BUILD_FRAME) + 4);
    expect(answers(w)[1]).toMatchObject({ ok: true, id: 'n1' });
    expect(r.parts.get('n1')).toMatchObject({ x: 2, y: 1, tags: ['pod', 'n1'] });
    w.dispose();
  });

  it('the validator checks each module, needs no core in it, and refuses controls', () => {
    const ok = validateBlueprint({ format: 1, name: 'bot', grid: ['C'], modules }, registry);
    expect(ok.ok).toBe(true);
    expect(ok.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const bad = validateBlueprint({ format: 1, name: 'bot', grid: ['C'], modules: { pod: { grid: ['Q'] } } }, registry);
    expect(bad.issues.map((i) => i.message)).toEqual([expect.stringContaining("modules.pod: grid token 'Q'")]);
    const unknownPart = validateBlueprint({ format: 1, name: 'bot', grid: ['C'], modules: { pod: { parts: [{ part: 'spoon', x: 0, y: 0 }] } } }, registry);
    expect(unknownPart.ok).toBe(false);
    expect(unknownPart.issues.some((i) => i.message.startsWith("module pod: spoon@0,0 uses part 'spoon'"))).toBe(true);
    const scripted = validateBlueprint({ format: 1, name: 'bot', grid: ['C'], modules: { pod: { grid: ['F'], scripts: [] } } }, registry);
    expect(scripted.issues.map((i) => i.code)).toEqual(['BAD_MODULE']);
    // Two pieces that each connect only once on the robot: a warning.
    const apart = validateBlueprint({ format: 1, name: 'bot', grid: ['C'], modules: { pair: { grid: ['F  .  F'] } } }, registry);
    expect(apart.ok).toBe(true);
    expect(apart.issues.some((i) => i.severity === 'warning' && i.message.startsWith('module pair:'))).toBe(true);
  });

  it('modules save and load as they were, and flip with their robot', () => {
    const v = validateBlueprint({ format: 1, name: 'bot', grid: ['F  C'], modules }, registry);
    const saved = toFileJson(v.blueprint!, registry) as { modules: Record<string, Record<string, unknown>> };
    // Only its layout: its name is its key.
    expect(Object.keys(saved.modules.pod as object)).toEqual(['grid', 'legend']);
    const again = validateBlueprint(saved, registry);
    expect(again.blueprint?.modules).toEqual(v.blueprint?.modules);
    const side = { format: 1, name: 'bot', grid: ['C'], modules: { arm: { grid: ['F  G'], legend: { G: { part: 'gun', rot: 270 } } } } };
    const flipped = orientBlueprint(validateBlueprint(side, registry).blueprint!, { flip: true }, registry);
    const arm = flipped.modules?.[0]?.blueprint.parts.map((p) => [p.part, p.x, p.y, p.rot]);
    expect(arm).toEqual([
      ['frame', 0, 0, 0],
      ['gun', -1, 0, 90],
    ]);
  });
});
