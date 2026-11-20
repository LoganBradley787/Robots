// Morph's guard (round 7b, 2026-11-20): a 29 kg escort with a laser turret on each end, made in a fabricator bay and
// let go to screen the robot that made it (its mother) from what comes at it. Its lasers are Morph's lasers script:
// something light coming at it (a missile, under `light` kg) is burned first, then whatever else is in reach.
// - Woken (let go by a bay, or deployed alone): straight up `clearDist` m at full power, the first `clearWalls` m at the
//   tilt it was let go at.
// - Its mother: the heaviest friend with a live core it sees (a jam hides nothing within 150 m, so it sees its mother
//   in her own bubble from where it flies). The robot that let it go may send `{ slot }` (1 or -1: which side of the
//   line to the threat it takes).
// - Where it flies: `ahead` m out from its mother toward the threat and `aside` m off that line on its slot's side (off
//   the line, so its mother's guns have their line). The threat is what is coming at her (light enemies closing in),
//   else the heaviest enemy it sees, else nothing: then it holds `aside` m beside her and `over` m up. It matches her
//   speed, keeps `space` m from friends near it, and never goes under `floor` m.
// - Mother lost for `memory` s: it holds where it is.
// Under 30 kg on purpose: a launcher that sends salvos at ships (Mirage's guards) leaves it alone.

const climb = param('climb', 14, { min: 1, max: 60 }); // m/s, fastest climb or sink it asks for
const lift = param('lift', 120, { min: 10, max: 1000 }); // N, one propeller's full push (the propeller part)
const gyroTorque = param('gyroTorque', 40, { min: 0, max: 1000 }); // N m, the gyro's full torque (the gyro part)
const lean = (param('lean', 45, { min: 0, max: 75 }) * Math.PI) / 180; // most it leans, degrees
const diveLean = (param('diveLean', 70, { min: 0, max: 88 }) * Math.PI) / 180; // most it leans while asked to go down, degrees
const steer = param('steer', 0.08, { min: 0.01, max: 0.5 }); // radians of lean per m/s it is off the sideways speed it wants
const margin = param('margin', 0.7, { min: 0.1, max: 1 }); // share of its turning or climbing power it plans braking on
const speed = param('speed', 55, { min: 1, max: 80 }); // m/s, fastest it flies
const brake = param('brake', 6, { min: 1, max: 40 }); // m/s^2 it plans to brake at when closing
const clearDist = param('clearDist', 12, { min: 0, max: 50 }); // m it climbs straight up after waking, before it steers
const clearWalls = param('clearWalls', 5, { min: 0, max: 20 }); // m it moves holding the tilt it was let go at (out of a bay)
const ahead = param('ahead', 30, { min: 0, max: 200 }); // m out from its mother toward the threat
const aside = param('aside', 35, { min: 12, max: 200 }); // m off the line from its mother to the threat
const over = param('over', 25, { min: -100, max: 200 }); // m over its mother with no threat
const slot0 = param('slot', 1, { min: -1, max: 1 }); // deployed alone: which side of the line it takes
const closing = param('closing', 10, { min: 0, max: 500 }); // m/s: a light enemy coming at its mother this fast is a threat
const light = param('light', 30, { min: 0, max: 1000 }); // kg: enemies lighter than this are missiles and drones
const memory = param('memory', 5, { min: 0, max: 60 }); // s it keeps its mother's last place after losing her
const space = param('space', 12, { min: 0, max: 50 }); // m it keeps from friendly robots near it
const floor = param('floor', 20, { min: 5, max: 200 }); // m over the ground it never goes under

const g = 9.81;

function setup() {
  state.slot = slot0 >= 0 ? 1 : -1;
  for (const m of inbox) if (m.data && typeof m.data.slot === 'number') state.slot = m.data.slot < 0 ? -1 : 1;
  state.startY = self.pos.y;
  state.startX = self.pos.x;
  state.startAngle = self.angle;
  state.saidAt = -99;
}

