// Hover for stress-hawk: a long thin wing held up by the boosters at its tips, so its wing roots carry the lift as a
// lever (about half of what they hold at hover, under the structure rule). Holds a height over where it was deployed
// on the tip boosters and stays level with the gyro. Shots that wear the root parts down make them hold less, and the
// lift can then tear a wing off at the root. No keys: it runs from deploy.
const height = param('height', 15, { min: 0, max: 200 }); // m over where it was deployed
const thrust = param('thrust', 400, { min: 10, max: 5000 }); // N, one booster's full push

function setup() {
  state.target = self.pos.y + height;
  state.tips = parts.filter((p) => p.type === 'booster').length;
  state.base = state.tips > 0 ? clamp((self.mass * 9.81) / (state.tips * thrust), 0, 1) : 0;
}

function tick() {
  const err = state.target - self.pos.y;
  state.base = clamp(state.base + 0.02 * err * dt, 0, 1);
  // At most 0.6: at full throttle the roots would be past what they hold (`pnpm sim show stress-hawk --stress`: 163%).
  set('tip', 'throttle', clamp(state.base + 0.04 * err - 0.08 * self.vel.y, 0, 0.6));
  const turn = 4 * (0 - self.angle) - 2 * self.angVel;
  set('gyro', 'spin', clamp(-turn, -1, 1));
}
