import type { PartDef } from '../parts/types';
import type { PartInstance, Robot } from './Robot';

/**
 * A robot's parts by what the tick does with them, each list in the robot's part order, so a pass over one kind of
 * part looks at those parts only instead of every part of every robot (two titans: 6000 parts, ten passes a tick).
 * Derived, never hashed. Good while the robot is as it was: its `version`, its map of parts and that map's size, as
 * for a behavior list.
 */
export interface PartLists {
  version: number;
  parts: Robot['parts'];
  size: number;
  /** Every part. */
  all: PartInstance[];
  /**
   * The ids of the parts of copies its bays hold, and of loose ones (`sealedParts`). They are off: no part of a copy in here is in a pool
   * or in the lists below that feed one, and each asks for power in vain.
   */
  sealed: ReadonlySet<string>;
  /** Parts `armParts` looks at: smoke pods, decoys, jammers, and parts that need arming. */
  arming: PartInstance[];
  solar: PartInstance[];
  reactors: PartInstance[];
  /** What a reactor's heat burns out first (`World.fry`). */
  fuses: PartInstance[];
  charges: PartInstance[];
  guns: PartInstance[];
  lasers: PartInstance[];
  cannons: PartInstance[];
  /** Terrain: drills. */
  drills: PartInstance[];
  grapples: PartInstance[];
  /** Air: parachutes and balloons, the parts whose def has a `canopy` (`world/canopy.ts`). */
  canopies: PartInstance[];
  /** Parts whose def lists `busy` channels: what `markBusy` looks at. */
  busy: PartInstance[];
  /** Its body groups, in the order its parts first name them. */
  groups: number[];
  /** A velocity change in one step at or under this sets off none of its fuzes (`checkImpacts`). Crash damage has its own gate (`contactCrash`). */
  shrugsOff: number;
}

const kept = new WeakMap<Robot, PartLists>();

export function partLists(robot: Robot): PartLists {
  const had = kept.get(robot);
  if (had && had.version === robot.version && had.parts === robot.parts && had.size === robot.parts.size) return had;
  const lists: PartLists = { version: robot.version, parts: robot.parts, size: robot.parts.size, all: [], sealed: NO_PARTS, arming: [], solar: [], reactors: [], fuses: [], charges: [], guns: [], lasers: [], cannons: [], drills: [], grapples: [], canopies: [], busy: [], groups: [], shrugsOff: Infinity };
  const seen = new Set<number>();
  // One walk over the parts: what is sealed (`sealedParts`) is only known at its end, so the lists that leave sealed
  // parts out take every candidate here and drop the sealed ones after, keeping their order.
  let scopes: Set<string> | undefined;
  let loose = false;
  let lastDef: PartDef | undefined;
  let kind: DefKind = NO_KIND;
  for (const part of robot.parts.values()) {
    const def = part.def;
    if (part.holder !== robot) part.holder = robot;
    lists.all.push(part);
    if (part.holding === true && part.holds !== undefined) (scopes ??= new Set()).add(part.holds);
    if (part.loose === true) loose = true;
    // Parts of one def mostly come together: its kind is looked up once for the run.
    if (def !== lastDef) {
      kind = kindOf(def);
      lastDef = def;
    }
    const flags = kind.flags;
    if (flags !== 0) {
      if ((flags & ARMING) !== 0) lists.arming.push(part);
      if ((flags & SOLAR) !== 0) lists.solar.push(part);
      if ((flags & REACTOR) !== 0) lists.reactors.push(part);
      if ((flags & FUSE) !== 0) lists.fuses.push(part);
      if ((flags & CHARGE) !== 0) lists.charges.push(part);
      if ((flags & GUN) !== 0) lists.guns.push(part);
      if ((flags & LASER) !== 0) lists.lasers.push(part);
      if ((flags & CANNON) !== 0) lists.cannons.push(part);
      if ((flags & GRAPPLE) !== 0) lists.grapples.push(part);
      if ((flags & DRILL) !== 0) lists.drills.push(part);
      if ((flags & CANOPY) !== 0) lists.canopies.push(part);
      if ((flags & BUSY) !== 0) lists.busy.push(part);
    }
    if (!seen.has(part.group)) {
      seen.add(part.group);
      lists.groups.push(part.group);
    }
    // The least of every def's speeds, in any grouping: the same number.
    lists.shrugsOff = Math.min(lists.shrugsOff, kind.shrugsOff);
  }
  const sealed = sealedParts(robot, scopes, loose);
  lists.sealed = sealed;
  if (sealed.size > 0) {
    lists.solar = lists.solar.filter((p) => !sealed.has(p.id));
    lists.reactors = lists.reactors.filter((p) => !sealed.has(p.id));
    lists.fuses = lists.fuses.filter((p) => !sealed.has(p.id));
  }
  kept.set(robot, lists);
  return lists;
}

