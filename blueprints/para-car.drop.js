// Falls free, opens the chute below `openAt` m, cuts it loose a moment after the wheels are down, and drives clear.
const openAt = param('openAt', 80, { min: 5, max: 1000 });
const hold = param('hold', 1.5, { min: 0, max: 30 }); // s it stands under its chute before it cuts it

function tick() {
  if (!state.open && self.pos.y < openAt && self.vel.y < -3) {
    state.open = true;
    log('chute open at ' + self.pos.y.toFixed(1) + ' m, falling ' + (-self.vel.y).toFixed(1) + ' m/s');
  }
  if (state.open) set('chute', 'open', 1);
  if (state.open && state.down === undefined && self.pos.y < 2 && Math.abs(self.vel.y) < 1.5) {
    state.down = time;
    log('landed at ' + (-self.vel.y).toFixed(1) + ' m/s down');
  }
  // Down: the canopy hangs over it for a moment, then it lets go and drives out from under the falling cloth.
  if (state.down !== undefined && time > state.down + hold) {
    if (!state.cut) log('cutting the chute');
    state.cut = true;
    set('chute', 'cut', 1);
    set('wheels', 'speed', time < state.down + hold + 2.5 ? 0.25 : 0);
  }
}