/** The drone as a body that turns: moment of inertia and propeller lever arms, from every part still attached. */
function body() {
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  const along = (p) => (p.pos.x - self.pos.x) * c + (p.pos.y - self.pos.y) * s;
  const across = (p) => -(p.pos.x - self.pos.x) * s + (p.pos.y - self.pos.y) * c;
  let mass = 0;
  let mu = 0;
  let mv = 0;
  for (const p of parts) {
    mass += p.mass;
    mu += p.mass * along(p);
    mv += p.mass * across(p);
  }
  const cu = mass > 0 ? mu / mass : 0;
  const cv = mass > 0 ? mv / mass : 0;
  let inertia = 0;
  for (const p of parts) inertia += p.mass * ((along(p) - cu) ** 2 + (across(p) - cv) ** 2 + 1 / 6);
  let sum = 0;
  let split = 0;
  let right = 0;
  let left = 0;
  for (const p of parts) {
    if (p.type !== 'propeller') continue;
    const u = along(p) - cu;
    sum += u;
    split += p.tags.includes('rprop') ? u : -u;
    if (u > 0) right += u;
    else left -= u;
  }
  return { inertia, sum, split, right, left };
}

/** Flies toward a sideways speed `vx` and a climb speed `vy`, or holding the tilt `angle` when given. */
function fly(vx, vy, angle) {
  const props = parts.filter((p) => p.type === 'propeller').length;
  const up = Math.max(1, props * lift * Math.max(0.3, Math.cos(self.angle)));
  const rise = Math.max(0.5, up / self.mass - g);
  const upward = clamp(5 * (vy - self.vel.y), -g, rise);
  let throttle = clamp((self.mass * (g + upward)) / Math.max(up, 1e-9), 0, 1);
  const across = clamp(3 * (vx - self.vel.x), -15, 15);
  const along = -Math.sin(self.angle) * across + Math.cos(self.angle) * (g + upward);
  let sideways = clamp((self.mass * along) / Math.max(1, props * lift), 0, 1);
  const c = Math.cos(self.angle);
  if (upward < 0 && c > 0.05) sideways = Math.min(sideways, (self.mass * (g + upward + 0.5 * g)) / (c * props * lift));
  throttle = Math.max(throttle, sideways);
  const most = upward < 0 ? Math.max(lean, diveLean) : lean;
  const want = angle !== undefined ? angle : clamp(-steer * (vx - self.vel.x), -most, most);
  const off = want - self.angle;
  const b = body();
  const ccw = lift * b.right + gyroTorque;
  const cw = lift * b.left + gyroTorque;
  const stopping = off >= 0 ? cw : ccw;
  const spinUp = (margin * stopping) / Math.max(1, b.inertia);
  const spin = Math.sign(off) * Math.min(Math.sqrt(2 * spinUp * Math.abs(off)), 6 * Math.abs(off));
  const torque = clamp((b.inertia * (spin - self.angVel)) / (4 * dt), -cw, ccw);
  const gyro = clamp(torque, -gyroTorque, gyroTorque);
  let base = throttle;
  let diff = 0;
  for (let i = 0; i < 4; i++) {
    diff = b.split !== 0 ? (torque - gyro - lift * base * b.sum) / (lift * b.split) : 0;
    const d = Math.abs(diff);
    base = d >= 0.5 ? 0.5 : clamp(throttle, d, 1 - d);
  }
  set('lprop', 'throttle', clamp(base - diff, 0, 1));
  set('rprop', 'throttle', clamp(base + diff, 0, 1));
  set('stab', 'spin', gyroTorque > 0 ? clamp(-gyro / gyroTorque, -1, 1) : 0);
}

/** A speed toward `d` m off that it can still stop in, up to `most`. */
function toward(d, most) {
  return Math.sign(d) * Math.min(most, Math.sqrt(2 * brake * margin * Math.abs(d)), 0.8 * Math.abs(d));
}

