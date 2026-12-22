import type { Blueprint } from '../blueprint/types';
import type { BodyId, JointId } from '../physics/PhysicsWorld';
import type { Face, FootprintCell, PartDef, Rotation } from '../parts/types';
import type { RepairState } from '../repair/repair';
import type { GunSight } from '../weapons/shells';
import type { PartStatus } from '../damage/status';

/** A placed part in a spawned robot. */
export interface PartInstance {
  id: string;
  readonly def: PartDef;
  /** Blueprint cell. */
  readonly x: number;
  readonly y: number;
  readonly rot: Rotation;
  tags: string[];
  health: number;
  /** Faces (after rotation) this part no longer attaches through: a fired decoupler's release face, a loose copy's outer faces. */
  cut?: Face[];
  /** A rotator's aim: radians relative to its base, within its range. */
  aim?: number;
  /** Servo: how fast a servo's aim is moving, rad/s (its profile speeds up and brakes). Undefined until a servo runs. */
  aimRate?: number;
  /** A sensor part (M8) or radio (Batch): whether it was switched on and powered on the last tick. Undefined until it first runs (sees). */
  sensing?: boolean;
  /**
   * A core's messages from other cores (M8), oldest first, at most 16: its scripts see those sent before this tick,
   * then they are gone. A dormant core keeps them until it wakes. `data` is the JSON text.
   */
  inbox?: { from: string; tick: number; data: string; robot?: number }[];
  /**
   * M10: for a part whose def has `arming`, whether it is armed (set by the blueprint's `armed`, or for good once its
   * `arm` input goes above 0.5). Undefined for other parts. Unarmed, it does not explode, its fuze is off, and a
   * warhead ignores `detonate`.
   */
  armed?: boolean;
  /**
   * M11: for a part whose def has `decoy`, the ticks it has left to burn once lit (counting down to 0, when it is
   * destroyed). Undefined until lit. Batch: the same for a jammer pod (a part whose def has `jammer`): the ticks it has
   * left to jam.
   */
  burn?: number;
  /** M11: the robot a lit decoy stands in for: the one it was part of when it was lit. */
  decoyOf?: number;
  /** M12: for a part with grips (a fabricator bay), whether its grips hold what touches them. Undefined for others. */
  holding?: boolean;
  /**
   * M12: a fabricator bay's build: how far along the item it is making is (0 to 1, reset when the item is finished),
   * how many it has finished so far (names each item's scope), and the scope of the item it holds. Undefined for other
   * parts.
   */
  progress?: number;
  built?: number;
  holds?: string;
  /**
   * A fabricator bay held idle this tick by its `make` input at 0 (Logan, 2026-11-26): it starts and works on nothing,
   * so it is not in use and can be healed (a bay just made comes at 1 percent). Undefined for other parts.
   */
  paused?: boolean;
  /**
   * M12: a part of a copy whose bay was sold while it held it (`repair.ts`, `loosen`): loose for good. It stays
   * sealed (`sealedParts`: no power, no pool, no script may scrap or heal it), a core among them never wakes
   * (`rebuildRobot`), and the faces that led out of the copy were cut, so it fell off as a piece of its own and nothing
   * made later joins it. Undefined for every other part. Hashed once set.
   */
  loose?: boolean;
  /** A reactor's heat (0 to 1) and what it made last tick as times its rating. Undefined is 0. Hashed for reactors. */
  heat?: number;
  load?: number;
  /** Killed by a reactor's heat: said on its `partDestroyed`. Transient, never hashed. */
  cooked?: boolean;
  /**
   * How burnt out a part with `fuse` is, 0 to 1, from a reactor's heat. Undefined is 0. Nothing to do with its health:
   * at 1 it has no charge and no capacity (`stored` undefined) and stays on as structure. Hashed once set.
   */
  burnt?: number;
  /**
   * The last tick the part was in use (any of its def's `busy` channels not 0), for the rule that a part cannot be
   * healed until 1 s after (`repair/repair.ts`). Undefined for a part never in use. Hashed with repair while it counts.
   */
  lastBusy?: number;
  /**
   * Conditions that last a while (limp's sputter, an ion hit): see `damage/status.ts`. Undefined for a part never in
   * one, so a world where nothing sets it hashes as before. Hashed once set.
   */
  status?: PartStatus;
  /** M13: a gun's ticks until it may fire again (undefined is 0: ready). */
  cooldown?: number;
  /**
   * Heat (world rule): how hot a part with a `heat` block is, as a share of what it holds (0 cold, 1 full: it works not
   * at all). A radiator's is what its chunk's radiators run at (drawn, not state). Undefined while the rule is off. Hashed
   * for parts with `heat` once set.
   */
  temp?: number;
  /** M14: the share of its energy a laser was granted this tick (0 when it is not firing). Hashed for lasers. */
  beam?: number;
  /** Terrain: how hard a drill grinds this tick (its `on` times its grant), 0 when off. */
  drill?: number;
  /** Terrain: 1 when a drill ground something last tick, else 0 (its `biting` output). */
  biting?: number;
  /** M14: the part a laser burned last tick, as `robot:part` (empty when none), so a new target logs `laserBurn` once. Hashed for lasers. */
  burning?: string;
  /**
   * M15: a charged gun's charge: where it stands (`WIND`), seconds charged, ticks held full or left dead, what it
   * does on this tick's weapon pass (`WIND_ACT`, back to none once done), and the joules it really took from the pool
   * for this charge (`paid`: what a drain gives back; nothing for seconds charged under Unlimited energy). Hashed for parts with a `cannon` block.
   */
  wind?: { phase: number; level: number; timer: number; act: number; paid: number };
  /** M13: what a gun's sight (M14: or a laser's) saw after the last physics step. Undefined until it first looks. Derived, not hashed. */
  sight?: GunSight;
  /** Batch: a charge that was set off this tick (by an enemy near or `detonate`) and blasts as it is destroyed. Transient, never hashed. */
  fired?: boolean;
  /** What a container part (one with `resource` in its def) holds now. Starts full. Undefined for other parts, and one burnt out. */
  stored?: number;
  /**
   * Combine: a dock port's state, written by the world's dock pass once a tick (`world/dock.ts`).
   * Undefined for other parts and for a port that never latched or docked. Hashed once set.
   */
  dock?: DockState;
  /**
   * Combine: on a guest's core while it is docked into another robot: who it was, so it wakes as itself when its piece
   * comes off (its name, its scope in the host, its team, and its blueprint's own `remote` and `limbsPass`, which the
   * host's blueprint does not carry). Hashed once set.
   */
  guestOf?: { name: string; scope: string; team: number; remote?: true; limbsPass?: true };
  /** M12: the part's cells when they differ from its def's (a stretchy part placed at another size). */
  readonly footprint?: FootprintCell[];
  /** The robot it was last listed under (`partLists`): the one holding it, once that robot's lists are up to date. Derived, never hashed. */
  holder?: Robot;
  /** Index of the body group that owns this part. */
  group: number;
  /**
   * Stress: fatigue (0 to 1) of this part's seams to later parts, by the other part's id. Only under the
   * `structure` world rule; hashed then.
   */
  strain?: Map<string, number>;
  /** Offset of this part's cell from its group's origin cell, in meters (body frame). */
  localX: number;
  localY: number;
}

