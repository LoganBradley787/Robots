import { CHUNK, type TerrainGrid } from './TerrainGrid';

/** A rectangle of same material cells, in cell coordinates of the grid. */
export interface CellRun {
  i: number;
  j: number;
  w: number;
  h: number;
  mat: number;
}

/**
 * Greedy rectangles over one chunk's solid cells : row by row from the bottom, each free cell
 * grows right while the material holds, then up while the whole row segment does. Same cells, same rectangles: the
 * walk is in index order. A full chunk of one material is one rectangle.
 */
export function meshChunk(g: TerrainGrid, chunk: number): CellRun[] {
  const ci = chunk % g.cw;
  const cj = (chunk - ci) / g.cw;
  const i0 = ci * CHUNK;
  const j0 = cj * CHUNK;
  const i1 = Math.min(g.w, i0 + CHUNK);
  const j1 = Math.min(g.h, j0 + CHUNK);
  return meshCells(i1 - i0, j1 - j0, (i, j) => g.mat[(j0 + j) * g.w + i0 + i] as number).map((r) => ({ ...r, i: r.i + i0, j: r.j + j0 }));
}

/** Greedy rectangles over a w by h block whose cell (i, j) holds `at(i, j)` (0 is air). */
export function meshCells(w: number, h: number, at: (i: number, j: number) => number): CellRun[] {
  const used = new Uint8Array(w * h);
  const out: CellRun[] = [];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (used[j * w + i]) continue;
      const m = at(i, j);
      if (m === 0) continue;
      let rw = 1;
      while (i + rw < w && !used[j * w + i + rw] && at(i + rw, j) === m) rw++;
      let rh = 1;
      grow: while (j + rh < h) {
        for (let k = 0; k < rw; k++) if (used[(j + rh) * w + i + k] || at(i + k, j + rh) !== m) break grow;
        rh++;
      }
      for (let dj = 0; dj < rh; dj++) for (let k = 0; k < rw; k++) used[(j + dj) * w + i + k] = 1;
      out.push({ i, j, w: rw, h: rh, mat: m });
    }
  }
  return out;
}
