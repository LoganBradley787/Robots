import type { BodyId, PhysicsWorld } from '../physics/PhysicsWorld';
import type { StateHasher } from '../replay/StateHasher';
import { damageFactor, MAT, MATERIALS, type TerrainDamageKind, type TerrainMaterial } from './materials';
import { CHUNK, TerrainGrid } from './TerrainGrid';
import { meshChunk } from './mesh';
import { gridBlocks, gridCast, gridRuns } from './ray';

/** J a hard landing spends on each cell of dirt it presses out (`dent`): a 76 kg car dropped 15 m makes a small hole, a titan a crater. */
export const DENT_ENERGY = 4000;
/** The widest and deepest a dent gets at each point it landed on (m). */
export const DENT_MOST = 5;
/** A landing slower than this (m/s) leaves no dent: a normal touchdown, a walker's step. */
export const DENT_SPEED = 8;

/** One tick's terrain changes, for the world's events: cells gone and cells filled, x, y of the middle and material, three numbers a cell. */
export interface TerrainTick {
  carved: number[];
  filled: number[];
}

/**
 * A world's live terrain grid: its cells, the fixed bodies its chunks are meshed into, and damage to cells. Terrain
 * has no physics: a cell stands until something destroys it, whatever is under it (the world is implicitly 3D, a
 * tunnel is a 2D slice of one). Everything runs in a fixed order: cells are damaged as the world's damage sources reach
 * them, then once a tick (`settle`) every changed chunk is meshed again in index order.
 */
export class Terrain {
  readonly grid: TerrainGrid;
  /** Bottom rows nothing can damage: their top, under which nothing can get from inside the band. */
  readonly floor: number;
  private readonly physics: PhysicsWorld;
  private readonly chunkBodies: (BodyId | undefined)[];
  private readonly dirty = new Set<number>();
  /** Cells destroyed this tick (index, material) and cells filled this tick (index), for `settle`'s report. */
  private removed: number[] = [];
  private filled: number[] = [];
  /** FNV-1a over every edit (cell index, what it became), so the world's hash covers the grid cheaply. */
  private edits = 0x811c9dc5;
  /** Report numbers, not hashed: cells destroyed or dug, cells filled, chunks meshed again. */
  readonly stats = { cellsLost: 0, cellsFilled: 0, remeshes: 0 };
  /** Each chunk's version, bumped whenever its cells change: the app redraws a chunk when its version moves. */
  readonly chunkVersion: Uint32Array;
  /** Each chunk's wear count, bumped when a cell in it is damaged and still stands (the app's cracks). Not hashed. */
  readonly chunkWear: Uint32Array;
  /** The top of the highest row that has held a solid cell: a line wholly above it meets no terrain (sight, cover). */
  private top: number;

  constructor(physics: PhysicsWorld, grid: TerrainGrid) {
    this.physics = physics;
    this.grid = grid;
    this.floor = grid.floorTop();
    this.chunkBodies = new Array<BodyId | undefined>(grid.cw * grid.ch).fill(undefined);
    this.chunkVersion = new Uint32Array(grid.cw * grid.ch);
    this.chunkWear = new Uint32Array(grid.cw * grid.ch);
    for (let c = 0; c < grid.cw * grid.ch; c++) this.mesh(c);
    let j = grid.h - 1;
    while (j >= 0 && !grid.mat.subarray(j * grid.w, (j + 1) * grid.w).some((m) => m !== 0)) j--;
    this.top = grid.y0 + j + 1;
  }

  /** The chunk's cells as a few fixed boxes on one fixed body (greedy rectangles), replacing its old body. */
  private mesh(chunk: number): void {
    const old = this.chunkBodies[chunk];
    if (old !== undefined) this.physics.removeBody(old);
    const runs = meshChunk(this.grid, chunk);
    if (runs.length === 0) {
      this.chunkBodies[chunk] = undefined;
      return;
    }
    const body = this.physics.createBody({ x: this.grid.x0, y: this.grid.y0, kind: 'fixed' });
    for (const r of runs) this.physics.addTerrainBox(body, r.i + r.w / 2, r.j + r.h / 2, r.w / 2, r.h / 2, MATERIALS[r.mat]?.friction ?? 0.8, 0);
    this.chunkBodies[chunk] = body;
  }

