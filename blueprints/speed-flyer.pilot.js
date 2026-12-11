// Speed flyer pilot: flat out one way, swing over through upright, flat out the other way.
// Every booster points the same way. It hovers standing on them and sprints by leaning them over to about 80 degrees
// (just enough push left pointing up to hold its height), so turning around is one swing through upright, the
// boosters braking on the way. Speed is set by air drag: every cell drags the same, so every cell that does not push
// costs speed (see docs/speed-flyer.md).
// Keys: D sprints right, A sprints left, neither brakes to a stop and hovers. W and S move the height.
// G starts the demo (sprint, stop, sprint back, forever); any of W A S D hands it back to you.
// It drives the parts tagged `main` (anything with a throttle), reading their strength, place and direction live.

const height = param('height', 40, { min: 5, max: 240 }); // m above the ground it flies at; W and S move it
const demo = param('demo', 1, { min: 0, max: 1 }); // 1: deployed, it flies the demo on its own; 0: it waits for your keys
const span = param('span', 1200, { min: 50, max: 20000 }); // demo: m either side of where it started before it brakes
const pause = param('pause', 1, { min: 0, max: 10 }); // demo: s it hovers, stopped, at each end before sprinting back
const climb = param('climb', 15, { min: 1, max: 60 }); // m/s the height moves while W or S is held
const turnRate = param('turnRate', 6, { min: 0.5, max: 8 }); // rad/s, the fastest it swings over
const brake = param('brake', 4, { min: 0.5, max: 10 }); // how hard it brakes near a stop: m/s/s for each m/s it still moves

const G = 9.81;

function setup() {
  state.brake = undefined;
  state.target = height;
  state.home = self.pos.x;
  state.mode = demo >= 0.5 ? 'demo' : 'manual';
  state.dir = 1;
  state.phase = 'sprint';
  state.top = 0;
  state.lastWant = 0;
}

/** Where the robot's weight is, how hard it is to turn, and each pusher's lever, all from the parts as they are now. */
function measure() {
  let m = 0;
  let cx = 0;
  let cy = 0;
  for (const p of parts) {
    const pm = p.mid; // its middle, not its first cell (p.mid, 2026-12-01)
    m += p.mass;
    cx += p.mass * pm.x;
    cy += p.mass * pm.y;
  }
  cx /= m;
  cy /= m;
  let inertia = 0;
  for (const p of parts) {
    const pm = p.mid;
    const dx = pm.x - cx;
    const dy = pm.y - cy;
    inertia += p.mass * (dx * dx + dy * dy + 1 / 6);
  }
  const eng = [];
  let fx = 0;
  let fy = 0;
  let tmax = 0;
  let s2 = 0;
  for (const p of parts) {
    if (!p.tags.includes('main') || p.in.throttle === undefined || !p.spec.config.maxForce) continue;
    const a = p.angle + ((p.rot + (p.spec.acts ?? 90)) * Math.PI) / 180;
    const f = p.spec.config.maxForce;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    // Torque about the center of mass at full throttle, counterclockwise positive.
    const tq = f * ((p.pos.x - cx) * uy - (p.pos.y - cy) * ux);
    eng.push({ id: p.id, tq });
    fx += f * ux;
    fy += f * uy;
    tmax += f;
    s2 += tq * tq;
  }
  return { m, inertia, eng, tmax, s2, phi: Math.atan2(fy, fx) };
}

