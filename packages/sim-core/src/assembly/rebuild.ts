import type { Blueprint } from '../blueprint/types';
import type { BodyId, PhysicsWorld } from '../physics/PhysicsWorld';
import type { BodyGroup, PartInstance, Robot } from '../world/Robot';
import { assembleParts, assemblyOfChunk, type AssemblyLinks } from './assemble';
import { faceDir, opposite, rotateCell, rotateFace } from '../parts/faces';
import type { Face } from '../parts/types';
import { buildBodies, type BuildGroup, type GroupPose } from './build';
import { cos, sin } from '../math/fdlibm';

/** A body's pose and motion; velocity is the center of mass's. */
export interface BodyMotion {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  w: number;
  comX: number;
  comY: number;
}

export interface RebuildHost {
  physics: PhysicsWorld;
  tick: number;
  /** A body's motion, counting a kick it was given since the last step (`PhysicsWorld.state`). */
  motion(body: BodyId): BodyMotion;
  /** Gives a new body its velocity: outright, or for a multibody link as a kick before the next step. */
  kick(body: BodyId, vx: number, vy: number, w: number): void;
  newRobotId(): number;
  /** Tests only: always work the pieces out from scratch, never from what the robot kept (`Kept`). Same result, slower. */
  full?: boolean;
  /** Counts rebuilds by how the pieces were found: `whole` from what the robot kept, `assembled` from scratch. Reporting only. */
  tally?: { whole: number; assembled: number };
}

/**
 * What a robot keeps from its last rebuild: how its parts hold together, by index into `ids`. With it the next
 * rebuild can tell that a robot which only lost parts is still one piece with the same bodies, without assembling it
 * again (a robot of thousands of parts under fire loses a part most ticks). Derived from the robot and its blueprint;
 * a robot without one is worked out in full.
 */
interface Kept {
  /** The robot's blueprint and bodies when this was made: either replaced by anything else means it is stale. */
  blueprint: Blueprint;
  bodies: BodyGroup[];
  /** Part ids in blueprint order, each part, and whether each is still there. */
  ids: string[];
  parts: PartInstance[];
  here: Uint8Array;
  left: number;
  links: AssemblyLinks;
  core: Uint8Array;
  /** Each part's cut faces (how many) and whether it was holding: a change in either changes the links. */
  cuts: Uint8Array;
  holding: Uint8Array;
  /** Each body group's parts, in the order of `Robot.groups`. */
  groups: number[][];
  /** Scratch for searches: a part is marked when it holds the current `stamp` or the one before. */
  mark: Int32Array;
  stamp: number;
  /**
   * Which part has each cell (`cellKey`), made the first time the robot gains parts (`grownWhole`): by a slot of its
   * own that outlasts the renumbering a gain brings, `slotAt` the index of the part in each slot (-1 for one lost
   * before), `slotOf` the slot of each index. It may still name parts since lost (`here` says), never a live part
   * wrongly.
   */
  cells?: Map<number, number>;
  slotAt?: Int32Array;
  slotOf?: Int32Array;
}

const kept = new WeakMap<Robot, Kept>();

/** One piece of a rebuilt robot: its parts (blueprint order), body groups, and root. */
interface Piece {
  ids: string[];
  groups: BuildGroup[];
  rootId: string;
  cores: number;
  /** Set when the piece was assembled: what its robot keeps. */
  keep?: Omit<Kept, 'bodies'>;
}

/**
 * Rebuilds a robot after it lost parts or faces (`03`, Cell removal pipeline). All its bodies are replaced from its
 * surviving parts, one piece per connected set. Every new body starts where its parts were, at its old body's
 * angle, moving with the old body's velocity field: `v + w x (c - p)` and `w` (`03`, Momentum transfer), given by
 * a kick. A wheel keeps its own spin.
 *
 * Returns the pieces, the robot itself first (it keeps its id), or [] when no part is left. The robot keeps the piece
 * with its active core, or else the largest piece. Every other piece is a new robot; one with exactly one core
 * wakes that core (`04`: a dormant core wakes when its sub-assembly splits off), unless that core is loose (a copy
 * whose bay was sold holding it: `PartInstance.loose`). The robot itself never wakes a
 * dormant core: shoot the pilot and the jet does not fly by its missiles (Q1).
 *
 * The pieces come from assembling its live parts (`assembleParts`), except for a robot that only lost parts and
 * provably stays as it was (`stillWhole`): its body groups are its old ones less the lost parts. Either way the same
 * bodies are made in the same order, so the two give the same world (`test/rebuild.test.ts` compares them).
 */
