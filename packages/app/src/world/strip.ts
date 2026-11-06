import { rotateCell, type Rotation } from '@robots/sim-core';

type Cell = { x: number; y: number };

/**
 * Strip (Logan, 2026-11-05: to watch the repair robots rebuild): a click or a drag over a robot takes the parts under
 * the cursor off it, never its core. The screen finds the parts; the world only takes their ids (`World.stripParts`),
 * so a replay strips the same ones. Here: which part is under a point, and the points a drag passed over.
 */

/** What finding a part needs of one: where its cells are in its body's frame. */
export interface StripPart {
  id: string;
  group: number;
  localX: number;
  localY: number;
  rot: Rotation;
  footprint?: readonly Cell[];
  def: { footprint: readonly Cell[]; role?: string };
}

/** Each body's cells, by "x,y" in that body's frame (cell centers are whole meters), to the part on it. */
export type CellMap = Map<string, string>[];

/** The cell map of a robot's parts, cores left out (a core is never stripped). */
export function stripCells(parts: Iterable<StripPart>): CellMap {
  const map: CellMap = [];
  for (const p of parts) {
    if (p.def.role === 'core') continue;
    const cells = (map[p.group] ??= new Map());
    for (const fc of p.footprint ?? p.def.footprint) {
      const c = rotateCell(fc, p.rot);
      cells.set(`${Math.round(p.localX + c.x)},${Math.round(p.localY + c.y)}`, p.id);
    }
  }
  return map;
}

/** The part on the cell under a point in body `group`'s frame, if any. */
export function partOnCell(map: CellMap, group: number, lx: number, ly: number): string | undefined {
  return map[group]?.get(`${Math.round(lx)},${Math.round(ly)}`);
}

/** A body's pose: where its frame's origin is in the world, and its angle. */
export interface BodyPose {
  x: number;
  y: number;
  angle: number;
}

/** The part under a world point on any of a robot's bodies (`poses[i]` is group i's), the first body first. */
export function partAtPoint(map: CellMap, poses: readonly (BodyPose | undefined)[], x: number, y: number): string | undefined {
  for (let g = 0; g < poses.length; g++) {
    const s = poses[g];
    if (!s) continue;
    const c = Math.cos(s.angle);
    const n = Math.sin(s.angle);
    const dx = x - s.x;
    const dy = y - s.y;
    const id = partOnCell(map, g, c * dx + n * dy, -n * dx + c * dy);
    if (id !== undefined) return id;
  }
  return undefined;
}

/**
 * Points from `a` to `b` no more than `step` apart, `b` included and `a` not (it was looked at already): a fast drag
 * moves many cells between two pointer events, and every cell it crossed goes.
 */
export function pointsAlong(a: { x: number; y: number }, b: { x: number; y: number }, step: number): { x: number; y: number }[] {
  const n = Math.min(1000, Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step)));
  const out: { x: number; y: number }[] = [];
  for (let i = 1; i <= n; i++) out.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
  return out;
}
