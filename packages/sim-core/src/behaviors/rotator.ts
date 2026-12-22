import { wrapAngle } from '../physics/PhysicsWorld';
import type { Behavior } from './registry';
import { aboutPoint, hingeInertia, motorLoad } from './reduced';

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
  config: ['range', 'turnSpeed', 'frequency'],
  needsJoint: true,
  plan(ctx) {
    const joint = ctx.group.joint;
    const spec = ctx.part.def.joint;
    // Locked, or its base was shot away: nothing to turn against.
    if (!joint || !spec || joint.partId !== ctx.part.id) return undefined;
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
