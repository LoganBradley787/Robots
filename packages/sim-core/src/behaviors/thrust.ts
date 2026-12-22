import { faceDir, rotateFace } from '../parts/faces';
import type { Behavior, BehaviorContext, PlannedAction } from './registry';
import type { Face } from '../parts/types';
import { cos, sin } from '../math/fdlibm';

/**
 * Thrusters and propellers: throttle * maxForce along the direction the part acts (its `acts` face, rotated with
 * the part and its body), applied at the part's cell center as a force for the tick. Draws energy by throttle.
 *
 * Batch, swiveling thrusters: a def whose behaviorConfig has `swivel` (degrees, above 0) also reads a `swivel` input
 * (-1 to 1) and tilts the push that many degrees counterclockwise per unit (negative: clockwise). The push still
 * lands at the part's cell center, so a tilted push turns the robot as well as moving it. Without `swivel` in the
 * config nothing changes.
 */
export const thrust: Behavior = {
  config: ['maxForce'],
  needsActs: true,
  plan(ctx) {
    const t = ctx.value('throttle');
    const acts = ctx.part.def.acts;
    if (t === 0 || acts === undefined) return undefined;
    const push = pushOf(ctx, acts);
    push.load = t;
    return push;
  },
};

/**
 * A context that keeps what its behavior made for it from tick to tick (`PartContext.memo` in the world): a thruster's
 * push, made once for the context's part. A context without one (a test's) gets a new push every tick.
 */
type Keeping = BehaviorContext & { memo?: unknown };

/** The context's push: made the first time it plans, then only its load changes. */
function pushOf(ctx: Keeping, acts: Face): Push {
  const kept = ctx.memo;
  if (kept instanceof Push && kept.ctx === ctx && kept.acts === acts) return kept;
  const push = new Push(ctx, acts);
  if ('memo' in ctx) ctx.memo = push;
  return push;
}

/**
 * A planned push: an object of a class, not a closure, made once per context (a behavior pass runs every action it
 * planned before the next pass plans again, so one push per part is never planned twice at once). What depends only on
 * the part (its def's `maxForce` and `swivel`, the way it faces) is worked out when it is made.
 */
class Push implements PlannedAction {
  load = 0;
  readonly ctx: BehaviorContext;
  readonly acts: Face;
  private readonly maxForce: number;
  private readonly swivel: number;
  /** The part's `acts` face turned with the part, in its body's frame. */
  private readonly faceX: number;
  private readonly faceY: number;

  constructor(ctx: BehaviorContext, acts: Face) {
    this.ctx = ctx;
    this.acts = acts;
    this.maxForce = ctx.config('maxForce');
    this.swivel = ctx.config('swivel');
    const face = faceDir(rotateFace(acts, ctx.part.rot));
    this.faceX = face.x;
    this.faceY = face.y;
  }

  /** Pushes with `load * grant` of maxForce, as a force for this tick at the part's cell center, tilted by the swivel. */
  run(grant: number): void {
    const ctx = this.ctx;
    const t = this.load * grant;
    const tilt = swivelAngle(ctx, this.swivel);
    let dx = this.faceX;
    let dy = this.faceY;
    // Turn the push direction by the swivel (exactly the face direction when there is none).
    if (tilt !== 0) {
      dx = cos(tilt) * this.faceX - sin(tilt) * this.faceY;
      dy = sin(tilt) * this.faceX + cos(tilt) * this.faceY;
    }
    const part = ctx.part;
    // Limp rule: a hurt thruster pushes less (`limp`), and below its sputter line cuts out now and then, still drawing.
    const k = ctx.limp === undefined ? 1 : ctx.limp();
    if (k !== 1 && ctx.sputtering?.() === true) return;
    ctx.physics.pushAt(ctx.group.bodyId, dx, dy, k === 1 ? t * this.maxForce : t * this.maxForce * k, part.localX, part.localY);
  }
}

/** Batch: how far the push is tilted this tick, in radians counterclockwise (0 for a part with no `swivel` config). */
function swivelAngle(ctx: BehaviorContext, max: number): number {
  if (max <= 0) return 0;
  return (Math.max(-1, Math.min(1, ctx.value('swivel'))) * max * Math.PI) / 180;
}
