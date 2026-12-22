// Heat car: drives at the nearest enemy and stops `stop` m from it, then holds still while its turret (aim script) burns.
const stop = param('stop', 120, { min: 20, max: 280 }); // m it stops from the enemy

function tick() {
  const enemy = contacts.find((c) => c.side === 'enemy' && c.core);
  if (!enemy) {
    set('drive', 'speed', clamp(-0.05 * self.vel.x, -1, 1));
    return;
  }
  const dx = enemy.pos.x - self.pos.x;
  const dir = dx > 0 ? 1 : -1;
  // Full speed far off, easing in, braking once there (speed 0 alone would coast).
  const want = clamp((Math.abs(dx) - stop) / 80, 0, 1) * dir;
  set('drive', 'speed', clamp(want - 0.05 * self.vel.x * (Math.abs(dx) > stop + 80 ? 0 : 1), -1, 1));
}
