import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { parseWorldFile } from '../src/world/WorldFile';
import { World, type WorldEvent } from '../src/world/World';
import type { PartInstance, Robot } from '../src/world/Robot';
import { partLists } from '../src/world/partLists';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';

/**
 * A bay sold (scrapped by a script) while it holds a copy (Logan, 2026-11-15): the copy's parts just become loose. They
 * fall as a piece of their own, its core never wakes, nothing in it runs, and nothing made later joins it.
 */

const open = parseWorldFile({ name: 'open', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

const BAY = 'fabbay@0,1';
/** The copy: a core, two dense batteries and a frame, stacked in the hollow's bottom four cells (0,2 to 0,5). Its top cell (0,6) stays empty. */
const item = { format: 1, name: 'item', parts: [{ part: 'core', x: 0, y: 0 }, { part: 'densebattery', x: 0, y: 1 }, { part: 'densebattery', x: 0, y: 2 }, { part: 'frame', x: 0, y: 3 }] };

/**
 * A script that waits for the copy, `make`s what `weld` says (a part in the hollow over the copy, as titan-morph did),
 * sells the bay once its jobs are done, and a second after the copy is loose `make`s what `after` says. Each answer is
 * logged as `<what> <json>`.
 */
const pilot = (weld: string | undefined, after: string | undefined): { id: string; source: string } => ({
  id: 'pilot',
  source: `
function tick() {
  if (state.step === undefined) state.step = 0;
  if (state.step === 0 && get('bay', 'ready') > 0) {
    state.step = 1;
    ${weld === undefined ? '' : `log('weld ' + JSON.stringify(make(${weld})));`}
    return;
  }
  if (state.step === 1 && jobs().jobs.length === 0) {
    state.step = 2;
    log('sell ' + JSON.stringify(scrap('${BAY}')));
    return;
  }
  if (state.step === 2 && get('bay', 'ready') === undefined) {
    state.step = 3;
    state.at = frame;
    return;
  }
  if (state.step === 3 && frame >= state.at + 60) {
    state.step = 4;
    ${after === undefined ? '' : `log('after ' + JSON.stringify(make(${after})));`}
  }
}`,
});

/**
 * The carrier: a row of frames with a core at its end and three dense batteries under it, the bay on the frames, and a
 * column of frames up its right side to a frame over its mouth (0,7), so a part made in the hollow's top cell is held
 * to the robot by more than the bay.
 */
const carrier = (weld?: string, after?: string): Record<string, unknown> => ({
  format: 1,
  name: 'carrier',
  parts: [
    { part: 'core', x: 3, y: 0 },
    { part: 'frame', x: -1, y: 0 },
    { part: 'frame', x: 0, y: 0 },
    { part: 'frame', x: 1, y: 0 },
    { part: 'frame', x: 2, y: 0 },
    { part: 'densebattery', x: 4, y: 0 },
    { part: 'densebattery', x: 5, y: 0 },
    { part: 'densebattery', x: 6, y: 0 },
    { part: 'fabbay', x: 0, y: 1, tags: ['bay'], makes: 'item' },
    ...[1, 2, 3, 4, 5, 6, 7].map((y) => ({ part: 'frame', x: 2, y })),
    { part: 'frame', x: 1, y: 7 },
    { part: 'frame', x: 0, y: 7 },
  ],
  recipes: { item },
  scripts: [pilot(weld, after)],
});

const kinds = (w: World, kind: WorldEvent['kind']): WorldEvent[] => w.events.filter((e) => e.kind === kind);
const said = (w: World, what: string): unknown => {
  const line = w.scriptLogs.find((l) => l.text.startsWith(`${what} `));
  return line === undefined ? undefined : (JSON.parse(line.text.slice(what.length + 1)) as unknown);
};
const scope = 'bay1';

/** Spawns the carrier, fills its tank by hand (selling is tested elsewhere), and steps until the copy is loose. */
async function sell(weld?: string, after?: string): Promise<{ w: World; r: Robot; copyIds: string[] }> {
  const w = await World.create({ seed: 1, scripts: host }, open);
  const r = w.spawnBlueprint(carrier(weld, after), { x: 0, y: 0.6 });
  w.step();
  r.repair = { tank: 50, jobs: [] };
  for (let i = 0; i < 6000 && kinds(w, 'copyLoose').length === 0; i++) w.step();
  expect(kinds(w, 'copyLoose')).toHaveLength(1);
  // The copy's parts in its blueprint order: core, battery, battery, frame, from the bottom of the hollow up.
  const copyIds = r.blueprint.parts.filter((p) => p.tags[0] === scope).map((p) => p.id);
  expect(copyIds).toEqual(['core@0,2', 'densebattery@0,3', 'densebattery@0,4', 'frame@0,5']);
  return { w, r, copyIds };
}

/** The robot that holds a part of the copy now. */
const holderOf = (w: World, id: string): Robot | undefined => w.robots.find((x) => x.parts.has(id));
const partsOf = (piece: Robot, ids: readonly string[]): PartInstance[] => ids.map((id) => piece.parts.get(id) as PartInstance);
const lowest = (w: World, piece: Robot): number => Math.min(...piece.groups.map((g) => w.physics.state(g.bodyId).y));

describe('a bay sold while it holds a copy', () => {
  it('lets the copy fall as loose parts: a piece of its own, its core asleep, nothing in it drawing', async () => {
    const { w, r, copyIds } = await sell();
    expect(said(w, 'sell')).toMatchObject({ ok: true });
    expect(kinds(w, 'copyLoose')).toMatchObject([{ robot: r.id, part: BAY, scope }]);
    w.step();
    const piece = holderOf(w, copyIds[0] as string) as Robot;
    expect(piece).toBeDefined();
    expect(piece).not.toBe(r);
    expect(copyIds.every((id) => !r.parts.has(id) && piece.parts.has(id))).toBe(true);
    expect(piece.parts.size).toBe(copyIds.length);
    // Not woken, not in charge of anything; the robot's own core still is.
    expect(kinds(w, 'coreWoke')).toHaveLength(0);
    expect(piece.primaryCoreId).toBeUndefined();
    expect(piece.woke).toBeUndefined();
    expect(r.primaryCoreId).toBe('core@3,0');
    expect(partsOf(piece, copyIds).every((p) => p.loose === true)).toBe(true);
    expect([...partLists(piece).sealed].sort()).toEqual([...copyIds].sort());
    // It falls: the bay's floor is gone from under it.
    const y0 = lowest(w, piece);
    for (let i = 0; i < 90; i++) w.step();
    expect(lowest(w, piece)).toBeLessThan(y0 - 0.5);
    // Nothing in it draws: its batteries are as full as they were built, and it has no pool to read.
    for (let i = 0; i < 600; i++) w.step();
    expect(partsOf(piece, copyIds).filter((p) => p.def.id === 'densebattery').every((p) => p.stored === p.def.resource?.capacity)).toBe(true);
    expect(w.energy(piece.id)?.capacity ?? 0).toBe(0);
    expect(kinds(w, 'coreWoke')).toHaveLength(0);
    w.dispose();
  });

  it('cuts it off from a part made over it in the hollow, and a part made beside it later does not join it', async () => {
    // As titan-morph did: a dense battery made in the hollow's empty top cell, on the copy's top and under the frame over the mouth.
    const { w, r, copyIds } = await sell("{ part: 'densebattery', x: 0, y: 6 }", "{ part: 'frame', x: 0, y: 5 }");
    expect(said(w, 'weld')).toMatchObject({ ok: true });
    const made = [...r.parts.values()].find((p) => p.def.id === 'densebattery' && p.x === 0 && p.y === 6) as PartInstance;
    expect(made).toBeDefined();
    w.step();
    // The battery stays with the robot (the frame over the mouth holds it); the copy goes.
    expect(r.parts.has(made.id)).toBe(true);
    const piece = holderOf(w, copyIds[0] as string) as Robot;
    expect(piece).not.toBe(r);
    expect(piece.parts.size).toBe(copyIds.length);
    expect(piece.primaryCoreId).toBeUndefined();
    expect(kinds(w, 'coreWoke')).toHaveLength(0);
    // A second on, the script makes a frame in the cell under the battery, where the copy's top was: if it goes on, it
    // is the robot's and the copy is not. Looked at before the copy has rested the 10 s that sweep debris away.
    const size = r.parts.size;
    for (let i = 0; i < 180; i++) w.step();
    const answer = said(w, 'after') as { ok: boolean };
    expect(answer).toBeDefined();
    expect(copyIds.every((id) => !r.parts.has(id))).toBe(true);
    expect(holderOf(w, copyIds[0] as string)).toBe(piece);
    expect(piece.parts.size).toBe(copyIds.length);
    expect(r.parts.size).toBe(size + (answer.ok ? 1 : 0));
    expect([...r.parts.values()].filter((p) => p.def.role === 'core').map((p) => p.id)).toEqual(['core@3,0']);
    w.dispose();
  });

  it('a loose copy shot in two still never wakes its core', async () => {
    const { w, copyIds } = await sell();
    w.step();
    const piece = holderOf(w, copyIds[0] as string) as Robot;
    // The battery over the core goes: the core is a piece alone, which would wake were it not loose.
    (piece.parts.get(copyIds[1] as string) as PartInstance).health = 0;
    for (let i = 0; i < 5; i++) w.step();
    const core = holderOf(w, copyIds[0] as string) as Robot;
    expect(core.parts.size).toBe(1);
    expect(core.primaryCoreId).toBeUndefined();
    expect(kinds(w, 'coreWoke')).toHaveLength(0);
    w.dispose();
  });
});
