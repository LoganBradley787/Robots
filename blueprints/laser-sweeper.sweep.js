// Laser sweeper: a laser on a rotator that sweeps its beam slowly up and down between `low` and `high` degrees (0 is
// level, positive is up), burning whatever the beam crosses, ropes included. It starts at `start` s and fires only
// while it sweeps. H turns it off. Made to show a beam cutting a grapple rope.
const low = param('low', -2, { min: -80, max: 80 }); // degrees
const high = param('high', 5, { min: -80, max: 80 }); // degrees
const rate = param('rate', 4, { min: 0.5, max: 60 }); // degrees per second
const start = param('start', 3, { min: 0, max: 600 }); // s
const RANGE = 90; // the rotator's range in degrees, either way

function setup() {
  state.aim = low;
  state.dir = 1;
}

function tick() {
  if (time < start) {
    set('laser', 'fire', 0);
    set('rot', 'turn', clamp(3 * (low / RANGE - get('rot', 'angle')), -1, 1));
    return;
  }
  state.aim += state.dir * rate * dt;
  if (state.aim > high) state.dir = -1;
  if (state.aim < low) state.dir = 1;
  set('rot', 'turn', clamp(6 * (state.aim / RANGE - get('rot', 'angle')), -1, 1));
  set('laser', 'fire', 1);
}
