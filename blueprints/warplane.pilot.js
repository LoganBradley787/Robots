// Warplane pilot: takes off, then makes gun runs on whatever it sees, on the ground or in the air.
// - It flies by its path, not its nose: it picks the way it wants to go, works out the pull that bends the path there
//   and holds the plane up, then the angle of attack that pull needs at this speed.
// - The tail does the work: every tick it adds up the lift of each wing cell at its place (read off the parts), so it
//   knows how far to turn the tail plates. Lose a wing cell or an engine and the sums change by themselves.
// - A run: dive or level at where the target will be, shoot, pull away, fly out, half loop back over the top, again
//   from the other side. The wing is the same both ways up, so it does not matter that it is now upside down.
// - Bombs go one after another when the next would land on a target on the ground, and only while the belly faces down
//   (upside down they would fall on the plane): on every other run.
// Keys take over while held: A turns it left around (counterclockwise), D the other way, F fires, B lets a bomb go, S idles the engines.
const floor = param('floor', 20, { min: 5, max: 200 }); // m: the lowest it dives to (its core: the wheels hang 8 m under it)
const outAt = param('outAt', 36, { min: 15, max: 200 }); // m: the height it flies in and out at, between dives
const cruise = param('cruise', 70, { min: 20, max: 400 }); // m: the height it flies at with nothing seen
const maxG = param('maxG', 6.5, { min: 1, max: 12 }); // the hardest pull it asks for, in g
const maxAoa = param('maxAoa', 12.5, { min: 2, max: 14 }); // degrees off the path, kept under the stall (14)
const turn = param('turn', 2.2, { min: 0.2, max: 5 }); // 1/s: how hard it turns toward the way it wants to go
const standoff = param('standoff', 380, { min: 50, max: 1000 }); // m: how far out it turns back for the next run
const steep = param('steep', 42, { min: 5, max: 80 }); // degrees: the steepest dive
const reach = param('reach', 210, { min: 30, max: 300 }); // m: how far off it opens fire
const roof = param('roof', 240, { min: 60, max: 5000 }); // m: it keeps its loops under this (and under the top of the arena)
const quick = param('quick', 6, { min: 1, max: 20 }); // 1/s: how fast the tail brings the nose round

const drag = param('drag', 0.0017, { min: 0, max: 0.05 }); // 1/m: the air's drag on a bomb (0.0025 a cell over its mass)

const G = 9.81;
const DEG = Math.PI / 180;