/** Combine: a dock port's state (`PartInstance.dock`). */
export interface DockState {
  /** 1 while another port of the same robot sits face to face on its clamp face: the two are docked. */
  docked: number;
  /** 1 while its magnets pull another port. */
  pulling: number;
  /** The share of its power the port got this tick: its half of the pull scales by it. */
  grant: number;
  /** 1 while a latched port of another robot is in seek range; its range (m), bearing (radians, world), and the way its face looks (radians, world). */
  open: number;
  range: number;
  bearing: number;
  facing: number;
  /** Seconds left in which it pulls nothing, after it came undocked: a released robot gets clear first. */
  rest: number;
  /** For drawing: the pulled pair's two ends (world). Not hashed. */
  toX?: number;
  toY?: number;
  fromX?: number;
  fromY?: number;
}

/** The parts that share one rigid body. */
export interface BodyGroup {
  index: number;
  bodyId: BodyId;
  originId: string;
  partIds: string[];
  joint?: {
    partId: string;
    parentGroup: number;
    jointId: JointId;
    /** Joint anchor in the parent body's frame; the child's anchor is its origin. */
    anchorParentX: number;
    anchorParentY: number;
  };
}

/** A connected set of parts: the unit of control, power, and splitting. */
export interface Chunk {
  partIds: string[];
  groups: number[];
  /** First core in blueprint order, if any. Without one the chunk is debris. */
  coreId?: string;
}

/** A spawned blueprint instance. Read-only for render and UI. */
export interface Robot {
  id: number;
  name: string;
  blueprint: Blueprint;
  spawnTick: number;
  spawnX: number;
  spawnY: number;
  /** Which side the robot fights for (M8). 0 is the player's, 1 the enemy; a number so more sides need no new format. Pieces keep their parent's. */
  team: number;
  /** Its live parts, in blueprint order: rebuilds and the state hash go by this order. */
  parts: Map<string, PartInstance>;
  groups: BodyGroup[];
  chunks: Chunk[];
  /** The part the robot was placed by: the primary core, or the first part of a core-less blueprint. */
  rootId: string;
  /** The active core: the primary core, or a core that woke when its piece broke off (`04`). */
  primaryCoreId?: string;
  /** Bumped whenever the robot's bodies are rebuilt (damage, a split), so views rebuild their sprites. */
  version: number;
  /** For a piece that broke off another robot: that robot's id. */
  brokeFrom?: number;
  /** A piece whose single dormant core woke up: it runs that core's own controls from `cores` if it has any (M7), else its parts' auto controls (`04`). */
  woke?: true;
  /** A woken piece's scope in the blueprint (`bay3`, `missile1`), if its core has one. It keeps it when that core is gone. */
  scope?: string;
  /** How many of its blueprint's parts it was spawned with, once a bay has added any: copies are not rebuilt (`repair.ts`). */
  firstCopy?: number;
  /**
   * Parts that left it through a decoupler firing: not lost, let go, so it cannot rebuild them (`repair.ts`). Never
   * hashed: it follows from the firing, which is.
   */
  letGo?: Set<string>;
  /** How many copies each of its bays has made, by part id: a rebuilt bay counts on from there, or its next copy takes the name of its first (`repair.ts`). */
  madeBy?: Map<string, number>;
  /** Its repair tank and jobs (`repair/repair.ts`), from the first order its script got through. */
  repair?: RepairState;
}