export function rebuildRobot(host: RebuildHost, robot: Robot): Robot[] {
  const { physics } = host;
  const all = robot.parts;
  // Everything about the old bodies, before any of them goes.
  const motions = new Map(robot.groups.map((g) => [g.index, host.motion(g.bodyId)]));
  for (const g of robot.groups) {
    physics.removeBody(g.bodyId);
  }
  if (all.size === 0) {
    robot.groups = [];
    robot.chunks = [];
    robot.version++;
    kept.delete(robot);
    return [];
  }

  const active = robot.primaryCoreId !== undefined && all.has(robot.primaryCoreId) ? robot.primaryCoreId : undefined;
  const before = host.full === true ? undefined : kept.get(robot);
  const whole = before === undefined ? undefined : stillWhole(robot, before, active);
  const pieces = whole !== undefined ? [whole] : assemblePieces(robot, active, host.full === true);
  if (host.tally) host.tally[whole !== undefined ? 'whole' : 'assembled']++;

  /** Where a part is now, from the body it was on. */
  const poseOf = (id: string): GroupPose | undefined => {
    const p = all.get(id);
    const m = p === undefined ? undefined : motions.get(p.group);
    if (p === undefined || m === undefined) return undefined;
    const c = cos(m.angle);
    const n = sin(m.angle);
    return { x: m.x + c * p.localX - n * p.localY, y: m.y + n * p.localX + c * p.localY, angle: m.angle };
  };

  const out: Robot[] = [];
  for (const piece of pieces) {
    const { ids, rootId } = piece;
    // A robot found whole keeps its map of parts: the lost ones are out of it already, and the rest are in order.
    const parts = whole !== undefined ? all : new Map<string, PartInstance>();
    if (whole === undefined) for (const id of ids) parts.set(id, all.get(id) as PartInstance);
    // Each new body's pose and the old body its origin part was on, read before the new bodies take the parts over.
    const poses = piece.groups.map((g) => poseOf(g.originId) as GroupPose);
    const from = piece.groups.map((g) => motions.get(all.get(g.originId)?.group ?? -1));
    const at = poseOf(rootId) as { x: number; y: number };
    const groups = buildBodies(physics, parts, piece, (g) => poses[g.index] as GroupPose, robot.blueprint.limbsPass === true);
    for (const g of groups) {
      const m = from[g.index];
      if (!m) continue;
      const mp = physics.massProperties(g.bodyId);
      host.kick(g.bodyId, m.vx - m.w * (mp.comY - m.comY), m.vy + m.w * (mp.comX - m.comX), m.w);
    }
    const chunk = { partIds: [...ids], groups: groups.map((g) => g.index), ...(piece.cores > 0 ? { coreId: rootId } : {}) };
    let made: Robot;
    if (out.length === 0) {
      robot.parts = parts;
      robot.groups = groups;
      robot.chunks = [chunk];
      robot.rootId = rootId;
      robot.version++;
      if (active === undefined) delete robot.primaryCoreId;
      made = robot;
    } else {
      made = {
        id: host.newRobotId(),
        name: robot.name,
        blueprint: robot.blueprint,
        spawnTick: host.tick,
        spawnX: at.x,
        spawnY: at.y,
        team: robot.team,
        parts,
        groups,
        chunks: [chunk],
        rootId,
        version: 0,
        brokeFrom: robot.id,
        ...(robot.firstCopy !== undefined ? { firstCopy: robot.firstCopy } : {}),
      };
      // A loose core (a copy whose bay was sold holding it) never wakes: its piece is parts that fall.
      if (piece.cores === 1 && all.get(rootId)?.loose !== true) {
        made.primaryCoreId = rootId;
        made.woke = true;
        const scope = robot.blueprint.cores?.find((c) => c.core === rootId)?.scope;
        if (scope !== undefined) made.scope = scope;
      }
    }
    if (whole !== undefined && before !== undefined) before.bodies = groups;
    else if (piece.keep !== undefined) kept.set(made, { ...piece.keep, bodies: groups });
    else kept.delete(made);
    out.push(made);
  }
  return out;
}

