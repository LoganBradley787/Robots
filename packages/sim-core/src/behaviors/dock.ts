import { rotateFace } from '../parts/faces';
import type { Face, PartDef } from '../parts/types';
import type { PartInstance } from '../world/Robot';
import type { Behavior } from './registry';

/**
 * Combine (dock parts): a socket pulls a latched plug of another robot in with magnets and welds that robot on as
 * part of its own (`world/dock.ts`). These are the parts' own halves: what a socket asks of the pool while it pulls,
 * its release, and what both report. The world's dock pass writes each part's `dock` state once a tick.
 */

/** The socket's or plug's clamp face after its rotation (its `acts`, N at rotation 0). */
export function dockFace(part: PartInstance): Face | undefined {
  return part.def.acts === undefined ? undefined : rotateFace(part.def.acts, part.rot);
}

/** Which half of a dock the def is, by its behavior: the data names it, the engine never names a part. */
export function dockRole(def: PartDef): 'socket' | 'plug' | undefined {
  return def.behavior === 'dockSocket' ? 'socket' : def.behavior === 'dockPlug' ? 'plug' : undefined;
}

export const dockSocket: Behavior = {
  config: ['key', 'reach', 'pull', 'align', 'snapMeters', 'snapDegrees', 'snapSpeed', 'separation'],
  early: true,
  needsActs: true,
  plan(ctx) {
    const part = ctx.part;
    const face = dockFace(part);
    // Release: lets the guest go through the clamp face, the way a decoupler lets a piece go.
    if (ctx.value('release') > 0.5 && part.dock?.docked === 1 && face !== undefined && !(part.cut ?? []).includes(face)) {
      return { load: 0, run: () => ctx.detach(face, ctx.config('separation')) };
    }
    // Magnets: paid while it pulled last tick and still latches. The dock pass scales the pull by the grant.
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
    if (name === 'docked') return part.dock?.docked ?? 0;
    if (name === 'pulling') return part.dock?.pulling ?? 0;
    if (name === 'guestMass') return part.dock?.guestMass ?? 0;
    return undefined;
  },
};

export const dockPlug: Behavior = {
  config: ['key', 'seek'],
  needsActs: true,
  plan() {
    return undefined;
  },
  output(part, name) {
    if (name === 'docked') return part.dock?.docked ?? 0;
    if (name === 'open') return part.dock?.open ?? 0;
    if (name === 'range') return part.dock?.range ?? part.def.behaviorConfig?.seek ?? 300;
    if (name === 'bearing') return part.dock?.bearing ?? 0;
    return undefined;
  },
};
