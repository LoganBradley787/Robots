import type { Rotation } from '../parts/types';
import type { PartRegistry } from '../parts/registry';
import { footprintOf, mirrorable, mirroredShift } from '../parts/footprint';
import { partId } from './expand';
import { rotateCell } from '../parts/faces';
import type { Binding, Blueprint, PlacedPart } from './types';

/**
 * Mirroring across a vertical axis. The axis is stored in half cells so it can sit on a column center (even) or a
 * cell boundary (odd). Every v1 part is symmetric about its own vertical axis at rotation 0, so a mirrored part only
 * needs its rotation reflected: left-facing becomes right-facing. Asymmetric or multi-cell parts would need a
 * mirrored footprint; none exist yet.
 */
export function mirrorRotation(rot: Rotation): Rotation {
  return ((360 - rot) % 360) as Rotation;
}

/**
 * Why the blueprint cannot be mirrored, or undefined when it can (M12): a part whose footprint is not symmetric about
 * its own column has no mirrored twin among the parts (`mirrorable`).
 */
export function mirrorProblem(bp: Pick<Blueprint, 'parts'>, registry: PartRegistry): string | undefined {
  const bad = bp.parts.find((p) => registry.has(p.part) && !mirrorable(registry.get(p.part), footprintOf(registry.get(p.part), p.size)));
  return bad ? `${bad.id} (${bad.part}) cannot be mirrored: its footprint is not symmetric about any column (a mirrored copy would be a different part)` : undefined;
}

/**
 * The column a blueprint is flipped across to keep its root part on its own cells (review E5), in half cells from the
 * root's origin: its origin's column (0) for a one-cell root, half a cell off (1) for a cannon two cells wide. Across
 * its origin's column such a root would land a cell to the side. `orientBlueprint` and `placeBlueprint` both use it.
 */
export function rootFlipAxis(root: Pick<PlacedPart, 'part' | 'rot' | 'size'>, registry: PartRegistry): number {
  const xs = registry.has(root.part) ? footprintOf(registry.get(root.part), root.size).map((c) => c.x) : [0];
  return rotateCell({ x: Math.min(...xs) + Math.max(...xs), y: 0 }, root.rot).x + 0;
}

export function mirrorX(x: number, axisHalfCells: number): number {
  return axisHalfCells - x;
}

/**
 * The whole blueprint flipped across `axisHalfCells`. Parts get the ids of their new cells, and everything that named
 * a part by id (binding targets, `primaryCore`, `corePriority`, each core's controls) follows it. Tags and scripts are
 * kept as they are: a script that steers left or right still does, so it may need its signs flipped.
 */
export function mirrorBlueprint(bp: Blueprint, axisHalfCells: number, registry: PartRegistry): Blueprint {
  const newId = new Map<string, string>();
  const parts = bp.parts.map((p) => {
    const rot = mirrorRotation(p.rot);
    // A multi-cell part symmetric about a column other than its origin's moves its origin (M12).
    const shift = registry.has(p.part) ? mirroredShift(footprintOf(registry.get(p.part), p.size), rot) : { x: 0, y: 0 };
    const x = mirrorX(p.x, axisHalfCells) + shift.x;
    const y = p.y + shift.y;
    const id = partId(p.part, x, y);
    newId.set(p.id, id);
    const explicit = p.tags.filter((t) => t !== p.id);
    return { id, part: p.part, x, y, rot, tags: [...explicit, id], ...(p.auto === false ? { auto: false as const } : {}), ...(p.armed === true ? { armed: true as const } : {}), ...(p.makes !== undefined ? { makes: p.makes } : {}), ...(p.size !== undefined ? { size: p.size } : {}), ...(p.mirrored === true ? { mirrored: true as const } : {}) };
  });
  const rename = (id: string): string => newId.get(id) ?? id;
  const renameBindings = (bs: readonly Binding[]): Binding[] => bs.map((b) => (b.target !== undefined && newId.has(b.target) ? { ...b, target: rename(b.target) } : b));
  const out: Blueprint = { ...bp, parts, bindings: renameBindings(bp.bindings) };
  if (bp.primaryCore !== undefined) out.primaryCore = rename(bp.primaryCore);
  if (bp.corePriority !== undefined) out.corePriority = bp.corePriority.map(rename);
  if (bp.cores !== undefined) out.cores = bp.cores.map((c) => ({ ...c, core: rename(c.core), bindings: renameBindings(c.bindings) }));
  return out;
}
