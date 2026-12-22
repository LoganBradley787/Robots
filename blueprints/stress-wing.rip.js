// Rip (stress-wing, stress-wing-braced): a 31 m wing on a stand, eight boosters on top of each tip pushing down.
// The stand sits on the ground and the push presses it down, so it stays put while each 1-wide wing is a lever:
// under the structure rule its root bends past what it holds (`pnpm sim show stress-wing --stress`), creaks, cracks
// and snaps, and the wing falls off still burning. The braced twin, the same wing with a second row of frames between
// the tips and the body, holds. The tips light `wait` seconds after deploy, or at once with W.
const wait = param('wait', 2, { min: 0, max: 30 }); // seconds before the boosters light

function setup() {
  state.t = 0;
}

function tick() {
  state.t += dt;
  set('tip', 'throttle', state.t >= wait || keys.down('w') ? 1 : 0);
}
