import { footprintOf } from '../parts/footprint';
import { crackOf, mendSeams } from '../structure/structure';
import { faceDir, isRotation, opposite, rotateCell, rotateFace } from '../parts/faces';
import type { PartRegistry } from '../parts/registry';
import type { Face, FootprintCell, Rotation } from '../parts/types';
import { assembleParts, rootPartId, type AssemblyPart } from '../assembly/assemble';
import { newPart } from '../assembly/spawn';
import type { PlacedPart } from '../blueprint/types';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { StateHasher } from '../replay/StateHasher';
import type { WorldEvent } from '../world/World';
import type { PartInstance, Robot } from '../world/Robot';
import { partLists } from '../world/partLists';
import { busyTicks, createCost, healCost, jobSeconds, SCRAP_TIME, scrapGives, START_HEALTH, worth, worthNow } from './numbers';
import { cos, sin } from '../math/fdlibm';

/**
 * Repair paid in parts: a robot's script scraps parts of its own robot into a tank and builds or heals other parts
 * with what it holds. There is no repair logic here, only the orders a script gives: what is scrapped, made, and in
 * what order is each robot's own script's business. What is on the robot is all there is, so every trade leaves a
 * little less (`repair/numbers.ts` has the prices). The tank has no weight and stays with the piece that keeps the
 * active core; a wreck runs no jobs.
 */

export type RepairKind = 'scrap' | 'build' | 'heal';

/** One job under way. Simulation state, hashed. */
export interface RepairJob {
  kind: RepairKind;
  /** The part's id. */
  part: string;
  /** Build only: the part being made, and the live part it goes on (for drawing; finishing it looks again). */
  placed?: PlacedPart;
  home?: string;
  /** Scrap and build: ticks left, of `ticks`. A heal runs until its part reaches `to`. */
  left: number;
  ticks: number;
  /** Build: what it took from the tank, handed back if it cannot finish. */
  paid: number;
  /** Heal: the share of full health to stop at, and the share a tick adds. */
  to: number;
  rate: number;
}

/** What a robot has of repair. Absent until its script first gets an order through. */
export interface RepairState {
  tank: number;
  jobs: RepairJob[];
  /** Nanotech: the parts `make()` added to its layout, so `build(id)` may make them again once lost. */
  made?: Set<string>;
  /** Nanotech: the number the next made part's id is tried at (`n1`, `n2`, ...). */
  next?: number;
}

/** What repair needs of the world. */
export interface RepairHost {
  physics: PhysicsWorld;
  registry: PartRegistry;
  dt: number;
  tick: number;
  readonly robots: readonly Robot[];
  readonly events: WorldEvent[];
  /** Whether a core is in charge of the robot. */
  controlled(robot: Robot): boolean;
  /** A live part's pose: where its origin cell is, and its body's angle. */
  pose(robot: Robot, part: PartInstance): { x: number; y: number; angle: number };
  /** The robot lost a part: rebuild it. */
  shrank(robot: Robot): void;
  /** The robot gained a part: rebuild it, and its controller with it. */
  grew(robot: Robot): void;
  /** `own()`'s answer, as JSON text. */
  own(robot: Robot, opts: unknown): string;
}

/**
 * What `build(id)` may make again: a part of the robot's remembered layout it has lost, either one it was spawned with
 * or one it made (`make()`). Not one it let go (Logan: a launcher cannot rebuild a missile in flight), and not a copy a
 * bay made: those were never part of it. A piece that broke off and woke is only what was placed as its own scope, not
 * the robot it left, so a missile can remake its own warhead, copy or not. This is only about rebuilding by id:
 * `make()` makes any part anywhere it connects (nanotech, Logan 2026-11-05).
 */
function mayMake(robot: Robot, placed: PlacedPart, index: number): boolean {
  if (robot.parts.has(placed.id) || robot.letGo?.has(placed.id) === true) return false;
  if (robot.brokeFrom !== undefined) return robot.scope !== undefined && placed.tags[0] === robot.scope;
  return index < (robot.firstCopy ?? Infinity) || robot.repair?.made?.has(placed.id) === true;
}

const NONE_PLACED: readonly number[] = [];

/** The indexes of a layout's parts placed as `scope` (their first tag), ascending, kept per layout (it is replaced, never changed in place). */
const placedScopes = new WeakMap<readonly PlacedPart[], Map<string, number[]>>();

function placedInScope(placedParts: readonly PlacedPart[], scope: string): readonly number[] {
  let byScope = placedScopes.get(placedParts);
  if (!byScope) {
    byScope = new Map();
    placedScopes.set(placedParts, byScope);
  }
  let list = byScope.get(scope);
  if (!list) {
    list = [];
    for (let i = 0; i < placedParts.length; i++) if ((placedParts[i] as PlacedPart).tags[0] === scope) list.push(i);
    byScope.set(scope, list);
  }
  return list;
}

/**
 * Where each id is in a layout (its first place), kept per layout: `build(id)`, a landing and `make()` look ids up, and
 * a titan's layout holds thousands (tens of thousands with its bays' copies). A layout one longer than one already
 * looked at (a made part landing) shares that one's `base` and adds to a small `extra`. Derived, never hashed.
 */
interface PlacedIndex {
  base: Map<string, number>;
  extra: Map<string, number> | undefined;
  /** Whether an id is in the layout more than once. */
  dupes: boolean;
}
const placedIndexes = new WeakMap<readonly PlacedPart[], PlacedIndex>();

function placedIndexOf(placedParts: readonly PlacedPart[]): PlacedIndex {
  let had = placedIndexes.get(placedParts);
  if (!had) {
    const base = new Map<string, number>();
    let dupes = false;
    for (let i = 0; i < placedParts.length; i++) {
      const id = (placedParts[i] as PlacedPart).id;
      if (base.has(id)) dupes = true;
      else base.set(id, i);
    }
    had = { base, extra: undefined, dupes };
    placedIndexes.set(placedParts, had);
  }
  return had;
}

/** The first place of `id` in a layout, as `findIndex` finds it, or undefined. */
function placedAt(placedParts: readonly PlacedPart[], id: string): number | undefined {
  const ix = placedIndexOf(placedParts);
  return ix.extra?.get(id) ?? ix.base.get(id);
}

/** Most ids a layout's index holds past its `base` before the next one is made whole again. */
const EXTRA_MOST = 256;

/** `grown` is `placedParts` with `placed` (an id it does not hold) added last: its index is that one's and one more. */
function grewIndex(placedParts: readonly PlacedPart[], grown: readonly PlacedPart[], placed: PlacedPart): void {
  const ix = placedIndexes.get(placedParts);
  if (!ix || (ix.extra?.size ?? 0) >= EXTRA_MOST) return;
  const extra = new Map(ix.extra ?? []);
  extra.set(placed.id, placedParts.length);
  placedIndexes.set(grown, { base: ix.base, extra, dupes: ix.dupes });
}

/** A cell's number, for looking its neighbors up. */
const cellKey = (x: number, y: number): number => x * 65536 + y;

/** A part's cells in blueprint coordinates with the faces it attaches through there, as assembly reads them. */
function cellsOf(part: AssemblyPart): { x: number; y: number; faces: readonly Face[] }[] {
  return (part.footprint ?? part.def.footprint).map((fc) => {
    const off = rotateCell(fc, part.rot);
    const raw = part.holding === true && fc.grips ? [...fc.faces, ...fc.grips] : fc.faces;
    const faces = raw.map((f) => rotateFace(f, part.rot)).filter((f) => part.cut?.includes(f) !== true);
    return { x: part.x + off.x, y: part.y + off.y, faces };
  });
}

/** A live part's cell in the robot's cell map (`cellsOfRobot`). */
type CellEntry = { part: PartInstance; faces: readonly Face[] };

/**
 * Each robot's live cells, kept until it changes, and then brought up to date rather than made again: a titan under fire
 * loses a part most ticks, and making its thousands of cells anew each time was a few percent of a duel. Derived, never
 * hashed.
 */
interface LiveCells {
  version: number;
  parts: Robot['parts'];
  size: number;
  at: Map<number, CellEntry>;
  /**
   * The parts in the map, each with the cells it went in with (`kept`): the first `ordered` in the order of `parts`
   * when it was last walked, then those landed since (`finishBuild`).
   */
  list: PartInstance[];
  kept: CellsKept[];
  ordered: number;
  /** Whether two parts ever had one cell: the last one in it has it, so the map is made again on any change. */
  shared: boolean;
}
const liveCells = new WeakMap<Robot, LiveCells>();

/**
 * A live part's cells as `cellsOfRobot` keys them, kept with everything they are made from: a robot's map is made
 * again each time a part lands or goes (several times a tick when a titan's builds land together), and making every
 * part's cells anew was most of that (Anvil-nano: 85% of its repair time). `cut` is only ever replaced, never changed
 * in place, so comparing it by reference is enough.
 */
interface CellsKept {
  footprint: readonly FootprintCell[];
  x: number;
  y: number;
  rot: number;
  holding: boolean | undefined;
  cut: readonly Face[] | undefined;
  /** Whether any of its cells has grips: only then does holding change its faces. */
  grips: boolean;
  keys: number[];
  entries: { part: PartInstance; faces: readonly Face[] }[];
}
const partCellsKept = new WeakMap<PartInstance, CellsKept>();

function keptCellsOf(part: PartInstance): CellsKept {
  const footprint = part.footprint ?? part.def.footprint;
  const had = partCellsKept.get(part);
  if (had && had.footprint === footprint && had.x === part.x && had.y === part.y && had.rot === part.rot && had.holding === part.holding && had.cut === part.cut) return had;
  const cells = cellsOf(part);
  const grips = footprint.some((fc) => fc.grips !== undefined && fc.grips.length > 0);
  const kept: CellsKept = { footprint, x: part.x, y: part.y, rot: part.rot, holding: part.holding, cut: part.cut, grips, keys: cells.map((c) => cellKey(c.x, c.y)), entries: cells.map((c) => ({ part, faces: c.faces })) };
  partCellsKept.set(part, kept);
  return kept;
}

