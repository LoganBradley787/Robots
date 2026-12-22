import type { BodyId, PhysicsWorld } from '../physics/PhysicsWorld';
import { TerrainGrid, TerrainGridError } from '../terrain/TerrainGrid';
import { generateTerrain, parseRecipe, recipeText } from '../terrain/generate';

export interface WorldBox {
  x: number;
  y: number;
  w: number;
  h: number;
  angleDeg: number;
  dynamic: boolean;
  mass: number;
}

/**
 * Terrain: a world's terrain grid. Either a `recipe` alone ("flat", "flat:w1200:d30", made when the world is), or
 * baked cells (`x0`, `y0`, `w`, `h` and run length `cells`, `TerrainGrid.toRle`; the recipe is then just a label), or
 * hand written ASCII `rows` from corner (`x0`, `y0`). A replay always carries the baked cells, so a later change to
 * a generator never changes an old replay.
 */
export interface TerrainSpec {
  recipe?: string;
  x0?: number;
  y0?: number;
  w?: number;
  h?: number;
  cells?: string;
  rows?: string[];
}

export interface WorldFile {
  name: string;
  ground: { width: number; thickness: number };
  boxes: WorldBox[];
  spawn: { x: number; y: number };
  /** Terrain: absent in a flat world, which then builds exactly as before. */
  terrain?: TerrainSpec;
  /** Stress (prototype): the `structure` rule on from the start. Absent is off. */
  structure?: true;
}

export class WorldFileError extends Error {}

function record(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new WorldFileError(`${path} must be an object`);
  return v as Record<string, unknown>;
}

/** Unknown keys are errors, not silently ignored, so a typo in a hand- or AI-written file is caught. */
function onlyKeys(obj: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new WorldFileError(`${path}.${key} is not a known field (expected one of: ${allowed.join(', ')})`);
    }
  }
}

function bool(obj: Record<string, unknown>, key: string, path: string, fallback: boolean): boolean {
  const v = obj[key];
  if (v === undefined) return fallback;
  if (typeof v !== 'boolean') throw new WorldFileError(`${path}.${key} must be true or false`);
  return v;
}

