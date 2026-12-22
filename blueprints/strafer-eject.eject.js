// Ejection seat: the core rides in a pod on a decoupler, a parachute on top. When the plane is too hurt to fly (a
// wing, tail cell or its gun gone, or under `keep` of its parts), or about to hit the ground fast, it fires the decoupler,
// lets the pod fall clear for `clear` seconds, and opens the chute. The coreless wreck flies on with its last inputs.
const keep = param('keep', 0.8, { min: 0, max: 1 }); // share of its parts the plane must keep
const clear = param('clear', 0.35, { min: 0, max: 3 }); // s between leaving and opening
const low = param('low', 12, { min: 0, max: 100 }); // m: below this, falling fast, it gets out

function count(tag) {
  let n = 0;
  for (const p of parts) if (p.tags.includes(tag)) n++;
  return n;
}

function setup() {
  state.wings = count('wing');
  state.tail = count('tail');
  state.guns = count('guns');
  state.parts = parts.length;
}

function tick() {
  if (state.out === undefined) {
    const hurt = count('wing') < state.wings || count('tail') < state.tail || count('guns') < state.guns || parts.length < keep * state.parts;
    const diving = self.pos.y < low && self.vel.y < -15;
    if (hurt || diving || keys.down('j')) {
      state.out = time;
      log((hurt ? 'too hurt' : diving ? 'about to hit the ground' : 'by hand') + ' at ' + self.pos.y.toFixed(0) + ' m');
    }
    return;
  }
  set('seat', 'fire', 1);
  if (time - state.out >= clear) set('chute', 'open', 1);
  if (!state.down && self.pos.y < 2.5 && Math.abs(self.vel.y) < 2) {
    state.down = true;
    log('pod down at ' + self.pos.x.toFixed(0) + ', ' + self.pos.y.toFixed(1));
  }
  if (state.down) set('chute', 'cut', 1);
}
