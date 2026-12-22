import type { PartInstance, Robot } from '../world/Robot';
import { noise } from '../rng/noise';
import { statusOf } from './status';

/**
 * Limping (world rule `limp`): a hurt part works worse. One rule for every part with a `limp` block in its def, read
 * by behaviors through their context (`BehaviorContext.limp`, `sputtering`) and by the world's own weapon and sensor
 * passes. Nothing here names a part type.
 */

/** Noise slots (`rng/noise.ts`, the last argument) the limp rolls use, apart from the gun spread's 0 and 1. */
const SLOT_SPUTTER = 20;
const SLOT_SPUTTER_LENGTH = 21;

/** Chance per tick at 0 health that a sputtering part cuts out, scaled by how far under its sputter line it is. */
export const SPUTTER_CHANCE = 0.06;
/** A cut out lasts this many ticks at least, and up to this many more. */
const SPUTTER_MIN = 2;
const SPUTTER_EXTRA = 5;

/** The part's health as a share of its max, 0 to 1. */
export function healthShare(part: PartInstance): number {
  const max = part.def.health;
  return max > 0 ? Math.max(0, Math.min(1, part.health / max)) : 1;
}

/** The part's output factor `k` (1 for a whole part or one with no `limp` block): floor + (1 - floor) * min(1, h / start). */
export function limpFactor(part: PartInstance): number {
  const spec = part.def.limp;
  if (spec === undefined) return 1;
  const h = healthShare(part);
  const start = spec.start ?? 1;
  if (h >= start) return 1;
  return spec.floor + (1 - spec.floor) * (h / start);
}

/**
 * Whether the part is cut out this tick (a sputtering thruster). Below its def's `sputter` share of health it rolls
 * each tick it asks, by the world's hash noise (same fight, same sputters), and once cut out stays out 2 to 6 ticks.
 */
export function sputtering(part: PartInstance, robot: Robot, seed: number, tick: number): boolean {
  const spec = part.def.limp;
  if (spec?.sputter === undefined) return false;
  const until = part.status?.sputter;
  if (until !== undefined && until > tick) return true;
  const h = healthShare(part);
  if (h >= spec.sputter) return false;
  const chance = SPUTTER_CHANCE * (1 - h / spec.sputter);
  if (noise(seed, tick, robot.id, part.id, SLOT_SPUTTER) >= chance) return false;
  statusOf(part).sputter = tick + SPUTTER_MIN + Math.floor(noise(seed, tick, robot.id, part.id, SLOT_SPUTTER_LENGTH) * (SPUTTER_EXTRA + 1));
  return true;
}

/** A gun's spread in degrees for its health: its own spread whole, growing toward `limp.spreadAt0` at 0 health. */
export function limpSpread(part: PartInstance, spread: number): number {
  const at0 = part.def.limp?.spreadAt0;
  if (at0 === undefined) return spread;
  // How far down the limp the part is, 0 (whole, or above its start) to 1 (at 0 health), whatever its floor.
  const start = part.def.limp?.start ?? 1;
  const down = 1 - Math.min(1, healthShare(part) / start);
  return down <= 0 ? spread : spread + (at0 - spread) * down;
}

/** Joules a container with `limp.leak` loses this tick: its leak share of capacity a second, scaled by damage. */
export function leakThisTick(part: PartInstance, dt: number): number {
  const leak = part.def.limp?.leak;
  const cap = part.def.resource?.capacity;
  if (leak === undefined || cap === undefined || part.stored === undefined || part.stored <= 0) return 0;
  const hurt = 1 - healthShare(part);
  if (hurt <= 0) return 0;
  return Math.min(part.stored, leak * cap * hurt * dt);
}

/** Each robot's parts with a `limp.leak`, kept while the robot is as it was. Derived, never hashed. */
const leakers = new WeakMap<Robot, { version: number; size: number; parts: Robot['parts']; list: PartInstance[] }>();

/** The robot's containers that may leak, in its part order. */
export function leakingParts(robot: Robot): readonly PartInstance[] {
  const had = leakers.get(robot);
  if (had && had.version === robot.version && had.size === robot.parts.size && had.parts === robot.parts) return had.list;
  const list: PartInstance[] = [];
  for (const p of robot.parts.values()) if (p.def.limp?.leak !== undefined && p.def.resource !== undefined) list.push(p);
  leakers.set(robot, { version: robot.version, size: robot.parts.size, parts: robot.parts, list });
  return list;
}
