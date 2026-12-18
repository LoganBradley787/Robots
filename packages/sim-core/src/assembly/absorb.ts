import type { Blueprint, CoreControls, PlacedPart } from '../blueprint/types';
import type { PartInstance, Robot } from '../world/Robot';
import { rotateFace, opposite, faceDir, rotateCell } from '../parts/faces';
import type { Face, Rotation } from '../parts/types';
import { partCells } from './assemble';
import type { PartRegistry } from '../parts/registry';

/**
 * Combine helpers, pure: what a live robot is as a blueprint of its own (to place it into a host), the turn that puts a
 * plug's clamp against a socket's, which guest faces touch the host and are cut, and the guest's own blueprint back
 * from the host's when its piece comes off.
 */

/** The turn that makes the plug's clamp face point against the socket's, or undefined when none does. */
export function dockTurn(socketFace: Face, plugFace: Face): Rotation | undefined {
  const want = opposite(socketFace);
  for (const r of [0, 90, 180, 270] as Rotation[]) if (rotateFace(plugFace, r) === want) return r;
  return undefined;
}

/**
 * The robot as a blueprint of its own: its live parts, its controls. A robot that is its blueprint's own pilot keeps its
 * top-level controls; a woken piece (a fab copy's missile) takes its core's.
 */
export function ownBlueprint(robot: Robot): Blueprint {
  const bp = robot.blueprint;
  const parts = bp.parts.filter((p) => robot.parts.has(p.id));
  if (!robot.woke || robot.primaryCoreId === undefined) {
    const out: Blueprint = { ...bp, parts };
    if (robot.primaryCoreId !== undefined) out.primaryCore = robot.primaryCoreId;
    return out;
  }
  return unscoped(bp, parts, robot.primaryCoreId, robot.scope, robot.name);
}

/** A piece's blueprint of its own from its host's: the piece's parts with the scope taken off their tags, its core's controls on top. */
export function unscoped(bp: Blueprint, parts: readonly PlacedPart[], coreId: string, scope: string | undefined, name: string): Blueprint {
  const entry = bp.cores?.find((c) => c.core === coreId);
  const strip = (t: string): string | undefined => (scope === undefined ? t : t === scope ? undefined : t.startsWith(`${scope}.`) ? t.slice(scope.length + 1) : t);
  const ids = new Set(parts.map((p) => p.id));
  const out: Blueprint = {
    ...bp,
    name,
    parts: parts.map((p) => ({ ...p, tags: p.tags.map(strip).filter((t): t is string => t !== undefined) })),
    bindings: entry?.bindings ?? [],
    scripts: entry?.scripts ?? [],
    primaryCore: coreId,
  };
  delete out.corePriority;
  delete out.autoControls;
  if (entry?.autoControls === false) out.autoControls = false;
  const nested: CoreControls[] = [];
  for (const c of bp.cores ?? []) {
    if (c.core === coreId || !ids.has(c.core)) continue;
    const s = c.scope === undefined ? undefined : strip(c.scope);
    nested.push(s === undefined ? { ...c } : { ...c, scope: s });
  }
  if (nested.length > 0) out.cores = nested;
  else delete out.cores;
  return out;
}

/** Takes the scope off a part instance's tags (a woken guest's own names back). */
export function unscopeTags(part: PartInstance, scope: string): void {
  part.tags = part.tags.flatMap((t) => (t === scope ? [] : t.startsWith(`${scope}.`) ? [t.slice(scope.length + 1)] : [t]));
}

/** Moves a guest's part into its place in the host: its new id, cell, turn and tags; its cut faces turned with it. */
export function movePart(part: PartInstance, placed: PlacedPart, turn: Rotation): PartInstance {
  const w = part as { -readonly [K in keyof PartInstance]: PartInstance[K] };
  w.id = placed.id;
  w.x = placed.x;
  w.y = placed.y;
  w.rot = placed.rot;
  w.tags = [...placed.tags];
  if (part.cut !== undefined && part.cut.length > 0) w.cut = part.cut.map((f) => rotateFace(f, turn));
  return part;
}

/** Fields of a part instance that move with it into its new robot: everything but where it is and what names it. */
const PLACE_FIELDS = new Set(['id', 'def', 'x', 'y', 'rot', 'tags', 'footprint', 'holder', 'group', 'localX', 'localY', 'cut', 'sight']);

/** Copies a guest part's state (health, stores, cooldowns, inbox) onto its new instance in the host, its cut faces turned. */
export function carryState(from: PartInstance, to: PartInstance, turn: Rotation): void {
  for (const [k, v] of Object.entries(from)) if (!PLACE_FIELDS.has(k)) (to as unknown as Record<string, unknown>)[k] = v;
  if (from.cut !== undefined && from.cut.length > 0) to.cut = from.cut.map((f) => rotateFace(f, turn));
}

/**
 * The seam: every face of a placed guest part that touches a host part, except the plug's clamp face on the socket.
 * Returned per guest part id, to be cut, so the guest hangs on by its plug alone.
 */
export function seamCuts(hostParts: readonly PlacedPart[], guestParts: readonly PlacedPart[], plugId: string, registry: PartRegistry): Map<string, Face[]> {
  const host = new Set<string>();
  for (const p of hostParts) for (const { cell } of partCells(p, registry)) host.add(`${cell.x},${cell.y}`);
  const out = new Map<string, Face[]>();
  for (const p of guestParts) {
    const plugFace = p.id === plugId && registry.get(p.part).acts !== undefined ? rotateFace(registry.get(p.part).acts as Face, p.rot) : undefined;
    for (const { cell, faces } of partCells(p, registry)) {
      for (const f of faces) {
        if (f === plugFace) continue;
        const d = faceDir(f);
        if (!host.has(`${cell.x + d.x},${cell.y + d.y}`)) continue;
        const list = out.get(p.id) ?? [];
        if (!list.includes(f)) list.push(f);
        out.set(p.id, list);
      }
    }
  }
  return out;
}

/** Where the guest's root must land so its plug sits on the cell across the socket's clamp face. */
export function guestAnchor(socket: { x: number; y: number }, socketFace: Face, plug: { x: number; y: number }, root: { x: number; y: number }, turn: Rotation): { x: number; y: number } {
  const d = faceDir(socketFace);
  const off = rotateCell({ x: plug.x - root.x, y: plug.y - root.y }, turn);
  return { x: socket.x + d.x - off.x, y: socket.y + d.y - off.y };
}