/**
 * Whether the cells kept for a part (by `keptCellsOf` for that very part) are still its cells, without looking them up:
 * its place, turn, kind and footprint are set when it is made and never change, so only its cut faces can, and its
 * grips if it has any. `holding` is the part's.
 */
const cellsStill = (k: CellsKept, part: PartInstance, holding: boolean | undefined): boolean => k.cut === part.cut && (!k.grips || k.holding === holding);

function cellsOfRobot(robot: Robot): Map<number, CellEntry> {
  const had = liveCells.get(robot);
  if (had && had.version === robot.version && had.parts === robot.parts && had.size === robot.parts.size) return had.at;
  if (had && !had.shared && cellsUpdated(had, robot)) return had.at;
  const at = new Map<number, CellEntry>();
  const list: PartInstance[] = [];
  const kept: CellsKept[] = [];
  let count = 0;
  for (const part of robot.parts.values()) {
    const k = keptCellsOf(part);
    list.push(part);
    kept.push(k);
    count += k.keys.length;
    for (let i = 0; i < k.keys.length; i++) at.set(k.keys[i] as number, k.entries[i] as CellEntry);
  }
  liveCells.set(robot, { version: robot.version, parts: robot.parts, size: robot.parts.size, at, list, kept, ordered: list.length, shared: at.size !== count });
  return at;
}

/**
 * The robot's cell map brought up to date from what it was, if that can be told for certain: true if so. The robot's
 * parts are walked beside the map's (both in blueprint order, lost ones passed over, landed ones among them): a part
 * gone takes its cells out, a part new to the map or whose cells changed (a face cut, a bay holding) puts its own in
 * after. That is the map made anew: no two parts had a cell (`shared`), and none do now (else false). False, and it is
 * made anew, also when the parts are out of step with the map's (never, but not proven).
 */
function cellsUpdated(had: LiveCells, robot: Robot): boolean {
  const { at, list, kept, ordered } = had;
  const parts = robot.parts;
  const nextList: PartInstance[] = [];
  const nextKept: CellsKept[] = [];
  /** Cells going in, once every part gone is out. */
  const adds: CellsKept[] = [];
  const tail = list.length - ordered;
  const tailTaken = tail > 0 ? new Uint8Array(tail) : undefined;
  const drop = (part: PartInstance, k: CellsKept): void => {
    for (const key of k.keys) if (at.get(key)?.part === part) at.delete(key);
  };
  let c = 0;
  for (const part of parts.values()) {
    while (c < ordered) {
      const q = list[c] as PartInstance;
      if (q === part || parts.get(q.id) === q) break;
      drop(q, kept[c] as CellsKept);
      c++;
    }
    let i = -1;
    if (c < ordered && list[c] === part) i = c++;
    else if (tailTaken) {
      for (let t = 0; t < tail; t++) {
        if (tailTaken[t] === 0 && list[ordered + t] === part) {
          tailTaken[t] = 1;
          i = ordered + t;
          break;
        }
      }
    }
    if (i >= 0 && cellsStill(kept[i] as CellsKept, part, part.holding)) {
      nextList.push(part);
      nextKept.push(kept[i] as CellsKept);
      continue;
    }
    if (i >= 0) drop(part, kept[i] as CellsKept);
    const k = keptCellsOf(part);
    adds.push(k);
    nextList.push(part);
    nextKept.push(k);
  }
  // What the walk did not meet is gone; still there, it was out of step.
  for (; c < ordered; c++) {
    const q = list[c] as PartInstance;
    if (parts.get(q.id) === q) return false;
    drop(q, kept[c] as CellsKept);
  }
  for (let t = 0; t < tail; t++) {
    if (tailTaken?.[t] === 1) continue;
    const q = list[ordered + t] as PartInstance;
    if (parts.get(q.id) === q) return false;
    drop(q, kept[ordered + t] as CellsKept);
  }
  for (const k of adds) {
    for (let i = 0; i < k.keys.length; i++) {
      const key = k.keys[i] as number;
      if (at.has(key)) return false;
      at.set(key, k.entries[i] as CellEntry);
    }
  }
  had.list = nextList;
  had.kept = nextKept;
  had.ordered = nextList.length;
  had.version = robot.version;
  had.parts = parts;
  had.size = parts.size;
  return true;
}

/**
 * A placed part's cells and costs, kept with what they are made from: a titan's `lost()` asks for hundreds of them a
 * look, and they never change while the placed part does not. Callers only read the cells. Derived, never hashed.
 */
interface PlacedKept {
  registry: PartRegistry;
  part: string;
  x: number;
  y: number;
  rot: number;
  size: PlacedPart['size'];
  cells: { x: number; y: number; faces: readonly Face[] }[];
  /** Each cell's number (`cellKey`), in the order of `cells`. */
  keys: number[];
  costs?: { juice: number; create: number; heal: number; seconds: number };
}
const placedKept = new WeakMap<PlacedPart, PlacedKept>();

function keptPlaced(registry: PartRegistry, placed: PlacedPart): PlacedKept {
  const had = placedKept.get(placed);
  if (had && had.registry === registry && had.part === placed.part && had.x === placed.x && had.y === placed.y && had.rot === placed.rot && had.size === placed.size) return had;
  const def = registry.get(placed.part);
  const cells = cellsOf({ id: placed.id, def, x: placed.x, y: placed.y, rot: placed.rot, footprint: footprintOf(def, placed.size) });
  const kept: PlacedKept = { registry, part: placed.part, x: placed.x, y: placed.y, rot: placed.rot, size: placed.size, cells, keys: cells.map((c) => cellKey(c.x, c.y)) };
  placedKept.set(placed, kept);
  return kept;
}

function placedCells(registry: PartRegistry, placed: PlacedPart): { x: number; y: number; faces: readonly Face[] }[] {
  return keptPlaced(registry, placed).cells;
}

/** What a lost part is worth and would cost to make and to heal from its start, and the seconds to make it (`lost()`). */
function placedCosts(registry: PartRegistry, placed: PlacedPart): { juice: number; create: number; heal: number; seconds: number } {
  const kept = keptPlaced(registry, placed);
  if (kept.costs) return kept.costs;
  const def = registry.get(placed.part);
  const cells = footprintOf(def, placed.size);
  const juice = worth(def, cells);
  kept.costs = { juice, create: createCost(juice), heal: healCost(juice, 1 - START_HEALTH), seconds: jobSeconds(def, cells) };
  return kept.costs;
}

/** The live part a placed part would attach to, by the rule assembly goes by: two faces that meet. Undefined for none. */
function homeOf(registry: PartRegistry, robot: Robot, placed: PlacedPart): PartInstance | undefined {
  const live = cellsOfRobot(robot);
  for (const c of placedCells(registry, placed)) {
    for (const f of c.faces) {
      const d = faceDir(f);
      const there = live.get(cellKey(c.x + d.x, c.y + d.y));
      if (there?.faces.includes(opposite(f))) return there.part;
    }
  }
  return undefined;
}

/**
 * The live part a placed part would attach to that the welder reaches and that no sale is under way on, or why there
 * is none: `not touching`, or `cut off by a sale` when all it touches hangs on through a part being sold.
 */
function reachedHome(registry: PartRegistry, robot: Robot, placed: PlacedPart, w: WelderReach): PartInstance | string {
  const live = cellsOfRobot(robot);
  let touching = false;
  for (const c of placedCells(registry, placed)) {
    for (const f of c.faces) {
      const d = faceDir(f);
      const there = live.get(cellKey(c.x + d.x, c.y + d.y));
      if (!there?.faces.includes(opposite(f))) continue;
      touching = true;
      const i = w.graph.index.get(there.part.id);
      if (i === undefined || (w.reached[i] === 1 && w.selling[i] === 0)) return there.part;
    }
  }
  return touching ? 'cut off by a sale' : 'not touching';
}

/**
 * Why a placed part's cells are not free in the robot's layout, if so: a live part has one, or a job is making a part
 * there (two parts in one cell would join wrong). `self` is the job asking, which holds its own cells.
 */
function claimed(host: RepairHost, robot: Robot, placed: PlacedPart, self?: RepairJob): string | undefined {
  const live = cellsOfRobot(robot);
  const mine = keptPlaced(host.registry, placed);
  const cells = mine.cells;
  for (let a = 0; a < cells.length; a++) {
    const there = live.get(mine.keys[a] as number);
    if (there) {
      const c = cells[a] as { x: number; y: number };
      return `cell ${c.x},${c.y} is taken by ${there.part.id}`;
    }
  }
  for (const job of robot.repair?.jobs ?? []) {
    if (job === self || job.placed === undefined) continue;
    // A part's cells are a handful: looked for one by one, not put in a set for every job on every look.
    const held = keptPlaced(host.registry, job.placed).keys;
    for (let a = 0; a < cells.length; a++) {
      const key = mine.keys[a] as number;
      for (let b = 0; b < held.length; b++) {
        if (held[b] !== key) continue;
        const c = cells[a] as { x: number; y: number };
        return `cell ${c.x},${c.y} is being made (${job.part})`;
      }
    }
  }
  return undefined;
}

/**
 * The live part a placed part can go on right now, or why it cannot. It goes in the frame of what it attaches to, so a
 * part on a turned rotator or a piston's moving side comes back where that side is now. A cell must be empty in the
 * world: a ball a little smaller than a cell on each, as a bay checks its hollow, so anything there says no, a swung
 * turret of its own included.
 */
function fit(host: RepairHost, robot: Robot, placed: PlacedPart, self?: RepairJob): PartInstance | string {
  const taken = claimed(host, robot, placed, self);
  if (taken !== undefined) return taken;
  const home = reachedHome(host.registry, robot, placed, welderReach(robot));
  if (typeof home === 'string') return home;
  const pose = host.pose(robot, home);
  const c = cos(pose.angle);
  const s = sin(pose.angle);
  const probes = placedCells(host.registry, placed).map((cell) => {
    const dx = cell.x - home.x;
    const dy = cell.y - home.y;
    return { x: pose.x + c * dx - s * dy, y: pose.y + s * dx + c * dy, shape: { shape: 'ball' as const, radius: 0.45 } };
  });
  return host.physics.overlapsShapes(probes) ? 'blocked' : home;
}

