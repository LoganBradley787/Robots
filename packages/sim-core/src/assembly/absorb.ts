import type { Blueprint, CoreControls, PlacedPart } from '../blueprint/types';
import { placeBlueprint } from '../blueprint/place';
import { rootPartId } from './assemble';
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

/** Combine: a guest a blueprint starts with docked (`Blueprint.docked`), once placed. */
export interface StartGuest {
  /** Its core's id in the combined blueprint, its name and scope. */
  core: string | undefined;
  name: string;
  scope: string;
}

/**
 * Combine: the blueprint with its `docked` guests placed at their sockets, each as a snap would place it (the plug on
 * the cell across the socket's clamp face, the socket's tag its scope), plus the faces of each to cut so it hangs on by
 * its plug, and who each guest is. Pure. An error names the entry and what is wrong.
 */
export function dockAll(bp: Blueprint, registry: PartRegistry): { ok: true; blueprint: Blueprint; guests: StartGuest[]; cuts: Map<string, Face[]> } | { ok: false; error: string } {
  let cur: Blueprint = { ...bp };
  delete cur.docked;
  const guests: StartGuest[] = [];
  const cuts = new Map<string, Face[]>();
  for (const [i, d] of (bp.docked ?? []).entries()) {
    const where = `docked[${i}]`;
    const isSocket = (p: PlacedPart): boolean => registry.has(p.part) && registry.get(p.part).behavior === 'dockSocket';
    const sockets = cur.parts.filter((p) => isSocket(p) && (p.id === d.socket || p.tags.includes(d.socket)));
    if (sockets.length !== 1) {
      const known = cur.parts.filter(isSocket).flatMap((p) => [p.id, ...p.tags]);
      return { ok: false, error: `${where}: socket '${d.socket}' must name exactly one dock socket (found ${sockets.length}; the sockets answer to ${known.join(', ') || 'nothing: the robot has no dock socket'})` };
    }
    const socket = sockets[0] as PlacedPart;
    const recipe = (bp.recipes ?? []).find((r) => r.name === d.recipe);
    if (!recipe) return { ok: false, error: `${where}: no recipe named '${d.recipe}' (the recipes are ${(bp.recipes ?? []).map((r) => r.name).join(', ') || 'none'})` };
    const sdef = registry.get(socket.part);
    const plugs = recipe.blueprint.parts.filter((p) => registry.has(p.part) && registry.get(p.part).behavior === 'dockPlug');
    if (plugs.length !== 1) return { ok: false, error: `${where}: recipe '${d.recipe}' must have exactly one dock plug (it has ${plugs.length})` };
    const plug = plugs[0] as PlacedPart;
    const pdef = registry.get(plug.part);
    if ((pdef.behaviorConfig?.key ?? 0) !== (sdef.behaviorConfig?.key ?? 0)) return { ok: false, error: `${where}: ${plug.part} does not fit ${socket.part} (another key)` };
    if (sdef.acts === undefined || pdef.acts === undefined) return { ok: false, error: `${where}: dock parts need acts` };
    const sFace = rotateFace(sdef.acts, socket.rot);
    const turn = dockTurn(sFace, rotateFace(pdef.acts, plug.rot));
    if (turn === undefined) return { ok: false, error: `${where}: the plug cannot face the socket` };
    const rootId = rootPartId(recipe.blueprint, registry);
    const root = recipe.blueprint.parts.find((p) => p.id === rootId);
    if (!root) return { ok: false, error: `${where}: recipe '${d.recipe}' has no parts` };
    const at = guestAnchor(socket, sFace, plug, root, turn);
    const tag = socket.tags.find((t) => t !== socket.id) ?? 'guest';
    const used = (sc: string): boolean => cur.parts.some((p) => p.id !== socket.id && p.tags.some((t) => t === sc || t.startsWith(`${sc}.`)));
    let scope = tag;
    for (let n = 2; used(scope); n++) scope = `${tag}${n}`;
    const before = new Set(cur.parts.map((p) => p.id));
    const result = placeBlueprint(cur, recipe.blueprint, at, registry, { rot: turn, scope });
    if (!result.ok) return { ok: false, error: `${where}: ${result.error}. Move the socket or change the guest.` };
    const added = result.blueprint.parts.filter((p) => !before.has(p.id));
    const newPlug = added[recipe.blueprint.parts.indexOf(plug)] as PlacedPart;
    for (const [id, faces] of seamCuts(cur.parts, added, newPlug.id, registry)) cuts.set(id, faces);
    const coreAt = recipe.blueprint.parts.indexOf(root);
    const core = registry.get(root.part).role === 'core' ? added[coreAt]?.id : undefined;
    guests.push({ core, name: recipe.blueprint.name, scope });
    cur = result.blueprint;
  }
  return { ok: true, blueprint: cur, guests, cuts };
}
