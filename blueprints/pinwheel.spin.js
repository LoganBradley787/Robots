// Spin: after a moment, the two tip boosters (one pushing up on the left, one down on the right) light, opening up over `ramp`
// seconds, and spin the bar up. Under the structure rule the spin loads every seam outward (mass times spin squared times radius):
// the shear pins go first and the tips fly off still burning, then the girders creak. W lights them early.
const wait = param('wait', 1, { min: 0, max: 30 }); // seconds before lighting
const ramp = param('ramp', 4, { min: 0.1, max: 60 }); // seconds from lit to full throttle

function setup() {
  state.t = 0;
}

function tick() {
  state.t += dt;
  const lit = keys.down('w') ? 1 : clamp((state.t - wait) / ramp, 0, 1);
  set('spin', 'throttle', lit);
}
