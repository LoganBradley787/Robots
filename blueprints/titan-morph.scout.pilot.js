// Morph's scout (round 7b, 2026-11-20): a 14 kg drone with a radar and a radio, made in a fabricator bay and let go to
// find an enemy that hides in a jammer's bubble. A jam hides a robot only from sensors further than 150 m, so a scout
// that flies close enough sees it, and its radio puts what it sees into the contacts of every robot of its side with a
// radio within 1500 m. The scout fights nothing: it finds, and it stays to keep the enemy seen.
// - Woken (let go by a bay, or deployed alone): straight up `clearDist` m at full power, the first `clearWalls` m at the
//   tilt it was let go at, as the drone bombs do.
// - Where to look: the robot that let it go may send `{ x, h, dir, leg }` (a place to start, a height, which way to
//   sweep first, how far each way). Deployed alone it uses the params `gx`, `dir`, `high` and `leg`.
// - Searching: high (`high` m over the ground), in legs `leg` m either way of that place, so its radar passes within
//   150 m of whatever flies there.
// - Spotted (its own radar sees an enemy of `minMass` kg or more with a live core): it holds `watch` m off that enemy's
//   core and `under` m below it, on the side away from the rest of its body (its stern: what comes up from below at the
//   core does not cross it), matching its speed. Never level with the core: a scout that climbed to it while crossing
//   to the stern side flew into Mirage's 160 m hull and broke up. Lost from sight, it goes to where the enemy should be by now for `memory` s,
//   then searches again from there.
// - It keeps `space` m from friends near it, so two scouts do not stack.
// Flying is the gun drone bomb's: asked for a velocity, time-optimal leaning, balance from its parts, so it works flipped.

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
const high = param('high', 170, { min: 10, max: 400 }); // m over the ground it searches at
const leg = param('leg', 300, { min: 50, max: 2000 }); // m each way of the place it was sent that it sweeps
const gx = param('gx', 0, { min: -5000, max: 5000 }); // deployed alone: the x it searches round
const dir0 = param('dir', 1, { min: -1, max: 1 }); // deployed alone: which way it sweeps first
const watch = param('watch', 90, { min: 35, max: 145 }); // m off a spotted enemy's core it holds, sideways (a jam hides nothing within 150 m)
const under = param('under', 50, { min: 0, max: 100 }); // m under a spotted enemy's core it holds (clear of its hull)
const minMass = param('minMass', 40, { min: 0, max: 100000 }); // kg: lighter enemies (missiles, drones) are not what it looks for
const memory = param('memory', 10, { min: 0, max: 60 }); // s it goes to where a spotted enemy should be after losing it
const space = param('space', 12, { min: 0, max: 50 }); // m it keeps from friendly robots near it
const floor = param('floor', 20, { min: 5, max: 200 }); // m over the ground it never goes under

const g = 9.81;

function setup() {
  state.goal = { x: gx, h: high, dir: dir0 >= 0 ? 1 : -1, leg };
  for (const m of inbox) {
    const d = m.data;
    if (!d || typeof d.x !== 'number') continue;
    state.goal = { x: d.x, h: typeof d.h === 'number' ? d.h : high, dir: d.dir < 0 ? -1 : 1, leg: typeof d.leg === 'number' ? d.leg : leg };
  }
  state.startY = self.pos.y;
  state.startX = self.pos.x;
  state.startAngle = self.angle;
  state.legX = undefined;
  state.sweep = state.goal.dir;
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

/** The heaviest enemy with a live core that its own radar sees (not a friend's radio). */
function spotted() {
  let best = null;
  for (const c of contacts) {
    if (c.side !== 'enemy' || !c.core || c.mass < minMass) continue;
    if (!c.by.some((b) => b !== 'radio')) continue;
    if (!best || c.mass > best.mass) best = c;
  }
  return best;
}

function tick() {
  // Just woken: straight up at full power until it would coast the rest of the way up.
  if (!state.cleared) {
    const left = state.startY + clearDist - self.pos.y;
    if (left > 0 && self.vel.y * Math.max(0, self.vel.y) < 2 * g * left) {
      fly(0, climb, Math.hypot(self.pos.x - state.startX, self.pos.y - state.startY) < clearWalls ? state.startAngle : undefined);
      return;
    }
    state.cleared = true;
  }
  const t = spotted();
  if (t) {
    if (state.seenId !== t.id || time - state.saidAt > 20) {
      log(`spotted an enemy of ${Math.round(t.mass)} kg, ${Math.round(t.distance)} m off at x ${Math.round(t.pos.x)}, ${Math.round(t.pos.y)} up`);
      state.saidAt = time;
    }
    state.seenId = t.id;
    state.lostSaid = false;
    state.last = { x: t.pos.x, y: t.pos.y, vx: t.vel.x, vy: t.vel.y, at: time };
    // Its stern: the side of its core away from the middle of its mass.
    const side = Math.abs(t.pos.x - t.center.x) > 3 ? Math.sign(t.pos.x - t.center.x) : Math.sign(self.pos.x - t.pos.x) || 1;
    state.side = side;
    goTo(t.pos.x + side * watch, t.pos.y - under, t.vel.x, t.vel.y);
    return;
  }
  const l = state.last;
  if (l && time - l.at < memory) {
    const k = time - l.at;
    goTo(l.x + l.vx * k + (state.side ?? 1) * watch * 0.5, l.y + l.vy * k - under);
    return;
  }
  if (l && time - l.at >= memory && !state.lostSaid) {
    log(`lost it: searching from x ${Math.round(l.x)}`);
    state.lostSaid = true;
    state.goal.x = l.x;
    state.legX = undefined;
  }
  // Search: legs either way of the goal, high.
  const c0 = state.goal.x;
  if (state.legX === undefined) state.legX = c0 + state.sweep * state.goal.leg * 0.5;
  if (Math.abs(self.pos.x - state.legX) < 30) {
    state.sweep = -state.sweep;
    state.legX = c0 + state.sweep * state.goal.leg;
  }
  const lim = arena ? arena.x - 60 : Infinity;
  state.legX = clamp(state.legX, -lim, lim);
  goTo(state.legX, state.goal.h);
}