function wrap(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function setup() {
  state.phase = 'attack';
  state.passes = 0;
  state.home = self.pos.x;
}

// The plane as it is now: mass, balance, inertia and wing cells, measured along the nose from the core. Only looked at
// again when a part is lost.
function measure() {
  let m = 0;
  let x = 0;
  let y = 0;
  let nose = state.nose;
  for (const p of parts) {
    // The engines push the way the nose points (a plane deployed facing left is mirrored: its nose is not at angle 0).
    if (nose === undefined && p.tags.includes('engine')) nose = wrap(p.angle + (p.rot + p.spec.acts) * DEG - self.angle);
    m += p.mass;
    x += p.mass * p.mid.x;
    y += p.mass * p.mid.y;
  }
  x /= m;
  y /= m;
  const dir = self.angle + (nose || 0);
  const c = Math.cos(dir);
  const s = Math.sin(dir);
  const f = { count: parts.length, area: 0, s1: 0, s2: 0, t1: 0, tail: 0, held: 0, inertia: 0, lift: 5, push: 0, pushArm: 0, shell: 300 };
  const cells = [];
  for (const p of parts) {
    const ax = (p.mid.x - x) * c + (p.mid.y - y) * s; // ahead of the balance point
    const ay = (p.mid.y - y) * c - (p.mid.x - x) * s; // to the left of it
    f.inertia += p.mass * (ax * ax + ay * ay + 1 / 6);
    const conf = p.spec.config;
    if (conf && conf.area) {
      f.lift = conf.lift;
      f.area += conf.area;
      f.s1 += conf.area * ax;
      f.s2 += conf.area * ax * ax;
      cells.push({ id: p.id, ax, tail: p.tags.includes('tail'), area: conf.area, turn: conf.deflect * DEG });
    }
    if (p.tags.includes('engine')) {
      f.push += conf.maxForce;
      f.pushArm -= conf.maxForce * ay;
    }
    if (p.spec.gun) f.shell = p.spec.gun.speed;
  }
  // The cells it steers with: the tail, or with the tail shot off the back of the wing.
  let steer = cells.filter((w) => w.tail);
  if (steer.length === 0) steer = cells.filter((w) => w.ax < -1).sort((a, b) => a.ax - b.ax).slice(0, 4);
  for (const w of steer) {
    f.tail += w.area;
    f.t1 += w.area * w.ax * w.turn;
  }
  f.steer = steer.map((w) => w.id);
  // The tail pushes the other way from the wing to hold an angle: the wing area that costs.
  f.held = f.t1 !== 0 ? Math.abs((f.s1 / f.t1) * f.tail * 20 * DEG) : 0;
  state.nose = nose || 0;
  state.f = f;
}

function enemy() {
  let best;
  for (const c of contacts) if (c.side === 'enemy' && c.core && (!best || c.distance < best.distance)) best = c;
  return best;
}

// Whether a bomb let go now comes down on the target: its fall stepped forward, with the air's drag on it.
function lands(target) {
  const bomb = parts.find((p) => p.tags.includes('bomb'));
  if (!bomb) return false;
  let x = bomb.pos.x;
  let y = bomb.pos.y;
  let vx = self.vel.x;
  let vy = self.vel.y;
  let t = 0;
  while (y > target.pos.y && t < 6) {
    const slow = drag * Math.sqrt(vx * vx + vy * vy);
    vx -= slow * vx * 0.05;
    vy -= (G + slow * vy) * 0.05;
    x += vx * 0.05;
    y += vy * 0.05;
    t += 0.05;
  }
  return t > 0.4 && t < 2.2 && Math.abs(x - target.pos.x - target.vel.x * t) < 6;
}

// Lets one bomb go, if the plane is pulling away from the side they hang on.
function release(path) {
  const grip = parts.find((p) => p.type === 'decoupler' && p.tags.includes('grip') && p.out.armed > 0.5);
  if (!grip) return;
  const out = grip.angle + (grip.rot + grip.spec.acts) * DEG;
  if (Math.sin(out) > -0.7 || !(state.pull > 0.7 * G)) return;
  // A bomb is a row of three warheads under its grip.
  for (const p of parts) if (p.tags.includes('bomb') && Math.hypot(p.pos.x - grip.pos.x, p.pos.y - grip.pos.y) < 1.6) set(p.id, 'arm', 1);
  set(grip.id, 'fire', 1);
  state.next = time + 0.1;
  state.clear = time + 0.7;
}

function tick() {
  if (!state.f || state.f.count !== parts.length) measure();
  const f = state.f;
  const vx = self.vel.x;
  const vy = self.vel.y;
  const v = Math.max(1, Math.sqrt(vx * vx + vy * vy));
  const nose = wrap(self.angle + state.nose);
  const weight = self.mass * G;
  // Lift per radian of angle of attack at 1 m/s, and the speed that just holds it up at the angle it allows itself.
  const k = 0.6 * f.lift;
  const slowest = Math.sqrt(weight / Math.max(0.01, k * f.area * maxAoa * DEG));
  const low = ground ? self.pos.y - ground.y : self.pos.y;

  // On the ground: full power, nose level, then a gentle nose up once it is fast enough to fly.
  if (state.takeoff === undefined) state.takeoff = low < 8 && v < slowest;
  if (state.takeoff && low > 9) {
    state.takeoff = false;
    log('off the ground at ' + v.toFixed(0) + ' m/s');
  }
  const path = v > 4 ? Math.atan2(vy, vx) : nose;
  const right = Math.cos(path) >= 0;
  // The hardest it can really turn at this speed (its wing at the angle it allows itself), and the circle that makes.
  const grip = Math.min(maxG * G, (k * v * v * Math.max(0.1, f.area - f.held) * maxAoa * DEG) / self.mass);
  const radius = (v * v) / Math.max(1, grip);
  // How high a half loop goes from here: its circle, or less if it runs out of speed on the way (it then falls over).
  const tall = Math.min(2.15 * radius, (v * v) / (2 * G));
  const top = arena ? Math.min(roof, arena.y - 15) : roof;
  const side = arena ? arena.x : 1e9;

  const target = enemy();
  let want;
  let fire = false;
  let over = false;
  let slow = false;
  if (target) {
    const dx = target.pos.x - self.pos.x;
    const dy = target.pos.y - self.pos.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const t = d / (f.shell + v);
    // Where it will be when a shell gets there, and above that by the shell's drop.
    const aim = Math.atan2(dy + target.vel.y * t + 0.5 * G * t * t, dx + target.vel.x * t);
    const closing = ((vx - target.vel.x) * dx + (vy - target.vel.y) * dy) / d;
    const ahead = dx * (right ? 1 : -1) > 0;
    if (state.phase === 'attack') {
      // The guns point along the nose, which sits its angle of attack off the path: bring the nose on, not the path.
      want = d < 1.4 * reach ? aim - wrap(nose - path) : aim;
      if (ahead && Math.sin(want) < -Math.sin(steep * DEG)) want = right ? -steep * DEG : Math.PI + steep * DEG;
      // A target on the ground is flown up to level, then dived on: skimming in low leaves no room to miss it.
      if (ahead && target.pos.y - (self.pos.y - low) < 15 && low < outAt + 15 && Math.sin(aim) > -Math.sin(11 * DEG)) want = Math.atan2(outAt - low, right ? 120 : -120);
      if (Math.abs(wrap(aim - nose)) < 1.2 * DEG + Math.atan(2.5 / d) && d < reach) fire = true;
      if (Math.abs(wrap(aim - path)) > 95 * DEG) over = true;
      // Close enough that it has to turn now to miss it, or past it: away.
      if ((closing > 0 && ahead && d < 25 + 0.65 * closing) || (!ahead && d < 0.8 * standoff)) {
        state.phase = 'out';
        state.under = dy > 12 && low > floor + 25; // it is above: go under it
        state.passes++;
        log('pass ' + state.passes + (right ? ' going right' : ' going left') + ' at ' + d.toFixed(0) + ' m, ' + v.toFixed(0) + ' m/s');
      }
    }
    if (state.phase === 'out') {
      const level = state.under ? Math.max(floor + 8, target.pos.y - 25 - (self.pos.y - low)) : Math.max(outAt, floor + 8);
      const climb = clamp((ahead ? Math.max(level, target.pos.y + 25) : outAt) - low, -30, 45);
      want = Math.atan2(state.under && ahead ? level - low : climb, right ? 80 : -80);
      if (!ahead && Math.abs(dx) > standoff) {
        // No room over it for the loop: slow down first, a slower loop is a lower one.
        if (self.pos.y + tall > top && v > 1.25 * slowest) slow = true;
        else {
          state.phase = 'attack';
          over = true;
        }
      }
    }
  } else {
    // Nothing to shoot: back and forth over the place it started.
    want = Math.atan2(clamp(cruise - low, -40, 40), right ? 80 : -80);
    if ((self.pos.x - state.home) * vx > 0 && Math.abs(self.pos.x - state.home) > 500) over = true;
  }
  // Never out of the arena: turn back while the turn still fits.
  if (Math.abs(self.pos.x) > side - 80 - 1.6 * radius && self.pos.x * vx > 0) {
    over = true;
    state.phase = 'attack';
    want = right ? Math.PI : 0;
  }
  let delta = wrap(want - path);
  // A turn right round is a half loop: over the top, or under when there is no room above and there is below. The way
  // is kept until it is nearly round, or the nose would hunt at the top.
  let round = over || Math.abs(delta) > 110 * DEG;
  if (state.loop === undefined && round && v < 1.7 * slowest) {
    // Too slow to get over the top: speed up first, downhill if there is height to spend.
    round = false;
    delta = wrap((right ? 0 : Math.PI) - (right ? 1 : -1) * (low > outAt + 25 ? 20 * DEG : 0) - path);
  }
  if (state.loop === undefined && state.takeoff !== true && round) {
    const above = top - self.pos.y - tall;
    const under = low - 2.2 * radius - floor;
    state.loop = (right ? 1 : -1) * (above < 0 && under > above ? -1 : 1);
    state.from = right;
    state.tight = state.loop * (right ? 1 : -1) > 0 && self.pos.y + 2.15 * radius > top;
  }
  // Out of speed before it got over the top: give it up, and come round again from a dive.
  if (state.loop !== undefined && right === state.from && v < 0.8 * slowest) {
    state.loop = undefined;
    delta = wrap((right ? -20 * DEG : Math.PI + 20 * DEG) - path);
  }
  if (state.loop !== undefined) {
    if (right !== state.from && Math.abs(delta) < 50 * DEG) state.loop = undefined;
    else delta = state.loop * Math.max(60 * DEG, Math.abs(delta));
  }
  // Under the roof of the arena: a climb it can no longer bend over in time is pushed level.
  if (vy > 0 && self.pos.y + radius * (1 - Math.abs(Math.cos(path))) > top && Math.abs(Math.cos(path)) > 0.5 && (state.loop === undefined || right === state.from)) {
    delta = wrap((right ? -5 * DEG : Math.PI + 5 * DEG) - path);
    state.loop = undefined;
  }
  // Pull out over the floor: a dive bent up at its hardest pull costs radius * (1 - cos(dive)) of height.
  const sink = Math.max(0, -Math.sin(path));
  const room = floor + 1.25 * radius * (1 - Math.sqrt(1 - sink * sink)) + 0.25 * v * sink;
  if (!state.takeoff && (low < floor || (low < room && vy < 0))) {
    const climb = wrap((right ? 15 * DEG : Math.PI - 15 * DEG) - path);
    if (right ? climb > delta : climb < delta) delta = climb;
    state.loop = undefined;
  }

  // Too slow to hold its nose up: let it fall until it flies again.
  if (!state.takeoff && state.loop === undefined && v < 1.15 * slowest && Math.sin(path) > -0.2 && low > floor + 20) delta = wrap((right ? -20 * DEG : Math.PI + 20 * DEG) - path);

  // Bombs: a grip opens on the tick the bomb under it is armed.
  const drop = target && !state.takeoff && target.pos.y - self.pos.y < -8 && Math.abs(target.vel.y) < 5 && lands(target);
  if ((drop && time > (state.next || 0)) || keys.pressed('b')) release(path);

  // Just let a bomb go: pull off it, never down onto it.
  if (state.clear > time) {
    const off = wrap((right ? 12 * DEG : Math.PI - 12 * DEG) - path);
    if (right ? off > delta : off < delta) delta = off;
  }

  let throttle = state.loop !== undefined || vy > 5 || v < 75 ? 1 : 0.85;
  if (slow) throttle = 0.1;
  // A loop with no room for it (a wing shot up turns wider): engines low on the way up, so it bends over lower.
  if (state.loop !== undefined && state.tight && vy > 0) throttle = 0.35;
  const hand = (keys.down('a') ? 1 : 0) - (keys.down('d') ? 1 : 0);
  if (hand !== 0 || keys.down('f') || keys.down('s')) state.hand = time;
  if (state.hand !== undefined && time - state.hand < 1) {
    delta = hand;
    fire = keys.down('f');
    if (keys.down('s')) throttle = 0;
    state.loop = undefined;
  }

  // The pull across the path (counterclockwise): turning, and holding the path up against gravity.
  const bend = clamp(turn * delta * v, -maxG * G, maxG * G);
  const pull = bend + G * Math.cos(path);
  const q = k * v * v;
  let aoa = clamp((pull * self.mass) / (q * Math.max(0.1, f.area - f.held)), -maxAoa * DEG, maxAoa * DEG);
  if (state.takeoff) aoa = v > 0.95 * slowest ? (Math.cos(nose) >= 0 ? 1 : -1) * 10 * DEG : 0;

  // Away from the ground side, for the bombs: how hard it is pulling up right now.
  state.pull = Math.cos(path) * (q * wrap(nose - path) * f.area) / self.mass;
  // The spin that brings the nose there, and the tail plates that give it: the sum over the cells of lift times arm.
  const now = wrap(nose - path);
  const spin = state.takeoff && low < 5 ? 0 : ((aoa * q * Math.max(0.1, f.area - f.held)) / self.mass - G * Math.cos(path)) / v;
  const acc = quick * quick * (aoa - now) + 1.6 * quick * (spin - self.angVel);
  const torque = f.inertia * acc - f.pushArm * throttle;
  const bent = clamp(now, -14 * DEG, 14 * DEG);
  const plate = f.t1 !== 0 ? clamp((torque / q - bent * f.s1 + (self.angVel / v) * f.s2) / f.t1, -1, 1) : 0;
  for (const id of f.steer) set(id, 'deflect', plate);
  set('engine', 'throttle', throttle);
  set('guns', 'fire', fire ? 1 : 0);
}
