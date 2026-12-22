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
 * guest port's clamp against the host port's, which guest faces touch the host and are cut, and the guest's own blueprint back
 * from the host's when its piece comes off.
 */

/** The turn that makes the guest port's clamp face point against the host port's, or undefined when none does. */
export function dockTurn(hostFace: Face, portFace: Face): Rotation | undefined {
  const want = opposite(hostFace);
  for (const r of [0, 90, 180, 270] as Rotation[]) if (rotateFace(portFace, r) === want) return r;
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

/**
 * The seam: every face of a placed guest part that touches a host part, except the guest port's clamp face on the
 * host port. Returned per guest part id, to be cut, so the guest hangs on by its port alone.
 */
export function seamCuts(hostParts: readonly PlacedPart[], guestParts: readonly PlacedPart[], portId: string, registry: PartRegistry): Map<string, Face[]> {
  const host = new Set<string>();
  for (const p of hostParts) for (const { cell } of partCells(p, registry)) host.add(`${cell.x},${cell.y}`);
  const out = new Map<string, Face[]>();
  for (const p of guestParts) {
    const portFace = p.id === portId && registry.get(p.part).acts !== undefined ? rotateFace(registry.get(p.part).acts as Face, p.rot) : undefined;
    for (const { cell, faces } of partCells(p, registry)) {
      for (const f of faces) {
        if (f === portFace) continue;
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

/** Where the guest's root must land so its port sits on the cell across the host port's clamp face. */
export function guestAnchor(hostPort: { x: number; y: number }, hostFace: Face, port: { x: number; y: number }, root: { x: number; y: number }, turn: Rotation): { x: number; y: number } {
  const d = faceDir(hostFace);
  const off = rotateCell({ x: port.x - root.x, y: port.y - root.y }, turn);
  return { x: hostPort.x + d.x - off.x, y: hostPort.y + d.y - off.y };
}

/** Combine: a guest a blueprint starts with docked (`Blueprint.docked`), once placed. */
export interface StartGuest {
  /** Its core's id in the combined blueprint, its name and scope. */
  core: string | undefined;
  name: string;
  scope: string;
  /** Its recipe's own `remote` and `limbsPass`, for when it wakes as itself. */
  remote?: true;
  limbsPass?: true;
}

/**
 * Combine: the blueprint with its `docked` guests placed at their ports, each as a snap would place it (the guest's
 * port on the cell across the host port's clamp face, the host port's tag its scope), plus the faces of each to cut so
 * it hangs on by its port, and who each guest is. Pure. An error names the entry and what is wrong.
 */
export function dockAll(bp: Blueprint, registry: PartRegistry): { ok: true; blueprint: Blueprint; guests: StartGuest[]; cuts: Map<string, Face[]> } | { ok: false; error: string } {
  let cur: Blueprint = { ...bp };
  delete cur.docked;
  const guests: StartGuest[] = [];
  const cuts = new Map<string, Face[]>();
  const isPort = (p: PlacedPart): boolean => registry.has(p.part) && registry.get(p.part).behavior === 'dockPort';
  for (const [i, d] of (bp.docked ?? []).entries()) {
    const where = `docked[${i}]`;
    const ports = cur.parts.filter((p) => isPort(p) && (p.id === d.port || p.tags.includes(d.port)));
    if (ports.length !== 1) {
      const known = cur.parts.filter(isPort).flatMap((p) => [p.id, ...p.tags]);
      return { ok: false, error: `${where}: port '${d.port}' must name exactly one dock port of this robot (found ${ports.length}; its ports answer to ${known.join(', ') || 'nothing: the robot has no dock port'})` };
    }
    const hostPort = ports[0] as PlacedPart;
    const recipe = (bp.recipes ?? []).find((r) => r.name === d.recipe);
    if (!recipe) return { ok: false, error: `${where}: no recipe named '${d.recipe}' (the recipes are ${(bp.recipes ?? []).map((r) => r.name).join(', ') || 'none'})` };
    const theirs = recipe.blueprint.parts.filter((p) => isPort(p) && (d.at === undefined || p.id === d.at || p.tags.includes(d.at)));
    if (theirs.length !== 1) {
      const known = recipe.blueprint.parts.filter(isPort).flatMap((p) => [p.id, ...p.tags]);
      return {
        ok: false,
        error:
          d.at === undefined
            ? `${where}: recipe '${d.recipe}' has ${theirs.length} dock ports; say which docks with "at" (its ports answer to ${known.join(', ') || 'nothing'})`
            : `${where}: "at" '${d.at}' must name exactly one dock port of recipe '${d.recipe}' (found ${theirs.length}; its ports answer to ${known.join(', ') || 'nothing'})`,
      };
    }
    const guestPort = theirs[0] as PlacedPart;
    const hdef = registry.get(hostPort.part);
    const gdef = registry.get(guestPort.part);
    if (hdef.acts === undefined || gdef.acts === undefined) return { ok: false, error: `${where}: dock ports need acts` };
    const hFace = rotateFace(hdef.acts, hostPort.rot);
    const turn = dockTurn(hFace, rotateFace(gdef.acts, guestPort.rot));
    if (turn === undefined) return { ok: false, error: `${where}: the guest's port cannot face the host's` };
    const rootId = rootPartId(recipe.blueprint, registry);
    const root = recipe.blueprint.parts.find((p) => p.id === rootId);
    if (!root) return { ok: false, error: `${where}: recipe '${d.recipe}' has no parts` };
    const at = guestAnchor(hostPort, hFace, guestPort, root, turn);
    const tag = hostPort.tags.find((t) => t !== hostPort.id) ?? 'guest';
    const used = (sc: string): boolean => cur.parts.some((p) => p.id !== hostPort.id && p.tags.some((t) => t === sc || t.startsWith(`${sc}.`)));
    let scope = tag;
    for (let n = 2; used(scope); n++) scope = `${tag}${n}`;
    const before = new Set(cur.parts.map((p) => p.id));
    const result = placeBlueprint(cur, recipe.blueprint, at, registry, { rot: turn, scope });
    if (!result.ok) return { ok: false, error: `${where}: ${result.error}. Move the port or change the guest.` };
    const added = result.blueprint.parts.filter((p) => !before.has(p.id));
    const newPort = added[recipe.blueprint.parts.indexOf(guestPort)] as PlacedPart;
    for (const [id, faces] of seamCuts(cur.parts, added, newPort.id, registry)) cuts.set(id, faces);
    const coreAt = recipe.blueprint.parts.indexOf(root);
    const core = registry.get(root.part).role === 'core' ? added[coreAt]?.id : undefined;
    guests.push({ core, name: recipe.blueprint.name, scope, ...(recipe.blueprint.remote === true ? { remote: true as const } : {}), ...(recipe.blueprint.limbsPass === true ? { limbsPass: true as const } : {}) });
    cur = result.blueprint;
  }
  return { ok: true, blueprint: cur, guests, cuts };
}
