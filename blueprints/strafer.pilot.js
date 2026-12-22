// Strafer pilot: flies the plane by its flight path, not its nose. It picks the way it wants to go, works out the
// sideways pull that turns it there (plus what holds it up against gravity), the angle of attack that pull needs at
// this speed, and points the nose that far off the path with the tail. The wing is the same both ways, so after a
// half loop it flies upside down as well as upright: no roll needed (there is none in 2D).
//
// Attack: dive at where the enemy will be when a shell gets there, fire when the nose is on it, pull out over the
// floor, climb away for a moment, then turn back over the top (a half loop) and come in again from the other side.
const cruise = param('cruise', 40, { min: 15, max: 400 }); // m: height to wait at with nothing seen
const floor = param('floor', 18, { min: 5, max: 200 }); // m: lowest it dives to
const maxG = param('maxG', 6, { min: 1, max: 12 }); // the hardest pull it asks for, in g
const maxAoa = param('maxAoa', 11, { min: 2, max: 14 }); // degrees: kept under the stall (14)
const turn = param('turn', 3, { min: 0.2, max: 5 }); // 1/s: how hard it turns toward the way it wants to go
const standoff = param('standoff', 220, { min: 30, max: 1000 }); // m: how far out it turns back for the next run
const steep = param('steep', 42, { min: 5, max: 80 }); // degrees: steepest dive
const speed = param('speed', 36, { min: 15, max: 200 }); // m/s: cruise speed, throttled back past it
const area = param('area', 0.8, { min: 0.1, max: 20 }); // m2: wing and tail area (5 cells of 0.3)
const lift = param('lift', 5, { min: 1, max: 10 }); // lift per radian (the wing's def)
const kp = param('kp', 12, { min: 0, max: 60 });
const kd = param('kd', 2, { min: 0, max: 20 });
const trim = param('trim', 1.2, { min: 0, max: 3 });
// The wing comparison (notes/NEXT-air.md): `camber` sets the main wing's plates that far nose up as built (a
// cambered wing lifts with the body level), and `flip` 1 turns them the other way whenever the plane is upside down.
// 0 and 0, the default, is a wing that is the same both ways.
const camber = param('camber', 0, { min: -1, max: 1 });
const flip = param('flip', 0, { min: 0, max: 1 });
const shell = param('shell', 300, { min: 50, max: 1000 }); // the gun's shell speed

const G = 9.81;
const DEG = Math.PI / 180;

