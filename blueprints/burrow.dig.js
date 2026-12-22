// Burrow: a laser tower that digs itself a foxhole. Its three drills grind the ground under it while it sinks, until
// its turret arms rest on the rim (or it is `depth` m down), then the drills stop and the lasers fight from the hole:
// shells and blasts hit the dirt around it first.
const depth = param('depth', 4.5, { min: 0.5, max: 30 }); // m it sinks at most
const settle = param('settle', 1, { min: 0, max: 10 }); // s it waits on the ground before digging

function setup() {
  state.top = undefined;
  state.wait = 0;
  state.done = false;
}

function tick() {
  if (state.done) {
    set('drill', 'on', 0);
    return;
  }
  // Wait to land, then take the height it digs down from.
  if (state.top === undefined) {
    state.wait = Math.abs(self.vel.y) < 0.3 ? state.wait + dt : 0;
    if (state.wait >= settle) {
      state.top = self.pos.y;
      log('digging in at x ' + self.pos.x.toFixed(1));
    }
    return;
  }
  const down = state.top - self.pos.y;
  set('drill', 'on', 1);
  // Stuck on the rim (arms resting) or deep enough: dug in.
  state.wait = Math.abs(self.vel.y) < 0.05 ? state.wait + dt : 0;
  if (down >= depth || (down > 2 && state.wait > 3)) {
    state.done = true;
    log('dug in ' + down.toFixed(1) + ' m down');
  }
}