/** A job's ticks, at least one. */
function ticksFor(seconds: number, dt: number): number {
  return Math.max(1, Math.ceil(seconds / dt));
}

function startJob(robot: Robot, job: RepairJob): void {
  (robot.repair ??= { tank: 0, jobs: [] }).jobs.push(job);
}

type Order = { ok: true; seconds: number; cost: number } | { ok: false; why: string };

/** Why no more jobs can start on this part, if so: one job on a part at a time. A robot may run any number. */
function busy(robot: Robot, id: string): string | undefined {
  return (robot.repair?.jobs ?? []).some((j) => j.part === id) ? 'busy' : undefined;
}

/** A part a script may scrap or heal: on its robot and not sealed in a bay, whose copies cost nothing but energy. */
function ownPart(robot: Robot, id: string): PartInstance | string {
  const part = robot.parts.get(id);
  if (!part) return 'not on this robot';
  return partLists(robot).sealed.has(id) ? 'held in a bay' : part;
}

function scrap(host: RepairHost, robot: Robot, id: string): Order {
  const part = ownPart(robot, id);
  if (typeof part === 'string') return { ok: false, why: part };
  const why = busy(robot, id);
  if (why !== undefined) return { ok: false, why };
  const w = welderReach(robot);
  const i = w.graph.index.get(id);
  if (i !== undefined) {
    if (w.reached[i] === 0) return { ok: false, why: 'cut off by a sale' };
    // Nothing being sold or made may be left past this sale. A heal there just stops: it is paid as it goes.
    const after = welderReach(robot, i);
    const heals: string[] = [];
    for (const job of robot.repair?.jobs ?? []) {
      if (job.kind === 'build') {
        if (job.placed && typeof reachedHome(host.registry, robot, job.placed, after) === 'string') return { ok: false, why: 'would cut off a job' };
        continue;
      }
      const j = after.graph.index.get(job.part);
      if (j === undefined || after.reached[j] === 1) continue;
      if (job.kind === 'heal') heals.push(job.part);
      else return { ok: false, why: 'would cut off a job' };
    }
    for (const h of heals) stop(robot, h);
  }
  const seconds = jobSeconds(part.def, part.footprint) * SCRAP_TIME;
  const ticks = ticksFor(seconds, host.dt);
  startJob(robot, { kind: 'scrap', part: id, left: ticks, ticks, paid: 0, to: 0, rate: 0 });
  return { ok: true, seconds, cost: 0 };
}

function build(host: RepairHost, robot: Robot, id: string): Order {
  const index = placedAt(robot.blueprint.parts, id) ?? -1;
  const placed = robot.blueprint.parts[index];
  if (!placed || !mayMake(robot, placed, index)) return { ok: false, why: 'not a lost part' };
  const why = busy(robot, id);
  if (why !== undefined) return { ok: false, why };
  const costs = placedCosts(host.registry, placed);
  const cost = costs.create;
  if ((robot.repair?.tank ?? 0) < cost) return { ok: false, why: 'tank short' };
  const home = fit(host, robot, placed);
  if (typeof home === 'string') return { ok: false, why: home };
  (robot.repair as RepairState).tank -= cost;
  const seconds = costs.seconds;
  const ticks = ticksFor(seconds, host.dt);
  startJob(robot, { kind: 'build', part: id, placed, home: home.id, left: ticks, ticks, paid: cost, to: 0, rate: 0 });
  return { ok: true, seconds, cost };
}

function heal(host: RepairHost, robot: Robot, id: string, upTo: number): Order {
  const part = ownPart(robot, id);
  if (typeof part === 'string') return { ok: false, why: part };
  const why = busy(robot, id);
  if (why !== undefined) return { ok: false, why };
  const i = attachGraph(robot).index.get(id);
  if (i !== undefined && welderReach(robot).reached[i] === 0) return { ok: false, why: 'cut off by a sale' };
  const to = Math.min(1, upTo);
  // Stress: a cracked part (structure rule on) can be healed at full health; the heal mends its cracks.
  const crack = crackOf(part);
  if (!(part.health < to * part.def.health) && !(crack > 0.01)) return { ok: false, why: 'full' };
  // In use, or within a second of it (`BUSY_SECONDS`): a gun is not kept whole while it fires.
  if (busyTicks(part, host.tick, host.dt) > 0) return { ok: false, why: 'in use' };
  if ((robot.repair?.tank ?? 0) <= 0) return { ok: false, why: 'tank short' };
  const seconds = jobSeconds(part.def, part.footprint);
  const gained = Math.max(to - part.health / part.def.health, crack);
  startJob(robot, { kind: 'heal', part: id, left: 0, ticks: 0, paid: 0, to, rate: host.dt / seconds });
  return { ok: true, seconds: seconds * gained, cost: healCost(worth(part.def, part.footprint), gained) };
}

/**
 * What `make()` takes: a part, a cell and a turn in the robot's own grid, and what a blueprint entry may carry.
 * `taken` is read and ignored, so a part from `module()` goes in as it is.
 */
const SPEC_KEYS = ['part', 'x', 'y', 'rot', 'tags', 'size', 'makes', 'auto', 'armed', 'taken'];

/** A `make()` spec read into the part it would place (with no id yet), or what is wrong with it. */
function readSpec(host: RepairHost, robot: Robot, raw: unknown): Omit<PlacedPart, 'id'> | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return "give it { part, x, y, rot }, like { part: 'laser', x: 3, y: 5, rot: 90 }";
  const o = raw as Record<string, unknown>;
  const extra = Object.keys(o).find((k) => !SPEC_KEYS.includes(k));
  if (extra !== undefined) return `unknown field '${extra}' (expected ${SPEC_KEYS.join(', ')})`;
  if (typeof o.part !== 'string' || !host.registry.has(o.part)) return `no such part '${String(o.part)}'`;
  if (!Number.isInteger(o.x) || !Number.isInteger(o.y)) return 'x and y must be whole cells';
  const rot = o.rot ?? 0;
  if (!isRotation(rot)) return 'rot must be 0, 90, 180 or 270';
  if (o.tags !== undefined && (!Array.isArray(o.tags) || !o.tags.every((t) => typeof t === 'string' && t !== ''))) return 'tags must be a list of words';
  const def = host.registry.get(o.part);
  const out: Omit<PlacedPart, 'id'> = { part: o.part, x: o.x as number, y: o.y as number, rot: rot as Rotation, tags: [...((o.tags as string[] | undefined) ?? [])] };
  if (o.size !== undefined) {
    const st = def.stretch;
    if (!st) return `a ${o.part} does not stretch; leave out size`;
    const ok = Array.isArray(o.size) && o.size.length === 2 && o.size.every((n) => Number.isInteger(n));
    const [w, h] = ok ? (o.size as [number, number]) : [0, 0];
    if (!ok || w < st.min[0] || w > st.max[0] || h < st.min[1] || h > st.max[1]) return `a ${o.part} is ${st.min[0]} to ${st.max[0]} wide and ${st.min[1]} to ${st.max[1]} tall`;
    out.size = [w, h];
  }
  if (o.makes !== undefined) {
    if (!def.fabricate) return `a ${o.part} builds nothing; leave out makes`;
    if (!robot.blueprint.recipes?.some((r) => r.name === o.makes)) return `no recipe '${String(o.makes)}' (recipes: ${(robot.blueprint.recipes ?? []).map((r) => r.name).join(', ') || 'none'})`;
    out.makes = o.makes as string;
  }
  if (o.auto === false) out.auto = false;
  if (o.armed === true && def.arming === true) out.armed = true;
  return out;
}

/** The first free made-part id: `n1`, `n2`, ... past any the layout or a job already holds. */
function nextId(robot: Robot, r: RepairState): string {
  const placedParts = robot.blueprint.parts;
  const used = new Set<string>();
  for (const j of r.jobs) used.add(j.part);
  let n = r.next ?? 1;
  while (used.has(`n${n}`) || placedAt(placedParts, `n${n}`) !== undefined) n++;
  r.next = n + 1;
  return `n${n}`;
}

type MakeAnswer = { ok: true; id?: string; seconds: number; cost: number } | { ok: false; why: string; needs?: number; has?: number };

/**
 * `make(spec)`, nanotech (Logan, 2026-11-05): any part, at any cell of the robot's grid it can go on now. Its cells
 * must be free, it must attach to the living robot face to face, and nothing physical may be in the way: as a
 * rebuilt part, paid and timed the same, so it lands at 1 percent health for `heal()` to finish. `dry` only answers
 * whether it would start, and what it would cost (`canMake`).
 */
function make(host: RepairHost, robot: Robot, raw: unknown, dry: boolean): MakeAnswer {
  const spec = readSpec(host, robot, raw);
  if (typeof spec === 'string') return { ok: false, why: spec };
  const def = host.registry.get(spec.part);
  const probe: PlacedPart = { id: '', ...spec };
  const home = fit(host, robot, probe);
  if (typeof home === 'string') return { ok: false, why: home };
  const cells = footprintOf(def, spec.size);
  const cost = createCost(worth(def, cells));
  const seconds = jobSeconds(def, cells);
  const tank = robot.repair?.tank ?? 0;
  if (tank < cost) return { ok: false, why: 'tank short', needs: cost, has: tank };
  if (dry) return { ok: true, seconds, cost };
  const r = robot.repair as RepairState;
  const id = nextId(robot, r);
  const tags = [...spec.tags, id];
  for (const t of def.defaultTags ?? []) if (!tags.includes(t)) tags.push(t);
  const placed: PlacedPart = { ...spec, id, tags };
  r.tank -= cost;
  const ticks = ticksFor(seconds, host.dt);
  startJob(robot, { kind: 'build', part: id, placed, home: home.id, left: ticks, ticks, paid: cost, to: 0, rate: 0 });
  return { ok: true, id, seconds, cost };
}