function wrap(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function setup() {
  state.phase = 'cruise';
  state.until = 0;
  state.passes = 0;
}

function enemy() {
  let best;
  for (const c of contacts) if (c.side === 'enemy' && c.core && (!best || c.distance < best.distance)) best = c;
  return best;
}

function tick() {
  const vx = self.vel.x;
  const vy = self.vel.y;
  const v = Math.max(1, Math.sqrt(vx * vx + vy * vy));
  const path = Math.atan2(vy, vx);
  const right = Math.cos(path) >= 0;
  const target = enemy();
  let want = path;
  let fire = false;
  let up = false; // turn back over the top whichever way is shorter is not allowed: go up
  if (target) {
    const dx0 = target.pos.x - self.pos.x;
    const dy0 = target.pos.y - self.pos.y;
    const d = Math.sqrt(dx0 * dx0 + dy0 * dy0);
    const t = d / (shell + v);
    const ax = target.pos.x + target.vel.x * t - self.pos.x;
    // Shells drop: aim above by half g t^2.
    const ay = target.pos.y + target.vel.y * t + 0.5 * G * t * t - self.pos.y;
    const aim = Math.atan2(ay, ax);
    const closing = (dx0 * vx + dy0 * vy) / d;
    if (state.phase === 'cruise') state.phase = 'attack';
    const ahead = dx0 * (right ? 1 : -1) > 0;
    if (state.phase === 'attack') {
      // Dive no steeper than `steep`: shells land where it means, and it has room to pull out.
      // The guns point along the nose, which sits its angle of attack off the path: aim the nose, not the path.
      want = d < 200 ? aim - wrap(self.angle - path) : aim;
      const lim = -steep * DEG;
      if (ahead && Math.sin(aim) < Math.sin(lim)) want = right ? lim : Math.PI - lim;
      if (Math.abs(wrap(aim - self.angle)) < 4 * DEG && d < 110) fire = true;
      // Too close, past it, or too steep to make a run of it: climb away.
      if ((d < 30 && closing > 0) || (closing < 0 && d < 60) || (ahead && Math.sin(aim) < -Math.sin((steep + 12) * DEG) && d < 150)) {
        state.phase = 'extend';
        state.passes++;
        log('pass ' + state.passes + (right ? ' going right' : ' going left') + ' at ' + d.toFixed(0) + ' m, ' + v.toFixed(0) + ' m/s');
      }
    }
    if (state.phase === 'extend') {
      // Away and up to the cruise height, then back over the top once far enough out for a shallow run.
      const away = dx0 * (right ? 1 : -1) < 0;
      want = Math.atan2(clamp(cruise - self.pos.y, -20, 40), right ? 60 : -60);
      if (away && Math.abs(dx0) > standoff && self.pos.y > 0.6 * cruise) {
        state.phase = 'attack';
        up = true;
      }
    }
    if (state.phase === 'attack' && Math.abs(wrap(aim - path)) > 100 * DEG) up = true;
  } else {
    state.phase = 'cruise';
    want = Math.atan2(cruise - self.pos.y, right ? 60 : -60);
  }
  let delta = wrap(want - path);
  // A big turn goes up and over (a half loop), never down into the ground. Which way that is (counterclockwise
  // flying right) is kept until the turn is nearly done, or the nose would hunt about the top of the loop.
  if (state.loop === undefined && (up || Math.abs(delta) > 100 * DEG)) state.loop = right ? 1 : -1;
  if (state.loop !== undefined) {
    if (Math.abs(delta) < 45 * DEG) state.loop = undefined;
    else delta = state.loop * Math.abs(delta);
  }
  // The floor: below it, nothing but climbing. Diving, it starts to pull out while there is room: a pull at most of
  // its g turns the path up over a circle v^2 / a across, which costs height 1 - cos(dive) of that.
  const dive = Math.max(0, -Math.sin(path));
  const radius = (v * v) / (0.7 * maxG * G);
  const room = floor + radius * (1 - Math.sqrt(1 - dive * dive));
  if (self.pos.y < floor || (self.pos.y < room && vy < 0)) {
    const climb = wrap((right ? 25 * DEG : Math.PI - 25 * DEG) - path);
    if ((right && climb > delta) || (!right && climb < delta)) delta = climb;
  }
  // The pull toward the counterclockwise side of the path: turning, plus holding the path up against gravity.
  let pull = G * Math.cos(path) + turn * delta * v;
  pull = clamp(pull, -maxG * G, maxG * G);
  const q = 0.5 * 1.2 * v * v;
  const aoa = clamp((pull * self.mass) / (q * area * lift), -maxAoa * DEG, maxAoa * DEG);
  // A wing set at an angle (camber) already lifts with the nose on the path: that much less nose is needed. Its
  // share of the lift is the main wing's (4 of the 7 cells), the tail is never turned for it.
  const upsideDown = Math.cos(self.angle) < 0;
  const set_ = flip > 0.5 && upsideDown ? -camber : camber;
  const inc = set_ * 20 * DEG * (4 / 7);
  const err = wrap(path + aoa - inc - self.angle);
  // Positive deflect turns the tail's plates counterclockwise, which pitches the nose clockwise.
  // The tail's own lift fights any angle of attack (it is what keeps the nose into the air): it is turned against the
  // angle wanted (`trim`) so the nose holds it, and the error on top.
  set('tail', 'deflect', clamp(-trim * (aoa - inc) / (20 * DEG) - kp * err + kd * self.angVel, -1, 1));
  // Full power through a loop or below the cruise speed, easing off above it: the battery lasts about twice as long.
  set('engine', 'throttle', state.loop !== undefined || vy > 5 ? 1 : clamp(0.5 + 0.2 * (speed - v), 0.15, 1));
  set('guns', 'fire', fire ? 1 : 0);
  set('wing', 'deflect', set_);
}
