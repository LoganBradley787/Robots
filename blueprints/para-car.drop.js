// Falls free, opens the chute below `openAt` m, and cuts it loose once the wheels are down.
const openAt = param('openAt', 80, { min: 5, max: 1000 });

function tick() {
  if (!state.open && self.pos.y < openAt && self.vel.y < -3) {
    state.open = true;
    log('chute open at ' + self.pos.y.toFixed(1) + ' m, falling ' + (-self.vel.y).toFixed(1) + ' m/s');
  }
  if (state.open) set('chute', 'open', 1);
  if (state.open && !state.cut && self.pos.y < 2 && Math.abs(self.vel.y) < 1.5) {
    state.cut = true;
    log('landed at ' + (-self.vel.y).toFixed(1) + ' m/s down, cutting the chute');
  }
  if (state.cut) set('chute', 'cut', 1);
}
