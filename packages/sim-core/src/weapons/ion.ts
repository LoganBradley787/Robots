import type { PartDef } from '../parts/types';
import type { PartInstance } from '../world/Robot';
import { statusOf } from '../damage/status';

/**
 * Ion (an ion gun's shells, `GunSpec.ion`). A shell lands (on a part or the ground) and every electric part whose cells
 * reach within the burst's radius goes dead for a while: `status.ion` holds the tick it comes back. A dead part makes,
 * holds, gives and uses no energy: its behavior runs with no grant and asks the pool for nothing, a dead battery is out
 * of its pool (its charge waits in it), a dead reactor or solar panel makes nothing, a dead gun does not fire, a dead
 * core's scripts sit out and its robot's controls rest at their defaults. Nothing is hurt. A new hit sets the time
 * again from that tick (no immunity). Nothing here names a part type: what is electric is worked out from the def (`isElectric`).
 */

/** Whether an ion burst reaches this kind of part: its def's `electric`, else it draws, holds, makes or fires power. */
export function isElectric(def: PartDef): boolean {
  if (def.electric !== undefined) return def.electric;
  return def.powerDraw > 0 || def.resource?.kind === 'energy' || def.reactor !== undefined || def.solar !== undefined || def.gun !== undefined;
}

/** Whether the part is dead from an ion burst now (the world clears the mark when it runs out). */
export function ionDead(part: PartInstance): boolean {
  return part.status?.ion !== undefined;
}

/** Marks a part dead from a burst until `until`. Returns whether it was not already (the world lists it to clear later). */
export function ionize(part: PartInstance, until: number): boolean {
  const had = part.status?.ion !== undefined;
  const st = statusOf(part);
  st.ion = Math.max(st.ion ?? 0, until);
  return !had;
}

/**
 * Ends what has run out at `tick`. Returns whether the part is still dead. A status left with nothing in it is taken
 * off the part, so it hashes as one never hit.
 */
export function ionExpire(part: PartInstance, tick: number): boolean {
  const st = part.status;
  if (!st) return false;
  if (st.ion !== undefined && st.ion <= tick) st.ion = undefined;
  const live = st.ion !== undefined;
  if (!live && st.sputter === undefined) part.status = undefined;
  return live;
}
