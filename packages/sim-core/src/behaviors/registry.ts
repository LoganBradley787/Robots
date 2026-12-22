import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Face } from '../parts/types';
import type { BodyGroup, PartInstance, Robot } from '../world/Robot';
import { thrust } from './thrust';
import { wheel } from './wheel';
import { gyro } from './gyro';
import { decoupler } from './decoupler';
import { warhead } from './warhead';
import { charge } from './charge';
import { rotator } from './rotator';
import { sensor } from './sensor';
import { fabricate } from './fabricate';
import { fin } from './fin';
import { piston } from './piston';
import { laser } from './laser';
import { cannon } from './cannon';
import { dockPort } from './dock';
import { drill } from './drill';

export interface BehaviorContext {
  physics: PhysicsWorld;
  robot: Robot;
  part: PartInstance;
  group: BodyGroup;
  dt: number;
  /** The part's final value on an input channel this tick (the channel default when nothing writes it). */
  value(channel: string): number;
  /** A number from the def's behaviorConfig. Missing keys are caught by the part def tests, not at runtime. */
  config(key: string): number;
  /**
   * Stops the part attaching through `face` (after its rotation) and pushes the two sides apart with `impulse` N s
   * each along the face. The robot splits in the damage phase after the physics step (`03`).
   */
  detach(face: Face, impulse: number): void;
  /** M14: whether the robot has a core in charge. A wreck latches its values but nobody fires its weapons. */
  controlled: boolean;
  /** M15: Unlimited energy is on: every request is granted and nothing is taken from the pool. */
  free: boolean;
  /** The part is in a copy a bay holds (`sealedParts`): nothing it asks for is granted. A joint holds what it carries for nothing, and goes nowhere. */
  sealed: boolean;
  /** M15: pours `joules` back into the part's chunk (a charged gun draining). What does not fit is lost. */
  giveBack(joules: number): void;
  /** M12, fabricators: what the part's recipe costs (seconds of build, joules), or undefined when it makes nothing. */
  job(): { seconds: number; joules: number } | undefined;
  /** M12: the build is done; the world adds the copy to the robot if the hollow is clear, else it tries next tick. */
  finish(): void;
  /** M12: lets go of the copy the part holds, pushing it out along the part's `acts`. */
  release(): void;
  /** Batch: checks on the copy the part last let go: one that is still in its hollow after the def's `clearAfter` is given up on. */
  watch(): void;
  /**
   * Limp rule: the part's output factor (1 whole or with the rule off, down to its def's `limp.floor` at 0 health).
   * Behaviors multiply what they do by it; they ask for the same energy. Optional so a test's context may leave it out.
   */
  limp?(): number;
  /** Limp rule: the part is cut out this tick (a sputtering thruster): it still draws, but does nothing. */
  sputtering?(): boolean;
}

export interface Behavior {
  /** behaviorConfig keys this behavior reads. A test checks every def that uses the behavior has them. */
  readonly config: readonly string[];
  /**
   * Changes the robot's structure (a decoupler): runs before every other behavior, and the robot is rebuilt right
   * after, before anything pushes. A missile lit on the tick its decoupler fires then pushes the missile, not the
   * turret it was sitting on.
   */
  readonly early?: boolean;
  /** Whether the def must have a joint (wheels) or `acts` (thrust). */
  readonly needsJoint?: boolean;
  readonly needsActs?: boolean;
  /**
   * Decides what the part will do this tick, before energy is granted (`05`, two phases). Returns undefined when it
   * does nothing. `load` (0 to 1) is how hard it works; the part requests `powerDraw * load * dt`.
   */
  plan(ctx: BehaviorContext): PlannedAction | undefined;
  /** An output channel this behavior reports (a decoupler's `armed`), or undefined for one it does not. */
  output?(part: PartInstance, name: string, reads: OutputReads): number | undefined;
}

/** What an output may read of the robot it is on (a wheel's spin). Only reads: an output never changes the world. */
export interface OutputReads {
  robot: Robot;
  /** A body group's angular velocity, radians a second counterclockwise, after the last physics step (0 for no such group). */
  spin(group: number): number;
}

export interface PlannedAction {
  load: number;
  /** Acts with `grant` (0 to 1) of the energy it asked for: a brownout scales the output down. */
  run(grant: number): void;
}

/** Behaviors by the def's `behavior` id. Defs name their behavior; the engine never names a part. */
export const BEHAVIORS: ReadonlyMap<string, Behavior> = new Map<string, Behavior>([
  ['wheel', wheel],
  ['thrust', thrust],
  ['gyro', gyro],
  ['decoupler', decoupler],
  ['warhead', warhead],
  ['rotator', rotator],
  ['sensor', sensor],
  ['fabricate', fabricate],
  ['fin', fin],
  ['charge', charge],
  ['piston', piston],
  ['laser', laser],
  ['cannon', cannon],
  ['dockPort', dockPort],
  ['drill', drill],
]);
