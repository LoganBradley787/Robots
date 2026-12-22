// Wasp nest command (remote control): one script flies every remote wasp in radio reach. A wasp runs no script of
// its own (its core is "remote": true); each tick this reads them all with remotes() and writes each one's propellers
// and gyro with drive(). A wasp that stops hearing the nest (the nest's radio off, jammed, out of range, or its core
// gone) keeps the last throttle and spin it was given, so it drifts, tips over and falls.
// - Lets the docked wasps go right after it is deployed (the decouplers tagged dock).
// - Formations, one after another: a ring over the nest, a wall that sweeps side to side, then an attack on the
//   nearest enemy the nest's radar (or a wasp's sensors, over radio) sees: they close in from all around, arm their
//   warheads and set them off next to it. With no enemy seen they keep the wall.
// - Keys: 1 ring, 2 wall, 3 attack, 4 hold where they are, 0 back to the timeline. X switches the nest's radio off
//   and on (a binding, not this script): with it off the wasps lose their orders.
// - Reads each wasp's parts over radio (scan of a linked remote teammate) when its part count changes, so a wasp
//   that lost a propeller gets more throttle on the one it has left, and one with no warhead does not attack.
// Formations live here, in the script: the engine only carries the orders.

const lift = param('lift', 120, { min: 10, max: 1000 }); // N, one wasp propeller's full push
const lean = param('lean', 0.6, { min: 0, max: 1.2 }); // radians, the most a wasp leans
const ring = param('ring', 30, { min: 5, max: 200 }); // m, the ring's radius (more when many wasps need room)
const height = param('height', 40, { min: 5, max: 200 }); // m over the nest of the ring's middle
const start = param('start', 0, { min: 0, max: 4 }); // 0 the timeline, 1 ring, 2 wall, 3 attack, 4 hold
const ringFor = param('ringFor', 20, { min: 1, max: 600 }); // s in the ring on the timeline
const wallFor = param('wallFor', 20, { min: 1, max: 600 }); // s as a wall on the timeline, then attack
const NAMES = ['timeline', 'ring', 'wall', 'attack', 'hold'];

function setup() {
  state.key = start;
  state.hold = {};
  state.attackFrom = -1;
  state.said = '';
  state.kit = {};
}

/** What wasp w has, from scan() when its part count changed (at most 4 scans a tick): propellers and a warhead. */
function kit(w, budget) {
  const k = state.kit[w.id];
  if (k !== undefined && k.parts === w.parts) return k;
  // Out of scans this tick: what it had, or a whole wasp until it is looked at.
  if (budget.left === 0) return k !== undefined ? k : { parts: -1, props: 2, warhead: true };
  budget.left--;
  const list = scan(w.id);
  if (list === null) return k !== undefined ? k : { parts: -1, props: 2, warhead: true };
  let props = 0;
  let warhead = false;
  for (const p of list) {
    if (p.type === 'propeller') props++;
    if (p.type === 'warhead') warhead = true;
  }
  const fresh = { parts: w.parts, props, warhead };
  state.kit[w.id] = fresh;
  return fresh;
}

/** Flies wasp w toward (gx, gy): a lean that gives the push it needs sideways, and the throttle that holds it up. */
function fly(w, gx, gy, hard, props) {
  const k = hard ? 2 : 1;
  const ax = clamp(1.2 * k * (gx - w.pos.x) - 1.8 * w.vel.x, -8 * k, 8 * k);
  const ay = clamp(1.5 * k * (gy - w.pos.y) - 2 * w.vel.y, -6, 6 * k);
  const fy = ay + 9.81;
  const want = clamp(Math.atan2(-ax, Math.max(fy, 1)), -lean, lean);
  const thrust = (w.mass * fy) / Math.max(Math.cos(w.angle), 0.5);
  drive(w.id, 'propeller', 'throttle', clamp(thrust / (Math.max(props, 1) * lift), 0, 1));
  drive(w.id, 'gyro', 'spin', clamp(-(6 * (want - w.angle) - 2 * w.angVel), -1, 1));
}

