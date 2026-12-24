// A two-legged jogger. D jogs right, A jogs left, let go to stop. W and S set the pace.
//
// One foot pushes while the other swings, and between pushes both feet are off the ground. Three rules keep it up:
//   1. Where the next foot lands sets the speed. Further ahead slows it, further back speeds it up (Raibert's rule).
//   2. While a foot pushes, the hull is steered along the path of a pendulum balanced on that foot, so the push goes
//      through the middle of the weight and does not turn the hull over. A tilt bends that path a little.
//   3. The gyro takes out what tilt is left.
// The left knee points left and the right knee points right, so both ways are the same gait and it never turns round.

const top = param('top', 4.36, { min: 1, max: 12, label: 'speed it aims for (m/s)' });
const accel = param('accel', 5.61, { min: 0.5, max: 10, label: 'speeding up (m/s2)' });
const brake = param('brake', 3.64, { min: 0.5, max: 10, label: 'slowing down (m/s2)' });

const push = param('push', 0.142, { min: 0.1, max: 0.6, label: 'time a foot pushes (s)' });
const air = param('air', 0.185, { min: 0, max: 0.5, label: 'time both feet are up (s)' });
const height = param('height', 0.952, { min: 0.6, max: 0.98, label: 'hip height (share of the leg)' });
const lift = param('lift', 0.142, { min: 0, max: 0.5, label: 'how high a foot swings (share of the leg)' });

const place = param('place', 0.676, { min: 0, max: 1, label: 'foot distance per m/s of wrong speed (s)' });
const most = param('most', 0.443, { min: 0, max: 5, label: 'most wrong speed it answers (m/s)' });
const stride = param('stride', 0.6, { min: 0.2, max: 3, label: 'furthest a foot reaches ahead (m)' });
const apart = param('apart', 1, { min: 0, max: 1, label: 'how much each foot stays under its own hip' });

const tiltPush = param('tiltPush', 50.2, { min: 0, max: 100, label: 'legs against tilt' });
const spinPush = param('spinPush', 3.17, { min: 0, max: 50, label: 'legs against spin' });
const pushMost = param('pushMost', 5.31, { min: 0, max: 10, label: 'most the legs do about it (m/s2)' });
const gyroTilt = param('gyroTilt', 15.7, { min: 0, max: 40, label: 'gyro against tilt' });
const gyroSpin = param('gyroSpin', 4.65, { min: 0, max: 10, label: 'gyro against spin' });
const gyro = param('gyro', 1, { min: 0, max: 1, label: 'gyro strength (0 is off)' });

const spring = param('spring', 0.762, { min: 0, max: 2, label: 'take-off speed against what the air time needs' });
const rise = param('rise', 1.39, { min: 0, max: 5, label: 'extra take-off speed per metre too low' });
const press = param('press', 0.125, { min: 0, max: 0.6, label: 'how far the leg aims past where it is (m)' });
const trust = param('trust', 0.244, { min: 0, max: 1, label: 'how fast the pendulum follows the real hull' });
const match = param('match', 0.537, { min: 0, max: 1.5, label: 'ground speed a landing foot matches' });
const quick = param('quick', 1.01, { min: 0.4, max: 1.2, label: 'when a foot is ready to land (share of the air time)' });
const tuck = param('tuck', 0.35, { min: 0, max: 0.5, label: 'share of the swing done by the other landing' });
const pass = param('pass', 0.675, { min: 0.5, max: 1, label: 'share of the swing done by the other take-off' });
const clear = param('clear', 0.0038, { min: 0, max: 0.4, label: 'how far a swinging foot keeps off the ground (m)' });
const ease = param('ease', 0.564, { min: 0, max: 20, label: 'how much it slows when it pitches forward (per rad past 0.1)' });
const plant = param('plant', 2.26, { min: 0.2, max: 4, label: 'slow enough to stop dead on both feet (m/s)' });
const near = param('near', 30, { min: 5, max: 500, label: 'hunting: turns back this close to its enemy (m)' });
const far = param('far', 70, { min: 5, max: 1000, label: 'hunting: comes closer from this far (m)' });
const hunt = param('hunt', 0, { min: 0, max: 1, label: '1: with no key held it jogs at what its radar sees' });
const debug = param('debug', 0, { min: 0, max: 1 });