/**
 * `forget(ids)`: drops parts the robot no longer has from its remembered layout, so `lost()` stops listing them and
 * `build(id)` cannot make them again (a snake of tiles sold off). Nothing is forgotten unless a script asks. A live
 * part, or one a job is on, is kept. Answers the ids it dropped.
 */
function forget(robot: Robot, raw: unknown): string[] | string {
  const ids = typeof raw === 'string' ? [raw] : raw;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) return 'forget(): give it a part id or a list of them';
  const busy = new Set((robot.repair?.jobs ?? []).map((j) => j.part));
  const drop = new Set((ids as string[]).filter((id) => !robot.parts.has(id) && !busy.has(id)));
  if (drop.size === 0) return [];
  const keep: PlacedPart[] = [];
  const out: string[] = [];
  let before = 0;
  robot.blueprint.parts.forEach((p, i) => {
    if (!drop.has(p.id)) return void keep.push(p);
    out.push(p.id);
    if (i < (robot.firstCopy ?? Infinity)) before++;
  });
  if (out.length === 0) return [];
  robot.blueprint = { ...robot.blueprint, parts: keep };
  // Bay copies are told apart by where they start in the layout: that moves up by what went before it.
  if (robot.firstCopy !== undefined) robot.firstCopy -= before;
  for (const id of out) {
    robot.repair?.made?.delete(id);
    robot.letGo?.delete(id);
  }
  return out;
}

/** One part of a module as `module()` hands it over: a spec `make()` takes as it is, and what is in its way. */
interface ModulePart {
  part: string;
  x: number;
  y: number;
  rot: Rotation;
  tags: string[];
  size?: [number, number];
  makes?: string;
  auto?: false;
  armed?: true;
  /** A live part already on one of its cells. */
  taken?: string;
}

/**
 * `module(name, { x, y, rot })`: a module's parts turned by `rot` around its anchor (its core, else its first part in
 * reading order, the top left) and moved so the anchor is on cell x, y. Each is tagged with the module's name. In an
 * order that grows: the parts touching the robot first, then each attached to one before it, then any left. Nothing
 * is made: the script makes what it wants of it, in any order.
 */
function moduleParts(host: RepairHost, robot: Robot, raw: unknown): ModulePart[] | string {
  const args = Array.isArray(raw) ? (raw as unknown[]) : [];
  const name = args[0];
  const at = (typeof args[1] === 'object' && args[1] !== null ? args[1] : {}) as { x?: unknown; y?: unknown; rot?: unknown };
  const modules = robot.blueprint.modules ?? [];
  const m = modules.find((k) => k.name === name);
  if (!m) return `module(): no module '${String(name)}' (modules: ${modules.map((k) => k.name).join(', ') || 'none'})`;
  const x = at.x ?? 0;
  const y = at.y ?? 0;
  const rot = at.rot ?? 0;
  if (!Number.isInteger(x) || !Number.isInteger(y)) return 'module(): x and y must be whole cells';
  if (!isRotation(rot)) return 'module(): rot must be 0, 90, 180 or 270';
  const bp = m.blueprint;
  const anchor = bp.parts.find((p) => p.id === rootPartId(bp, host.registry));
  if (!anchor) return [];
  const parts: ModulePart[] = bp.parts.map((p) => {
    const d = rotateCell({ x: p.x - anchor.x, y: p.y - anchor.y }, rot);
    const out: ModulePart = { part: p.part, x: (x as number) + d.x, y: (y as number) + d.y, rot: ((p.rot + rot) % 360) as Rotation, tags: [m.name, ...p.tags.filter((t) => t !== p.id && t !== m.name)] };
    if (p.size !== undefined) out.size = [...p.size];
    if (p.makes !== undefined) out.makes = p.makes;
    if (p.auto === false) out.auto = false;
    if (p.armed === true) out.armed = true;
    return out;
  });
  // Each part's cells, and which cell holds which part, to grow it face to face.
  const cells = parts.map((p) => placedCells(host.registry, { id: '', ...p }));
  const owner = new Map<number, number>();
  cells.forEach((list, i) => list.forEach((c) => owner.set(cellKey(c.x, c.y), i)));
  const live = cellsOfRobot(robot);
  cells.forEach((list, i) => {
    const hit = list.map((c) => live.get(cellKey(c.x, c.y))).find((t) => t !== undefined);
    if (hit) (parts[i] as ModulePart).taken = hit.part.id;
  });
  const order: number[] = [];
  const seen = new Uint8Array(parts.length);
  parts.forEach((p, i) => {
    if (p.taken === undefined && homeOf(host.registry, robot, { id: '', ...p })) {
      seen[i] = 1;
      order.push(i);
    }
  });
  for (let k = 0; k < order.length; k++) {
    for (const c of cells[order[k] as number] as ReturnType<typeof placedCells>) {
      for (const f of c.faces) {
        const d = faceDir(f);
        const j = owner.get(cellKey(c.x + d.x, c.y + d.y));
        if (j === undefined || seen[j]) continue;
        if (!(cells[j] as ReturnType<typeof placedCells>).some((o) => o.x === c.x + d.x && o.y === c.y + d.y && o.faces.includes(opposite(f)))) continue;
        seen[j] = 1;
        order.push(j);
      }
    }
  }
  parts.forEach((_, i) => {
    if (!seen[i]) order.push(i);
  });
  return order.map((i) => parts[i] as ModulePart);
}

/** Stops every job, or the one on part `id`. A build not finished hands back what it took; a heal keeps what it gained. */
function stop(robot: Robot, id?: string): void {
  const r = robot.repair;
  if (!r) return;
  for (const j of r.jobs) if (id === undefined || j.part === id) r.tank += j.paid;
  r.jobs = id === undefined ? [] : r.jobs.filter((j) => j.part !== id);
}

function finishBuild(host: RepairHost, robot: Robot, job: RepairJob, placed: PlacedPart): void {
  const home = fit(host, robot, placed, job);
  if (typeof home === 'string') {
    (robot.repair as RepairState).tank += job.paid;
    host.events.push({ tick: host.tick, robot: robot.id, kind: 'repairFailed', part: job.part, why: home });
    return;
  }
  const def = host.registry.get(placed.part);
  const part = newPart(def, placed);
  part.health = def.health * START_HEALTH;
  // The tank pays for the part, not for what a container holds.
  if (part.stored !== undefined) part.stored = 0;
  // A bay counts on: its copies are named by its count, and one of the old ones may still be flying under that name.
  if (part.built !== undefined) part.built = robot.madeBy?.get(part.id) ?? 0;
  part.group = home.group;
  part.localX = home.localX + placed.x - home.x;
  part.localY = home.localY + placed.y - home.y;
  // A made part joins the remembered layout, last, when it lands: a job stopped before then leaves no trace.
  const placedParts = robot.blueprint.parts;
  if (placedAt(placedParts, placed.id) === undefined) {
    const grown = [...placedParts, placed];
    grewIndex(placedParts, grown, placed);
    robot.blueprint = { ...robot.blueprint, parts: grown };
    ((robot.repair as RepairState).made ??= new Set()).add(placed.id);
  }
  // The robot's cell map and attach graph, if they were up to date, take the new part rather than being made again: no
  // live part holds its cells (`claimed` said so), so they are what fresh ones would be.
  const cells = liveCells.get(robot);
  const fresh = cells !== undefined && cells.version === robot.version && cells.parts === robot.parts && cells.size === robot.parts.size;
  const graph = attachGraphs.get(robot);
  const graphFresh = graph !== undefined && graph.version === robot.version && graph.parts === robot.parts && graph.size === robot.parts.size && graph.core === robot.primaryCoreId;
  // `Robot.parts` stays in blueprint order: the part goes in last here, and back in its place once the robot's jobs of
  // the tick are done (`settle`), so several landing in one tick put the parts in order once.
  const parts = addPart(robot, part);
  if (fresh) {
    const k = keptCellsOf(part);
    for (let i = 0; i < k.keys.length; i++) {
      if (cells.at.has(k.keys[i] as number)) cells.shared = true;
      cells.at.set(k.keys[i] as number, k.entries[i] as CellEntry);
    }
    cells.list.push(part);
    cells.kept.push(k);
    cells.parts = parts;
    cells.size = parts.size;
  }
  if (graphFresh) growGraph(robot, graph, part);
  else if (graph !== undefined) attachGraphs.delete(robot);
  host.grew(robot);
  const pose = host.pose(robot, part);
  host.events.push({ tick: host.tick, robot: robot.id, kind: 'partRebuilt', part: part.id, partType: def.id, x: pose.x, y: pose.y, cost: job.paid });
}

/**
 * A bay sold while it holds a copy (Logan, 2026-11-15: "the parts should just become loose, like they are just there
 * and they just fall"). The copy is not let go: its core does not wake and it is not the robot's. Each of its parts is
 * loose for good (`PartInstance.loose`: sealed for good, a core that never wakes), and every face of theirs that does
 * not lead into another part of the copy is cut, so the rebuild splits it off as its own piece with nothing in charge,
 * whatever was made next to it while it was held, and a part made beside it later (this tick's builds land after this)
 * cannot attach to it. A face is cut on all of a part's cells at once, so a part of many cells may come apart from the
 * rest of the copy too: every piece of it is loose all the same. A copy whose core runs the robot is the robot
 * (`sealedParts`): there is nothing to let go of.
 */