const NO_PARTS: ReadonlySet<string> = new Set();

const ARMING = 1;
const SOLAR = 2;
const REACTOR = 4;
const FUSE = 8;
const CHARGE = 16;
const GUN = 32;
const LASER = 64;
const CANNON = 128;
const GRAPPLE = 256;
const BUSY = 512;
const DRILL = 1024;
const CANOPY = 2048;

/** Which of the lists a def's parts go in (the flags above), and the least speed that sets off its fuze or charge. */
interface DefKind {
  flags: number;
  shrugsOff: number;
}

const NO_KIND: DefKind = { flags: 0, shrugsOff: Infinity };
const kinds = new WeakMap<PartDef, DefKind>();

/** A def's `DefKind`, worked out once per def: a def never changes. */
function kindOf(def: PartDef): DefKind {
  let k = kinds.get(def);
  if (!k) {
    let flags = 0;
    if (def.smoke !== undefined || def.decoy !== undefined || def.jammer !== undefined || def.arming === true) flags |= ARMING;
    if (def.solar !== undefined) flags |= SOLAR;
    if (def.reactor !== undefined) flags |= REACTOR;
    if (def.fuse === true) flags |= FUSE;
    if (def.charge !== undefined) flags |= CHARGE;
    if (def.gun !== undefined) flags |= GUN;
    if (def.laser !== undefined) flags |= LASER;
    if (def.cannon !== undefined) flags |= CANNON;
    if (def.grapple !== undefined) flags |= GRAPPLE;
    if (def.busy !== undefined) flags |= BUSY;
    if (def.drill !== undefined) flags |= DRILL;
    if (def.canopy !== undefined) flags |= CANOPY;
    k = { flags, shrugsOff: Math.min(def.impact?.speed ?? Infinity, def.charge?.crash ?? Infinity) };
    kinds.set(def, k);
  }
  return k;
}

/**
 * The parts of the copies this robot's bays hold (doc 05, Sealed bays), read off the bays, so a copy is free the moment
 * its bay lets go or is gone. A copy whose core runs this robot is the robot now (it woke in a piece that broke off
 * with its bay): there is nothing left to seal it from. A loose part (a copy whose bay was sold holding it) is sealed
 * for good, bay or no bay.
 */
function sealedParts(robot: Robot, scopes: Set<string> | undefined, loose: boolean): ReadonlySet<string> {
  // `scopes`: what its holding bays hold; `loose`: whether any part is loose (both found by `partLists`' walk).
  if (!scopes && !loose) return NO_PARTS;
  if (scopes) {
    const running = robot.primaryCoreId === undefined ? undefined : robot.parts.get(robot.primaryCoreId)?.tags[0];
    if (running !== undefined) scopes.delete(running);
  }
  const out = new Set<string>();
  for (const part of robot.parts.values()) if (part.loose === true || scopes?.has(part.tags[0] ?? '') === true) out.add(part.id);
  return out;
}
