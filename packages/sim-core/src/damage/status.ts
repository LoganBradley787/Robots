import type { StateHasher } from '../replay/StateHasher';
import type { PartInstance } from '../world/Robot';

/**
 * A part's conditions: one generic slot on the part (`PartInstance.status`), for every mechanic that puts a part in a
 * state for a while. Ticks are absolute world ticks ("until tick N"), never seconds, so the hash is exact. Undefined
 * fields mean "not in that state". A world where nothing ever sets one never makes the slot, so old hashes hold.
 *
 * Limp (`damage/limp.ts`): `sputter`. Ion (`weapons/ion.ts`): `ion`, `surge`. A later mechanic adds its own field here
 * and a line in `hashStatus`; nothing else in the engine needs to know.
 */
export interface PartStatus {
  /** A sputtering part (limp rule): cut out until this tick. */
  sputter?: number;
  /** Ion: no power until this tick. It makes, stores, gives and uses nothing; it is not hurt. */
  ion?: number;
  /** Ion, surge mode: every input held at its max until this tick. */
  surge?: number;
}

/** The part's status, made on first use. */
export function statusOf(part: PartInstance): PartStatus {
  return (part.status ??= {});
}

/** Adds a part's status to the state hash. Called only for a part that has one. */
export function hashStatus(h: StateHasher, s: PartStatus): void {
  h.addString('status');
  h.addInt(s.sputter ?? -1);
  h.addInt(s.ion ?? -1);
  h.addInt(s.surge ?? -1);
}