function loosen(host: RepairHost, robot: Robot, bay: PartInstance): void {
  const scope = bay.holds;
  bay.holding = false;
  bay.holds = undefined;
  const running = robot.parts.get(robot.primaryCoreId ?? '')?.tags[0];
  if (scope === undefined || scope === running) return;
  const copy: PartInstance[] = [];
  for (const p of robot.parts.values()) if (p.tags[0] === scope) copy.push(p);
  if (copy.length === 0) return;
  const inside = new Set<number>();
  for (const p of copy) for (const k of keptCellsOf(p).keys) inside.add(k);
  for (const p of copy) {
    const cut = [...(p.cut ?? [])];
    for (const c of cellsOf(p)) {
      for (const f of c.faces) {
        const d = faceDir(f);
        if (!inside.has(cellKey(c.x + d.x, c.y + d.y)) && !cut.includes(f)) cut.push(f);
      }
    }
    // Replaced, never changed in place: the kept cells compare it by reference.
    if (cut.length > (p.cut?.length ?? 0)) p.cut = cut;
    p.loose = true;
  }
  host.events.push({ tick: host.tick, robot: robot.id, kind: 'copyLoose', part: bay.id, scope });
}

/** Counts a scrap or a build down. True once it is done: it lands that tick. */
function due(job: RepairJob): boolean {
  return !(job.left > 0 && --job.left > 0);
}

/** A job's tick. True when it is over. */
function runJob(host: RepairHost, robot: Robot, r: RepairState, job: RepairJob): boolean {
  if (job.kind === 'build') {
    if (!due(job)) return false;
    finishBuild(host, robot, job, job.placed as PlacedPart);
    return true;
  }
  const part = robot.parts.get(job.part);
  // Gone, shot away, or left with a piece that broke off: the job goes with it.
  if (!part || part.health <= 0) return true;
  const juice = worth(part.def, part.footprint);
  if (job.kind === 'scrap') {
    if (!due(job)) return false;
    const gave = scrapGives(worthNow(part, host.dt), part.health / part.def.health);
    r.tank += gave;
    const pose = host.pose(robot, part);
    if (part.holding === true) loosen(host, robot, part);
    dropPart(robot, part.id);
    host.shrank(robot);
    host.events.push({ tick: host.tick, robot: robot.id, kind: 'partScrapped', part: part.id, partType: part.def.id, x: pose.x, y: pose.y, gave });
    return true;
  }
  // The part was in use this tick (`markBusy`, just before): the heal stops. It paid as it went, so nothing comes back.
  if (part.lastBusy === host.tick) return true;
  const had = part.health / part.def.health;
  const want = Math.min(job.rate, job.to - had);
  if (want <= 0) {
    // Stress: whole but cracked (only with the structure rule on). The heal mends the cracks at its rate, paid as
    // health would be, until they are gone or the tank is.
    const crack = crackOf(part);
    if (!(crack > 0)) return true;
    const step = Math.min(job.rate, crack);
    const cost = healCost(juice, step);
    const paid = Math.min(cost, r.tank);
    r.tank -= paid;
    mendSeams(robot, part, cost > 0 ? (step * paid) / cost : step);
    if (paid < cost || !(crackOf(part) > 0)) {
      host.events.push({ tick: host.tick, robot: robot.id, kind: 'partHealed', part: part.id, health: part.health });
      return true;
    }
    return false;
  }
  const cost = healCost(juice, want);
  const paid = Math.min(cost, r.tank);
  r.tank -= paid;
  part.health = (had + (cost > 0 ? (want * paid) / cost : want)) * part.def.health;
  // Stress (fork 4 A): the heal mends the part's cracked seams by the share of health it gained.
  mendSeams(robot, part, part.health / part.def.health - had);
  if (paid < cost || want < job.rate) {
    host.events.push({ tick: host.tick, robot: robot.id, kind: 'partHealed', part: part.id, health: part.health });
    return true;
  }
  return false;
}

/** Every robot's jobs, one tick on. In the damage phase, so what they change is rebuilt with the rest. */
export function runRepairs(host: RepairHost): void {
  for (const robot of host.robots) {
    const r = robot.repair;
    if (!r) continue;
    if (!host.controlled(robot)) {
      delete robot.repair;
      continue;
    }
    if (r.jobs.length > 0) r.jobs = r.jobs.filter((job) => !runJob(host, robot, r, job));
    settle(robot);
  }
}

/**
 * A robot's parts map while its jobs of a tick run: the map parts landed in, last, since it was made (only ever added
 * to, so a map and its size always name one set of parts, as every cache of parts takes them), and whether the parts
 * are out of blueprint order. Derived, never hashed; gone once the robot's jobs are done (`settle`).
 */
interface Landing {
  grown: Robot['parts'] | undefined;
  unordered: boolean;
}
const landings = new WeakMap<Robot, Landing>();

/** Puts a part that just landed on the robot, last: in a map of its own the first time (`Landing`). Answers the map. */
function addPart(robot: Robot, part: PartInstance): Robot['parts'] {
  let l = landings.get(robot);
  if (!l) {
    l = { grown: undefined, unordered: false };
    landings.set(robot, l);
  }
  if (robot.parts !== l.grown) {
    robot.parts = new Map(robot.parts);
    l.grown = robot.parts;
  }
  robot.parts.set(part.id, part);
  l.unordered = true;
  return robot.parts;
}

/** Takes a part off the robot. A map parts landed in is copied first: it is only ever added to (`Landing`). */
function dropPart(robot: Robot, id: string): void {
  if (robot.parts === landings.get(robot)?.grown) robot.parts = new Map(robot.parts);
  robot.parts.delete(id);
}

/**
 * Puts the robot's parts back in blueprint order once parts landed out of it (`addPart`): what making the map from the
 * layout gives (old code did that on every landing), in one pass. The cell map and attach graph, if they were up to date,
 * stay so: they are the same parts.
 */
function settle(robot: Robot): void {
  const l = landings.get(robot);
  if (!l) return;
  if (!l.unordered) {
    landings.delete(robot);
    return;
  }
  landings.delete(robot);
  const old = robot.parts;
  const ordered = inBlueprintOrder(robot);
  if (ordered === old) return;
  robot.parts = ordered;
  const cells = liveCells.get(robot);
  if (cells !== undefined && cells.version === robot.version && cells.parts === old && cells.size === old.size) {
    cells.parts = ordered;
    cells.size = ordered.size;
  }
  const graph = attachGraphs.get(robot);
  if (graph !== undefined && graph.version === robot.version && graph.parts === old && graph.size === old.size) {
    graph.parts = ordered;
    graph.size = ordered.size;
  }
}

/**
 * The robot's parts in blueprint order (each at its id's first place in the layout), as a map: the one it has when they
 * are in order already, else a new one. A part not in the layout is left out, as walking the layout leaves it out.
 */
function inBlueprintOrder(robot: Robot): Robot['parts'] {
  const placedParts = robot.blueprint.parts;
  const list = [...robot.parts.values()];
  const at: number[] = [];
  let firstDown = -1;
  for (let k = 0; k < list.length; k++) {
    const i = placedAt(placedParts, (list[k] as PartInstance).id);
    if (i === undefined) return byWalkingLayout(robot);
    if (firstDown < 0 && k > 0 && i < (at[k - 1] as number)) firstDown = k;
    at.push(i);
  }
  if (firstDown < 0) return robot.parts;
  // Before `firstDown` the parts are in order; the rest (the ones that landed, mostly) are sorted, then the two merged.
  const rest: number[] = [];
  for (let k = firstDown; k < list.length; k++) rest.push(k);
  rest.sort((a, b) => (at[a] as number) - (at[b] as number));
  const parts: Robot['parts'] = new Map();
  let a = 0;
  let b = 0;
  while (a < firstDown || b < rest.length) {
    const takeA = b >= rest.length || (a < firstDown && (at[a] as number) < (at[rest[b] as number] as number));
    const k = takeA ? a++ : (rest[b++] as number);
    const p = list[k] as PartInstance;
    parts.set(p.id, p);
  }
  return parts;
}

/** The robot's parts in blueprint order by walking its whole layout. */
function byWalkingLayout(robot: Robot): Robot['parts'] {
  const parts: Robot['parts'] = new Map();
  for (const p of robot.blueprint.parts) {
    const live = robot.parts.get(p.id);
    if (live) parts.set(p.id, live);
  }
  return parts;
}

/**
 * A robot's juice as the sandbox shows it (a readout, not a script call): what its tank holds, what its builds under
 * way have taken from it, and what its parts are worth whole and as they are (what scrapping each would give now).
 * Held, in builds and as they are add up to all the juice it has, which only goes down when a part takes damage.
 * Parts its bays hold are not its own and are left out, as `own()` and `spare()` leave them out.
 */
export interface RobotJuice {
  held: number;
  building: number;
  worth: number;
  asIs: number;
  /** Whether its script has given any repair order yet (`Robot.repair`). */
  repairing: boolean;
}

export function juiceOf(robot: Robot, dt: number): RobotJuice {
  const sealed = partLists(robot).sealed;
  let total = 0;
  let asIs = 0;
  for (const p of robot.parts.values()) {
    if (sealed.has(p.id)) continue;
    const juice = worthNow(p, dt);
    total += juice;
    asIs += scrapGives(juice, Math.max(0, p.health) / p.def.health);
  }
  const r = robot.repair;
  let building = 0;
  for (const j of r?.jobs ?? []) if (j.kind === 'build') building += j.paid;
  return { held: r?.tank ?? 0, building, worth: total, asIs, repairing: r !== undefined };
}

/** One lost part as a script reads it from `lost()`. */
export interface LostPart {
  id: string;
  type: string;
  tags: readonly string[];
  /** Its cell, and how it was built turned. */
  x: number;
  y: number;
  rot: number;
  /** What it is worth, what creating it costs, what healing it from nothing costs, and the seconds for each. */
  juice: number;
  create: number;
  heal: number;
  seconds: number;
  /** Whether it touches the living robot right now. */
  touching: boolean;
}

/**
 * Which of a robot's own parts attach to which, as `spare` walks it. A part lost since it was made stays in it, `dead`
 * (out of `index`, and every walk passes it by), so the graph lasts from one rebuild to the next (`refreshed`).
 */
