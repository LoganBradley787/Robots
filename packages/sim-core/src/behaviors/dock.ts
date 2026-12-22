import { rotateFace } from '../parts/faces';
import type { Face, PartDef } from '../parts/types';
import type { PartInstance } from '../world/Robot';
import type { Behavior } from './registry';

/**
 * Combine: the dock port. One flat 1x1 part; any port fits any other port. Two latched ports on different robots pull
 * each other in with magnets and weld the robots into one (`world/dock.ts`). This is the port's own half: what it asks
 * of the pool while it pulls, its release, and what it reports. The world's dock pass writes `part.dock` once a tick.
 */

/** The port's clamp face after its rotation (its `acts`, N at rotation 0). */
export function dockFace(part: PartInstance): Face | undefined {
  return part.def.acts === undefined ? undefined : rotateFace(part.def.acts, part.rot);
}

/** Whether the def is a dock port, by its behavior: the data names it, the engine never names a part. */
export function isPort(def: PartDef): boolean {
  return def.behavior === 'dockPort';
}

export const dockPort: Behavior = {
  config: ['reach', 'pull', 'align', 'snapMeters', 'snapDegrees', 'snapSpeed', 'separation', 'seek', 'rest'],
  early: true,
  needsActs: true,
  plan(ctx) {
    const part = ctx.part;
    const face = dockFace(part);
    // Release: lets the other robot go through the clamp face, the way a decoupler lets a piece go.
    if (ctx.value('release') > 0.5 && part.dock?.docked === 1 && face !== undefined && !(part.cut ?? []).includes(face)) {
      return { load: 0, run: () => ctx.detach(face, ctx.config('separation')) };
    }
    // Magnets: paid while it pulled last tick and still latches. The dock pass scales its half of the pull by the grant.
    if (ctx.value('latch') > 0.5 && part.dock?.pulling === 1) {
      return {
        load: 1,
        run: (grant) => {
          if (part.dock) part.dock.grant = grant;
        },
      };
    }
    if (part.dock) part.dock.grant = 1;
    return undefined;
  },
  output(part, name) {
    const st = part.dock;
    if (name === 'docked') return st?.docked ?? 0;
    if (name === 'pulling') return st?.pulling ?? 0;
    if (name === 'open') return st?.open ?? 0;
    if (name === 'range') return st?.range ?? part.def.behaviorConfig?.seek ?? 300;
    if (name === 'bearing') return st?.bearing ?? 0;
    if (name === 'facing') return st?.facing ?? 0;
    if (name === 'resting') return st?.rest ?? 0;
    return undefined;
  },
};
