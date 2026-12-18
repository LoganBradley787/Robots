// Trinity: a hull with three drones docked into it (two wings and a belly). Combined it flies on all 14 propellers
// and fires every gun whose sight sees an enemy. It bursts (releases all three sockets in one tick) when the hull has lost
// 30 percent of its own parts, or at `burstAt` seconds for the show; the three drones wake and fight on their own. After `regroup`
// seconds it opens its sockets again and the drones fly home and dock, each with its own CLANK.
// Keys: B bursts by hand (a binding), W and S move the height, A and D the hover point.

const height = param('height', 14, { min: 4, max: 60 }); // m it hovers at
const burstAt = param('burstAt', 15, { min: 0, max: 600 }); // s whole before it bursts for the show, every time (0: only on damage)
const regroup = param('regroup', 12, { min: 2, max: 120 }); // s apart before it opens its sockets again
const lean = param('lean', 0.2, { min: 0, max: 1 }); // radians of lean when it flies sideways

function setup() {
  state.mode = 'combined';
  state.since = time;
  state.target = { x: self.pos.x, y: height };
  state.base = 0.4;
  state.bursts = 0;
  state.full = hullHealth();
}

/** The hull's own parts still on: not a guest's (a guest's parts carry its scope, `left`, `right` or `belly`). */
function hullHealth() {
  let n = 0;
  for (const p of parts) if (!p.tags.some((t) => t === 'left' || t === 'right' || t === 'belly' || t.includes('.')) || p.type === 'docksocket') n++;
  return n;
}

function fly() {
  const err = clamp(state.target.y - self.pos.y, -5, 5);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  const lift = clamp(state.base + 0.15 * err - 0.3 * self.vel.y, 0, 1);
  const dx = clamp(state.target.x - self.pos.x, -10, 10);
  const want = clamp(-0.05 * dx + 0.12 * self.vel.x, -lean, lean);
  const turn = clamp(3 * (want - self.angle) - 1.5 * self.angVel, -1, 1); // counterclockwise positive
  // Every propeller it has now (its own and its guests'), leveled by pushing harder on the side that must rise.
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  const props = parts.filter((p) => p.type === 'propeller');
  let span = 1;
  const along = props.map((p) => {
    const m = p.mid;
    const x = c * (m.x - self.pos.x) + s * (m.y - self.pos.y);
    span = Math.max(span, Math.abs(x));
    return x;
  });
  props.forEach((p, i) => set(p.id, 'throttle', clamp(lift + 0.3 * turn * along[i] / span, 0, 1)));
  for (const p of parts) if (p.type === 'gyro') set(p.id, 'spin', -turn);
}

function tick() {
  if (keys.down('w')) state.target.y += 3 * dt;
  if (keys.down('s')) state.target.y -= 3 * dt;
  if (keys.down('a')) state.target.x -= 4 * dt;
  if (keys.down('d')) state.target.x += 4 * dt;
  for (const p of parts) if (p.type === 'gun') set(p.id, 'fire', p.out.sightSide === 3 ? 1 : 0);
  const docked = ['left', 'right', 'belly'].filter((s) => get(s, 'docked') > 0.5).length;
  let release = 0;
  let latch = 0;
  if (state.mode === 'combined') {
    latch = 1;
    const hurt = state.full > 0 && hullHealth() < 0.7 * state.full;
    const show = burstAt > 0 && time - state.since > burstAt;
    if (docked > 0 && (hurt || show)) {
      release = 1;
      latch = 0;
      state.mode = 'apart';
      state.since = time;
      state.bursts++;
      log('BURST: three drones away');
    }
  } else if (state.mode === 'apart') {
    if (time - state.since > regroup) {
      state.mode = 'regroup';
      state.since = time;
      log('sockets open: regroup');
    }
  } else if (state.mode === 'regroup') {
    latch = 1;
    if (docked === 3) {
      state.mode = 'combined';
      state.since = time;
      log('Trinity whole again');
    }
  }
  set('left', 'latch', latch);
  set('right', 'latch', latch);
  set('belly', 'latch', latch);
  if (release) {
    set('left', 'release', 1);
    set('right', 'release', 1);
    set('belly', 'release', 1);
  }
  fly();
}