interface AttachGraph {
  version: number;
  parts: Robot['parts'];
  size: number;
  core: string | undefined;
  live: PartInstance[];
  index: Map<string, number>;
  root: number;
  next: number[][];
  /** 1 for a part lost since, by index. */
  dead: number[];
  /** How many are not dead. */
  alive: number;
  /** Each part's cells as the graph took them (`keptCellsOf`), by index: a part whose cells or faces changed is a new one. */
  cells: CellsKept[];
  /** The scopes whose parts are sealed in a bay, as `sealedParts` reads them, or undefined for none. */
  scopes: ReadonlySet<string> | undefined;
  /** Whether `next` came from the cell map (`touchingOf`), which a landing part can be added to. */
  byCells: boolean;
  /**
   * The parts not dead, by index, in the order of the robot's parts when it was last walked (`refreshed`), and those
   * landed since (`growGraph`): the robot's parts are walked beside them, not looked up one by one.
   */
  order: number[];
  tail: number[];
}
const attachGraphs = new WeakMap<Robot, AttachGraph>();

/**
 * The robot's own parts (not those its bays hold) and what each attaches to, kept until the robot changes: assembling a
 * titan's 3000 parts on every `spare()` call was a few percent of a whole duel. Anything that changes how parts attach
 * (a part lost, made, scrapped, a face cut, a bay holding or letting go) changes the parts map or marks the robot for a
 * rebuild, which bumps its version before scripts run again.
 */
function attachGraph(robot: Robot): AttachGraph {
  const had = attachGraphs.get(robot);
  if (had && had.version === robot.version && had.parts === robot.parts && had.size === robot.parts.size && had.core === robot.primaryCoreId) return had;
  // Without a live core the root is the first live part in blueprint order: the parts must be in order first.
  settle(robot);
  if (had && refreshed(robot, had)) return had;
  const sealed = partLists(robot).sealed;
  const live = [...robot.parts.values()].filter((p) => !sealed.has(p.id));
  const index = new Map(live.map((p, i) => [p.id, i]));
  const root = index.get(robot.primaryCoreId ?? '') ?? 0;
  const cells: CellsKept[] = [];
  const touching = live.length > 0 ? touchingOf(robot, live, index, cells) : [];
  const next = touching ?? assembledOf(live, root);
  const dead = live.map(() => 0);
  const order = live.map((_, i) => i);
  const graph: AttachGraph = { version: robot.version, parts: robot.parts, size: robot.parts.size, core: robot.primaryCoreId, live, index, root, next, dead, alive: live.length, cells, scopes: heldScopes(robot), byCells: touching !== undefined, order, tail: [] };
  attachGraphs.set(robot, graph);
  return graph;
}

/**
 * The graph brought up to the robot as it is now, if all that changed since is parts lost: each is marked dead. True if
 * so. It is the graph a fresh one would be (less the dead): which parts touch which goes by their cells and faces only,
 * and the graph's parts never shared a cell (`touchingOf`, `claimed`), so a part gone uncovers nothing. Anything else
 * (a part new to it, sealed or let go by a bay, its cells or faces changed, another core) and it is made again.
 */
function refreshed(robot: Robot, graph: AttachGraph): boolean {
  const core = robot.primaryCoreId;
  if (!graph.byCells || core === undefined || core !== graph.core || graph.live[graph.root]?.id !== core || graph.dead[graph.root] === 1) return false;
  const sealed = partLists(robot).sealed;
  const { live, index, dead, cells, order, tail } = graph;
  const parts = robot.parts;
  let scopes: Set<string> | undefined;
  // The robot's parts walked beside the graph's (`order`, then `tail`): one the walk passes over is lost if the robot
  // no longer has it; still there, the two are out of step (never, but not proven) and the graph is made again.
  const nextOrder: number[] = [];
  const lost: number[] = [];
  const tailTaken = tail.length > 0 ? new Uint8Array(tail.length) : undefined;
  let c = 0;
  for (const part of parts.values()) {
    const holding = part.holding;
    if (holding === true && part.holds !== undefined) (scopes ??= new Set()).add(part.holds);
    while (c < order.length) {
      const j = order[c] as number;
      const q = live[j] as PartInstance;
      if (q === part || parts.get(q.id) === q) break;
      lost.push(j);
      c++;
    }
    let i = -1;
    if (c < order.length && live[order[c] as number] === part) i = order[c++] as number;
    else if (tailTaken) {
      for (let t = 0; t < tail.length; t++) {
        if (tailTaken[t] === 0 && live[tail[t] as number] === part) {
          tailTaken[t] = 1;
          i = tail[t] as number;
          break;
        }
      }
    }
    if (sealed.size > 0 && sealed.has(part.id)) {
      if (i >= 0) return false;
      continue;
    }
    if (i < 0 || !cellsStill(cells[i] as CellsKept, part, holding)) return false;
    nextOrder.push(i);
  }
  for (; c < order.length; c++) {
    const j = order[c] as number;
    const q = live[j] as PartInstance;
    if (parts.get(q.id) === q) return false;
    lost.push(j);
  }
  for (let t = 0; t < tail.length; t++) {
    if (tailTaken?.[t] === 1) continue;
    const j = tail[t] as number;
    const q = live[j] as PartInstance;
    if (parts.get(q.id) === q) return false;
    lost.push(j);
  }
  if (lost.includes(graph.root)) return false;
  const running = parts.get(core)?.tags[0];
  if (scopes && running !== undefined) scopes.delete(running);
  if (lost.length > 0) {
    for (const i of lost) {
      dead[i] = 1;
      index.delete((live[i] as PartInstance).id);
    }
    graph.alive = nextOrder.length;
    reachKept.delete(graph);
  }
  graph.order = nextOrder;
  graph.tail = [];
  graph.version = robot.version;
  graph.parts = parts;
  graph.size = parts.size;
  graph.scopes = scopes;
  return true;
}

/** The scopes a robot's bays hold sealed, as `sealedParts` (`world/partLists.ts`) reads them, or undefined for none. */
function heldScopes(robot: Robot): Set<string> | undefined {
  let scopes: Set<string> | undefined;
  for (const part of robot.parts.values()) if (part.holding === true && part.holds !== undefined) (scopes ??= new Set()).add(part.holds);
  if (scopes) {
    const running = robot.primaryCoreId === undefined ? undefined : robot.parts.get(robot.primaryCoreId)?.tags[0];
    if (running !== undefined) scopes.delete(running);
  }
  return scopes;
}

/** Furthest a part may be from the origin, in cells, for its cells' numbers (`cellKey`) to be told apart. */
const KEY_REACH = 16384;

/**
 * Which of `live` attach to which, from the robot's cell map: the pairs `assembleParts` finds (two faces that meet), in
 * another order, which nothing reading the graph goes by. Undefined when the map cannot say: two parts in one cell (a
 * copy in a bay over another part, say), or a part too far out for its cells' numbers.
 */
function touchingOf(robot: Robot, live: readonly PartInstance[], index: ReadonlyMap<string, number>, cells: CellsKept[]): number[][] | undefined {
  const at = cellsOfRobot(robot);
  let count = 0;
  for (const part of robot.parts.values()) {
    if (!(Math.abs(part.x) < KEY_REACH && Math.abs(part.y) < KEY_REACH)) return undefined;
    count += keptCellsOf(part).keys.length;
  }
  if (count !== at.size) return undefined;
  const next: number[][] = live.map(() => []);
  for (let i = 0; i < live.length; i++) {
    const part = live[i] as PartInstance;
    const k = keptCellsOf(part);
    cells.push(k);
    const mine = next[i] as number[];
    for (let c = 0; c < k.keys.length; c++) {
      const key = k.keys[c] as number;
      for (const f of (k.entries[c] as { faces: readonly Face[] }).faces) {
        const d = faceDir(f);
        const there = at.get(key + d.x * 65536 + d.y);
        if (there === undefined || there.part === part) continue;
        // Each pair once, from its first part's side: the rule is the same from both.
        const j = index.get(there.part.id);
        if (j === undefined || j < i || !there.faces.includes(opposite(f)) || mine.includes(j)) continue;
        mine.push(j);
        (next[j] as number[]).push(i);
      }
    }
  }
  return next;
}

/** Which of `live` attach to which, by assembling them. */
function assembledOf(live: readonly PartInstance[], root: number): number[][] {
  const next: number[][] = live.map(() => []);
  const a = assembleParts(live, live[root]?.id);
  for (let i = 0; i < a.pairs.length; i += 2) {
    const x = a.pairs[i] as number;
    const y = a.pairs[i + 1] as number;
    (next[x] as number[]).push(y);
    (next[y] as number[]).push(x);
  }
  return next;
}

/**
 * A part just landed on the robot (`finishBuild`), whose attach graph was up to date: the graph takes it, as one more
 * part at the end, with the pairs it makes, and so does the welder's reach kept for it. Order inside the graph is
 * nothing anyone reads (only which parts, and the root), so it is the graph a fresh one would be. Dropped instead when
 * the part changes more than that: sealed in a bay, the core, or no live core to root it.
 */
