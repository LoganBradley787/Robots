import { wrapAngle } from '../physics/PhysicsWorld';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { Robot } from '../world/Robot';
import type { Behavior, BehaviorContext, PlannedAction } from './registry';
import { aboutPoint, hingeInertia, MOTOR_REDUCED_LIMIT, motorLoad } from './reduced';

/**
 * A rotator (Q5, M6): a motorized hinge that aims what it carries. `turn` (Z and X by auto controls) swings its aim
 * at up to `turnSpeed` rad/s within +-`range` of straight; with no input it holds the aim. The position motor's gains
 * come from the inertia of what it carries about the hinge (capped at twice the reduced inertia of the two sides, S4),
 * for a response near `frequency` rad/s critically damped, so a heavy turret aims as crisply as a light one until the
 * torque cap. Draws energy in proportion to the torque it needs. Its motor has an integral term (Batch), so a steady load (a missile's weight) does not leave a sag. `angle` reads the aim as a fraction of the range.
 */
/** How far the aim may run ahead of the turret while it is turning, in radians. */
const AIM_LEAD = 0.15;

export const rotator: Behavior = {
  config: ['range', 'turnSpeed', 'frequency', 'servoSpeed', 'servoFrequency'],
  needsJoint: true,
  plan(ctx) {
    const joint = ctx.group.joint;
    const spec = ctx.part.def.joint;
    // Locked, or its base was shot away: nothing to turn against.
    if (!joint || !spec || joint.partId !== ctx.part.id) return undefined;
    const goal = ctx.value('target');
    if (goal === goal) return servo(ctx, goal);
    const range = ctx.config('range');
    const turn = ctx.sealed ? 0 : ctx.value('turn');
    const actual = ctx.physics.jointAngle(joint.jointId);
    const mp = ctx.physics.massProperties(ctx.group.bodyId);
    // The body's origin is the rotator's cell: the hinge.
    const hinge = ctx.physics.state(ctx.group.bodyId);
    // S4: the motor turns both sides. A turret on a heavy hull keeps its own inertia about the hinge; a light mount
    // under a heavy hull (a hull shot down to a stub) is what turns, and gains sized for the hull flung it round and
    // round, so they are capped by the pair's reduced inertia.
    const own = aboutPoint(mp, hinge.x, hinge.y);
    const parent = ctx.robot.groups[joint.parentGroup];
    const inertia = parent ? motorLoad(own, hingeInertia(mp, ctx.physics.massProperties(parent.bodyId), hinge.x, hinge.y)) : own;
    // A heavy turret turns only as fast as the motor can stop it within about 0.2 rad (half its torque to spare for
    // gravity), and the aim never runs far ahead of it (M7): otherwise it swings far past where you let go.
    // Limp rule: a hurt rotator turns slower and holds less torque, so a wounded arm sags under load.
    const k = ctx.limp === undefined ? 1 : ctx.limp();
    const maxTorque = k === 1 ? spec.maxTorque : spec.maxTorque * k;
    const turnSpeed = k === 1 ? ctx.config('turnSpeed') : ctx.config('turnSpeed') * k;
    const speed = Math.min(turnSpeed, Math.sqrt((0.2 * maxTorque) / Math.max(inertia, 1e-6)));
    let next = (ctx.part.aim ?? 0) + turn * speed * ctx.dt;
    if (turn !== 0) next = Math.max(actual - AIM_LEAD, Math.min(actual + AIM_LEAD, next));
    next = Math.max(-range, Math.min(range, next));
    // How fast the aim moves this tick, so the motor tracks it instead of lagging behind.
    const rate = Math.max(-speed, Math.min(speed, (next - (ctx.part.aim ?? 0)) / ctx.dt));
    const f = ctx.config('frequency');
    const stiffness = inertia * f * f;
    const damping = 2 * inertia * f;
    // Batch: the integral gain, a quarter of the spring's per second at the response frequency, so a steady load's
    // sag closes in a few seconds and the loop stays well inside its stability limit (the limit is twice the spring's).
    const integral = (stiffness * f) / 4;
    const need = Math.abs(stiffness * wrapAngle(next - actual)) / maxTorque;
    return {
      load: ctx.sealed ? 0 : Math.min(1, Math.max(Math.abs(turn), need)),
      run(grant) {
        if (grant > 0) ctx.part.aim = next;
        ctx.physics.setPositionMotor(joint.jointId, ctx.part.aim ?? 0, stiffness, damping, maxTorque * grant, grant > 0 ? rate : 0, integral);
      },
    };
  },
  output(part, name) {
    const range = part.def.behaviorConfig?.range ?? 0;
    return name === 'angle' && range > 0 ? (part.aim ?? 0) / range : undefined;
  },
};

/** How far a servo's aim may run ahead of the joint, in radians: it stops winding up while something blocks it. */
const SERVO_LEAD = 0.35;
/** The share of its torque a servo plans to spend speeding up and slowing down; the rest holds its load. */
const SERVO_ACCEL_SHARE = 0.5;

