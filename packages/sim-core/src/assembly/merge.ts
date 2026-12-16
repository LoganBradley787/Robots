/** One cell of a body to merge: where it is in the body's frame (whole cells), the part it belongs to, its mass. */
export interface MergeCell {
  x: number;
  y: number;
  owner: string;
  mass: number;
}

/**
 * A filled rectangle of a body's cells. Its cells' owners go by column, then row: `owners[(cx - x) * h + (cy - y)]`.
 * Mass, center of mass (body frame) and inertia about it are the sum of its cells', each a box of half side `half`.
 */
export interface CellRect {
  /** Its lowest, leftmost cell. */
  x: number;
  y: number;
  w: number;
  h: number;
  owners: string[];
  mass: number;
  comX: number;
  comY: number;
  inertia: number;
}

/**
 * Rectangles that cover a body's cells exactly, each cell in one: greedy, from the lowest, leftmost cell not yet taken,
 * grown right as far as it goes, then up while whole rows are free. The result depends only on the set of cells, never
 * on their order, so a rebuilt robot's colliders have no history. `half` is the half side of a cell's box, for its own
 * inertia. The cells must not repeat.
 */
export function mergeCells(cells: readonly MergeCell[], half: number): CellRect[] {
  const n = cells.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const masses = new Float64Array(n);
  const owners: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = cells[i] as MergeCell;
    xs[i] = c.x;
    ys[i] = c.y;
    masses[i] = c.mass;
    owners.push(c.owner);
  }
  return mergeCellArrays(xs, ys, owners, masses, n, half);
}

/** Scratch for `mergeCellArrays`, grown as needed: a rebuild merges thousands of cells, and these would be made each time. */
let scratchTable = new Int32Array(0);
let scratchTaken = new Uint8Array(0);

/**
 * `mergeCells` on cells given as columns: the first `n` of each array are the cells, x, y, owner and mass. The same
 * rectangles, summed in the same order, without an object a cell (`buildBodies` merges a titan's thousands of cells on
 * every rebuild).
 */
export function mergeCellArrays(xs: ArrayLike<number>, ys: ArrayLike<number>, owners: readonly string[], masses: ArrayLike<number>, n: number, half: number): CellRect[] {
  if (n === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = xs[i] as number;
    const y = ys[i] as number;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const cols = maxX - minX + 1;
  const rows = maxY - minY + 1;
  if (scratchTaken.length < n) scratchTaken = new Uint8Array(Math.max(n, 2 * scratchTaken.length));
  const taken = scratchTaken;
  taken.fill(0, 0, n);
  // A cell's own box, the same for every cell: summed per cell, as `turning` always was.
  const own = (2 * half * half) / 3;
  const rects: CellRect[] = [];

  // Which cell is at each spot, by a spot's number: in a table when the box is not much bigger than the body.
  const size = cols * rows;
  if (size <= 8 * n + 4096) {
    if (scratchTable.length < size) scratchTable = new Int32Array(Math.max(size, 2 * scratchTable.length));
    const table = scratchTable;
    table.fill(-1, 0, size);
    for (let i = 0; i < n; i++) table[((ys[i] as number) - minY) * cols + ((xs[i] as number) - minX)] = i;
    const at = (cx: number, cy: number): number => table[(cy - minY) * cols + (cx - minX)] as number;
    // Lowest row first, left to right. The table is laid out in that order already: a spot's number is its place in it.
    for (let s = 0; s < size; s++) {
      const first = table[s] as number;
      if (first < 0 || taken[first] === 1) continue;
      const x = xs[first] as number;
      const y = ys[first] as number;
      // Grown right along its row, then up a row at a time: rows of the box are `cols` spots apart.
      let w = 1;
      while (x + w <= maxX) {
        const i = table[s + w] as number;
        if (i < 0 || taken[i] === 1) break;
        w++;
      }
      let h = 1;
      while (y + h <= maxY) {
        const base = s + h * cols;
        let whole = true;
        for (let d = 0; d < w; d++) {
          const i = table[base + d] as number;
          if (i < 0 || taken[i] === 1) {
            whole = false;
            break;
          }
        }
        if (!whole) break;
        h++;
      }
      rects.push(sumRect(owners, masses, taken, x, y, w, h, own, at));
    }
    return rects;
  }

  const sparse = new Map<number, number>();
  const spot = (x: number, y: number): number => (y - minY) * cols + (x - minX);
  for (let i = 0; i < n; i++) sparse.set(spot(xs[i] as number, ys[i] as number), i);
  /** The cell at (x, y) if it is free, else -1. */
  const free = (x: number, y: number): number => {
    if (x < minX || x > maxX || y < minY || y > maxY) return -1;
    const i = sparse.get(spot(x, y)) ?? -1;
    return i >= 0 && taken[i] === 0 ? i : -1;
  };
  const rowFree = (x: number, y: number, w: number): boolean => {
    for (let i = 0; i < w; i++) if (free(x + i, y) < 0) return false;
    return true;
  };
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((p, q) => spot(xs[p] as number, ys[p] as number) - spot(xs[q] as number, ys[q] as number));
  for (let k = 0; k < n; k++) {
    const first = order[k] as number;
    if (taken[first] === 1) continue;
    const x = xs[first] as number;
    const y = ys[first] as number;
    let w = 1;
    while (free(x + w, y) >= 0) w++;
    let h = 1;
    while (rowFree(x, y + h, w)) h++;
    rects.push(sumRect(owners, masses, taken, x, y, w, h, own, free));
  }
  return rects;
}

/**
 * Takes the rectangle of `w` by `h` cells from (x, y), every one free, and sums it: column by column, each from its
 * lowest cell. `at` is the cell at a spot.
 */
function sumRect(owners: readonly string[], masses: ArrayLike<number>, taken: Uint8Array, x: number, y: number, w: number, h: number, own: number, at: (cx: number, cy: number) => number): CellRect {
  const cellOwners: string[] = [];
  let mass = 0;
  let sx = 0;
  let sy = 0;
  let turning = 0;
  for (let cx = x; cx < x + w; cx++) {
    for (let cy = y; cy < y + h; cy++) {
      const i = at(cx, cy);
      const m = masses[i] as number;
      taken[i] = 1;
      cellOwners.push(owners[i] as string);
      mass += m;
      sx += m * cx;
      sy += m * cy;
      // Second moment about the body's origin: the cell's own box, then the cell at its place.
      turning += m * (cx * cx + cy * cy + own);
    }
  }
  const comX = mass > 0 ? sx / mass : x + (w - 1) / 2;
  const comY = mass > 0 ? sy / mass : y + (h - 1) / 2;
  return { x, y, w, h, owners: cellOwners, mass, comX, comY, inertia: turning - mass * (comX * comX + comY * comY) };
}