/** Where place i of n is right now: in the ring (1), the wall (2), or the half ring over the target (3, `at`). */
function place(mode, i, n, home, r, at) {
  if (mode === 3) {
    const a = (Math.PI * (i + 0.5)) / n;
    const since = time - state.attackFrom - 1.5 * i;
    const close = Math.max(0, 30 - 6 * Math.max(0, since));
    return { x: at.x + close * Math.cos(a), y: at.y + 2 + close * Math.sin(a), close };
  }
  if (mode === 1) {
    const a = (2 * Math.PI * i) / n + 0.1 * time;
    return { x: home.x + r * Math.cos(a), y: home.y + r * Math.sin(a) };
  }
  // Columns of up to 10, 7 m apart and 6 m between wasps, sweeping 40 m either side of the nest.
  return { x: self.pos.x + 40 * Math.sin(0.2 * time) + 7 * Math.floor(i / 10), y: self.pos.y + 12 + 6 * (i % 10) };
}

function tick() {
  if (!state.released && self.age > 0.2) {
    set('dock', 'fire', 1);
    state.released = true;
  }
  for (let m = 0; m <= 4; m++) if (keys.pressed(String(m))) state.key = m;
  const wasps = remotes();
  // A stable order: the wasps keep their places in a formation as long as they live.
  wasps.sort((a, b) => a.id - b.id);
  let enemy = null;
  for (const c of contacts) if (c.side === 'enemy' && c.core) {
    enemy = c;
    break;
  }
  let mode = state.key;
  if (mode === 0) mode = self.age < ringFor ? 1 : self.age < ringFor + wallFor || !enemy ? 2 : 3;
  if (mode === 3 && !enemy) mode = 2;
  if (mode === 3 && state.attackFrom < 0) state.attackFrom = time;
  if (mode !== 3) state.attackFrom = -1;
  const said = NAMES[mode] + ' ' + wasps.length;
  if (said !== state.said) log('wasps: ' + NAMES[mode] + ', ' + wasps.length + ' in reach');
  state.said = said;

  const n = wasps.length;
  const home = { x: self.pos.x, y: self.pos.y + height };
  const r = Math.max(ring, (n * 6) / (2 * Math.PI));
  // Places in the formation, handed out again when it changes or a wasp is lost: wasps and places both in order along
  // the formation's long side (across for the ring, up for the wall), so their paths to them do not cross.
  if (state.mode !== mode || state.count !== n) {
    const along = (p) => (mode === 2 ? p.y : p.x);
    const places = [];
    for (let i = 0; i < n; i++) places.push({ i, k: along(place(mode, i, n, home, r, enemy ? enemy.pos : home)) });
    places.sort((a, b) => a.k - b.k || a.i - b.i);
    const order = wasps.map((w) => ({ w, k: along(w.pos) })).sort((a, b) => a.k - b.k || a.w.id - b.w.id);
    state.slot = {};
    order.forEach((o, j) => (state.slot[o.w.id] = places[j].i));
    state.mode = mode;
    state.count = n;
  }
  const budget = { left: 4 };
  for (let j = 0; j < n; j++) {
    const w = wasps[j];
    const has = kit(w, budget);
    const i = state.slot[w.id] ?? j;
    if (state.hold[w.id] === undefined || mode !== 4) state.hold[w.id] = { x: w.pos.x, y: w.pos.y };
    if (mode === 1 || mode === 2) {
      const p = place(mode, i, n, home, r);
      fly(w, p.x, p.y, false, has.props);
    } else if (mode === 3 && !has.warhead) {
      // Nothing to attack with: it waits over the nest.
      fly(w, home.x + 3 * (i - n / 2), home.y, false, has.props);
    } else if (mode === 3) {
      // From a half ring over the target, each closing in at 6 m/s, 1.5 s after the one before it.
      const p = place(mode, i, n, home, r, enemy.pos);
      fly(w, p.x, p.y, p.close < 12, has.props);
      const d = Math.hypot(w.pos.x - enemy.pos.x, w.pos.y - enemy.pos.y);
      if (d < 25) drive(w.id, 'warhead', 'arm', 1);
      if (d < 3) drive(w.id, 'warhead', 'detonate', 1);
    } else {
      const h = state.hold[w.id];
      fly(w, h.x, h.y, false, has.props);
    }
  }
}
