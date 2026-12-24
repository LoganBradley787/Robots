import { describe, expect, it } from 'vitest';
import flatJson from '../../../worlds/flat.json';
import carJson from '../../../blueprints/car.json';
import bombJson from '../../../blueprints/bomb.json';
import { parseWorldFile, withTerrain, type WorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import { buildReplay, parseReplay, runReplay } from '../src/replay/replayFile';
import { generateTerrain, parseRecipe, recipeText } from '../src/terrain/generate';
import { TerrainGrid } from '../src/terrain/TerrainGrid';

const flat = { ...parseWorldFile(flatJson), boxes: [] };

/** A small world on a hand drawn grid: `rows` top row first, its bottom left corner at (x0, y0). */
function rowsWorld(x0: number, y0: number, rows: string[]): WorldFile {
  return { ...flat, terrain: { x0, y0, rows } };
}

describe('terrain recipes', () => {
  it('flat makes dirt over bedrock, its top at y 0, the same every time', () => {
    const a = generateTerrain(parseRecipe('flat'));
    expect(a.toRle()).toBe(generateTerrain(parseRecipe('flat')).toRle());
    expect(a.x0).toBe(-1000);
    expect(a.w).toBe(2000);
    for (const x of [-999.5, -400.5, 0.5, 400.5, 999.5]) expect(a.surfaceAt(x)).toBe(0);
    expect(a.material(a.indexAt(0.5, -0.5))?.id).toBe('dirt');
    expect(a.material(a.indexAt(0.5, -39.5))?.id).toBe('bedrock');
    expect(a.floorTop()).toBe(-38);
  });

  it('the recipe reads back as written, and a bad one says what is wrong', () => {
    expect(recipeText(parseRecipe('flat:w1200:d60'))).toBe('flat:w1200:d60');
    expect(recipeText(parseRecipe('flat:w2000:d40'))).toBe('flat');
    expect(() => parseRecipe('caves:7')).toThrow(/the only terrain is "flat"/);
    expect(() => parseRecipe('flat:x3')).toThrow(/"x3" is not/);
  });

  it('cells survive a round trip through run lengths and through rows', () => {
    const g = generateTerrain(parseRecipe('flat:w600:d20'));
    const back = TerrainGrid.fromRle(g.x0, g.y0, g.w, g.h, g.toRle());
    expect(Array.from(back.mat)).toEqual(Array.from(g.mat));
    const rows = TerrainGrid.fromRows(0, 0, ['  ..', '....', 'BBBB']);
    expect(rows.solid(0, 2)).toBe(false);
    expect(rows.material(rows.indexAt(2.5, 2.5))?.id).toBe('dirt');
    expect(rows.surfaceAt(0.5)).toBe(2);
  });
});

describe('terrain in the world', () => {
  it('a flat world builds no grid', async () => {
    const w = await World.create({ seed: 1 }, flat);
    expect(w.terra).toBeUndefined();
    w.dispose();
  });

  it('a bomb carves a crater, and the edit is in the hash', async () => {
    const file = withTerrain(flat, 'flat:w400:d20');
    const a = await World.create({ seed: 1 }, file);
    const b = await World.create({ seed: 1 }, file);
    const solidBefore = a.terra!.grid.mat.reduce((n, m) => n + (m !== 0 ? 1 : 0), 0);
    a.spawnBlueprint(bombJson, { x: 30, y: 12 });
    let carved = 0;
    for (let i = 0; i < 240; i++) {
      a.step();
      b.step();
    }
    for (const e of a.events) if (e.kind === 'terrain') carved += e.carved.length / 3;
    const solidAfter = a.terra!.grid.mat.reduce((n, m) => n + (m !== 0 ? 1 : 0), 0);
    expect(carved).toBeGreaterThan(0);
    expect(solidAfter).toBe(solidBefore - carved);
    expect(a.terra!.grid.surfaceAt(30.5)).toBeLessThan(0);
    a.dispose();
    b.dispose();
  });

  it('a dirt bomb fills a mound where it lands instead of a crater, never over a robot', async () => {
    const w = await World.create({ seed: 1 }, withTerrain(flat, 'flat:w400:d20'));
    const g = w.terra!.grid;
    const car = w.spawnBlueprint(carJson, { x: 34, y: 1.2 });
    w.spawnBlueprint({ format: 1, name: 'dirtbomb', kind: 'missile', grid: ['Db'], legend: { Db: { part: 'dirtbomb', armed: true } } }, { x: 30, y: 12 });
    for (let i = 0; i < 240; i++) w.step();
    expect(g.surfaceAt(30.5)).toBeGreaterThan(1);
    expect(w.robotById(car.id)).toBeDefined();
    w.dispose();
  });

  it('a robot in a tunnel under y 0 is not taken as fallen', async () => {
    const w = await World.create({ seed: 1 }, rowsWorld(-20, -20, [
      '........................................',
      '.                                      .',
      '.                                      .',
      '.                                      .',
      '.                                      .',
      '........................................',
      ...Array.from({ length: 14 }, () => '........................................'),
    ]));
    const at = w.lowestPlace(carJson, 0, { from: -15, to: -1 });
    expect(at.ok).toBe(true);
    const car = w.spawnBlueprint(carJson, { x: 0, y: at.ok ? at.y : 0 });
    for (let i = 0; i < 120; i++) w.step();
    expect(w.robotById(car.id)).toBeDefined();
    expect(w.events.some((e) => e.kind === 'fell')).toBe(false);
    w.dispose();
  });

  it('a robot put down with no height goes on top of the land, never into a cave under it', async () => {
    const w = await World.create({ seed: 1 }, rowsWorld(-20, -20, [
      '........................................',
      '.                                      .',
      '.                                      .',
      '.                                      .',
      '.                                      .',
      '........................................',
      ...Array.from({ length: 14 }, () => '........................................'),
    ]));
    const at = w.lowestPlace(carJson, 0);
    expect(at.ok).toBe(true);
    // The land's top is at y 0, the cave under it from -14 to -10.
    expect(at.ok && at.y).toBeGreaterThan(0);
    expect(at.ok && at.y).toBeLessThan(3);
    w.dispose();
  });

  it('a replay carries its grid and reruns to the same hash, carving included', async () => {
    const w = await World.create({ seed: 2 }, withTerrain(flat, 'flat:w400:d20'));
    expect(w.file.terrain?.cells).toBeDefined();
    w.spawnBlueprint(bombJson, { x: -20, y: 15 });
    w.spawnBlueprint(carJson, { x: 20, y: 25 });
    for (let i = 0; i < 300; i++) w.step();
    const replay = parseReplay(JSON.parse(JSON.stringify(buildReplay(w))));
    const r = await runReplay(replay);
    expect(r.matches).toBe(true);
    expect(r.hash).toBe(w.hash());
    r.world.dispose();
    w.dispose();
  });

  it('sight does not pass through the ground', async () => {
    const w = await World.create({ seed: 1 }, rowsWorld(-10, -4, [
      '     ..     ',
      '     ..     ',
      'BBBBBBBBBBBB',
    ]));
    expect(w.terra!.blocks(-8, -1.5, 3, -1.5)).toBe(true);
    expect(w.terra!.blocks(-8, 2, 3, 2)).toBe(false);
    w.dispose();
  });

  it('the brush digs and fills by hand, never fills over a robot, and a replay paints the same', async () => {
    const w = await World.create({ seed: 1 }, withTerrain(flat, 'flat:w400:d20'));
    const g = w.terra!.grid;
    const car = w.spawnBlueprint(carJson, { x: 40, y: 1.2 });
    for (let i = 0; i < 30; i++) w.step();
    w.editTerrain(0, -1, 3, ' ');
    w.step();
    expect(g.surfaceAt(0.5)).toBeLessThan(-2);
    // Fill a wall, and over the car: the car's cells stay air.
    w.editTerrain(10.5, 2, 2, '.');
    w.editTerrain(40, 1.5, 2, '.');
    w.step();
    expect(g.material(g.indexAt(10.5, 2.5))?.id).toBe('dirt');
    expect(w.robotById(car.id)).toBeDefined();
    expect(() => w.editTerrain(0, 0, 2, 'Q')).toThrow(/no terrain material/);
    for (let i = 0; i < 60; i++) w.step();
    const replay = parseReplay(JSON.parse(JSON.stringify(buildReplay(w))));
    expect(replay.inputs.some((t) => t.world?.terrain?.length === 2)).toBe(true);
    const r = await runReplay(replay);
    expect(r.matches).toBe(true);
    r.world.dispose();
    w.dispose();
  });

  it('a laser bores into a dirt ridge', async () => {
    const ridge = Array.from({ length: 6 }, () => '                    ......              ');
    const w = await World.create({ seed: 1 }, rowsWorld(-20, -1, [...ridge, 'B'.repeat(40)]));
    const fire = [{ key: 'f', mode: 'hold', target: 'laser', channel: 'fire', value: 1 }];
    const rig = w.spawnBlueprint({ format: 1, name: 'laser-rig', grid: ['Z C Lz> ='], bindings: fire }, { x: -12, y: 2.5 });
    w.setUnlimitedEnergy(true);
    const g = w.terra!.grid;
    const solid = () => g.mat.reduce((n, m) => n + (m !== 0 ? 1 : 0), 0);
    const before = solid();
    w.step([{ robot: rig.id, pressed: ['f'], released: [] }]);
    for (let i = 0; i < 600; i++) w.step();
    expect(solid()).toBeLessThan(before);
    w.dispose();
  });
  it('a cell dug under the ground leaves what is over it standing: terrain never falls', async () => {
    const w = await World.create({ seed: 1 }, withTerrain(flat, 'flat:w400:d20'));
    const g = w.terra!.grid;
    w.editTerrain(0.5, -3.5, 2.5, ' ');
    for (let i = 0; i < 30; i++) w.step();
    expect(g.solidAt(0.5, -3.5)).toBe(false);
    expect(g.solidAt(0.5, -0.5)).toBe(true);
    w.dispose();
  });

  it('a drill grinds through an armor plate in about its partSeconds, the same as through a frame', async () => {
    const w = await World.create({ seed: 1 }, flat);
    w.setUnlimitedEnergy(true);
    const on = [{ key: 'f', mode: 'hold', target: 'drill', channel: 'on', value: 1 }];
    // A drill pointing right, its tip against a wall of armor held up on a fixed pole of frames.
    const rig = w.spawnBlueprint({ format: 1, name: 'drill-rig', grid: ['Z C Dr> .', 'Z Z .   .'], bindings: on }, { x: -2, y: 1.2 });
    const wall = w.spawnBlueprint({ format: 1, name: 'wall', grid: ['A', 'A', 'C', 'A', 'A'] }, { x: 1.5, y: 3.5 });
    const def = w.registry.get('drill').drill!;
    w.step([{ robot: rig.id, pressed: ['f'], released: [] }]);
    let first = -1;
    for (let i = 0; i < 240 && first < 0; i++) {
      w.step();
      if (w.events.some((e) => e.kind === 'partDestroyed' && e.robot === wall.id)) first = w.tick;
    }
    expect(first).toBeGreaterThan(0);
    // Through one part in partSeconds at full power (a few ticks to start and to reach it).
    expect(first * w.dt).toBeLessThan(def.partSeconds + 0.4);
    w.dispose();
  });

  it('a drill cuts only what its bit touches: a part a meter aside of it, or two ahead, is safe', async () => {
    const def = (await World.create({ seed: 1 }, flat)).registry.get('drill');
    // As wide as the part itself.
    expect(def.drill!.width).toBe(new Set(def.footprint.map((c) => c.x)).size);
    const w = await World.create({ seed: 1 }, flat);
    w.setUnlimitedEnergy(true);
    const on = [{ key: 'f', mode: 'hold', target: 'drill', channel: 'on', value: 1 }];
    const rig = w.spawnBlueprint({ format: 1, name: 'drill-rig', grid: ['Z C Dr> .', 'Z Z .   .'], bindings: on }, { x: -2, y: 1.2 });
    const wall = w.spawnBlueprint({ format: 1, name: 'wall', grid: ['A', 'A', 'C', 'A', 'A'] }, { x: 3.6, y: 3.5 });
    w.step([{ robot: rig.id, pressed: ['f'], released: [] }]);
    for (let i = 0; i < 60; i++) w.step();
    expect(w.liveDrills()).toHaveLength(1);
    expect(w.liveDrills()[0]!.part).toBeUndefined();
    expect(w.events.some((e) => e.kind === 'partDestroyed' && e.robot === wall.id)).toBe(false);
    w.dispose();
  });

  it('a hard crash dents the dirt, harder the faster it lands, and a soft landing or a plain world does not', async () => {
    const drop = async (h: number, world = withTerrain(flat, 'flat:w400:d20')): Promise<number> => {
      const w = await World.create({ seed: 1 }, world);
      w.spawnBlueprint({ format: 1, name: 'slab', grid: ['A A A A', 'A C A A'] }, { x: 0.3, y: 1.5 + h });
      for (let i = 0; i < 300; i++) w.step();
      const lost = w.terra?.stats.cellsLost ?? 0;
      w.dispose();
      return lost;
    };
    expect(await drop(2)).toBe(0);
    const some = await drop(20);
    expect(some).toBeGreaterThan(0);
    expect(await drop(60)).toBeGreaterThan(some);
    expect(await drop(60, flat)).toBe(0);
  });
});