/**
 * The pieces of a robot worked out from scratch: its live parts assembled, the piece it keeps first. The parts are
 * taken as the robot holds them, which is blueprint order (`Robot.parts`).
 */
function assemblePieces(robot: Robot, active: string | undefined, full: boolean): Piece[] {
  const live = [...robot.parts.values()];
  const rootOf = (pieceParts: PartInstance[], isKept: boolean): { rootId: string; cores: number } => {
    let cores = 0;
    let firstCore: string | undefined;
    for (const p of pieceParts) {
      if (p.def.role !== 'core') continue;
      cores++;
      firstCore ??= p.id;
    }
    return { rootId: isKept && active !== undefined ? active : (firstCore ?? (pieceParts[0]?.id as string)), cores };
  };
  const pieceOf = (pieceParts: PartInstance[], root: { rootId: string; cores: number }, groups: BuildGroup[], links: AssemblyLinks | undefined): Piece => {
    const piece: Piece = { ids: pieceParts.map((p) => p.id), groups, ...root };
    if (links !== undefined) piece.keep = keepFor(robot.blueprint, pieceParts, links, groups.length);
    return piece;
  };

  // The usual rebuild leaves one piece: assembled as that piece (rooted at its own root), it needs no second pass.
  const liveRoot = rootOf(live, true);
  const first = assembleParts(live, liveRoot.rootId);
  if (first.chunks.length === 1) return [pieceOf(live, liveRoot, first.groups, first.links)];

  const members: number[][] = first.chunks.map(() => []);
  let keep = -1;
  live.forEach((p, i) => {
    const c = first.chunkOf[i] as number;
    (members[c] as number[]).push(i);
    if (p.id === active) keep = c;
  });
  if (keep < 0) keep = members.reduce((best, list, i) => (list.length > (members[best]?.length ?? 0) ? i : best), 0);
  const order = [keep, ...members.map((_, i) => i).filter((i) => i !== keep)];
  const scratch = new Int32Array(live.length);
  return order.map((c) => {
    const at = members[c] as number[];
    const pieceParts = at.map((i) => live[i] as PartInstance);
    const root = rootOf(pieceParts, c === keep);
    // Each piece out of the first pass, which has all its links; assembled on its own only when that cannot be told.
    const cut = full ? undefined : assemblyOfChunk(live, first, at, root.rootId, scratch);
    if (cut) return pieceOf(pieceParts, root, cut.groups, cut.links);
    const a = assembleParts(pieceParts, root.rootId);
    return pieceOf(pieceParts, root, a.groups, a.links);
  });
}

/** What a robot keeps of a piece just assembled (`Kept`, less its bodies). */
function keepFor(blueprint: Blueprint, pieceParts: readonly PartInstance[], links: AssemblyLinks, groupCount: number): Omit<Kept, 'bodies'> {
  const n = pieceParts.length;
  const core = new Uint8Array(n);
  const cuts = new Uint8Array(n);
  const holding = new Uint8Array(n);
  const groups: number[][] = [];
  for (let g = 0; g < groupCount; g++) groups.push([]);
  pieceParts.forEach((p, i) => {
    if (p.def.role === 'core') core[i] = 1;
    cuts[i] = p.cut?.length ?? 0;
    if (p.holding === true) holding[i] = 1;
    (groups[links.groupOf[i] as number] as number[]).push(i);
  });
  return { blueprint, ids: pieceParts.map((p) => p.id), parts: [...pieceParts], here: new Uint8Array(n).fill(1), left: n, links, core, cuts, holding, groups, mark: new Int32Array(n), stamp: 0 };
}

