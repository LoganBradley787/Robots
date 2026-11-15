import { isCore, rootPartId } from '../assembly/assemble';
import { rotateCell } from '../parts/faces';
import type { PartRegistry } from '../parts/registry';
import type { Rotation } from '../parts/types';
import { partId } from './expand';
import { mirrorProblem, mirrorRotation, rootFlipAxis } from './mirror';
import { footprintOf, mirroredShift } from '../parts/footprint';
import { toFileJson } from './serialize';
import { validateBlueprint } from './validate';
import type { Binding, Blueprint } from './types';

export interface Orientation {
  /** Left to right, across the middle of the root part's cells, before turning. */
  flip?: boolean;
  /** Counterclockwise, around the root part's cell. */
  rot?: Rotation;
}

/**
 * The whole blueprint flipped and turned around its root part (the primary core, or the first part), for deploying a
 * robot facing the other way (M8). The root keeps its cells (lying on its side, its origin's column), so the robot
 * lands where the ghost shows it, and flipping twice gives the same blueprint back. Parts get the
 * ids of their new cells, and everything that named a part by id follows (binding targets, `primaryCore`,
 * `corePriority`, each core's controls). Tags and scripts stay as they are, as with `mirrorBlueprint`: a script that
 * steers by its parts' positions and its heading works turned; one with hard-coded left and right may not.
 */
export function orientBlueprint(bp: Blueprint, o: Orientation, registry: PartRegistry): Blueprint {
  const rot: Rotation = o.rot ?? 0;
  if (!o.flip && rot === 0) return bp;
  const problem = o.flip ? mirrorProblem(bp, registry) : undefined;
  if (problem) throw new Error(problem);
  const rootId = rootPartId(bp, registry);
  const root = bp.parts.find((p) => p.id === rootId);
  if (!root) return bp;
  // The flip is across the column the root's own cells are symmetric about, so it lands on them (review E5).
  const axis = rootFlipAxis(root, registry);
  const newId = new Map<string, string>();
  const parts = bp.parts.map((p) => {
    let dx = p.x - root.x;
    let dy = p.y - root.y;
    let r = p.rot;
    if (o.flip) {
      dx = axis - dx;
      r = mirrorRotation(r);
      // A multi-cell part symmetric about a column other than its origin's moves its origin (M12).
      const shift = registry.has(p.part) ? mirroredShift(footprintOf(registry.get(p.part), p.size), r) : { x: 0, y: 0 };
      dx += shift.x;
      dy += shift.y;
    }
    const d = rotateCell({ x: dx, y: dy }, rot);
    const x = root.x + d.x;
    const y = root.y + d.y;
    const id = partId(p.part, x, y);
    newId.set(p.id, id);
    const explicit = p.tags.filter((t) => t !== p.id);
    // A fabricator flipped fills its hollow from the other side, so what it builds lands mirrored too.
    const mirrored = o.flip && registry.has(p.part) && registry.get(p.part).fabricate ? p.mirrored !== true : p.mirrored === true;
    return { id, part: p.part, x, y, rot: ((r + rot) % 360) as Rotation, tags: [...explicit, id], ...(p.auto === false ? { auto: false as const } : {}), ...(p.armed === true ? { armed: true as const } : {}), ...(p.makes !== undefined ? { makes: p.makes } : {}), ...(p.size !== undefined ? { size: p.size } : {}), ...(mirrored ? { mirrored: true as const } : {}) };
  });
  const rename = (id: string): string => newId.get(id) ?? id;
  const renameBindings = (bs: readonly Binding[]): Binding[] => bs.map((b) => (b.target !== undefined && newId.has(b.target) ? { ...b, target: rename(b.target) } : b));
  const out: Blueprint = { ...bp, parts, bindings: renameBindings(bp.bindings) };
  // Turning changes which core comes first in reading order: name the pilot so it stays the pilot.
  if (bp.primaryCore !== undefined) out.primaryCore = rename(bp.primaryCore);
  else if (bp.parts.filter((p) => registry.has(p.part) && isCore(p, registry)).length > 1) out.primaryCore = rename(root.id);
  if (bp.corePriority !== undefined) out.corePriority = bp.corePriority.map(rename);
  if (bp.cores !== undefined) out.cores = bp.cores.map((c) => ({ ...c, core: rename(c.core), bindings: renameBindings(c.bindings) }));
  // A bay flips, so what it builds must: turning needs nothing, a recipe is placed turned with its bay. A flipped bay
  // also fills its hollow from the bottom right (`mirrored`), so a recipe narrower than it lands mirrored, not a cell over.
  if (o.flip && bp.recipes !== undefined) out.recipes = bp.recipes.map((r) => ({ ...r, blueprint: orientBlueprint(r.blueprint, { flip: true }, registry) }));
  // So do its modules, around their anchors: a robot deployed facing the other way makes them facing that way too.
  if (o.flip && bp.modules !== undefined) out.modules = bp.modules.map((m) => ({ ...m, blueprint: orientBlueprint(m.blueprint, { flip: true }, registry) }));
  return out;
}

/**
 * `orientBlueprint` on a raw blueprint (a file's JSON with its scripts inline, as deploys and replays pass them),
 * returning raw JSON again, so the spawn log records the robot as it was deployed. An invalid blueprint is returned
 * unchanged, so spawning it reports its own errors.
 *
 * The parts keep the order they were built in (the parts form, never a grid read again left to right), so a robot's
 * parts are in the same order whichever way it faces: what its scripts walk (`parts`, `own()`, `lost()`), what the
 * world walks, and what a scan of it lists (Logan, 2026-11-06). Read back from a grid, a flipped robot's rows ran
 * right to left, and a pilot that took its bays and turrets in list order fought differently from each seat.
 */
export function orientRaw(raw: unknown, o: Orientation, registry: PartRegistry): unknown {
  if (!o.flip && (o.rot ?? 0) === 0) return raw;
  const v = validateBlueprint(raw, registry);
  if (!v.ok || !v.blueprint) return raw;
  return toFileJson(orientBlueprint(v.blueprint, o, registry), registry, { inlineScripts: true, keepOrder: true });
}