  /** The chunk body holding cell `k` now (undefined when its chunk is all air). A rope end stuck in dirt holds by it. */
  bodyOfCell(k: number): BodyId | undefined {
    return this.chunkBodies[this.grid.chunkOf(k)];
  }

  /** Whether a body is one of the grid's chunks. */
  isChunk(body: BodyId): boolean {
    return this.chunkBodies.includes(body);
  }

  private note(k: number, v: number): void {
    let h = this.edits;
    for (const b of [k & 0xff, (k >>> 8) & 0xff, (k >>> 16) & 0xff, (k >>> 24) & 0xff, v & 0xff, (v >>> 8) & 0xff]) {
      h ^= b;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    this.edits = h;
  }

  /**
   * Damages one cell by `amount` times its material's factor for `kind`. A cell taken to 0 is air from now on (its
   * collider goes when its chunk is meshed again, at the end of the tick). Returns the damage it took.
   */
  damage(k: number, amount: number, kind: TerrainDamageKind): number {
    const g = this.grid;
    const m = MATERIALS[g.mat[k] as number];
    if (!m || !(amount > 0)) return 0;
    const d = amount * damageFactor(m, kind);
    if (!(d > 0)) return 0;
    const before = g.hp[k] as number;
    const after = before - d;
    g.hp[k] = after;
    if (after <= 0) {
      g.mat[k] = 0;
      g.hp[k] = 0;
      this.removed.push(k, m.index);
      this.dirty.add(g.chunkOf(k));
      this.note(k, 0);
    } else {
      this.note(k, Math.round(after * 16));
      const c = g.chunkOf(k);
      this.chunkWear[c] = (this.chunkWear[c] as number) + 1;
    }
    return Math.min(before, d);
  }

  /**
   * Every cell whose middle is within `r` of (cx, cy) made `mat` (0 digs): the sandbox's brush and a dirt bomb's fill.
   * Digging takes what any damage could (never bedrock); filling sets air cells to the material at full health, but none
   * a robot is in (`occupied`). Returns cells changed.
   */
  paint(cx: number, cy: number, r: number, mat: number, occupied: (x: number, y: number) => boolean): number {
    const g = this.grid;
    const fill = MATERIALS[mat];
    if (mat !== 0 && !fill) return 0;
    let n = 0;
    const i0 = Math.max(0, Math.floor(cx - r - g.x0));
    const i1 = Math.min(g.w - 1, Math.floor(cx + r - g.x0));
    const j0 = Math.max(0, Math.floor(cy - r - g.y0));
    const j1 = Math.min(g.h - 1, Math.floor(cy + r - g.y0));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = g.x0 + i + 0.5;
        const y = g.y0 + j + 0.5;
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r) continue;
        const k = j * g.w + i;
        const was = MATERIALS[g.mat[k] as number];
        if (mat === 0) {
          if (!was || was.shellDamage + was.beamDamage + was.blastDamage + was.drill === 0) continue;
          g.mat[k] = 0;
          g.hp[k] = 0;
          this.removed.push(k, was.index);
        } else {
          if (was || occupied(x, y)) continue;
          g.mat[k] = mat;
          g.hp[k] = (fill as { health: number }).health;
          this.filled.push(k);
          this.top = Math.max(this.top, y + 0.5);
        }
        this.dirty.add(g.chunkOf(k));
        this.note(k, 4096 + mat);
        n++;
      }
    }
    return n;
  }

  /**
   * Damage where a ray stopped on terrain at (x, y), going (dx, dy): the cell just past the point, looking a little
   * further along when that is air (the point sits on a cell's face). Returns whether a grid cell took it.
   */
  damageAt(x: number, y: number, dx: number, dy: number, amount: number, kind: TerrainDamageKind): boolean {
    for (let s = 0.02; s <= 0.62; s += 0.1) {
      const k = this.grid.indexAt(x + dx * s, y + dy * s);
      if (k >= 0 && this.grid.mat[k] !== 0) {
        this.damage(k, amount, kind);
        return true;
      }
    }
    return false;
  }

  /** A blast's damage to the cells around it: `damage * (1 - d / radius)` times each material's `blastDamage`. */
  blast(cx: number, cy: number, radius: number, damage: number): void {
    const g = this.grid;
    const i0 = Math.max(0, Math.floor(cx - radius - g.x0));
    const i1 = Math.min(g.w - 1, Math.floor(cx + radius - g.x0));
    const j0 = Math.max(0, Math.floor(cy - radius - g.y0));
    const j1 = Math.min(g.h - 1, Math.floor(cy + radius - g.y0));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * g.w + i;
        if (g.mat[k] === 0) continue;
        const dx = g.x0 + i + 0.5 - cx;
        const dy = g.y0 + j + 0.5 - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= radius) continue;
        this.damage(k, damage * (1 - d / radius), 'blast');
      }
    }
  }

  /**
   * A hard landing: `energy` (J) dug out under the points it landed on, shared evenly, a shallow bowl at each. Points
   * side by side overlap, so a long hull presses a trench and a nose a hole.
   */
  dent(at: readonly { x: number; y: number }[], energy: number): void {
    if (at.length === 0) return;
    const cells = energy / DENT_ENERGY / at.length;
    // A bowl of `cells` cells in area, half of it under the ground: never wider than DENT_MOST.
    const r = Math.min(DENT_MOST, Math.sqrt((2 * cells) / Math.PI));
    const dirt = MATERIALS[MAT.dirt] as TerrainMaterial;
    const whole = dirt.health / dirt.blastDamage;
    for (const p of at) {
      // As a blast that just breaks dirt `r` m out, and cracks it a little past that.
      if (r >= 1) this.blast(p.x, p.y, r + 0.5, 2 * whole * (r + 0.5));
      // Too little for a whole cell: it cracks, and enough of them break it.
      else this.damageAt(p.x, p.y, 0, -1, whole * cells, 'blast');
    }
  }

  /** Whether terrain cells lie between two points (sight). */
  blocks(ax: number, ay: number, bx: number, by: number): boolean {
    if (ay >= this.top && by >= this.top) return false;
    return gridBlocks(this.grid, ax, ay, bx, by, 0.05);
  }

  /** How many runs of terrain cells lie between a blast and a cell (cover). */
  cover(ax: number, ay: number, bx: number, by: number): number {
    if (ay >= this.top && by >= this.top) return 0;
    return gridRuns(this.grid, ax, ay, bx, by);
  }

  /** The first terrain cell along a ray: its distance, or undefined within `length`. */
  cast(x: number, y: number, dx: number, dy: number, length: number): number | undefined {
    return gridCast(this.grid, x, y, dx, dy, length)?.distance;
  }

  /** Once a tick, after the damage phase: every changed chunk is meshed again, in index order. */
  settle(): TerrainTick | undefined {
    if (this.dirty.size === 0) return undefined;
    const g = this.grid;
    const out: TerrainTick = { carved: [], filled: [] };
    for (const k of this.filled) {
      const i = k % g.w;
      out.filled.push(g.x0 + i + 0.5, g.y0 + (k - i) / g.w + 0.5, g.mat[k] as number);
    }
    for (let n = 0; n < this.removed.length; n += 2) {
      const k = this.removed[n] as number;
      const i = k % g.w;
      out.carved.push(g.x0 + i + 0.5, g.y0 + (k - i) / g.w + 0.5, this.removed[n + 1] as number);
    }
    this.stats.cellsLost += this.removed.length / 2;
    this.stats.cellsFilled += this.filled.length;
    this.removed = [];
    this.filled = [];
    for (const c of [...this.dirty].sort((a, b) => a - b)) {
      this.mesh(c);
      this.chunkVersion[c] = (this.chunkVersion[c] as number) + 1;
      this.stats.remeshes++;
    }
    this.dirty.clear();
    return out.carved.length > 0 || out.filled.length > 0 ? out : undefined;
  }

  /** The grid's edits into the world's hash. Its bodies are hashed with the physics. */
  hashInto(h: StateHasher): void {
    h.addString('terrain');
    h.addInt(this.edits | 0);
  }

  /** Chunk size in cells, for drawing. */
  static readonly CHUNK = CHUNK;
}
