// Dock car: a car with a dock socket on its roof. It drives, stops and opens the roof socket; when a jet docks onto it
// (CLANK) it is a flying car: it flies on the jet's propellers, up and along, then lands, lets the jet go and drives
// on. No transform code: two blueprints and a seam.

const drive = param('drive', 4, { min: 1, max: 60 }); // s it drives before it stops to pick up a jet
const flight = param('flight', 10, { min: 2, max: 60 }); // s it flies as a flying car
const height = param('height', 12, { min: 3, max: 40 }); // m it flies at

function setup() {
  state.mode = 'drive';
  state.since = time;
  state.base = 0.5;
  state.ground = self.pos.y;
}

function props() {
  return parts.filter((p) => p.type === 'propeller');
}

function fly(ty, vx) {
  const err = clamp(ty - self.pos.y, -5, 5);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  const lift = clamp(state.base + 0.15 * err - 0.3 * self.vel.y, 0, 1);
  const want = clamp(0.1 * (self.vel.x - vx), -0.25, 0.25);
  const turn = clamp(3 * (want - self.angle) - 1.5 * self.angVel, -1, 1);
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  const list = props();
  let span = 0.5;
  const along = list.map((p) => {
    const x = c * (p.mid.x - self.pos.x) + s * (p.mid.y - self.pos.y);
    span = Math.max(span, Math.abs(x));
    return x;
  });
  list.forEach((p, i) => set(p.id, 'throttle', clamp(lift + 0.3 * turn * along[i] / span, 0, 1)));
  for (const p of parts) if (p.type === 'gyro') set(p.id, 'spin', -turn);
}

function tick() {
  const docked = get('roof', 'docked') > 0.5;
  let latch = 0;
  let release = 0;
  if (state.mode === 'drive') {
    set('wheels', 'speed', 0.12);
    if (time - state.since > drive) {
      state.mode = 'wait';
      log('stopped: roof socket open');
    }
  } else if (state.mode === 'wait') {
    set('wheels', 'speed', 0);
    latch = 1;
    if (docked) {
      state.mode = 'fly';
      state.since = time;
      state.base = 0.6;
      log('CLANK: flying car');
    }
  } else if (state.mode === 'fly') {
    latch = 1;
    set('wheels', 'speed', 0);
    fly(state.ground + height, 4);
    if (time - state.since > flight) {
      state.mode = 'land';
      log('landing');
    }
    if (!docked) state.mode = 'drive';
  } else if (state.mode === 'land') {
    latch = 1;
    fly(state.ground - 1, 0);
    if (self.pos.y < state.ground + 0.4 && Math.abs(self.vel.y) < 1) {
      release = 1;
      state.mode = 'drive';
      state.since = time;
      log('landed: jet away, driving on');
    }
    if (!docked) state.mode = 'drive';
  }
  if (state.mode === 'drive' || state.mode === 'wait') for (const p of props()) set(p.id, 'throttle', 0);
  set('roof', 'latch', latch);
  set('roof', 'release', release);
}