const G = 9.81;
const HALF = 0.5; // half a foot, a 1 m square it rolls on

function setup() {
  state.v = 0; // the speed it means to have now
  state.pace = 1; // W and S, share of `top`
  state.mode = 'stand';
}

/** A smooth path from p0 (slope m0) to p1 (slope m1), u from 0 to 1. */
function curve(p0, m0, p1, m1, u) {
  const q = u * u;
  const c = q * u;
  return (2 * c - 3 * q + 1) * p0 + (c - 2 * q + u) * m0 + (3 * q - 2 * c) * p1 + (c - q) * m1;
}

/** The legs still in one piece, left to right: a hip, a knee hanging from it, and the part furthest from the knee. */
function findLegs() {
  const legs = [];
  for (const hip of parts) {
    if (!hip.tags.includes('hip')) continue;
    const knee = parts.find((p) => p.on === hip.id && p.tags.includes('knee'));
    if (!knee) continue;
    let foot = null;
    let far = -1;
    for (const p of parts) {
      if (p.on !== knee.id) continue;
      const d = Math.hypot(p.mid.x - knee.pos.x, p.mid.y - knee.pos.y);
      if (d > far) {
        far = d;
        foot = p;
      }
    }
    if (!foot) continue;
    legs.push({
      hip, knee, foot,
      side: state.sides[hip.id],
      thigh: Math.hypot(knee.pos.x - hip.pos.x, knee.pos.y - hip.pos.y),
      shin: far,
      roll: 0, // the angle the shin was last asked for, where solve() starts from
    });
  }
  return legs;
}

/**
 * Thigh and shin angles (0 straight down, counterclockwise) that put the sole at (x, y) from the hip, knee pointing to
 * the leg's own side. The foot is a square that rolls over its corner, so the sole depends on the angle: a few rounds.
 */
function solve(leg, x, y) {
  let shin = leg.roll;
  let thigh = 0;
  for (let i = 0; i < 4; i++) {
    const c = Math.cos(shin);
    const n = Math.sin(shin);
    const cx = x - HALF * n - Math.sign(shin) * HALF * (1 - c);
    const cy = y + HALF * (c + Math.abs(n));
    const d = clamp(Math.hypot(cx, cy), Math.abs(leg.thigh - leg.shin) + 0.05, (leg.thigh + leg.shin) * 0.999);
    const cosine = (d * d - leg.thigh * leg.thigh - leg.shin * leg.shin) / (2 * leg.thigh * leg.shin);
    const bend = -leg.side * Math.acos(clamp(cosine, -1, 1));
    thigh = Math.atan2(cx, -cy) - Math.atan2(leg.shin * Math.sin(bend), leg.thigh + leg.shin * Math.cos(bend));
    shin = thigh + bend;
  }
  leg.roll = shin;
  return { thigh, bend: shin - thigh };
}

/** Where the sole is now: the rolling of solve() the other way round. */
function soleOf(leg) {
  const m = leg.foot.mid;
  const s = leg.foot.angle;
  return {
    x: m.x + HALF * Math.sin(s) + Math.sign(s) * HALF * (1 - Math.cos(s)),
    y: m.y - HALF * (Math.cos(s) + Math.abs(Math.sin(s))),
  };
}

function aim(leg, thigh, bend) {
  set(leg.hip.id, 'target', clamp(thigh / leg.hip.spec.config.range, -1, 1));
  set(leg.knee.id, 'target', clamp(bend / leg.knee.spec.config.range, -1, 1));
}

/** Where the weight and the hips are, and how fast they move. */
function feel(legs) {
  let mass = 0, x = 0, hipX = 0, hipY = 0;
  for (const p of parts) {
    mass += p.mass;
    x += p.mass * p.mid.x;
  }
  x /= mass;
  for (const leg of legs) {
    hipX += leg.hip.pos.x / legs.length;
    hipY += leg.hip.pos.y / legs.length;
  }
  const last = state.last ?? { x, hipY };
  state.vx = lerp(state.vx ?? 0, (x - last.x) / dt, 0.4);
  state.vy = lerp(state.vy ?? 0, (hipY - last.hipY) / dt, 0.6);
  state.last = { x, hipY };
  for (const leg of legs) {
    const at = soleOf(leg);
    leg.vx = leg.at ? (at.x - leg.at.x) / dt : 0;
    leg.vy = leg.at ? (at.y - leg.at.y) / dt : 0;
    leg.at = at;
  }
  return { x, hipX, hipY, vx: state.vx, vy: state.vy, tilt: self.angle, spin: self.angVel };
}

