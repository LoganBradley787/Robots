import { loadRapier } from '../physics/rapier';
import { partLists } from './partLists';
import { PhysicsWorld, type BodyId, type BodyState, type ShapeSpec } from '../physics/PhysicsWorld';
import { Prng } from '../rng/Prng';
import { StateHasher } from '../replay/StateHasher';
import { InputLog, type RobotMove, type TerrainEdit, type WorldChange } from '../replay/InputLog';
import { Controller } from '../control/controller';
import type { ControlledPart, ControlTrace, RobotInput } from '../control/types';
import { BEHAVIORS, type Behavior, type BehaviorContext, type OutputReads } from '../behaviors/registry';
import { allBindings, autoBindings } from '../control/autoControls';
import { drainHeld, fillContainers, fillHeld, grantFactor, heldTotals, poolTotals, type Container } from '../resources/pools';
import type { PlannedAction } from '../behaviors/registry';
import { ScriptRunner, type ScriptTickOutput } from '../script/runner';
import type { ScannedPart, ScriptContact, ScriptError, ScriptHost, ScriptInput, ScriptMark, ScriptServices, ScriptWrite } from '../script/types';
import type { Arena } from './arena';
import { groundOf, type Ground } from './ground';
import { contactFrame, extrasJson, HEADER, layoutJson, layoutPatch, numberCount, put, sameNames, SELF, type LayoutPart, type ScriptFrame, type ScriptLayout } from '../script/frame';
import { partSpec, partSpecsJson } from '../script/partSpec';
import { readScanOptions, scanAsks, scanFilter, scanIndex, selectScanned, type ScanIndex, type ScanOptions } from '../script/scanOptions';
import { sees, type SensorPose } from '../sensors/sight';
import { jammed, jamNear, type JamBubble } from '../sensors/jam';
import { SMOKE_DRIFT, smokeBlocks, type SmokeCloud } from '../sensors/smoke';
import type { ContactImpulse, TerrainBox } from '../physics/PhysicsWorld';
import { partWorldPose } from '../metrics/robotMetrics';
import { CRASH_BOX_HARDNESS, CRASH_FLOOR, CRASH_HARDNESS, CRASH_JOLT, CRASH_LANDED_SHARE, contactWork, crashFelt, crashFraction, crashHit, crashLoad, crashMass, crashWeight, nearestDistance } from './crash';
import { bakeTerrain, buildWorld, terrainGridOf, type WorldFile } from './WorldFile';
import { materialByChar, materialIndex } from '../terrain/materials';
import { DENT_SPEED, Terrain } from '../terrain/Terrain';
import { defaultRegistry, type PartRegistry } from '../parts/registry';
import { loadBlueprint, validateBlueprint } from '../blueprint/validate';
import { newPart, spawnRobot } from '../assembly/spawn';
import { partCells, rootPartId } from '../assembly/assemble';
import { placeBlueprint } from '../blueprint/place';
import { toFileJson } from '../blueprint/serialize';
import { buildSeconds, hollowAt, recipePlacement, recipeStats, scopeBase } from '../fabricate/recipe';
import { footprintMiddle, partMass } from '../parts/footprint';
import { rebuildRobot, type BodyMotion } from '../assembly/rebuild';
import { blastEffects, hotBlast, type BlastCell } from '../damage/explosion';
import { hashStatus } from '../damage/status';
import { ionDead, ionExpire, ionize, isElectric } from '../weapons/ion';
import { leakingParts, leakThisTick, limpFactor, limpSpread, sputtering } from '../damage/limp';
import { noise } from '../rng/noise';
import { faceDir, opposite, rotateCell, rotateFace } from '../parts/faces';
import type { ExplodeSpec, Face, JammerSpec, PartDef } from '../parts/types';
import type { BodyGroup, PartInstance, Robot } from './Robot';
import { BAY_CLEAR_EXIT, BAY_CLEAR_SPEED, bayClearAfterTicks, copyLeaveTicks } from './bayclear';
import { DEBRIS_REST_SECONDS, isUnderground, sweepDebris, UNDER_SURFACE } from './debris';
import { SIGHT, type GunSight, type IonShot, type Shell } from '../weapons/shells';
import type { Beam } from '../weapons/beams';
import { clearHeat, heatScale, runHeat } from './heat';
import { Canopies, type CanopyHost, type CanopyView } from './canopy';
import type { Bolt } from '../weapons/bolts';
import { compareText } from '../replay/compareText';
import { WIND_ACT } from '../behaviors/cannon';
import type { Binding, Blueprint, CoreControls, PlacedPart, ScriptSpec } from '../blueprint/types';
import { scopedView } from '../control/target';
import { Grapples, type GrappleHost, type RopeGround, type RopeHazard, type RopeView } from './grapple';
import { clampPose, dockParts, partner, runDocks, type DockHost, type Snap } from './dock';
import { dockFace } from '../behaviors/dock';
import { dockAll, dockTurn, guestAnchor, movePart, ownBlueprint, seamCuts, unscopeTags, unscoped } from '../assembly/absorb';
import { hashRepairs, juiceOf, repairCall, repairViews, runRepairs, type RepairHost, type RepairView, type RobotJuice } from '../repair/repair';
import { busyTicks, jobSeconds, scrapGives, healCost, worth, worthNow } from '../repair/numbers';
import { atan2, cos, hypot, powInt, sin } from '../math/fdlibm';
import { buildGraph, carryLoads, cellKey, fatigueStep, GROUND_GAP, MAX_SNAPS, pruneGone, SETTLE, shareGround, SNAP_NOW, solveGroup, spreadContacts, STRIDE, type Bond, type GroupGraph, type RobotGraph } from '../structure/structure';

export interface SpawnRecord {
  tick: number;
  name: string;
  at: { x: number; y: number };
  /** The raw blueprint as passed in. */
  blueprint: unknown;
  /** The robot's team (M8). Absent in replays made before teams, which means 0. */
  team?: number;
}

export interface SpawnOptions {
  /** 0 (the player's side, the default) or another team number. */
  team?: number;
}

/** Something that happened in the sim, for the UI and reports. Not part of the state hash. */
export type WorldEvent =
  | {
      tick: number;
      robot: number;
      kind: 'energyEmpty';
      /** Index of the chunk whose pool ran dry. */
      chunk: number;
    }
  | { tick: number; robot: number; kind: 'scriptCrashed'; script: string; error: ScriptError }
  /** A part reached 0 health and is gone. `x`, `y` is where its cell was; `exploded` when it set off a blast (M10). */
  | { tick: number; robot: number; kind: 'partDestroyed'; part: string; partType: string; x: number; y: number; exploded: boolean; burntOut?: true; cooked?: true }
  /** A blast went off (`robot` owned the part that exploded). */
  | { tick: number; robot: number; kind: 'explosion'; x: number; y: number; radius: number }
  /** Ion: a burst landed at (x, y), fired by robot `robot`; `parts` went dead, on these robots. */
  | { tick: number; robot: number; kind: 'ionBurst'; x: number; y: number; radius: number; parts: number; robots: number[] }
  /** A robot broke apart: it keeps one piece, the others are new robots. */
  | { tick: number; robot: number; kind: 'split'; pieces: number[] }
  /** A decoupler fired; `x`, `y` is the middle of its release face. */
  | { tick: number; robot: number; kind: 'decoupled'; part: string; x: number; y: number }
  /** Combine: a guest robot docked onto a port of `robot` (CLANK). `guest` is the guest's old robot id, gone now; its parts carry `scope`. */
  | { tick: number; robot: number; kind: 'docked'; part: string; guest: number; name: string; scope: string; x: number; y: number }
  /** Combine: a snap was refused (the guest would overlap the host, or it has joints). The magnets keep holding. */
  | { tick: number; robot: number; kind: 'dockBlocked'; part: string; why: string; x: number; y: number }
  /**
   * A robot's active core was destroyed: nobody controls it any more and it keeps its last input. Once per core, also
   * when the whole robot went in the same step (then `removed` follows on the same tick).
   */
  | { tick: number; robot: number; kind: 'coreLost' }
  /**
   * A piece broke off with exactly one core, which woke up and can be controlled. `undocked` when it came off at a dock
   * port (released, or the other port shot off): a robot leaving a dock, not a piece blown off.
   */
  | { tick: number; robot: number; kind: 'coreWoke'; from: number; undocked?: true }
  /** A robot is gone: all its parts were destroyed, or Clear debris took it. */
  | { tick: number; robot: number; kind: 'removed' }
  /**
   * Terrain: terrain cells were destroyed (`carved`) or filled (`filled`) this tick: x, y of each cell's middle and its
   * material, three numbers a cell. `robot` is 0.
   */
  | { tick: number; robot: number; kind: 'terrain'; carved: number[]; filled: number[] }
  /** A robot fell off the world: every part is under the ground's surface. `removed` follows on the same tick. */
  | { tick: number; robot: number; kind: 'fell'; name: string; team: number; core: boolean; brokeFrom?: number; scope?: string }
  /** A script sent a message to an attached core (M8); `data` is its JSON text. */
  | { tick: number; robot: number; kind: 'sent'; to: string; data: string }
  /** M10: a part that needs arming was armed by its `arm` input (a key or a script). */
  | { tick: number; robot: number; kind: 'armed'; part: string }
  /** M11: a decoy (a flare) was lit by its `ignite` input; `of` is the robot it stands in for while it burns. */
  | { tick: number; robot: number; kind: 'lit'; part: string; of: number }
  /** M11: a decoy burnt out; it is destroyed this tick without a blast. */
  | { tick: number; robot: number; kind: 'burntOut'; part: string }
  /** A piece's reactors first ran past their rating. */
  | { tick: number; robot: number; kind: 'overload'; chunk: number }
  /** A reactor's heat burnt a fuse out at `x`, `y`: it holds no charge from now on and stays on as a shell. */
  | { tick: number; robot: number; kind: 'fried'; part: string; partType: string; x: number; y: number }
  /** Batch: a jammer pod started jamming, in a bubble of `radius` meters around `x`, `y`. */
  | { tick: number; robot: number; kind: 'jamStarted'; part: string; x: number; y: number; radius: number }
  /** M12: a fabricator finished a copy of `recipe`, now held in it with its own `scope`. */
  | { tick: number; robot: number; kind: 'built'; part: string; recipe: string; scope: string }
  /** M12: a fabricator let go of what it held. */
  | { tick: number; robot: number; kind: 'released'; part: string; scope: string }
  /** M12: a fabricator finished a build but cannot place it yet (`why`); it tries every tick. Once per wait. */
  | { tick: number; robot: number; kind: 'buildBlocked'; part: string; why: string }
  /** Batch: the copy (`scope`) a fabricator let go never left its hollow; from now on bays push it out like a piece with no core. */
  | { tick: number; robot: number; kind: 'copyStuck'; part: string; scope: string }
  /**
   * M12: a fabricator was sold (a script's scrap job) while it held the copy `scope`: the copy is loose for good, parts
   * that fall as a piece of their own with no core in charge (`PartInstance.loose`).
   */
  | { tick: number; robot: number; kind: 'copyLoose'; part: string; scope: string }
  /** A grapple's sticky end stuck to something (`to` is the robot it stuck to, 0 for the ground or a loose body) and tied a rope of `length` meters. */
  | { tick: number; robot: number; kind: 'hooked'; part: string; to: number; length: number }
  /** Air: a parachute or balloon came out of its part, was let go (cut, or its part shot off), was torn through, or popped. */
  | { tick: number; robot: number; kind: 'canopyOpen' | 'canopyLoose'; part: string }
  | { tick: number; robot: number; kind: 'canopyTorn' | 'canopyPopped'; part: string; by: number }
  /**
   * A grapple's tied rope stopped holding: let go on purpose, lost (its far end's part was destroyed, or the grapple
   * itself), cut (shot, burnt or blown through), or snapped (stretched past its `snap` by a pull over its strength).
   */
  | { tick: number; robot: number; kind: 'unhooked'; part: string; why: 'released' | 'lost' | 'cut' | 'snapped' }
  /** A grapple's rope (tied or flying) was cut at `x`, `y`. */
  | { tick: number; robot: number; kind: 'ropeCut'; part: string; x: number; y: number }
  /** M13: a shell from robot `by` hit `part` of `robot` at `x`, `y`, taking `damage` off it. */
  | { tick: number; robot: number; kind: 'shellHit'; part: string; partType: string; by: number; x: number; y: number; damage: number }
  /** M15: a charged gun (`part`) of `robot` fired its bolt from `x`, `y`. */
  | { tick: number; robot: number; kind: 'cannonFire'; part: string; partType: string; x: number; y: number }
  /** M15: a charged gun (`part`) of `robot` was held full too long and backfired at `x`, `y`: nothing fired. */
  | { tick: number; robot: number; kind: 'cannonBackfire'; part: string; partType: string; x: number; y: number }
  /** M15: a bolt from robot `by` hit `part` of `robot` at `x`, `y`, taking `damage` off it (no modifiers). */
  | { tick: number; robot: number; kind: 'boltHit'; part: string; partType: string; by: number; x: number; y: number; damage: number }
  /** M14: a laser (`laser`) of robot `by` started burning `part` of `robot` at `x`, `y`. Once per new target, not per tick. */
  | { tick: number; robot: number; kind: 'laserBurn'; part: string; partType: string; by: number; laser: string; x: number; y: number }
  /**
   * M15: a body of `robot` hit something: its velocity changed by `dv` m/s in one step (above `IMPACT_HEARD`), gravity
   * aside, while touching something. `x`, `y` is the body's origin and `mass` its own mass. At most one per robot per
   * tick (its hardest hit). For the app's sound; kicks, blast pushes and thrust never count.
   */
  | { tick: number; robot: number; kind: 'impact'; x: number; y: number; dv: number; mass: number }
  /** Batch: a smoke pod went off, leaving a cloud of `radius` meters at `x`, `y`; the pod is gone. */
  | { tick: number; robot: number; kind: 'smoked'; part: string; x: number; y: number; radius: number }
  /** A script's scrap job ended: `part` is gone, with no blast and no notice, and `gave` went into its tank. */
  | { tick: number; robot: number; kind: 'partScrapped'; part: string; partType: string; x: number; y: number; gave: number }
  /** A script's build job ended: `part` is back at `x`, `y`, for `cost` from its tank. */
  | { tick: number; robot: number; kind: 'partRebuilt'; part: string; partType: string; x: number; y: number; cost: number }
  /** A script's heal job ended: `part` is at `health`, where it was told to stop or where the tank ran out. */
  | { tick: number; robot: number; kind: 'partHealed'; part: string; health: number }
  /** A build job could not finish (`why`); what it took from the tank went back. */
  | { tick: number; robot: number; kind: 'repairFailed'; part: string; why: string }
  /** Stress (prototype): the seam between parts `a` and `b` snapped at `x`, `y`, at `load` N of its `rating`. */
  | { tick: number; robot: number; kind: 'snap'; a: string; b: string; x: number; y: number; nx: number; ny: number; load: number; rating: number };

/** M15: the velocity change in one step (m/s) from which a hit is logged as an `impact` event. */
export const IMPACT_HEARD = 2;

/** The world center of each footprint cell of a part, from its origin cell's pose (M12, multi-cell parts). */
function footprintPoses(origin: { x: number; y: number; angle: number }, part: PartInstance): BlastCell[] {
  const c = cos(origin.angle);
  const s = sin(origin.angle);
  return (part.footprint ?? part.def.footprint).map((fc) => {
    const o = rotateCell(fc, part.rot);
    return { x: origin.x + c * o.x - s * o.y, y: origin.y + s * o.x + c * o.y, angle: origin.angle };
  });
}

/** A box around a body's part cells, in the body's own frame (meters from its origin cell). */
interface HullBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** See `World.hull`. */
interface Hull {
  standIns: boolean;
  /** By body group index; undefined for a group with no parts. */
  boxes: (HullBox | undefined)[];
  body: (group: number) => BodyPose;
}

/** A cooling reactor's heat under this is 0: a float falling toward 0 never gets there. */
const REACTOR_COLD = 1e-6;

/** How many of a robot's layouts before its current one are kept to patch from (`ScriptLayout.patchFrom`): more than a half-second sleep's worth. */
const PAST_LAYOUTS = 40;
/** Parts asking at least this share of the top draw count as the top draw (`World.topDrawer`). */
const TOP_DRAW_BAND = 0.9;

/** Added to a charge's radius for the box check only, so rounding can never hide a cell the exact check would find. */
const CHARGE_SLACK = 0.01;

function growBox(box: HullBox, x: number, y: number): void {
  if (x < box.minX) box.minX = x;
  if (x > box.maxX) box.maxX = x;
  if (y < box.minY) box.minY = y;
  if (y > box.maxY) box.maxY = y;
}

/** Whether the point is inside the box grown by `reach` on every side. Outside it, no cell in the box is within `reach` of the point. */
function nearBox(box: HullBox, body: BodyPose, at: { x: number; y: number }, reach: number): boolean {
  const dx = at.x - body.s.x;
  const dy = at.y - body.s.y;
  const lx = body.c * dx + body.n * dy;
  const ly = body.c * dy - body.n * dx;
  return lx >= box.minX - reach && lx <= box.maxX + reach && ly >= box.minY - reach && ly <= box.maxY + reach;
}

/** A burning decoy as a sensor sees it (M11): where it is, which piece holds it, and how it moves. */
const NO_DECOYS: readonly SeenDecoy[] = [];
const NO_CLOUDS: readonly SmokeCloud[] = [];

interface SeenDecoy {
  robot: Robot;
  partId: string;
  pos: { x: number; y: number };
  vel: { x: number; y: number };
}

/**
 * M13: the fastest anything is taken to close on a shell, m/s. Each tick a shell also looks this far (times dt) behind
 * where it was, for a body that came at it through that stretch during the tick: the ray is cast against where bodies
 * are at the end of the tick, so without it a missile closing at 130 m/s let about one shell in six through its nose.
 */
const SHELL_SWEEP = 600;

/** M15: the widest gap between the lines a wide bolt sweeps, m: under half a cell, so no part slips between two. */
const BOLT_LANE = 0.45;

/** A velocity for a new body's center of mass, and its spin. */
interface Kick {
  vx: number;
  vy: number;
  w: number;
}

/** Blasts resolved per tick at most (`03`); the rest wait for the next tick. */
export const MAX_BLASTS_PER_TICK = 100;

/** Messages a robot's scripts may send per tick, all together (M8 review). */
export const SENDS_PER_TICK = 64;
/** Remote (2026-12-21): `drive()` writes one remote robot takes per tick, from all its commanders together. */
export const DRIVES_PER_ROBOT = 64;

interface QueuedBlast {
  robot: number;
  x: number;
  y: number;
  spec: ExplodeSpec;
}

/** One `log()` line from a script. */
export interface ScriptLog {
  tick: number;
  robot: number;
  script: string;
  text: string;
}

/** Log lines kept, oldest dropped first, and lines a robot may log per second. */
const LOG_KEEP = 200;
const LOG_PER_SECOND = 20;
/**
 * Log lines kept for each robot (`logsOf`), oldest dropped first. The shared list above is for tests and tools; in a
 * fight of many scripted robots it turns over in a fraction of a second, so the screen reads each robot's own lines
 * here. Bounded, so hundreds of robots keep at most a few thousand short lines.
 */
const LOG_KEEP_PER_ROBOT = 20;

/**
 * A host's watch on one robot's scripts for one tick (`World.watchScripts`): `run` runs them, and the watch may time
 * it. It must not change the world.
 */
export type ScriptWatch = (robot: number, run: () => void) => void;

export interface WorldOptions {
  seed: number;
  /** Runs robots' scripts. Without one, a robot's scripts report that they cannot run. */
  scripts?: ScriptHost;
  dt?: number;
  gravityY?: number;
  /**
   * Tests only (M9 parity): called before a robot's scripts run with the input the old JSON path would have built,
   * so a test can compare it with what the scripts actually see. Costs a full old-style input per call.
   */
  scriptProbe?: (robotId: number, reference: () => ScriptInput) => void;
  /**
   * Tests only: every rebuild works a robot's pieces out from scratch, never from what it kept of its last rebuild
   * (`assembly/rebuild.ts`). The outcome must be the same either way; a test runs both and compares.
   */
  fullRebuild?: boolean;
  /**
   * Tests only: a changed robot's scripts are handed its whole parts layout again, never a patch on the one they hold
   * (`script/frame.ts`, `layoutPatch`). What a script sees must be the same either way; a test runs both and compares.
   */
  fullLayouts?: boolean;
  /**
   * The edge of a match's ground, for scripts to read (the global `arena`, `04`). The world itself does nothing with
   * it: whoever runs the match judges a robot out (the CLI's `duel`). Absent or null in a plain sandbox world.
   */
  arena?: Arena | null;
}

/** A body's state with the cosine and sine of its angle, read once per tick for all its parts. */
interface BodyPose {
  s: { x: number; y: number; angle: number; vx: number; vy: number; w: number };
  c: number;
  n: number;
}

/** A blueprint made ready to test spots for (`canPlace`, `lowestPlace`): validated once, its cells' shapes built once. */
interface Placement {
  cells: { x: number; y: number; shape: ShapeSpec }[];
  root: { x: number; y: number };
  /** The lowest bottom of any cell, from the root's cell (below 0 when parts hang under the root). */
  bottom: number;
}

/** No names: shared by every part with no values present. Never written to. */
const NO_NAMES: string[] = [];

/** How far ahead a part is looked for in the last layout when a new one is built. */
const FEED_LOOK = 64;

/** A robot's script layout (M9, `script/frame.ts`), kept until the robot changes. */
interface ScriptFeed {
  /** `Robot.version` and the core the scripts run on. */
  version: number;
  coreId: string;
  /** The robot's map of parts and its size when this was made: while both stand, every part here is still there. */
  map: Robot['parts'];
  size: number;
  /** The chunk the scripts see (the core's), and the robot's mass: both fixed until the robot is rebuilt. */
  chunk: number;
  /** The scope the core's controls see tags through (`scopedView`), if any. */
  scope: string | undefined;
  mass: number;
  layout: ScriptLayout;
  /** The layout's entries, kept so the next layout can be handed over as a patch on this one. */
  rows: LayoutPart[];
  /** The chunk's energy container parts, in part order: its pool is added up from these, not by walking every part. */
  pool: PartInstance[];
  /** `seen`: the map of input values last read for the part. A map keeps its keys, so its names need no second look. */
  parts: { id: string; part: PartInstance; in: readonly string[]; out: readonly string[]; seen?: ReadonlyMap<string, number> }[];
  numbers: Float64Array;
  /**
   * Each part's place in the numbers, body group and place on its body, read off the parts when the feed is made (a
   * part's group and place change only in a rebuild, which makes a new feed), and the parts with values (inputs or
   * outputs in their def), in part order: `fillFeed` writes every place in one tight loop, then the values.
   */
  at: Int32Array;
  group: Int32Array;
  lx: Float64Array;
  ly: Float64Array;
  valued: Int32Array;
  /** `fillFeed`: each valued part's map of input values (undefined for none), and the robot's channels they were read from. */
  vals: (ReadonlyMap<string, number> | undefined)[];
  valsOf: unknown;
  /**
   * `fillFeed`: each valued part's inputs as its controller keeps them (`Controller.inputsOf`), when the robot's channels
   * are that controller's kept output: their values are the map's, in its order, with no lookup by name.
   */
  slots: (readonly { readonly value: number }[] | undefined)[];
  /** `fillFeed`: 1 for a valued part whose `slots` are known to match its names (its `seen` is its map): read off them. */
  ready: Uint8Array;
  /** Each valued part, and its output readers (`World.outputReaders`), its def's: a part's def never changes. */
  valuedParts: PartInstance[];
  readers: OutputReader[][];
  /**
   * Each valued part's outputs, 1 for each that its layout lists (`out`), by the def's order; undefined for a def with
   * two outputs of one name, which `fillFeed` checks by name.
   */
  shown: (Uint8Array | undefined)[];
}

/** Where a robot is for sensors, whoever looks (`World.reference`). */
interface Reference {
  core: boolean;
  pos: { x: number; y: number };
  vel: { x: number; y: number };
  center: { x: number; y: number };
  mass: number;
}

/** A working radio part in world space (Batch). */
interface RadioPose {
  x: number;
  y: number;
  range: number;
}

/** What a robot's own sensors see: whether any works, its contacts nearest first, and those seen at a decoy. */
interface OwnSight {
  sensors: boolean;
  contacts: ScriptContact[];
  fooled?: Map<number, SeenDecoy>;
}

/**
 * What the sensor pass works out about a robot whoever is looking, kept while one tick's scripts run so every viewer,
 * every radio listener, and every script scanning it pays once. Nothing in it changes while scripts run: they only
 * write channel values and messages. Derived, never hashed; outside `shareSight` there is none and every question is
 * answered afresh.
 */
interface SightPass {
  refs: Map<Robot, Reference>;
  sensors: Map<Robot, SensorPose[]>;
  radios: Map<Robot, RadioPose[]>;
  own: Map<Robot, OwnSight>;
  /** Each robot's parts as `scan()` lists them, and the same as JSON text once a script asked for it. */
  scans: Map<Robot, ScannedPart[]>;
  scanTexts: Map<ScannedPart[], string>;
  /** Per team, what its radio robots have to tell (`World.teamReports`). */
  reports: Map<number, Map<number, Report[]>>;
}

/** One teammate's report of a robot it sees itself, for the radio. */
interface Report {
  friend: Robot;
  /** The friend's place among the robots, and the contact's place in its list: the order a plain walk meets them. */
  order: number;
  index: number;
  contact: ScriptContact;
  decoy: SeenDecoy | undefined;
}


/** How far past its own sides a drill cuts dirt (m): a hair, so a drill as wide as its hole does not jam in it. */
const DRILL_OVERCUT = 0.45;

/** A drill at work, for drawing (`World.liveDrills`): its tip, the way it points, and what it is grinding. */
export interface DrillView {
  x: number;
  y: number;
  dx: number;
  dy: number;
  width: number;
  /** How hard it runs, 0 to 1. */
  on: number;
  /** The middles of the dirt cells it is cutting. */
  dirt: { x: number; y: number }[];
  /** The part it is grinding: its middle, where the bit meets it, and how much of its health is left (0 to 1). */
  part?: { x: number; y: number; hitX: number; hitY: number; left: number };
}
export class World {
  readonly dt: number;
  readonly seed: number;
  readonly rng: Prng;
  readonly physics: PhysicsWorld;
  readonly inputLog = new InputLog();
  readonly file: WorldFile;
  /** The match's edge scripts read (`WorldOptions.arena`), or null. A replay carries it. */
  readonly arena: Arena | null;
  /** Where the ground is (`world/ground.ts`), from the world's file, for scripts to read (the global `ground`). */
  readonly ground: Ground | null;
  readonly registry: PartRegistry;
  /** Spawned robots in spawn order. Render and UI read these; only the sim mutates them. */
  readonly robots: Robot[] = [];
  /** Every spawn, in order, so a replay can reproduce them. Not part of the state hash. */
  readonly spawnLog: SpawnRecord[] = [];
  private tickCount = 0;
  private nextRobotId = 1;
  /** One controller per robot with a primary core, keyed by robot id. */
  private readonly controllers = new Map<number, Controller>();
  /** Sandbox switch: every energy request is granted and nothing drains. Simulation state, logged and hashed. */
  private unlimited = false;
  /** Pools (`robot:chunk`) whose reactors have run past their rating: the `overload` event fires once each. Never hashed. */
  private readonly overloaded = new Set<string>();
  private pendingUnlimited: boolean | undefined;
  /**
   * Sandbox rule: what a part's `smoke` or `jammer` block does to sensors is off. Clouds are still released, drift and
   * expire, and jammers still light and burn, but no cloud blocks a sensor or weakens a beam, and no bubble blinds or
   * hides anything. Simulation state, logged, and hashed only while on.
   */
  private noSmokeJam = false;
  private pendingNoSmokeJam: boolean | undefined;
  /** Ion: parts dead now, in the order they were first hit. Derived from their `status`, which is hashed. */
  private ionized: PartInstance[] = [];
  /** Ion bursts landed this tick, waiting for the end of the gun pass. Transient. */
  private ionHits: { x: number; y: number; robot: number; shot: IonShot }[] = [];
  /**
   * World rule Limping: hurt parts work worse (`damage/limp.ts`). Off unless set, so every replay and world from before
   * it runs as it did. Simulation state, logged, and hashed only while on.
   */
  private limpRule = false;
  private pendingLimp: boolean | undefined;
  /** World rule Heat (`heat.ts`), off by default; logged like the rules above. */
  private heatOn = false;
  private pendingHeat: boolean | undefined;
  /**
   * Stress (prototype): the `structure` world rule. Off by default; while off no structure code runs, nothing is
   * recorded and nothing is hashed, so old worlds hash as before.
   */
  private structureOn = false;
  private pendingStructure: boolean | undefined;
  /** Each robot's bond graph, rebuilt when its bodies are. */
  private graphs = new Map<Robot, RobotGraph>();
  /** Ticks each robot's forces have been gathered since its last solve. */
  private structureTicks = new Map<Robot, number>();
  /** Forces recorded this tick while the rule is on: body, force, world point. */
  private recordedForces: number[] = [];
  /** Robots put down by hand since the last step (`moveRobot`), for that step's log entry. */
  private movedByHand: RobotMove[] = [];
  /** While a robot is put down by hand: where its bodies go, read by its rebuild in place of where they are (`motion`). */
  private carried: Map<BodyId, BodyMotion> | undefined;
  /** Events so far, oldest first. Readers keep their own cursor. */
  readonly events: WorldEvent[] = [];
  private readonly scriptHost: ScriptHost | undefined;
  private readonly scriptProbe?: (robotId: number, reference: () => ScriptInput) => void;
  private readonly fullRebuild: boolean;
  private readonly fullLayouts: boolean;
  /** The world's side of every behavior context (`makePartHooks`), made on first use. */
  private partHooks: PartHooks | undefined;
  private readonly feeds = new WeakMap<Robot, ScriptFeed>();
  /** Each robot's last few layouts before its current one, oldest first, for a script that slept through them (`patchFrom`). */
  private readonly pastLayouts = new WeakMap<Robot, { id: number; rows: LayoutPart[] }[]>();
  /** Every robot in `robots`, by id (M9: lookups on every tick without scanning the list). */
  private readonly byId = new Map<number, Robot>();
  private layouts = 0;
  /** M16: every part type's static numbers as one JSON text (`partSpecsJson`), made on first use and handed with every layout. */
  private partSpecs: string | undefined;
  /** The robot whose control layer is traced (M16, `setTrace`), and its last tick's trace. Neither is simulation state. */
  private tracedRobot: number | undefined;
  private lastTrace: (ControlTrace & { robot: number; tick: number }) | undefined;
  /** Scripts per robot, on robots with a core. */
  private readonly runners = new Map<number, ScriptRunner>();
  /** Recent `log()` lines from scripts, oldest first (at most LOG_KEEP). */
  readonly scriptLogs: ScriptLog[] = [];
  /** The last LOG_KEEP_PER_ROBOT of `scriptLogs` for each robot still in the world, oldest first (`logsOf`). */
  private readonly robotLogs = new Map<number, ScriptLog[]>();
  /** Log lines per robot in the current second, for rate limiting. */
  private readonly logBudget = new Map<number, { second: number; count: number }>();
  /** Pools that have already reported running dry, by `robot:chunk`. */
  private readonly emptied = new Set<string>();
  /** Batch: consecutive resting ticks of each broken-off coreless piece (only pieces that have rested at all). */
  private readonly debrisRest = new Map<number, number>();
  /** Energy drawn so far, per robot. Reporting only. */
  private readonly used = new Map<number, number>();
  /**
   * Final channel values from the last tick, per robot, for behaviors, render, and UI. A robot nobody can control
   * (headless, or a piece that broke off) keeps its values frozen here: that is latching (`04`).
   */
  private readonly channels = new Map<number, Map<string, Map<string, number>>>();
  /** The part objects a scan's list was made from, in its order (`scanned`). Derived, never hashed. */
  private readonly scannedParts = new WeakMap<readonly ScannedPart[], PartInstance[]>();
  /** `scanIndex` of a scanned list, made the first time a script scans it with `of` (`pick`). */
  private readonly scanIndexes = new WeakMap<readonly ScannedPart[], ScanIndex>();
  /** Each robot's `ScriptServices` (`servicesFor`), kept while the robot object lives. Derived, never hashed. */
  private readonly scriptServices = new WeakMap<Robot, ScriptServices>();
  private readonly framers = new WeakMap<Robot, () => ScriptFrame>();
  /** `markBusy`: each busy part's map of input values, with the busy list and channels they were read for. */
  private readonly busyVals = new WeakMap<Robot, { busy: readonly PartInstance[]; chans: unknown; vals: (ReadonlyMap<string, number> | undefined)[]; plans: BusyStep[][]; slots: ({ readonly value: number } | undefined)[][] }>();
  private pendingClearDebris = false;
  /** M16: robots to remove at the start of the next tick, by id. */
  private readonly pendingRemove = new Set<number>();
  /** Terrain brush strokes for the next tick (`editTerrain`), in the order asked. */
  private pendingTerrain: TerrainEdit[] = [];
  /** Parts to take off by hand on the next tick (`stripParts`), in the order asked. */
  private pendingStrip: { robot: number; parts: string[] }[] = [];
  /** Smooth: robots whose scripts sit out the next tick (`skipScripts`), and those that sit out this one. */
  private readonly pendingSkip = new Set<number>();
  private skipping: ReadonlySet<number> = new Set();
  /** The host's watch on each robot's script call (`watchScripts`), for timing. Not simulation state. */
  private scriptWatch: ScriptWatch | undefined;
  /** Robots whose parts or faces changed this tick and must be rebuilt in the damage phase. */
  private readonly dirty = new Set<Robot>();
  /**
   * Rebuilds so far, by how the robot's pieces were found (`assembly/rebuild.ts`): `whole` for a robot that only lost
   * parts and stayed as it was, `assembled` for one worked out from scratch. Reporting only, not hashed.
   */
  readonly rebuilds = { whole: 0, assembled: 0 };
  /** `bodyOwners`, while the weapon passes of a tick run. */
  private weaponBodies: Map<BodyId, Robot> | undefined;
  /** Blasts waiting because the per-tick cap was reached. Simulation state, hashed. */
  private queuedBlasts: QueuedBlast[] = [];
  /**
   * Pushes (N s) waiting for the next physics step, by part: they land on whatever body holds the part by then, so a
   * robot rebuilt again before the step keeps them. Simulation state, hashed.
   */
  private pendingPushes: { part: PartInstance; jx: number; jy: number; quiet?: true; release?: true }[] = [];
  /** M13: shells in flight, oldest first. Simulation state, hashed. */
  private shells: Shell[] = [];
  /** Shells that hit on the last tick, for drawing only. Not hashed. */
  private spent: Shell[] = [];
  /** Batch: smoke clouds, oldest first. They block sensors' line of sight. Simulation state, hashed only while any exist. */
  private clouds: SmokeCloud[] = [];
  /** M13: robots that grew parts this tick, whose new guns get their aim before scripts next run. Derived. */
  private readonly unprimed = new Set<Robot>();
  /** Grapple ropes. Simulation state, hashed when present. */
  private readonly grapples = new Grapples();
  private readonly canopies = new Canopies();
  private canopyHost: CanopyHost | undefined;
  private grappleHost?: GrappleHost;
  /** Shell paths and beams of this tick that can burn a rope: gathered only while a rope is out. Not simulation state. */
  private ropeHazards: RopeHazard[] = [];
  private repairHost?: RepairHost;
  /** M14: every laser beam of the last tick, for drawing and reports. Not simulation state. */
  private beams: Beam[] = [];
  /** M14: ticks each robot's lasers burned and the damage they did. Reporting only. */
  private readonly burns = new Map<number, { ticks: number; damage: number }>();
  /** Terrain: per robot, drill ticks on another robot's part and damage done (`drillStats`). Reporting only. */
  private readonly drillHits = new Map<number, { ticks: number; damage: number }>();
  /** Terrain: every drill running this tick and what it ground (`liveDrills`). Drawing only, not hashed. */
  private drilling: DrillView[] = [];
  /** M13: shells each robot's guns have fired. Reporting only. */
  private readonly shots = new Map<number, number>();
  /** M15: bolts in flight, oldest first. Simulation state, hashed. */
  private bolts: Bolt[] = [];
  /** Bolts that stopped on the last tick, where they stopped, for drawing only. Not hashed. */
  private spentBoltList: Bolt[] = [];
  /** M15: shots and backfires of each robot's charged guns, and the damage their bolts did. Reporting only. */
  private readonly cannonTotals = new Map<number, { shots: number; backfires: number; damage: number }>();
  /** Bodies given their velocity (`launch`, `kickRobot`) since the last step, to unsettle. Not hashed. */
  private launched: BodyId[] = [];
  /**
   * Bodies whose velocity jumps for a reason other than a hit (a rebuild, a kick, a push), by the last tick the fuzes
   * ignore them. Not hashed: it is derived from what happened on recent ticks.
   */
  private readonly unsettled = new Map<BodyId, number>();
  /**
   * Of those, the bodies really thrown (`kickRobot`, a release, a push that moved their robot), by the last tick they
   * take no crash damage: what they run into was not their doing. A rebuild is not one: it hands a body the velocity
   * it had, so a robot under fire crashes like any other. Not hashed, like `unsettled`.
   */
  private readonly kicked = new Map<BodyId, number>();
  /** Crash: the world file's dynamic boxes, with the radius their turning is measured at. */
  private looseBoxes: { id: BodyId; radius: number }[] = [];
  /** Crash: how far each of a robot's bodies reaches from its origin (m), for its turning, until it is rebuilt. */
  private readonly reaches = new WeakMap<Robot, { version: number; reach: number[] }>();
  /** Each robot's charge-check boxes (`hull`), by its part lists, which are made again whenever the robot changes. */
  private readonly hullBoxes = new WeakMap<object, (HullBox | undefined)[]>();
  private readonly gravityY: number;
  /** Sends per robot on the current tick (derived from this tick only, so not hashed). */
  private sendsThisTick: { tick: number; counts: Map<number, number> } = { tick: -1, counts: new Map() };
  /**
   * Remote (2026-12-21, `04`, Remote control): what each remote robot was last told by its commanders, by robot id, in
   * the order it was first told. Applied as its script layer every tick until a new tick's orders replace it, so a
   * robot that loses its link holds its last inputs. Hashed (only robots that were ever driven are listed).
   */
  private drives = new Map<number, ScriptWrite[]>();
  /** This tick's orders so far, by robot id (`drive()` writes, see `queueDrive`). */
  private driveNow = new Map<number, ScriptWrite[]>();
  /** The robots each commander drove on the last tick, for the overlay (`drivenBy`). Not hashed. */
  private driving = new Map<number, number[]>();
  /** Whether two robots have a radio link this tick, by `a * 2^20 + b` (`linked`). Cleared every tick. */
  private links: { tick: number; known: Map<number, boolean> } = { tick: -1, known: new Map() };
  /** When each sender and receiver pair last got a `sent` event. Reporting only. */
  private readonly lastSentEvent = new Map<string, number>();
  /** Fixed terrain boxes, read once: they never change after the world is built. A terrain grid's chunks are not in it. */
  private terrain: TerrainBox[] | undefined;
  /** Terrain: the world's terrain grid, when its file has one. A flat world has none and runs as before. */
  readonly terra: Terrain | undefined;
  /**
   * Decoys lit at some point and maybe still burning (M11), so contacts skip looking for decoys when there are none.
   * Pruned when the world is scanned for burning decoys. Derived from hashed state (each part's `burn`).
   */
  private readonly decoys = new Set<PartInstance>();
  /** Fabricators waiting on a finished build, told once (M12). Reporting only, not hashed. */
  private readonly stuck = new WeakSet<PartInstance>();
  /**
   * Batch: the tick a bay first found a piece with no core in its hollow, while it is still there. After a second the
   * bay pushes it out. Simulation state, hashed only while any is set.
   */
  private readonly clearing = new WeakMap<PartInstance, number>();
  /**
   * Batch: the copy a bay let go that has not left its hollow yet (only for a def with `fabricate.clearAfter`): the tick
   * it was let go, its scope, and its parts. Dropped as soon as the copy is out, so one that flies back in later is
   * never taken for it. Simulation state, hashed only while any is set.
   */
  private readonly leaving = new WeakMap<PartInstance, { since: number; scope: string; parts: readonly PartInstance[] }>();
  /**
   * Batch: the parts of copies that never got out of their bay in time. A piece whose active core is one of them is
   * pushed out of a hollow like a piece with no core, for good (pushed out, it may fall back in). Simulation state,
   * hashed per part; none adds nothing.
   */
  private readonly stuckCopies = new WeakSet<PartInstance>();
  /** Robots that grew parts this tick (M12: a fabricator finished): their controller is rebuilt with the rebuild. */
  private readonly grown = new Set<Robot>();
  /** Robots a decoupler fired on this tick: what comes off them is let go, not lost (`Robot.letGo`). */
  private readonly fired = new Set<Robot>();
  /** Each robot blueprint's fabricator jobs by part (M12), worked out once per blueprint object. Derived. */
  private readonly jobs = new WeakMap<Blueprint, Map<string, { seconds: number; joules: number } | undefined>>();
  /** Each robot's parts with a behavior and their contexts (`behaviorList`), kept until the robot changes. Derived. */
  private readonly behaviorLists = new WeakMap<Robot, BehaviorList>();
  /** Batch: jamming bubbles for the tick they were found on. Derived; dropped when robots come or go. */
  private jamCache: { tick: number; bubbles: JamBubble[] | undefined } | undefined;
  /** Batch: jammer pods lit at some point and maybe still jamming, so sensors skip looking for bubbles when there are none. Derived from each part's `burn`. */
  private readonly jammers = new Set<PartInstance>();
  /** Burning decoys as sensors see them, for the tick they were found on (M11). Derived; dropped when robots come or go. */
  private decoyCache: { tick: number; view: { of: Map<number, SeenDecoy[]>; pieces: Set<number> } | undefined } | undefined;
  /** Contacts each robot's sensors saw at a decoy when its scripts last ran, for `scan()` (M11). Derived, not hashed. */
  private readonly seenDecoys = new Map<number, Map<number, SeenDecoy>>();
  /** Robots each robot's sensors saw when its scripts last ran (its own contacts), for `scan()` (M8). Derived, not hashed. */
  private readonly seen = new Map<number, readonly ScriptContact[]>();
  /** `withRadio`'s scratch, cleared on each call: the ids the robot sees, and which teammates are in reach by place. */
  private readonly radioHave = new Set<number>();
  private radioReach = new Uint8Array(0);
  /** The sensor pass's shared answers while this tick's scripts run (`shareSight`); undefined at any other time. */
  private pass: SightPass | undefined;
  /** The marks each robot's scripts made when they last ran, by script (M8). For the overlay and reports; not hashed. */
  private readonly scriptMarks = new Map<number, { script: string; marks: ScriptMark[] }[]>();

  private constructor(opts: WorldOptions, file: WorldFile, registry: PartRegistry) {
    this.registry = registry;
    this.dt = opts.dt ?? 1 / 60;
    this.seed = opts.seed;
    const arena = opts.arena ?? null;
    if (arena && !(Number.isFinite(arena.x) && Number.isFinite(arena.y) && arena.x > 0)) throw new Error(`arena must have a finite x above 0 and a finite y, got ${JSON.stringify(arena)}`);
    this.arena = arena ? { x: arena.x, y: arena.y } : null;
    this.ground = groundOf(file);
    this.scriptHost = opts.scripts;
    if (opts.scriptProbe) this.scriptProbe = opts.scriptProbe;
    this.fullRebuild = opts.fullRebuild === true;
    this.fullLayouts = opts.fullLayouts === true;
    this.rng = new Prng(opts.seed);
    this.gravityY = opts.gravityY ?? -9.81;
    this.physics = new PhysicsWorld(this.gravityY, this.dt);
    const grid = file.terrain ? terrainGridOf(file.terrain) : undefined;
    // Fork #3 (b): the file the world (and so its replay) keeps has the grid baked in, the recipe only a label.
    this.file = grid && file.terrain?.cells === undefined ? bakeTerrain(file, grid) : file;
    // Stress: a world file can start with the structure rule on (`structure: true`).
    if (file.structure === true) {
      this.structureOn = true;
      this.physics.recordForces((id, fx, fy, px, py) => this.recordedForces.push(id, fx, fy, px, py));
    }
    const built = buildWorld(this.physics, file, grid);
    this.terra = grid ? new Terrain(this.physics, grid) : undefined;
    built.boxIds.forEach((id, i) => {
      const b = file.boxes[i];
      if (b?.dynamic) this.looseBoxes.push({ id, radius: Math.sqrt(b.w * b.w + b.h * b.h) / 2 });
    });
  }

  /** The only way to make a World: guarantees the Rapier WASM is loaded first. */
  static async create(opts: WorldOptions, file: WorldFile, registry: PartRegistry = defaultRegistry()): Promise<World> {
    await loadRapier();
    return new World(opts, file, registry);
  }

  get tick(): number {
    return this.tickCount;
  }

  get time(): number {
    return this.tickCount * this.dt;
  }

  /**
   * Validates and spawns a blueprint with its primary core (or first part) at `at`.
   * Throws BlueprintError, before creating any body, when the blueprint has errors.
   */
  spawnBlueprint(raw: unknown, at: { x: number; y: number }, opts: SpawnOptions = {}): Robot {
    const team = opts.team ?? 0;
    if (!Number.isInteger(team) || team < 0) throw new Error(`team must be a whole number, 0 or more, got ${String(team)}`);
    let { blueprint, plan } = loadBlueprint(raw, this.registry);
    const ownParts = blueprint.parts.length;
    // Combine: guests that start docked are placed first, as a snap would place them.
    const docking = blueprint.docked !== undefined && blueprint.docked.length > 0 ? dockAll(blueprint, this.registry) : undefined;
    if (docking && !docking.ok) throw new Error(`${blueprint.name}: ${docking.error}`);
    if (docking?.ok) ({ blueprint, plan } = loadBlueprint(toFileJson(docking.blueprint, this.registry, { inlineScripts: true }), this.registry));
    const robot = spawnRobot(this.physics, this.registry, blueprint, plan, { id: this.nextRobotId++, tick: this.tickCount, at, team });
    if (docking?.ok) {
      for (const [id, faces] of docking.cuts) {
        const p = robot.parts.get(id);
        if (p) p.cut = [...(p.cut ?? []), ...faces];
      }
      for (const g of docking.guests) {
        const core = g.core === undefined ? undefined : robot.parts.get(g.core);
        if (core) core.guestOf = { name: g.name, scope: g.scope, team, ...(g.remote ? { remote: true as const } : {}), ...(g.limbsPass ? { limbsPass: true as const } : {}) };
      }
      robot.firstCopy ??= ownParts;
      if (docking.cuts.size > 0) this.dirty.add(robot);
    }
    this.robots.push(robot);
    this.byId.set(robot.id, robot);
    this.decoyCache = undefined;
    this.jamCache = undefined;
    const controller = controllerFor(robot, this.registry);
    if (controller) {
      this.controllers.set(robot.id, controller);
      this.channels.set(robot.id, controller.values());
      this.startScripts(robot, robot.blueprint.scripts);
    }
    this.prepareScripts(robot.blueprint);
    this.primeSights(robot);
    this.spawnLog.push({ tick: this.tickCount, name: robot.name, at: { x: at.x, y: at.y }, blueprint: raw, ...(team !== 0 ? { team } : {}) });
    return robot;
  }

  /**
   * Whether the blueprint could be spawned at `at` right now: it must validate and none of its colliders may overlap
   * anything already in the world, terrain included. Parts are checked with the shapes they spawn with.
   */
  canPlace(raw: unknown, at: { x: number; y: number }): { ok: boolean; reason?: string } {
    const prep = this.placement(raw);
    return 'reason' in prep ? { ok: false, reason: prep.reason } : this.placeAt(prep, at);
  }

  /**
   * The lowest core height at `x` the world takes the blueprint at, trying `from`, then every `step` m up to below `to`
   * (0.5, 0.05 and 200 by default): the first height `canPlace` says yes to, the same answer as asking it at each one.
   * The blueprint is validated and its shapes are built once, and heights that put a part under the ground are passed
   * over without asking the physics, so a robot of thousands of parts whose core sits high costs one validation.
   */
  lowestPlace(raw: unknown, x: number, opts: { from?: number; to?: number; step?: number } = {}): { ok: true; y: number } | { ok: false; reason: string } {
    const { step = 0.05 } = opts;
    if (!(step > 0)) throw new Error(`step must be above 0, got ${step}`);
    const prep = this.placement(raw);
    if ('reason' in prep) return { ok: false, reason: prep.reason };
    // On a terrain grid the default search starts a little under the land's surface at x, not at 0, so a robot is
    // put on top of a hill and never in a cave under it.
    const top = this.terra ? this.terra.grid.surfaceAt(x) : undefined;
    const from = opts.from ?? (top !== undefined ? Math.round((top - 2 - prep.bottom) * 100) / 100 : 0.5);
    const to = opts.to ?? (top !== undefined ? from + 200 : 200);
    let reason = 'no height tried';
    for (let y = from; y < to; y += step) {
      // A small allowance for rounding: the exact check below decides at the edge.
      if (y + prep.bottom < this.groundUnder(x) - 0.02 - 1e-9) {
        reason = 'below the ground';
        continue;
      }
      const can = this.placeAt(prep, { x, y });
      if (can.ok) return { ok: true, y };
      reason = can.reason ?? reason;
    }
    return { ok: false, reason };
  }

  /**
   * The lowest a robot may be placed at x: the ground's surface (0), or inside a terrain grid's band the top of its
   * floor rows (the grid's own cells are colliders, so the overlap check finds them).
   */
  private groundUnder(x: number): number {
    const g = this.terra?.grid;
    if (g && x >= g.x0 && x <= g.x1) return this.terra?.floor ?? 0;
    return 0;
  }

  /** A validated blueprint's cells as `canPlace` checks them, its root part's cell, and the lowest bottom under the root. */
  private placement(raw: unknown): Placement | { reason: string } {
    const v = validateBlueprint(raw, this.registry);
    if (!v.ok || !v.blueprint) {
      const first = v.issues.find((i) => i.severity === 'error');
      return { reason: first?.message ?? 'blueprint is invalid' };
    }
    const bp = v.blueprint;
    const rootId = rootPartId(bp, this.registry);
    const root = bp.parts.find((p) => p.id === rootId);
    if (!root) return { reason: 'blueprint has no parts' };
    const cells = bp.parts.flatMap((p) => {
      const collider = this.registry.get(p.part).collider;
      const shape: ShapeSpec = collider?.shape === 'ball' ? { shape: 'ball', radius: collider.radius ?? 0.5 } : { shape: 'box', hx: 0.5, hy: 0.5 };
      return partCells(p, this.registry).map(({ cell }) => ({ x: cell.x, y: cell.y, shape }));
    });
    let bottom = Infinity;
    for (const c of cells) bottom = Math.min(bottom, c.y - root.y - (c.shape.shape === 'box' ? c.shape.hy : c.shape.radius));
    return { cells, root: { x: root.x, y: root.y }, bottom };
  }

  private placeAt(prep: Placement, at: { x: number; y: number }): { ok: boolean; reason?: string } {
    const { cells, root } = prep;
    const shapes = cells.map((c) => ({ x: at.x + c.x - root.x, y: at.y + c.y - root.y, shape: c.shape }));
    // The ground surface is y = 0. Below it is solid earth to the player even where the physics slab ends.
    let lowest = Infinity;
    for (const s of shapes) lowest = Math.min(lowest, s.y - (s.shape.shape === 'box' ? s.shape.hy : s.shape.radius));
    if (lowest < this.groundUnder(at.x) - 0.02) return { ok: false, reason: 'below the ground' };
    return this.physics.overlapsShapes(shapes) ? { ok: false, reason: 'overlaps something already in the world' } : { ok: true };
  }

  /**
   * Advances one tick: applies key edges to their robots' controllers, computes channel values, runs behaviors,
   * steps physics, then resolves damage (`03`: destroyed parts, blasts, splits). Robots without inputs keep their
   * held keys and toggles. An input for a robot that can no longer be controlled (its core was destroyed, or it was
   * cleared) is dropped unlogged, since the caller could not know yet; one for a robot that never existed throws.
   */
  step(inputs: readonly RobotInput[] = []): void {
    for (const input of inputs) {
      if (!Number.isInteger(input.robot) || input.robot < 1 || input.robot >= this.nextRobotId) throw new Error(`robot ${input.robot} does not exist`);
    }
    this.decoyCache = undefined;
    this.jamCache = undefined;
    const change: WorldChange = {};
    if (this.pendingUnlimited !== undefined) change.unlimitedEnergy = this.pendingUnlimited;
    if (this.pendingClearDebris) change.clearDebris = true;
    if (this.pendingUnlimited !== undefined) this.unlimited = this.pendingUnlimited;
    this.pendingUnlimited = undefined;
    if (this.pendingNoSmokeJam !== undefined) {
      change.noSmokeOrJam = this.pendingNoSmokeJam;
      this.noSmokeJam = this.pendingNoSmokeJam;
    }
    this.pendingNoSmokeJam = undefined;
    if (this.pendingLimp !== undefined) {
      change.limp = this.pendingLimp;
      this.limpRule = this.pendingLimp;
    }
    this.pendingLimp = undefined;
    if (this.pendingHeat !== undefined) {
      change.heat = this.pendingHeat;
      this.heatOn = this.pendingHeat;
      if (!this.heatOn) for (const robot of this.robots) clearHeat(robot);
    }
    this.pendingHeat = undefined;
    if (this.pendingStructure !== undefined) {
      change.structure = this.pendingStructure;
      this.structureOn = this.pendingStructure;
      this.physics.recordForces(this.structureOn ? (id, fx, fy, px, py) => this.recordedForces.push(id, fx, fy, px, py) : undefined);
      if (!this.structureOn) this.graphs.clear();
    }
    this.pendingStructure = undefined;
    if (this.movedByHand.length > 0) {
      change.move = this.movedByHand;
      this.movedByHand = [];
    }
    // Removals first (M16), so a robot removed by hand drops this tick's keys like one that lost its core.
    if (this.pendingRemove.size > 0) {
      const removed = this.removeByHand();
      if (removed.length > 0) change.remove = removed;
    }
    if (this.pendingClearDebris) this.removeDebris();
    this.pendingClearDebris = false;
    if (this.pendingStrip.length > 0) {
      const stripped = this.stripByHand();
      if (stripped.length > 0) change.strip = stripped;
    }
    if (this.pendingTerrain.length > 0 && this.terra) {
      const terra = this.terra;
      const cell = { shape: 'box' as const, hx: 0.45, hy: 0.45 };
      const occupied = (x: number, y: number): boolean => this.physics.overlappingBodies([{ x, y, shape: cell }]).length > 0;
      for (const t of this.pendingTerrain) terra.paint(t.x, t.y, t.r, t.mat === ' ' ? 0 : (materialByChar(t.mat) ?? 0), occupied);
      change.terrain = this.pendingTerrain;
      this.pendingTerrain = [];
    }
    // Smooth: after removals, so only robots whose scripts are here to skip are logged (and nothing changes the
    // runners again before scripts run).
    if (this.pendingSkip.size > 0) {
      const skip = [...this.pendingSkip].filter((id) => this.runners.has(id)).sort((a, b) => a - b);
      this.pendingSkip.clear();
      if (skip.length > 0) change.skip = skip;
      this.skipping = new Set(skip);
    }
    const accepted = inputs.filter((i) => this.controllers.has(i.robot));
    this.inputLog.append(this.tickCount, accepted, Object.keys(change).length > 0 ? change : undefined);
    for (const input of accepted) this.controllers.get(input.robot)?.apply(input.pressed, input.released);
    for (const robot of this.unprimed) this.primeSights(robot);
    this.unprimed.clear();
    if (this.tracedRobot !== undefined) this.controllers.get(this.tracedRobot)?.setTrace(true);
    if (this.ionized.length > 0) this.expireIon();
    this.runScripts();
    if (this.skipping.size > 0) this.skipping = new Set();
    for (const [id, c] of this.controllers) this.channels.set(id, c.values());
    if (this.ionized.length > 0) this.ionChannels();
    if (this.tracedRobot !== undefined) {
      const t = this.controllers.get(this.tracedRobot)?.trace();
      this.lastTrace = t ? { robot: this.tracedRobot, tick: this.tickCount, ...t } : undefined;
    }
    this.armParts();
    this.runSolar();
    this.runReactors();
    if (this.limpRule) this.runLeaks();
    // Structure first (a decoupler firing), so the pieces exist before anything pushes on this tick.
    this.runBehaviors(true);
    if (this.dirty.size > 0) this.rebuildDirty();
    this.runBehaviors(false);
    this.settleReactors();
    // Combine: latched dock ports pull each other in; a pair close and slow enough welds into one robot.
    for (const snap of runDocks(this.dh(), this.dt)) this.absorb(snap);
    this.applyPendingForces();
    this.grapples.sync(this.gh());
    if (this.canopies.list.length > 0 || this.anyCanopyParts()) this.canopies.run(this.ch());
    this.physics.step();
    this.weaponBodies = undefined;
    if (this.ropeHazards.length > 0) this.ropeHazards = [];
    this.runGuns();
    this.runLasers();
    this.runCannons();
    this.runDrills();
    this.weaponBodies = undefined;
    if (this.heatOn) for (const robot of this.robots) runHeat(robot, this.dt, (part) => chunkIndex(robot, part.id));
    this.grapples.run(this.gh());
    if (this.structureOn) this.runStructure();
    this.damagePhase();
    if (this.terra) {
      const t = this.terra.settle();
      if (t) this.events.push({ tick: this.tickCount, robot: 0, kind: 'terrain', carved: t.carved, filled: t.filled });
    }
    this.fadeDebris();
    this.removeFallen();
    for (const c of this.controllers.values()) c.endTick();
    this.tickCount++;
  }

  /**
   * M10: a part that needs arming (`arming` in its def) is armed for good once its `arm` input is above 0.5, before
   * behaviors run, so arming and `detonate` on the same tick go off.
   * M11: a decoy is lit for good once its `ignite` input is above 0.5, before behaviors run, so a decoupler letting
   * it go on the same tick lets it go burning, standing in for the robot it was part of. A lit decoy burns down one
   * tick at a time and is destroyed (quietly: a decoy has no blast) when it reaches 0.
   */
  private armParts(): void {
    this.driftSmoke();
    for (const robot of this.robots) {
      const chans = this.channels.get(robot.id);
      for (const part of partLists(robot).arming) {
        if (part.def.smoke !== undefined) this.releaseSmoke(robot, part, chans?.get(part.id)?.get('on') ?? 0, part.def.smoke);
        if (part.def.decoy !== undefined) this.burnDecoy(robot, part, chans?.get(part.id)?.get('ignite') ?? 0, part.def.decoy.burn);
        if (part.def.jammer !== undefined) this.burnJammer(robot, part, chans?.get(part.id)?.get('ignite') ?? 0, part.def.jammer);
        if (part.armed !== false || (chans?.get(part.id)?.get('arm') ?? 0) <= 0.5) continue;
        part.armed = true;
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'armed', part: part.id });
      }
    }
  }

  /**
   * Batch: every solar panel adds its power times the cosine of the angle between its `acts` face and straight up
   * (nothing when it points level or down) to its chunk's energy pool, filling the containers up to capacity. A chunk's
   * panels are added up first, then poured in once, so the result never depends on part order. Runs before behaviors,
   * so a part can spend on the tick what the sun gave it. Panels in the sandbox's unlimited-energy mode make nothing.
   */
  private runSolar(): void {
    if (this.unlimited) return;
    for (const robot of this.robots) {
      let sums: Map<number, number> | undefined;
      for (const part of partLists(robot).solar) {
        const spec = part.def.solar;
        if (spec === undefined || part.health <= 0 || part.status?.ion !== undefined) continue;
        const up = this.muzzle(robot, part)?.dy ?? 0;
        if (up <= 0) continue;
        sums ??= new Map();
        const chunk = chunkIndex(robot, part.id);
        sums.set(chunk, (sums.get(chunk) ?? 0) + spec.power * (this.limpRule ? limpFactor(part) : 1) * up * this.dt);
      }
      if (!sums) continue;
      for (const [chunk, amount] of sums) {
        const containers = poolContainers(robot, chunk);
        if (fillContainers(containers, amount) <= 0) continue;
        for (const c of containers) {
          const held = robot.parts.get(c.id);
          if (held) held.stored = c.stored;
        }
      }
    }
  }

  /**
   * Every reactor adds its rating to its chunk's pool, or `push` times that when pushed; each chunk's reactors are
   * added up first, then poured in once, like solar panels, and a pool with no room takes less. What they may still
   * make this tick goes on the robot's behavior list (`ReactorPower`), so it is gone if the robot is rebuilt mid-tick.
   * Core or no core: a wreck's reactors run too (Logan). They make nothing in the sandbox's unlimited-energy mode.
   */
  private runReactors(): void {
    if (this.unlimited) return;
    for (const robot of this.robots) {
      const reactors = partLists(robot).reactors;
      if (reactors.length === 0) continue;
      const power: ReactorPower[] = [];
      const chans = this.channels.get(robot.id);
      for (const part of reactors) {
        const spec = part.def.reactor;
        if (spec === undefined || part.health <= 0 || part.status?.ion !== undefined) continue;
        const chunk = chunkIndex(robot, part.id);
        const made = (power[chunk] ??= { rating: 0, fill: 0, limit: 0, filled: 0, extra: 0 });
        const rated = spec.power * this.dt;
        const push = chans?.get(part.id)?.get('push') ?? 0;
        made.rating += rated;
        made.fill += push >= 1 ? rated * push : rated;
        made.limit += push >= 1 ? rated * push : push > 0 ? rated : rated * spec.cap;
      }
      const list = this.behaviorList(robot);
      power.forEach((made, chunk) => {
        // Never more than was poured: a sum of shares can round past it, and past rating is overdrive.
        made.filled = Math.min(made.fill, fillHeld(energyParts((list.pools ??= []), robot, chunk), made.fill));
      });
      list.power = power;
    }
  }

  /**
   * Once this tick's grants are settled: each reactor's load (what its chunk's reactors made, as times their rating)
   * and heat, the same line heating and cooling, then each chunk over its rating cooks what it should (`fry`). A chunk
   * that made nothing (Unlimited, or rebuilt mid-tick) just cools.
   */
  private settleReactors(): void {
    for (const robot of this.robots) {
      const reactors = partLists(robot).reactors;
      if (reactors.length === 0) continue;
      const list = this.behaviorList(robot);
      const power = list.power;
      const drew = list.drew;
      list.power = undefined;
      list.drew = undefined;
      let burns: number[] | undefined;
      for (const part of reactors) {
        const spec = part.def.reactor;
        if (spec === undefined) continue;
        const chunk = chunkIndex(robot, part.id);
        const made = power?.[chunk];
        const x = made && made.rating > 0 ? (made.filled + made.extra) / made.rating : 0;
        const over = Math.max(0, Math.min(1, (x - 1) / (spec.cap - 1)));
        const was = part.heat ?? 0;
        const heat = was + ((over * over - was) * this.dt) / spec.tau;
        part.heat = over === 0 && heat < REACTOR_COLD ? 0 : heat;
        part.load = x;
        if (over > 0) (burns ??= [])[chunk] = (burns[chunk] ?? 0) + spec.burn * part.heat * this.dt;
      }
      burns?.forEach((hp, chunk) => {
        const key = `${robot.id}:${chunk}`;
        if (!this.overloaded.has(key)) {
          this.overloaded.add(key);
          this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'overload', chunk });
        }
        this.fry(robot, chunk, hp, drew ?? []);
      });
    }
  }

  /**
   * `hp` of burn goes to a chunk's next victims: what a victim can take, the rest to the next, so a big robot is not
   * held to one part a tick. A fuse burns out and stays; only a part past the fuses loses health, and dies in the
   * damage phase like any other kill, with its own blast.
   */
  private fry(robot: Robot, chunk: number, hp: number, drew: readonly (readonly PlannedDraw[])[]): void {
    const fuses = partLists(robot).fuses;
    let left = hp;
    while (left > 0) {
      const fuse = this.nextFuse(robot, chunk, fuses);
      if (fuse) {
        left -= this.burn(robot, fuse, left);
        continue;
      }
      const victim = this.topDrawer(chunk, drew);
      if (!victim) return;
      const take = Math.min(left, victim.health);
      victim.health -= take;
      left -= take;
      if (victim.health <= 0) victim.cooked = true;
    }
  }

  /**
   * Burns a fuse by up to `hp`, a whole part's health being all of it, and returns what it took. Its charge stays whole
   * until it is all burnt, then is lost; with `stored` gone no pool or reading counts it. Its health is not touched.
   */
  private burn(robot: Robot, fuse: PartInstance, hp: number): number {
    const room = burnLeft(fuse);
    const take = Math.min(hp, room);
    const burnt = take < room ? (fuse.burnt ?? 0) + take / fuse.def.health : 1;
    if (burnt < 1) {
      fuse.burnt = burnt;
      return take;
    }
    fuse.burnt = 1;
    fuse.stored = undefined;
    const pose = this.poseOf(robot, fuse.id);
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'fried', part: fuse.id, partType: fuse.def.id, x: pose.x, y: pose.y });
    return take;
  }

  /** The chunk's fuse nearest to burnt out: it sticks, so one battery goes at a time instead of all being scratched. A burnt-out one is skipped. */
  private nextFuse(robot: Robot, chunk: number, fuses: readonly PartInstance[]): PartInstance | undefined {
    const tied: PartInstance[] = [];
    let low = Infinity;
    for (const p of fuses) {
      const left = burnLeft(p);
      if (p.health <= 0 || left <= 0 || left > low || chunkIndex(robot, p.id) !== chunk) continue;
      if (left < low) tied.length = 0;
      low = left;
      tied.push(p);
    }
    return this.pickOne(tied);
  }

  /**
   * What draws the most in the chunk this tick, both passes (a bay draws in the early one). Anything within
   * `TOP_DRAW_BAND` of the top counts as the top, lowest health first: propellers a hover trims a little apart lose
   * one at a time. A fuse is never one of them: frying takes no health off a fuse, however it draws.
   */
  private topDrawer(chunk: number, drew: readonly (readonly PlannedDraw[])[]): PartInstance | undefined {
    let top = 0;
    for (const pass of drew) for (const d of pass) if (d.chunk === chunk && d.request > top && d.part.health > 0 && d.part.def.fuse !== true) top = d.request;
    if (top <= 0) return undefined;
    const tied: PartInstance[] = [];
    let low = Infinity;
    for (const pass of drew) {
      for (const d of pass) {
        const p = d.part;
        if (d.chunk !== chunk || d.request < top * TOP_DRAW_BAND || p.health <= 0 || p.health > low || p.def.fuse === true) continue;
        if (p.health < low) tied.length = 0;
        low = p.health;
        tied.push(p);
      }
    }
    return this.pickOne(tied);
  }

  /** One of `tied`: the only one without touching the RNG, else one draw of the world's seeded RNG. */
  private pickOne(tied: readonly PartInstance[]): PartInstance | undefined {
    return tied.length > 1 ? tied[Math.floor(this.rng.next() * tied.length)] : tied[0];
  }

  /**
   * A reactor's fill is only what fit, so a robot flying on overdrive ends every tick with an empty pool and still
   * flies: powered is something stored, or a live reactor that made something this tick. For the app's flames and sound.
   */
  powered(robotId: number): boolean {
    if ((this.energy(robotId)?.stored ?? 0) > 0) return true;
    const robot = this.byId.get(robotId);
    return robot !== undefined && partLists(robot).reactors.some((p) => (p.load ?? 0) > 0);
  }

  /** A robot's live reactors for a readout: J/s at rating, the load they ran at last tick, the hottest. Undefined with none. */
  reactors(robotId: number): { power: number; load: number; heat: number } | undefined {
    const robot = this.byId.get(robotId);
    const live = robot ? partLists(robot).reactors.filter((p) => p.health > 0) : [];
    if (live.length === 0) return undefined;
    let power = 0;
    let made = 0;
    let heat = 0;
    for (const p of live) {
      const rated = p.def.reactor?.power ?? 0;
      power += rated;
      made += rated * (p.load ?? 0);
      heat = Math.max(heat, p.heat ?? 0);
    }
    return { power, load: made / power, heat };
  }

  /**
   * Batch: a smoke pod whose `on` input is above 0.5 releases its cloud where it is and is used up (health 0, so it
   * goes in the damage phase without a blast). The cloud stays where it was released, sinking slowly.
   */
  private releaseSmoke(robot: Robot, part: PartInstance, on: number, spec: { radius: number; seconds: number }): void {
    if (on <= 0.5 || part.health <= 0) return;
    const pose = this.poseOf(robot, part.id);
    const total = Math.max(1, Math.round(spec.seconds / this.dt));
    this.clouds.push({ x: pose.x, y: pose.y, radius: spec.radius, left: total, total });
    part.health = 0;
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'smoked', part: part.id, x: pose.x, y: pose.y, radius: spec.radius });
  }

  /** Batch: every cloud sinks a little and ages one tick; a spent one is gone. */
  private driftSmoke(): void {
    if (this.clouds.length === 0) return;
    for (const c of this.clouds) {
      c.left--;
      c.y -= SMOKE_DRIFT * this.dt;
    }
    this.clouds = this.clouds.filter((c) => c.left > 0);
  }

  /** Batch: smoke clouds now, oldest first, for drawing. Read only. */
  smokeClouds(): readonly SmokeCloud[] {
    return this.clouds;
  }

  /** The clouds that block sensors and weaken beams: none while the sandbox rule turns smoke and jammers off. */
  private blockingClouds(): readonly SmokeCloud[] {
    return this.noSmokeJam ? NO_CLOUDS : this.clouds;
  }

  private burnDecoy(robot: Robot, part: PartInstance, ignite: number, seconds: number): void {
    if (part.burn === undefined) {
      if (ignite <= 0.5 || part.health <= 0) return;
      part.burn = Math.max(1, Math.round(seconds / this.dt));
      part.decoyOf = robot.id;
      this.decoys.add(part);
      this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'lit', part: part.id, of: robot.id });
      return;
    }
    if (part.burn <= 0) return;
    part.burn--;
    if (part.burn > 0) return;
    part.health = 0;
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'burntOut', part: part.id });
  }

  /**
   * Batch: a jammer pod is lit for good once its `ignite` input is above 0.5 (same rule as a decoy), jams `seconds`
   * (its `burn` counts the ticks down), and is destroyed quietly when it reaches 0.
   */
  private burnJammer(robot: Robot, part: PartInstance, ignite: number, spec: JammerSpec): void {
    if (part.burn === undefined) {
      if (ignite <= 0.5 || part.health <= 0) return;
      part.burn = Math.max(1, Math.round(spec.seconds / this.dt));
      this.jammers.add(part);
      this.jamCache = undefined;
      const pose = this.poseOf(robot, part.id);
      this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'jamStarted', part: part.id, x: pose.x, y: pose.y, radius: spec.radius });
      return;
    }
    if (part.burn <= 0) return;
    part.burn--;
    if (part.burn > 0) return;
    part.health = 0;
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'burntOut', part: part.id });
  }

  /**
   * Batch: every bubble now, one per jamming pod, where the pod is. Undefined when none jams (the usual case costs
   * nothing). Computed once per tick.
   */
  private jamBubbles(): JamBubble[] | undefined {
    // The sandbox rule: no bubble blinds or hides anything, so sensors and radios work as if none were lit.
    if (this.jammers.size === 0 || this.noSmokeJam) return undefined;
    if (this.jamCache?.tick === this.tickCount) return this.jamCache.bubbles;
    const out: JamBubble[] = [];
    this.jammers.clear();
    // Each robot's own jammers, from its kept part list: a gunship piece used to look up all 52 pods of its titan's
    // blueprint every tick. Only which bubbles there are counts (`jammed`, `jamNear`), not their order.
    for (const r of this.robots) {
      for (const part of partLists(r).arming) {
        const spec = part.def.jammer;
        if (!spec || (part.burn ?? 0) <= 0 || !r.groups[part.group]) continue;
        this.jammers.add(part);
        const pose = this.poseOf(r, part.id);
        out.push({ x: pose.x, y: pose.y, radius: spec.radius, ...(spec.near !== undefined ? { near: spec.near } : {}) });
      }
    }
    const bubbles = out.length === 0 ? undefined : out;
    this.jamCache = { tick: this.tickCount, bubbles };
    return bubbles;
  }



  /**
   * Batch: gives every body of a robot a velocity as a kick on the next step, like the ones a rebuild gives new pieces
   * (the impact check ignores it). For tests and tools; a raw physics kick reads as a crash.
   */
  kickRobot(robot: Robot, vx: number, vy: number, w = 0): void {
    for (const g of robot.groups) {
      this.physics.kick(g.bodyId, vx, vy, w);
      this.launched.push(g.bodyId);
      this.kicked.set(g.bodyId, this.tickCount + 2);
    }
  }

  /** The body a robot is moved by (`moveRobot`): its core's, else its first. */
  private moveBody(robot: Robot): BodyId | undefined {
    const core = robot.primaryCoreId === undefined ? undefined : robot.parts.get(robot.primaryCoreId);
    return (core ? robot.groups[core.group] : robot.groups.find((g) => g !== undefined))?.bodyId;
  }

  /** The pose of the body a robot is moved by (`moveRobot`): its core's, else its first. Undefined for one gone or going. */
  moveAnchor(id: number): { x: number; y: number; angle: number } | undefined {
    const robot = this.robotById(id);
    const ref = robot && !this.removing(id) ? this.moveBody(robot) : undefined;
    if (ref === undefined) return undefined;
    const s = this.physics.state(ref);
    return { x: s.x, y: s.y, angle: s.angle };
  }

  /**
   * Where the sandbox's Move would put each of a robot's bodies (`moveRobot` with the same numbers), in its group order,
   * and whether every cell of it would be clear of the ground and of every other robot. Undefined for a robot that is
   * gone or waiting to be removed. Reads only.
   */
  movePlan(id: number, x: number, y: number, angle: number): { bodies: { x: number; y: number; angle: number }[]; fits: boolean } | undefined {
    const robot = this.robotById(id);
    const ref = robot && !this.removing(id) ? this.moveBody(robot) : undefined;
    if (!robot || ref === undefined) return undefined;
    const r = this.physics.state(ref);
    const turn = angle - r.angle;
    const c = cos(turn);
    const n = sin(turn);
    const bodies = robot.groups.map((g) => {
      const s = this.physics.state(g.bodyId);
      const dx = s.x - r.x;
      const dy = s.y - r.y;
      return { x: x + c * dx - n * dy, y: y + n * dx + c * dy, angle: s.angle + turn };
    });
    const probes: { x: number; y: number; shape: { shape: 'ball'; radius: number } }[] = [];
    for (const part of robot.parts.values()) {
      const b = bodies[part.group];
      if (!b) continue;
      const bc = cos(b.angle);
      const bn = sin(b.angle);
      for (const fc of part.footprint ?? part.def.footprint) {
        const o = rotateCell(fc, part.rot);
        const lx = part.localX + o.x;
        const ly = part.localY + o.y;
        probes.push({ x: b.x + bc * lx - bn * ly, y: b.y + bn * lx + bc * ly, shape: { shape: 'ball', radius: 0.45 } });
      }
    }
    const own = new Set(robot.groups.map((g) => g.bodyId));
    return { bodies, fits: !this.physics.overlapsShapes(probes, 0.02, own) };
  }

  /**
   * The sandbox's Move: picks a robot up and puts it down at once, as one rigid piece, its core's body (else its
   * first) at (x, y) turned to `angle`, standing still. Everything else it had stays: damage, energy, its tank and jobs,
   * what its scripts hold. Logged for replays like a removal. Like a kick, nothing it runs into straight after counts
   * as its crash. Whether it fits is the caller's to ask (`movePlan`). Returns whether it moved.
   */
  moveRobot(id: number, x: number, y: number, angle: number): boolean {
    if (![x, y, angle].every(Number.isFinite)) throw new Error('a move needs finite numbers x, y and angle');
    const robot = this.robotById(id);
    const ref = robot && !this.removing(id) ? this.moveBody(robot) : undefined;
    if (!robot || ref === undefined) return false;
    // Rebuilt where it goes, standing still: Rapier keeps a multibody's root at the angle it had whatever its body is
    // told, so a car with wheels would come down the same way up. A rebuild makes the bodies and joints anew there.
    const r = this.physics.state(ref);
    const turn = angle - r.angle;
    const c = cos(turn);
    const n = sin(turn);
    const to = (px: number, py: number): { x: number; y: number } => ({ x: x + c * (px - r.x) - n * (py - r.y), y: y + n * (px - r.x) + c * (py - r.y) });
    const carried = new Map<BodyId, BodyMotion>();
    for (const g of robot.groups) {
      const s = this.physics.state(g.bodyId);
      const mp = this.physics.massProperties(g.bodyId);
      const at = to(s.x, s.y);
      const com = to(mp.comX, mp.comY);
      carried.set(g.bodyId, { x: at.x, y: at.y, angle: s.angle + turn, comX: com.x, comY: com.y, vx: 0, vy: 0, w: 0 });
    }
    // Only this robot: any other waiting for its rebuild gets it in the step, as it would have.
    const others = [...this.dirty].filter((d) => d !== robot);
    this.dirty.clear();
    this.dirty.add(robot);
    this.carried = carried;
    try {
      this.rebuildDirty();
    } finally {
      this.carried = undefined;
      for (const d of others) this.dirty.add(d);
    }
    this.kickRobot(robot, 0, 0, 0);
    this.movedByHand.push({ robot: id, x, y, angle });
    return true;
  }

  /** Removes every robot nobody can control (debris, headless robots, bombs) on the next tick, logged for replays. */
  clearDebris(): void {
    this.pendingClearDebris = true;
  }

  /**
   * M16: removes robots by id on the next tick, logged for replays like Clear debris. Any robot can go, one you control
   * included (its control is dropped, as when its core is lost). Ids that are gone by then are skipped. Which robots
   * is the caller's choice (a click, a distance, a team): the world only takes the list.
   */
  removeRobots(ids: readonly number[]): void {
    for (const id of ids) {
      if (!Number.isInteger(id) || id < 1) throw new Error(`robot id must be a whole number, 1 or more, got ${String(id)}`);
      this.pendingRemove.add(id);
    }
  }

  /**
   * Takes parts off a robot on the next tick, logged for replays: each goes as a sold part does, quietly (no blast, no
   * juice), and is lost to the robot, so a repair script may make it again. Never its core. Ids not on it by then are
   * skipped. For scenes that start a robot damaged; a piece left cut off breaks away in the rebuild, as after any loss.
   */
  stripParts(robotId: number, ids: readonly string[]): void {
    if (!Number.isInteger(robotId) || robotId < 1) throw new Error(`robot id must be a whole number, 1 or more, got ${String(robotId)}`);
    this.pendingStrip.push({ robot: robotId, parts: [...ids] });
  }

  /**
   * Terrain: the sandbox's brush. On the next tick, every terrain cell within `r` m of (x, y) is made the material whose
   * char is `mat`, or dug out for ' ' (never bedrock; never filled where a robot is). Logged for replays. A world
   * without a terrain grid ignores it.
   */
  editTerrain(x: number, y: number, r: number, mat: string): void {
    if (!this.terra) return;
    if (![x, y, r].every(Number.isFinite) || !(r > 0) || r > 20) throw new Error(`a terrain edit needs a finite spot and a radius from 0 to 20 m, got (${x}, ${y}) r ${r}`);
    if (mat !== ' ' && materialByChar(mat) === undefined) throw new Error(`"${mat}" is no terrain material (a space digs)`);
    this.pendingTerrain.push({ x, y, r, mat });
  }

  /** The waiting strips; returns what was taken off, robot by robot. */
  private stripByHand(): { robot: number; parts: string[] }[] {
    const out: { robot: number; parts: string[] }[] = [];
    for (const s of this.pendingStrip) {
      const robot = this.robotById(s.robot);
      if (!robot) continue;
      const parts: string[] = [];
      for (const id of s.parts) {
        const part = robot.parts.get(id);
        if (!part || part.def.role === 'core') continue;
        robot.parts.delete(id);
        parts.push(id);
      }
      if (parts.length === 0) continue;
      this.dirty.add(robot);
      out.push({ robot: s.robot, parts });
    }
    this.pendingStrip = [];
    // Rebuilt now, before scripts run, so none sees a robot with parts gone but bodies not made again.
    if (out.length > 0) this.rebuildDirty();
    return out;
  }

  /** Whether the robot is waiting to be removed on the next tick (M16): the screen stops drawing it at once. */
  removing(id: number): boolean {
    return this.pendingRemove.has(id);
  }

  /** The waiting removals, in the order the robots are in; returns the ids removed. */
  private removeByHand(): number[] {
    const removed: number[] = [];
    for (const robot of [...this.robots]) {
      if (!this.pendingRemove.has(robot.id)) continue;
      this.removeRobot(robot);
      removed.push(robot.id);
    }
    this.pendingRemove.clear();
    return removed;
  }

  private removeDebris(): void {
    for (const robot of [...this.robots]) if (!this.controllers.has(robot.id)) this.removeRobot(robot);
  }

  /** Batch: broken-off coreless pieces that rest for 10 s fade away, and past 200 the oldest go (see debris.ts). */
  private fadeDebris(): void {
    const gone = sweepDebris(this.physics, this.robots, this.debrisRest, Math.max(1, Math.round(DEBRIS_REST_SECONDS / this.dt)));
    for (const robot of gone) this.removeRobot(robot);
  }

  /**
   * A robot wholly under the ground has fallen off the world, and goes. The ground is a slab 2 m thick that ends at its
   * edges, with nothing under it, while to the player it is solid earth. A drone that sank past the edge flew home
   * under the slab and hung there against its underside for good (its pilot cannot see the ground), inside what looks
   * like solid ground; pieces fell for 100 km. A robot only part way under, on the edge, stays.
   */
  private removeFallen(): void {
    // Terrain: in a terrain world a robot in a tunnel is under y 0 and still in the world; gone only once
    // wholly under the grid's floor (nothing gets there but over the slab's edge).
    const floor = this.terra ? this.terra.floor + UNDER_SURFACE : UNDER_SURFACE;
    for (const robot of this.robots.filter((r) => isUnderground(this.physics, r, floor))) {
      this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'fell', name: robot.name, team: robot.team, core: robot.primaryCoreId !== undefined, ...(robot.brokeFrom !== undefined ? { brokeFrom: robot.brokeFrom } : {}), ...(robot.scope !== undefined ? { scope: robot.scope } : {}) });
      this.removeRobot(robot);
    }
  }

  private removeRobot(robot: Robot): void {
    this.debrisRest.delete(robot.id);
    for (const g of robot.groups) {
      this.physics.removeBody(g.bodyId);
    }
    robot.groups = [];
    const i = this.robots.indexOf(robot);
    if (i >= 0) this.robots.splice(i, 1);
    this.byId.delete(robot.id);
    this.controllers.delete(robot.id);
    this.channels.delete(robot.id);
    this.runners.get(robot.id)?.dispose();
    this.runners.delete(robot.id);
    this.dirty.delete(robot);
    this.grown.delete(robot);
    this.used.delete(robot.id);
    this.logBudget.delete(robot.id);
    this.robotLogs.delete(robot.id);
    this.seen.delete(robot.id);
    this.seenDecoys.delete(robot.id);
    this.decoyCache = undefined;
    this.jamCache = undefined;
    this.scriptMarks.delete(robot.id);
    this.drives.delete(robot.id);
    for (const key of [...this.emptied]) if (key.startsWith(`${robot.id}:`)) this.emptied.delete(key);
    for (const key of [...this.lastSentEvent.keys()]) if (key.startsWith(`${robot.id}>`)) this.lastSentEvent.delete(key);
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'removed' });
  }

  /**
   * The damage phase (`03`, Cell removal pipeline), after the physics step: hard hits break parts with `impact`,
   * destroyed parts go (and explode if they do), changed robots are rebuilt and split, then blasts damage and push
   * parts, which can destroy more; repeat until nothing is left or the blast cap is reached. Pushes and the kicks
   * that give new bodies their velocity act on the next step.
   */
  private damagePhase(): void {
    this.checkCharges();
    this.checkImpacts();
    this.markBusy();
    runRepairs(this.rh());
    let budget = MAX_BLASTS_PER_TICK;
    // After the first pass no robot holds a part at 0 health but those a blast since has hurt: only they are looked at.
    let hurt: Set<Robot> | undefined;
    for (;;) {
      this.destroyDeadParts(hurt);
      this.rebuildDirty();
      if (this.queuedBlasts.length === 0 || budget === 0) break;
      const batch = this.queuedBlasts.splice(0, budget);
      budget -= batch.length;
      hurt = new Set();
      for (const b of batch) this.applyBlast(b, hurt);
    }
  }

  /**
   * Marks every part in use this tick (any of its def's `busy` channels not 0) with the tick, before jobs run, so a heal
   * on it stops and `heal()` refuses it for `BUSY_SECONDS` after (repair.ts). An input as the part's behavior reads it
   * (its def's default when nothing set it), an output as a script would read it after this tick (0 when it has none).
   */
  private markBusy(): void {
    // Robots in order, each one's busy parts, each part's busy channels in its def's order: the first that is not 0
    // marks it. Each def's inputs are looked up once (`busyPlan`), not searched per part per channel every tick.
    const tick = this.tickCount;
    for (const robot of this.robots) {
      const busy = partLists(robot).busy;
      if (busy.length === 0) continue;
      const chans = this.channels.get(robot.id);
      // Each busy part's map of input values, looked up once while the robot's channels and busy parts are the same
      // (as in `fillFeed`): a titan's thousand boosters were two lookups by id each, every tick.
      let kept = this.busyVals.get(robot);
      if (!kept || kept.busy !== busy || kept.chans !== chans) {
        const vals = busy.map((p) => chans?.get(p.id));
        const plans = busy.map((p) => busyPlan(p.def));
        kept = { busy, chans, vals, plans, slots: busy.map((p, b) => inputSlots(this.controllers.get(robot.id), chans, p.id, vals[b], plans[b] as BusyStep[])) };
        this.busyVals.set(robot, kept);
      }
      const vals = kept.vals;
      const plans = kept.plans;
      const slots = kept.slots;
      let reads: OutputReads | undefined;
      for (let b = 0; b < busy.length; b++) {
        const part = busy[b] as PartInstance;
        const plan = plans[b] as BusyStep[];
        const own = slots[b] as ({ readonly value: number } | undefined)[];
        for (let i = 0; i < plan.length; i++) {
          const step = plan[i] as BusyStep;
          let v: number;
          if (step.input !== undefined) {
            const slot = own[i];
            v = slot !== undefined ? slot.value : (vals[b]?.get(step.name) ?? step.input.default);
          } else {
            reads ??= this.outputReads(robot);
            v = this.outputOf(part, step.name, () => this.lazyPool(robot, chunkIndex(robot, part.id))(), reads) ?? 0;
          }
          if (v === 0) continue;
          part.lastBusy = tick;
          break;
        }
      }
    }
  }

  /**
   * Parts with `impact` (a warhead's fuze) break when a hit changes their body's velocity by more than `impact.speed`
   * in one step, gravity aside. Measured from the velocity, not Rapier's contact forces, which are not reported for
   * contacts on multibody links (a bomb bouncing off a car's roof went unnoticed). Thrust changes a body's speed by a
   * fraction of a meter per second per step, so only hits count.
   *
   * The fuzes above feel the jolt anywhere on the body. Bodies in `unsettled` (rebuilds, kicks, pushes) never count. Review
   * S3: a body that touches nothing feels its robot's velocity change instead of its own, so a fast-spinning robot does
   * not set off its own wheels' fuzes. Every part takes crash damage from what it touched (`contactCrash`).
   */
  /** A body's velocity change this step, gravity aside (`checkImpacts`): undefined for no such body, or one just kicked. */
  private ownHit(robot: Robot, index: number): { dv: number; ux: number; uy: number } | undefined {
    const group = robot.groups[index];
    if (!group || this.unsettled.has(group.bodyId)) return undefined;
    const s = this.physics.state(group.bodyId);
    const p = this.physics.prevState(group.bodyId);
    return crashHit(s.vx - p.vx, s.vy - p.vy - this.gravityY * this.dt);
  }

  /**
   * Review S3: the robot's velocity change, its bodies' weighted by mass, gravity aside. What its joints do between
   * its own bodies cancels out of it, so a wheel or a turret swung round by a spinning robot (`w * w * r * dt` a
   * step, with nothing touching it) feels only what the whole robot does. Undefined while any body is unsettled.
   */
  private wholeHit(robot: Robot): { dv: number; ux: number; uy: number } | undefined {
    let mass = 0;
    let mx = 0;
    let my = 0;
    for (const g of robot.groups) {
      if (this.unsettled.has(g.bodyId)) return undefined;
      const m = this.physics.massProperties(g.bodyId).mass;
      const s = this.physics.state(g.bodyId);
      const p = this.physics.prevState(g.bodyId);
      mass += m;
      mx += m * (s.vx - p.vx);
      my += m * (s.vy - p.vy - this.gravityY * this.dt);
    }
    return mass > 0 ? crashHit(mx / mass, my / mass) : undefined;
  }

  private checkImpacts(): void {
    for (const [body, until] of this.unsettled) if (until < this.tickCount) this.unsettled.delete(body);
    for (const [body, until] of this.kicked) if (until < this.tickCount) this.kicked.delete(body);
    const staged = this.contactCrash();
    // Whether each body touched anything on the step, asked at most once (`PhysicsWorld.hasContact`).
    const touching = new Map<BodyId, boolean>();
    const touches = (body: BodyId): boolean => {
      let t = touching.get(body);
      if (t === undefined) {
        t = this.physics.hasContact(body);
        touching.set(body, t);
      }
      return t;
    };
    for (const robot of this.robots) {
      const lists = partLists(robot);
      // Each body's velocity change this step (gravity aside), read once: undefined for a body that was just kicked.
      const hits: ({ dv: number; ux: number; uy: number } | undefined)[] = [];
      // The robot's own (`wholeHit`), worked out when first needed: null until then.
      let whole: { dv: number; ux: number; uy: number } | undefined | null = null;
      // The hit a body's parts feel: its own when it touches something (terrain, another robot, debris, its own
      // robot's other bodies), so a wheel landing or driven into a wall still takes its crash; else the robot's. A
      // single body is its robot, and a step that jolted nothing past `CRASH_FLOOR` either way breaks nothing.
      const chosen: ({ dv: number; ux: number; uy: number } | undefined)[] = [];
      // Whether a hit could set off a fuze of this robot: the usual tick it cannot, and no part is looked at.
      let felt = false;
      for (const index of lists.groups) {
        const own = this.ownHit(robot, index);
        hits[index] = own;
        let hit = own;
        const group = robot.groups[index];
        if (own && group && robot.groups.length > 1) {
          if (whole === null) whole = this.wholeHit(robot);
          const all = whole;
          if (Math.max(own.dv, all?.dv ?? Infinity) > CRASH_FLOOR && !touches(group.bodyId)) hit = all;
        }
        chosen[index] = hit;
        if (hit && !(hit.dv <= lists.shrugsOff)) felt = true;
      }
      if (felt) this.fuzeParts(lists.all, chosen);
      // M15: the robot's hardest hit this step, for the app's sound. Not state: nothing in the sim reads it.
      // Only a body that touches something: thrust alone can change a light body's speed this fast.
      let hardest = -1;
      let dv = IMPACT_HEARD;
      for (const index of lists.groups) {
        const hit = hits[index];
        const body = robot.groups[index]?.bodyId;
        if (hit && hit.dv > dv && body !== undefined && touches(body)) {
          hardest = index;
          dv = hit.dv;
        }
      }
      const group = robot.groups[hardest];
      if (group) {
        const s = this.physics.state(group.bodyId);
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'impact', x: s.x, y: s.y, dv, mass: this.physics.massProperties(group.bodyId).mass });
      }
    }
    // Crash damage, staged, then taken in robot and part order (the order it was staged in), so a fuze that broke a
    // part first leaves it broken, and the order hits were worked out in never matters.
    for (const [part, damage] of staged) if (part.health > 0) part.health -= damage;
  }

  /**
   * Crash by contact (`world/crash.ts`): the damage each part takes this step from what it touched. Fuzes and the
   * `impact` sound event still read each body's velocity change (`checkImpacts`).
   *
   * - Which bodies: every robot body and dynamic world box whose velocity changed by more than `CRASH_JOLT` this step
   *   (gravity aside), or whose turning changed that fast at its farthest part, and every body on the other side of
   *   one of their contacts that took energy out. So a body that hardly moved (a robot pinned under a ram, the far side
   *   of a squeeze) is found through what hit it, and its other contacts (the ground under it) are read too.
   * - Contacts (`PhysicsWorld.contactImpulses`) between the same two sides (two bodies, or a body and the terrain,
   *   which counts as one side) make an interface. Contacts between a robot's own bodies do not count.
   * - The energy a group of touching bodies lost this step (each contact's `contactWork`, from the two sides'
   *   velocities at the contact before and after, turning included, summed) is spread over the group's interfaces by
   *   how hard each was pushed and how soft it is (`crashLoad`): springs in series. So a slab driven into a wall
   *   through a box feels it at the box, and a robot crushed between a ram and the ground at both faces.
   * - Each interface's share is split between its two sides by the touching parts' hardness (the softer takes more;
   *   terrain infinitely hard, a dynamic box `CRASH_BOX_HARDNESS`), and a robot body feels its share spread over its
   *   mass (`crashMass`: its own, more when its joints pushed it into the hit; `crashFelt`). Shares from opposite
   *   sides never cancel. The parts of that body take each hit by their distance from where it landed (`crashWeight`).
   * - Review S3, as before: a body of a jointed robot feels its robot's whole velocity change (its bodies' weighted by
   *   mass), never more than the robot's hardest felt hit this step, at the distance from all the robot's hits; a part
   *   takes the larger of that and its own body's hits. So a car's hull feels its wheel stopped by a wall.
   * - Bodies in `kicked` take nothing; what they hit still takes its share. Their contacts with the terrain are left
   *   out altogether: a thrown body landing back on the ground within those ticks is not a hit. A rebuilt body is not
   *   `kicked`: it has the velocity it had, and takes its crashes.
   */
  private contactCrash(): Map<PartInstance, number> {
    const staged = new Map<PartInstance, number>();
    // Whether the body's velocity changed past the floor, or its turning did at `reach` from its center, gravity aside.
    const jolted = (body: BodyId, reach: number): boolean => {
      const s = this.physics.state(body);
      const p = this.physics.prevState(body);
      const dx = s.vx - p.vx;
      const dy = s.vy - p.vy - this.gravityY * this.dt;
      const dw = (s.w - p.w) * reach;
      return dx * dx + dy * dy > CRASH_JOLT * CRASH_JOLT || dw * dw > CRASH_JOLT * CRASH_JOLT;
    };
    // The usual tick nothing jolted anything: no contact is read and no part is looked at.
    const active: BodyId[] = [];
    for (const robot of this.robots) {
      const reach = this.reachOf(robot);
      robot.groups.forEach((g, i) => {
        if (jolted(g.bodyId, reach[i] ?? 0)) active.push(g.bodyId);
      });
    }
    for (const b of this.looseBoxes) if (this.physics.hasBody(b.id) && jolted(b.id, b.radius)) active.push(b.id);
    if (active.length === 0) return staged;

    const owner = new Map<BodyId, Robot>();
    for (const robot of this.robots) for (const g of robot.groups) owner.set(g.bodyId, robot);
    // A body's motion over the step: velocity before and after (center of mass, turning), center of mass, mass.
    type Motion = { m: number; cx: number; cy: number; bx: number; by: number; bw: number; ax: number; ay: number; aw: number };
    const motions = new Map<BodyId, Motion | null>();
    const motionOf = (body: BodyId): Motion | null => {
      let m = motions.get(body);
      if (m !== undefined) return m;
      if (!this.physics.hasBody(body) || !this.physics.isDynamic(body)) m = null;
      else {
        const mp = this.physics.massProperties(body);
        const s = this.physics.state(body);
        const p = this.physics.prevState(body);
        m = { m: mp.mass, cx: mp.comX, cy: mp.comY, bx: p.vx, by: p.vy, bw: p.w, ax: s.vx, ay: s.vy, aw: s.w };
      }
      motions.set(body, m);
      return m;
    };

    const internal = (c: ContactImpulse): boolean => {
      const r = owner.get(c.body1);
      return r !== undefined && r === owner.get(c.body2);
    };
    // The work a contact did on the step (J), from the two sides' velocities at its point.
    const works = new Map<ContactImpulse, number>();
    const workOf = (c: ContactImpulse): number => {
      const known = works.get(c);
      if (known !== undefined) return known;
      const m1 = motionOf(c.body1);
      const m2 = motionOf(c.body2);
      const at = (m: Motion | null, after: boolean): { x: number; y: number } => {
        if (!m) return { x: 0, y: 0 };
        const w = after ? m.aw : m.bw;
        return { x: (after ? m.ax : m.bx) - w * (c.py - m.cy), y: (after ? m.ay : m.by) + w * (c.px - m.cx) };
      };
      const b1 = at(m1, false);
      const b2 = at(m2, false);
      const a1 = at(m1, true);
      const a2 = at(m2, true);
      const e = contactWork(c.jx, c.jy, b1.x - b2.x, b1.y - b2.y, a1.x - a2.x, a1.y - a2.y);
      works.set(c, e);
      return e;
    };
    const contacts = this.physics.contactImpulses(active, (found, asked) => {
      const more = new Set<BodyId>();
      for (const c of found) {
        if (internal(c) || !(workOf(c) > 0)) continue;
        for (const body of [c.body1, c.body2]) if (!asked.has(body) && motionOf(body)) more.add(body);
      }
      return more;
    });

    // Interfaces: the contacts between the same two sides. A side is a body, or the terrain (every fixed body as one).
    type Side = { body: BodyId | undefined; soft: number };
    type Face = { a: Side; b: Side; jx: number; jy: number; push: number; work: number; points: { x: number; y: number; j: number }[]; top: number; group: number };
    const faces = new Map<string, Face>();
    const sideOf = (body: BodyId): string => (motionOf(body) ? String(body) : 't');
    const softOf = (body: BodyId, partId: string | undefined): number => {
      const robot = owner.get(body);
      if (robot) return 1 / (robot.parts.get(partId ?? '')?.def.crash?.hardness ?? CRASH_HARDNESS);
      return motionOf(body) ? 1 / CRASH_BOX_HARDNESS : 0;
    };
    for (const c of contacts) {
      if (internal(c)) continue;
      const s1 = sideOf(c.body1);
      const s2 = sideOf(c.body2);
      if (s1 === 't' && s2 === 't') continue;
      // A thrown body pressed onto the terrain (a recoil, a release) is not a hit: left out, energy and load, so it
      // neither hurts nor takes a share of a real hit on the same step.
      if ((s1 === 't' && this.kicked.has(c.body2)) || (s2 === 't' && this.kicked.has(c.body1))) continue;
      // In order: the dynamic side first, then by body id, so both orders of a pair are one interface.
      const flip = s1 === 't' || (s2 !== 't' && c.body2 < c.body1);
      const key = flip ? `${s2}|${s1}` : `${s1}|${s2}`;
      let f = faces.get(key);
      if (!f) {
        f = { a: { body: flip ? c.body2 : c.body1, soft: 0 }, b: { body: (flip ? s1 : s2) === 't' ? undefined : flip ? c.body1 : c.body2, soft: 0 }, jx: 0, jy: 0, push: 0, work: 0, points: [], top: 0, group: -1 };
        faces.set(key, f);
      }
      // The impulse on side a.
      const jx = flip ? c.jx : -c.jx;
      const jy = flip ? c.jy : -c.jy;
      const j = Math.sqrt(jx * jx + jy * jy);
      f.jx += jx;
      f.jy += jy;
      f.push += j;
      f.a.soft += j * softOf(flip ? c.body2 : c.body1, flip ? c.owner2 : c.owner1);
      f.b.soft += j * softOf(flip ? c.body1 : c.body2, flip ? c.owner1 : c.owner2);
      f.work += workOf(c);
      for (const p of c.points.length > 0 ? c.points : [{ x: c.px, y: c.py }]) f.points.push({ x: p.x, y: p.y, j });
      if (j > f.top) f.top = j;
    }
    // A body that hits dirt hard dents it where it landed, by the energy past a `DENT_SPEED` landing's. A world without
    // a grid has nothing to dent.
    if (this.terra) {
      for (const f of faces.values()) {
        if (f.a.body === undefined || f.b.body !== undefined) continue;
        const spare = f.work - 0.5 * (motionOf(f.a.body)?.m ?? 0) * DENT_SPEED * DENT_SPEED;
        if (spare > 0) this.terra.dent(f.points.filter((p) => p.j >= CRASH_LANDED_SHARE * f.top), spare);
      }
    }
    // What every outside interface pushed each body with, for what its joints pushed it with (`crashMass`).
    const outside = new Map<BodyId, { x: number; y: number }>();
    for (const f of faces.values()) {
      for (const [body, sign] of [[f.a.body, 1], [f.b.body, -1]] as const) {
        if (body === undefined) continue;
        const o = outside.get(body);
        if (o) {
          o.x += sign * f.jx;
          o.y += sign * f.jy;
        } else outside.set(body, { x: sign * f.jx, y: sign * f.jy });
      }
    }
    // Groups of touching bodies (a robot's bodies are one), the terrain joining none.
    const parent = new Map<string, string>();
    const root = (k: string): string => {
      let r = k;
      while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
      parent.set(k, r);
      return r;
    };
    const join = (x: string, y: string): void => {
      const rx = root(x);
      const ry = root(y);
      if (rx !== ry) parent.set(ry < rx ? rx : ry, ry < rx ? ry : rx);
    };
    const groupKey = (body: BodyId): string => {
      const robot = owner.get(body);
      return robot ? `r${robot.id}` : `b${body}`;
    };
    for (const f of faces.values()) {
      if (f.a.body === undefined) continue;
      const ka = groupKey(f.a.body);
      if (!parent.has(ka)) parent.set(ka, ka);
      if (f.b.body !== undefined) {
        const kb = groupKey(f.b.body);
        if (!parent.has(kb)) parent.set(kb, kb);
        join(ka, kb);
      }
    }
    const energy = new Map<string, number>();
    const load = new Map<string, number>();
    for (const f of faces.values()) {
      if (f.a.body === undefined) continue;
      const g = root(groupKey(f.a.body));
      energy.set(g, (energy.get(g) ?? 0) + f.work);
      load.set(g, (load.get(g) ?? 0) + crashLoad(f.jx, f.jy, f.push, f.a.soft + f.b.soft));
    }

    // Each robot body's hits: its sides' shares of the interfaces it is on.
    type Hit = { energy: number; jx: number; jy: number; at: (x: number, y: number) => number; landed: { x: number; y: number }[] };
    const hits = new Map<BodyId, Hit[]>();
    for (const f of faces.values()) {
      if (f.a.body === undefined) continue;
      const g = root(groupKey(f.a.body));
      const total = energy.get(g) ?? 0;
      const all = load.get(g) ?? 0;
      if (!(total > 0) || !(all > 0)) continue;
      const share = (total * crashLoad(f.jx, f.jy, f.push, f.a.soft + f.b.soft)) / all;
      if (!(share > 0)) continue;
      const soft = f.a.soft + f.b.soft;
      const landed = f.points.filter((p) => p.j >= CRASH_LANDED_SHARE * f.top);
      for (const [side, sign] of [[f.a, 1], [f.b, -1]] as const) {
        if (side.body === undefined || !owner.has(side.body) || !(soft > 0)) continue;
        let list = hits.get(side.body);
        if (!list) hits.set(side.body, (list = []));
        list.push({ energy: (share * side.soft) / soft, jx: sign * f.jx, jy: sign * f.jy, at: nearestDistance(landed), landed });
      }
    }
    for (const robot of this.robots) {
      let most = 0;
      let mass = 0;
      for (const g of robot.groups) mass += motionOf(g.bodyId)?.m ?? 0;
      // Each body's felt hits (over the floor), and every point where one landed on the robot.
      const felt = new Map<number, { speed: number; at: (x: number, y: number) => number }[]>();
      const landedAll: { x: number; y: number }[] = [];
      robot.groups.forEach((g, index) => {
        const list = hits.get(g.bodyId);
        const m = motionOf(g.bodyId);
        if (!list || !m) return;
        const ox = outside.get(g.bodyId)?.x ?? 0;
        const oy = outside.get(g.bodyId)?.y ?? 0;
        for (const hit of list) {
          let effective = m.m;
          if (robot.groups.length > 1 && this.physics.isLinked(g.bodyId)) {
            const px = m.m * (m.ax - m.bx) - (ox - hit.jx);
            const py = m.m * (m.ay - m.by - this.gravityY * this.dt) - (oy - hit.jy);
            effective = crashMass(m.m, mass, hit.jx, hit.jy, px, py);
          }
          const speed = crashFelt(hit.energy, effective);
          if (!(speed > CRASH_FLOOR) || hit.landed.length === 0) continue;
          for (const p of hit.landed) landedAll.push(p);
          let own = felt.get(index);
          if (!own) felt.set(index, (own = []));
          own.push({ speed, at: hit.at });
          if (!this.kicked.has(g.bodyId) && speed > most) most = speed;
        }
      });
      if (felt.size === 0) continue;
      // Review S3: the robot's whole velocity change, never past its hardest felt hit, for a jointed robot.
      let passed = 0;
      if (robot.groups.length > 1 && !robot.groups.some((g) => this.kicked.has(g.bodyId))) {
        let mx = 0;
        let my = 0;
        for (const g of robot.groups) {
          const m = motionOf(g.bodyId);
          if (!m) continue;
          mx += m.m * (m.ax - m.bx);
          my += m.m * (m.ay - m.by - this.gravityY * this.dt);
        }
        if (mass > 0) passed = Math.min(most, Math.sqrt(mx * mx + my * my) / mass);
      }
      const passedAt = passed > CRASH_FLOOR && landedAll.length > 0 ? nearestDistance(landedAll) : undefined;
      const frames = new Map<number, { x: number; y: number; c: number; n: number }>();
      for (const part of partLists(robot).all) {
        const group = robot.groups[part.group];
        if (!group || this.kicked.has(group.bodyId)) continue;
        const own = felt.get(part.group);
        if (!own && !passedAt) continue;
        let f = frames.get(part.group);
        if (!f) {
          const st = this.physics.state(group.bodyId);
          f = { x: st.x, y: st.y, c: cos(st.angle), n: sin(st.angle) };
          frames.set(part.group, f);
        }
        const x = f.x + f.c * part.localX - f.n * part.localY;
        const y = f.y + f.n * part.localX + f.c * part.localY;
        let damage = 0;
        for (const h of own ?? []) {
          const fraction = crashFraction(h.speed, part.def.crash);
          if (fraction > 0) damage += part.def.health * fraction * crashWeight(h.at(x, y));
        }
        if (passedAt) {
          const fraction = crashFraction(passed, part.def.crash);
          if (fraction > 0) damage = Math.max(damage, part.def.health * fraction * crashWeight(passedAt(x, y)));
        }
        if (damage > 0) staged.set(part, damage);
      }
    }
    return staged;
  }

  /** How far each of the robot's bodies reaches from its origin (its parts' cells), for how fast its turning changes there. */
  private reachOf(robot: Robot): number[] {
    const known = this.reaches.get(robot);
    if (known && known.version === robot.version) return known.reach;
    const reach = robot.groups.map(() => 0);
    for (const part of robot.parts.values()) {
      const r = Math.sqrt(part.localX * part.localX + part.localY * part.localY) + 1;
      if (r > (reach[part.group] ?? 0)) reach[part.group] = r;
    }
    this.reaches.set(robot, { version: robot.version, reach });
    return reach;
  }

  /** The fuzes of a robot that felt a hit one could go off at (`checkImpacts`), `chosen` by body group. */
  private fuzeParts(parts: readonly PartInstance[], chosen: readonly ({ dv: number; ux: number; uy: number } | undefined)[]): void {
    for (const part of parts) {
      const hit = chosen[part.group];
      if (!hit) continue;
      // A part that needs arming has its fuze off until it is armed (M10).
      if (part.def.impact && part.armed !== false && hit.dv > part.def.impact.speed) part.health = 0;
      // An armed charge with a crash fuze goes off on a hard hit (a ram), before crash damage could break it as a dud.
      const crash = part.def.charge?.crash;
      if (crash !== undefined && part.armed === true && part.fired !== true && part.health > 0 && hit.dv > crash) {
        part.fired = true;
        part.health = 0;
      }
    }
  }

  /**
   * Batch: an armed charge (`charge` in its def) goes off when any part cell of a robot of another team comes within its
   * `radius`: it is marked `fired` and set to 0 health, so the destroy step below gives it its blast (a charge destroyed
   * any other way is a dud). A burning flare counts as the robot it stands in for, like a sensor sees it (M11); a robot
   * nobody controls (debris, a wreck) does not count, like a contact of side none. Robots and parts are scanned in
   * order and the first cell in range sets it off, so the outcome never depends on anything but the state.
   */
  private checkCharges(): void {
    let charges: { robot: Robot; part: PartInstance }[] | undefined;
    for (const robot of this.robots) {
      for (const part of partLists(robot).charges) {
        if (part.armed !== true || part.health <= 0 || part.fired === true) continue;
        (charges ??= []).push({ robot, part });
      }
    }
    if (!charges) return;
    // What each robot is to a charge, worked out once on first use however many charges ask.
    const hulls = new Map<Robot, Hull>();
    const nearBody: boolean[] = [];
    for (const { robot, part } of charges) {
      const radius = part.def.charge?.radius ?? 0;
      const at = this.poseOf(robot, part.id);
      const sq = radius * radius;
      const near = (): boolean => {
        for (const other of this.robots) {
          if (other === robot) continue;
          let hull = hulls.get(other);
          if (!hull) {
            hull = this.hull(other);
            hulls.set(other, hull);
          }
          // Nothing of it can count: its own parts are a friend's or nobody's, and it carries no flare standing in for another robot.
          if (!hull.standIns && (other.team === robot.team || !this.controllers.has(other.id))) continue;
          // Only the bodies whose box (around their parts' cells) comes within the radius can have a cell in range.
          let any = false;
          for (let g = 0; g < hull.boxes.length; g++) {
            const box = hull.boxes[g];
            const close = box !== undefined && nearBox(box, hull.body(g), at, radius + CHARGE_SLACK);
            nearBody[g] = close;
            any ||= close;
          }
          if (!any) continue;
          for (const p of other.parts.values()) {
            if (!other.groups[p.group] || nearBody[p.group] !== true) continue;
            const decoy = (p.burn ?? 0) > 0 && p.decoyOf !== undefined && p.decoyOf !== other.id ? this.byId.get(p.decoyOf) : undefined;
            const seen = decoy ?? other;
            if (seen === robot || seen.team === robot.team || !this.controllers.has(seen.id)) continue;
            const b = hull.body(p.group);
            const x = b.s.x + b.c * p.localX - b.n * p.localY;
            const y = b.s.y + b.n * p.localX + b.c * p.localY;
            // A part of one cell is its pose: tested as it stands, with no pose or list made for it.
            if ((p.footprint ?? p.def.footprint).length === 1) {
              if ((x - at.x) * (x - at.x) + (y - at.y) * (y - at.y) <= sq) return true;
              continue;
            }
            const cells = footprintPoses({ x, y, angle: b.s.angle }, p);
            if (cells.some((c) => (c.x - at.x) * (c.x - at.x) + (c.y - at.y) * (c.y - at.y) <= sq)) return true;
          }
        }
        return false;
      };
      if (!near()) continue;
      part.fired = true;
      part.health = 0;
    }
  }

  /**
   * A robot as the charge check sees it: per body, the box around its parts' cells in the body's own frame (so a
   * charge far from every box skips the robot without looking at a part), each body's state read once, and whether
   * any of its parts is a burning flare standing in for another robot.
   */
  private hull(robot: Robot): Hull {
    const lists = partLists(robot);
    // Only a decoy is ever lit for a robot (`burnDecoy`), and the arming list holds every decoy.
    let standIns = false;
    for (const p of lists.arming) {
      if ((p.burn ?? 0) > 0 && p.decoyOf !== undefined && p.decoyOf !== robot.id) {
        standIns = true;
        break;
      }
    }
    // The boxes hold while the robot is as it was (its part lists' key: version, map of parts, count).
    let boxes = this.hullBoxes.get(lists);
    if (!boxes) {
      boxes = this.hullBoxesOf(robot, lists.all);
      this.hullBoxes.set(lists, boxes);
    }
    const bodies: (BodyPose | undefined)[] = [];
    const body = (group: number): BodyPose => {
      let b = bodies[group];
      if (!b) {
        const s = this.physics.state(robot.groups[group]?.bodyId ?? 0);
        b = { s, c: cos(s.angle), n: sin(s.angle) };
        bodies[group] = b;
      }
      return b;
    };
    return { standIns, boxes, body };
  }

  /** Each body's box around its parts' cells, in its own frame (`hull`). */
  private hullBoxesOf(robot: Robot, parts: readonly PartInstance[]): (HullBox | undefined)[] {
    const boxes: (HullBox | undefined)[] = [];
    for (const p of parts) {
      if (!robot.groups[p.group]) continue;
      let box = boxes[p.group];
      if (!box) {
        box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
        boxes[p.group] = box;
      }
      const cells = p.footprint ?? p.def.footprint;
      if (cells.length === 1) {
        growBox(box, p.localX, p.localY);
      } else {
        for (const fc of cells) {
          const o = rotateCell(fc, p.rot);
          growBox(box, p.localX + o.x, p.localY + o.y);
        }
      }
    }
    return boxes;
  }

  /** Removes every part at 0 health (robots in order, parts in blueprint order) and queues its blast if it has one. */
  private destroyDeadParts(only?: ReadonlySet<Robot>): void {
    for (const robot of this.robots) {
      if (only && !only.has(robot)) continue;
      // A robot holds its parts in blueprint order (`Robot.parts`), so a small piece of a big robot looks at its own
      // parts only, not at every part its blueprint ever had.
      const all = partLists(robot).all;
      for (let i = 0; i < all.length; i++) {
        const part = all[i] as PartInstance;
        if (part.health > 0) continue;
        const pose = this.poseOf(robot, part.id);
        robot.parts.delete(part.id);
        this.dirty.add(robot);
        // An unarmed part that needs arming breaks like any other part (M10). A charge blasts only when it was set off
        // (Batch): shot or caught in a blast, it breaks as a dud.
        // A reactor blasts by how hot it is, whatever destroyed it.
        const explode = part.armed === false || (part.def.charge !== undefined && part.fired !== true) ? undefined : hotBlast(part.def.onDestroyed?.explode, part.def.reactor?.blast, part.heat ?? 0);
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'partDestroyed', part: part.id, partType: part.def.id, x: pose.x, y: pose.y, exploded: explode !== undefined, ...(part.burn === 0 ? { burntOut: true as const } : {}), ...(part.cooked === true ? { cooked: true as const } : {}) });
        if (explode) this.queuedBlasts.push({ robot: robot.id, x: pose.x, y: pose.y, spec: explode });
      }
    }
  }

  /**
   * Rebuilds every changed robot into its pieces (`rebuildRobot`) and sorts out control (`04`): the robot keeps its
   * controller and scripts while its active core lives; without it, it latches its last values. A new piece latches
   * too, unless its single core woke up, which starts fresh with its parts' auto controls.
   */
  private rebuildDirty(): void {
    // The usual call (every pass of the damage phase) has nothing to rebuild: no copy of the robot list then.
    if (this.dirty.size === 0) return;
    this.decoyCache = undefined;
    this.jamCache = undefined;
    for (const robot of [...this.robots]) {
      if (!this.dirty.has(robot)) continue;
      this.dirty.delete(robot);
      const grew = this.grown.delete(robot);
      const fired = this.fired.delete(robot);
      const controller = this.controllers.get(robot.id);
      const latched = controller ? controller.values(true) : (this.channels.get(robot.id) ?? new Map<string, Map<string, number>>());
      // A body thrown a tick ago is still thrown when it is rebuilt: its pieces keep the rest of its time.
      let thrown = -1;
      for (const g of robot.groups) thrown = Math.max(thrown, this.kicked.get(g.bodyId) ?? -1);
      const pieces = rebuildRobot(
        {
          physics: this.physics,
          tick: this.tickCount,
          motion: (body) => this.motion(body),
          kick: (body, vx, vy, w) => this.launch(body, { vx, vy, w }),
          newRobotId: () => this.nextRobotId++,
          full: this.fullRebuild,
          tally: this.rebuilds,
        },
        robot,
      );
      if (thrown >= 0) for (const piece of pieces) for (const g of piece.groups) this.kicked.set(g.bodyId, thrown);
      if (fired) for (const piece of pieces) if (piece !== robot) for (const id of piece.parts.keys()) (robot.letGo ??= new Set()).add(id);
      if (pieces.length === 0) {
        // Wiped whole in one step (a big blast): its core went with the rest, so it is lost here as it is when it goes alone.
        if (controller) this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'coreLost' });
        this.removeRobot(robot);
        continue;
      }
      if (controller && robot.primaryCoreId === undefined) {
        this.controllers.delete(robot.id);
        this.runners.get(robot.id)?.dispose();
        this.runners.delete(robot.id);
        this.channels.set(robot.id, latchedFor(latched, robot));
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'coreLost' });
      } else if (controller && grew) {
        // It grew parts (M12): a controller for its new controls, keeping held keys and toggles.
        const grown = controllerFor(robot, this.registry);
        if (grown) {
          grown.carryFrom(controller);
          grown.restrict(robot.parts);
          this.controllers.set(robot.id, grown);
          this.channels.set(robot.id, grown.values());
        }
      } else if (controller) {
        controller.restrict(robot.parts);
        this.channels.set(robot.id, latchedFor(controller.values(), robot));
      } else {
        this.channels.set(robot.id, latchedFor(latched, robot));
      }
      for (const piece of pieces.slice(1)) {
        this.robots.push(piece);
        this.byId.set(piece.id, piece);
        // Combine: a guest's core coming off wakes as the guest it was, with its own name, tags and scripts.
        const restored = piece.woke === true && this.restoreGuest(piece);
        const woke = piece.woke || restored ? controllerFor(piece, this.registry) : undefined;
        if (woke) {
          this.controllers.set(piece.id, woke);
          this.channels.set(piece.id, woke.values());
          // A core with controls of its own (a placed missile's) starts its scripts; they first run next tick.
          this.startScripts(piece, restored ? piece.blueprint.scripts : (coreControls(piece)?.scripts ?? []));
          const undocked = dockParts(piece).some((p) => p.dock?.docked === 1 && partner(piece, p) === undefined);
          this.events.push({ tick: this.tickCount, robot: piece.id, kind: 'coreWoke', from: robot.id, ...(undocked ? { undocked: true as const } : {}) });
        } else {
          this.channels.set(piece.id, latchedFor(latched, piece));
        }
      }
      if (pieces.length > 1) this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'split', pieces: pieces.slice(1).map((p) => p.id) });
    }
  }

  /**
   * Gives a new body (a rebuilt piece's) its velocity. A body with no joints has it set outright, so it is the body's
   * velocity at once and everything that acts on it in the next step counts (review S1). A multibody link cannot be
   * written to: it gets a kick, in the first substep of the next step (`PhysicsWorld.applyKicks`), and reads as moving
   * so until then. Either way the body is unsettled for that step and the two after (fuzes only: it has the velocity
   * it had, so it is not `kicked`).
   */
  private launch(body: BodyId, kick: Kick): void {
    if (this.physics.isLinked(body)) this.physics.kick(body, kick.vx, kick.vy, kick.w);
    else this.physics.setVelocity(body, kick.vx, kick.vy, kick.w);
    this.launched.push(body);
  }

  /**
   * A body's state with its true velocity (review S2: a new body read as standing still for a tick). The physics
   * wrapper answers for a kick it has not applied yet (`PhysicsWorld.state`).
   */
  private bodyState(body: BodyId): BodyState {
    return this.physics.state(body);
  }

  /** The fuzes ignore the body this step and the next two. */
  private unsettle(body: BodyId): void {
    this.unsettled.set(body, Math.max(this.unsettled.get(body) ?? 0, this.tickCount + 2));
  }

  /** A body's pose and motion, for the pieces a rebuild makes of it. */
  private motion(body: BodyId): BodyMotion {
    const carried = this.carried?.get(body);
    if (carried) return carried;
    const s = this.bodyState(body);
    const mp = this.physics.massProperties(body);
    return { x: s.x, y: s.y, angle: s.angle, comX: mp.comX, comY: mp.comY, vx: s.vx, vy: s.vy, w: s.w };
  }

  /** One blast: damage and push every part cell of every robot near it (`damage/explosion`). Terrain is immune. */
  private applyBlast(b: QueuedBlast, hurt?: Set<Robot>): void {
    if (this.grapples.active) this.grapples.blast(this.gh(), b.x, b.y, b.spec.radius, b.spec.damage);
    const reach = Math.max(b.spec.radius, b.spec.pushRadius) + 1;
    const targets: PartInstance[] = [];
    const cells: BlastCell[] = [];
    // Which target each cell belongs to: a multi-cell part (M12) has a cell for each footprint cell.
    const owners: number[] = [];
    // Which robot each target is on, for `hurt`.
    const holders: Robot[] = [];
    for (const robot of this.robots) {
      for (const part of robot.parts.values()) {
        // Destroyed by an earlier blast in this batch: gone, so it neither takes damage nor covers anything.
        if (part.health <= 0) continue;
        const group = robot.groups[part.group];
        let pose: { x: number; y: number; angle: number };
        if (group) {
          // `partWorldPose` written out: a part of one cell out of reach is passed over without a pose made for it.
          const s = this.physics.state(group.bodyId);
          const { c, n } = this.physics.turn(group.bodyId);
          const x = s.x + c * part.localX - n * part.localY;
          const y = s.y + n * part.localX + c * part.localY;
          if ((part.footprint ?? part.def.footprint).length === 1 && !((x - b.x) * (x - b.x) + (y - b.y) * (y - b.y) <= reach * reach)) continue;
          pose = { x, y, angle: s.angle };
        } else pose = this.poseOf(robot, part.id);
        const own = (part.footprint ?? part.def.footprint).length === 1 ? [pose] : footprintPoses(pose, part);
        const near = own.filter((c) => (c.x - b.x) * (c.x - b.x) + (c.y - b.y) * (c.y - b.y) <= reach * reach);
        if (near.length === 0) continue;
        for (const c of near) {
          cells.push(c);
          owners.push(targets.length);
        }
        targets.push(part);
        holders.push(robot);
      }
    }
    const terra = this.terra;
    const fx = blastEffects({ x: b.x, y: b.y }, b.spec, cells, this.physics.terrainBoxes(), terra ? (ax, ay, bx, by) => terra.cover(ax, ay, bx, by) : undefined);
    // Terrain: the blast carves the cells around it, or a dirt bomb's fills the air around it.
    if (terra && b.spec.fill) {
      const cell = { shape: 'box' as const, hx: 0.45, hy: 0.45 };
      terra.paint(b.x, b.y, b.spec.fill.radius, materialIndex(b.spec.fill.material), (x, y) => this.physics.overlappingBodies([{ x, y, shape: cell }]).length > 0);
    } else if (terra) terra.blast(b.x, b.y, b.spec.radius, b.spec.damage);
    // A part takes the damage of its worst hit cell, and the push of all its cells together, applied at its origin cell
    // (so an off-center hit on a big part does not turn it; fine for now).
    const damage = targets.map(() => 0);
    const push = targets.map(() => ({ jx: 0, jy: 0 }));
    owners.forEach((t, i) => {
      damage[t] = Math.max(damage[t] ?? 0, fx.damage[i] ?? 0);
      const p = fx.push[i];
      const into = push[t];
      if (p && into) {
        into.jx += p.jx;
        into.jy += p.jy;
      }
    });
    targets.forEach((part, i) => {
      const d = damage[i] ?? 0;
      const p = push[i];
      if (d > 0) {
        part.health -= d;
        hurt?.add(holders[i] as Robot);
      }
      if (p && (p.jx !== 0 || p.jy !== 0)) this.pendingPushes.push({ part, jx: p.jx, jy: p.jy });
    });
    this.events.push({ tick: this.tickCount, robot: b.robot, kind: 'explosion', x: b.x, y: b.y, radius: b.spec.radius });
  }

  /**
   * Just before the physics step: pushes at each surviving part's cell, as forces for this step. Every body of a pushed
   * robot, and every body given its velocity outright since the last step (`launch`), is unsettled for this step and
   * the next two: its velocity jumps for a reason other than a hit. A pushed robot is `kicked` as well, for the same
   * ticks, when the push was a release or when all of its pushes this tick together could move it past `CRASH_FLOOR`:
   * a blast or a bolt that barely stirs a titan does not make it crash proof.
   */
  private applyPendingForces(): void {
    const settle = (body: BodyId): void => this.unsettle(body);
    for (const body of this.launched) if (this.physics.hasBody(body)) settle(body);
    this.launched = [];
    if (this.pendingPushes.length === 0) return;
    // Every robot's lists up to date, so a part held by a robot in the world has that robot as its `holder`.
    for (const robot of this.robots) partLists(robot);
    const pushed = new Map<Robot, { jx: number; jy: number; release: boolean }>();
    for (const p of this.pendingPushes) {
      const holder = p.part.holder;
      const robot = holder && holder.parts.get(p.part.id) === p.part && this.byId.get(holder.id) === holder ? holder : undefined;
      const group = robot?.groups[p.part.group];
      if (!robot || !group) continue;
      const pose = this.poseOf(robot, p.part.id);
      this.physics.addForceAt(group.bodyId, p.jx / this.dt, p.jy / this.dt, pose.x, pose.y);
      // A gun's kick and a shell's hit (M13) are too small to set off a fuze, and a robot under fire must keep its fuzes.
      if (p.quiet) continue;
      for (const g of robot.groups) settle(g.bodyId);
      let sum = pushed.get(robot);
      if (!sum) pushed.set(robot, (sum = { jx: 0, jy: 0, release: false }));
      sum.jx += p.jx;
      sum.jy += p.jy;
      sum.release ||= p.release === true;
    }
    this.pendingPushes = [];
    for (const [robot, sum] of pushed) {
      let mass = 0;
      for (const g of robot.groups) mass += this.physics.massProperties(g.bodyId).mass;
      if (!sum.release && sum.jx * sum.jx + sum.jy * sum.jy <= CRASH_FLOOR * CRASH_FLOOR * mass * mass) continue;
      for (const g of robot.groups) this.kicked.set(g.bodyId, Math.max(this.kicked.get(g.bodyId) ?? 0, this.tickCount + 2));
    }
  }

  /**
   * A behavior's `detach` (a decoupler firing): the face stops attaching, the robot splits in the damage phase, and
   * the part and its neighbor across the face are pushed apart with `impulse` N s each.
   */
  private detach(robot: Robot, part: PartInstance, face: Face, impulse: number): void {
    part.cut = [...(part.cut ?? []), face];
    this.dirty.add(robot);
    this.fired.add(robot);
    const d = faceDir(face);
    const cellsOf = (p: PartInstance): { x: number; y: number }[] =>
      (p.footprint ?? p.def.footprint).map((fc) => {
        const off = rotateCell(fc, p.rot);
        return { x: p.x + off.x, y: p.y + off.y };
      });
    const across = new Set(cellsOf(part).map((c) => `${c.x + d.x},${c.y + d.y}`));
    // Only a part that was attached through that face (it has the opposite face there) is pushed away.
    const back = opposite(face);
    const neighbor = [...robot.parts.values()].find(
      (p) => p !== part && (p.footprint ?? p.def.footprint).some((fc) => {
        const off = rotateCell(fc, p.rot);
        return across.has(`${p.x + off.x},${p.y + off.y}`) && fc.faces.some((f) => rotateFace(f, p.rot) === back);
      }),
    );
    const s = this.physics.state(robot.groups[part.group]?.bodyId ?? 0);
    const c = cos(s.angle);
    const n = sin(s.angle);
    const nx = c * d.x - n * d.y;
    const ny = n * d.x + c * d.y;
    this.pendingPushes.push({ part, jx: -nx * impulse, jy: -ny * impulse, release: true });
    if (neighbor) this.pendingPushes.push({ part: neighbor, jx: nx * impulse, jy: ny * impulse, release: true });
    const at = this.poseOf(robot, part.id);
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'decoupled', part: part.id, x: at.x + 0.5 * nx, y: at.y + 0.5 * ny });
  }

  /** Combine: what the dock pass needs of the world. */
  private dh(): DockHost {
    return (this.dockHost ??= {
      physics: this.physics,
      robots: this.robots,
      controlled: (robot) => this.controllers.has(robot.id),
      input: (robot, part, name) => this.channels.get(robot.id)?.get(part.id)?.get(name) ?? 0,
      blind: (ax, ay, bx, by) => {
        const bubbles = this.jamBubbles();
        if (bubbles) {
          const d = hypot(bx - ax, by - ay);
          for (const at of [{ x: ax, y: ay }, { x: bx, y: by }]) {
            const near = jamNear(bubbles, at);
            if (near !== undefined && !(d <= near)) return true;
          }
        }
        for (const c of this.blockingClouds()) if (smokeBlocks(c, ax, ay, bx, by)) return true;
        return false;
      },
    });
  }

  private dockHost?: DockHost;
  /** Combine: the last refusal each port logged, so a held magnet does not log it every tick. Not hashed (events only). */
  private readonly dockRefused = new WeakMap<PartInstance, { why: string; tick: number }>();

  /**
   * Combine: welds the guest robot into the host at the host's port (the path a fab copy takes, `finishBuild`): its
   * live parts are placed into the host's blueprint with the host port's tag as their scope, carrying their state;
   * faces that touch the host other than the guest port's clamp face are cut; its core sleeps as a dormant core of the host, keeping who it was
   * (`guestOf`) to wake as itself. The guest robot ends. The merged body moves with the two bodies' summed momentum.
   */
  private absorb(snap: Snap): void {
    const { host, hostPort: socket, guest, guestPort: plug } = snap;
    if (this.byId.get(host.id) !== host || this.byId.get(guest.id) !== guest) return;
    if (host.parts.get(socket.id) !== socket || guest.parts.get(plug.id) !== plug) return;
    const sFace = dockFace(socket);
    const pFace = dockFace(plug);
    if (sFace === undefined || pFace === undefined) return;
    // A guest with joints (a turret on a rotator, wheels) docks too: its parts go into the host's blueprint and the
    // rebuild works its bodies and joints out again (review fix, 2026-12-18). Its arms go back to their rest pose.
    const turn = dockTurn(sFace, pFace);
    if (turn === undefined) return this.dockBlocked(host, socket, 'the ports cannot face each other');
    const own = ownBlueprint(guest);
    const rootId = rootPartId(own, this.registry);
    const root = own.parts.find((p) => p.id === rootId);
    const placedPlug = own.parts.find((p) => p.id === plug.id);
    if (!root || !placedPlug) return;
    const at = guestAnchor(socket, sFace, placedPlug, root, turn);
    const tag = socket.tags.find((t) => t !== socket.id) ?? 'guest';
    const live: Blueprint = { ...host.blueprint, parts: host.blueprint.parts.filter((p) => host.parts.has(p.id)) };
    const used = (sc: string): boolean => live.parts.some((p) => p.id !== socket.id && p.tags.some((t) => t === sc || t.startsWith(`${sc}.`))) || (host.blueprint.cores ?? []).some((c) => c.scope === sc && host.parts.has(c.core));
    let scope = tag;
    for (let n = 2; used(scope); n++) scope = `${tag}${n}`;
    const result = placeBlueprint(live, own, at, this.registry, { rot: turn, scope, reservedIds: new Set(host.blueprint.parts.map((p) => p.id)) });
    if (!result.ok) return this.dockBlocked(host, socket, result.error);
    const liveIds = new Set(live.parts.map((p) => p.id));
    const added = result.blueprint.parts
      .filter((p) => !liveIds.has(p.id))
      .map((p) => {
        const extra = (this.registry.get(p.part).defaultTags ?? []).filter((t) => !p.tags.includes(t));
        return extra.length > 0 ? { ...p, tags: [...p.tags, ...extra] } : p;
      });
    if (added.length !== own.parts.length) return this.dockBlocked(host, socket, 'guest parts did not all place');
    const newPlugId = (added[own.parts.indexOf(placedPlug)] as PlacedPart).id;
    const cuts = seamCuts(live.parts, added, newPlugId, this.registry);

    // Momentum of the two bodies before, to give the merged one.
    const hostGroup = host.groups[socket.group];
    const guestGroup = guest.groups[0];
    if (!hostGroup || !guestGroup) return;
    let px = 0;
    let py = 0;
    let lz = 0;
    for (const body of [hostGroup.bodyId, guestGroup.bodyId]) {
      const st = this.physics.state(body);
      const mp = this.physics.massProperties(body);
      px += mp.mass * st.vx;
      py += mp.mass * st.vy;
      lz += mp.inertia * st.w + mp.mass * (mp.comX * st.vy - mp.comY * st.vx);
    }

    const oldCores = new Set((host.blueprint.cores ?? []).map((k) => k.core));
    const cores = [...(host.blueprint.cores ?? []), ...(result.blueprint.cores ?? []).filter((k) => !oldCores.has(k.core))];
    host.firstCopy ??= host.blueprint.parts.length;
    host.blueprint = { ...host.blueprint, parts: [...host.blueprint.parts, ...added], ...(cores.length > 0 ? { cores } : {}), ...(result.blueprint.primaryCore !== undefined && host.blueprint.primaryCore === undefined ? { primaryCore: result.blueprint.primaryCore } : {}) };
    const origin = host.parts.get(hostGroup.originId);
    let guestCore: PartInstance | undefined;
    own.parts.forEach((src, i) => {
      const p = added[i] as PlacedPart;
      const from = guest.parts.get(src.id);
      // The guest's own part moves in, state and identity and all: only where it is and its names change.
      const inst = from ? movePart(from, p, turn) : newPart(this.registry.get(p.part), p);
      const cut = cuts.get(p.id);
      if (cut) inst.cut = [...(inst.cut ?? []), ...cut.filter((f) => !(inst.cut ?? []).includes(f))];
      if (p.id === newPlugId && pFace !== undefined) {
        const face = rotateFace(pFace, turn);
        if (inst.cut) inst.cut = inst.cut.filter((f) => f !== face);
      }
      inst.group = socket.group;
      inst.localX = p.x - (origin?.x ?? socket.x);
      inst.localY = p.y - (origin?.y ?? socket.y);
      host.parts.set(p.id, inst);
      if (src.id === guest.primaryCoreId) guestCore = inst;
    });
    // Remote and limbsPass are the guest blueprint's own, not the host's: kept with who it was, for when it wakes.
    if (guestCore) guestCore.guestOf = { name: guest.name, scope, team: guest.team, ...(isRemote(guest) ? { remote: true as const } : {}), ...(own.limbsPass === true ? { limbsPass: true as const } : {}) };
    if (socket.cut) socket.cut = socket.cut.filter((f) => f !== sFace);
    const at0 = this.poseOf(host, socket.id);
    const gid = guest.id;
    const gname = guest.name;
    this.removeRobot(guest);
    this.dirty.add(host);
    this.grown.add(host);
    this.unprimed.add(host);
    this.rebuildDirty();
    // The merged body: the two bodies' momentum, summed.
    const merged = host.groups[host.parts.get(socket.id)?.group ?? -1];
    if (merged) {
      const mp = this.physics.massProperties(merged.bodyId);
      const vx = px / mp.mass;
      const vy = py / mp.mass;
      const w = mp.inertia > 0 ? (lz - mp.mass * (mp.comX * vy - mp.comY * vx)) / mp.inertia : 0;
      this.launch(merged.bodyId, { vx, vy, w });
    }
    const n = faceDir(sFace);
    this.events.push({ tick: this.tickCount, robot: host.id, kind: 'docked', part: socket.id, guest: gid, name: gname, scope, x: at0.x + 0.5 * n.x, y: at0.y + 0.5 * n.y });
  }

  private dockBlocked(host: Robot, socket: PartInstance, why: string): void {
    const had = this.dockRefused.get(socket);
    if (had && had.why === why && this.tickCount - had.tick < 60) return;
    this.dockRefused.set(socket, { why, tick: this.tickCount });
    const at = this.poseOf(host, socket.id);
    this.events.push({ tick: this.tickCount, robot: host.id, kind: 'dockBlocked', part: socket.id, why, x: at.x, y: at.y });
  }

  /**
   * Combine: a piece that woke holding a docked guest's core becomes that guest again: its own name, team, unscoped
   * tags, and its core's controls on top, so its scripts start as they did before it docked. True when it did.
   */
  private restoreGuest(piece: Robot): boolean {
    const coreId = piece.primaryCoreId;
    const core = coreId === undefined ? undefined : piece.parts.get(coreId);
    const was = core?.guestOf;
    if (!core || !was || coreId === undefined) return false;
    const parts = piece.blueprint.parts.filter((p) => piece.parts.has(p.id));
    piece.blueprint = unscoped(piece.blueprint, parts, coreId, was.scope, was.name);
    // Its own remote and limbsPass, not the host's (unscoped starts from the host's blueprint).
    delete piece.blueprint.remote;
    delete piece.blueprint.limbsPass;
    if (was.remote) piece.blueprint.remote = true;
    if (was.limbsPass) piece.blueprint.limbsPass = true;
    for (const inst of piece.parts.values()) unscopeTags(inst, was.scope);
    piece.name = was.name;
    piece.team = was.team;
    delete piece.scope;
    delete piece.woke;
    delete piece.firstCopy;
    delete core.guestOf;
    piece.version++;
    return true;
  }

  /** Batch: what the grapple logic needs of the world. */
  private gh(): GrappleHost {
    const world = this;
    return (this.grappleHost ??= {
      physics: this.physics,
      dt: this.dt,
      gravityY: this.gravityY,
      robots: this.robots,
      events: this.events,
      get tick() {
        return world.tickCount;
      },
      controlled: (robot) => this.controllers.has(robot.id),
      input: (robot, part, name) => this.channels.get(robot.id)?.get(part.id)?.get(name) ?? 0,
      muzzle: (robot, part) => this.muzzle(robot, part),
      hazards: () => this.ropeHazards,
      ...(this.terra ? { terrain: ropeGround(this.terra) } : {}),
    });
  }

  /** Air: what the canopy logic needs of the world. */
  private ch(): CanopyHost {
    const world = this;
    return (this.canopyHost ??= {
      physics: this.physics,
      dt: this.dt,
      gravityY: this.gravityY,
      robots: this.robots,
      events: this.events,
      get tick() {
        return world.tickCount;
      },
      input: (robot, part, name) => this.channels.get(robot.id)?.get(part.id)?.get(name) ?? 0,
      ...(this.terra ? { solid: groundAt(this.terra) } : {}),
    });
  }

  /** Whether any robot has a parachute or balloon part (so worlds without them never run the canopy pass). */
  private anyCanopyParts(): boolean {
    for (const robot of this.robots) if (partLists(robot).canopies.length > 0) return true;
    return false;
  }

  /** Air: every parachute and balloon out, for drawing. Read only. */
  liveCanopies(): CanopyView[] {
    return this.canopies.list.length > 0 ? this.canopies.views(this.ch()) : [];
  }

  /**
   * Combine, for drawing: magnet links (a pulling port's clamp to the port it pulls, with its reach), seams (a docked
   * pair's meeting face, which way it faces, and the weaker of the two ports' health), and sleeping guest cores. Read only.
   */
  liveDocks(): {
    links: { x1: number; y1: number; x2: number; y2: number; reach: number }[];
    seams: { x: number; y: number; nx: number; ny: number; health: number }[];
    sleepers: { x: number; y: number; robot: number }[];
  } {
    const links: { x1: number; y1: number; x2: number; y2: number; reach: number }[] = [];
    const seams: { x: number; y: number; nx: number; ny: number; health: number }[] = [];
    const sleepers: { x: number; y: number; robot: number }[] = [];
    for (const robot of this.robots) {
      const list = dockParts(robot);
      if (list.length === 0) continue;
      for (const part of list) {
        const st = part.dock;
        if (st?.pulling === 1 && st.fromX !== undefined && st.fromY !== undefined && st.toX !== undefined && st.toY !== undefined) {
          // Each pulled pair once: from the port that comes first in the world's order.
          if (st.fromX < st.toX || (st.fromX === st.toX && st.fromY <= st.toY)) links.push({ x1: st.fromX, y1: st.fromY, x2: st.toX, y2: st.toY, reach: part.def.behaviorConfig?.reach ?? 4 });
        }
        const mate = partner(robot, part);
        // Each docked pair once: from the port that comes first in the robot's part order.
        if (!mate || list.indexOf(mate) < list.indexOf(part)) continue;
        const c = clampPose(this.physics, robot, part);
        if (c) seams.push({ x: c.x, y: c.y, nx: c.nx, ny: c.ny, health: Math.min(part.health / part.def.health, mate.health / mate.def.health) });
      }
      for (const part of robot.parts.values()) {
        if (part.guestOf === undefined) continue;
        const at = this.partPose(robot, part);
        sleepers.push({ x: at.x + 0.5 * cos(at.angle) - 0.5 * sin(at.angle), y: at.y + 0.5 * sin(at.angle) + 0.5 * cos(at.angle), robot: robot.id });
      }
    }
    return { links, seams, sleepers };
  }

  /**
   * Combine, for the readout: each dock port of the robot, by its tag: who is docked on it (a sleeping guest's name, or
   * the tag of the port it meets), and the seam's health, the weaker of the two ports' (0 to 1). Empty for a robot
   * without ports. Read only.
   */
  seams(robotId: number): { port: string; guest?: string; health: number }[] {
    const robot = this.byId.get(robotId);
    if (!robot) return [];
    const out: { port: string; guest?: string; health: number }[] = [];
    for (const part of dockParts(robot)) {
      const name = part.tags.find((t) => t !== part.id) ?? part.id;
      const mate = partner(robot, part);
      let health = part.health / part.def.health;
      let guest: string | undefined;
      if (mate) {
        health = Math.min(health, mate.health / mate.def.health);
        const scope = mate.tags[0];
        for (const q of robot.parts.values()) if (q.guestOf !== undefined && q.guestOf.scope === scope) guest = q.guestOf.name;
        guest ??= mate.tags.find((t) => t !== mate.id) ?? mate.id;
      }
      out.push({ port: name, ...(guest !== undefined ? { guest } : {}), health });
    }
    return out;
  }

  /** Every grapple rope out (flying, tied, or coming home), as points to draw. Read only. */
  liveRopes(): RopeView[] {
    return this.grapples.views();
  }

  /** M13: shells in flight, oldest first, for drawing. Read only. */
  liveShells(): readonly Shell[] {
    return this.shells;
  }

  /**
   * Shells that hit something on the last tick, stopped where they hit, for drawing their last stretch (Logan: a gun
   * right up against its target fired and hit within one tick, so its shells were never drawn). Not simulation state.
   */
  spentShells(): readonly Shell[] {
    return this.spent;
  }

  /** M14: every laser beam of the last tick, from barrel to where it stopped, for drawing. Read only. */
  liveBeams(): readonly Beam[] {
    return this.beams;
  }

  /** Terrain: where each drill ground a part of another robot this tick (for drawing sparks). Not hashed. */
  liveDrills(): readonly DrillView[] {
    return this.drilling;
  }

  /** M14: how many ticks a robot's lasers have burned, and the damage they did. Reporting only. */
  /** Terrain: ticks a robot's drills ground a part of another robot, and the damage they did (report only, not hashed). */
  drillStats(robot: number): { ticks: number; damage: number } {
    return { ...(this.drillHits.get(robot) ?? { ticks: 0, damage: 0 }) };
  }

  laserStats(robot: number): { ticks: number; damage: number } {
    return { ...(this.burns.get(robot) ?? { ticks: 0, damage: 0 }) };
  }

  /**
   * M15: where a part's barrel ends and which way it points (a unit vector), for drawing (a charged gun's glow, a
   * sight line). Undefined for a part that does not act along a face. Read only.
   */
  barrelEnd(robotId: number, partId: string): { x: number; y: number; dx: number; dy: number } | undefined {
    const robot = this.byId.get(robotId);
    const part = robot?.parts.get(partId);
    const m = robot && part ? this.muzzle(robot, part) : undefined;
    return m ? { x: m.x, y: m.y, dx: m.dx, dy: m.dy } : undefined;
  }

  /** M15: bolts in flight, oldest first, for drawing. Read only. */
  liveBolts(): readonly Bolt[] {
    return this.bolts;
  }

  /** M15: bolts that stopped on the last tick, where they stopped, for drawing their last stretch. Not simulation state. */
  spentBolts(): readonly Bolt[] {
    return this.spentBoltList;
  }

  /** M15: a robot's charged guns so far: shots, backfires, and the damage their bolts did. Reporting only. */
  cannonStats(robot: number): { shots: number; backfires: number; damage: number } {
    return this.cannonTotals.get(robot) ?? { shots: 0, backfires: 0, damage: 0 };
  }

  /** M13: how many shells a robot's guns have fired so far. Reporting only. */
  shotsBy(robot: number): number {
    return this.shots.get(robot) ?? 0;
  }

  /**
   * M13, right after the physics step (Rapier's query index is fresh then): guns fire, shells fly, and every gun's
   * sight looks along its barrel. A gun fires while its `fire` input is above 0.5, once every `1 / rate` seconds; a
   * wreck (no core in charge) fires nothing. A shell moves one tick with gravity along a ray: the first collider on the
   * way (anyone's but its own gun's) takes its damage and a push and stops it; terrain just stops it.
   */
  private runGuns(): void {
    this.spent = [];
    if (this.shells.length === 0 && !this.robots.some((r) => partLists(r).guns.length > 0)) return;
    // Shells in flight before this tick: only they can have met something coming the other way during it.
    // (Those are the first ones in the list: a shell fired this tick is added after them.)
    const old = this.shells.length;
    const bodies = this.bodyOwners();
    for (const robot of this.robots) {
      const chans = this.channels.get(robot.id);
      const controlled = this.controllers.has(robot.id);
      for (const part of partLists(robot).guns) {
        const spec = part.def.gun;
        if (!spec) continue;
        if ((part.cooldown ?? 0) > 0) part.cooldown = (part.cooldown ?? 0) - 1;
        if (part.health <= 0 || !controlled || (part.cooldown ?? 0) > 0) continue;
        if ((chans?.get(part.id)?.get('fire') ?? 0) <= 0.5) continue;
        // Ion: a dead gun does not fire.
        if (part.status?.ion !== undefined) continue;
        // Heat: past half full it fires slower, down to not at all when full (`heatScale`).
        const scale = heatScale(part);
        if (scale <= 0) continue;
        const m = this.muzzle(robot, part);
        if (!m) continue;
        // A gun whose shots cost energy fires only what its chunk's pool can pay.
        if (spec.energy !== undefined && spec.energy > 0 && !this.payShot(robot, part, spec.energy)) continue;
        // Spread: off the barrel's line by up to `spread` degrees, center weighted (two draws averaged).
        const spread = this.limpRule ? limpSpread(part, spec.spread) : spec.spread;
        const off = spread > 0 ? ((spread * Math.PI) / 180) * (noise(this.seed, this.tickCount, robot.id, part.id, 0) + noise(this.seed, this.tickCount, robot.id, part.id, 1) - 1) : 0;
        const sx = m.dx * cos(off) - m.dy * sin(off);
        const sy = m.dx * sin(off) + m.dy * cos(off);
        this.shells.push({
          x: m.x, y: m.y, px: m.x, py: m.y, vx: m.vx + sx * spec.speed, vy: m.vy + sy * spec.speed,
          robot: robot.id, gun: part.id, damage: spec.damage, push: spec.recoil, left: Math.max(1, Math.round(spec.life / this.dt)),
          ...(spec.gravity !== undefined ? { fall: spec.gravity } : {}),
          ...(part.def.ion !== undefined ? { ion: { radius: part.def.ion.radius, ticks: Math.max(1, Math.round(part.def.ion.seconds / this.dt)) } } : {}),
        });
        part.cooldown = scale === 1 ? Math.max(1, Math.round(1 / (spec.rate * this.dt))) : Math.max(1, Math.round(1 / (spec.rate * Math.max(scale, 0.1) * this.dt)));
        if (this.heatOn && part.def.heat !== undefined) part.temp = (part.temp ?? 0) + part.def.heat.shot / part.def.heat.hold;
        if (spec.recoil > 0) this.pendingPushes.push({ part, jx: -m.dx * spec.recoil, jy: -m.dy * spec.recoil, quiet: true });
        this.shots.set(robot.id, (this.shots.get(robot.id) ?? 0) + 1);
      }
    }
    if (this.shells.length > 0) this.flyShells(bodies, old);
    if (this.ionHits.length > 0) this.ionBursts();
    for (const robot of this.robots) for (const part of partLists(robot).guns) this.look(robot, part, bodies);
  }

  /** Which robot each body belongs to, made once for the weapon passes of a tick (nothing is rebuilt between them). */
  private bodyOwners(): Map<BodyId, Robot> {
    if (this.weaponBodies) return this.weaponBodies;
    const bodies = new Map<BodyId, Robot>();
    for (const robot of this.robots) for (const g of robot.groups) bodies.set(g.bodyId, robot);
    return (this.weaponBodies = bodies);
  }

  /**
   * M14, right after the physics step: every laser whose behavior was granted energy this tick (`part.beam`) burns the
   * first part straight out of its barrel within `range`: `dps * dt` times its grant, halved by each smoke cloud on the
   * way, times the part's `beamDamage` (armor takes a quarter). Anyone's part, its own robot's too; terrain stops it. A wreck
   * (no core in charge) burns nothing. Then each laser's sight looks, as a gun's does.
   */
  private runLasers(): void {
    this.beams = [];
    let lasers: { robot: Robot; part: PartInstance }[] | undefined;
    for (const robot of this.robots) for (const part of partLists(robot).lasers) (lasers ??= []).push({ robot, part });
    if (!lasers) return;
    const bodies = this.bodyOwners();
    // Every beam is cast before any burns (review: two lasers burning each other's lasers, the one earlier in the
    // list took the other to 0 first, which then never fired that tick though it had paid for it).
    const burns: { robot: Robot; part: PartInstance; hitRobot: Robot; hitPart: PartInstance; damage: number; x: number; y: number }[] = [];
    for (const { robot, part } of lasers) {
      const spec = part.def.laser;
      const power = part.beam ?? 0;
      const m = spec && power > 0 && part.health > 0 && this.controllers.has(robot.id) ? this.muzzle(robot, part) : undefined;
      if (spec && m) {
        const hit = this.physics.castRay(m.x, m.y, m.dx, m.dy, spec.range, (b, owner) => owner === part.id && bodies.get(b) === robot, part.id);
        const b = this.beam(robot, part, spec, power, m, bodies, hit);
        if (b) burns.push({ robot, part, ...b });
        if (this.canopies.list.length > 0) {
          const beam = this.beams[this.beams.length - 1];
          if (beam) this.canopies.hit(this.ch(), beam.x1, beam.y1, beam.x2, beam.y2, spec.dps * this.dt * power, robot.id);
        }
        // Its sight looks along the same ray, from the same muzzle, as far: the beam's cast answers it (nothing has
        // changed since), so the ray is cast once.
        if (sightRange(part) === spec.range) {
          this.look(robot, part, bodies, { m, hit });
          continue;
        }
      }
      this.look(robot, part, bodies);
    }
    const was = new Map<PartInstance, string>();
    for (const { part } of lasers) {
      was.set(part, part.burning ?? '');
      part.burning = '';
    }
    for (const { robot, part, hitRobot, hitPart, damage, x, y } of burns) {
      // A part already at 0 this tick (its collider goes in the damage phase) takes nothing more.
      if (hitPart.health <= 0) continue;
      const target = `${hitRobot.id}:${hitPart.id}`;
      part.burning = target;
      const stats = this.burns.get(robot.id);
      if (stats) stats.damage += Math.min(hitPart.health, damage);
      hitPart.health -= damage;
      if (target !== was.get(part)) this.events.push({ tick: this.tickCount, robot: hitRobot.id, kind: 'laserBurn', part: hitPart.id, partType: hitPart.def.id, by: robot.id, laser: part.id, x, y });
    }
  }

  /**
   * M15, right after the physics step: every charged gun whose behavior decided to fire or backfire this tick
   * (`wind.act`) does it, from where its barrel is now; bolts fly; every charged gun's sight looks, as a gun's does.
   * Firing pushes the part back its `recoil`, a backfire its `backfire`. Neither is a crash: like a blast's push it
   * leaves the robot unsettled, so no part of it takes crash damage and no fuze of its own goes off (review W1: pushed
   * `quiet`, as a gun's 2 N s is, the cannon's 800 N s broke any robot under 67 kg that fired it).
   */
  private runCannons(): void {
    let cannons: { robot: Robot; part: PartInstance }[] | undefined;
    for (const robot of this.robots) for (const part of partLists(robot).cannons) (cannons ??= []).push({ robot, part });
    this.spentBoltList = [];
    if (!cannons && this.bolts.length === 0) return;
    // (Those are the first ones in the list: a bolt fired this tick is added after them.)
    const old = this.bolts.length;
    const bodies = this.bodyOwners();
    for (const { robot, part } of cannons ?? []) {
      const spec = part.def.cannon;
      const act = part.wind?.act ?? WIND_ACT.none;
      if (!spec || !part.wind || act === WIND_ACT.none) continue;
      part.wind.act = WIND_ACT.none;
      const m = part.health > 0 ? this.muzzle(robot, part) : undefined;
      if (!m) continue;
      const totals = this.cannonTotals.get(robot.id) ?? { shots: 0, backfires: 0, damage: 0 };
      this.cannonTotals.set(robot.id, totals);
      if (act === WIND_ACT.backfire) {
        totals.backfires++;
        if (spec.backfire > 0) this.pendingPushes.push({ part, jx: -m.dx * spec.backfire, jy: -m.dy * spec.backfire });
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'cannonBackfire', part: part.id, partType: part.def.id, x: m.x, y: m.y });
        continue;
      }
      totals.shots++;
      this.bolts.push({
        x: m.x, y: m.y, px: m.x, py: m.y, vx: m.vx + m.dx * spec.speed, vy: m.vy + m.dy * spec.speed,
        robot: robot.id, gun: part.id, damage: spec.damage, left: spec.damage, push: spec.recoil, width: spec.width, dead: 0, ticks: Math.max(1, Math.round(spec.life / this.dt)),
      });
      if (spec.recoil > 0) this.pendingPushes.push({ part, jx: -m.dx * spec.recoil, jy: -m.dy * spec.recoil });
      this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'cannonFire', part: part.id, partType: part.def.id, x: m.x, y: m.y });
    }
    if (this.bolts.length > 0) this.flyBolts(bodies, old);
    for (const { robot, part } of cannons ?? []) this.look(robot, part, bodies);
  }

  /**
   * Terrain, right after the physics step: every drill granted energy this tick (`part.drill`) grinds what is
   * just past its tip, across its width: each terrain grid cell there takes `terrainDps * dt` times its grant (times
   * the material's `drill`), and the first part of another robot on each of two lines out of the tip takes
   * `partDps * dt` times its grant (times its `beamDamage`: armor takes a quarter). A wreck grinds nothing.
   */
  private runDrills(): void {
    let bodies: Map<BodyId, Robot> | undefined;
    if (this.drilling.length > 0) this.drilling = [];
    for (const robot of this.robots) {
      for (const part of partLists(robot).drills) {
        const spec = part.def.drill;
        const p = part.drill ?? 0;
        const m = spec && p > 0 && part.health > 0 && this.controllers.has(robot.id) ? this.muzzle(robot, part) : undefined;
        if (!spec || !m) {
          part.biting = 0;
          continue;
        }
        let bit = false;
        const view: DrillView = { x: m.x, y: m.y, dx: m.dx, dy: m.dy, width: spec.width, on: p, dirt: [] };
        this.drilling.push(view);
        const terra = this.terra;
        if (terra) {
          const g = terra.grid;
          // The cells within `reach` of the drill's face (a segment across its tip, its width less a cell), ahead of
          // it: a rounded bite, so a drill pitched down eats the ground under its nose too. Never wider than the drill
          // (cell centers within half its width of its middle line, and a hair more so it fits its own hole): a wider bore lets what follows it sink a cell at
          // a time.
          const half = Math.max(0, spec.width / 2 - 0.5);
          const span = half + spec.reach;
          const cells: number[] = [];
          const i0 = Math.max(0, Math.floor(m.x - span - g.x0));
          const i1 = Math.min(g.w - 1, Math.floor(m.x + span - g.x0));
          const j0 = Math.max(0, Math.floor(m.y - span - g.y0));
          const j1 = Math.min(g.h - 1, Math.floor(m.y + span - g.y0));
          for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
              const k = j * g.w + i;
              if (g.mat[k] === 0) continue;
              const rx = g.x0 + i + 0.5 - m.x;
              const ry = g.y0 + j + 0.5 - m.y;
              const along = rx * m.dx + ry * m.dy;
              if (along < -1.5) continue;
              const lat = -rx * m.dy + ry * m.dx;
              if (Math.abs(lat) > spec.width / 2 + DRILL_OVERCUT) continue;
              const off = Math.max(0, Math.abs(lat) - half);
              if (along * along + off * off <= spec.reach * spec.reach || (along <= spec.reach && off === 0)) cells.push(k);
            }
          }
          for (const k of cells) {
            if (!(terra.damage(k, spec.terrainDps * this.dt * p, 'drill') > 0)) continue;
            bit = true;
            view.dirt.push({ x: g.x0 + (k % g.w) + 0.5, y: g.y0 + Math.floor(k / g.w) + 0.5 });
          }
        }
        // Parts: the nearest part of another robot on the lines out of the tip, from edge to edge (no
        // 1 m cell in front of it slips between them). It grinds one part at a time, through in `partSeconds` at full
        // power whatever the part (Logan: about the same time to get through any part, armor included), so staying
        // on is what counts.
        bodies ??= this.bodyOwners();
        const own = bodies;
        let target: PartInstance | undefined;
        let bodyOf: BodyId = 0;
        let near = Infinity;
        let at = { x: 0, y: 0 };
        const lines = Math.max(2, Math.ceil(spec.width) + 1);
        const edge = spec.width / 2 - 0.1;
        for (let n = 0; n < lines; n++) {
          const off = -edge + (2 * edge * n) / (lines - 1);
          const h = this.physics.castRay(m.x - m.dy * off - m.dx * 0.1, m.y + m.dx * off - m.dy * 0.1, m.dx, m.dy, spec.reach + 0.1, (b) => own.get(b) === robot);
          const other = h ? own.get(h.body) : undefined;
          const t = h?.owner === undefined ? undefined : other?.parts.get(h.owner);
          if (!h || !t || t.health <= 0 || !(h.distance < near)) continue;
          near = h.distance;
          target = t;
          bodyOf = h.body;
          at = { x: m.x - m.dy * off + m.dx * (h.distance - 0.1), y: m.y + m.dx * off + m.dy * (h.distance - 0.1) };
        }
        if (target) {
          const dmg = Math.min(target.health, (target.def.health / spec.partSeconds) * this.dt * p);
          target.health -= dmg;
          const stats = this.drillHits.get(robot.id) ?? { ticks: 0, damage: 0 };
          stats.ticks++;
          stats.damage += dmg;
          this.drillHits.set(robot.id, stats);
          const pose = this.partPose(own.get(bodyOf)!, target);
          view.part = { x: pose.x, y: pose.y, hitX: at.x, hitY: at.y, left: target.health / target.def.health };
          bit = true;
        }
        part.biting = bit ? 1 : 0;
      }
    }
  }

  /**
   * M15: moves every bolt one tick. A bolt sweeps parallel lines across its width (no more than `BOLT_LANE` apart, one
   * line when it has no width) and meets the colliders on any of them nearest first: a part loses what health it has,
   * up to what the bolt has left (no `shellDamage`: nothing softens a bolt), and the bolt carries on with the rest;
   * terrain stops it where the bolt's middle meets it, and ends any other line that meets it, for good, without stopping
   * the bolt. An armed part with an impact fuze goes off at once, as under a shell. Like a shell, a bolt that
   * was already flying also looks `SHELL_SWEEP * dt` behind itself for bodies that came through it this tick.
   */
  private flyBolts(bodies: Map<BodyId, Robot>, old: number): void {
    const flying: Bolt[] = [];
    const bolts = this.bolts;
    for (let index = 0; index < bolts.length; index++) {
      const b = bolts[index] as Bolt;
      b.px = b.x;
      b.py = b.y;
      b.vy += this.gravityY * this.dt;
      const mx = b.vx * this.dt;
      const my = b.vy * this.dt;
      const len = Math.sqrt(mx * mx + my * my);
      if (len === 0) continue;
      const dx = mx / len;
      const dy = my / len;
      const back = index < old ? SHELL_SWEEP * this.dt : 0;
      const skip = (body: BodyId, owner: string | undefined): boolean => owner === b.gun && bodies.get(body)?.id === b.robot;
      // An odd number of lines, so one runs down the bolt's middle.
      const lanes = b.width > 0 ? 2 * Math.ceil(b.width / 2 / BOLT_LANE) + 1 : 1;
      const met = new Map<string, { body: BodyId; owner: string | undefined; distance: number }>();
      for (let i = 0; i < lanes; i++) {
        if (b.dead & (1 << i)) continue;
        const off = lanes === 1 ? 0 : -b.width / 2 + (b.width * i) / (lanes - 1);
        for (const h of this.physics.rayHits(b.x - dx * back - dy * off, b.y - dy * back + dx * off, dx, dy, len + back, skip)) {
          // Terrain stops a bolt only where its middle meets it: a wide bolt's edge skims the ground it flies along.
          // That edge's line ends there for the rest of the flight (review W2: ended for one tick only, it was back
          // 10 m past a wall and took what stood behind it).
          if (off !== 0 && (h.owner === undefined || !bodies.has(h.body))) {
            // Terrain in the stretch it looks back over was never on its way (a wall the gun is backed against).
            if (h.distance < back) continue;
            b.dead |= 1 << i;
            break;
          }
          if (h.distance < back) {
            const v = this.bodyState(h.body);
            if (-(v.vx * dx + v.vy * dy) * this.dt < back - h.distance) continue;
          }
          const key = `${h.body}:${h.owner ?? ''}`;
          const seen = met.get(key);
          if (!seen || h.distance < seen.distance) met.set(key, h);
        }
      }
      const hits = [...met.values()].sort((p, q) => p.distance - q.distance || p.body - q.body || compareText(p.owner ?? '', q.owner ?? ''));
      let stopped: number | undefined;
      const got: { robot: Robot; part: PartInstance; push: number }[] = [];
      for (const h of hits) {
        const robot = bodies.get(h.body);
        const part = h.owner === undefined ? undefined : robot?.parts.get(h.owner);
        if (!robot || !part) {
          stopped = h.distance;
          // Terrain: a terrain grid's cell takes what the bolt has left.
          if (!robot && this.terra) {
            const d = Math.max(0, h.distance - back);
            this.terra.damageAt(b.x + dx * d, b.y + dy * d, dx, dy, b.left, 'shell');
          }
          break;
        }
        // A part already at 0 this tick (its collider goes in the damage phase) is not there any more.
        if (part.health <= 0) continue;
        const take = Math.min(part.health, b.left);
        part.health = part.def.impact && part.armed !== false ? 0 : part.health - take;
        b.left -= take;
        const push = b.push * (take / b.damage);
        if (push > 0) got.push({ robot, part, push });
        const d = Math.max(0, h.distance - back);
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'boltHit', part: part.id, partType: part.def.id, by: b.robot, x: b.x + dx * d, y: b.y + dy * d, damage: take });
        const totals = this.cannonTotals.get(b.robot);
        if (totals) totals.damage += take;
        if (b.left <= 0) {
          stopped = h.distance;
          break;
        }
      }
      this.boltPushes(got, dx, dy);
      if (stopped !== undefined) {
        const d = Math.max(0, stopped - back);
        b.x += dx * d;
        b.y += dy * d;
        this.spentBoltList.push(b);
        continue;
      }
      b.x += mx;
      b.y += my;
      if (--b.ticks > 0) flying.push(b);
    }
    this.bolts = flying;
  }

  /**
   * One bolt's shoves this tick, each part's share of its `push` by the damage it took. A part the bolt broke is gone
   * before the next step, so its share goes to the nearest part of its robot still standing (by part center, ties by
   * id; Claude's call, 2026-10-22: through a hunter a cannon bolt gave it nothing at all). A robot with nothing left
   * standing takes none. Not a crash either: a bolt just does its damage (Claude's call, the review's question 2).
   */
  private boltPushes(got: readonly { robot: Robot; part: PartInstance; push: number }[], dx: number, dy: number): void {
    if (got.length === 0) return;
    const standing = new Map<Robot, { part: PartInstance; x: number; y: number }[]>();
    for (const g of got) {
      let to: PartInstance | undefined = g.part;
      if (g.part.health <= 0) {
        let list = standing.get(g.robot);
        if (!list) {
          list = [];
          for (const q of g.robot.parts.values()) {
            if (q.health <= 0) continue;
            const pose = this.poseOf(g.robot, q.id);
            list.push({ part: q, x: pose.x, y: pose.y });
          }
          standing.set(g.robot, list);
        }
        const at = this.poseOf(g.robot, g.part.id);
        to = undefined;
        let best = Infinity;
        for (const c of list) {
          const d = (c.x - at.x) * (c.x - at.x) + (c.y - at.y) * (c.y - at.y);
          if (d < best || (d === best && to !== undefined && compareText(c.part.id, to.id) < 0)) {
            best = d;
            to = c.part;
          }
        }
      }
      if (to) this.pendingPushes.push({ part: to, jx: dx * g.push, jy: dy * g.push });
    }
  }

  /** One laser's beam this tick: drawn always, and what it would burn (applied once every beam is cast). */
  private beam(robot: Robot, part: PartInstance, spec: { dps: number; range: number }, power: number, m: { x: number; y: number; dx: number; dy: number }, bodies: Map<BodyId, Robot>, hit: { body: BodyId; owner: string | undefined; distance: number } | undefined): { hitRobot: Robot; hitPart: PartInstance; damage: number; x: number; y: number } | undefined {
    const distance = hit?.distance ?? spec.range;
    const x2 = m.x + m.dx * distance;
    const y2 = m.y + m.dy * distance;
    let smoke = 0;
    for (const c of this.blockingClouds()) if (smokeBlocks(c, m.x, m.y, x2, y2)) smoke++;
    const beam: Beam = { robot: robot.id, laser: part.id, x1: m.x, y1: m.y, x2, y2, power, smoke, side: SIGHT.nothing };
    this.beams.push(beam);
    // A beam passes through a rope (it is thin) and burns it on the way.
    if (this.grapples.active) this.ropeHazards.push({ x1: m.x, y1: m.y, x2, y2, damage: spec.dps * this.dt * power * powInt(0.5, smoke) });
    const stats = this.burns.get(robot.id) ?? { ticks: 0, damage: 0 };
    this.burns.set(robot.id, stats);
    stats.ticks++;
    if (!hit) return undefined;
    const hitRobot = bodies.get(hit.body);
    const hitPart = hit.owner === undefined ? undefined : hitRobot?.parts.get(hit.owner);
    if (!hitRobot || !hitPart) {
      beam.side = SIGHT.terrain;
      // Terrain: the beam bores into a terrain grid's cell.
      if (!hitRobot && this.terra) this.terra.damageAt(x2, y2, m.dx, m.dy, spec.dps * this.dt * power * powInt(0.5, smoke), 'beam');
      return undefined;
    }
    beam.side = this.sideOf(robot, hitRobot);
    beam.hitRobot = hitRobot.id;
    beam.hitPart = hitPart.id;
    if (hitPart.health <= 0) return undefined;
    return { hitRobot, hitPart, damage: spec.dps * this.dt * power * powInt(0.5, smoke) * (hitPart.def.beamDamage ?? 1), x: x2, y: y2 };
  }

  /** How `robot` reads `seen` (M8 contacts rule): itself, a robot nobody controls, a friend, or an enemy. */
  private sideOf(robot: Robot, seen: Robot): number {
    return seen === robot ? SIGHT.own : !this.controllers.has(seen.id) ? SIGHT.none : seen.team === robot.team ? SIGHT.friend : SIGHT.enemy;
  }

  /**
   * M13: a gun that has not looked yet (just spawned or built) knows which way it points: its `aim` from its pose, and
   * nothing seen yet. Without this a script would read aim 0 for a gun pointing left on its first tick.
   */
  private primeSights(robot: Robot): void {
    for (const part of robot.parts.values()) {
      const range = sightRange(part);
      if (range === undefined || part.sight) continue;
      const m = this.muzzle(robot, part);
      if (m) part.sight = { distance: range, side: SIGHT.nothing, id: 0, aim: atan2(m.dy, m.dx) };
    }
  }

  /** Where a gun's barrel ends, which way it points (a unit vector), and how fast that point moves (M13). */
  private muzzle(robot: Robot, part: PartInstance): { x: number; y: number; dx: number; dy: number; vx: number; vy: number } | undefined {
    const group = robot.groups[part.group];
    if (!group || part.def.acts === undefined) return undefined;
    const s = this.bodyState(group.bodyId);
    const com = this.physics.massProperties(group.bodyId);
    const f = faceDir(rotateFace(part.def.acts, part.rot));
    const { c, n } = this.physics.turn(group.bodyId);
    const dx = c * f.x - n * f.y;
    const dy = n * f.x + c * f.y;
    let x = s.x + c * part.localX - n * part.localY + 0.5 * dx;
    let y = s.y + n * part.localX + c * part.localY + 0.5 * dy;
    // M14: a part of several cells (a laser's base and barrel) fires from the cell farthest along its `acts`.
    const cells = part.footprint ?? part.def.footprint;
    if (cells.length > 1) {
      // M15: a part two cells wide at its far end (the cannon) fires from the middle of them.
      let best = -Infinity;
      let ox = 0;
      let oy = 0;
      let tied = 0;
      for (const fc of cells) {
        const o = rotateCell(fc, part.rot);
        const along = o.x * f.x + o.y * f.y;
        if (along > best) {
          best = along;
          ox = o.x;
          oy = o.y;
          tied = 1;
        } else if (along === best) {
          ox += o.x;
          oy += o.y;
          tied++;
        }
      }
      if (tied > 1) {
        ox /= tied;
        oy /= tied;
      }
      x += c * ox - n * oy;
      y += n * ox + c * oy;
    }
    return { x, y, dx, dy, vx: s.vx - s.w * (y - com.comY), vy: s.vy + s.w * (x - com.comX) };
  }

  /**
   * Moves every shell one tick. The ray starts `SHELL_SWEEP * dt` behind where the shell was: a hit in that stretch
   * counts only if the body moved toward the shell enough this tick to have been ahead of it when the tick began (it
   * came through the shell). A shell fired this tick left from where its gun is now, so it has nothing behind it.
   */
  private flyShells(bodies: Map<BodyId, Robot>, old: number): void {
    const flying: Shell[] = [];
    // One skip test for every shell (the shell it asks about is `cur`), not a closure made for each shell each tick.
    let cur: Shell | undefined;
    const skip = (b: BodyId, owner: string | undefined): boolean => owner === cur?.gun && bodies.get(b)?.id === cur?.robot;
    const shells = this.shells;
    for (let index = 0; index < shells.length; index++) {
      const sh = shells[index] as Shell;
      sh.px = sh.x;
      sh.py = sh.y;
      sh.vy += sh.fall === undefined ? this.gravityY * this.dt : this.gravityY * this.dt * sh.fall;
      const mx = sh.vx * this.dt;
      const my = sh.vy * this.dt;
      const len = Math.sqrt(mx * mx + my * my);
      if (len === 0) continue;
      const dx = mx / len;
      const dy = my / len;
      const back = index < old ? SHELL_SWEEP * this.dt : 0;
      cur = sh;
      const hits = this.physics.rayHits(sh.x - dx * back, sh.y - dy * back, dx, dy, len + back, skip);
      let hit: (typeof hits)[number] | undefined;
      for (const h of hits) {
        if (h.distance >= back) {
          hit = h;
          break;
        }
        const v = this.bodyState(h.body);
        if (-(v.vx * dx + v.vy * dy) * this.dt >= back - h.distance) {
          hit = h;
          break;
        }
      }
      if (this.canopies.list.length > 0) {
        const reach = hit ? hit.distance - back : len;
        this.canopies.hit(this.ch(), sh.x, sh.y, sh.x + dx * reach, sh.y + dy * reach, sh.damage, sh.robot);
      }
      if (hit) {
        const hx = sh.x;
        const hy = sh.y;
        sh.x += dx * (hit.distance - back);
        sh.y += dy * (hit.distance - back);
        if (this.grapples.active) this.ropeHazards.push({ x1: hx, y1: hy, x2: sh.x, y2: sh.y, damage: sh.damage });
        this.shellHit(sh, bodies.get(hit.body), hit.owner, dx, dy);
        this.spent.push(sh);
        continue;
      }
      // A shell passes through a rope (it is thin) and burns it on the way.
      if (this.grapples.active) this.ropeHazards.push({ x1: sh.x, y1: sh.y, x2: sh.x + mx, y2: sh.y + my, damage: sh.damage });
      sh.x += mx;
      sh.y += my;
      if (--sh.left > 0) flying.push(sh);
    }
    this.shells = flying;
  }

  private shellHit(sh: Shell, robot: Robot | undefined, owner: string | undefined, dx: number, dy: number): void {
    // Ion: it bursts where it lands, part or ground, once this tick's shells have all flown (`ionBursts`). No damage.
    if (sh.ion !== undefined) {
      this.ionHits.push({ x: sh.x, y: sh.y, robot: sh.robot, shot: sh.ion });
      const hit = owner === undefined ? undefined : robot?.parts.get(owner);
      if (hit && hit.health > 0 && sh.push > 0) this.pendingPushes.push({ part: hit, jx: dx * sh.push, jy: dy * sh.push, quiet: true });
      return;
    }
    const part = owner === undefined ? undefined : robot?.parts.get(owner);
    // Terrain, or a part already destroyed this tick (its collider goes in the damage phase): the shell just stops.
    // Terrain: a terrain grid's cell takes the shell's damage.
    if (!robot && this.terra) this.terra.damageAt(sh.x, sh.y, dx, dy, sh.damage, 'shell');
    if (!robot || !part || part.health <= 0) return;
    const damage = sh.damage * (part.def.shellDamage ?? 1);
    // A shell is a hard knock: an armed part with an impact fuze (a warhead) goes off at once (Logan, after Gate 12).
    part.health = part.def.impact && part.armed !== false ? 0 : part.health - damage;
    if (sh.push > 0) this.pendingPushes.push({ part, jx: dx * sh.push, jy: dy * sh.push, quiet: true });
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'shellHit', part: part.id, partType: part.def.id, by: sh.robot, x: sh.x, y: sh.y, damage });
  }

  /**
   * A gun's sight (M13): the first thing straight out of its barrel within `range`, and whose it is, by the rule
   * contacts use (M8). A burning decoy (a flare) let go by a robot reads as that robot: the sight is a sensor too (M11).
   */
  private look(robot: Robot, part: PartInstance, bodies: Map<BodyId, Robot>, cast?: { m: { x: number; y: number; dx: number; dy: number }; hit: { body: BodyId; owner: string | undefined; distance: number } | undefined }): void {
    const range = sightRange(part);
    // `cast`: this tick's muzzle and the ray already cast from it over the sight's range (a laser's beam).
    const m = cast ? cast.m : range !== undefined && part.health > 0 ? this.muzzle(robot, part) : undefined;
    if (range === undefined || !m) return;
    const sight: GunSight = { distance: range, side: SIGHT.nothing, id: 0, aim: atan2(m.dy, m.dx) };
    const hit = cast ? cast.hit : this.physics.castRay(m.x, m.y, m.dx, m.dy, range, (b, owner) => owner === part.id && bodies.get(b) === robot, part.id);
    if (hit) {
      sight.distance = hit.distance;
      const hitRobot = bodies.get(hit.body);
      const hitPart = hit.owner === undefined ? undefined : hitRobot?.parts.get(hit.owner);
      if (!hitRobot || !hitPart) sight.side = SIGHT.terrain;
      else {
        const decoy = (hitPart.burn ?? 0) > 0 && hitPart.decoyOf !== undefined && hitPart.decoyOf !== hitRobot.id ? this.byId.get(hitPart.decoyOf) : undefined;
        const seen = decoy ?? hitRobot;
        sight.id = seen.id;
        sight.side = this.sideOf(robot, seen);
      }
    }
    part.sight = sight;
  }

  /** What a fabricator's recipe costs (M12): seconds of build and joules, from the recipe's mass and containers. */
  private jobOf(robot: Robot, part: PartInstance): { seconds: number; joules: number } | undefined {
    const spec = part.def.fabricate;
    // A wreck (no core in charge) builds nothing: nobody could fire it.
    if (!spec || !this.controllers.has(robot.id)) return undefined;
    let byPart = this.jobs.get(robot.blueprint);
    if (!byPart) this.jobs.set(robot.blueprint, (byPart = new Map()));
    if (byPart.has(part.id)) return byPart.get(part.id);
    const makes = robot.blueprint.parts.find((p) => p.id === part.id)?.makes;
    const recipe = makes === undefined ? undefined : robot.blueprint.recipes?.find((r) => r.name === makes);
    let job: { seconds: number; joules: number } | undefined;
    if (recipe) {
      const s = recipeStats(recipe.blueprint, this.registry);
      job = { seconds: Math.max(this.dt, buildSeconds(s, spec.secondsPerKg)), joules: spec.joulesPerKg * s.mass + s.stored };
    }
    byPart.set(part.id, job);
    return job;
  }

  /**
   * A fabricator's build is done (M12): once its hollow is clear of anything (the last copy may still be sliding
   * out), the recipe is placed into the live robot as `pnpm sim place` would (its own scope, its core asleep, full
   * health, containers full: the build paid for them), held by the bay's grips. What it holds stays its own until it
   * is let go (`sealedParts`). The robot is rebuilt with the new parts, and its controller with their controls,
   * keeping its held keys and toggles.
   */
  private finishBuild(robot: Robot, bay: PartInstance): void {
    const placed = robot.blueprint.parts.find((p) => p.id === bay.id);
    const recipe = placed?.makes === undefined ? undefined : robot.blueprint.recipes?.find((r) => r.name === placed.makes);
    const group = robot.groups[bay.group];
    if (!placed || !recipe || !group) return;
    // A wreck (no core in charge) builds nothing: nobody could fire it.
    if (!this.controllers.has(robot.id)) return;
    const where = this.placementOf(placed, recipe.blueprint);
    if (!where.ok) return this.blocked(robot, bay, where.error);
    // The hollow must be empty.
    const probes = this.hollowProbes(robot, bay, placed);
    if (this.physics.overlapsShapes(probes)) {
      this.clearHollow(robot, bay, probes);
      return this.blocked(robot, bay, 'something is in its hollow');
    }
    this.clearing.delete(bay);
    const base = scopeBase(placed, bay.def);
    if (base === undefined) return this.blocked(robot, bay, 'it has no tag to name what it builds');
    const scope = `${base}${(bay.built ?? 0) + 1}`;
    const live: Blueprint = { ...robot.blueprint, parts: this.partsAround(robot, placed) };
    const ids = this.blueprintIds(robot.blueprint.parts);
    const result = placeBlueprint(live, recipe.blueprint, where.at, this.registry, { rot: where.rot, scope, reservedIds: ids, reservesTarget: true });
    if (!result.ok) return this.blocked(robot, bay, result.error);
    // The copy's parts come after the target's (`placeBlueprint`).
    const added = result.blueprint.parts
      .slice(live.parts.length)
      .map((p) => {
        const extra = (this.registry.get(p.part).defaultTags ?? []).filter((t) => !p.tags.includes(t));
        return extra.length > 0 ? { ...p, tags: [...p.tags, ...extra] } : p;
      });
    const oldCores = new Set((robot.blueprint.cores ?? []).map((k) => k.core));
    const cores = [...(robot.blueprint.cores ?? []), ...(result.blueprint.cores ?? []).filter((k) => !oldCores.has(k.core))];
    robot.firstCopy ??= robot.blueprint.parts.length;
    this.idsOf.delete(robot.blueprint.parts);
    robot.blueprint = { ...robot.blueprint, parts: [...robot.blueprint.parts, ...added], ...(cores.length > 0 ? { cores } : {}) };
    for (const p of added) ids.add(p.id);
    this.idsOf.set(robot.blueprint.parts, ids);
    const origin = robot.parts.get(group.originId);
    // New parts go last in the blueprint and last in the robot: `Robot.parts` stays in blueprint order.
    for (const p of added) {
      const inst = newPart(this.registry.get(p.part), p);
      inst.group = bay.group;
      inst.localX = p.x - (origin?.x ?? bay.x);
      inst.localY = p.y - (origin?.y ?? bay.y);
      robot.parts.set(p.id, inst);
    }
    bay.holding = true;
    bay.holds = scope;
    bay.progress = 0;
    bay.built = (bay.built ?? 0) + 1;
    (robot.madeBy ??= new Map()).set(bay.id, bay.built);
    this.stuck.delete(bay);
    this.dirty.add(robot);
    this.grown.add(robot);
    this.unprimed.add(robot);
    this.decoyCache = undefined;
    this.jamCache = undefined;
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'built', part: bay.id, recipe: recipe.name, scope });
  }

  /**
   * The live parts a copy built in this bay could overlap, in blueprint order, with the core in charge: all `placeBlueprint`
   * asks of its target (a titan's bays can finish dozens of copies in a tick, and it has thousands of parts elsewhere).
   */
  private partsAround(robot: Robot, bay: PlacedPart): PlacedPart[] {
    const pilot = robot.primaryCoreId;
    const all = robot.blueprint.parts;
    if (pilot === undefined || !robot.parts.has(pilot)) return all.filter((p) => robot.parts.has(p.id));
    // The copy fits in the hollow (`recipePlacement`). A part reaches into it from `reach` cells away at most, but for a
    // sized one, which can be any size.
    const reach = this.footprintReach();
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const c of hollowAt(bay, this.registry.get(bay.part))) {
      x0 = Math.min(x0, c.x - reach);
      x1 = Math.max(x1, c.x + reach);
      y0 = Math.min(y0, c.y - reach);
      y1 = Math.max(y1, c.y + reach);
    }
    return all.filter((p) => ((p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) || p.size !== undefined || p.id === pilot) && robot.parts.has(p.id));
  }

  /** How far any part's cells (at its own size) go from its place, in cells along either axis. */
  private footprintReach(): number {
    return (this.reachCells ??= Math.max(0, ...this.registry.list().flatMap((d) => d.footprint.map((c) => Math.max(Math.abs(c.x), Math.abs(c.y))))));
  }

  private reachCells: number | undefined;

  /** The ids of a blueprint's parts, kept by its list of them: a bay's build hands them on to the longer list it makes. */
  private blueprintIds(parts: readonly PlacedPart[]): Set<string> {
    let ids = this.idsOf.get(parts);
    if (!ids) this.idsOf.set(parts, (ids = new Set(parts.map((p) => p.id))));
    return ids;
  }

  private readonly idsOf = new WeakMap<readonly PlacedPart[], Set<string>>();

  /**
   * `recipePlacement` for a bay and a recipe, worked out once: it reads only them and the registry, and a bay waiting on
   * its hollow asks every tick. Read only.
   */
  private placementOf(placed: PlacedPart, recipe: Blueprint): ReturnType<typeof recipePlacement> {
    let byRecipe = this.placements.get(placed);
    if (!byRecipe) this.placements.set(placed, (byRecipe = new WeakMap()));
    let where = byRecipe.get(recipe);
    if (!where) byRecipe.set(recipe, (where = recipePlacement(placed, recipe, this.registry)));
    return where;
  }

  private readonly placements = new WeakMap<PlacedPart, WeakMap<Blueprint, ReturnType<typeof recipePlacement>>>();
  /** Each bay's hollow cells (`hollowAt`) for its def: they read only the two. Read only. */
  private readonly hollows = new WeakMap<PlacedPart, { def: PartDef; cells: readonly { x: number; y: number }[] }>();

  /** A bay's hollow as probes: a ball a little smaller than a cell on each of its cells (any tilt). */
  private hollowProbes(robot: Robot, bay: PartInstance, placed: PlacedPart): { x: number; y: number; shape: ShapeSpec }[] {
    const pose = this.poseOf(robot, bay.id);
    const c = cos(pose.angle);
    const s = sin(pose.angle);
    let hollow = this.hollows.get(placed);
    if (!hollow || hollow.def !== bay.def) this.hollows.set(placed, (hollow = { def: bay.def, cells: hollowAt(placed, bay.def) }));
    return hollow.cells.map((h) => {
      const dx = h.x - placed.x;
      const dy = h.y - placed.y;
      return { x: pose.x + c * dx - s * dy, y: pose.y + s * dx + c * dy, shape: { shape: 'ball' as const, radius: 0.45 } };
    });
  }

  /** Batch: whether the robot's active core belongs to a copy that never got out of its bay (`stuckCopies`). */
  private gaveUpOn(robot: Robot): boolean {
    const core = robot.parts.get(robot.primaryCoreId ?? '');
    return core !== undefined && this.stuckCopies.has(core);
  }

  /**
   * Batch: a bay keeps an eye on the copy it let go, every tick until the copy is out of its hollow. One whose live core
   * is still in there after the def's `clearAfter` seconds never got out (wedged, out of energy, its script gave up):
   * the bay gives up on it, and it is pushed out as a piece with no core is (`clearHollow`). A copy that got out in time
   * is forgotten, so flying back through the hollow later does it no harm; one whose core is gone is a piece with no
   * core already.
   */
  private watchLeaving(robot: Robot, bay: PartInstance): void {
    const out = this.leaving.get(bay);
    const after = bay.def.fabricate?.clearAfter;
    if (!out || after === undefined) return;
    const placed = robot.blueprint.parts.find((p) => p.id === bay.id);
    const bodies = placed && robot.groups[bay.group] ? this.physics.overlappingBodies(this.hollowProbes(robot, bay, placed)) : [];
    const inside =
      bodies.length > 0 &&
      this.robots.some((other) => {
        if (other === robot || !this.controllers.has(other.id)) return false;
        const core = other.parts.get(other.primaryCoreId ?? '');
        return core !== undefined && out.parts.includes(core) && other.groups.some((g) => bodies.includes(g.bodyId));
      });
    if (inside && this.tickCount - out.since < copyLeaveTicks(after, this.dt)) return;
    this.leaving.delete(bay);
    if (!inside) return;
    for (const p of out.parts) this.stuckCopies.add(p);
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'copyStuck', part: bay.id, scope: out.scope });
  }

  /**
   * Batch: a bay held up by pieces with no core (debris, a spent copy) pushes them out along its `acts` face once they
   * have been in the way for a second, every tick until clear. A piece with a live core is left alone (it may be a copy
   * leaving), and a bay whose only blocker is one of those never starts the clock. A copy a bay gave up on
   * (`watchLeaving`) is pushed like a piece with no core.
   */
  private clearHollow(robot: Robot, bay: PartInstance, probes: readonly { x: number; y: number; shape: ShapeSpec }[]): void {
    const bodies = this.physics.overlappingBodies(probes);
    const loose: { part: PartInstance; mass: number; body: BodyId }[] = [];
    for (const other of this.robots) {
      if (other === robot || (this.controllers.has(other.id) && !this.gaveUpOn(other))) continue;
      for (const g of other.groups) {
        const part = other.parts.get(g.originId);
        if (part && bodies.includes(g.bodyId)) loose.push({ part, mass: this.physics.massProperties(g.bodyId).mass, body: g.bodyId });
      }
    }
    if (loose.length === 0) {
      this.clearing.delete(bay);
      return;
    }
    const since = this.clearing.get(bay) ?? this.tickCount;
    this.clearing.set(bay, since);
    if (this.tickCount - since < bayClearAfterTicks(this.dt)) return;
    const d = faceDir(rotateFace(bay.def.acts ?? 'N', bay.rot));
    const s = this.physics.state(robot.groups[bay.group]?.bodyId ?? 0);
    const c = cos(s.angle);
    const n = sin(s.angle);
    const nx = c * d.x - n * d.y;
    const ny = n * d.x + c * d.y;
    for (const l of loose) {
      const v = this.physics.state(l.body);
      const out = (v.vx - s.vx) * nx + (v.vy - s.vy) * ny;
      const add = Math.min(BAY_CLEAR_SPEED, BAY_CLEAR_EXIT - out);
      if (add > 0) this.pendingPushes.push({ part: l.part, jx: nx * l.mass * add, jy: ny * l.mass * add, release: true });
    }
  }

  /** What repair needs of the world (`repair/repair.ts`). */
  private rh(): RepairHost {
    if (!this.repairHost) {
      const world = this as World;
      this.repairHost = {
        physics: this.physics,
        registry: this.registry,
        dt: this.dt,
        get tick() {
          return world.tick;
        },
        robots: this.robots,
        events: this.events,
        controlled: (robot) => this.controllers.has(robot.id),
        pose: (robot, part) => this.partPose(robot, part),
        shrank: (robot) => this.dirty.add(robot),
        grew: (robot) => {
          this.dirty.add(robot);
          this.grown.add(robot);
          this.unprimed.add(robot);
        },
        own: (robot, opts) => this.ownParts(robot, opts),
      };
    }
    return this.repairHost;
  }

  /** A robot's juice for the sandbox's readout (`juiceOf`): held, in builds, and its parts' worth. Reads only. */
  juice(robotId: number): RobotJuice | undefined {
    const robot = this.robotById(robotId);
    return robot ? juiceOf(robot, this.dt) : undefined;
  }

  /** Every repair job under way, for drawing and sound. */
  repairJobs(): RepairView[] {
    return repairViews(this.rh());
  }

  /** `own(opts)`: a script's own robot as `scan` lists a robot, `opts` as for `scan`, with what repair would pay and cost. */
  private ownParts(robot: Robot, opts: unknown): string {
    const read = readScanOptions(opts);
    if (typeof read === 'string') return `!${read.replace('scan()', 'own()')}`;
    const list: ScannedPart[] = [];
    const parts: PartInstance[] = [];
    // Without `from` only the parts `of`, `has` and `hurt` let through matter: the rest are not listed at all. `most`
    // picks among those after the test, by distance and then by order, which leaving the rest out does not change.
    const keep = read.from === undefined ? scanFilter(read) : undefined;
    for (const p of robot.parts.values()) {
      if (keep && !keep(p.id, p.def.id, p, p.health, p.def.health)) continue;
      const pose = this.partPose(robot, p);
      const e: ScannedPart = { id: p.id, type: p.def.id, pos: { x: pose.x, y: pose.y }, angle: pose.angle, health: p.health, maxHealth: p.def.health };
      if (this.limpRule && p.def.limp !== undefined) e.output = limpFactor(p);
      list.push(e);
      parts.push(p);
    }
    const picked = scanAsks(read) ? selectScanned(list, (i) => parts[i], read) : list;
    if (typeof picked === 'string') return `!${picked.replace('scan()', 'own()')}`;
    return JSON.stringify(
      picked.map((e) => {
        const p = robot.parts.get(e.id) as PartInstance;
        const juice = worth(p.def, p.footprint);
        const health = p.health / p.def.health;
        // Its cell and turn in the robot's own grid, as make() and lost() count them.
        // `busy`: seconds until it can be healed, 0 when it can (in use within the last second: `BUSY_SECONDS`).
        return { ...e, cell: { x: p.x, y: p.y }, rot: p.rot, juice, gives: scrapGives(worthNow(p, this.dt), health), heal: healCost(juice, Math.max(0, 1 - health)), seconds: jobSeconds(p.def, p.footprint), busy: busyTicks(p, this.tickCount, this.dt) * this.dt };
      }),
    );
  }

  /** A finished build that cannot be placed (M12): told once per wait, then tried again every tick. */
  private blocked(robot: Robot, bay: PartInstance, why: string): void {
    if (this.stuck.has(bay)) return;
    this.stuck.add(bay);
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'buildBlocked', part: bay.id, why });
  }

  /**
   * A fabricator lets go (M12): its grips stop holding, so the rebuild splits what it held off as its own piece (a
   * core in it wakes, as a missile let go from a decoupler does), pushed out along the bay's `acts` with the bay's
   * `separation`, the bay the other way.
   */
  private releaseBuild(robot: Robot, bay: PartInstance): void {
    const spec = bay.def.fabricate;
    if (!spec || bay.holding !== true) return;
    bay.holding = false;
    this.dirty.add(robot);
    const scope = bay.holds ?? '';
    bay.holds = undefined;
    const held = [...robot.parts.values()].filter((p) => p.tags[0] === scope);
    // Batch: the bay watches the copy until it is out of the hollow (`watchLeaving`).
    if (spec.clearAfter !== undefined && held.length > 0) this.leaving.set(bay, { since: this.tickCount, scope, parts: held });
    const d = faceDir(rotateFace(bay.def.acts ?? 'N', bay.rot));
    const s = this.physics.state(robot.groups[bay.group]?.bodyId ?? 0);
    const c = cos(s.angle);
    const n = sin(s.angle);
    const nx = c * d.x - n * d.y;
    const ny = n * d.x + c * d.y;
    if (held.length > 0) {
      // Spread over the held parts, so it slides out without spinning.
      const j = spec.separation / held.length;
      for (const p of held) this.pendingPushes.push({ part: p, jx: nx * j, jy: ny * j, release: true });
      this.pendingPushes.push({ part: bay, jx: -nx * spec.separation, jy: -ny * spec.separation, release: true });
    }
    this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'released', part: bay.id, scope });
  }

  /**
   * Scripts run after key edges and before channels are final (`04`): they see this tick's keys and last tick's
   * channel values, and write the script layer. A crash disables only that script; the world keeps stepping.
   */
  private runScripts(): void {
    if (this.driving.size > 0) this.driving = new Map();
    this.shareSight(() => {
      this.runEveryScript();
      if (this.driveNow.size > 0 || this.drives.size > 0) this.applyDrives();
    });
  }

  /**
   * Remote (2026-12-21): a `drive(id, target, channel, value)` write, which reaches the script as a `set()` on the
   * target `@<id>/<target>`. Kept for the robot when it is a teammate's remote robot that the writer has a radio link
   * to this tick (`linked`); otherwise dropped, as a `set()` on a name that reaches nothing is. At most
   * DRIVES_PER_ROBOT writes per robot per tick, from all its commanders together.
   */
  private queueDrive(robotId: number, w: ScriptWrite): void {
    const slash = w.target.indexOf('/');
    if (slash < 2) return;
    const id = Number(w.target.slice(1, slash));
    const from = this.byId.get(robotId);
    const to = this.byId.get(id);
    if (!from || !to || to === from || to.team !== from.team || !isRemote(to) || !this.linked(from, to)) return;
    let list = this.driveNow.get(id);
    if (!list) this.driveNow.set(id, (list = []));
    let drove = this.driving.get(robotId);
    if (!drove) this.driving.set(robotId, (drove = []));
    if (drove[drove.length - 1] !== id && !drove.includes(id)) drove.push(id);
    if (list.length < DRIVES_PER_ROBOT) list.push({ target: w.target.slice(slash + 1), channel: w.channel, value: w.value });
  }

  /**
   * Remote (2026-12-21): every remote robot that was told something this tick takes those orders as its script layer;
   * one that was told nothing (its link dropped, or its commander said nothing new) does what it was last told.
   */
  private applyDrives(): void {
    for (const [id, writes] of this.driveNow) this.drives.set(id, writes);
    this.driveNow = new Map();
    for (const [id, writes] of this.drives) {
      const robot = this.byId.get(id);
      const controller = this.controllers.get(id);
      if (!robot || !controller || !isRemote(robot)) {
        this.drives.delete(id);
        continue;
      }
      for (const w of writes) controller.scriptWrite(w.target, w.channel, w.value);
    }
  }

  /**
   * Remote (2026-12-21): whether two teammates can talk this tick: each has a working radio (on, powered, on its core's
   * chunk, not jammed) and some pair of them is within both ranges, the rule radio contacts use.
   */
  private linked(a: Robot, b: Robot): boolean {
    if (this.links.tick !== this.tickCount) this.links = { tick: this.tickCount, known: new Map() };
    const key = a.id < b.id ? a.id * 1048576 + b.id : b.id * 1048576 + a.id;
    const known = this.links.known.get(key);
    if (known !== undefined) return known;
    const ra = this.workingRadios(a);
    const rb = ra.length === 0 ? [] : this.workingRadios(b);
    const out = ra.some((x) => rb.some((y) => hypot(x.x - y.x, x.y - y.y) <= Math.min(x.range, y.range)));
    this.links.known.set(key, out);
    return out;
  }

  /** Remote (2026-12-21): whether robot `id` is a remote teammate of `viewer` that it has a radio link to this tick. */
  private linkedRemote(viewer: Robot, id: number): boolean {
    const r = this.byId.get(id);
    return r !== undefined && r !== viewer && r.team === viewer.team && isRemote(r) && this.linked(viewer, r);
  }

  /**
   * Remote (2026-12-21): `remotes()`, the teammates' remote robots this robot has a radio link to, in robot order, as
   * one JSON text of numbers (REMOTE_FIELDS per robot) and their names, which the prelude turns into objects.
   */
  private remotesJson(robot: Robot): string {
    const n: number[] = [];
    const names: string[] = [];
    if (robot.primaryCoreId !== undefined && this.workingRadios(robot).length > 0) {
      for (const r of this.robots) {
        if (r === robot || r.team !== robot.team || r.primaryCoreId === undefined || !isRemote(r) || !this.linked(robot, r)) continue;
        const coreId = r.primaryCoreId;
        const core = partWorldPose(this, r, coreId);
        const st = this.bodyState(r.groups[r.parts.get(coreId)?.group ?? 0]?.bodyId ?? 0);
        let mass = 0;
        for (const g of r.groups) mass += this.physics.massProperties(g.bodyId).mass;
        const energy = this.asRead(referenceEnergy(r));
        n.push(r.id, core.x, core.y, st.vx, st.vy, st.angle, st.w, mass, energy.stored, energy.capacity, r.parts.size, (this.tickCount - r.spawnTick) * this.dt);
        names.push(coreControls(r)?.scope ?? r.blueprint.name);
      }
    }
    return JSON.stringify({ n, s: names });
  }

  /**
   * Runs `read` with the sensor pass's answers shared between everything it asks (as they are while scripts run), for
   * a caller that asks `sensorView` of many robots between two steps (the CLI's trace). `read` must not change the world.
   */
  shareSight<T>(read: () => T): T {
    if (this.pass) return read();
    this.pass = { refs: new Map(), sensors: new Map(), radios: new Map(), own: new Map(), scans: new Map(), scanTexts: new Map(), reports: new Map() };
    try {
      return read();
    } finally {
      this.pass = undefined;
    }
  }

  private runEveryScript(): void {
    for (const [robotId, runner] of this.runners) {
      const controller = this.controllers.get(robotId);
      const robot = this.byId.get(robotId);
      if (!controller || !robot) continue;
      for (const id of controller.takeScriptToggles()) runner.toggle(id);
      // Ion: a dead core's scripts sit out like skipped ones (their state, inbox and marks wait); its controls rest.
      if (this.skipping.has(robotId) || (this.ionized.length > 0 && robot.primaryCoreId !== undefined && ionDead(robot.parts.get(robot.primaryCoreId) as PartInstance))) {
        // Smooth: its scripts sit out this tick. Nothing is called and nothing is read; its parts keep what the
        // scripts set when they last ran, messages wait in the inbox, and its marks stay up.
        this.applyScriptOutput(robotId, controller, runner.repeat());
        continue;
      }
      const services = this.servicesFor(robot);
      if (this.scriptProbe) this.scriptProbe(robotId, () => this.scriptInput(robot, controller.keyState()));
      let ran: ScriptTickOutput | undefined;
      const frame = this.framerFor(robot);
      if (this.scriptWatch) {
        const run = (): void => {
          ran ??= runner.tick(frame, services);
        };
        // The host may time the call (`watchScripts`); it runs exactly once either way.
        this.scriptWatch(robotId, run);
        run();
      } else ran = runner.tick(frame, services);
      const out = ran as unknown as ScriptTickOutput;
      if (out.ran) {
        // Its scripts have seen the messages sent before this tick; this tick's own sends stay for next tick.
        const core = robot.parts.get(robot.primaryCoreId ?? '');
        if (core?.inbox) {
          core.inbox = core.inbox.filter((m) => m.tick >= this.tickCount);
          if (core.inbox.length === 0) delete core.inbox;
        }
        this.scriptMarks.set(robotId, out.marks);
      } else if (out.marks.length > 0) {
        // Every script asleep (`sleep(n)`): messages wait in the inbox for them, and their marks stay up.
        this.scriptMarks.set(robotId, out.marks);
      } else {
        this.scriptMarks.delete(robotId);
      }
      this.applyScriptOutput(robotId, controller, out);
    }
  }

  /**
   * What a robot's scripts see this tick, as `ScriptRunner.tick` asks for it (built only when a script runs), made once
   * per robot: a closure per robot per tick was a few percent of the script time of a 31-robot swarm (tsx names each).
   * The robot's controller is looked up when it is called, as it was when the closure was made each tick.
   */
  private framerFor(robot: Robot): () => ScriptFrame {
    let framer = this.framers.get(robot);
    if (!framer) {
      framer = () => this.scriptFrame(robot, (this.controllers.get(robot.id) as Controller).keyState());
      this.framers.set(robot, framer);
    }
    return framer;
  }

  /** What a robot's scripts may ask of the world, made once per robot (its closures only hold the robot). */
  private servicesFor(robot: Robot): ScriptServices {
    let services = this.scriptServices.get(robot);
    if (!services) {
      services = { scan: (id, opts) => this.scan(robot, id, opts), scanJson: (id, opts) => this.scanJson(robot, id, opts), send: (to, json) => this.send(robot, to, json), repair: (op, text) => (op === 'remotes' ? this.remotesJson(robot) : repairCall(this.rh(), robot, op, text)) };
      this.scriptServices.set(robot, services);
    }
    return services;
  }

  /** A robot's script writes for this tick, in order, then its crashes and logs. */
  private applyScriptOutput(robotId: number, controller: Controller, out: ScriptTickOutput): void {
    if (controller.traced) {
      // The trace wants to know whose each write is (M16); the writes are applied in the same order either way.
      let k = 0;
      for (const by of out.writesBy) {
        for (const w of out.writes.slice(k, k + by.count)) {
          if (w.target.charCodeAt(0) === 64) this.queueDrive(robotId, w);
          else controller.scriptWrite(w.target, w.channel, w.value, by.script);
        }
        k += by.count;
      }
    } else {
      for (const w of out.writes) {
        // '@': a drive() order for a remote robot (`queueDrive`); no tag or part id starts with it.
        if (w.target.charCodeAt(0) === 64) this.queueDrive(robotId, w);
        else controller.scriptWrite(w.target, w.channel, w.value);
      }
    }
    for (const c of out.crashes) this.events.push({ tick: this.tickCount, robot: robotId, kind: 'scriptCrashed', script: c.script, error: c.error });
    for (const l of out.logs) this.pushLog(robotId, l.script, l.text);
  }

  private pushLog(robot: number, script: string, text: string): void {
    const second = Math.floor(this.tickCount * this.dt);
    const b = this.logBudget.get(robot);
    const budget = b && b.second === second ? b : { second, count: 0 };
    if (budget.count >= LOG_PER_SECOND) return;
    budget.count++;
    this.logBudget.set(robot, budget);
    const line = { tick: this.tickCount, robot, script, text };
    this.scriptLogs.push(line);
    if (this.scriptLogs.length > LOG_KEEP) this.scriptLogs.splice(0, this.scriptLogs.length - LOG_KEEP);
    let own = this.robotLogs.get(robot);
    if (!own) {
      own = [];
      this.robotLogs.set(robot, own);
    }
    own.push(line);
    if (own.length > LOG_KEEP_PER_ROBOT) own.shift();
  }

  /**
   * One robot's latest `log()` lines, oldest first, at most LOG_KEEP_PER_ROBOT, whatever the other robots logged since
   * (the screen shows them for any robot it follows, an enemy included). Empty for a robot that logged nothing or is gone.
   */
  logsOf(robotId: number): readonly ScriptLog[] {
    return this.robotLogs.get(robotId) ?? [];
  }

  /** Has the script host read the scripts this robot may start later (what its bays build, its dormant cores), not at the launch. */
  private prepareScripts(bp: Blueprint): void {
    const host = this.scriptHost;
    if (host?.prepare === undefined) return;
    for (const s of [...bp.scripts, ...(bp.cores ?? []).flatMap((c) => c.scripts)]) if (typeof s.source === 'string') host.prepare(s.source, s.id);
    for (const r of bp.recipes ?? []) this.prepareScripts(r.blueprint);
  }

  /** Starts a robot's scripts. Each gets its own random stream from the world seed, the robot, and its place in the list. */
  private startScripts(robot: Robot, scripts: readonly ScriptSpec[]): void {
    // A remote core runs no script of its own (the validator says so as REMOTE_SCRIPTS): a teammate drives it.
    if (scripts.length === 0 || isRemote(robot)) return;
    const seed = (i: number): number => (Math.imul(this.seed ^ 0x9e3779b9, 31) + Math.imul(robot.id, 65537) + i * 7919) >>> 0;
    this.runners.set(robot.id, new ScriptRunner(scripts, this.scriptHost, seed, this.arena, this.ground));
  }

  /**
   * What a robot's scripts see this tick (M9: as a frame, `script/frame.ts`). The layout is rebuilt when the robot
   * changes (`version`, its core) or when the values present on a part differ from the layout's; otherwise only the
   * numbers are written, into the same buffer as last tick.
   */
  private scriptFrame(robot: Robot, keys: ScriptInput['keys']): ScriptFrame {
    const coreId = robot.primaryCoreId ?? robot.rootId;
    let feed = this.feeds.get(robot);
    if (!feed || feed.version !== robot.version || feed.coreId !== coreId || !this.fillFeed(robot, feed)) {
      feed = this.buildFeed(robot, feed);
      if (!this.fillFeed(robot, feed)) throw new Error(`script layout of ${robot.name} did not match right after it was built`);
    }
    const held = robot.parts.get(coreId)?.inbox;
    const inbox = held === undefined ? [] : held.filter((m) => m.tick < this.tickCount).map((m) => (m.robot === undefined ? { from: m.from, tick: m.tick, data: JSON.parse(m.data) as unknown } : { from: m.from, robot: m.robot, tick: m.tick, data: JSON.parse(m.data) as unknown }));
    const contacts = contactFrame(this.contactsFor(robot, true));
    const extras = extrasJson({ keys, inbox }, contacts?.by ?? []);
    return contacts ? { layout: feed.layout, numbers: feed.numbers, extras, contacts: contacts.numbers } : { layout: feed.layout, numbers: feed.numbers, extras };
  }

  /** A new layout for the robot's controlled chunk, with the values present on each part right now. */
  private buildFeed(robot: Robot, last?: ScriptFeed): ScriptFeed {
    const coreId = robot.primaryCoreId ?? robot.rootId;
    const chunk = chunkIndex(robot, coreId);
    const chans = this.channels.get(robot.id);
    const scope = coreControls(robot)?.scope;
    const pool = this.lazyPool(robot, chunk);
    const reads = this.outputReads(robot);
    const parts: ScriptFeed['parts'] = [];
    const layout: LayoutPart[] = [];
    const containers: PartInstance[] = [];
    // A part that was in the last layout keeps its entry when its values present are the same, and its tags and mass
    // (fixed for a part under one scope) either way. Parts keep their order from one layout to the next, so the same
    // part is at, or a little after, where the walk has got to in the last one.
    const lastParts = last && last.scope === scope ? last.parts : undefined;
    const listed = scriptParts(robot);
    const { sealed } = partLists(robot);
    let at = 0;
    for (const id of robot.chunks[chunk]?.partIds ?? []) {
      const p = robot.parts.get(id);
      if (!p) continue;
      if (p.def.resource?.kind === 'energy' && !sealed.has(id)) containers.push(p);
      // Scripts that list the parts they read get only those (`ScriptSpec.parts`).
      if (listed !== undefined && !listedPart(listed, p, scope)) continue;
      let was = -1;
      if (lastParts) {
        const end = Math.min(lastParts.length, at + FEED_LOOK);
        for (let k = at; k < end; k++) {
          if (lastParts[k]?.part !== p) continue;
          was = k;
          at = k + 1;
          break;
        }
      }
      const old = was >= 0 ? last?.rows[was] : undefined;
      // Only a part with inputs has values (a controller keeps none for the others). Names as they were keep the old
      // list: a big robot that lost a part has thousands of parts whose names did not change.
      const own = p.def.inputs.length === 0 ? undefined : chans?.get(id);
      const ins = p.def.inputs.length === 0 ? NO_NAMES : old !== undefined && keysAre(old.in, own) ? old.in : [...(own?.keys() ?? [])];
      let made: string[] = NO_NAMES;
      let n = 0;
      let same = old !== undefined;
      const readers = this.outputReaders(p.def);
      let q = 0;
      for (const o of p.def.outputs) {
        if ((readers[q++] as OutputReader)(p, pool, reads) === undefined) continue;
        if (same && old?.out[n] === o.name) {
          n++;
          continue;
        }
        if (made === NO_NAMES) made = old !== undefined ? old.out.slice(0, n) : [];
        same = false;
        made.push(o.name);
      }
      const outs: readonly string[] = same && old !== undefined ? (n === old.out.length ? old.out : old.out.slice(0, n)) : made;
      // The joint that carries it (M16) is worked out again: a rebuild may have locked or lost that joint.
      const on = carriedBy(robot, p);
      const kept = old !== undefined && old.on === on && sameNames(old.in, ins) && sameNames(old.out, outs);
      parts.push(kept ? (lastParts?.[was] as ScriptFeed['parts'][number]) : { id, part: p, in: ins, out: outs });
      if (kept) {
        layout.push(old);
        continue;
      }
      const row: LayoutPart = { id, type: p.def.id, tags: old ? old.tags : [...scopedView({ id, part: p.def.id, tags: p.tags }, scope).tags], mass: old ? old.mass : partMass(p.def, p.footprint), in: ins, out: outs, rot: p.rot, on };
      // Where its middle is (M16 review), for a part of more than one cell: the same for the part's whole life.
      const center = old ? old.center : partCenter(p);
      if (center) row.center = center;
      layout.push(row);
    }
    // The robot's mass only changes when it is rebuilt, which makes a new layout.
    let mass = 0;
    for (const g of robot.groups) mass += this.physics.massProperties(g.bodyId).mass;
    // The whole layout as text is only made when a script needs it: one that holds the last layout takes the patch.
    let json: string | undefined;
    const patch = last && !this.fullLayouts ? layoutPatch(last.rows, layout) : undefined;
    // The layouts before it, for a script that slept through some: a patch on the one it holds, made when asked for.
    let past = this.pastLayouts.get(robot);
    if (last && !this.fullLayouts) {
      if (!past) this.pastLayouts.set(robot, (past = []));
      past.push({ id: last.layout.id, rows: last.rows });
      if (past.length > PAST_LAYOUTS) past.shift();
    }
    const older = past;
    const patches = new Map<number, string | undefined>();
    const handed: ScriptLayout = {
      id: ++this.layouts,
      // The same text for every layout of this world, so a script is sent it once (M16).
      specs: (this.partSpecs ??= partSpecsJson(this.registry)),
      get json() {
        return (json ??= layoutJson(layout));
      },
      ...(last && patch !== undefined ? { patch: { from: last.layout.id, json: patch } } : {}),
      ...(older
        ? {
            patchFrom(held: number): string | undefined {
              if (!patches.has(held)) {
                const rows = older.find((l) => l.id === held)?.rows;
                patches.set(held, rows ? layoutPatch(rows, layout) : undefined);
              }
              return patches.get(held);
            },
          }
        : {}),
    };
    containers.sort(byPartId);
    const count = parts.length;
    const places = new Int32Array(count);
    const group = new Int32Array(count);
    const lx = new Float64Array(count);
    const ly = new Float64Array(count);
    const valued: number[] = [];
    const readers: OutputReader[][] = [];
    const valuedParts: PartInstance[] = [];
    const shown: (Uint8Array | undefined)[] = [];
    let k = HEADER + SELF;
    for (let i = 0; i < count; i++) {
      const fp = parts[i] as ScriptFeed['parts'][number];
      places[i] = k;
      group[i] = fp.part.group;
      lx[i] = fp.part.localX;
      ly[i] = fp.part.localY;
      k += 3 + fp.in.length + fp.out.length;
      if (fp.part.def.inputs.length > 0 || fp.part.def.outputs.length > 0) {
        valued.push(i);
        valuedParts.push(fp.part);
        readers.push(this.outputReaders(fp.part.def));
        shown.push(shownOutputs(fp.part.def, fp.out));
      }
    }
    const feed: ScriptFeed = { version: robot.version, coreId, map: robot.parts, size: robot.parts.size, chunk, scope, mass, layout: handed, rows: layout, pool: containers, parts, numbers: new Float64Array(numberCount(layout)), at: places, group, lx, ly, valued: Int32Array.from(valued), vals: [], valsOf: NOT_READ, slots: [], ready: new Uint8Array(valued.length), valuedParts, readers, shown };
    this.feeds.set(robot, feed);
    return feed;
  }

  /**
   * Writes this tick's numbers into the feed (the header, `self`, every part); false when the robot no longer matches
   * its layout (a part gone, or a value that appeared or went away), so the caller rebuilds it. Each body's state is
   * read once, and the chunk's energy pool is added up once, however many parts ask for them.
   */
  private fillFeed(robot: Robot, feed: ScriptFeed): boolean {
    const chans = this.channels.get(robot.id);
    const n = feed.numbers;
    // The chunk's pool, added up on first use from the containers the feed kept, in id order (the same parts as a walk
    // over the chunk finds, as long as the feed matches the robot, which this checks part by part).
    // (`feedPool`, set up here: no closure per call.) A body's state and turn are the physics' readings, kept per step.
    this.feedTotals = undefined;
    this.feedContainers = feed.pool;
    const pool = this.feedPool;
    const reads = this.outputReads(robot);
    const whole = feed.map === robot.parts && feed.size === robot.parts.size;
    let ok = true;
    if (whole) {
      // Every part is the one the feed was made with: its group and place are the feed's. The same numbers as the walk
      // below, by the same operations; the checks there can only fail for a part with values, which the second loop
      // makes in the same order.
      const at = feed.at;
      const groups = feed.group;
      const lxs = feed.lx;
      const lys = feed.ly;
      let group = -1;
      let bx = 0;
      let by = 0;
      let ba = 0;
      let bc = 0;
      let bn = 0;
      for (let i = 0; i < at.length; i++) {
        const g = groups[i] as number;
        if (g !== group) {
          const id = robot.groups[g]?.bodyId ?? 0;
          const st = this.bodyState(id);
          const tn = this.physics.turn(id);
          group = g;
          bx = st.x;
          by = st.y;
          ba = st.angle;
          bc = tn.c;
          bn = tn.n;
        }
        const k = at[i] as number;
        const lx = lxs[i] as number;
        const ly = lys[i] as number;
        // `put`, written out: -0 as 0, and whether each is finite.
        const x = bx + bc * lx - bn * ly;
        const y = by + bn * lx + bc * ly;
        n[k] = x === 0 ? 0 : x;
        n[k + 1] = y === 0 ? 0 : y;
        n[k + 2] = ba === 0 ? 0 : ba;
        if (!(x - x === 0 && y - y === 0 && ba - ba === 0)) ok = false;
      }
      const valued = feed.valued;
      // Each valued part's map of input values, looked up once while the robot's channels are the same map: a
      // controller's per-part maps are made with it and only change in place (`Controller.values`); a new controller or
      // latched values come as another map, and a rebuild makes a new feed. Two lookups by id per part every tick
      // were half of this loop on a titan.
      if (feed.valsOf !== chans) {
        // While the channels are the controller's kept output, each part's inputs are read off its slots: a controller's
        // per-part map keeps its keys, in its slots' order, and every value its slot's (`Controller.inputsOf`).
        const controller = this.controllers.get(robot.id);
        const live = controller !== undefined && controller.keeps(chans) ? controller : undefined;
        for (let v = 0; v < valued.length; v++) {
          const fp = feed.parts[valued[v] as number] as ScriptFeed['parts'][number];
          const values = fp.part.def.inputs.length === 0 ? undefined : chans?.get(fp.id);
          feed.vals[v] = values;
          const slots = live !== undefined && values !== undefined ? live.inputsOf(fp.id) : undefined;
          feed.slots[v] = slots !== undefined && slots.length === values?.size ? slots : undefined;
        }
        feed.ready.fill(0);
        feed.valsOf = chans;
      }
      const vals = feed.vals;
      const slotsOf = feed.slots;
      const ready = feed.ready;
      const partsOf = feed.valuedParts;
      const readersOf = feed.readers;
      const shownOf = feed.shown;
      for (let v = 0; v < valued.length; v++) {
        const i = valued[v] as number;
        const part = partsOf[v] as PartInstance;
        let k = (at[i] as number) + 3;
        const shown = shownOf[v];
        if (ready[v] === 1 && shown !== undefined) {
          // Its names were checked against its map's keys, which never change: the slots give the numbers the map holds,
          // in its order. Its outputs as listed (`shown`) are what the names below check, for a def whose names differ.
          // (No slots: it has no inputs, as its map, kept until the channels change, has none.) A map that gained or lost
          // a key since its names were checked no longer matches the layout (`fp.in`, as long as the slots).
          const slots = slotsOf[v];
          if (slots !== undefined) {
            if ((vals[v] as ReadonlyMap<string, number>).size !== slots.length) return false;
            for (let q = 0; q < slots.length; q++) ok = put(n, k++, (slots[q] as { value: number }).value) && ok;
          }
          const readers = readersOf[v] as OutputReader[];
          for (let q = 0; q < readers.length; q++) {
            const x = (readers[q] as OutputReader)(part, pool, reads);
            if ((x !== undefined) !== (shown[q] === 1)) return false;
            if (x === undefined) continue;
            ok = put(n, k++, x) && ok;
          }
          continue;
        }
        const fp = feed.parts[i] as ScriptFeed['parts'][number];
        const values = vals[v];
        const slots = slotsOf[v];
        if ((values?.size ?? 0) !== fp.in.length) return false;
        if (values) {
          if (fp.seen === values && slots !== undefined) {
            for (let q = 0; q < slots.length; q++) ok = put(n, k++, (slots[q] as { value: number }).value) && ok;
          } else if (fp.seen === values) {
            const names = fp.in;
            for (let q = 0; q < names.length; q++) ok = put(n, k++, values.get(names[q] as string) as number) && ok;
          } else {
            let j = 0;
            for (const [name, x] of values) {
              if (fp.in[j++] !== name) return false;
              ok = put(n, k++, x) && ok;
            }
            fp.seen = values;
          }
        }
        let j = 0;
        const outputs = part.def.outputs;
        const readers = readersOf[v] as OutputReader[];
        for (let q = 0; q < outputs.length; q++) {
          const x = (readers[q] as OutputReader)(part, pool, reads);
          if ((x !== undefined) !== (fp.out[j] === (outputs[q] as { name: string }).name)) return false;
          if (x === undefined) continue;
          j++;
          ok = put(n, k++, x) && ok;
        }
        if (j !== fp.out.length) return false;
        // Its names checked against its map (or it has none): from the next tick on, its slots are read with no look.
        if (slots !== undefined ? fp.seen === values : values === undefined && fp.in.length === 0) ready[v] = 1;
      }
      return this.fillHead(robot, feed, ok);
    }
    let k = HEADER + SELF;
    // The body of the last part, read once for the run of parts on it (parts on one body mostly come together).
    let group = -1;
    let bx = 0;
    let by = 0;
    let ba = 0;
    let bc = 0;
    let bn = 0;
    for (const fp of feed.parts) {
      const part = fp.part;
      if (!whole && (robot.parts.get(fp.id) !== part || !robot.groups[part.group])) return false;
      if (part.group !== group) {
        const id = robot.groups[part.group]?.bodyId ?? 0;
        const st = this.bodyState(id);
        const tn = this.physics.turn(id);
        group = part.group;
        bx = st.x;
        by = st.y;
        ba = st.angle;
        bc = tn.c;
        bn = tn.n;
      }
      const lx = part.localX;
      const ly = part.localY;
      ok = put(n, k++, bx + bc * lx - bn * ly) && ok;
      ok = put(n, k++, by + bn * lx + bc * ly) && ok;
      ok = put(n, k++, ba) && ok;
      // Only a part with inputs has values (a controller keeps none for the others).
      const values = part.def.inputs.length === 0 ? undefined : chans?.get(fp.id);
      if ((values?.size ?? 0) !== fp.in.length) return false;
      if (values) {
        if (fp.seen === values) {
          for (const name of fp.in) ok = put(n, k++, values.get(name) as number) && ok;
        } else {
          let j = 0;
          for (const [name, v] of values) {
            if (fp.in[j++] !== name) return false;
            ok = put(n, k++, v) && ok;
          }
          fp.seen = values;
        }
      }
      let j = 0;
      const readers = this.outputReaders(part.def);
      let q = 0;
      for (const o of part.def.outputs) {
        const v = (readers[q++] as OutputReader)(part, pool, reads);
        if ((v !== undefined) !== (fp.out[j] === o.name)) return false;
        if (v === undefined) continue;
        j++;
        ok = put(n, k++, v) && ok;
      }
      if (j !== fp.out.length) return false;
    }
    return this.fillHead(robot, feed, ok);
  }

  /** The header and `self` of a feed (`fillFeed`), after its parts: `ok`, whether every number so far was finite. */
  private fillHead(robot: Robot, feed: ScriptFeed, ok: boolean): boolean {
    const n = feed.numbers;
    let k = HEADER;
    const coreId = robot.primaryCoreId ?? robot.rootId;
    const core = robot.parts.get(coreId);
    const body = robot.groups[core?.group ?? 0]?.bodyId ?? 0;
    const s = this.bodyState(body);
    const { c, n: sn } = this.physics.turn(body);
    const lx = core?.localX ?? 0;
    const ly = core?.localY ?? 0;
    // The energy of the chunk the robot is controlled through (`energy()`): the core's, which is the feed's chunk.
    const energy = robot.primaryCoreId === undefined ? this.asRead(poolTotals(poolContainers(robot, 0))) : this.feedPool();
    ok = put(n, 1, this.tickCount) && ok;
    ok = put(n, 2, this.dt) && ok;
    ok = put(n, 3, this.tickCount * this.dt) && ok;
    ok = put(n, k++, s.x + c * lx - sn * ly) && ok;
    ok = put(n, k++, s.y + sn * lx + c * ly) && ok;
    ok = put(n, k++, s.vx) && ok;
    ok = put(n, k++, s.vy) && ok;
    ok = put(n, k++, s.angle) && ok;
    ok = put(n, k++, s.w) && ok;
    ok = put(n, k++, feed.mass) && ok;
    ok = put(n, k++, energy.stored) && ok;
    ok = put(n, k++, energy.capacity) && ok;
    ok = put(n, k++, (this.tickCount - robot.spawnTick) * this.dt) && ok;
    n[0] = ok ? 1 : 0;
    return true;
  }

  /** What a behavior's output reads of the robot (`OutputReads`), straight from the physics. */
  private outputReads(robot: Robot): OutputReads {
    let reads = this.readsOf.get(robot);
    if (!reads) {
      reads = {
        robot,
        spin: (group) => {
          const g = robot.groups[group];
          return g ? this.bodyState(g.bodyId).w : 0;
        },
      };
      this.readsOf.set(robot, reads);
    }
    return reads;
  }

  /**
   * The pool of the feed `fillFeed` is filling, added up on first use from the containers the feed kept, in id order
   * (the same parts as a walk over the chunk finds, as long as the feed matches the robot, which it checks part by part).
   */
  private readonly feedPool = (): { stored: number; capacity: number } => (this.feedTotals ??= this.asRead(heldTotals(this.feedContainers)));
  private feedTotals: { stored: number; capacity: number } | undefined;
  private feedContainers: readonly PartInstance[] = [];
  /** `outputReads`, made once per robot: it reads the physics when asked. */
  private readonly readsOf = new WeakMap<Robot, OutputReads>();

  /** A chunk's energy totals, added up on first use. */
  private lazyPool(robot: Robot, chunk: number): () => { stored: number; capacity: number } {
    let totals: { stored: number; capacity: number } | undefined;
    return () => (totals ??= this.asRead(poolTotals(poolContainers(robot, chunk))));
  }

  /**
   * A pool as its robot reads it. Unlimited energy takes nothing from a pool, so what is stored stands still; a robot
   * can do anything it asks for, so it reads as full, or whatever stopped at low energy would stay stopped for good.
   */
  private asRead(pool: { stored: number; capacity: number }): { stored: number; capacity: number } {
    return this.unlimited ? { stored: pool.capacity, capacity: pool.capacity } : pool;
  }

  /** `partOutput` for a part and an output name it is known to have, with its chunk's pool (M9: no lookups). */
  private outputOf(part: PartInstance, name: string, pool: () => { stored: number; capacity: number }, reads: OutputReads): number | undefined {
    const own = part.def.behavior === undefined ? undefined : BEHAVIORS.get(part.def.behavior)?.output?.(part, name, reads);
    if (own !== undefined) return own;
    if (name === 'charge') return part.burnt === 1 ? 0 : part.stored !== undefined && part.def.resource ? (this.unlimited ? 1 : part.stored / part.def.resource.capacity) : undefined;
    if (name === 'energy' || name === 'energyCapacity') return name === 'energy' ? pool().stored : pool().capacity;
    if (name === 'armed' && part.armed !== undefined) return part.armed ? 1 : 0;
    if (name === 'burning' && part.def.decoy !== undefined) return (part.burn ?? 0) > 0 ? 1 : 0;
    if (name === 'jamming' && part.def.jammer !== undefined) return (part.burn ?? 0) > 0 ? 1 : 0;
    if (part.def.reactor !== undefined && (name === 'heat' || name === 'load')) return name === 'heat' ? (part.heat ?? 0) : (part.load ?? 0);
    if (part.def.gun !== undefined || part.def.laser !== undefined || part.def.cannon !== undefined) return gunOutput(part, name);
    if (part.def.grapple !== undefined) return this.grapples.output(part, name);
    if (part.def.canopy !== undefined) return this.canopies.output(part, name);
    return undefined;
  }

  /**
   * `outputOf` for each of a def's outputs, in its order, with what depends only on the def and the name settled once:
   * the behavior looked up, and which of `outputOf`'s rules can answer. Each reader asks what `outputOf` asks, in the
   * same order, of the part it is given, so it gives the same number (or undefined) at every tick. Made once per def.
   */
  private outputReaders(def: PartDef): OutputReader[] {
    let readers = this.readers.get(def);
    if (!readers) {
      readers = def.outputs.map((o) => this.outputReader(def, o.name));
      this.readers.set(def, readers);
    }
    return readers;
  }

  private readonly readers = new WeakMap<PartDef, OutputReader[]>();

  private outputReader(def: PartDef, name: string): OutputReader {
    // What follows the rules that name one output (`outputOf`): weapons' sights, then a grapple's rope.
    const rest: OutputReader =
      def.gun !== undefined || def.laser !== undefined || def.cannon !== undefined
        ? (part) => gunOutput(part, name)
        : def.grapple !== undefined
          ? (part) => this.grapples.output(part, name)
          : def.canopy !== undefined
            ? (part) => this.canopies.output(part, name)
            : () => undefined;
    let tail: OutputReader;
    if (name === 'charge') {
      const resource = def.resource;
      tail = (part) => (part.burnt === 1 ? 0 : part.stored !== undefined && resource ? (this.unlimited ? 1 : part.stored / resource.capacity) : undefined);
    } else if (name === 'energy') tail = (_part, pool) => pool().stored;
    else if (name === 'energyCapacity') tail = (_part, pool) => pool().capacity;
    else if (name === 'armed') tail = (part, pool, reads) => (part.armed !== undefined ? (part.armed ? 1 : 0) : rest(part, pool, reads));
    else if (name === 'burning' && def.decoy !== undefined) tail = (part) => ((part.burn ?? 0) > 0 ? 1 : 0);
    else if (name === 'jamming' && def.jammer !== undefined) tail = (part) => ((part.burn ?? 0) > 0 ? 1 : 0);
    else if (def.reactor !== undefined && (name === 'heat' || name === 'load')) tail = name === 'heat' ? (part) => part.heat ?? 0 : (part) => part.load ?? 0;
    else tail = rest;
    const behavior = def.behavior === undefined ? undefined : BEHAVIORS.get(def.behavior);
    if (behavior?.output === undefined) return tail;
    return (part, pool, reads) => {
      const own = behavior.output?.(part, name, reads);
      return own !== undefined ? own : tail(part, pool, reads);
    };
  }

  /**
   * The input as the scripts saw it before M9 (`04`, Script API): exact data about the core and its parts. Kept as the
   * reference the parity test compares `scriptFrame` against (`scriptProbe`); the world no longer runs it.
   */
  private scriptInput(robot: Robot, keys: ScriptInput['keys']): ScriptInput {
    const coreId = robot.primaryCoreId ?? robot.rootId;
    const core = partWorldPose(this, robot, coreId);
    const coreBody = robot.groups[robot.parts.get(coreId)?.group ?? 0]?.bodyId ?? 0;
    const s = this.bodyState(coreBody);
    let mass = 0;
    for (const g of robot.groups) mass += this.physics.massProperties(g.bodyId).mass;
    const energy = this.asRead(referenceEnergy(robot));
    const chunk = robot.chunks.find((c) => c.partIds.includes(coreId));
    const chans = this.channels.get(robot.id);
    const scope = coreControls(robot)?.scope;
    const reads = this.outputReads(robot);
    const parts: ScriptInput['parts'] = [];
    const listed = scriptParts(robot);
    for (const id of chunk?.partIds ?? []) {
      const p = robot.parts.get(id);
      if (!p) continue;
      if (listed !== undefined && !listedPart(listed, p, scope)) continue;
      const pose = this.poseOf(robot, id);
      const out: Record<string, number> = {};
      for (const o of p.def.outputs) {
        const v = referenceOutput(robot, p, id, o.name, reads, this.unlimited);
        if (v !== undefined) out[o.name] = v;
      }
      parts.push({ id, type: p.def.id, tags: [...scopedView({ id, part: p.def.id, tags: p.tags }, scope).tags], pos: { x: pose.x, y: pose.y }, angle: pose.angle, mass: partMass(p.def, p.footprint), in: Object.fromEntries(chans?.get(id) ?? []), out, rot: p.rot, on: carriedBy(robot, p), center: partCenter(p) ?? { x: 0, y: 0 }, spec: partSpec(p.def) });
    }
    return {
      frame: this.tickCount,
      dt: this.dt,
      time: this.tickCount * this.dt,
      self: {
        pos: { x: core.x, y: core.y },
        vel: { x: s.vx, y: s.vy },
        angle: s.angle,
        angVel: s.w,
        mass,
        energy: { stored: energy?.stored ?? 0, capacity: energy?.capacity ?? 0 },
        age: (this.tickCount - robot.spawnTick) * this.dt,
      },
      parts,
      keys,
      contacts: this.contactsFor(robot, true),
      inbox: (robot.parts.get(coreId)?.inbox ?? []).filter((m) => m.tick < this.tickCount).map((m) => (m.robot === undefined ? { from: m.from, tick: m.tick, data: JSON.parse(m.data) as unknown } : { from: m.from, robot: m.robot, tick: m.tick, data: JSON.parse(m.data) as unknown })),
    };
  }

  /**
   * `send(to, data)` (M8): queues a message for a core attached to the sender's robot (in its controlled chunk), named
   * by its scope as the sender sees it (`missile1`), a tag it carries, or its part id. Its scripts see it from the next tick. No radio yet:
   * a core that is not attached cannot be reached.
   */
  private send(robot: Robot, to: string, json: string): boolean {
    const own = robot.primaryCoreId;
    if (own === undefined || json.length > 1024) return false;
    const chunk = robot.chunks.find((c) => c.partIds.includes(own));
    const scope = coreControls(robot)?.scope;
    const wanted = scope === undefined ? to : `${scope}.${to}`;
    const target = chunk?.partIds.find((id) => {
      if (id === own) return false;
      const p = robot.parts.get(id);
      if (!p || p.def.role !== 'core') return false;
      return id === to || p.tags.includes(wanted) || robot.blueprint.cores?.some((c) => c.core === id && c.scope === wanted) === true;
    });
    const part = target === undefined ? undefined : robot.parts.get(target);
    if (!part) return this.radioSend(robot, to, json);
    // At most SENDS_PER_TICK per robot per tick, whatever its scripts do (each script has its own cap of 32 too).
    const count = this.sendsThisTick.tick === this.tickCount ? (this.sendsThisTick.counts.get(robot.id) ?? 0) : 0;
    if (this.sendsThisTick.tick !== this.tickCount) this.sendsThisTick = { tick: this.tickCount, counts: new Map() };
    if (count >= SENDS_PER_TICK) return false;
    this.sendsThisTick.counts.set(robot.id, count + 1);
    part.inbox = [...(part.inbox ?? []), { from: own, tick: this.tickCount, data: json }].slice(-16);
    // Reported at most once a second per sender and receiver: a launcher streaming updates every tick would otherwise
    // fill the event list (events are kept for the whole run).
    const key = `${robot.id}>${part.id}`;
    const last = this.lastSentEvent.get(key);
    if (last === undefined || this.tickCount - last >= Math.round(1 / this.dt)) {
      this.lastSentEvent.set(key, this.tickCount);
      this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'sent', to: part.id, data: json });
    }
    return true;
  }

  /**
   * Remote (2026-12-21): `send(to, data)` when no attached core is named `to`: over radio to every teammate with a
   * working radio linked to one of the sender's (`linked`) whose core is named `to`: `'*'` for all of them, a robot id
   * (`String(c.id)`), or a tag or scope its core carries as its own scripts see it (`wing`, `drone3`). Remote robots run
   * no scripts and get nothing. One call is one send, however many hear it. The message carries `robot`, the sender's
   * robot id, so the receiver can answer it. Enemies never hear it; a jammed radio neither sends nor hears.
   */
  private radioSend(robot: Robot, to: string, json: string): boolean {
    const own = robot.primaryCoreId;
    if (own === undefined || this.workingRadios(robot).length === 0) return false;
    const count = this.sendsThisTick.tick === this.tickCount ? (this.sendsThisTick.counts.get(robot.id) ?? 0) : 0;
    if (count >= SENDS_PER_TICK) return false;
    const all = to === '*';
    const id = /^[0-9]+$/.test(to) ? Number(to) : -1;
    let heard = 0;
    for (const r of this.robots) {
      const core = r.primaryCoreId;
      if (r === robot || r.team !== robot.team || core === undefined || !this.runners.has(r.id)) continue;
      const part = r.parts.get(core);
      if (!part) continue;
      if (!all && r.id !== id) {
        const scope = coreControls(r)?.scope;
        if (scope !== to && !scopedView({ id: core, part: part.def.id, tags: part.tags }, scope).tags.includes(to)) continue;
      }
      if (!this.linked(robot, r)) continue;
      part.inbox = [...(part.inbox ?? []), { from: own, tick: this.tickCount, data: json, robot: robot.id }].slice(-16);
      heard++;
    }
    if (heard === 0) return false;
    if (this.sendsThisTick.tick !== this.tickCount) this.sendsThisTick = { tick: this.tickCount, counts: new Map() };
    this.sendsThisTick.counts.set(robot.id, count + 1);
    const key = `${robot.id}>radio:${to}`;
    const last = this.lastSentEvent.get(key);
    if (last === undefined || this.tickCount - last >= Math.round(1 / this.dt)) {
      this.lastSentEvent.set(key, this.tickCount);
      this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'sent', to: `radio:${to}`, data: json });
    }
    return true;
  }

  /** Remote (2026-12-21): the robots this robot's scripts drove over radio on the last tick, for the overlay. Not hashed. */
  drivenBy(robotId: number): readonly number[] {
    return this.driving.get(robotId) ?? [];
  }

  /** What a robot's scripts marked when they last ran (M8), for the overlay and reports. */
  marks(robotId: number): readonly ScriptMark[] {
    return (this.scriptMarks.get(robotId) ?? []).flatMap((m) => m.marks);
  }

  /** Fixed terrain boxes (the ground and world boxes): what blocks a sensor's view. */
  private terrainBoxes(): TerrainBox[] {
    this.terrain ??= this.physics.terrainBoxes();
    return this.terrain;
  }

  /** The sensor parts of the robot's controlled chunk that work this tick (switched on and powered last tick), in part order. */
  private workingSensors(robot: Robot): SensorPose[] {
    const known = this.pass?.sensors.get(robot);
    if (known) return known;
    const out = this.readSensors(robot);
    this.pass?.sensors.set(robot, out);
    return out;
  }

  private readSensors(robot: Robot): SensorPose[] {
    const coreId = robot.primaryCoreId;
    if (coreId === undefined || !this.controllers.has(robot.id)) return [];
    const out: SensorPose[] = [];
    const bubbles = this.jamBubbles();
    for (const kept of eyesOf(robot, coreId).sensors) {
      const id = kept.id;
      const p = robot.parts.get(id);
      const spec = p?.def.sensor;
      // A sensor works only once it has been powered (the behavior sets `sensing` each tick); before its first tick it sees nothing.
      if (!p || !spec || p.sensing !== true) continue;
      const pose = this.poseOf(robot, id);
      // Batch: a sensor inside a jammer's bubble sees nothing. Titans: but for what is within the bubble's `near` of it.
      const near = bubbles ? jamNear(bubbles, pose) : undefined;
      if (near !== undefined && !(near > 0)) continue;
      const d = faceDir(rotateFace(p.def.acts ?? 'N', p.rot));
      out.push({ id, x: pose.x, y: pose.y, facing: pose.angle + atan2(d.y, d.x), cone: spec.cone, range: this.limpRule ? spec.range * limpFactor(p) : spec.range, ...(near !== undefined ? { jamNear: near } : {}), turn: undefined });
    }
    return out;
  }

  /** Where a robot is for sensors: its live core, else its center of mass; with its mass and center either way. */
  private reference(r: Robot): Reference {
    const known = this.pass?.refs.get(r);
    if (known) return known;
    const out = this.readReference(r);
    this.pass?.refs.set(r, out);
    return out;
  }

  private readReference(r: Robot): Reference {
    let mass = 0;
    let cx = 0;
    let cy = 0;
    let vx = 0;
    let vy = 0;
    for (const g of r.groups) {
      const mp = this.physics.massProperties(g.bodyId);
      const s = this.bodyState(g.bodyId);
      mass += mp.mass;
      cx += mp.mass * mp.comX;
      cy += mp.mass * mp.comY;
      vx += mp.mass * s.vx;
      vy += mp.mass * s.vy;
    }
    const center = mass > 0 ? { x: cx / mass, y: cy / mass } : { x: r.spawnX, y: r.spawnY };
    const coreId = r.primaryCoreId;
    const core = coreId !== undefined && this.controllers.has(r.id) && r.parts.has(coreId);
    if (core) {
      const pose = this.poseOf(r, coreId);
      const s = this.bodyState(r.groups[r.parts.get(coreId)?.group ?? 0]?.bodyId ?? 0);
      return { core, pos: { x: pose.x, y: pose.y }, vel: { x: s.vx, y: s.vy }, center, mass };
    }
    return { core, pos: center, vel: mass > 0 ? { x: vx / mass, y: vy / mass } : { x: 0, y: 0 }, center, mass };
  }

  /**
   * Every robot the robot's working sensors see, nearest first (ties by id). `remember` keeps the ids for `scan()`
   * this tick; the overlay's read-only view does not. `decoysOut` gets the contacts reported at a decoy.
   *
   * M11: a burning decoy stands in for the robot it was part of when lit. When a sensor sees one, that robot is
   * reported at the decoy (its position and velocity; the robot's id, side, core, mass, and part count), whether or
   * not the robot is also in view; of several, the one nearest the viewer. A decoy still on its robot is just one of its
   * parts. A piece whose parts are all burning decoys for another robot is not listed as itself; a piece with anything
   * else on it is (the shipped racks let each flare go alone). Nothing here names a kind of robot: whatever steers by these contacts is fooled as a result.
   */
  private contactsFor(robot: Robot, remember: boolean, decoysOut?: Map<number, SeenDecoy>): ScriptContact[] {
    const own = this.ownContacts(robot, remember, decoysOut);
    const radios = this.workingRadios(robot);
    if (radios.length === 0) return own;
    return this.withRadio(robot, own, radios, decoysOut);
  }

  /** The radio parts of the robot's controlled chunk that work this tick (switched on and powered last tick, not inside a jammer's bubble), in part order. */
  private workingRadios(robot: Robot): RadioPose[] {
    const known = this.pass?.radios.get(robot);
    if (known) return known;
    const out = this.readRadios(robot);
    this.pass?.radios.set(robot, out);
    return out;
  }

  private readRadios(robot: Robot): RadioPose[] {
    const coreId = robot.primaryCoreId;
    if (coreId === undefined || !this.controllers.has(robot.id)) return [];
    // Ion: a dead core neither sends nor hears (its scripts sit out and its controls rest), so its radio links drop.
    // A dead radio drops out through its sensor behavior (no grant, not sensing).
    if (this.ionized.length > 0) {
      const core = robot.parts.get(coreId);
      if (core !== undefined && ionDead(core)) return [];
    }
    const out: RadioPose[] = [];
    const bubbles = this.jamBubbles();
    for (const kept of eyesOf(robot, coreId).radios) {
      const id = kept.id;
      const p = robot.parts.get(id);
      const spec = p?.def.radio;
      if (!p || !spec || p.sensing !== true) continue;
      const pose = this.poseOf(robot, id);
      // Batch (integration): a radio inside a jammer's bubble neither sends nor hears, like a sensor there.
      if (bubbles && jammed(bubbles, pose)) continue;
      out.push({ x: pose.x, y: pose.y, range: spec.range });
    }
    return out;
  }

  /**
   * Batch, radio: adds what each teammate in radio range sees with its own sensors (never what it was told by radio, so
   * no relaying) to the robot's own contacts, unless the robot already sees that robot itself. A shared contact is
   * reported as the teammate saw it (a flare it took for a robot still fools), with `distance` measured from this
   * robot's core, and `by: ['radio']`. Of several teammates seeing the same robot, the one whose report is nearest wins
   * (ties: robot order). Shared contacts are never remembered for `scan(id)`.
   */
  private withRadio(robot: Robot, own: ScriptContact[], radios: RadioPose[], decoysOut?: Map<number, SeenDecoy>): ScriptContact[] {
    const from = this.poseOf(robot, robot.primaryCoreId ?? robot.rootId);
    const team = this.teamReports(robot.team);
    // The ids the robot sees itself, and whether each teammate is in radio reach, worked out when first asked: by the
    // teammate's place among the robots (`Report.order`), 0 not asked yet, 1 in reach, 2 not. Both kept for the next call
    // (nothing this calls lists contacts by radio again).
    const have = this.radioHave;
    have.clear();
    for (const c of own) have.add(c.id);
    const reach = this.radioReach.length >= this.robots.length ? this.radioReach : (this.radioReach = new Uint8Array(this.robots.length * 2));
    reach.fill(0);
    const inReach = (r: Report): boolean => {
      let near = reach[r.order] ?? 0;
      if (near === 0) {
        const theirs = this.workingRadios(r.friend);
        // In reach when some pair of working radios is within both ranges.
        near = radios.some((a) => theirs.some((b) => hypot(a.x - b.x, a.y - b.y) <= Math.min(a.range, b.range))) ? 1 : 2;
        reach[r.order] = near;
      }
      return near === 1;
    };
    const shared: { first: Report; contact: ScriptContact; decoy: SeenDecoy | undefined }[] = [];
    for (const [id, reports] of team) {
      if (id === robot.id || have.has(id)) continue;
      // The reports of one robot, teammates in robot order: the nearest wins, the earlier one on a tie.
      let first: Report | undefined;
      let best: Report | undefined;
      let least = 0;
      for (const r of reports) {
        if (r.friend === robot || !inReach(r)) continue;
        first ??= r;
        const distance = hypot(r.contact.pos.x - from.x, r.contact.pos.y - from.y);
        if (best && least <= distance) continue;
        best = r;
        least = distance;
      }
      if (!first || !best) continue;
      const contact = { ...best.contact, distance: least, by: ['radio'] };
      shared.push({ first, contact, decoy: best.decoy });
    }
    if (shared.length === 0) return own;
    // In the order a walk over the teammates, then over each one's contacts, first comes to them: the order decoys are
    // told in, and the order the list below is sorted from.
    let ordered = false;
    const inOrder = (): void => {
      if (!ordered && shared.length > 1) shared.sort((a, b) => a.first.order - b.first.order || a.first.index - b.first.index);
      ordered = true;
    };
    if (decoysOut !== undefined && shared.some((s) => s.decoy)) {
      inOrder();
      for (const s of shared) if (s.decoy) decoysOut.set(s.contact.id, s.decoy);
    }
    const merged = mergeByDistance(own, shared.map((s) => s.contact));
    if (merged !== undefined) return merged;
    inOrder();
    const out = [...own, ...shared.map((s) => s.contact)];
    out.sort(byDistance);
    return out;
  }

  /**
   * What a team's robots with a working radio see with their own sensors, by the robot seen, each list in robot
   * order: every listener of the team picks from the same lists (see `withRadio`).
   */
  private teamReports(team: number): Map<number, Report[]> {
    const known = this.pass?.reports.get(team);
    if (known) return known;
    const out = new Map<number, Report[]>();
    this.robots.forEach((friend, order) => {
      if (friend.team !== team || friend.groups.length === 0 || this.workingRadios(friend).length === 0) return;
      const sight = this.sightOf(friend);
      sight.contacts.forEach((contact, index) => {
        let list = out.get(contact.id);
        if (!list) {
          list = [];
          out.set(contact.id, list);
        }
        list.push({ friend, order, index, contact, decoy: sight.fooled?.get(contact.id) });
      });
    });
    this.pass?.reports.set(team, out);
    return out;
  }

  /** What the robot's own sensors see (see contactsFor). */
  private ownContacts(robot: Robot, remember: boolean, decoysOut?: Map<number, SeenDecoy>): ScriptContact[] {
    const sight = this.sightOf(robot);
    if (remember) {
      this.seen.delete(robot.id);
      this.seenDecoys.delete(robot.id);
      if (sight.sensors) {
        this.seen.set(robot.id, sight.contacts);
        if (sight.fooled && sight.fooled.size > 0) this.seenDecoys.set(robot.id, sight.fooled);
      }
    }
    if (decoysOut && sight.fooled) for (const [id, d] of sight.fooled) decoysOut.set(id, d);
    return sight.contacts;
  }

  private sightOf(robot: Robot): OwnSight {
    const known = this.pass?.own.get(robot);
    if (known) return known;
    const out = this.lookAround(robot);
    this.pass?.own.set(robot, out);
    return out;
  }

  /** One look with the robot's own sensors: the same for its scripts, a radio friend, and the overlay. */
  private lookAround(robot: Robot): OwnSight {
    const sensors = this.workingSensors(robot);
    if (sensors.length === 0) return { sensors: false, contacts: [] };
    const terrain = this.terrainBoxes();
    const terra = this.terra;
    const blocked = terra ? (ax: number, ay: number, bx: number, by: number): boolean => terra.blocks(ax, ay, bx, by) : undefined;
    const coreId = robot.primaryCoreId ?? robot.rootId;
    const from = this.poseOf(robot, coreId);
    const lit = this.burningDecoys();
    const bubbles = this.jamBubbles();
    const clouds = this.blockingClouds();
    const fooled = lit ? new Map<number, SeenDecoy>() : undefined;
    const out: ScriptContact[] = [];
    for (const other of this.robots) {
      if (other === robot || other.groups.length === 0 || lit?.pieces.has(other.id)) continue;
      const ref = this.reference(other);
      let at: SeenDecoy | undefined;
      let by: string[] = [];
      let best = Infinity;
      const decoys = lit?.of.get(other.id);
      for (const d of decoys ?? NO_DECOYS) {
        // One still on the robot it stands in for is just part of it (lit, not let go yet).
        if (d.robot === other) continue;
        const dist = hypot(d.pos.x - from.x, d.pos.y - from.y);
        if (dist >= best) continue;
        const hid = bubbles ? jamNear(bubbles, d.pos) : undefined;
        const b = seenBy(sensors, d.pos, hid, terrain, clouds, blocked);
        if (b.length === 0) continue;
        at = d;
        by = b;
        best = dist;
      }
      if (!at) {
        // Batch: a robot whose reference point is inside a jammer's bubble is hidden from every sensor outside it.
        // Titans: but for a sensor within the bubble's `near` of it.
        const hid = bubbles ? jamNear(bubbles, ref.pos) : undefined;
        by = seenBy(sensors, ref.pos, hid, terrain, clouds, blocked);
        if (by.length === 0) continue;
      }
      const pos = at ? at.pos : ref.pos;
      const side = !this.controllers.has(other.id) ? 'none' : other.team === robot.team ? 'friend' : 'enemy';
      if (at) fooled?.set(other.id, at);
      // Seen at a decoy, its center keeps the same offset from its position as the robot's own.
      const center = at ? { x: at.pos.x + ref.center.x - ref.pos.x, y: at.pos.y + ref.center.y - ref.pos.y } : ref.center;
      const contact: ScriptContact = { id: other.id, side, core: ref.core, pos, vel: at ? at.vel : ref.vel, center, mass: ref.mass, parts: other.parts.size, distance: hypot(pos.x - from.x, pos.y - from.y), by };
      out.push(contact);
    }
    out.sort((a, b) => a.distance - b.distance || a.id - b.id);
    return { sensors: true, contacts: out, ...(fooled ? { fooled } : {}) };
  }

  /**
   * Every burning decoy now, by the robot it stands in for, and the pieces made only of decoys standing in for another
   * robot (M11). Undefined when none has been lit (the usual case costs nothing). Computed once per tick.
   */
  private burningDecoys(): { of: Map<number, SeenDecoy[]>; pieces: Set<number> } | undefined {
    if (this.decoys.size === 0) return undefined;
    if (this.decoyCache?.tick === this.tickCount) return this.decoyCache.view;
    const of = new Map<number, SeenDecoy[]>();
    const pieces = new Set<number>();
    this.decoys.clear();
    for (const r of this.robots) {
      let others = 0;
      // Only a decoy is ever lit for a robot (burnDecoy), and the kept arming list holds every decoy, in the robot's part
      // order, which is its blueprint's: walking every titan's blueprint for them was 5% of a swarm duel.
      for (const part of partLists(r).arming) {
        if ((part.burn ?? 0) <= 0 || part.decoyOf === undefined) continue;
        this.decoys.add(part);
        if (part.decoyOf !== r.id) others++;
        const group = r.groups[part.group];
        if (!group) continue;
        const pose = this.poseOf(r, part.id);
        const s = this.bodyState(group.bodyId);
        const list = of.get(part.decoyOf) ?? [];
        list.push({ robot: r, partId: part.id, pos: { x: pose.x, y: pose.y }, vel: { x: s.vx, y: s.vy } });
        of.set(part.decoyOf, list);
      }
      if (others > 0 && others === r.parts.size) pieces.add(r.id);
    }
    const view = this.decoys.size === 0 ? undefined : { of, pieces };
    this.decoyCache = { tick: this.tickCount, view };
    return view;
  }

  /**
   * `scan(id)` (M8): a robot the viewer's sensors saw this tick, part by part, in blueprint order; null otherwise.
   * M11: a robot seen at a decoy scans as what the sensor sees there: the decoy. M16: `opts` picks parts out of that
   * (`scanOptions.ts`), so a script looking at a titan receives only what it asked for. Null too when `cover` would be
   * too much work (`scanJson` says why).
   */
  private scan(viewer: Robot, id: number, opts?: ScanOptions): ScannedPart[] | null {
    const out = this.pick(viewer, id, opts);
    return typeof out === 'string' ? null : out;
  }

  /** `scan()`'s answer, or the line saying why it asked too much. */
  private pick(viewer: Robot, id: number, opts?: ScanOptions): ScannedPart[] | null | string {
    const seen = this.scanned(viewer, id);
    if (!seen) return null;
    if (!scanAsks(opts)) return seen.list;
    const { robot, list } = seen;
    // The part objects the list was made from, in its order (the same ones robot.parts holds while scripts run).
    const parts = this.scannedParts.get(list);
    const info = parts ? (i: number): PartInstance | undefined => parts[i] : (i: number): PartInstance | undefined => robot.parts.get((list[i] as ScannedPart).id);
    // An index by name for `of`, made once for a list (a robot's list is the same for every script that scans it this
    // tick): a swarm's scans of a 3000-part titan, all on one tick, each tested every part.
    let index: ScanIndex | undefined;
    if (opts?.of !== undefined && list.length > SCAN_INDEX_FROM) {
      index = this.scanIndexes.get(list);
      if (!index) {
        index = scanIndex(list.length, (i) => (list[i] as ScannedPart).id, (i) => (list[i] as ScannedPart).type, info);
        this.scanIndexes.set(list, index);
      }
    }
    return selectScanned(list, info, opts as ScanOptions, index);
  }

  /** Everything `scan(id)` sees of a robot, and whose parts they are. */
  private scanned(viewer: Robot, id: number): { robot: Robot; list: ScannedPart[] } | null {
    // Remote (2026-12-21): a remote teammate linked by radio reports its own parts, seen or not.
    if (!this.seen.get(viewer.id)?.some((c) => c.id === id) && !this.linkedRemote(viewer, id)) return null;
    const decoy = this.seenDecoys.get(viewer.id)?.get(id);
    const r = decoy ? decoy.robot : this.byId.get(id);
    if (!r) return null;
    // A whole robot's list is the same for every script that scans it this tick; one seen at a decoy is that one part.
    const known = decoy ? undefined : this.pass?.scans.get(r);
    if (known) return { robot: r, list: known };
    const out: ScannedPart[] = [];
    const parts: PartInstance[] = [];
    // The robot holds its live parts in blueprint order (`Robot.parts`): its blueprint also lists every part it ever lost.
    for (const p of r.parts.values()) {
      if (decoy && p.id !== decoy.partId) continue;
      const pose = this.partPose(r, p);
      const e: ScannedPart = { id: p.id, type: p.def.id, pos: { x: pose.x, y: pose.y }, angle: pose.angle, health: p.health, maxHealth: p.def.health };
      if (this.limpRule && p.def.limp !== undefined) e.output = limpFactor(p);
      out.push(e);
      parts.push(p);
    }
    this.scannedParts.set(out, parts);
    if (!decoy) this.pass?.scans.set(r, out);
    return { robot: r, list: out };
  }

  /**
   * `scan(id, opts)` as the JSON text a script host hands its script. A plain scan's text is kept with the list, so it
   * is made once a tick; one with options is made for that call only, and is as long as what it picked. Options that
   * ask too much are a line starting with '!', which the prelude logs.
   */
  private scanJson(viewer: Robot, id: number, opts?: ScanOptions): string {
    if (scanAsks(opts)) {
      const out = this.pick(viewer, id, opts);
      return typeof out === 'string' ? `!${out}` : JSON.stringify(out);
    }
    const parts = this.scan(viewer, id);
    if (parts === null) return 'null';
    const known = this.pass?.scanTexts.get(parts);
    if (known !== undefined) return known;
    const text = JSON.stringify(parts);
    this.pass?.scanTexts.set(parts, text);
    return text;
  }

  /**
   * `partWorldPose` for a part in hand: the physics keeps each body's state and the cosine and sine of its angle for
   * the tick (`PhysicsWorld.turn`), so nothing is worked out twice. The same arithmetic, so the same numbers.
   */
  private poseOf(robot: Robot, partId: string): { x: number; y: number; angle: number } {
    const part = robot.parts.get(partId);
    return part ? this.partPose(robot, part) : partWorldPose(this, robot, partId);
  }

  /** `partWorldPose` (`poseOf`) for a part in hand. */
  private partPose(robot: Robot, part: PartInstance): { x: number; y: number; angle: number } {
    const group = robot.groups[part.group];
    // No body: the plain reader says what is wrong.
    if (!group) return partWorldPose(this, robot, part.id);
    const s = this.physics.state(group.bodyId);
    const { c, n } = this.physics.turn(group.bodyId);
    return { x: s.x + c * part.localX - n * part.localY, y: s.y + n * part.localX + c * part.localY, angle: s.angle };
  }

  /**
   * What a robot's sensors see now, for the debug overlay (M8): each working sensor and each contact. Read-only; the
   * same rule scripts get. `decoy` marks a contact seen at a decoy (M11), which scripts are never told.
   */
  sensorView(robotId: number): { sensors: SensorPose[]; contacts: { id: number; side: ScriptContact['side']; x: number; y: number; decoy?: true }[] } {
    const robot = this.byId.get(robotId);
    if (!robot) return { sensors: [], contacts: [] };
    const fooled = new Map<number, SeenDecoy>();
    const contacts = this.contactsFor(robot, false, fooled);
    return { sensors: this.workingSensors(robot), contacts: contacts.map((c) => ({ id: c.id, side: c.side, x: c.pos.x, y: c.pos.y, ...(fooled.has(c.id) ? { decoy: true as const } : {}) })) };
  }

  /**
   * The trace (M16, for a live readout): asks the world to keep, for one robot, what each of its scripts set on the
   * last tick and who decided each driven input (`ControlTrace`). Off (undefined) by default and when nobody listens.
   * It is not simulation state: it is hashed nowhere, logged nowhere, and a run with it on is the same run.
   */
  setTrace(robotId: number | undefined): void {
    if (robotId === this.tracedRobot) return;
    if (this.tracedRobot !== undefined) this.controllers.get(this.tracedRobot)?.setTrace(false);
    this.tracedRobot = robotId;
    this.lastTrace = undefined;
  }

  /** The traced robot's last tick (`setTrace`), or undefined: no trace was asked for, the robot has not ticked since, or it has no core. */
  trace(robotId: number): (ControlTrace & { robot: number; tick: number }) | undefined {
    return this.lastTrace?.robot === robotId ? this.lastTrace : undefined;
  }

  /** A robot's scripts, whether each runs or crashed, and the keys each has asked about since it was switched on. Read-only. */
  scripts(robotId: number): readonly { id: string; enabled: boolean; crashed?: ScriptError; reads?: readonly string[]; asleep?: number }[] {
    return this.runners.get(robotId)?.scripts ?? [];
  }

  /**
   * Smooth (the app's setting): these robots' scripts sit out the next tick, logged for replays like a removal. A
   * robot sitting out calls no script and builds no input: its running scripts' `set()` calls from the last tick they
   * ran are made again (`ScriptRunner.repeat`), so its parts keep what they were set to. Robots without scripts, or
   * gone by then, are left out of the log. Which robots is the caller's choice (the app times scripts on its own
   * clock): the world never reads a clock and never decides this itself.
   */
  skipScripts(ids: Iterable<number>): void {
    for (const id of ids) {
      if (!Number.isInteger(id) || id < 1) throw new Error(`robot id must be a whole number, 1 or more, got ${String(id)}`);
      this.pendingSkip.add(id);
    }
  }

  /** Robots with at least one script running now and awake, in the order their scripts run: those Smooth may skip. Read-only. */
  scriptedRobots(): number[] {
    const out: number[] = [];
    // A robot whose every running script is asleep (`sleep(n)`) calls none next tick: Smooth has nothing to skip.
    for (const [id, runner] of this.runners) if (this.controllers.has(id) && runner.awake) out.push(id);
    return out;
  }

  /**
   * A watch on each robot's scripts (for the app's per-robot timing): called once per robot per tick with a `run`
   * that runs that robot's scripts, which the watch calls (the world calls it after, if the watch did not, and it
   * never runs twice). Not simulation state: a run with a watch is the same run. Undefined removes it.
   */
  watchScripts(watch: ScriptWatch | undefined): void {
    this.scriptWatch = watch;
  }

  /** Unlimited energy on or off, from the next tick on (logged, so replays match). */
  setUnlimitedEnergy(on: boolean): void {
    this.pendingUnlimited = on === this.unlimited ? undefined : on;
  }

  get unlimitedEnergy(): boolean {
    return this.pendingUnlimited ?? this.unlimited;
  }

  /**
   * The sandbox rule: smoke clouds and jammers' bubbles do nothing to sensors (and clouds nothing to beams), from the
   * next tick on (logged, so replays match). Clouds and jammers are still made, drawn and burn out as usual.
   */
  setNoSmokeOrJam(on: boolean): void {
    this.pendingNoSmokeJam = on === this.noSmokeJam ? undefined : on;
  }

  get noSmokeOrJam(): boolean {
    return this.pendingNoSmokeJam ?? this.noSmokeJam;
  }

  /** Ion: parts dead now, for drawing. Read only. */
  ionState(part: PartInstance): 'ion' | undefined {
    return part.status?.ion !== undefined ? 'ion' : undefined;
  }

  /** Ion: how many parts are dead now (0: none, the common case, so a drawer can skip looking). */
  get ionCount(): number {
    return this.ionized.length;
  }

  /**
   * Takes a shot's energy from the gun's chunk's pool, all or nothing. Unlimited energy pays for everything. Whether
   * the shot is paid.
   */
  private payShot(robot: Robot, part: PartInstance, joules: number): boolean {
    if (this.unlimited) return true;
    const containers = poolContainers(robot, chunkIndex(robot, part.id));
    const { stored } = poolTotals(containers);
    if (stored < joules - 1e-9) return false;
    const held: PartInstance[] = [];
    for (const c of containers) {
      const p = robot.parts.get(c.id);
      if (p) held.push(p);
    }
    const taken = drainHeld(held, stored, joules);
    this.used.set(robot.id, (this.used.get(robot.id) ?? 0) + taken);
    return true;
  }

  /**
   * Ion: each burst that landed this tick marks every electric part (any robot's, its shooter's too) with a cell within
   * its radius, dead for its ticks from the next one. Armor shields nothing.
   * In the order the shells landed.
   */
  private ionBursts(): void {
    const hits = this.ionHits;
    this.ionHits = [];
    for (const b of hits) {
      const r2 = b.shot.radius * b.shot.radius;
      const until = this.tickCount + 1 + b.shot.ticks;
      let count = 0;
      const robots: number[] = [];
      for (const robot of this.robots) {
        let caught: PartInstance[] | undefined;
        for (const part of robot.parts.values()) {
          if (part.health <= 0 || !isElectric(part.def)) continue;
          if (this.cellsNear(robot, part, b.x, b.y, r2).length === 0) continue;
          (caught ??= []).push(part);
        }
        if (!caught) continue;
        for (const part of caught) if (ionize(part, until)) this.ionized.push(part);
        count += caught.length;
        robots.push(robot.id);
        // Its energy parts changed: the behavior list's pools are made again.
        const list = this.behaviorLists.get(robot);
        if (list) list.pools = undefined;
      }
      this.events.push({ tick: this.tickCount, robot: b.robot, kind: 'ionBurst', x: b.x, y: b.y, radius: b.shot.radius, parts: count, robots });
    }
  }

  /** The middles of a part's cells within `r2` (squared meters) of (x, y). */
  private cellsNear(robot: Robot, part: PartInstance, x: number, y: number, r2: number): { x: number; y: number }[] {
    const pose = this.partPose(robot, part);
    const cells = (part.footprint ?? part.def.footprint).length === 1 ? [pose] : footprintPoses(pose, part);
    return cells.filter((c) => (c.x - x) * (c.x - x) + (c.y - y) * (c.y - y) <= r2);
  }

  /** Ion: ends what ran out by this tick, in the order the parts were hit. Pools are made again where it ended. */
  private expireIon(): void {
    const keep: PartInstance[] = [];
    let ended = false;
    for (const part of this.ionized) {
      if (ionExpire(part, this.tickCount)) keep.push(part);
      else ended = true;
    }
    this.ionized = keep;
    if (ended) for (const robot of this.robots) {
      const list = this.behaviorLists.get(robot);
      if (list) list.pools = undefined;
    }
  }

  /**
   * Ion, after the controllers have settled this tick's channels: a robot whose core is dead rests (its channels are
   * the defaults, as with no one at the controls).
   */
  private ionChannels(): void {
    for (const robot of this.robots) {
      if (!this.controllers.has(robot.id)) continue;
      const core = robot.primaryCoreId === undefined ? undefined : robot.parts.get(robot.primaryCoreId);
      if (core !== undefined && ionDead(core)) this.channels.set(robot.id, new Map());
    }
  }

  /** World rule Limping: hurt parts work worse (`damage/limp.ts`). Takes effect on the next step, and is logged. */
  setLimp(on: boolean): void {
    this.pendingLimp = on === this.limpRule ? undefined : on;
  }

  get limpOn(): boolean {
    return this.pendingLimp ?? this.limpRule;
  }

  /** A part's output factor under the limp rule (1 when the rule is off or the part has no `limp` block). */
  limpOf(part: PartInstance): number {
    return this.limpRule ? limpFactor(part) : 1;
  }

  /** Whether a part is cut out (sputtering) on the current tick, for drawing. Read only: it never rolls. */
  sputteringNow(part: PartInstance): boolean {
    const until = part.status?.sputter;
    return until !== undefined && until > this.tickCount;
  }

  /** Limp rule: every damaged container with `limp.leak` loses some of what it holds. */
  private runLeaks(): void {
    if (this.unlimited) return;
    for (const robot of this.robots) {
      for (const part of leakingParts(robot)) {
        const take = leakThisTick(part, this.dt);
        if (take > 0 && part.stored !== undefined) part.stored -= take;
      }
    }
  }

  /**
   * World rule Heat (`heat.ts`): lasers and guns warm as they work and slow when hot; radiators cool them. From the next
   * tick on, logged so replays match. Turned off, every part forgets its heat.
   */
  setHeat(on: boolean): void {
    this.pendingHeat = on === this.heatOn ? undefined : on;
  }

  get heat(): boolean {
    return this.pendingHeat ?? this.heatOn;
  }

  /** Stress (prototype): the `structure` rule on or off, from the next tick on (logged, so replays match). */
  setStructure(on: boolean): void {
    this.pendingStructure = on === this.structureOn ? undefined : on;
  }

  get structure(): boolean {
    return this.pendingStructure ?? this.structureOn;
  }

  /** A robot's graph, built anew when its bodies were rebuilt. */
  private graphOf(robot: Robot): RobotGraph {
    let g = this.graphs.get(robot);
    if (!g || g.version !== robot.version || g.chunks !== robot.chunks) {
      const was = g;
      g = buildGraph(robot);
      if (was) carryLoads(was, g);
      this.graphs.set(robot, g);
      this.structureTicks.set(robot, 0);
    }
    return g;
  }

  /**
   * Stress: after the physics step, every robot's seams take their load (`structure/structure.ts`). Recorded forces
   * and contacts (the ground, shots, debris and other robots) go to the cell they acted on every tick; each robot
   * solves every STRIDE ticks (staggered by robot id) with those ticks' forces averaged, fatigue grows, and the worst
   * seams past their limit snap (at most MAX_SNAPS a robot a solve): the smaller part's faces on that seam are cut
   * and the damage phase splits the robot as a decoupler's would. Parts lose no health.
   */
  private runStructure(): void {
    for (const robot of [...this.graphs.keys()]) {
      if (this.byId.get(robot.id) !== robot) {
        this.graphs.delete(robot);
        this.structureTicks.delete(robot);
      }
    }
    // Where each body's forces go: its robot's group graph, and its pose this tick (read once).
    type Owner = { robot: Robot; gg: GroupGraph; c: number; s: number; x: number; y: number };
    const byBody = new Map<BodyId, Owner>();
    for (const robot of this.robots) {
      // A robot rebuilt since its graph was made (split, a part made or let go) gets a new graph on its own solve tick
      // only: its forces until then are not gathered. A titan that keeps building rebuilds at most STRIDE ticks apart.
      const had = this.graphs.get(robot);
      const fresh = had !== undefined && had.version === robot.version && had.chunks === robot.chunks;
      if (!fresh && (this.tickCount + robot.id) % STRIDE !== 0) continue;
      const graph = this.graphOf(robot);
      for (const gg of graph.groups) {
        const body = robot.groups[gg.group]?.bodyId;
        if (body === undefined || gg.cx.length === 0) continue;
        const st = this.physics.state(body);
        byBody.set(body, { robot, gg, c: cos(st.angle), s: sin(st.angle), x: st.x, y: st.y });
      }
    }
    // The cell under a world point, else the nearest cell (of `node` when given).
    const cellAt = (o: Owner, x: number, y: number, node = -1): number => {
      const dx = x - o.x;
      const dy = y - o.y;
      const lx = o.c * dx + o.s * dy;
      const ly = -o.s * dx + o.c * dy;
      const gg = o.gg;
      const direct = gg.cellAt.get(cellKey(Math.round(lx), Math.round(ly)));
      if (direct !== undefined && (node < 0 || gg.cnode[direct] === node)) return direct;
      const list = node >= 0 ? gg.nodeCells[node] : undefined;
      let best = list?.[0] ?? 0;
      let bestD = Infinity;
      const n = list ? list.length : gg.cx.length;
      for (let k = 0; k < n; k++) {
        const i = list ? (list[k] as number) : k;
        const ex = (gg.cx[i] as number) - lx;
        const ey = (gg.cy[i] as number) - ly;
        const d = ex * ex + ey * ey;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      return best;
    };
    const f = this.recordedForces;
    for (let k = 0; k + 4 < f.length; k += 5) {
      const o = byBody.get(f[k] as number);
      if (!o) continue;
      const i = cellAt(o, f[k + 3] as number, f[k + 4] as number);
      o.gg.fx[i] = (o.gg.fx[i] as number) + (f[k + 1] as number);
      o.gg.fy[i] = (o.gg.fy[i] as number) + (f[k + 2] as number);
    }
    this.recordedForces = [];
    // Contacts: the impulse on body1 is -j, on body2 +j (as `contactCrash` reads them), as a force over the step.
    // Contacts between bodies of one robot are inside it (a joint's parts touching), not outside forces.
    if (byBody.size > 0) {
      const inv = 1 / this.dt;
      // Only parts on the outside of a group can touch anything: a titan's inside is most of its colliders.
      const outside = (body: BodyId, owner: string | undefined): boolean => {
        const o = byBody.get(body);
        if (!o || owner === undefined) return true;
        const i = o.gg.idNode.get(owner);
        return i === undefined || o.gg.outer[i] === 1;
      };
      for (const ct of this.physics.contactImpulses(byBody.keys(), undefined, outside)) {
        const o1 = byBody.get(ct.body1);
        const o2 = byBody.get(ct.body2);
        if (o1 && o2 && o1.robot === o2.robot) continue;
        for (const [o, sign, ownerId] of [[o1, -1, ct.owner1], [o2, 1, ct.owner2]] as const) {
          if (!o) continue;
          const node = ownerId !== undefined ? (o.gg.idNode.get(ownerId) ?? -1) : -1;
          const i = cellAt(o, ct.px, ct.py, node);
          // The ground under it (nothing owns it, and it pushes up more than sideways): shared at the solve.
          const up = sign * ct.jy * inv;
          if ((o === o1 ? ct.owner2 : ct.owner1) === undefined && up > 0 && up >= Math.abs(ct.jx * inv)) {
            const q = o.gg.ground;
            q.kx += sign * ct.jx * inv;
            q.ky += up;
            q.km += up * (ct.px - o.x);
            q.cell = i;
            continue;
          }
          o.gg.kx[i] = (o.gg.kx[i] as number) + sign * ct.jx * inv;
          o.gg.ky[i] = (o.gg.ky[i] as number) + sign * ct.jy * inv;
        }
      }
    }
    for (const o of byBody.values()) spreadContacts(o.gg, this.dt);
    for (const robot of this.robots) {
      const graph = this.graphs.get(robot);
      if (!graph || graph.version !== robot.version || graph.chunks !== robot.chunks) continue;
      const ticks = (this.structureTicks.get(robot) ?? 0) + 1;
      if ((this.tickCount + robot.id) % STRIDE !== 0) {
        this.structureTicks.set(robot, ticks);
        continue;
      }
      this.structureTicks.set(robot, 0);
      pruneGone(graph, robot);
      const dt = ticks * this.dt;
      const snaps: Bond[] = [];
      const settling = (this.tickCount - robot.spawnTick) * this.dt < SETTLE;
      for (const gg of graph.groups) {
        const body = robot.groups[gg.group]?.bodyId;
        if (body === undefined || gg.bonds.length === 0) {
          gg.fx.fill(0);
          gg.fy.fill(0);
          continue;
        }
        const st = this.physics.state(body);
        this.groundLoads(gg, body, ticks);
        solveGroup(gg, { w: st.w, gravity: this.gravityY, cos: cos(st.angle), sin: sin(st.angle), dt, ticks });
        if (settling) continue;
        // Nothing over what it holds and nothing left to snap: no seam tires (the usual solve).
        if (gg.over === 0 && !gg.due) continue;
        gg.due = false;
        for (const b of gg.bonds) {
          if (b.ratio <= 1 && !b.due) continue;
          b.due = false;
          if (gg.gone[b.ia] === 1 || gg.gone[b.ib] === 1) continue;
          const was = b.a.strain?.get(b.b.id) ?? 0;
          const now = was + fatigueStep(b.ratio, dt);
          if (now > was) {
            // Kept on both parts (the same number), so a heal on either finds its seams without a search.
            (b.a.strain ??= new Map<string, number>()).set(b.b.id, now > 1 ? 1 : now);
            (b.b.strain ??= new Map<string, number>()).set(b.a.id, now > 1 ? 1 : now);
          }
          if (now >= 1 || b.ratio > SNAP_NOW) snaps.push(b);
        }
      }
      if (snaps.length === 0) continue;
      // Worst first; ties in graph order (stable sort).
      snaps.sort((x, y) => y.ratio - x.ratio);
      // Seams left for a later solve (past MAX_SNAPS) are looked at again then, whatever their load.
      for (const b of snaps.slice(MAX_SNAPS)) {
        b.due = true;
        const gg = graph.groups.find((q) => q.nodes[b.ia] === b.a);
        if (gg) gg.due = true;
      }
      for (const b of snaps.slice(0, MAX_SNAPS)) {
        b.cutPart.cut = [...(b.cutPart.cut ?? []), ...b.cutFaces.filter((fc) => !(b.cutPart.cut ?? []).includes(fc))];
        b.a.strain?.delete(b.b.id);
        b.b.strain?.delete(b.a.id);
        this.dirty.add(robot);
        const at = this.seamWorld(robot, b);
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'snap', a: b.a.id, b: b.b.id, x: at.x, y: at.y, nx: at.nx, ny: at.ny, load: b.load, rating: b.rating });
      }
    }
  }

  /**
   * Stress: puts the ground's push since the last solve on the cells that rest on the ground: those whose way down to
   * the terrain is at most GROUND_GAP longer than the shortest. The engine's total and balance point are kept, its split
   * over a hull's many touching points is not (`shareGround`).
   */
  private groundLoads(gg: GroupGraph, body: BodyId, ticks: number): void {
    const q = gg.ground;
    const { fx, fy, fm } = q;
    q.fx = 0;
    q.fy = 0;
    q.fm = 0;
    if (!(fy > 0)) return;
    const st = this.physics.state(body);
    const c = cos(st.angle);
    const s = sin(st.angle);
    // Down, in the body's frame, to the nearest cell: only a cell with nothing of its own group under it can rest on the ground.
    const downX = Math.round(-s);
    const downY = Math.round(-c);
    const terrain = (_: BodyId, owner: string | undefined): boolean => owner !== undefined;
    const cells: number[] = [];
    const gaps: number[] = [];
    let least = Infinity;
    for (let i = 0; i < gg.cx.length; i++) {
      const node = gg.cnode[i] as number;
      if (gg.outer[node] !== 1 || gg.gone[node] === 1) continue;
      const lx = gg.cx[i] as number;
      const ly = gg.cy[i] as number;
      const under = gg.cellAt.get(cellKey(lx + downX, ly + downY));
      if (under !== undefined && gg.gone[gg.cnode[under] as number] !== 1) continue;
      const h = this.physics.castRay(st.x + c * lx - s * ly, st.y + s * lx + c * ly, 0, -1, 2, terrain);
      if (!h) continue;
      cells.push(i);
      gaps.push(h.distance);
      if (h.distance < least) least = h.distance;
    }
    const on = cells.filter((_, k) => (gaps[k] as number) <= least + GROUND_GAP);
    if (on.length === 0) on.push(q.cell);
    const across = (i: number): number => c * (gg.cx[i] as number) - s * (gg.cy[i] as number);
    on.sort((a, b) => across(a) - across(b) || a - b);
    const x = on.map(across);
    // What each has over it: every cell goes to the nearest one on the ground, with its mass and what presses it down.
    const mass = x.map(() => 0);
    const press = x.map(() => 0);
    let total = 0;
    let pressed = 0;
    for (let i = 0; i < gg.cx.length; i++) {
      if (gg.gone[gg.cnode[i] as number] === 1) continue;
      const at = across(i);
      let lo = 0;
      let hi = x.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (((x[mid] as number) + (x[mid + 1] as number)) / 2 < at) lo = mid + 1;
        else hi = mid;
      }
      const w = gg.cmass[i] as number;
      const down = -w * this.gravityY * ticks - (gg.fy[i] as number);
      mass[lo] = (mass[lo] as number) + w;
      press[lo] = (press[lo] as number) + down;
      total += w;
      pressed += down;
    }
    // Push past what presses down speeds the whole robot up, each part by its mass.
    const base = x.map((_, k) => (press[k] as number) + (total > 0 ? ((fy - pressed) * (mass[k] as number)) / total : 0));
    const shares = shareGround(x, base, fy, fm);
    on.forEach((i, k) => {
      const share = shares[k] as number;
      gg.fy[i] = (gg.fy[i] as number) + share;
      gg.fx[i] = (gg.fx[i] as number) + (fx * share) / fy;
    });
  }

  /** A seam's middle and direction in the world. */
  private seamWorld(robot: Robot, b: Bond): { x: number; y: number; nx: number; ny: number } {
    const st = this.physics.state(robot.groups[b.a.group]?.bodyId ?? 0);
    const c = cos(st.angle);
    const n = sin(st.angle);
    return { x: st.x + c * b.mx - n * b.my, y: st.y + n * b.mx + c * b.my, nx: c * b.nx - n * b.ny, ny: n * b.nx + c * b.ny };
  }

  /**
   * Stress, for views: a robot's seams as last solved, world frame: middle, direction across the seam (a to b), load
   * over rating, fatigue, load and rating. Empty while the rule is off. A robot rebuilt since its last solve (a part
   * lost or made: all its bodies are new) shows the seams it still has, on the bodies they are on now.
   */
  bondView(robotId: number): { a: string; b: string; x: number; y: number; nx: number; ny: number; body: BodyId; lx: number; ly: number; lnx: number; lny: number; faces: number; ratio: number; fatigue: number; load: number; rating: number }[] {
    const robot = this.byId.get(robotId);
    const graph = robot ? this.graphs.get(robot) : undefined;
    if (!robot || !graph || !this.structureOn) return [];
    const out: ReturnType<World['bondView']> = [];
    const poses = robot.groups.map((g) => {
      const st = this.physics.state(g.bodyId);
      return { body: g.bodyId, x: st.x, y: st.y, c: cos(st.angle), s: sin(st.angle) };
    });
    for (const gg of graph.groups) {
      for (const b of gg.bonds) {
        if (robot.parts.get(b.a.id) !== b.a || robot.parts.get(b.b.id) !== b.b || b.a.group !== b.b.group) continue;
        // Snapped on the last solve: cut, though both parts may still hang on the same body.
        if (b.cutPart.cut !== undefined && b.cutFaces.every((f) => b.cutPart.cut?.includes(f))) continue;
        const p = poses[b.a.group];
        if (!p) continue;
        const lx = b.mx + b.a.localX - b.ax;
        const ly = b.my + b.a.localY - b.ay;
        out.push({ a: b.a.id, b: b.b.id, x: p.x + p.c * lx - p.s * ly, y: p.y + p.s * lx + p.c * ly, nx: p.c * b.nx - p.s * b.ny, ny: p.s * b.nx + p.c * b.ny, body: p.body, lx, ly, lnx: b.nx, lny: b.ny, faces: b.faces, ratio: b.ratio, fatigue: b.a.strain?.get(b.b.id) ?? 0, load: b.load, rating: b.rating });
      }
    }
    return out;
  }

  /**
   * Every part with a known behavior plans its action, each chunk's pool grants what it can (`05`: proportional
   * brownout), then every action runs with its grant. Robots in spawn order, parts in blueprint order. `early` runs
   * only the behaviors that change structure (decouplers), the rest only the others.
   */
  private runBehaviors(early: boolean): void {
    for (const robot of this.robots) {
      const list = this.behaviorList(robot);
      const entries = early ? list.early : list.late;
      // Nothing plans: every chunk would ask for nothing, which grants in full and changes nothing.
      if (entries.length === 0) continue;
      // This pass's actions, their entries and their requests, in planned order: kept on the list and written over each
      // pass (nothing runs the behaviors of a robot inside one of its own actions), not an object per action per tick.
      const actions = (list.actions ??= []);
      const acted = (list.acted ??= []);
      const requests = (list.requests ??= []);
      let count = 0;
      // Each chunk's requests, summed in planned order from 0 (as a filter and a reduce would), so the floats match.
      const sums: number[] = new Array<number>(robot.chunks.length).fill(0);
      const chans = this.channels.get(robot.id);
      // Each behavior part's map of input values (`own`), looked up once while the robot's channels are the same map
      // (as in `fillFeed`): not by id for every part every pass.
      if (list.ownOf !== chans) {
        const controller = this.controllers.get(robot.id);
        const live = controller !== undefined && controller.keeps(chans) ? controller : undefined;
        for (const e of list.early) readOwn(e, chans, live);
        for (const e of list.late) readOwn(e, chans, live);
        list.ownOf = chans;
      }
      const controlled = this.controllers.has(robot.id);
      // M15: energy parts pour back this tick (a charged gun draining), by chunk, poured once the grants are settled.
      list.back = undefined;
      for (const entry of entries) {
        const group = robot.groups[entry.group];
        if (!group) continue;
        const ctx = entry.ctx;
        ctx.group = group;
        ctx.controlled = controlled;
        ctx.free = this.unlimited;
        const action = entry.behavior.plan(ctx);
        // A load that is not a number (a hand-made def dividing by zero) must never reach the pool: NaN would stick.
        const load = Number.isFinite(action?.load) ? Math.max(0, Math.min(1, action?.load ?? 0)) : 0;
        if (action) {
          // Ion: a dead part asks for nothing (and runs with nothing, below).
          const request = entry.part.status?.ion !== undefined ? 0 : entry.part.def.powerDraw * load * this.dt;
          actions[count] = action;
          acted[count] = entry;
          requests[count] = request;
          count++;
          if (entry.chunk >= 0 && entry.chunk < sums.length) sums[entry.chunk] = (sums[entry.chunk] ?? 0) + request;
        }
      }
      const grants = robot.chunks.map((_, c) => this.resolvePool(robot, c, sums[c] ?? 0, list));
      if (list.power) {
        const planned: (PlannedDraw & { action: PlannedAction })[] = [];
        for (let i = 0; i < count; i++) {
          const entry = acted[i] as BehaviorEntry;
          planned.push({ action: actions[i] as PlannedAction, part: entry.part, chunk: entry.chunk, request: requests[i] as number });
        }
        (list.drew ??= []).push(planned);
      }
      // A part that asks for nothing (no power draw, or idle) acts in full whatever the pool holds. A sealed part has no
      // chunk's pool to draw on, so what it asks for is never granted.
      for (let i = 0; i < count; i++) {
        const request = requests[i] as number;
        const entry = acted[i] as BehaviorEntry;
        (actions[i] as PlannedAction).run(request > 0 ? (grants[entry.chunk] ?? 0) : entry.part.status?.ion !== undefined ? 0 : 1);
      }
      // Nothing of this pass is held past it.
      actions.length = 0;
      acted.length = 0;
      const back = list.back as Map<number, number> | undefined;
      list.back = undefined;
      if (back && !this.unlimited) {
        for (const [chunk, joules] of back) {
          const containers = poolContainers(robot, chunk);
          const added = fillContainers(containers, joules);
          if (added <= 0) continue;
          for (const c of containers) {
            const held = robot.parts.get(c.id);
            if (held) held.stored = c.stored;
          }
          // Energy handed back was never used.
          this.used.set(robot.id, Math.max(0, (this.used.get(robot.id) ?? 0) - added));
        }
      }
    }
  }

  /**
   * A robot's parts with a known behavior, early and late, each with its chunk and its context, in the robot's part
   * order: made again only when the robot changes (its `version`, chunks, map of parts or part count), so a tick
   * walks only the parts that act and builds no closures. Derived, never hashed.
   */
  private behaviorList(robot: Robot): BehaviorList {
    const had = this.behaviorLists.get(robot);
    if (had && had.version === robot.version && had.chunks === robot.chunks && had.parts === robot.parts && had.size === robot.parts.size) return had;
    const list: BehaviorList = { version: robot.version, chunks: robot.chunks, parts: robot.parts, size: robot.parts.size, early: [], late: [], back: undefined, ownOf: NOT_READ };
    const { sealed } = partLists(robot);
    for (const part of robot.parts.values()) {
      const behavior = part.def.behavior === undefined ? undefined : BEHAVIORS.get(part.def.behavior);
      if (!behavior) continue;
      const chunk = sealed.has(part.id) ? NO_CHUNK : chunkIndex(robot, part.id);
      const entry = { part, behavior, chunk, group: part.group, own: undefined, names: undefined, slots: undefined } as BehaviorEntry;
      entry.ctx = new PartContext(this.physics, robot, part, this.dt, entry, list, (this.partHooks ??= this.makePartHooks()));
      (behavior.early === true ? list.early : list.late).push(entry);
    }
    this.behaviorLists.set(robot, list);
    return list;
  }

  /** What a behavior may ask of the world (`PartContext`): made once, shared by every part's context. */
  private makePartHooks(): PartHooks {
    return {
      detach: (robot, part, face, impulse) => this.detach(robot, part, face, impulse),
      job: (robot, part) => this.jobOf(robot, part),
      finish: (robot, part) => this.finishBuild(robot, part),
      release: (robot, part) => this.releaseBuild(robot, part),
      watch: (robot, part) => this.watchLeaving(robot, part),
      limp: (part) => (this.limpRule ? limpFactor(part) : 1),
      sputter: (robot, part) => this.limpRule && sputtering(part, robot, this.seed, this.tickCount),
    };
  }

  /**
   * Grants a chunk's requests for this tick and drains its pool. Returns the grant factor. The chunk's energy parts come
   * from the robot's behavior list, which holds them while the robot is as it was (`behaviorList`).
   */
  private resolvePool(robot: Robot, chunk: number, requested: number, list: BehaviorList): number {
    if (requested <= 0) return 1;
    if (this.unlimited) return 1;
    const containers = energyParts((list.pools ??= []), robot, chunk);
    const { stored } = heldTotals(containers);
    const made = list.power?.[chunk];
    // Overdrive: the chunk's reactors make what the pool cannot pay, up to what is left of their limit this tick.
    const extra = made ? Math.min(Math.max(0, requested - stored), Math.max(0, made.limit - made.filled - made.extra)) : 0;
    if (made) made.extra += extra;
    const grant = grantFactor(stored + extra, requested);
    const taken = drainHeld(containers, stored, Math.min(requested, stored));
    this.used.set(robot.id, (this.used.get(robot.id) ?? 0) + taken + extra);
    // Only a pool this tick actually emptied: a chunk that never held energy never "runs out".
    if (taken > 0 && stored - taken <= 0) {
      const key = `${robot.id}:${chunk}`;
      if (!this.emptied.has(key)) {
        this.emptied.add(key);
        this.events.push({ tick: this.tickCount, robot: robot.id, kind: 'energyEmpty', chunk });
      }
    }
    return grant;
  }

  /**
   * A part's output channel (`05`, `04`): `charge` on a container is its own stored fraction; `energy` and
   * `energyCapacity` are its chunk's pool. Other outputs (sensors) arrive with scripts (M5); undefined until then.
   */
  partOutput(robotId: number, partId: string, name: string): number | undefined {
    const robot = this.byId.get(robotId);
    const part = robot?.parts.get(partId);
    if (!robot || !part || !part.def.outputs.some((o) => o.name === name)) return undefined;
    return this.outputOf(part, name, this.lazyPool(robot, chunkIndex(robot, partId)), this.outputReads(robot));
  }

  /**
   * A robot's energy: the pool of the chunk it is controlled through (its primary core's), or of its first chunk
   * when it has no core. `used` is everything drawn so far.
   */
  energy(robotId: number): { stored: number; capacity: number; used: number } | undefined {
    const robot = this.byId.get(robotId);
    if (!robot) return undefined;
    const core = robot.primaryCoreId;
    const chunk = core === undefined ? 0 : chunkIndex(robot, core);
    return { ...poolTotals(poolContainers(robot, chunk)), used: this.used.get(robotId) ?? 0 };
  }

  /** The robot with this id, if it is still in the world. Read-only use outside the sim. */
  robotById(id: number): Robot | undefined {
    return this.byId.get(id);
  }

  /** The robot's controller, or undefined when it has no core. Read-only use outside the sim. */
  controller(robotId: number): Controller | undefined {
    return this.controllers.get(robotId);
  }

  canControl(robotId: number): boolean {
    return this.controllers.has(robotId);
  }

  /** A part's input channel value on the last tick, or undefined if the robot has no such part or channel. */
  channelValue(robotId: number, partId: string, channel: string): number | undefined {
    return this.channels.get(robotId)?.get(partId)?.get(channel);
  }

  /** Every channel value of a robot on the last tick. */
  robotChannels(robotId: number): ReadonlyMap<string, ReadonlyMap<string, number>> | undefined {
    return this.channels.get(robotId);
  }

  /** Hex hash of tick count, RNG state, and every body's exact state. */
  hash(): string {
    const h = new StateHasher();
    h.addInt(this.tickCount);
    for (const word of this.rng.state()) h.addInt(word);
    this.physics.hashInto(h);
    // Energy shapes the future: the sandbox switch and what every container holds.
    h.addInt(this.unlimited ? 1 : 0);
    // Terrain: only a world with a terrain grid adds anything.
    this.terra?.hashInto(h);
    for (const robot of this.robots) for (const part of robot.parts.values()) if (part.stored !== undefined) h.addF64(part.stored);
    // Which scripts run (and which crashed) shapes the future too.
    for (const [id, runner] of this.runners) {
      h.addInt(id);
      for (const sc of runner.scripts) {
        h.addString(sc.id);
        h.addInt(sc.enabled ? 1 : 0);
        h.addInt(sc.crashed ? 1 : 0);
        // A script asleep (`sleep(n)`) and the ticks it has left. One awake adds nothing.
        if (sc.asleep !== undefined) {
          h.addString('asleep');
          h.addInt(sc.asleep);
        }
      }
    }
    // Destruction (M6): which robots exist, what each part has left, cut faces, aims, frozen (latched) channels of
    // robots nobody controls, and blasts still waiting.
    h.addInt(this.nextRobotId);
    for (const robot of this.robots) {
      h.addInt(robot.id);
      // Team 0 adds nothing, so hashes from before teams (M8) still hold; any other team is marked, then its number.
      if (robot.team !== 0) {
        h.addString('team');
        h.addInt(robot.team);
      }
      h.addInt(robot.parts.size);
      for (const part of robot.parts.values()) {
        h.addString(part.id);
        h.addF64(part.health);
        h.addString((part.cut ?? []).join(''));
        h.addF64(part.aim ?? 0);
        // Servo: a servo's aim speed. A rotator never run as a servo adds nothing.
        if (part.aimRate !== undefined) h.addF64(part.aimRate);
        // How burnt out a fuse is. A part frying never reached adds nothing.
        if (part.burnt !== undefined) h.addF64(part.burnt);
        // A sensor's power last tick decides what its scripts see next (M8). Other parts add nothing.
        if (part.sensing !== undefined) h.addInt(part.sensing ? 1 : 0);
        // Conditions (`damage/status.ts`): limp's sputter, an ion hit. A part never in one adds nothing.
        if (part.status !== undefined) hashStatus(h, part.status);
        // Whether a part that needs arming is armed (M10). Other parts add nothing.
        if (part.armed !== undefined) h.addInt(part.armed ? 2 : 3);
        // A fabricator's grip, build, and count (M12). Other parts add nothing.
        if (part.def.fabricate !== undefined) {
          h.addInt(part.holding === true ? 1 : 0);
          h.addF64(part.progress ?? 0);
          h.addInt(part.built ?? 0);
          h.addString(part.holds ?? '');
          // Held idle by `make` (2026-11-26): only when it is, so hashes from before it are unchanged.
          // Not while holding a copy: idle or not means nothing then (`building` reads 0 either way), and `paused` is not
          // recomputed until the copy goes (review 2026-11-27).
          if (part.paused === true && part.holding !== true) h.addString('paused');
        }
        // A loose copy's part (M12). Other parts add nothing.
        if (part.loose === true) h.addString('loose');
        // Combine: a dock part's state and a docked guest's core. Other parts add nothing.
        if (part.dock !== undefined) {
          h.addString('dock');
          h.addInt(part.dock.docked);
          h.addInt(part.dock.pulling);
          h.addF64(part.dock.grant);
          h.addF64(part.dock.rest);
        }
        if (part.guestOf !== undefined) {
          h.addString('guestOf');
          h.addString(part.guestOf.name);
          h.addString(part.guestOf.scope);
          h.addInt(part.guestOf.team);
          if (part.guestOf.remote) h.addString('remote');
          if (part.guestOf.limbsPass) h.addString('limbsPass');
        }
        // A gun's cooldown (M13). Other parts add nothing.
        if (part.def.gun !== undefined) h.addInt(part.cooldown ?? 0);
        // A laser's grant this tick and what it burned last (M14). Other parts add nothing.
        if (part.def.laser !== undefined) {
          h.addF64(part.beam ?? 0);
          h.addString(part.burning ?? '');
        }
        // Heat (world rule): a warming part's heat, once the rule has set it. Other parts add nothing.
        if (part.temp !== undefined && part.def.heat !== undefined) h.addF64(part.temp);
        // A reactor's heat, load, and push. Other parts add nothing.
        if (part.def.reactor !== undefined) {
          h.addF64(part.heat ?? 0);
          h.addF64(part.load ?? 0);
          h.addF64(this.channels.get(robot.id)?.get(part.id)?.get('push') ?? 0);
        }
        // A charged gun's charge (M15). Other parts add nothing.
        if (part.def.cannon !== undefined) {
          h.addInt(part.wind?.phase ?? 0);
          h.addF64(part.wind?.level ?? 0);
          h.addF64(part.wind?.paid ?? 0);
          h.addInt(part.wind?.timer ?? 0);
          h.addInt(part.wind?.act ?? 0);
        }
        // A decoy's burn left and the robot it stands in for (M11). Other parts add nothing.
        if (part.def.decoy !== undefined) {
          h.addInt(part.burn ?? -1);
          h.addInt(part.decoyOf ?? 0);
        }
        // Batch: a jammer pod's ticks left, and where its bubble is while it jams. Other parts add nothing.
        if (part.def.jammer !== undefined) {
          h.addInt(part.burn ?? -1);
          if ((part.burn ?? 0) > 0 && robot.groups[part.group]) {
            const pose = this.poseOf(robot, part.id);
            h.addF64(pose.x);
            h.addF64(pose.y);
          }
        }
        // Messages waiting for a core (M8) shape what its scripts do.
        for (const m of part.inbox ?? []) {
          h.addString(m.from);
          h.addInt(m.tick);
          h.addString(m.data);
          // Remote (2026-12-21): a radio message's sender robot. A message from an attached core adds nothing more.
          if (m.robot !== undefined) h.addInt(m.robot);
        }
      }
      if (this.controllers.has(robot.id)) continue;
      for (const [id, chans] of this.channels.get(robot.id) ?? []) {
        h.addString(id);
        for (const [name, v] of chans) {
          // Servo: an input with no value (a rotator's unset `target`, NaN) adds nothing, so wrecks hash as before it.
          if (v !== v) continue;
          h.addString(name);
          h.addF64(v);
        }
      }
    }
    h.addInt(this.queuedBlasts.length);
    for (const b of this.queuedBlasts) {
      h.addInt(b.robot);
      h.addF64(b.x);
      h.addF64(b.y);
      for (const v of [b.spec.radius, b.spec.damage, b.spec.pushRadius, b.spec.push, b.spec.lift]) h.addF64(v);
    }
    // Kicks (a body rebuilt in the damage phase gets its kick on the next tick) and pushes waiting for the next step.
    const kicks = this.physics.waitingKicks();
    h.addInt(kicks.size);
    for (const [body, k] of kicks) {
      h.addInt(body);
      h.addF64(k.vx);
      h.addF64(k.vy);
      h.addF64(k.w);
    }
    h.addInt(this.pendingPushes.length);
    for (const p of this.pendingPushes) {
      h.addString(p.part.id);
      h.addF64(p.jx);
      h.addF64(p.jy);
      if (p.quiet) h.addInt(1);
      if (p.release) h.addInt(2);
    }
    // Batch: bays waiting on loose pieces, bays watching a copy leave, and the parts of copies that never got out. None
    // adds nothing, so worlds without a blocked bay or a copy still in its bay hash as before.
    for (const robot of this.robots) {
      for (const part of robot.parts.values()) {
        const since = this.clearing.get(part);
        if (since !== undefined) {
          h.addString('clearing');
          h.addString(part.id);
          h.addInt(since);
        }
        const out = this.leaving.get(part);
        if (out) {
          h.addString('leaving');
          h.addString(part.id);
          h.addInt(out.since);
        }
        if (this.stuckCopies.has(part)) {
          h.addString('stuck');
          h.addString(part.id);
        }
      }
    }
    // Batch: how long each broken-off piece has rested decides when it fades. None adds nothing.
    if (this.debrisRest.size > 0) {
      h.addString('debris');
      for (const [id, n] of this.debrisRest) {
        h.addInt(id);
        h.addInt(n);
      }
    }
    // Shells in flight (M13). None adds nothing, so worlds without guns hash as before.
    if (this.shells.length > 0) {
      h.addString('shells');
      h.addInt(this.shells.length);
      for (const sh of this.shells) {
        for (const v of [sh.x, sh.y, sh.vx, sh.vy, sh.damage, sh.push]) h.addF64(v);
        h.addInt(sh.robot);
        h.addString(sh.gun);
        h.addInt(sh.left);
        // An ion shell's burst and a gun's own gravity. Other shells add nothing.
        if (sh.fall !== undefined) h.addF64(sh.fall);
        if (sh.ion !== undefined) {
          h.addString('ion');
          h.addF64(sh.ion.radius);
          h.addInt(sh.ion.ticks);
        }
      }
    }
    // Bolts in flight (M15). None adds nothing, so worlds without charged guns hash as before.
    if (this.bolts.length > 0) {
      h.addString('bolts');
      h.addInt(this.bolts.length);
      for (const b of this.bolts) {
        for (const v of [b.x, b.y, b.vx, b.vy, b.damage, b.left, b.push, b.width]) h.addF64(v);
        h.addInt(b.robot);
        h.addString(b.gun);
        h.addInt(b.ticks);
        h.addInt(b.dead);
      }
    }
    // Smoke clouds (Batch). None adds nothing, so worlds without smoke hash as before.
    if (this.clouds.length > 0) {
      h.addString('smoke');
      h.addInt(this.clouds.length);
      for (const c of this.clouds) {
        for (const v of [c.x, c.y, c.radius]) h.addF64(v);
        h.addInt(c.left);
        h.addInt(c.total);
      }
    }
    // The sandbox rule turning smoke and jammers off. Off adds nothing, so worlds without it hash as before.
    if (this.noSmokeJam) h.addString('noSmokeOrJam');
    if (this.limpRule) h.addString('limp');
    // World rule Heat. Off adds nothing, so worlds without it hash as before.
    if (this.heatOn) h.addString('heat');
    // Stress: the rule and every seam's fatigue. Off adds nothing, so worlds without it hash as before.
    if (this.structureOn) {
      h.addString('structure');
      for (const robot of this.robots) {
        for (const part of robot.parts.values()) {
          if (!part.strain || part.strain.size === 0) continue;
          h.addString(part.id);
          for (const [other, v] of part.strain) {
            h.addString(other);
            h.addF64(v);
          }
        }
      }
    }
    // Grapple ropes. None out adds nothing, so worlds without ropes hash as before.
    this.grapples.hashInto(h, this.gh());
    // Parachutes and balloons (air). None adds nothing, so worlds without them hash as before.
    this.canopies.hashInto(h);
    // Repair tanks and jobs. A robot that never got an order through adds nothing, so worlds without repair hash as before.
    hashRepairs(h, this.robots, this.tickCount, this.dt);
    // Held keys and toggles shape the future, so they are state too.
    for (const [id, c] of this.controllers) {
      const st = c.state();
      h.addInt(id);
      h.addInt(st.held.length);
      for (const k of st.held) h.addString(k);
      h.addInt(st.toggles.length);
      for (const t of st.toggles) h.addInt(t);
    }
    return StateHasher.hex(h.digest());
  }

  dispose(): void {
    for (const r of this.runners.values()) r.dispose();
    this.physics.free();
  }
}

/** The frozen channel values of the robot's own parts, copied out of a parent's (latching, `04`). */
function latchedFor(values: ReadonlyMap<string, ReadonlyMap<string, number>>, robot: Robot): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const [id, part] of robot.parts) {
    const v = values.get(id);
    // A loose part keeps nothing: it was sealed, so nothing it was set to ever ran.
    if (v && part.loose !== true) out.set(id, new Map(v));
  }
  return out;
}

/**
 * The bindings and scripts a robot's active core runs: the top-level ones, or for a core that woke in a piece that
 * broke off, its own entry in `cores` (M7; none when it has no entry). For the UI: the keys bar's script keys.
 */
export function activeControls(robot: Robot): { bindings: readonly Binding[]; scripts: readonly ScriptSpec[] } {
  if (!robot.woke) return { bindings: robot.blueprint.bindings, scripts: robot.blueprint.scripts };
  const own = coreControls(robot);
  return { bindings: own?.bindings ?? [], scripts: own?.scripts ?? [] };
}

/** Remote (2026-12-21, `04`, Remote control): whether the robot's active core is driven over radio, running no scripts. */
function isRemote(robot: Robot): boolean {
  if (robot.primaryCoreId === undefined) return false;
  return robot.woke ? coreControls(robot)?.remote === true : robot.blueprint.remote === true;
}

/**
 * The controls a woken core runs (M7): its entry in the blueprint's `cores`, if it has one. The robot's own primary
 * core (not woken) runs the top-level controls instead.
 */
function coreControls(robot: Robot): CoreControls | undefined {
  if (!robot.woke || robot.primaryCoreId === undefined) return undefined;
  return robot.blueprint.cores?.find((c) => c.core === robot.primaryCoreId);
}

/**
 * The part types and tags a robot's scripts read (`ScriptSpec.parts`): every list together, when each script of its
 * controls has one; undefined (every part) when any script lists none, or it has no scripts.
 */
function scriptParts(robot: Robot): Set<string> | undefined {
  const scripts = robot.woke && robot.primaryCoreId !== undefined ? coreControls(robot)?.scripts : robot.blueprint.scripts;
  if (scripts === undefined || scripts.length === 0) return undefined;
  const out = new Set<string>();
  for (const s of scripts) {
    if (s.parts === undefined) return undefined;
    for (const name of s.parts) out.add(name);
  }
  return out;
}

/** Whether a script that lists `names` sees the part: its type or one of its tags (as the script sees them) is listed. */
function listedPart(names: ReadonlySet<string>, p: PartInstance, scope: string | undefined): boolean {
  if (names.has(p.def.id)) return true;
  for (const t of scopedView({ id: p.id, part: p.def.id, tags: p.tags }, scope).tags) if (names.has(t)) return true;
  return false;
}

/**
 * The controlled chunk is the one holding the primary core; tags resolve inside it only (`04`). A core that woke in a
 * piece that broke off runs its own controls from `cores` (a placed missile's, seen through its scope), plus auto
 * controls for the piece's parts; without an entry, auto controls only.
 */
function controllerFor(robot: Robot, registry: PartRegistry): Controller | undefined {
  const coreId = robot.primaryCoreId;
  if (coreId === undefined) return undefined;
  const chunk = robot.chunks.find((c) => c.partIds.includes(coreId));
  if (!chunk) return undefined;
  const own = coreControls(robot);
  const parts: ControlledPart[] = [];
  for (const id of chunk.partIds) {
    const p = robot.parts.get(id);
    // A part without inputs has no slot, so no binding or script write can reach it: the controller never needs it.
    if (!p || p.def.inputs.length === 0) continue;
    const view = scopedView({ id, part: p.def.id, tags: p.tags }, own?.scope);
    parts.push({ id, part: view.part, tags: view.tags, inputs: p.def.inputs });
  }
  if (!robot.woke) return new Controller(allBindings(robot.blueprint, registry), parts);
  const pieceBp: Blueprint = { ...robot.blueprint, parts: robot.blueprint.parts.filter((p) => robot.parts.has(p.id)) };
  if (!own) return new Controller(autoBindings(pieceBp, registry), parts);
  // The core's own switch decides, not the robot it came from.
  const { autoControls: _parent, ...rest } = pieceBp;
  const auto = own.autoControls === false ? [] : autoBindings(rest, registry);
  return new Controller([...auto, ...own.bindings], parts);
}

/**
 * `energy` and `partOutput` as they were before M9, kept verbatim for the parity test's reference input
 * (`scriptInput`), so a mistake in the faster versions cannot hide on both sides of the comparison.
 */
/**
 * Where a part's middle is from its position, built unturned (`LayoutPart.center`): the middle of its cells at the size
 * it was placed. Undefined for a part whose middle is its position (every part of one cell).
 */
function partCenter(part: PartInstance): { x: number; y: number } | undefined {
  const cells = part.footprint ?? part.def.footprint;
  if (cells.length < 2) return undefined;
  const m = footprintMiddle(cells);
  return m.x === 0 && m.y === 0 ? undefined : m;
}

/**
 * The id of the joint part that carries a part, as scripts read it in `part.on` (M16, `script/frame.ts`): the joint
 * its body hangs from, and for that joint part itself the joint that carries what it is mounted on (so a chain of
 * joints is walked one step at a time). '' when no joint carries it: it is on the robot's main body, or its joint is
 * locked or lost its base. One rule for every joint part, whatever it is.
 */
/**
 * A def's outputs, 1 for each listed in `out` (a feed part's, made by walking them in order): undefined unless every
 * name differs and `out` is them in order, so an output is listed exactly when its name is the next one `out` holds.
 */
function shownOutputs(def: PartDef, out: readonly string[]): Uint8Array | undefined {
  const shown = new Uint8Array(def.outputs.length);
  const names = new Set<string>();
  let j = 0;
  for (let q = 0; q < def.outputs.length; q++) {
    const name = (def.outputs[q] as { name: string }).name;
    if (names.has(name)) return undefined;
    names.add(name);
    if (out[j] === name) {
      shown[q] = 1;
      j++;
    }
  }
  return j === out.length ? shown : undefined;
}

/** Contacts nearest first, ties by id (`lookAround`, `withRadio`). */
function byDistance(a: ScriptContact, b: ScriptContact): number {
  return a.distance - b.distance || a.id - b.id;
}

/**
 * `[...own, ...told]` sorted by `byDistance`, as a merge of the two: `own` is a sight's contacts, sorted so already, and
 * `told` is sorted here. Every id differs and no distance is NaN, so the order is a strict one and the sort's result is
 * the only one there is. Undefined when that does not hold (a NaN distance, or `own` out of order): sort the whole list.
 */
function mergeByDistance(own: readonly ScriptContact[], told: ScriptContact[]): ScriptContact[] | undefined {
  for (let i = 0; i < own.length; i++) {
    const c = own[i] as ScriptContact;
    if (c.distance !== c.distance) return undefined;
    if (i > 0 && !(byDistance(own[i - 1] as ScriptContact, c) < 0)) return undefined;
  }
  for (const c of told) if (c.distance !== c.distance) return undefined;
  if (told.length > 1) told.sort(byDistance);
  for (let j = 1; j < told.length; j++) if (!(byDistance(told[j - 1] as ScriptContact, told[j] as ScriptContact) < 0)) return undefined;
  const out: ScriptContact[] = [];
  let i = 0;
  let j = 0;
  while (i < own.length && j < told.length) {
    if (byDistance(told[j] as ScriptContact, own[i] as ScriptContact) < 0) out.push(told[j++] as ScriptContact);
    else out.push(own[i++] as ScriptContact);
  }
  while (i < own.length) out.push(own[i++] as ScriptContact);
  while (j < told.length) out.push(told[j++] as ScriptContact);
  return out;
}

/** Whether `names` are the keys of `map` in order (no map: no names). */
function keysAre(names: readonly string[], map: ReadonlyMap<string, number> | undefined): boolean {
  if (map === undefined) return names.length === 0;
  if (map.size !== names.length) return false;
  let i = 0;
  for (const k of map.keys()) if (k !== names[i++]) return false;
  return true;
}

function carriedBy(robot: Robot, part: PartInstance): string {
  const joint = robot.groups[part.group]?.joint;
  if (!joint) return '';
  if (joint.partId !== part.id) return joint.partId;
  return robot.groups[joint.parentGroup]?.joint?.partId ?? '';
}

function referenceChunkIndex(robot: Robot, partId: string): number {
  return Math.max(0, robot.chunks.findIndex((c) => c.partIds.includes(partId)));
}

function referenceEnergy(robot: Robot): { stored: number; capacity: number } {
  const core = robot.primaryCoreId;
  const chunk = core === undefined ? 0 : referenceChunkIndex(robot, core);
  return poolTotals(poolContainers(robot, chunk));
}

function referenceOutput(robot: Robot, part: PartInstance, partId: string, name: string, reads: OutputReads, unlimited: boolean): number | undefined {
  if (!part.def.outputs.some((o) => o.name === name)) return undefined;
  const own = part.def.behavior === undefined ? undefined : BEHAVIORS.get(part.def.behavior)?.output?.(part, name, reads);
  if (own !== undefined) return own;
  if (name === 'charge') return part.burnt === 1 ? 0 : part.stored !== undefined && part.def.resource ? (unlimited ? 1 : part.stored / part.def.resource.capacity) : undefined;
  if (name === 'energy' || name === 'energyCapacity') {
    const pool = poolTotals(poolContainers(robot, referenceChunkIndex(robot, partId)));
    return name === 'energy' && !unlimited ? pool.stored : pool.capacity;
  }
  if (name === 'armed' && part.armed !== undefined) return part.armed ? 1 : 0;
  if (name === 'burning' && part.def.decoy !== undefined) return (part.burn ?? 0) > 0 ? 1 : 0;
  if (name === 'jamming' && part.def.jammer !== undefined) return (part.burn ?? 0) > 0 ? 1 : 0;
  if (part.def.reactor !== undefined && (name === 'heat' || name === 'load')) return name === 'heat' ? (part.heat ?? 0) : (part.load ?? 0);
  const range = sightRange(part);
  if (range !== undefined) {
    if (name === 'sight') return part.sight?.distance ?? range;
    if (name === 'sightSide') return part.sight?.side ?? 0;
    if (name === 'sightId') return part.sight?.id ?? 0;
    if (name === 'aim') return part.sight?.aim ?? 0;
    if (name === 'heat' && part.def.heat !== undefined) return part.temp ?? 0;
  }
  // The reference has no ropes; a grapple with none reads 0 and 0, and is ready while it stands.
  if (part.def.grapple !== undefined && (name === 'hooked' || name === 'length')) return 0;
  if (part.def.grapple !== undefined && name === 'ready') return part.health > 0 ? 1 : 0;
  return undefined;
}

/** How far a part's sight looks: a gun's (M13), a laser's (M14), or a charged gun's (M15) range; undefined for parts with no sight. */
function sightRange(part: PartInstance): number | undefined {
  return part.def.gun?.range ?? part.def.laser?.range ?? part.def.cannon?.range;
}

/** A gun's outputs (M13): its sight after the last step; before it first looks, nothing seen within its range. */
function gunOutput(part: PartInstance, name: string): number | undefined {
  const range = sightRange(part) ?? 0;
  if (name === 'sight') return part.sight?.distance ?? range;
  if (name === 'sightSide') return part.sight?.side ?? SIGHT.nothing;
  if (name === 'sightId') return part.sight?.id ?? 0;
  if (name === 'aim') return part.sight?.aim ?? 0;
  // Heat (world rule): how hot it is, 0 to 1 (it slows past 0.5); 0 while the rule is off.
  if (name === 'heat' && part.def.heat !== undefined) return part.temp ?? 0;
  return undefined;
}

/** One output of one def as `World.outputOf` reads it (`World.outputReaders`). */
type OutputReader = (part: PartInstance, pool: () => { stored: number; capacity: number }, reads: OutputReads) => number | undefined;

/** `ScriptFeed.valsOf` before the first fill: no robot's channels are this. */
const NOT_READ = Symbol('not read');

/** Scanned lists longer than this get an index by name for `of` (`pick`): a small robot is quicker to walk. */
const SCAN_INDEX_FROM = 200;

/** The chunk of a part with no pool to draw on: one in a copy a bay holds (`sealedParts`). */
const NO_CHUNK = -1;

/** A part with a behavior, as `runBehaviors` keeps it: its chunk, its context, and its input channels this tick (`own`). */
/** What a part's context calls back into the world for: the world's own private steps. */
interface PartHooks {
  detach(robot: Robot, part: PartInstance, face: Face, impulse: number): void;
  job(robot: Robot, part: PartInstance): { seconds: number; joules: number } | undefined;
  finish(robot: Robot, part: PartInstance): void;
  release(robot: Robot, part: PartInstance): void;
  watch(robot: Robot, part: PartInstance): void;
  limp(part: PartInstance): number;
  sputter(robot: Robot, part: PartInstance): boolean;
}

/**
 * A part's `BehaviorContext` on a behavior list: its methods shared by every part (a big robot's list is rebuilt each
 * time it loses a part, and nine closures a part was most of that). `group`, `controlled` and `free` are set each tick
 * before the part plans (`runBehaviors`).
 */
class PartContext implements BehaviorContext {
  group: BodyGroup;
  controlled = false;
  free = false;
  /** What the part's behavior keeps on its context from tick to tick (a thruster's planned push). Derived, never hashed. */
  memo: unknown = undefined;
  readonly sealed: boolean;
  readonly physics: PhysicsWorld;
  readonly robot: Robot;
  readonly part: PartInstance;
  readonly dt: number;
  private readonly entry: BehaviorEntry;
  private readonly list: BehaviorList;
  private readonly hooks: PartHooks;
  constructor(physics: PhysicsWorld, robot: Robot, part: PartInstance, dt: number, entry: BehaviorEntry, list: BehaviorList, hooks: PartHooks) {
    this.physics = physics;
    this.robot = robot;
    this.part = part;
    this.dt = dt;
    this.entry = entry;
    this.list = list;
    this.hooks = hooks;
    this.group = robot.groups[part.group] as BodyGroup;
    this.sealed = entry.chunk === NO_CHUNK;
  }
  value(channel: string): number {
    const e = this.entry;
    const names = e.names;
    if (names !== undefined) {
      // The keys of `own` in order, and the slots that hold their values (`readOwn`): what `own.get` would give.
      for (let i = 0; i < names.length; i++) if (names[i] === channel) return (e.slots as readonly { readonly value: number }[])[i]?.value as number;
      return this.part.def.inputs.find((c) => c.name === channel)?.default ?? 0;
    }
    return e.own?.get(channel) ?? this.part.def.inputs.find((c) => c.name === channel)?.default ?? 0;
  }
  config(key: string): number {
    return this.part.def.behaviorConfig?.[key] ?? 0;
  }
  detach(face: Face, impulse: number): void {
    this.hooks.detach(this.robot, this.part, face, impulse);
  }
  giveBack(joules: number): void {
    if (!(joules > 0)) return;
    const back = (this.list.back ??= new Map());
    back.set(this.entry.chunk, (back.get(this.entry.chunk) ?? 0) + joules);
  }
  job(): { seconds: number; joules: number } | undefined {
    return this.hooks.job(this.robot, this.part);
  }
  finish(): void {
    this.hooks.finish(this.robot, this.part);
  }
  release(): void {
    this.hooks.release(this.robot, this.part);
  }
  watch(): void {
    this.hooks.watch(this.robot, this.part);
  }
  limp(): number {
    return this.hooks.limp(this.part);
  }
  sputtering(): boolean {
    return this.hooks.sputter(this.robot, this.part);
  }
}

interface BehaviorEntry {
  part: PartInstance;
  behavior: Behavior;
  chunk: number;
  /** The part's body group: a part changes group only in a rebuild, which makes a new list. */
  group: number;
  own: ReadonlyMap<string, number> | undefined;
  /** While `own` is its controller's kept map (`readOwn`): its keys in order and the controller's slots for them. */
  names: readonly string[] | undefined;
  slots: readonly { readonly value: number }[] | undefined;
  ctx: BehaviorContext;
}

/**
 * Reads a behavior part's map of input values from the robot's channels (`own`), and when they are its controller's
 * kept output (`live`), the slots that hold the map's values, by its keys in order (`Controller.inputsOf`), so `value`
 * finds a channel without a lookup by name.
 */
function readOwn(e: BehaviorEntry, chans: ReadonlyMap<string, ReadonlyMap<string, number>> | undefined, live: Controller | undefined): void {
  const own = chans?.get(e.part.id);
  e.own = own;
  const slots = live !== undefined && own !== undefined ? live.inputsOf(e.part.id) : undefined;
  if (slots !== undefined && own !== undefined && slots.length === own.size) {
    e.names = [...own.keys()];
    e.slots = slots;
  } else {
    e.names = undefined;
    e.slots = undefined;
  }
}

/** A robot's behavior parts by phase, for the robot as it was made (`World.behaviorList`); `back` is this pass's energy poured back, by chunk. */
interface BehaviorList {
  version: number;
  chunks: Robot['chunks'];
  parts: Robot['parts'];
  size: number;
  early: BehaviorEntry[];
  late: BehaviorEntry[];
  back: Map<number, number> | undefined;
  /** The robot's channels the entries' `own` maps were read from (`runBehaviors`). */
  ownOf: unknown;
  /** Each chunk's energy parts in id order, found on first use (`energyParts`). */
  pools?: PartInstance[][];
  /** `runBehaviors`' scratch lists for one pass: the actions planned, their entries, and their requests. */
  actions?: PlannedAction[];
  acted?: BehaviorEntry[];
  requests?: number[];
  /** This tick, per chunk with live reactors (a sparse array): what they made and may make (`runReactors`). */
  power?: ReactorPower[] | undefined;
  /** This tick, on a robot with `power`: what each behavior pass asked for. */
  drew?: PlannedDraw[][] | undefined;
}

/** One chunk's reactors on one tick, in joules. Lives on the behavior list, so a rebuild mid-tick drops it. */
interface ReactorPower {
  /** What their rating makes. */
  rating: number;
  /** What they pour in before behaviors: `rating`, or more when pushed. */
  fill: number;
  /** The most they make this tick: `cap` times `rating`, or less when `push` holds them back. */
  limit: number;
  /** What fit in the pool. */
  filled: number;
  /** What they made on top for what the pool could not pay, over both behavior passes. */
  extra: number;
}

/** A part's request this tick, as far as who a reactor's heat cooks goes. */
interface PlannedDraw {
  part: PartInstance;
  chunk: number;
  request: number;
}

/** Each robot's part-to-chunk map, rebuilt when the robot is (its `version` changes). */
const chunkMaps = new WeakMap<Robot, { version: number; chunks: Robot['chunks']; of: Map<string, number> }>();

/** Index of the chunk holding the part (every part is in exactly one; 0 when none holds it). */
function chunkIndex(robot: Robot, partId: string): number {
  // One chunk (or none): every part is in chunk 0, and a part in none reads 0 too.
  if (robot.chunks.length <= 1) return 0;
  let m = chunkMaps.get(robot);
  if (!m || m.version !== robot.version || m.chunks !== robot.chunks) {
    const of = new Map<string, number>();
    robot.chunks.forEach((c, i) => {
      for (const id of c.partIds) if (!of.has(id)) of.set(id, i);
    });
    m = { version: robot.version, chunks: robot.chunks, of };
    chunkMaps.set(robot, m);
  }
  return m.of.get(partId) ?? 0;
}

/** A robot's sensor and radio parts in the chunk its core controls, in part order, kept until the robot is rebuilt. */
const eyes = new WeakMap<Robot, { version: number; coreId: string; chunks: Robot['chunks']; sensors: PartInstance[]; radios: PartInstance[] }>();

/** The parts of the core's chunk that are sensors and that are radios: found once per rebuild, not by walking every part each tick. */
function eyesOf(robot: Robot, coreId: string): { sensors: readonly PartInstance[]; radios: readonly PartInstance[] } {
  let e = eyes.get(robot);
  if (!e || e.version !== robot.version || e.coreId !== coreId || e.chunks !== robot.chunks) {
    const chunk = robot.chunks.find((c) => c.partIds.includes(coreId));
    const sensors: PartInstance[] = [];
    const radios: PartInstance[] = [];
    for (const id of chunk?.partIds ?? []) {
      const p = robot.parts.get(id);
      if (p?.def.sensor) sensors.push(p);
      if (p?.def.radio) radios.push(p);
    }
    e = { version: robot.version, coreId, chunks: robot.chunks, sensors, radios };
    eyes.set(robot, e);
  }
  return e;
}

/**
 * The chunk's energy parts found once and kept in `held` (a behavior list's, made again whenever the robot changes),
 * in id order, the order every pool sum and share is worked in (`pools.ts`).
 */
function energyParts(held: PartInstance[][], robot: Robot, chunk: number): readonly PartInstance[] {
  let parts = held[chunk];
  if (!parts) {
    parts = [];
    const { sealed } = partLists(robot);
    for (const id of robot.chunks[chunk]?.partIds ?? []) {
      const p = robot.parts.get(id);
      if (p?.def.resource?.kind === 'energy' && !sealed.has(id) && p.status?.ion === undefined) parts.push(p);
    }
    parts.sort(byPartId);
    held[chunk] = parts;
  }
  return parts;
}

function byPartId(a: PartInstance, b: PartInstance): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The burn a fuse can still take before it is burnt out: a whole part's health from new, whatever hits have left of it. */
function burnLeft(fuse: PartInstance): number {
  return (1 - (fuse.burnt ?? 0)) * fuse.def.health;
}

/** The energy containers of one chunk, as pool entries (copies; the caller writes `stored` back). */
function poolContainers(robot: Robot, chunk: number): Container[] {
  const out: Container[] = [];
  const { sealed } = partLists(robot);
  for (const id of robot.chunks[chunk]?.partIds ?? []) {
    const p = robot.parts.get(id);
    if (p?.stored !== undefined && p.def.resource?.kind === 'energy' && !sealed.has(id) && p.status?.ion === undefined) out.push({ id, stored: p.stored, capacity: p.def.resource.capacity });
  }
  return out;
}

/** The ids of the sensors that see the point through any jam, in sensor order (an empty list read only for its length). */
function seenBy(sensors: readonly SensorPose[], p: { x: number; y: number }, hid: number | undefined, terrain: readonly TerrainBox[], clouds: readonly SmokeCloud[], blocked?: (ax: number, ay: number, bx: number, by: number) => boolean): string[] {
  let by: string[] | undefined;
  for (const s of sensors) {
    if (!throughJam(s, p, hid) || !sees(s, p, terrain, clouds, blocked)) continue;
    if (by === undefined) by = [];
    by.push(s.id);
  }
  return by ?? NO_SEEN;
}
const NO_SEEN: string[] = [];

/**
 * Titans: whether a jam lets this sensor see the point. Unjammed both ways it does; a sensor in a bubble sees only
 * within its `jamNear`, and a point in a bubble (`hid`: that bubble's `near`) is seen only from that near.
 */
function throughJam(s: SensorPose, p: { x: number; y: number }, hid: number | undefined): boolean {
  if (s.jamNear === undefined && hid === undefined) return true;
  const d = hypot(p.x - s.x, p.y - s.y);
  return (s.jamNear === undefined || d <= s.jamNear) && (hid === undefined || d <= hid);
}

/** One of a def's `busy` channels (`markBusy`): the def's first input of that name, if it has one; else an output. */
interface BusyStep {
  name: string;
  input: PartDef['inputs'][number] | undefined;
}

const busyPlans = new WeakMap<PartDef, BusyStep[]>();

/**
 * For each of a busy part's steps on an input, the controller's slot that holds the value its map holds for that name
 * (`Controller.inputsOf`), when the robot's channels are that controller's kept output; undefined where the map is to
 * be read instead. A controller's per-part map keeps its keys in its slots' order, so a name's place among the keys is
 * its slot.
 */
function inputSlots(controller: Controller | undefined, chans: unknown, id: string, map: ReadonlyMap<string, number> | undefined, plan: readonly BusyStep[]): ({ readonly value: number } | undefined)[] {
  const out: ({ readonly value: number } | undefined)[] = [];
  const slots = map !== undefined && controller !== undefined && controller.keeps(chans) ? controller.inputsOf(id) : undefined;
  const names = slots !== undefined && slots.length === map?.size ? [...map.keys()] : undefined;
  for (const step of plan) {
    const at = step.input !== undefined && names !== undefined ? names.indexOf(step.name) : -1;
    out.push(at >= 0 ? slots?.[at] : undefined);
  }
  return out;
}

/** A def's busy channels in order, each with its input looked up once per def. */
function busyPlan(def: PartDef): BusyStep[] {
  let plan = busyPlans.get(def);
  if (!plan) {
    plan = (def.busy ?? []).map((name) => ({ name, input: def.inputs.find((i) => i.name === name) }));
    busyPlans.set(def, plan);
  }
  return plan;
}

/**
 * A terrain grid for rope ends (`grapple.ts`, `RopeGround`): an end that touched a chunk holds the solid cell it went
 * into (a little past the touch along its flight, else the solid cell nearest the touch), until that cell is dug.
 */
function ropeGround(terra: Terrain): RopeGround {
  const g = terra.grid;
  return {
    isChunk: (body) => terra.isChunk(body),
    cellAt: (x, y, dx, dy) => {
      for (const d of [0.05, 0.3, 0.6]) {
        const k = g.indexAt(x + dx * d, y + dy * d);
        if (k >= 0 && g.mat[k] !== 0) return k;
      }
      for (const [ox, oy] of [[0, -0.05], [0, 0.05], [-0.05, 0], [0.05, 0]] as const) {
        const k = g.indexAt(x + ox, y + oy);
        if (k >= 0 && g.mat[k] !== 0) return k;
      }
      return undefined;
    },
    solid: (k) => g.mat[k] !== 0,
    bodyOf: (k) => terra.bodyOfCell(k),
  };
}

/** A terrain grid as ground for canopy points: a solid cell, or under y 0 outside the grid (`canopy.ts`, `solid`). */
function groundAt(terra: Terrain): (x: number, y: number) => boolean {
  const g = terra.grid;
  return (x, y) => {
    const k = g.indexAt(x, y);
    return k >= 0 ? g.mat[k] !== 0 : y < 0;
  };
}
