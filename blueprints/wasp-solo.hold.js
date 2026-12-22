// Wasp solo: the wasp flying itself, for comparing the cost of remote control (`pnpm sim bench remote`). It holds
// the point where it was deployed with the same flight law the wasp nest uses for each remote wasp.

const lift = param('lift', 120, { min: 10, max: 1000 }); // N, one propeller's full push
const lean = param('lean', 0.6, { min: 0, max: 1.2 }); // radians, the most it leans

function setup() {
  state.hold = { x: self.pos.x, y: self.pos.y };
  state.props = parts.filter((p) => p.in.throttle !== undefined).length;
}

function tick() {
  let ax = clamp(1.2 * (state.hold.x - self.pos.x) - 1.8 * self.vel.x, -8, 8);
  let ay = clamp(1.5 * (state.hold.y - self.pos.y) - 2 * self.vel.y, -6, 6);
  const fy = ay + 9.81;
  const want = clamp(Math.atan2(-ax, Math.max(fy, 1)), -lean, lean);
  const thrust = (self.mass * fy) / Math.max(Math.cos(self.angle), 0.5);
  set('propeller', 'throttle', clamp(thrust / (Math.max(state.props, 1) * lift), 0, 1));
  set('gyro', 'spin', clamp(-(6 * (want - self.angle) - 2 * self.angVel), -1, 1));
}
