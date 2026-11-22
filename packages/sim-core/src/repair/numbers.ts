import { partMass } from '../parts/footprint';
import type { FootprintCell, PartDef } from '../parts/types';
import type { PartInstance } from '../world/Robot';

/**
 * Repair paid in parts: every number to play with, and the prices made from them. A robot's script scraps parts of its
 * own robot into a tank and builds or heals other parts with what it holds (`repair.ts`).
 */

/**
 * What a scrap gives back, of the part's value. 1 since 2026-11-05 (0.8 before): juice is the one thing a robot never
 * gets more of, and it goes down only when a part takes damage (Logan). A part sold at full health builds the same part
 * at full health somewhere else; one sold at half health, only one at half health.
 */
export const SCRAP_RETURN = 1;
/** The share of a part's worth that creating it costs. Healing it from nothing to full costs the rest. */
export const CREATE_SHARE = 0.5;
/** A job's seconds, as times the part's `build` seconds. 3 until 2026-11-02: Logan wanted it near instant, to see how robots behave. */
export const TIME_SCALE = 0.03;
/** A scrap's seconds, as times the seconds to build the part. */
export const SCRAP_TIME = 0.5;
/*
 * A robot may run any number of jobs at once, and each lands the tick it is done (Logan, 2026-11-18). Until then a
 * robot ran one job, and one more for each 100 parts it had left, and with more than one, what finished waited for
 * the half second so jobs shared one rebuild (`LAND_EVERY`, 30 ticks). With jobs near instant those were all the
 * waiting: a wing grew a plate at a time, and a sold brick vanished in one tick. Rebuilding every tick costs a titan
 * about 2 percent of its run (Anvil-rw against Anvil-r, 300 s).
 */
/**
 * Seconds after a part was last in use (any of its def's `busy` channels not 0) before it can be healed (Logan,
 * 2026-11-22): a robot cannot keep its guns whole while they fire. A part with no `busy` list can always be healed.
 */
export const BUSY_SECONDS = 1;

/**
 * Ticks until a part can be healed on tick `tick`: 0 when it can. A part in use on tick B is healable again from tick
 * B + 1 + `BUSY_SECONDS` in ticks, a full second after the end of its last busy tick.
 */
export function busyTicks(part: PartInstance, tick: number, dt: number): number {
  if (part.lastBusy === undefined) return 0;
  return Math.max(0, part.lastBusy + 1 + Math.round(BUSY_SECONDS / dt) - tick);
}

/** A created part's health, of its full health: a whole part that dies to anything. */
export const START_HEALTH = 0.01;
/** Seconds per kg for a part with no `build`: what a stock fabricator bay takes (`fabbay.json`). */
export const SECONDS_PER_KG = 0.6;

/** A part's worth: its def's `juice`, else its mass in kg. */
export function worth(def: PartDef, cells?: readonly FootprintCell[]): number {
  return def.juice ?? partMass(def, cells ?? def.footprint);
}

/**
 * What a part is worth as it is now: its worth, but a lit flare or jammer pod only for the share of its burn it has left.
 * It is used up as it burns, and it was not before 2026-11-10: a pod sold the tick before it burned out gave back its
 * whole worth, so a king could light every pod, sell each at the end and have jammed for free (Shatter-rw, Logan).
 */
export function worthNow(part: PartInstance, dt: number): number {
  const juice = worth(part.def, part.footprint);
  if (part.burn === undefined) return juice;
  const seconds = part.def.decoy?.burn ?? part.def.jammer?.seconds;
  if (seconds === undefined) return juice;
  const ticks = Math.max(1, Math.round(seconds / dt));
  return juice * Math.max(0, Math.min(1, part.burn / ticks));
}

/**
 * What creating a part costs: the price of a part at `START_HEALTH`, the health it comes out at (50.5 percent of its
 * worth). It was `CREATE_SHARE` alone until 2026-11-05, which handed out that 1 percent of health free: with scrapping at
 * full price, a part made and sold again would have made juice from nothing.
 */
export function createCost(juice: number): number {
  return juice * (CREATE_SHARE + (1 - CREATE_SHARE) * START_HEALTH);
}

/** What healing a part by `gained`, a share of its full health, costs. */
export function healCost(juice: number, gained: number): number {
  return (1 - CREATE_SHARE) * juice * gained;
}

/** What scrapping a part at health share `health` gives back. */
export function scrapGives(juice: number, health: number): number {
  return SCRAP_RETURN * juice * (CREATE_SHARE + (1 - CREATE_SHARE) * health);
}

/** Seconds to create a part, and to heal it from nothing to full. */
export function jobSeconds(def: PartDef, cells?: readonly FootprintCell[]): number {
  return (def.build ?? SECONDS_PER_KG * partMass(def, cells ?? def.footprint)) * TIME_SCALE;
}
