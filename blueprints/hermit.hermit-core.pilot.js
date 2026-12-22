// Hermit core: a small gun drone. Docked on the hermit's shell it sleeps (the shell drives it). Let go, it climbs out
// of its port's way and then fights from above: it holds `height` m over the ground, `stand` m to the side of the
// nearest enemy, and its turret under it does the shooting.

const height = param('height', 14, { min: 3, max: 60 }); // m over the ground it fights from
const stand = param('stand', 20, { min: 0, max: 100 }); // m to the side of the enemy it holds
const lean = param('lean', 0.3, { min: 0, max: 1 }); // radians it leans at most to fly sideways

function setup() {
  state.base = 0.6;
  state.side = 0;
}

function fly(tx, ty) {
  const err = clamp(ty - self.pos.y, -4, 4);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  set('lift', 'throttle', clamp(state.base + 0.2 * err - 0.35 * self.vel.y, 0, 1));
  const dx = clamp(tx - self.pos.x, -10, 10);
  const want = clamp(-0.08 * dx + 0.25 * self.vel.x, -lean, lean);
  const turn = 4 * (want - self.angle) - 1.5 * self.angVel;
  set('gyro', 'spin', clamp(-turn, -1, 1));
}

function tick() {
  set('port', 'latch', 0);
  const enemy = contacts.find((c) => c.side === 'enemy' && c.core);
  if (!enemy) {
    fly(self.pos.x + clamp(-self.pos.x, -10, 10), height);
    return;
  }
  // Pick a side once (the one it is on), then hold it.
  if (state.side === 0) state.side = self.pos.x < enemy.pos.x ? -1 : 1;
  fly(enemy.pos.x + state.side * stand, Math.max(height, enemy.pos.y + 6));
}