/** Which way to jog at the closest enemy the radar sees: back and forth between `near` and `far` of it. */
function chase() {
  let foe;
  for (const c of contacts) if (c.side === 'enemy' && c.core && (!foe || c.distance < foe.distance)) foe = c;
  if (!foe) return 0;
  const side = foe.pos.x > self.pos.x ? 1 : -1;
  const away = Math.abs(foe.pos.x - self.pos.x);
  if (away > far) state.way = side;
  else if (away < near) state.way = -side;
  return state.way ?? side;
}

/** A foot has come down: plan its push. */
function land(leg, hull) {
  state.t = 0; // since it landed
  state.off = 0; // since the last push ended
  state.pushing = true;
  state.ground ??= leg.at.y;
  state.px = hull.x - leg.at.x; // the pendulum: the weight ahead of the foot, and its speed
  state.pv = hull.vx;
  state.h0 = hull.hipY - leg.at.y;
  state.up0 = hull.vy;
  // The speed up it leaves the ground with: enough for its time in the air, more when it has sunk.
  state.up = clamp(0.5 * G * state.air * spring + rise * (state.H - state.h0), 0, 3);
}

function tick() {
  if (state.count !== parts.length) {
    state.count = parts.length;
    // Which side of the hull each hip is on, looked at once, while it is whole and level.
    state.sides ??= Object.fromEntries(parts.filter((p) => p.tags.includes('hip')).map((p) => [p.id, p.pos.x < self.pos.x ? -1 : 1]));
    state.legs = findLegs();
    state.on = 0;
  }
  const legs = state.legs;
  if (legs.length < 1) return;
  const one = legs.length < 2; // a leg is gone: hop on the other
  const hull = feel(legs);
  const reach = legs[0].thigh + legs[0].shin + HALF;
  state.H = height * reach;
  state.air = air;

  const want = (keys.down('d') ? 1 : 0) - (keys.down('a') ? 1 : 0) || (hunt ? chase() : 0);
  state.pace = clamp(state.pace + ((keys.down('w') ? 1 : 0) - (keys.down('s') ? 1 : 0)) * 0.6 * dt, 0.4, 1);
  const rate = (want * state.v > 0 || state.v === 0 ? accel : brake) * dt;
  state.v += clamp(want * top * state.pace - state.v, -rate, rate);

  if (state.mode === 'stand' && (want !== 0 || one)) {
    state.mode = 'jog';
    state.on = want > 0 || one ? 0 : 1;
    for (const leg of legs) {
      leg.from = leg.at.x - hull.x;
      leg.fromY = 0;
    }
    land(legs[state.on], hull);
  }
  if (state.mode === 'stand') stand(legs);
  else jog(legs, hull, want, reach);

  // Spin is clockwise, tilt counterclockwise.
  set('gyro', 'spin', gyro * clamp(gyroTilt * hull.tilt + gyroSpin * hull.spin, -1, 1));
}

/** Two feet down and nothing moving: fixed angles, a statue. */
function stand(legs) {
  for (const leg of legs) {
    const a = solve(leg, leg.side * 0.4, -state.H);
    aim(leg, a.thigh, a.bend);
  }
}

