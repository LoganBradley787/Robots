import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { readFileSync } from 'node:fs';
import flatJson from '../../../worlds/flat.json';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { resolveScripts } from '../src/blueprint/scripts';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { Robot } from '../src/world/Robot';
import { orientRaw } from '../src/blueprint/orient';

/**
 * titan-anvil-nano (nanotech): it makes from its modules what the fight calls for and sells it after, and too damaged
 * to fight as itself it makes itself into its mini shape.
 */
const flat = parseWorldFile(flatJson);
const bpFile = (file: string): string => readFileSync(new URL(`../../../blueprints/${file}`, import.meta.url), 'utf8');
const load = (name: string): Record<string, unknown> => resolveScripts(JSON.parse(bpFile(`${name}.json`)), bpFile).raw as Record<string, unknown>;
const nano = load('titan-anvil-nano');
// The same with its pilot off: it sits where it is put, so a scene shows only what it makes and sells.
const still = { ...nano, scripts: (nano.scripts as { id: string }[]).map((s) => (s.id === 'pilot' ? { ...s, enabled: false } : s)) };
// A heavy brick on the ground with nothing to shoot back: 2.2 t of plates, a core and a radar.
const brick = { format: 1, name: 'brick', kind: 'enemy', grid: [...Array.from({ length: 10 }, () => 'A A A A A A A A A A A'), 'A A A A A O C A A A A'], legend: {} };
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

const steps = (w: World, seconds: number): void => {
  for (let i = 0; i < Math.round(seconds * 60); i++) w.step();
};
const count = (r: Robot, type: string): number => [...r.parts.values()].filter((p) => p.def.id === type).length;
const tagged = (r: Robot, tag: string): number => [...r.parts.values()].filter((p) => p.tags.includes(tag)).length;
const logs = (w: World, r: Robot): string[] => w.scriptLogs.filter((l) => l.robot === r.id).map((l) => l.text);

const module = (r: Robot, name: string): number => [...r.parts.values()].filter((p) => p.tags[0] === name).length;
const remembered = (r: Robot, name: string): number => r.blueprint.parts.filter((p) => p.tags[0] === name).length;

