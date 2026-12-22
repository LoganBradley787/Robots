// Gentle burn: the overburn frame with a strain gauge beside the neck and a pilot that reads it. It opens the
// boosters up after a moment and holds them as high as the neck allows: past `creak` times the rating it backs
// off, and the more tired the neck already is, the lower it aims. Under the structure rule it climbs slower than
// overburn but keeps its nose. With the rule off the gauge reads 0 and it burns flat out.
const wait = param('wait', 1.5, { min: 0, max: 30 }); // seconds before lighting the boosters
const creak = param('creak', 0.85, { min: 0.1, max: 3 }); // gauge load it aims for (times the rating)

function setup() {
  state.t = 0;
  state.throttle = 0;
}

function tick() {
  state.t += dt;
  if (state.t < wait && !keys.down('w')) {
    set('booster', 'throttle', 0);
    return;
  }
  const load = get('gauge', 'load') ?? 0;
  const tired = get('gauge', 'fatigue') ?? 0;
  const aim = creak * (1 - 0.5 * tired);
  // Opens up 0.5 a second while the neck is quiet, closes 2 a second when it creaks.
  if (load > aim) state.throttle = Math.max(0, state.throttle - 2 * dt);
  else state.throttle = Math.min(1, state.throttle + 0.5 * dt);
  set('booster', 'throttle', state.throttle);
  state.load = load;
}
