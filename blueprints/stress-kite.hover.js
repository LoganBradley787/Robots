// Stress-kite hover: the drone's hover (hold a height, W and S move it, A and D lean), plus a strain gauge: when a
// seam near the body creaks past 90% of its rating, it throttles back so the wing roots are not torn off by its
// own props. Under the structure rule the shear pins are fuses: a hard hit on a wing sheds the outer wing there.

const climb = param('climb', 3, { min: 0.5, max: 10 }); // m/s the target height moves while W or S is held
const lift = param('lift', 120, { min: 10, max: 1000 }); // N, one propeller's full push
const lean = param('lean', 0.35, { min: 0, max: 1 }); // radians of lean with A or D
const creak = param('creak', 0.9, { min: 0.1, max: 3 }); // gauge load (times the rating) where it eases off

function setup() {
  state.target = self.pos.y;
  const props = parts.filter((p) => p.type === 'propeller').length;
  state.base = props > 0 ? clamp((self.mass * 9.81) / (props * lift), 0, 1) : 0.5;
  state.ease = 1;
}

function tick() {
  if (keys.down('w')) state.target += climb * dt;
  if (keys.down('s')) state.target -= climb * dt;
  const err = state.target - self.pos.y;
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  // The gauge: past `creak`, ease the props off; it comes back slowly once the seams are quiet.
  const load = get('gauge', 'load') ?? 0;
  if (load > creak) state.ease = Math.max(0.5, state.ease - 2 * dt);
  else state.ease = Math.min(1, state.ease + 0.5 * dt);
  const props = parts.filter((p) => p.type === 'propeller').length;
  if (props > 0) state.base = clamp(state.base, 0, 1);
  set('propeller', 'throttle', clamp((state.base + 0.15 * err - 0.25 * self.vel.y) * state.ease, 0, 1));
  let want = clamp(0.08 * self.vel.x, -lean, lean);
  if (keys.down('a')) want = lean;
  if (keys.down('d')) want = -lean;
  const turn = 3 * (want - self.angle) - 1.5 * self.angVel;
  set('gyro', 'spin', clamp(-turn, -1, 1));
}
