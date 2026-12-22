import type { PartDef } from '../parts/types';
import type { PartInstance } from '../world/Robot';
import { statusOf } from '../damage/status';

/**
 * Ion (an ion gun's shells, `GunSpec.ion`). A shell lands (on a part or the ground) and every electric part whose cells
 * reach within the burst's radius goes dead for a while: `status.ion` holds the tick it comes back. A dead part makes,
 * holds, gives and uses no energy: its behavior runs with no grant and asks the pool for nothing, a dead battery is out
 * of its pool (its charge waits in it), a dead reactor or solar panel makes nothing, a dead gun does not fire, a dead
 * core's scripts sit out and its robot's controls rest at their defaults. Nothing is hurt. A new hit sets the time
 * again from that tick (no immunity). A surge shot holds the same parts at full instead (`status.surge`): every input
 * at its max. Nothing here names a part type: what is electric is worked out from the def (`isElectric`).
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

/** Whether the part is held at full by a surge now. */
export function surged(part: PartInstance): boolean {
  return part.status?.surge !== undefined;
}

/**
 * Marks a part hit by a burst until `until`, as a cut (`ion`) or a surge. A cut ends a surge and a surge a cut: the
 * last hit wins. Returns whether the part was in neither before (the world lists it to clear later).
 */
export function ionize(part: PartInstance, until: number, surge: boolean): boolean {
  const had = part.status?.ion !== undefined || part.status?.surge !== undefined;
  const st = statusOf(part);
  if (surge) {
    st.surge = Math.max(st.surge ?? 0, until);
    st.ion = undefined;
  } else {
    st.ion = Math.max(st.ion ?? 0, until);
    st.surge = undefined;
  }
  return !had;
}

/**
 * Ends what has run out at `tick`. Returns whether the part is still dead or surged. A status left with nothing in it
 * is taken off the part, so it hashes as one never hit.
 */
export function ionExpire(part: PartInstance, tick: number): boolean {
  const st = part.status;
  if (!st) return false;
  if (st.ion !== undefined && st.ion <= tick) st.ion = undefined;
  if (st.surge !== undefined && st.surge <= tick) st.surge = undefined;
  const live = st.ion !== undefined || st.surge !== undefined;
  if (!live && st.sputter === undefined) part.status = undefined;
  return live;
}

/**
 * Faraday rule: whether a shield cell (middle at `s`) stands between the burst at `h` and the cell at `c`: its middle
 * within half a cell of the straight line between them, past the burst and at least 0.3 m short of the cell.
 */
export function shields(h: { x: number; y: number }, c: { x: number; y: number }, s: { x: number; y: number }): boolean {
  const dx = c.x - h.x;
  const dy = c.y - h.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return false;
  const len = Math.sqrt(len2);
  const t = ((s.x - h.x) * dx + (s.y - h.y) * dy) / len;
  if (t < -0.5 || t > len - 0.3) return false;
  const perp = Math.abs((s.x - h.x) * dy - (s.y - h.y) * dx) / len;
  return perp < 0.5;
}