/**
 * Servo: the inertia (kg m^2, about the hinge) of the whole limb the joint swings (its own body and every body jointed
 * below it) and of the rest of its piece (everything else joined to it by joints). The plain rotator sizes on its own
 * body alone, which leaves a leg with a knee about twenty times too soft to stand on (stride).
 */
function limbSplit(physics: PhysicsWorld, robot: Robot, at: number, hx: number, hy: number): { limb: number; rest: number } {
  const groups = robot.groups;
  const top = (g: number): { top: number; under: boolean } => {
    let i = g;
    let under = i === at;
    for (let hops = 0; hops < groups.length; hops++) {
      const parent = groups[i]?.joint?.parentGroup;
      if (parent === undefined) break;
      i = parent;
      if (i === at) under = true;
    }
    return { top: i, under };
  };
  const mine = top(at).top;
  let limb = 0;
  let rest = 0;
  for (const g of groups) {
    const t = top(g.index);
    if (t.top !== mine) continue;
    const i = aboutPoint(physics.massProperties(g.bodyId), hx, hy);
    if (t.under) limb += i;
    else rest += i;
  }
  return { limb, rest };
}

/**
 * Servo mode (`target` written): the aim runs toward `goal` (a fraction of the range) at up to `servoSpeed`, slowing
 * so it can stop there with half its torque, and the motor holds it with gains sized on the whole limb at
 * `servoFrequency` (a stiff, fast servo), capped by the pair's reduced inertia as far as the explicit motor stays
 * stable at that frequency. Power follows the torque it asks for, the load it holds included.
 */
function servo(ctx: BehaviorContext, goal: number): PlannedAction | undefined {
  const joint = ctx.group.joint;
  const spec = ctx.part.def.joint;
  if (!joint || !spec) return undefined;
  const range = ctx.config('range');
  const want = Math.max(-1, Math.min(1, goal)) * range;
  const actual = ctx.physics.jointAngle(joint.jointId);
  const hinge = ctx.physics.state(ctx.group.bodyId);
  const { limb, rest } = limbSplit(ctx.physics, ctx.robot, ctx.group.index, hinge.x, hinge.y);
  const f = ctx.config('servoFrequency');
  // Sized for m, the explicit motor's damping overshoots in one step once the true inertia is under 2 f dt m: at
  // 12 rad/s that is MOTOR_REDUCED_LIMIT (2) times the reduced inertia, and less at a stiffer frequency.
  const cap = Math.min(MOTOR_REDUCED_LIMIT, 0.4 / (f * ctx.dt));
  const reduced = rest > 0 ? (limb * rest) / (limb + rest) : limb;
  const inertia = Math.max(1e-6, Math.min(limb, cap * reduced));
  const prev = ctx.part.aim ?? actual;
  const was = ctx.part.aimRate ?? 0;
  const gap = want - prev;
  // The aim's own profile: it speeds up at the limb's share of the torque (over the whole limb's inertia), runs at up
  // to servoSpeed, and brakes to stop at the goal, so the motor (which has the other half) can follow it closely.
  const accel = (SERVO_ACCEL_SHARE * spec.maxTorque) / Math.max(limb, 1e-6);
  const dv = accel * ctx.dt;
  const cruise = Math.sign(gap) * Math.min(ctx.config('servoSpeed'), Math.sqrt(2 * accel * Math.abs(gap)));
  let speed = Math.max(was - dv, Math.min(was + dv, cruise));
  let next = prev + speed * ctx.dt;
  // There this tick: it stops on the goal (the brake above has it nearly stopped by then).
  if (Math.abs(gap) <= Math.abs(speed) * ctx.dt || gap === 0) {
    next = want;
    speed = 0;
  }
  // Something blocks it: the aim waits for the joint instead of winding up.
  const held = Math.max(actual - SERVO_LEAD, Math.min(actual + SERVO_LEAD, next));
  if (held !== next) {
    next = held;
    speed = (next - prev) / ctx.dt;
  }
  next = Math.max(-range, Math.min(range, next));
  const rate = (next - prev) / ctx.dt;
  const stiffness = inertia * f * f;
  const damping = 2 * inertia * f;
  // No integral term: at this stiffness a steady load sags under a degree (200 N m on a leg: about half a degree),
  // and an integral wound up during a fast swing carried the limb well past its goal.
  const torque = Math.abs(stiffness * wrapAngle(next - actual));
  return {
    load: ctx.sealed ? 0 : Math.min(1, torque / spec.maxTorque),
    run(grant) {
      if (grant > 0) {
        ctx.part.aim = next;
        ctx.part.aimRate = speed;
      }
      ctx.physics.setPositionMotor(joint.jointId, ctx.part.aim ?? actual, stiffness, damping, spec.maxTorque * grant, grant > 0 ? rate : 0);
    },
  };
}
