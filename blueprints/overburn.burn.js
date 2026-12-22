// Burn: sits for a moment, then every booster at full throttle for good (the overburn demo, hands free).
// Under the structure rule the one-frame neck carries the heavy tail's share of 6.4 kN, about 165% of what it is
// rated for: it creaks, glows, and the nose tears off after a few seconds. The girder twin holds.
const wait = param('wait', 1.5, { min: 0, max: 30 }); // seconds before lighting the boosters

function setup() {
  state.t = 0;
}

function tick() {
  state.t += dt;
  const go = state.t >= wait || keys.down('w');
  set('booster', 'throttle', go ? 1 : 0);
}
