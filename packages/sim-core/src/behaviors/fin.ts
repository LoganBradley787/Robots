import { faceDir, rotateFace } from '../parts/faces';
import type { Behavior } from './registry';
import { atan2, cos, sin } from '../math/fdlibm';

/** Density of the air, kg per cubic meter. A wing's dynamic pressure is half of this times its speed squared. */
export const AIR_DENSITY = 1.2;

const DEG = Math.PI / 180;

/** The numbers a wing's lift and drag come from (its def's behaviorConfig). */
export interface WingShape {
  /** Lift per radian of angle of attack below the stall. */
  lift: number;
  /** Degrees of angle of attack where the airfoil stalls. */
  stall: number;
  /** Degrees past the stall over which the lift falls from the airfoil's line to a flat plate's. */
  soft: number;
  /** Drag at no lift. */
  cd0: number;
  /** Drag that comes with lift: `induced * Cl^2`. */
  induced: number;
}

/**
 * Air: a wing's lift and drag coefficients at angle of attack `alpha` (radians, -90 to 90 degrees: the angle between
 * the air and the plate, whichever way along it the air comes). The section is symmetric, so it lifts the same either
 * side and either way along its chord: a plane works upside down and flying left or right alike.
 *
 * Below the stall the lift is a straight line, `lift * alpha`, with drag `cd0 + induced * Cl^2`. Past it the lift
 * falls over `soft` degrees to a flat plate's (`sin 2a`, its most at 45 degrees and none broadside) and the drag
 * rises to the plate's `2 sin^2 a`. No cutoff: the curve is continuous, so a wing pulled past its stall mushes.
 */
export function wingCoefficients(alpha: number, w: WingShape): { cl: number; cd: number; stalled: number } {
  const a = Math.abs(alpha);
  const stall = w.stall * DEG;
  if (a <= stall) {
    const cl = w.lift * alpha;
    return { cl, cd: w.cd0 + w.induced * cl * cl, stalled: 0 };
  }
  const t = Math.min(1, (a - stall) / (w.soft * DEG));
  const edge = w.lift * (alpha < 0 ? -stall : stall);
  const s = sin(alpha);
  const cl = (1 - t) * edge + t * sin(2 * alpha);
  const cd = (1 - t) * (w.cd0 + w.induced * edge * edge) + t * (w.cd0 + 2 * s * s);
  return { cl, cd, stalled: t };
}

/**
 * Fins and wings (air): one part, a symmetric airfoil lying along the part's `acts` axis. The cell's velocity through
 * the air (the body's velocity at the cell: the center of mass's plus the spin times the arm) makes an angle of attack
 * with the plate, turned by the `deflect` input (-1 to 1, times the def's `deflect` degrees, counterclockwise
 * positive: the whole plate turns). The force is `0.5 * 1.2 * area * v^2` times the lift coefficient across the air
 * and the drag coefficient against it (`wingCoefficients`), at the cell. A row of them across a body is a wing; a few
 * behind the center of mass, deflected, are its tail; two on a missile steer it. No energy: a wing shot off one side
 * makes the lift lopsided, and a piece broken off glides on its own wings.
 *
 * The overshoot guard (docs/speed-cap-and-fin.md): each wing tells its body how much of the motion across its plate
 * it takes away this tick, and when the body's total is more than all of it, every wing on it is scaled so the total
 * is exactly all of it, so a light body fast through the air never flips its motion back and forth.
 */
export const fin: Behavior = {
  config: ['area', 'deflect', 'lift', 'stall', 'soft', 'cd0', 'induced'],
  needsActs: true,
  plan(ctx) {
    const acts = ctx.part.def.acts;
    if (acts === undefined) return undefined;
    const bodyId = ctx.group.bodyId;
    const s = ctx.physics.state(bodyId);
    const c = cos(s.angle);
    const sn = sin(s.angle);
    const px = s.x + c * ctx.part.localX - sn * ctx.part.localY;
    const py = s.y + sn * ctx.part.localX + c * ctx.part.localY;
    const com = ctx.physics.massProperties(bodyId);
    const vx = s.vx - s.w * (py - com.comY);
    const vy = s.vy + s.w * (px - com.comX);
    // sqrt, not hypot: the spec lets engines approximate hypot, and this feeds forces every tick.
    const speed2 = vx * vx + vy * vy;
    if (speed2 === 0) return undefined;
    const speed = Math.sqrt(speed2);
    // The plate's axis in the world, turned by the deflection.
    const dir = faceDir(rotateFace(acts, ctx.part.rot));
    const ax0 = c * dir.x - sn * dir.y;
    const ay0 = sn * dir.x + c * dir.y;
    const turn = Math.max(-1, Math.min(1, ctx.value('deflect'))) * ctx.config('deflect') * DEG;
    const ct = cos(turn);
    const st = sin(turn);
    const ax = ct * ax0 - st * ay0;
    const ay = st * ax0 + ct * ay0;
    // The plate's normal, a quarter turn counterclockwise of its axis.
    const nx = -ay;
    const ny = ax;
    // The motion along the plate (either way) and across it.
    const along = vx * ax + vy * ay;
    const across = vx * nx + vy * ny;
    if (across === 0 && along === 0) return undefined;
    // The air comes at the plate from the side the body moves away from: moving toward -n is air on the n side.
    const alpha = atan2(-across, Math.abs(along));
    const shape = { lift: ctx.config('lift'), stall: ctx.config('stall'), soft: ctx.config('soft'), cd0: ctx.config('cd0'), induced: ctx.config('induced') };
    const co = wingCoefficients(alpha, shape);
    const area = ctx.config('area');
    const q = 0.5 * AIR_DENSITY * area * speed2;
    // Drag against the motion; lift across it, on the side the air comes from turned toward the plate's normal. With
    // the motion m = v / |v|, the perpendicular toward n is n's part across m.
    const mx = vx / speed;
    const my = vy / speed;
    let lx = -my;
    let ly = mx;
    // Lift points the way that makes positive alpha (air from the n side, coming from -n motion) push toward +n.
    if (lx * nx + ly * ny < 0) {
      lx = -lx;
      ly = -ly;
    }
    const fx = q * (co.cl * lx - co.cd * mx);
    const fy = q * (co.cl * ly - co.cd * my);
    // The wing damps the motion across its plate at about 0.5 * 1.2 * area * (lift + cd) * speed N per m/s.
    const arm = (px - com.comX) * ny - (py - com.comY) * nx;
    ctx.physics.addDamping(bodyId, ctx.dt * 0.5 * AIR_DENSITY * area * (shape.lift + co.cd + 1) * speed * (1 / com.mass + (arm * arm) / com.inertia));
    return {
      load: 0,
      run: () => {
        const damping = ctx.physics.damping(bodyId);
        if (damping > 1) ctx.physics.addForceAt(bodyId, fx / damping, fy / damping, px, py);
        else ctx.physics.addForceAt(bodyId, fx, fy, px, py);
      },
    };
  },
};