function tick() {
  const r = measure();
  if (r.eng.length === 0 || r.tmax <= 0) {
    if (!state.warned) log('speed flyer: nothing tagged main pushes, so it cannot fly');
    state.warned = true;
    return;
  }
  const x = self.pos.x;
  const vx = self.vel.x;
  const vy = self.vel.y;
  const speed = Math.sqrt(vx * vx + vy * vy);

  // Who flies: the demo until a key is touched, then you; G gives it back to the demo.
  if (keys.pressed('g')) {
    state.mode = 'demo';
    state.home = x;
    state.dir = vx < 0 ? -1 : 1;
    state.phase = 'sprint';
  }
  const kw = keys.down('w');
  const ks = keys.down('s');
  const ka = keys.down('a');
  const kd = keys.down('d');
  if (kw || ks || ka || kd) state.mode = 'manual';
  if (kw) state.target += climb * dt;
  if (ks) state.target -= climb * dt;
  state.target = clamp(state.target, 3, 240);

  let want = 0; // +1 flat out right, -1 flat out left, 0 brake and hover
  if (state.mode === 'manual') {
    want = kd && !ka ? 1 : ka && !kd ? -1 : 0;
  } else {
    if (state.phase === 'sprint') {
      want = state.dir;
      if (state.dir * (x - state.home) > span) state.phase = 'stop';
    }
    if (state.phase === 'stop') {
      want = 0;
      if (speed < 1) {
        state.phase = 'wait';
        state.waitFrom = time;
      }
    }
    if (state.phase === 'wait') {
      want = 0;
      if (time - state.waitFrom >= pause) {
        state.dir = -state.dir;
        state.phase = 'sprint';
      }
    }
  }

  // What it reports: the top speed of each sprint, and how long and how far each brake to a standstill took.
  state.top = Math.max(state.top, Math.abs(vx));
  if (want !== state.lastWant) {
    if (state.lastWant !== 0) log(`sprint ${state.lastWant > 0 ? 'right' : 'left'}: top ${state.top.toFixed(1)} m/s`);
    state.lastWant = want;
    state.top = Math.abs(vx);
    if (state.brake && want === Math.sign(state.brake.v)) state.brake = undefined;
    if (!state.brake && want !== Math.sign(vx) && Math.abs(vx) > 20) state.brake = { t: time, x, v: vx };
  }
  if (state.brake && vx * Math.sign(state.brake.v) <= 0) {
    log(`braked from ${Math.abs(state.brake.v).toFixed(0)} m/s to 0 in ${(time - state.brake.t).toFixed(2)} s and ${Math.abs(x - state.brake.x).toFixed(0)} m`);
    state.brake = undefined;
  }

  // The push it wants: enough up to hold the height (never pointing down, so every swing goes through upright),
  // and the rest along the way it is going, or against its speed to stop.
  const ay = clamp(1.0 * (state.target - self.pos.y) - 1.8 * vy, -0.7 * G, 1.5 * G);
  const fy = clamp(r.m * (G + ay), 0.3 * r.m * G, 0.9 * r.tmax);
  const room = Math.sqrt(r.tmax * r.tmax - fy * fy);
  const fx = clamp(want !== 0 ? want * r.tmax : r.m * -brake * vx, -room, room);

  // Swing the pushers toward that push, measured from upright so the swing never passes through pointing down.
  const up = Math.PI / 2;
  const psiWant = Math.atan2(fy, fx) - up;
  let psi = r.phi - up;
  while (psi > Math.PI) psi -= 2 * Math.PI;
  while (psi < -Math.PI) psi += 2 * Math.PI;
  const err = psiWant - psi;
  const spinWant = clamp(3 * err, -turnRate, turnRate);
  const torque = r.inertia * 10 * (spinWant - self.angVel);

  // Throttle: the wanted push along the way they point now, with one side opened and the other closed to turn.
  // Mid-swing, pointing more upright than it wants, the push along them would mostly lift: it is capped so the lift
  // is what the height asks for (and half its weight more), so it turns there instead of shooting up.
  let along = fx * Math.cos(r.phi) + fy * Math.sin(r.phi);
  if (Math.sin(r.phi) > 0.05) along = Math.min(along, (fy + 0.5 * r.m * G) / Math.sin(r.phi));
  const lambda = r.s2 > 0 ? torque / r.s2 : 0;
  let hi = 0;
  let lo = 0;
  for (const e of r.eng) {
    const d = lambda * e.tq;
    if (d > hi) hi = d;
    if (d < lo) lo = d;
  }
  // The turn comes first: it is scaled to fit between 0 and 1, the push is lowered to leave it room at the top, and
  // a little push (half at most) is allowed just to turn with.
  let scale = hi - lo > 1 ? 1 / (hi - lo) : 1;
  let base = clamp(along / r.tmax, 0, 1);
  base = Math.max(base, Math.min(-lo * scale, 0.5));
  base = Math.min(base, 1 - hi * scale);
  if (lo < 0) scale = Math.min(scale, base / -lo);
  for (const e of r.eng) set(e.id, 'throttle', clamp(base + scale * lambda * e.tq, 0, 1));
}