/** Goes to the point (x, y), matching a speed (vx, vy) there, kept apart from friends and over the floor. */
function goTo(x, y, vx = 0, vy = 0) {
  let wx = vx + toward(x - self.pos.x, speed);
  let wy = vy + toward(Math.max(y, floor) - self.pos.y, climb);
  for (const c of contacts) {
    if (c.side !== 'friend' || c.distance >= space || c.distance < 0.01) continue;
    const push = 8 * (1 - c.distance / space);
    wx += (Math.sign(self.pos.x - c.pos.x) || 1) * push;
    wy += (Math.sign(self.pos.y - c.pos.y) || 1) * push * 0.5;
  }
  if (self.pos.y < floor) wy = Math.max(wy, 3);
  fly(clamp(wx, -speed, speed), clamp(wy, -climb, climb));
}

/** Its mother: the friend it had while still seen, else the heaviest friend with a live core. */
function mother() {
  let m = contacts.find((c) => c.id === state.mom && c.side === 'friend' && c.core);
  if (!m) {
    for (const c of contacts) if (c.side === 'friend' && c.core && c.mass >= light && (!m || c.mass > m.mass)) m = c;
  }
  if (m) {
    state.mom = m.id;
    state.momAt = { x: m.pos.x, y: m.pos.y, vx: m.vel.x, vy: m.vel.y, at: time };
  }
  return m;
}

/** What threatens her: light enemies closing in on her (their middle), else the heaviest enemy; null for nothing. */
function threat(m) {
  let n = 0;
  let x = 0;
  let y = 0;
  let big = null;
  for (const c of contacts) {
    if (c.side !== 'enemy' || !c.core) continue;
    if (c.mass >= light) {
      if (!big || c.mass > big.mass) big = c;
      continue;
    }
    const rx = c.pos.x - m.pos.x;
    const ry = c.pos.y - m.pos.y;
    const d = Math.max(1, Math.hypot(rx, ry));
    if (d > 900 || -((c.vel.x - m.vel.x) * rx + (c.vel.y - m.vel.y) * ry) / d < closing) continue;
    n++;
    x += c.pos.x;
    y += c.pos.y;
  }
  if (n > 0) {
    if (time - state.saidAt > 10) {
      log(`screening: ${n} coming at its mother`);
      state.saidAt = time;
    }
    return { x: x / n, y: y / n };
  }
  return big ? { x: big.pos.x, y: big.pos.y } : null;
}

function tick() {
  if (!state.cleared) {
    const left = state.startY + clearDist - self.pos.y;
    if (left > 0 && self.vel.y * Math.max(0, self.vel.y) < 2 * g * left) {
      fly(0, climb, Math.hypot(self.pos.x - state.startX, self.pos.y - state.startY) < clearWalls ? state.startAngle : undefined);
      return;
    }
    state.cleared = true;
  }
  const m = mother();
  if (!m) {
    const l = state.momAt;
    if (l && time - l.at < memory) {
      const k = time - l.at;
      goTo(l.x + l.vx * k + state.slot * aside, l.y + l.vy * k + over);
    } else goTo(self.pos.x, self.pos.y);
    return;
  }
  const t = threat(m);
  if (!t) {
    goTo(m.pos.x + state.slot * aside, m.pos.y + over, m.vel.x, m.vel.y);
    return;
  }
  const rx = t.x - m.pos.x;
  const ry = t.y - m.pos.y;
  const d = Math.max(1, Math.hypot(rx, ry));
  const ux = rx / d;
  const uy = ry / d;
  // Off the line on its slot's side: the normal that points up for slot 1 (or right when the line is straight up).
  let nx = -uy;
  let ny = ux;
  if (ny < 0 || (ny === 0 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  const a = Math.min(ahead, 0.4 * d);
  goTo(m.pos.x + ux * a + nx * aside * state.slot, m.pos.y + uy * a + ny * aside * state.slot, m.vel.x, m.vel.y);
}