/**
 * The one piece of a robot that only lost and gained parts since it was last rebuilt and is provably as assembling it
 * would find it: still one piece, with its old body groups less the lost parts and with the gained ones. Undefined
 * when that is not certain, and then the robot is assembled in full. Updates `k` to the robot as it is now.
 *
 * It is certain when nothing else changed (no face cut, no bay taking or letting go), no lost part was at either end
 * of a joint, and in every body group the live parts next to the lost ones still reach each other through welds. The
 * groups are then the old ones (welds decide them, and no weld between live parts went), on the same joints, so the
 * robot hangs together as before. Their order can still change: groups go by their first part.
 *
 * Gained parts (repair landing them, `grownWhole`) keep it certain when each is no joint and holds nothing, and every
 * part it touches by faces that meet is one gained too or of one body group, never across a joint's mount face, the
 * gained parts touching each other touching that group: each such set of gained parts is welded into that group and
 * nothing else changes. Only then may the layout have changed too (a made part joins it).
 */
function stillWhole(robot: Robot, k: Kept, active: string | undefined): Piece | undefined {
  if (robot.groups !== k.bodies || robot.chunks.length !== 1) return undefined;
  const { ids, here, links } = k;
  const all = robot.parts;
  const lost: number[] = [];
  /** Parts there under their old ids but as other instances (made again): by index, with the instance now. */
  const remade: number[] = [];
  const remadeAs: PartInstance[] = [];
  const n = ids.length;
  // The robot's parts walked beside the kept ones: both go in blueprint order, so a part lost is passed over and one
  // gained comes between, without looking each part up by id. Out of step (never, but not proven) it looks each up.
  let c = 0;
  let inStep = true;
  for (const p of all.values()) {
    while (c < n) {
      if (here[c] === 0) {
        c++;
        continue;
      }
      if (ids[c] === p.id || all.has(ids[c] as string)) break;
      if (links.jointed[c] === 1) return undefined;
      lost.push(c);
      c++;
    }
    // Not the part kept next (still there): one gained, counted below.
    if (c >= n || ids[c] !== p.id) continue;
    if ((p.cut?.length ?? 0) !== k.cuts[c] || (p.holding === true ? 1 : 0) !== k.holding[c]) return undefined;
    if (p !== k.parts[c]) {
      remade.push(c);
      remadeAs.push(p);
    }
    c++;
  }
  for (; c < n; c++) {
    if (here[c] === 0) continue;
    if (all.has(ids[c] as string)) {
      inStep = false;
      break;
    }
    if (links.jointed[c] === 1) return undefined;
    lost.push(c);
  }
  if (!inStep) {
    lost.length = 0;
    remade.length = 0;
    remadeAs.length = 0;
    for (let i = 0; i < n; i++) {
      if (here[i] === 0) continue;
      const p = all.get(ids[i] as string);
      if (p === undefined) {
        if (links.jointed[i] === 1) return undefined;
        lost.push(i);
      } else if ((p.cut?.length ?? 0) !== k.cuts[i] || (p.holding === true ? 1 : 0) !== k.holding[i]) return undefined;
      else if (p !== k.parts[i]) {
        remade.push(i);
        remadeAs.push(p);
      }
    }
  }
  const gained = all.size - (k.left - lost.length);
  if (gained < 0 || (gained === 0 && robot.blueprint !== k.blueprint)) return undefined;
  for (const i of lost) here[i] = 0;
  k.left -= lost.length;
  /** Old groups whose parts changed (lost or made again): their colliders are made anew (`buildBodies`). */
  const changed = new Set<number>();
  for (let r = 0; r < remade.length; r++) {
    const i = remade[r] as number;
    k.parts[i] = remadeAs[r] as PartInstance;
    changed.add(links.groupOf[i] as number);
  }
  for (const i of lost) changed.add(links.groupOf[i] as number);

  // In each group that lost parts: the live parts next to the lost ones, then a search from one of them for the rest.
  const lostIn = new Map<number, number[]>();
  for (const i of lost) {
    const g = links.groupOf[i] as number;
    const list = lostIn.get(g);
    if (list) list.push(i);
    else lostIn.set(g, [i]);
  }
  for (const gone of lostIn.values()) {
    k.stamp += 2;
    const edge = k.stamp - 1;
    const reached = k.stamp;
    const queue: number[] = [];
    let unreached = 0;
    for (const i of gone) {
      for (const j of links.welds[i] as number[]) {
        if (here[j] === 0 || k.mark[j] === edge) continue;
        k.mark[j] = edge;
        unreached++;
        if (queue.length === 0) queue.push(j);
      }
    }
    if (queue.length === 0) return undefined;
    k.mark[queue[0] as number] = reached;
    unreached--;
    for (let head = 0; head < queue.length && unreached > 0; head++) {
      for (const j of links.welds[queue[head] as number] as number[]) {
        if (here[j] === 0 || k.mark[j] === reached) continue;
        if (k.mark[j] === edge) unreached--;
        k.mark[j] = reached;
        queue.push(j);
      }
    }
    if (unreached > 0) return undefined;
  }
  if (gained > 0) return grownWhole(robot, k, active, changed);

  // The piece: every live part, rooted as an assembled piece is (`assemblePieces`).
  const live: string[] = [];
  let cores = 0;
  let firstCore = -1;
  let firstLive = -1;
  let activeAt = -1;
  for (let i = 0; i < ids.length; i++) {
    if (here[i] === 0) continue;
    const id = ids[i] as string;
    live.push(id);
    if (firstLive < 0) firstLive = i;
    if (id === active) activeAt = i;
    if (k.core[i] === 0) continue;
    cores++;
    if (firstCore < 0) firstCore = i;
  }
  const rootAt = active !== undefined ? activeAt : firstCore >= 0 ? firstCore : firstLive;
  const rootId = active ?? (firstCore >= 0 ? (ids[firstCore] as string) : (live[0] as string));
  /** The root's group, by its old number: a group holds the root when it is this one. */
  const rootGroup = rootAt >= 0 ? (links.groupOf[rootAt] as number) : -1;

  // The old groups less the lost parts, in the order of their first parts.
  for (const g of lostIn.keys()) k.groups[g] = (k.groups[g] as number[]).filter((i) => here[i] === 1);
  const order = k.groups.map((_, g) => g).sort((a, b) => ((k.groups[a] as number[])[0] as number) - ((k.groups[b] as number[])[0] as number));
  const moved = order.some((g, at) => g !== at);
  const newIndex = new Map(order.map((g, at) => [g, at]));
  const groups: BuildGroup[] = order.map((old, index) => {
    const was = robot.groups[old] as BodyGroup;
    const members = k.groups[old] as number[];
    // A group as it was passes on its old `partIds`, and with them its colliders (`buildBodies`).
    const partIds = changed.has(old) ? members.map((i) => ids[i] as string) : was.partIds;
    // A jointed group's origin is its joint part, as in `assembleParts`.
    const g: BuildGroup = { index, partIds, originId: was.joint?.partId ?? (old === rootGroup ? rootId : (partIds[0] as string)) };
    if (changed.has(old)) {
      g.parts = members.map((i) => k.parts[i] as PartInstance);
      g.was = was.partIds;
    }
    if (was.joint) g.joint = { partId: was.joint.partId, parentGroup: newIndex.get(was.joint.parentGroup) as number };
    return g;
  });
  if (moved) {
    k.groups = order.map((old) => k.groups[old] as number[]);
    k.groups.forEach((members, g) => {
      for (const i of members) links.groupOf[i] = g;
    });
    for (const i of lost) links.groupOf[i] = -1;
  }
  return { ids: live, groups, rootId, cores };
}

