// Rip: hover on the props for a moment, then light the wingtip boosters for good (the wing-ripper demo).
// Under the structure rule each 1-wide wing is a lever: two boosters 5 m out bend its root past its rating, so the
// root creaks, glows and snaps, and the wing flies off still burning. The braced twin (stress-wing-braced) holds.
// W lights them early.
const wait = param('wait', 2, { min: 0, max: 30 }); // seconds of hover before the boosters light
const lift = param('lift', 120, { min: 10, max: 1000 });

function setup() {
  state.t = 0;
  state.target = self.pos.y + 3;
  const props = parts.filter((p) => p.type === 'propeller').length;
  state.base = props > 0 ? clamp((self.mass * 9.81) / (props * lift), 0, 1) : 0.5;
}

function tick() {
  state.t += dt;
  const err = state.target - self.pos.y;
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  set('propeller', 'throttle', clamp(state.base + 0.15 * err - 0.25 * self.vel.y, 0, 1));
  set('tip', 'throttle', state.t >= wait || keys.down('w') ? 1 : 0);
  const turn = 3 * (0 - self.angle) - 1.5 * self.angVel;
  set('gyro', 'spin', clamp(-turn, -1, 1));
}
