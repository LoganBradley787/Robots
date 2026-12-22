import type { TerrainGrid } from './TerrainGrid';

/**
 * Walks the grid cells the segment from (ax, ay) to (bx, by) passes through, in order (Amanatides and Woo), calling
 * `visit` with each cell index inside the grid and the distance along the segment where the walk entered it. Stops
 * when `visit` returns true, and returns that cell's index, or -1 when it never did. Plain arithmetic only.
 */
export function walkCells(g: TerrainGrid, ax: number, ay: number, bx: number, by: number, visit: (k: number, t: number) => boolean): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.sqrt(dx * dx + dy * dy);
  // Into grid space.
  const px = ax - g.x0;
  const py = ay - g.y0;
  const qx = bx - g.x0;
  const qy = by - g.y0;
  // Clip to the grid's box, so a long ray from outside starts at its edge.
  let t0 = 0;
  let t1 = 1;
  const clip = (p: number, d: number, lo: number, hi: number): boolean => {
    if (Math.abs(d) < 1e-12) return p >= lo && p <= hi;
    let ta = (lo - p) / d;
    let tb = (hi - p) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    return t0 <= t1;
  };
  if (!clip(px, qx - px, 0, g.w) || !clip(py, qy - py, 0, g.h)) return -1;
  const sx = px + (qx - px) * t0;
  const sy = py + (qy - py) * t0;
  let i = Math.min(g.w - 1, Math.max(0, Math.floor(sx)));
  let j = Math.min(g.h - 1, Math.max(0, Math.floor(sy)));
  const ex = px + (qx - px) * t1;
  const ey = py + (qy - py) * t1;
  const ie = Math.min(g.w - 1, Math.max(0, Math.floor(ex)));
  const je = Math.min(g.h - 1, Math.max(0, Math.floor(ey)));
  const stepI = dx > 0 ? 1 : -1;
  const stepJ = dy > 0 ? 1 : -1;
  const tdx = Math.abs(dx) < 1e-12 ? Infinity : 1 / Math.abs(dx);
  const tdy = Math.abs(dy) < 1e-12 ? Infinity : 1 / Math.abs(dy);
  let tmx = Math.abs(dx) < 1e-12 ? Infinity : (dx > 0 ? i + 1 - px : px - i) / Math.abs(dx);
  let tmy = Math.abs(dy) < 1e-12 ? Infinity : (dy > 0 ? j + 1 - py : py - j) / Math.abs(dy);
  let t = t0;
  // Bounded: a segment crosses at most w + h cells.
  for (let n = 0; n < g.w + g.h + 2; n++) {
    if (visit(j * g.w + i, t * len)) return j * g.w + i;
    if (i === ie && j === je) break;
    if (tmx < tmy) {
      t = tmx;
      tmx += tdx;
      i += stepI;
    } else {
      t = tmy;
      tmy += tdy;
      j += stepJ;
    }
    if (i < 0 || j < 0 || i >= g.w || j >= g.h || t > t1) break;
  }
  return -1;
}

/** Whether any solid cell lies on the segment, skipping `margin` meters at each end. */
export function gridBlocks(g: TerrainGrid, ax: number, ay: number, bx: number, by: number, margin = 0): boolean {
  const len = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
  return walkCells(g, ax, ay, bx, by, (k, t) => g.mat[k] !== 0 && t >= margin && t <= len - margin) >= 0;
}

/**
 * How many separate runs of solid cells the segment crosses (a blast's cover: each run halves the damage, as each
 * terrain box did), skipping `margin` meters at each end so a blast going off on the ground is not covered by the
 * ground it sits on.
 */
export function gridRuns(g: TerrainGrid, ax: number, ay: number, bx: number, by: number, margin = 0.6): number {
  const len = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
  let runs = 0;
  let inRun = false;
  walkCells(g, ax, ay, bx, by, (k, t) => {
    const solid = g.mat[k] !== 0 && t >= margin && t <= len - margin;
    if (solid && !inRun) runs++;
    inRun = solid;
    return false;
  });
  return runs;
}

/** The first solid cell along a ray and the distance to where it enters it, or undefined within `length`. */
export function gridCast(g: TerrainGrid, x: number, y: number, dx: number, dy: number, length: number): { k: number; distance: number } | undefined {
  let at = 0;
  const k = walkCells(g, x, y, x + dx * length, y + dy * length, (c, t) => {
    at = t;
    return g.mat[c] !== 0;
  });
  return k < 0 ? undefined : { k, distance: at };
}