/** A part's cells as `assembleParts` reads them: each cell's number (`cellKey`) and the faces it attaches through. */
interface PartCells {
  keys: number[];
  faces: (readonly Face[])[];
}

/** A cell's number. Told apart for every cell within `KEY_REACH` of the origin. */
const cellKey = (x: number, y: number): number => x * 65536 + y;
const KEY_REACH = 16384;

/** A part's cells and faces, by the rule `assembleParts` goes by: grips when holding, after its turn, less cut faces. */
function partCells(p: PartInstance): PartCells {
  const keys: number[] = [];
  const faces: (readonly Face[])[] = [];
  const gone = p.cut !== undefined && p.cut.length > 0 ? p.cut : undefined;
  for (const fc of p.footprint ?? p.def.footprint) {
    let f: readonly Face[] = p.holding === true && fc.grips ? [...fc.faces, ...fc.grips] : fc.faces;
    f = f.map((x) => rotateFace(x, p.rot));
    if (gone) f = f.filter((x) => !gone.includes(x));
    const off = rotateCell(fc, p.rot);
    keys.push(cellKey(p.x + off.x, p.y + off.y));
    faces.push(f);
  }
  return { keys, faces };
}

/** Whether a part is near enough the origin for its cells' numbers. */
const nearOrigin = (p: PartInstance): boolean => Math.abs(p.x) < KEY_REACH && Math.abs(p.y) < KEY_REACH;