function growGraph(robot: Robot, graph: AttachGraph, part: PartInstance): void {
  const core = robot.primaryCoreId;
  if (!graph.byCells || core === undefined || graph.index.get(core) !== graph.root || part.id === core || part.loose === true || (part.holding === true && part.holds !== undefined) || graph.scopes?.has(part.tags[0] ?? '') === true) {
    attachGraphs.delete(robot);
    return;
  }
  const at = cellsOfRobot(robot);
  const n = graph.live.length;
  const k = keptCellsOf(part);
  if (!(Math.abs(part.x) < KEY_REACH && Math.abs(part.y) < KEY_REACH) || at.get(k.keys[0] as number)?.part !== part) {
    attachGraphs.delete(robot);
    return;
  }
  const mine: number[] = [];
  graph.live.push(part);
  graph.index.set(part.id, n);
  graph.next.push(mine);
  graph.dead.push(0);
  graph.alive++;
  graph.cells.push(k);
  graph.tail.push(n);
  for (let c = 0; c < k.keys.length; c++) {
    const key = k.keys[c] as number;
    for (const f of (k.entries[c] as { faces: readonly Face[] }).faces) {
      const d = faceDir(f);
      const there = at.get(key + d.x * 65536 + d.y);
      if (there === undefined || there.part === part) continue;
      const j = graph.index.get(there.part.id);
      if (j === undefined || !there.faces.includes(opposite(f)) || mine.includes(j)) continue;
      mine.push(j);
      (graph.next[j] as number[]).push(n);
    }
  }
  graph.parts = robot.parts;
  graph.size = robot.parts.size;
  const kept = reachKept.get(graph);
  if (kept === undefined) return;
  // The welder's reach with the part: it is reached from a reached part no sale is on, and so is all it leads to.
  if (robot.repair?.jobs.some((j) => j.kind === 'scrap' && j.part === part.id) === true) {
    reachKept.delete(graph);
    return;
  }
  const reached = new Uint8Array(n + 1);
  reached.set(kept.w.reached);
  const selling = new Uint8Array(n + 1);
  selling.set(kept.w.selling);
  if (mine.some((j) => reached[j] === 1 && selling[j] === 0)) {
    reached[n] = 1;
    const queue = [n];
    for (let q = 0; q < queue.length; q++) {
      for (const j of graph.next[queue[q] as number] as number[]) {
        if (reached[j] === 1 || graph.dead[j] === 1) continue;
        reached[j] = 1;
        if (selling[j] === 0) queue.push(j);
      }
    }
  }
  reachKept.set(graph, { key: kept.key, w: { graph, reached, selling } });
}

/** What the welder reaches: see `welderReach`. */
interface WelderReach {
  graph: AttachGraph;
  /** By the graph's index: 1 for a part the welder reaches. */
  reached: Uint8Array;
  /** By the graph's index: 1 for a part being sold (and the one `welderReach` was asked to treat so). */
  selling: Uint8Array;
}

/**
 * The parts the welder reaches (Logan, 2026-11-18): every part joined to the core through parts no sale is under way
 * on. A part being sold is reached but leads nowhere, like a branch being sawed: what hangs on only through it stays on
 * the robot and works, but nothing is made on it, sold or healed until that sale is done, and no sale may start that
 * would leave a sale or a build past it. Any number of branches may be sawed at once. Until then two sales of
 * different lengths could strand a part mid sale: titan-morph's plates sold round a reactor still being sold, and the
 * reactor fell with its juice. `cut` is one more part, by index, to treat as being sold.
 */
function welderReach(robot: Robot, cut?: number): WelderReach {
  const graph = attachGraph(robot);
  const { live, index, root, next, dead } = graph;
  // Without `cut` the answer depends only on the graph and the parts being sold: kept for the next order of the look
  // (a titan heals up to 16 parts a look, each asking it of 3000 parts). Callers only read it.
  let key: string | undefined;
  if (cut === undefined) {
    key = '';
    for (const job of robot.repair?.jobs ?? []) {
      const i = job.kind === 'scrap' ? index.get(job.part) : undefined;
      if (i !== undefined) key += `${i},`;
    }
    const had = reachKept.get(graph);
    if (had && had.key === key) return had.w;
  }
  const selling = new Uint8Array(live.length);
  for (const job of robot.repair?.jobs ?? []) {
    const i = job.kind === 'scrap' ? index.get(job.part) : undefined;
    if (i !== undefined) selling[i] = 1;
  }
  if (cut !== undefined) selling[cut] = 1;
  const reached = new Uint8Array(live.length);
  if (live.length === 0) return { graph, reached, selling };
  reached[root] = 1;
  const queue = selling[root] === 1 ? [] : [root];
  for (let k = 0; k < queue.length; k++) {
    for (const j of next[queue[k] as number] as number[]) {
      if (reached[j] === 1 || dead[j] === 1) continue;
      reached[j] = 1;
      if (selling[j] === 0) queue.push(j);
    }
  }
  const w = { graph, reached, selling };
  if (key !== undefined) reachKept.set(graph, { key, w });
  return w;
}

/** `welderReach` of a graph with no extra cut, by the parts being sold then (their indices, in job order). Derived, never hashed. */
const reachKept = new WeakMap<AttachGraph, { key: string; w: WelderReach }>();

/** Most parts `spare` looks at in one call: each costs a walk over the whole robot. */
const SPARE_MOST = 200;

/**
 * `spare(ids)`: of these parts, in the order given, the ones the robot can give up and stay in one piece. Each is
 * taken if, with it and every one taken before it gone, all its other parts still hold to its core (else its first
 * part) through the faces they are attached by: so a script scrapping for juice never cuts itself in two. A part that
 * is not its own, or held in a bay, is left out; so are the copies its bays hold, which are not part of it.
 */
function spareParts(robot: Robot, arg: unknown): string[] | string {
  if (!Array.isArray(arg) || !arg.every((id) => typeof id === 'string')) return 'spare(): give it a list of part ids';
  if (arg.length > SPARE_MOST) return `spare(): at most ${SPARE_MOST} parts a call`;
  const { live, index, root, next, dead } = attachGraph(robot);
  if (live.length === 0) return [];
  // What holds to the root now: a part already cut off does not count against a sale. A part being scrapped leads
  // nowhere (else two sales a look apart, each fine alone, cut it in two together: Anvil-rw lost 4 reactors so), but
  // it must stay reached until it is done: a sale that would strand it is the welder's to refuse (`welderReach`).
  const selling = new Uint8Array(live.length);
  for (const job of robot.repair?.jobs ?? []) {
    const i = job.kind === 'scrap' ? index.get(job.part) : undefined;
    if (i !== undefined && i !== root) selling[i] = 1;
  }
  const candidates = (arg as string[]).map((id) => index.get(id) ?? -1);
  return spareIndices(next, root, selling, candidates, dead).map((k) => (arg as string[])[k] as string);
}

/** Scratch for `spareIndices`, grown as needed and reused: no candidate allocates. Derived, never hashed. */
let spareMark = new Int32Array(0);
let spareWho = new Int32Array(0);
let spareAfter = new Int32Array(0);
let spareStamp = 0;

/**
 * `spare()` on a graph by index: of `candidates` (graph indices, -1 for none), in order, the positions of those taken.
 * `selling[i]` marks parts being sold (the root never counts as one), `absent[i]` parts not there at all (never the
 * root, and never a candidate: they have no id). A candidate is taken if, with it and every one
 * taken before it gone, a walk from the root counting what it reaches (the parts not gone it passes, and the parts
 * being sold it stops at) finds one less: every other part still holds to the root, and every part being sold that
 * touched them still does.
 *
 * Worked out without that walk for each candidate (it was one per candidate, up to 200 a call over a titan's 3000
 * parts): one walk for what holds now, then per candidate only its neighbors, and searches from its held neighbors all
 * at once that stop as soon as they have all met (taken) or one has run dry short of the others (not). A held part's
 * neighbors not gone are held too, so the searches never leave what holds.
 */
export function spareIndices(next: readonly (readonly number[])[], root: number, selling: Uint8Array, candidates: readonly number[], absent?: readonly number[]): number[] {
  const n = next.length;
  const out: number[] = [];
  if (n === 0) return out;
  // gone: being sold or taken. held: reached by the walk from the root through parts not gone.
  const gone = new Uint8Array(n);
  const sold = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (selling[i] === 1 && i !== root) gone[i] = sold[i] = 1;
  // A part no longer there (dead in the graph) is gone and counts for nothing, as a part taken does.
  if (absent) for (let i = 0; i < n; i++) if (absent[i] === 1 && i !== root) gone[i] = 1;
  const held = new Uint8Array(n);
  const walk = new Int32Array(n);
  let tail = 0;
  held[root] = 1;
  walk[tail++] = root;
  for (let q = 0; q < tail; q++) {
    for (const j of next[walk[q] as number] as readonly number[]) {
      if (held[j] === 1 || gone[j] === 1) continue;
      held[j] = 1;
      walk[tail++] = j;
    }
  }
  if (spareMark.length < n) {
    spareMark = new Int32Array(n);
    spareWho = new Int32Array(n);
    spareAfter = new Int32Array(n);
    spareStamp = 0;
  }
  const mark = spareMark;
  const who = spareWho;
  const after = spareAfter;
  /** Per search (one per held neighbor): its queue's first and last part (chained through `after`), and the search it merged into. */
  const first: number[] = [];
  const last: number[] = [];
  const up: number[] = [];
  const top = (a: number): number => {
    let r = a;
    while (up[r] !== r) r = up[r] as number;
    while (up[a] !== r) {
      const b = up[a] as number;
      up[a] = r;
      a = b;
    }
    return r;
  };
  /** Whether the held neighbors `from` of `without` reach each other without it. */
  const meet = (without: number, from: readonly number[]): boolean => {
    if (++spareStamp >= 0x7fffffff) {
      mark.fill(0);
      spareStamp = 1;
    }
    const now = spareStamp;
    first.length = 0;
    last.length = 0;
    up.length = 0;
    for (const s of from) {
      if (mark[s] === now) continue;
      mark[s] = now;
      who[s] = first.length;
      after[s] = -1;
      up.push(first.length);
      first.push(s);
      last.push(s);
    }
    const searches = first.length;
    let apart = searches;
    while (apart > 1) {
      for (let a = 0; a < searches; a++) {
        const v = first[a] as number;
        if (v < 0) continue;
        first[a] = after[v] as number;
        if ((first[a] as number) < 0) last[a] = -1;
        const mine = top(a);
        for (const w of next[v] as readonly number[]) {
          if (w === without || gone[w] === 1) continue;
          if (mark[w] !== now) {
            mark[w] = now;
            who[w] = a;
            after[w] = -1;
            if ((last[a] as number) < 0) first[a] = w;
            else after[last[a] as number] = w;
            last[a] = w;
            continue;
          }
          const theirs = top(who[w] as number);
          if (theirs === mine) continue;
          up[theirs] = mine;
          if (--apart === 1) return true;
        }
      }
      // A search run dry, and every search merged into it too, has found all it reaches: the rest are not there.
      for (let a = 0; a < searches; a++) {
        if (top(a) !== a) continue;
        let going = false;
        for (let b = 0; b < searches && !going; b++) if ((first[b] as number) >= 0 && top(b) === a) going = true;
        if (!going) return false;
      }
    }
    return true;
  };
  const near: number[] = [];
  for (let k = 0; k < candidates.length; k++) {
    const i = candidates[k] as number;
    if (i < 0 || i === root || gone[i] === 1) continue;
    // Not held: losing it changes nothing the walk counts, which must find one less.
    if (held[i] === 0) continue;
    // A part being sold it touches must still touch a held part other than it, else the walk stops at it no more.
    let ok = true;
    near.length = 0;
    for (const s of next[i] as readonly number[]) {
      if (gone[s] === 0) {
        near.push(s);
        continue;
      }
      if (sold[s] === 0) continue;
      ok = false;
      for (const w of next[s] as readonly number[]) {
        if (w !== i && gone[w] === 0 && held[w] === 1) {
          ok = true;
          break;
        }
      }
      if (!ok) break;
    }
    if (!ok) continue;
    // Its held neighbors must reach each other without it: then every held part still reaches the root (one did
    // through it), and none is left behind.
    if (near.length > 1 && !meet(i, near)) continue;
    gone[i] = 1;
    held[i] = 0;
    out.push(k);
  }
  return out;
}

