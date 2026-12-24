// Draft.
const top = param('top', 4, { min: 1, max: 12 }); // m/s it jogs at
const push = param('push', 0.26, { min: 0.1, max: 0.6 }); // s a foot stays down
const air = param('air', 0.16, { min: 0, max: 0.5 }); // s both feet are off the ground
const stand = param('stand', 0.9, { min: 0.6, max: 0.98 }); // hip height as a share of the leg
const lift = param('lift', 0.22, { min: 0, max: 0.5 }); // how high a foot folds up in its swing, share of the leg
const place = param('place', 0.3, { min: 0, max: 1 }); // s: extra foot distance per m/s too fast
const accel = param('accel', 3, { min: 0.5, max: 10 }); // m/s^2
const kp = param('kp', 20, { min: 0, max: 100 }); // m/s^2 of hull per radian of tilt
const kd = param('kd', 4, { min: 0, max: 50 });
const gp = param('gp', 6, { min: 0, max: 40 });
const gd = param('gd', 1, { min: 0, max: 10 });
const lean = param('lean', 0, { min: -0.3, max: 0.3 });
const back = param('back', 0.6, { min: 0, max: 1.5 }); // how much of the ground speed a foot matches as it lands
const pop = param('pop', 1, { min: 0, max: 2 });
const quick = param('quick', 1, { min: 0.4, max: 1.2 });
const hold = param('hold', 0.1, { min: 0, max: 1 });
const A = param('A', 0.3, { min: 0, max: 0.5 });
const B = param('B', 0.75, { min: 0.5, max: 1 });
const ff = param('ff', 0.1, { min: 0, max: 0.6 });
const clear = param('clear', 0.1, { min: 0, max: 0.4 });
const grip = param('grip', 3, { min: 0, max: 10 });
const rise = param('rise', 1, { min: 0, max: 5 });
const gap = param('gap', 1, { min: 0, max: 5 });
const own = param('own', 0.2, { min: 0, max: 1 });
const brake = param('brake', 2.5, { min: 0.5, max: 10 });
const split = param('split', 0, { min: -1, max: 1 });
const cone = param('cone', 1, { min: 0.2, max: 3 });
const face = param('face', 1, { min: -1, max: 1 });
const debug = param('debug', 0, { min: 0, max: 1 });
const G = 9.81;
const HALF = 0.5;

function setup() {
  state.v = 0;
  state.mode = 'stand';
  state.facing = face;
}

/** A smooth path from p0 (slope m0) to p1 (slope m1), u from 0 to 1. */
function curve(p0, m0, p1, m1, u) {
  const q = u * u;
  const c = q * u;
  return (2 * c - 3 * q + 1) * p0 + (c - 2 * q + u) * m0 + (3 * q - 2 * c) * p1 + (c - q) * m1;
}

function find() {
  const legs = [];
  for (const h of parts) {
    if (!h.tags.includes('hip')) continue;
    const k = parts.find((p) => p.on === h.id && p.tags.includes('knee'));
    if (!k) continue;
    let foot = null;
    let far = -1;
    for (const p of parts) {
      if (p.on !== k.id) continue;
      const d = Math.hypot(p.mid.x - k.pos.x, p.mid.y - k.pos.y);
      if (d > far) { far = d; foot = p; }
    }
    if (!foot) continue;
    legs.push({ thigh: parts.find((p) => p.on === h.id && p !== k) ?? h, hip: h, knee: k, foot, l1: Math.hypot(k.pos.x - h.pos.x, k.pos.y - h.pos.y), l2: far, range: h.spec.config.range, krange: k.spec.config.range, fx: 0, fy: 0, down: false, bend: 1, x: h.pos.x - self.pos.x });
  }
  legs.sort((a, b) => a.x - b.x);
  return legs;
}

/** Thigh and shin angles (world, 0 straight down, counterclockwise) that put the sole at (x, y) from the hip. */
function ik(l, x, y, bend) {
  let s = l.shin ?? 0;
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const c = Math.cos(s);
    const n = Math.sin(s);
    const cx = x - HALF * n - Math.sign(s) * HALF * (1 - c);
    const cy = y + HALF * (c + Math.abs(n));
    const d = clamp(Math.hypot(cx, cy), Math.abs(l.l1 - l.l2) + 0.05, (l.l1 + l.l2) * 0.999);
    const b = -bend * Math.acos(clamp((d * d - l.l1 * l.l1 - l.l2 * l.l2) / (2 * l.l1 * l.l2), -1, 1));
    a = Math.atan2(cx, -cy) - Math.atan2(l.l2 * Math.sin(b), l.l1 + l.l2 * Math.cos(b));
    s = a + b;
  }
  l.shin = s;
  return { a, b: s - a };
}