function num(obj: Record<string, unknown>, key: string, path: string, fallback?: number): number {
  const v = obj[key];
  if (v === undefined) {
    if (fallback !== undefined) return fallback;
    throw new WorldFileError(`${path}.${key} is required`);
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new WorldFileError(`${path}.${key} must be a finite number`);
  return v;
}

function positive(obj: Record<string, unknown>, key: string, path: string, fallback?: number): number {
  const v = num(obj, key, path, fallback);
  if (v <= 0) throw new WorldFileError(`${path}.${key} must be greater than 0`);
  return v;
}

export function parseWorldFile(raw: unknown): WorldFile {
  const root = record(raw, 'world');
  onlyKeys(root, ['name', 'ground', 'spawn', 'boxes', 'terrain', 'structure'], 'world');
  if (root.structure !== undefined && typeof root.structure !== 'boolean') throw new WorldFileError('world.structure must be true or false');
  if (root.name !== undefined && typeof root.name !== 'string') throw new WorldFileError('world.name must be a string');
  const name = root.name ?? 'unnamed';
  const ground = record(root.ground, 'world.ground');
  onlyKeys(ground, ['width', 'thickness'], 'world.ground');
  const spawn = record(root.spawn, 'world.spawn');
  onlyKeys(spawn, ['x', 'y'], 'world.spawn');
  const boxesRaw = root.boxes === undefined ? [] : root.boxes;
  if (!Array.isArray(boxesRaw)) throw new WorldFileError('world.boxes must be an array');
  const boxes: WorldBox[] = boxesRaw.map((b, i) => {
    const path = `world.boxes[${i}]`;
    const o = record(b, path);
    onlyKeys(o, ['x', 'y', 'w', 'h', 'angleDeg', 'dynamic', 'mass'], path);
    return {
      x: num(o, 'x', path),
      y: num(o, 'y', path),
      w: positive(o, 'w', path),
      h: positive(o, 'h', path),
      angleDeg: num(o, 'angleDeg', path, 0),
      dynamic: bool(o, 'dynamic', path, false),
      mass: positive(o, 'mass', path, 1),
    };
  });
  const out: WorldFile = {
    name,
    ground: { width: positive(ground, 'width', 'world.ground'), thickness: positive(ground, 'thickness', 'world.ground', 2) },
    boxes,
    spawn: { x: num(spawn, 'x', 'world.spawn'), y: num(spawn, 'y', 'world.spawn') },
    ...(root.structure === true ? { structure: true as const } : {}),
  };
  if (root.terrain !== undefined) out.terrain = parseTerrainSpec(root.terrain);
  return out;
}

function parseTerrainSpec(raw: unknown): TerrainSpec {
  const path = 'world.terrain';
  if (typeof raw === 'string') return { recipe: raw };
  const o = record(raw, path);
  onlyKeys(o, ['recipe', 'x0', 'y0', 'w', 'h', 'cells', 'rows'], path);
  const t: TerrainSpec = {};
  if (o.recipe !== undefined) {
    if (typeof o.recipe !== 'string') throw new WorldFileError(`${path}.recipe must be a string like "flat"`);
    t.recipe = o.recipe;
  }
  if (o.cells !== undefined) {
    if (typeof o.cells !== 'string') throw new WorldFileError(`${path}.cells must be run length text (TerrainGrid.toRle)`);
    t.cells = o.cells;
    t.x0 = num(o, 'x0', path);
    t.y0 = num(o, 'y0', path);
    t.w = positive(o, 'w', path);
    t.h = positive(o, 'h', path);
  } else if (o.rows !== undefined) {
    if (!Array.isArray(o.rows) || !o.rows.every((r) => typeof r === 'string')) throw new WorldFileError(`${path}.rows must be a list of strings, top row first`);
    t.rows = o.rows as string[];
    t.x0 = num(o, 'x0', path);
    t.y0 = num(o, 'y0', path);
  } else if (t.recipe === undefined) throw new WorldFileError(`${path} needs a "recipe" (like "flat"), baked "cells", or ASCII "rows"`);
  try {
    terrainGridOf(t);
  } catch (e) {
    if (e instanceof TerrainGridError) throw new WorldFileError(`${path}: ${e.message}`);
    throw e;
  }
  return t;
}

/** The grid a terrain spec describes: its baked cells, its rows, or its recipe generated. */
export function terrainGridOf(t: TerrainSpec): TerrainGrid {
  if (t.cells !== undefined) return TerrainGrid.fromRle(t.x0 ?? 0, t.y0 ?? 0, t.w ?? 0, t.h ?? 0, t.cells);
  if (t.rows !== undefined) return TerrainGrid.fromRows(t.x0 ?? 0, t.y0 ?? 0, t.rows);
  return generateTerrain(parseRecipe(t.recipe ?? ''));
}

/** The file with its terrain baked to cells the recipe kept as a label. A file with no terrain is returned as is. */
export function bakeTerrain(file: WorldFile, grid?: TerrainGrid): WorldFile {
  if (!file.terrain || (file.terrain.cells !== undefined && grid === undefined)) return file;
  const g = grid ?? terrainGridOf(file.terrain);
  const label = file.terrain.recipe !== undefined ? { recipe: recipeText(parseRecipe(file.terrain.recipe)) } : {};
  return { ...file, terrain: { ...label, x0: g.x0, y0: g.y0, w: g.w, h: g.h, cells: g.toRle() } };
}

/** A world file with a generated terrain (`--terrain flat`): the recipe is generated and baked into it. */
export function withTerrain(file: WorldFile, recipe: string): WorldFile {
  const r = parseRecipe(recipe);
  return bakeTerrain({ ...file, name: `${file.name}+${recipeText(r)}`, terrain: { recipe: recipeText(r) } });
}

/**
 * Creates the static ground (top surface at y = 0) and every box. Order is fixed so body ids are stable. With a
 * terrain grid (`grid`) the slab is two pieces, left and right of the grid's band, and the grid fills the band.
 */
export function buildWorld(physics: PhysicsWorld, file: WorldFile, grid?: TerrainGrid): { groundId: BodyId; boxIds: BodyId[] } {
  let groundId: BodyId;
  if (grid) {
    const half = file.ground.width / 2;
    const t = file.ground.thickness;
    const lw = grid.x0 + half;
    const rw = half - grid.x1;
    groundId = lw > 0 ? physics.createFixedBox(-half + lw / 2, -t / 2, lw, t) : physics.createBody({ x: 0, y: 0, kind: 'fixed' });
    if (rw > 0) physics.createFixedBox(grid.x1 + rw / 2, -t / 2, rw, t);
  } else groundId = physics.createFixedBox(0, -file.ground.thickness / 2, file.ground.width, file.ground.thickness);
  const boxIds = file.boxes.map((b) => {
    const angle = (b.angleDeg * Math.PI) / 180;
    return b.dynamic
      ? physics.createDynamicBox(b.x, b.y, b.w, b.h, b.mass, angle)
      : physics.createFixedBox(b.x, b.y, b.w, b.h, angle);
  });
  return { groundId, boxIds };
}
