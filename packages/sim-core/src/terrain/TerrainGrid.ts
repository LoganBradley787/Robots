import { MATERIALS, MATERIAL_LIST, materialByChar, type TerrainMaterial } from './materials';

/** Cells along a side of one chunk: the unit of remeshing and of drawing. */
export const CHUNK = 32;

export class TerrainGridError extends Error {}

/**
 * A terrain grid: 1 m cells, the same size as part cells, covering `w` by `h` cells from world
 * point (`x0`, `y0`) (the bottom left corner of cell 0). Cell (i, j) covers x0 + i to x0 + i + 1 and y0 + j to
 * y0 + j + 1. Each cell holds a material (0 is air) and its health left. Index `j * w + i`, rows from the bottom.
 */
export class TerrainGrid {
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
  readonly mat: Uint8Array;
  readonly hp: Float32Array;
  /** Chunks across and up. */
  readonly cw: number;
  readonly ch: number;

  constructor(x0: number, y0: number, w: number, h: number, mat?: Uint8Array) {
    if (!Number.isInteger(x0) || !Number.isInteger(y0)) throw new TerrainGridError(`a terrain grid's corner must be whole meters, got (${x0}, ${y0})`);
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) throw new TerrainGridError(`a terrain grid must be at least 1 by 1 whole cells, got ${w} by ${h}`);
    if (w * h > 4_000_000) throw new TerrainGridError(`a terrain grid of ${w} by ${h} cells is too big (at most 4 million cells)`);
    this.x0 = x0;
    this.y0 = y0;
    this.w = w;
    this.h = h;
    this.mat = mat ?? new Uint8Array(w * h);
    if (this.mat.length !== w * h) throw new TerrainGridError(`terrain cells: expected ${w * h}, got ${this.mat.length}`);
    this.hp = new Float32Array(w * h);
    for (let k = 0; k < this.mat.length; k++) {
      const m = MATERIALS[this.mat[k] as number];
      if (this.mat[k] !== 0 && !m) throw new TerrainGridError(`terrain cell ${k} has no material ${this.mat[k]}`);
      this.hp[k] = m ? m.health : 0;
    }
    this.cw = Math.ceil(w / CHUNK);
    this.ch = Math.ceil(h / CHUNK);
  }

  get x1(): number {
    return this.x0 + this.w;
  }

  get y1(): number {
    return this.y0 + this.h;
  }

  /** The cell index holding the point, or -1 outside the grid. */
  indexAt(x: number, y: number): number {
    const i = Math.floor(x - this.x0);
    const j = Math.floor(y - this.y0);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return -1;
    return j * this.w + i;
  }

  solidAt(x: number, y: number): boolean {
    const k = this.indexAt(x, y);
    return k >= 0 && this.mat[k] !== 0;
  }

  solid(i: number, j: number): boolean {
    if (i < 0 || j < 0 || i >= this.w || j >= this.h) return false;
    return this.mat[j * this.w + i] !== 0;
  }

  material(k: number): TerrainMaterial | undefined {
    return MATERIALS[this.mat[k] as number];
  }

  chunkOf(k: number): number {
    const i = k % this.w;
    const j = (k - i) / this.w;
    return Math.floor(j / CHUNK) * this.cw + Math.floor(i / CHUNK);
  }

  /** The highest solid cell's top at x, or undefined when the column is all air or outside the grid. */
  surfaceAt(x: number): number | undefined {
    const i = Math.floor(x - this.x0);
    if (i < 0 || i >= this.w) return undefined;
    for (let j = this.h - 1; j >= 0; j--) if (this.mat[j * this.w + i] !== 0) return this.y0 + j + 1;
    return undefined;
  }

  /** Bottom rows of immune cells: the top of the lowest run of rows that are all bedrock-like (no damage of any kind). */
  floorTop(): number {
    let j = 0;
    outer: for (; j < this.h; j++) {
      for (let i = 0; i < this.w; i++) {
        const m = MATERIALS[this.mat[j * this.w + i] as number];
        if (!m || m.shellDamage + m.beamDamage + m.blastDamage + m.drill > 0) break outer;
      }
    }
    return this.y0 + j;
  }

  /** The materials as run lengths: `<count><char>` runs over the cells in index order, `_` for air, count left out for 1. */
  toRle(): string {
    const parts: string[] = [];
    const n = this.mat.length;
    let k = 0;
    while (k < n) {
      const v = this.mat[k] as number;
      let e = k + 1;
      while (e < n && this.mat[e] === v) e++;
      const c = v === 0 ? '_' : (MATERIALS[v] as TerrainMaterial).char;
      parts.push(e - k === 1 ? c : `${e - k}${c}`);
      k = e;
    }
    return parts.join('');
  }

  static fromRle(x0: number, y0: number, w: number, h: number, rle: string): TerrainGrid {
    const mat = new Uint8Array(w * h);
    let k = 0;
    let count = 0;
    for (let p = 0; p < rle.length; p++) {
      const c = rle[p] as string;
      if (c >= '0' && c <= '9') {
        count = count * 10 + (c.charCodeAt(0) - 48);
        continue;
      }
      const v = c === '_' ? 0 : materialByChar(c);
      if (v === undefined) throw new TerrainGridError(`terrain cells: "${c}" at ${p} is no material (known: _ for air, ${MATERIAL_LIST.map((m) => `${m.char} ${m.id}`).join(', ')})`);
      const run = count === 0 ? 1 : count;
      if (k + run > mat.length) throw new TerrainGridError(`terrain cells: more than ${w} by ${h} cells`);
      mat.fill(v, k, k + run);
      k += run;
      count = 0;
    }
    if (k !== mat.length) throw new TerrainGridError(`terrain cells: ${k} cells given, ${w} by ${h} needs ${mat.length}`);
    return new TerrainGrid(x0, y0, w, h, mat);
  }

  /**
   * ASCII rows, top row first (as you would draw them), one character a cell: space or `_` is air, else a material's
   * `char`. Rows shorter than the widest are padded with air on the right. AI friendly, like blueprint layouts.
   */
  static fromRows(x0: number, y0: number, rows: readonly string[]): TerrainGrid {
    const h = rows.length;
    const w = Math.max(0, ...rows.map((r) => r.length));
    const mat = new Uint8Array(w * h);
    rows.forEach((row, r) => {
      const j = h - 1 - r;
      for (let i = 0; i < row.length; i++) {
        const c = row[i] as string;
        const v = c === '_' || c === ' ' ? 0 : materialByChar(c);
        if (v === undefined) throw new TerrainGridError(`terrain rows[${r}] column ${i}: "${c}" is no material (known: space or _ for air, ${MATERIAL_LIST.map((m) => `${m.char} ${m.id}`).join(', ')})`);
        mat[j * w + i] = v;
      }
    });
    return new TerrainGrid(x0, y0, w, h, mat);
  }
}