/** Where the sole is now, from the foot's place: the inverse of the rolling in ik(). */
function sole(l) {
  const m = l.foot.mid;
  const s = l.foot.angle;
  return { x: m.x + HALF * Math.sin(s) + Math.sign(s) * HALF * (1 - Math.cos(s)), y: m.y - HALF * (Math.cos(s) + Math.abs(Math.sin(s))) };
}

function tick() {
  if (!state.legs || state.count !== parts.length) {
    state.legs = find();
    state.count = parts.length;
  }
  const legs = state.legs;
  if (legs.length < 1) return;
  let m = 0, cx = 0, cy = 0, hx = 0, hy = 0;
  for (const p of parts) {
    const q = p.mid;
    m += p.mass; cx += p.mass * q.x; cy += p.mass * q.y;
  }
  cx /= m; cy /= m;
  for (const l of legs) { hx += l.hip.pos.x / legs.length; hy += l.hip.pos.y / legs.length; }
  const last = state.last ?? { cx, cy, hy };
  const vel = (state.vel = lerp(state.vel ?? 0, (cx - last.cx) / dt, 0.4));
  const vy = (state.vy = lerp(state.vy ?? 0, (hy - last.hy) / dt, 0.6));
  state.last = { cx, cy, hy };
  const want = (keys.down('d') ? 1 : 0) - (keys.down('a') ? 1 : 0);
  const rate = (want * state.v > 0 || state.v === 0 ? accel : brake) * dt;
  state.v += clamp(want * top - state.v, -rate, rate);
  const v = state.v;
  const th = self.angle;
  const w = self.angVel;
  const reach = legs[0].l1 + legs[0].l2 + HALF;
  const H = stand * reach;
  state.H = H;
  const err = th - lean * clamp(v / 3, -1, 1);
  const ge = G * (push + air) / push;
  const lam = Math.sqrt(ge / H);
  for (const l of legs) {
    const s = sole(l);
    l.vy = l.at ? (s.y - l.at.y) / dt : 0;
    l.vx = l.at ? (s.x - l.at.x) / dt : 0;
    l.at = s;
  }
  const side = (i) => (legs.length > 1 ? (i === 0 ? -1 : 1) : 0);
  if (state.mode === 'stand') {
    if (want !== 0) {
      state.mode = 'jog';
      state.on = want > 0 || legs.length < 2 ? 0 : 1;
      legs.forEach((l) => { l.from = l.at.x - cx; l.fromY = 0; });
      land(legs[state.on], cx, hy, vel, 0);
    }
  }
  if (state.mode === 'jog') {
    state.t += dt;
    // The push ends when the hull has the speed up it needs for its time in the air, whatever the push took.
    if (state.down && ((state.t > 0.4 * push && vy >= state.up) || state.t > 2 * push || (state.t > 0.3 * push && Math.hypot(legs[state.on].hip.pos.x - legs[state.on].at.x, legs[state.on].hip.pos.y - legs[state.on].at.y) > 0.985 * reach))) {
      state.down = false;
      if (debug) log('  up', state.on, 'after', state.t.toFixed(2), 'at', (legs[state.on].at.x - cx).toFixed(2), 'ref', (-state.xr).toFixed(2), 'vel', vel.toFixed(2), 'ref', state.vr.toFixed(2), 'vy', vy.toFixed(2), 'h', (hy - legs[state.on].at.y).toFixed(2), 'tilt', (th * 57.3).toFixed(0), 'w', w.toFixed(1));
    }
    const next = (state.on + 1) % legs.length;
    const n = legs[next];
    if (state.t < 0) return;
    // Touchdown: the leg that was coming down has stopped falling while the hull still falls.
    const low = vy < 0 && n.at.y < state.ground + 0.05;
    const stopped = vy < -0.3 && Math.abs(n.vy) < 0.15 && Math.abs(n.vx) < 0.5;
    if (!state.down && state.off > 0.3 * air && (low || stopped)) {
      if (debug) log('td', next, 'after', (state.t).toFixed(2), 'off', state.off.toFixed(2), 'at', (n.at.x - cx).toFixed(2), 'plan', (n.xf ?? 0).toFixed(2), 'ny', (n.at.y).toFixed(2), 'vel', vel.toFixed(2), 'v', v.toFixed(2), 'vy', vy.toFixed(2), 'h', (hy - n.at.y).toFixed(2), 'H', H.toFixed(2), 'tilt', (th * 57.3).toFixed(0), 'w', w.toFixed(1));
      state.on = next;
      const o = legs[(next + 1) % legs.length];
      if (want === 0 && Math.abs(v) < 0.05 && Math.abs(vel) < 0.6 && Math.abs(th) < 0.15) state.mode = 'stand';
      else land(n, cx, hy, vel, vy);
    }
  }
  legs.forEach((l, i) => {
    let x, y;
    const bend = split ? (i === 0 ? split : -split) : state.facing;
    if (state.mode === 'stand') {
      x = hx + side(i) * 0.5 - l.hip.pos.x; y = -H;
      const j = ik(l, side(i) * 0.4, -H, bend);
      aim(l, j.a, j.b);
      return;
    }
    const on = i === state.on && state.down;
    if (on) {
      if (state.t > 0.06) state.ground = l.at.y;
      // The hull over the foot like a pendulum balanced on it, so the push goes through the middle of the weight and
      // does not turn it over; a tilt is taken out by pushing the foot forward or back.
      state.vr += (lam * lam * state.xr - clamp(kp * err + kd * w, -grip, grip)) * dt;
      state.xr += state.vr * dt;
      state.xr += clamp(cx - l.at.x - state.xr, -1, 1) * hold;
      x = cx - state.xr;
      const t = state.t;
      const up = state.up;
      const r = Math.min(t, push);
      y = -Math.min(0.99 * reach, state.h0 + ff + state.vy0 * r + (0.5 * (up - state.vy0) * r * r) / push + up * (t - r));
      l.from = l.at.x - cx;
      l.fromY = y + H;
      state.off = 0;
    } else {
      // The swing follows the gait, not its own clock: fold up while waiting for the other foot to land, pass the
      // hull while the other foot pushes, reach out for the ground once both are in the air.
      const T = push + 2 * air;
      let u;
      if (i === state.on) {
        state.off += dt;
        u = A * Math.min(1, state.off / air);
      } else u = state.down ? A + (B - A) * Math.min(1, state.t / push) : B + (1 - B) * Math.min(1, state.off / (air * quick));
      const xf = clamp((vel / lam) * Math.tanh(lam * push / 2) + place * clamp(vel - v, -gap, gap), -cone, cone) + (l.hip.pos.x - hx) * lerp(0.4, own, Math.min(1, Math.abs(v)));
      l.xf = xf;
      const slope = -vel * T * back;
      x = cx + curve(l.from, slope, xf, slope, u);
      if (u >= 1) x -= vel * back * Math.max(0, state.off - air * quick);
      y = -H + (1 - u) * (l.fromY ?? 0) + lift * reach * Math.sin(Math.PI * u) ** 2;
      // No foot but the pushing one touches the ground while the hull still rises.
      y = Math.max(y, state.ground + clamp(clear + 0.3 * vy, 0, 0.4) - hy);
    }
    l.y = y;
    const j = ik(l, x - l.hip.pos.x, y + (hy - l.hip.pos.y), bend);
    if (debug > 0.6 && time > 1.36 && time < 1.84 && i === 1) log(i, on ? 'ON' : 'sw', 'x', (x - cx).toFixed(2), 'y', y.toFixed(2), 'real', (l.at.x - cx).toFixed(2), (l.at.y - hy).toFixed(2), 'hip', (j.a - th).toFixed(2), 'aim', (l.hip.out.angle * l.range).toFixed(2), 'knee', j.b.toFixed(2), 'is', (l.foot.angle - l.thigh.angle).toFixed(2), 'hip is', (l.thigh.angle - th).toFixed(2), 'vy', vy.toFixed(2));
    aim(l, j.a - th, j.b);
  });
  set('gyro', 'spin', clamp(gp * err + gd * w, -1, 1));
}

function land(l, cx, hy, vel, vy) {
  state.t = 0;
  state.down = true;
  state.off = 0;
  state.ground ??= l.at.y;
  state.xr = cx - l.at.x;
  state.vr = vel;
  state.h0 = hy - l.at.y;
  // The speed up it leaves the ground with: enough for its time in the air, more when it sank low.
  state.up = clamp(0.5 * G * air * pop + rise * (state.H - state.h0), 0, 3);
  state.vy0 = vy;
}

function aim(l, a, b) {
  set(l.hip.id, 'target', clamp(a / l.range, -1, 1));
  set(l.knee.id, 'target', clamp(b / l.krange, -1, 1));
}