/**
 * `stillWhole` for a robot that gained parts (repair landing them), the lost ones already checked and marked: the piece
 * with each set of gained parts welded into the one body group they touch, or undefined when that is not certain (see
 * `stillWhole`). Makes `k` anew for the robot as it is now, indexed in its parts' order (blueprint order).
 */
function grownWhole(robot: Robot, k: Kept, active: string | undefined, changed: ReadonlySet<number>): Piece | undefined {
  const { ids, here, links } = k;
  const all = robot.parts;
  const n = all.size;
  // The parts in order: the old ones (still in their old order) by their old index, the gained ones by -1.
  const list: PartInstance[] = [];
  const oldOf = new Int32Array(n);
  const newOf = new Int32Array(ids.length).fill(-1);
  const fresh: number[] = [];
  let c = 0;
  for (const p of all.values()) {
    while (c < ids.length && here[c] === 0) c++;
    const at = list.length;
    if (c < ids.length && ids[c] === p.id) {
      oldOf[at] = c;
      newOf[c] = at;
      c++;
    } else {
      oldOf[at] = -1;
      fresh.push(at);
    }
    list.push(p);
  }
  while (c < ids.length && here[c] === 0) c++;
  if (c < ids.length) return undefined;
  for (const a of fresh) {
    const p = list[a] as PartInstance;
    if (p.def.joint !== undefined || p.holding === true || !nearOrigin(p)) return undefined;
  }

  // Which part has each cell: kept with `k`, made the first time a robot gains parts. Old parts by old index.
  let cells = k.cells;
  let slotAt = k.slotAt;
  let slotOf = k.slotOf;
  if (cells === undefined || slotAt === undefined || slotOf === undefined) {
    cells = new Map();
    // The first slots are the old indices.
    slotAt = new Int32Array(ids.length);
    slotOf = new Int32Array(ids.length);
    for (let i = 0; i < ids.length; i++) {
      slotAt[i] = i;
      slotOf[i] = i;
    }
    for (let at = 0; at < n; at++) {
      const i = oldOf[at] as number;
      if (i < 0) continue;
      const p = list[at] as PartInstance;
      if (!nearOrigin(p)) return undefined;
      for (const key of partCells(p).keys) {
        if (cells.has(key)) return undefined;
        cells.set(key, i);
      }
    }
    k.cells = cells;
    k.slotAt = slotAt;
    k.slotOf = slotOf;
  }
  /** Gained part `f` has slot `base + f`. */
  const base = slotAt.length;
  const slots = slotAt;
  const map = cells;
  /** The part with a cell: an old index, -2 - its place in `fresh` for a gained part, or -1 for none. */
  const whoAt = (key: number): number => {
    const slot = map.get(key);
    if (slot === undefined) return -1;
    return slot >= base ? -2 - (slot - base) : (slots[slot] as number);
  };
  const freshCells: PartCells[] = [];
  for (let f = 0; f < fresh.length; f++) {
    const pc = partCells(list[fresh[f] as number] as PartInstance);
    freshCells.push(pc);
    for (const key of pc.keys) {
      const had = whoAt(key);
      if (had <= -2 || (had >= 0 && here[had] === 1)) return undefined;
      cells.set(key, base + f);
    }
  }
  /** The faces of an old part at a cell, by its old index. */
  const facesAt = (i: number, key: number): readonly Face[] | undefined => {
    const p = list[newOf[i] as number] as PartInstance;
    const pc = partCells(p);
    const at = pc.keys.indexOf(key);
    return at < 0 ? undefined : pc.faces[at];
  };

  // Each gained part's neighbors, the sets of gained parts touching each other, and the one group each set touches.
  const up = fresh.map((_, f) => f);
  const top = (f: number): number => {
    while (up[f] !== f) f = up[f] = up[up[f] as number] as number;
    return f;
  };
  const touches: number[][] = fresh.map(() => []);
  const oldTouches: number[][] = fresh.map(() => []);
  for (let f = 0; f < fresh.length; f++) {
    const pc = freshCells[f] as PartCells;
    for (let cell = 0; cell < pc.keys.length; cell++) {
      const key = pc.keys[cell] as number;
      for (const face of pc.faces[cell] as readonly Face[]) {
        const d = faceDir(face);
        const there = key + d.x * 65536 + d.y;
        const who = whoAt(there);
        if (who === -1 || who === -2 - f) continue;
        const back = opposite(face);
        if (who <= -2) {
          const g = -2 - who;
          if (!((freshCells[g] as PartCells).faces[(freshCells[g] as PartCells).keys.indexOf(there)] as readonly Face[]).includes(back)) continue;
          if (!(touches[f] as number[]).includes(g)) (touches[f] as number[]).push(g);
          const a = top(f);
          const b = top(g);
          if (a !== b) up[b] = a;
          continue;
        }
        if (here[who] === 0) continue;
        const theirs = facesAt(who, there);
        if (theirs === undefined || !theirs.includes(back)) continue;
        // Across an old joint part's mount face it would be a joint, not a weld.
        const nb = list[newOf[who] as number] as PartInstance;
        if (nb.def.joint !== undefined && rotateFace(nb.def.joint.mountFace, nb.rot) === back) return undefined;
        if (!(oldTouches[f] as number[]).includes(who)) (oldTouches[f] as number[]).push(who);
      }
    }
  }
  const setGroup = new Map<number, number>();
  for (let f = 0; f < fresh.length; f++) {
    const s = top(f);
    for (const i of oldTouches[f] as number[]) {
      const g = links.groupOf[i] as number;
      const had = setGroup.get(s);
      if (had === undefined) setGroup.set(s, g);
      else if (had !== g) return undefined;
    }
  }
  for (let f = 0; f < fresh.length; f++) if (!setGroup.has(top(f))) return undefined;

  // Certain: the robot made anew in its parts' order.
  const welds: number[][] = [];
  const jointed = new Uint8Array(n);
  const groupWas = new Int32Array(n);
  const core = new Uint8Array(n);
  const cuts = new Uint8Array(n);
  const holding = new Uint8Array(n);
  const freshAt = new Map(fresh.map((a, f) => [f, a]));
  for (let at = 0; at < n; at++) {
    const p = list[at] as PartInstance;
    const i = oldOf[at] as number;
    if (p.def.role === 'core') core[at] = 1;
    cuts[at] = p.cut?.length ?? 0;
    if (p.holding === true) holding[at] = 1;
    if (i >= 0) {
      const mine: number[] = [];
      for (const j of links.welds[i] as number[]) if (here[j] === 1) mine.push(newOf[j] as number);
      welds.push(mine);
      jointed[at] = links.jointed[i] as number;
      groupWas[at] = links.groupOf[i] as number;
    } else welds.push([]);
  }
  for (let f = 0; f < fresh.length; f++) {
    const a = fresh[f] as number;
    groupWas[a] = setGroup.get(top(f)) as number;
    for (const g of touches[f] as number[]) (welds[a] as number[]).push(freshAt.get(g) as number);
    for (const i of oldTouches[f] as number[]) {
      (welds[a] as number[]).push(newOf[i] as number);
      (welds[newOf[i] as number] as number[]).push(a);
    }
  }

  // The piece: rooted as an assembled piece is (`assemblePieces`).
  let cores = 0;
  let firstCore = -1;
  let rootAt = -1;
  for (let at = 0; at < n; at++) {
    if (list[at]?.id === active) rootAt = at;
    if (core[at] === 0) continue;
    cores++;
    if (firstCore < 0) firstCore = at;
  }
  if (active === undefined) rootAt = firstCore >= 0 ? firstCore : 0;
  const rootId = (list[rootAt] as PartInstance).id;

  // The old groups with the gained parts, in the order of their first parts.
  const grew = new Set<number>();
  const members: number[][] = k.groups.map(() => []);
  for (let at = 0; at < n; at++) (members[groupWas[at] as number] as number[]).push(at);
  const order = members.map((_, g) => g).sort((a, b) => ((members[a] as number[])[0] as number) - ((members[b] as number[])[0] as number));
  const newIndex = new Int32Array(order.length);
  order.forEach((g, at) => (newIndex[g] = at));
  const rootGroup = groupWas[rootAt] as number;
  // A group that gained no part and lost none passes on its old `partIds`, and with them its colliders.
  for (let f = 0; f < fresh.length; f++) grew.add(groupWas[fresh[f] as number] as number);
  const groups: BuildGroup[] = order.map((old, index) => {
    const was = robot.groups[old] as BodyGroup;
    const same = !grew.has(old) && !changed.has(old);
    const mine = members[old] as number[];
    const partIds = same ? was.partIds : mine.map((at) => (list[at] as PartInstance).id);
    const g: BuildGroup = { index, partIds, originId: was.joint?.partId ?? (old === rootGroup ? rootId : (partIds[0] as string)) };
    if (!same) {
      g.parts = mine.map((at) => list[at] as PartInstance);
      g.was = was.partIds;
      g.fresh = new Uint8Array(mine.length);
      mine.forEach((at, j) => {
        if ((oldOf[at] as number) < 0) (g.fresh as Uint8Array)[j] = 1;
      });
    }
    if (was.joint) g.joint = { partId: was.joint.partId, parentGroup: newIndex[was.joint.parentGroup] as number };
    return g;
  });
  const groupOf = new Int32Array(n);
  for (let at = 0; at < n; at++) groupOf[at] = newIndex[groupWas[at] as number] as number;

  // What the robot keeps from now on, as `keepFor` would make it; the cell map's slots renumbered.
  const nextAt = new Int32Array(base + fresh.length).fill(-1);
  const nextOf = new Int32Array(n);
  for (let i = 0; i < ids.length; i++) {
    const at = newOf[i] as number;
    if (at < 0) continue;
    const slot = slotOf[i] as number;
    nextAt[slot] = at;
    nextOf[at] = slot;
  }
  for (let f = 0; f < fresh.length; f++) {
    nextAt[base + f] = fresh[f] as number;
    nextOf[fresh[f] as number] = base + f;
  }
  k.slotAt = nextAt;
  k.slotOf = nextOf;
  k.blueprint = robot.blueprint;
  k.ids = list.map((p) => p.id);
  k.parts = list;
  k.here = new Uint8Array(n).fill(1);
  k.left = n;
  k.links = { welds, jointed, groupOf };
  k.core = core;
  k.cuts = cuts;
  k.holding = holding;
  k.groups = order.map((g) => members[g] as number[]);
  k.mark = new Int32Array(n);
  k.stamp = 0;
  return { ids: k.ids, groups, rootId, cores };
}