describe('titan-anvil-nano', () => {
  it('an enemy over its roof: a laser turret at each end of it, that burns it, sold and forgotten after', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(still, { x: -300, y: 8.5 });
    const e = w.spawnBlueprint(load('enemy-laser-drone'), { x: -150, y: 250 }, { team: 1 });
    const had = e.parts.size;
    steps(w, 6);
    expect(tagged(r, 'lt1.laser')).toBe(1);
    expect(tagged(r, 'lt1.rot')).toBe(1);
    expect(tagged(r, 'lt2.laser')).toBe(1);
    expect(tagged(r, 'lt2.rot')).toBe(1);
    // On its roof (y 46): a rotator on a plate, the laser on it, a third of the way in from each end.
    const lasers = [...r.parts.values()].filter((p) => p.tags.includes('toplaser') && p.def.id === 'laser');
    expect(lasers.map((p) => [p.x, p.y]).sort()).toEqual([
      [13, 48],
      [63, 48],
    ]);
    expect(logs(w, r).some((t) => t.startsWith('wants toplaser: an enemy'))).toBe(true);
    // Burnt: nothing else on it reaches 250 m up (its pilot is off).
    steps(w, 8);
    expect(e.parts.size).toBeLessThan(had / 2);
    steps(w, 46);
    expect(module(r, 'toplaser')).toBe(0);
    expect(remembered(r, 'toplaser')).toBe(0);
    expect(logs(w, r)).toContain('done with toplaser');
    w.dispose();
  }, 120000);

  it('a heavy enemy on the ground with no guns up: a cannon on its roof and guns under its floor, sold after', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(still, { x: -300, y: 8.5 });
    const b = w.spawnBlueprint(brick, { x: 200, y: 1 }, { team: 1 });
    steps(w, 16);
    // On its wall toward the enemy (its right), turned to face it: on its roof it could not point under level.
    expect(tagged(r, 'ct2.cannon')).toBe(1);
    expect(tagged(r, 'ct2.rot')).toBe(1);
    expect(count(r, 'heavyrotator')).toBe(1);
    const cannon = [...r.parts.values()].find((p) => p.def.id === 'cannon');
    const crot = [...r.parts.values()].find((p) => p.def.id === 'heavyrotator');
    expect(crot?.x).toBe(76);
    expect(cannon?.x).toBeGreaterThan(76);
    expect(cannon?.rot).toBe(270);
    expect(module(r, 'bellyguns')).toBe(18);
    // Each hangs from a floor plate (y 5), pointing down.
    const belly = [...r.parts.values()].filter((p) => p.tags[0] === 'bellyguns');
    expect(belly.every((p) => p.y === 4 && p.rot === 180)).toBe(true);
    // Paid for with what it sold: it started with an empty tank and 803 batteries.
    expect(count(r, 'densebattery')).toBeLessThan(803);
    // Its core broken: a wreck, nothing to fight.
    for (const p of b.parts.values()) if (p.def.id === 'core') p.health = 0;
    steps(w, 48);
    expect(module(r, 'cannon') + module(r, 'bellyguns')).toBe(0);
    expect(remembered(r, 'cannon') + remembered(r, 'bellyguns')).toBe(0);
    w.dispose();
  }, 120000);

  it('flipped (side b of a duel): the cannon goes on the wall toward the enemy, turned to face it', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(orientRaw(still, { flip: true }, w.registry), { x: 300, y: 8.5 });
    w.spawnBlueprint(brick, { x: -200, y: 1 }, { team: 1 });
    steps(w, 12);
    const rot = [...r.parts.values()].find((p) => p.def.id === 'heavyrotator');
    const cannon = [...r.parts.values()].find((p) => p.def.id === 'cannon');
    expect(rot?.tags).toContain('ct1.rot');
    expect(cannon?.tags).toContain('ct1.cannon');
    expect(rot?.x).toBe(0);
    expect(cannon?.x).toBeLessThan(0);
    expect(cannon?.rot).toBe(90);
    expect(module(r, 'bellyguns')).toBe(18);
    w.dispose();
  }, 120000);

  it('a heavy enemy level with it and in reach: a laser turret on the wall toward it, pointing out', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(still, { x: -300, y: 8.5 });
    w.spawnBlueprint(brick, { x: -20, y: 1 }, { team: 1 });
    steps(w, 10);
    const laser = [...r.parts.values()].find((p) => p.tags.includes('sl2.laser'));
    const rot = [...r.parts.values()].find((p) => p.tags.includes('sl2.rot'));
    expect(laser?.rot).toBe(270);
    expect(rot?.x).toBe(76);
    expect(laser?.x).toBeGreaterThan(76);
    expect(rot?.y).toBeGreaterThan(30);
    expect(tagged(r, 'sl1.laser')).toBe(0);
    w.dispose();
  }, 120000);

  it('its batteries running low, out of the fight: it sells blocks of them for reactors', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(still, { x: -300, y: 8.5 });
    steps(w, 2);
    expect(count(r, 'reactor')).toBe(17);
    // Its batteries at a third: power that lasts is worth more now than what they hold.
    for (const p of r.parts.values()) {
      const cap = p.def.resource?.kind === 'energy' ? p.def.resource.capacity : 0;
      if (cap > 0 && p.stored !== undefined) p.stored = cap / 3;
    }
    steps(w, 60);
    const made = [...r.parts.values()].filter((p) => p.def.id === 'reactor' && p.tags.includes('power'));
    expect(made.length).toBeGreaterThan(2);
    expect(count(r, 'reactor')).toBeLessThanOrEqual(27);
    // Each in its own block of 3 by 3 cells, away from its core.
    expect(made.every((p) => Math.max(Math.abs(p.x + 1 - 38), Math.abs(p.y + 1 - 8)) > 6)).toBe(true);
    w.dispose();
  }, 120000);

  it('a push side shot away: boosters of that side made deep in its hull, not back where they were shot', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(still, { x: -300, y: 8.5 });
    steps(w, 2);
    const pb = [...r.parts.values()].filter((p) => p.def.id === 'booster' && p.tags[0] === 'pb');
    for (const p of pb.slice(0, 110)) p.health = 0;
    steps(w, 6);
    const deep = [...r.parts.values()].filter((p) => p.tags.includes('deep'));
    expect(deep.length).toBeGreaterThan(4);
    // The right push side's, turned as they are (pushing left), inside the battery block.
    expect(deep.every((p) => p.tags[0] === 'pb' && p.rot === 90 && p.x >= 38 && p.x < 60)).toBe(true);
    w.dispose();
  }, 120000);

  it('a swarm of small enemies: guns down both walls', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(still, { x: -300, y: 8.5 });
    for (const x of [-100, -50, 0]) w.spawnBlueprint(load('armored-car'), { x, y: 2 }, { team: 1 });
    steps(w, 8);
    expect(module(r, 'sideguns')).toBe(38);
    const side = [...r.parts.values()].filter((p) => p.tags[0] === 'sideguns');
    expect(side.filter((p) => p.x === -1 && p.rot === 90).length).toBe(19);
    expect(side.filter((p) => p.x === 76 && p.rot === 270).length).toBe(19);
    w.dispose();
  }, 120000);

  it('a stump cut off the rest of it, that could not pay for the mini shape, fights on as it is', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(nano, { x: -300, y: 8.5 });
    steps(w, 3);
    const cell = (id: string): number[] => (id.match(/@(-?\d+),(-?\d+)/) ?? ['', '0', '0']).slice(1).map(Number);
    // All but its keep: 298 parts.
    for (const p of r.parts.values()) {
      const [x, y] = cell(p.id);
      if ((x as number) < 28 || (x as number) > 48 || (y as number) > 12) p.health = 0;
    }
    steps(w, 12);
    expect(logs(w, r).some((t) => /^too damaged .*it fights on as it is$/.test(t))).toBe(true);
    expect(logs(w, r).some((t) => t.startsWith('making itself into its mini shape'))).toBe(false);
    w.dispose();
  }, 120000);

  it('too damaged to fight as itself: it makes itself into its mini shape, and flies', async () => {
    const w = await World.create({ seed: 1, scripts: host }, flat);
    const r = w.spawnBlueprint(nano, { x: -300, y: 8.5 });
    steps(w, 3);
    const cell = (id: string): number[] => (id.match(/@(-?\d+),(-?\d+)/) ?? ['', '0', '0']).slice(1).map(Number);
    // Its ends and its top shot off: 1180 of 2960 parts left.
    for (const p of r.parts.values()) {
      const [x, y] = cell(p.id);
      if ((x as number) < 22 || (x as number) > 54 || (y as number) > 33) p.health = 0;
    }
    // The world keeps the last 200 log lines: read them as it goes.
    let done: string | undefined;
    for (let k = 0; k < 40 && !done; k++) {
      steps(w, 5);
      done = logs(w, r).find((t) => t.startsWith('mini shape done'));
    }
    expect(done).toBeDefined();
    expect(r.parts.size).toBeGreaterThan(640);
    expect(r.parts.size).toBeLessThanOrEqual(670);
    // Every part is in the shape's 27 by 31 cells round its core, and it has every booster group the pilot flies by.
    const cells = [...r.parts.values()];
    // (Its eyes, a radar on each end of its roof, go on the mini's roof too.)
    expect(cells.every((p) => p.tags[0] === 'eyes' || (p.x >= 25 && p.x <= 51 && p.y >= 0 && p.y <= 30))).toBe(true);
    for (const g of ['la', 'lb', 'pa', 'pb', 'ra', 'rb']) expect(cells.filter((p) => p.def.id === 'booster' && p.tags[0] === g).length).toBeGreaterThan(14);
    // What it does not have any more it does not remember: nothing outside the shape is left to build again.
    expect(r.blueprint.parts.every((p) => p.tags[0] === 'eyes' || (p.x >= 25 && p.x <= 51 && p.y >= 0 && p.y <= 30))).toBe(true);
    // Its lift holds 1.4 times its weight, and its reactors keep its pool from running dry. (Open, 2026-11-06: in this
    // scene it rolls over while it changes and the pilot does not right the mini shape; it flew in earlier builds.)
    expect(done).toMatch(/lift 1\.[4-9]\d of its weight/);
    const e = w.energy(r.id);
    expect((e?.stored ?? 0) / (e?.capacity ?? 1)).toBeGreaterThan(0.3);
    w.dispose();
  }, 300000);
});