function jog(legs, hull, want, reach) {
  state.t += dt;
  const foot = legs[state.on];
  if (state.pushing) {
    // The push ends when the hull has its speed up, however long that took, or when the leg is straight.
    const long = Math.hypot(foot.hip.pos.x - foot.at.x, foot.hip.pos.y - foot.at.y);
    if ((state.t > 0.4 * push && hull.vy >= state.up) || state.t > 2 * push || (state.t > 0.3 * push && long > 0.985 * reach)) {
      state.pushing = false;
      if (debug) log('up', state.on, 'after', state.t.toFixed(2), 'foot', (foot.at.x - hull.x).toFixed(2), 'v', hull.vx.toFixed(2), 'vy', hull.vy.toFixed(2), 'tilt', (hull.tilt * 57.3).toFixed(0));
    }
  }
  const next = (state.on + 1) % legs.length;
  const coming = legs[next];
  // It has landed when it is as low as the ground, or when it stopped while the hull still falls.
  const low = hull.vy < 0 && coming.at.y < state.ground + 0.05;
  const still = hull.vy < -0.3 && Math.abs(coming.vy) < 0.15 && Math.abs(coming.vx) < 0.5;
  if (!state.pushing && state.off > 0.3 * state.air && (low || still)) {
    if (debug) log('land', next, 'air', state.off.toFixed(2), 'foot', (coming.at.x - hull.x).toFixed(2), 'v', hull.vx.toFixed(2), 'of', state.v.toFixed(2), 'vy', hull.vy.toFixed(2), 'tilt', (hull.tilt * 57.3).toFixed(0));
    state.on = next;
    const calm = Math.abs(state.v) < 0.05 && Math.abs(hull.vx) < plant && Math.abs(hull.tilt) < 0.3;
    if (want === 0 && calm && legs.length > 1) {
      state.mode = 'stand';
      return stand(legs);
    }
    land(coming, hull);
  }

  // The stiffness of the pendulum: gravity as the pushing leg feels it, which also carries the time in the air.
  const lam = Math.sqrt((G * (push + state.air)) / push / state.H);
  legs.forEach((leg, i) => {
    const at = i === state.on && state.pushing ? pushFoot(leg, hull, lam, reach) : swingFoot(leg, i, hull, lam, reach, legs.length);
    const a = solve(leg, hull.x + at.x - leg.hip.pos.x, at.y + hull.hipY - leg.hip.pos.y);
    aim(leg, a.thigh - hull.tilt, a.bend);
  });
}

/** The foot on the ground: carry the hull along the pendulum's path and send it up. Both places are from the hull. */
function pushFoot(leg, hull, lam, reach) {
  if (state.t > 0.06) state.ground = leg.at.y;
  const righting = clamp(tiltPush * hull.tilt + spinPush * hull.spin, -pushMost, pushMost);
  state.pv += (lam * lam * state.px - righting) * dt;
  state.px += state.pv * dt;
  state.px += clamp(hull.x - leg.at.x - state.px, -1, 1) * trust;
  const r = Math.min(state.t, push);
  const climb = state.up0 * r + (0.5 * (state.up - state.up0) * r * r) / push + state.up * (state.t - r);
  const y = -Math.min(0.99 * reach, state.h0 + press + climb);
  leg.from = leg.at.x - hull.x;
  leg.fromY = y + state.H;
  state.off = 0;
  return { x: -state.px, y };
}

/**
 * The foot in the air. It follows the other foot, not a clock of its own: it folds up until the other lands, passes the
 * hull while the other pushes, and reaches for the ground once both are up.
 */
function swingFoot(leg, i, hull, lam, reach, count) {
  const ready = state.air * quick;
  let u;
  if (i === state.on) {
    state.off += dt;
    u = count > 1 ? tuck * Math.min(1, state.off / state.air) : Math.min(1, state.off / ready);
  } else {
    u = state.pushing ? tuck + (pass - tuck) * Math.min(1, state.t / push) : pass + (1 - pass) * Math.min(1, state.off / ready);
  }
  // Half a push ahead keeps the speed. Going too fast lands it further ahead, too slow further back.
  const even = (hull.vx / lam) * Math.tanh((lam * push) / 2);
  // Pitching forward, it stops asking for more speed and catches itself first.
  const pitch = Math.max(0, -hull.tilt * Math.sign(state.v) - 0.1);
  const wrong = clamp(hull.vx - state.v * Math.max(0, 1 - ease * pitch), -most, most);
  const own = (leg.hip.pos.x - hull.hipX) * lerp(0.4, apart, Math.min(1, Math.abs(state.v)));
  const goal = clamp(even + place * wrong, -stride, stride) + own;
  const slope = -hull.vx * (push + 2 * state.air) * match;
  let x = curve(leg.from, slope, goal, slope, u);
  if (u >= 1) x -= hull.vx * match * Math.max(0, state.off - ready);
  let y = -state.H + (1 - u) * (leg.fromY ?? 0) + lift * reach * Math.sin(Math.PI * u) ** 2;
  // Only the pushing foot touches the ground while the hull still rises.
  y = Math.max(y, state.ground + clamp(clear + 0.3 * hull.vy, 0, 0.4) - hull.hipY);
  return { x, y };
}