/** `lost(opts)`: the lost parts in blueprint order, those named by `of` (ids, types, or tags), those `touching` if asked. */
function lostParts(host: RepairHost, robot: Robot, opts: unknown): LostPart[] | string {
  const o = (opts ?? {}) as { of?: unknown; touching?: unknown };
  if (typeof o !== 'object' || Object.keys(o).some((k) => k !== 'of' && k !== 'touching')) return "lost(): the options are 'of' and 'touching'";
  const of = o.of === undefined ? undefined : new Set(Array.isArray(o.of) ? (o.of as unknown[]) : [o.of]);
  const out: LostPart[] = [];
  if (of !== undefined && of.size === 0) return out;
  const placedParts = robot.blueprint.parts;
  // A piece that broke off may only make what was placed as its own scope (`mayMake`): only those are walked (a gunship
  // of 25 parts walked its titan's 971 every look). The robot itself may only make what it was spawned with (before its
  // first bay copy) and what it made: not the tens of thousands of copies its bays made since.
  const only = robot.brokeFrom !== undefined ? (robot.scope !== undefined ? placedInScope(placedParts, robot.scope) : NONE_PLACED) : undefined;
  const own = only === undefined ? ownPlaced(robot) : undefined;
  const look = (index: number): void => {
    const placed = placedParts[index] as PlacedPart;
    if (!mayMake(robot, placed, index)) return;
    if (of && !of.has(placed.id) && !of.has(placed.part) && !placed.tags.some((t) => of.has(t))) return;
    const touching = homeOf(host.registry, robot, placed) !== undefined;
    if (o.touching === true && !touching) return;
    const c = placedCosts(host.registry, placed);
    out.push({ id: placed.id, type: placed.part, tags: placed.tags, x: placed.x, y: placed.y, rot: placed.rot, juice: c.juice, create: c.create, heal: c.heal, seconds: c.seconds, touching });
  };
  if (only) for (let k = 0; k < only.length; k++) look(only[k] as number);
  else if (own) {
    for (let i = 0; i < own.spawned; i++) look(i);
    for (const i of own.made) look(i);
  } else for (let i = 0; i < placedParts.length; i++) look(i);
  return out;
}

/**
 * Where in the layout `build(id)` may make again for a robot that did not break off (`mayMake`): every place before
 * `spawned` (its first bay copy), then `made`, the places of the parts it made past that, ascending. Undefined to walk
 * the whole layout.
 */
function ownPlaced(robot: Robot): { spawned: number; made: readonly number[] } | undefined {
  const placedParts = robot.blueprint.parts;
  const spawned = Math.min(placedParts.length, robot.firstCopy ?? placedParts.length);
  const made = robot.repair?.made;
  if (made === undefined || made.size === 0) return { spawned, made: NONE_PLACED };
  if (spawned === placedParts.length) return { spawned, made: NONE_PLACED };
  // A layout with an id twice could have a made part's id in more than one place: walked whole, as before.
  if (placedIndexOf(placedParts).dupes) return undefined;
  const later: number[] = [];
  for (const id of made) {
    const i = placedAt(placedParts, id);
    if (i !== undefined && i >= spawned) later.push(i);
  }
  later.sort((x, y) => x - y);
  return { spawned, made: later };
}

/** A job as a script reads it from `job()` and `jobs()`, seconds left on it included. */
function jobReading(host: RepairHost, robot: Robot, job: RepairJob | undefined): unknown {
  if (!job) return null;
  if (job.kind !== 'heal') return { kind: job.kind, part: job.part, left: job.left * host.dt, seconds: job.ticks * host.dt };
  const part = robot.parts.get(job.part);
  const gained = part ? job.to - part.health / part.def.health : 0;
  return { kind: job.kind, part: job.part, left: (gained / job.rate) * host.dt, seconds: host.dt / job.rate };
}

/**
 * A script's call: an order or a reading, its arguments as JSON text. The answer is JSON text; a line starting with '!'
 * is what is wrong with the options, which the prelude logs.
 */
export function repairCall(host: RepairHost, robot: Robot, op: string, text: string): string {
  let arg: unknown;
  try {
    arg = JSON.parse(text);
  } catch {
    return `!${op}(): the options could not be read`;
  }
  const args = Array.isArray(arg) ? (arg as unknown[]) : [];
  const id = String(args[0]);
  switch (op) {
    case 'scrap':
      return JSON.stringify(scrap(host, robot, id));
    case 'build':
      return JSON.stringify(build(host, robot, id));
    case 'heal':
      return JSON.stringify(heal(host, robot, id, typeof args[1] === 'number' && Number.isFinite(args[1]) ? args[1] : 1));
    case 'stop':
      stop(robot, typeof args[0] === 'string' ? args[0] : undefined);
      return 'null';
    case 'tank':
      return JSON.stringify(robot.repair?.tank ?? 0);
    case 'job':
      return JSON.stringify(jobReading(host, robot, robot.repair?.jobs[0]));
    case 'jobs':
      // `free` is filled in by the prelude: the orders the script has left this tick, the one limit on starting jobs.
      return JSON.stringify({ jobs: (robot.repair?.jobs ?? []).map((j) => jobReading(host, robot, j)) });
    case 'lost': {
      const list = lostParts(host, robot, arg);
      return typeof list === 'string' ? `!${list}` : JSON.stringify(list);
    }
    case 'own':
      return host.own(robot, arg);
    case 'spare': {
      const list = spareParts(robot, arg);
      return typeof list === 'string' ? `!${list}` : JSON.stringify(list);
    }
    case 'make':
      return JSON.stringify(make(host, robot, args[0], false));
    case 'canMake':
      return JSON.stringify(make(host, robot, args[0], true));
    case 'forget': {
      const list = forget(robot, args[0]);
      return typeof list === 'string' ? `!${list}` : JSON.stringify(list);
    }
    case 'module': {
      const list = moduleParts(host, robot, arg);
      return typeof list === 'string' ? `!${list}` : JSON.stringify(list);
    }
    default:
      return 'null';
  }
}

/** A job as the app draws it, and how far along it is, 0 to 1. */
export interface RepairView {
  robot: number;
  kind: RepairKind;
  part: string;
  /** The body it is on, its cells in the world, and that body's angle. */
  body: number;
  cells: { x: number; y: number }[];
  angle: number;
  done: number;
  /** How long the job is from start to end, s. */
  seconds: number;
}

/** Every job under way, for drawing and sound. Read only. */
export function repairViews(host: RepairHost): RepairView[] {
  const out: RepairView[] = [];
  for (const robot of host.robots) {
    for (const job of robot.repair?.jobs ?? []) {
      const at = job.placed ? robot.parts.get(job.home ?? '') : robot.parts.get(job.part);
      if (!at || !robot.groups[at.group]) continue;
      const pose = host.pose(robot, at);
      const c = cos(pose.angle);
      const s = sin(pose.angle);
      const cells = (job.placed ? placedCells(host.registry, job.placed) : cellsOf(at)).map((cell) => {
        const dx = cell.x - at.x;
        const dy = cell.y - at.y;
        return { x: pose.x + c * dx - s * dy, y: pose.y + s * dx + c * dy };
      });
      out.push({ robot: robot.id, kind: job.kind, part: job.part, body: robot.groups[at.group]?.bodyId as number, cells, angle: pose.angle, done: job.ticks > 0 ? 1 - job.left / job.ticks : at.health / at.def.health, seconds: job.ticks > 0 ? job.ticks * host.dt : host.dt / job.rate });
    }
  }
  return out;
}

/**
 * What repair adds to the state hash. A robot that never got an order through adds nothing. `tick` is the next tick,
 * when the parts still too lately in use to heal (`busyTicks`) are hashed with what they have left; none adds nothing.
 */
export function hashRepairs(h: StateHasher, robots: readonly Robot[], tick: number, dt: number): void {
  for (const robot of robots) {
    const r = robot.repair;
    if (!r) continue;
    h.addString('repair');
    h.addInt(robot.id);
    h.addF64(r.tank);
    for (const part of partLists(robot).busy) {
      const left = busyTicks(part, tick, dt);
      if (left === 0) continue;
      h.addString('busy');
      h.addString(part.id);
      h.addInt(left);
    }
    h.addInt(r.jobs.length);
    for (const j of r.jobs) {
      h.addString(j.kind);
      h.addString(j.part);
      h.addInt(j.left);
      h.addF64(j.paid);
      h.addF64(j.to);
    }
    // Nanotech: only once a robot has made something, so robots that never do hash as before.
    if (r.next !== undefined) {
      h.addString('made');
      h.addInt(r.next);
      h.addInt(r.made?.size ?? 0);
      for (const id of r.made ?? []) h.addString(id);
    }
  }
}
