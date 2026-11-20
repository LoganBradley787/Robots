// titan-anvil-nano's copy of nano-drone.lasers.js: the same turrets, with their parts found by tag once and not every tick, and
// asleep while it has none (its repair script makes them for a fight and sells them after). Also (Logan, 2026-11-06):
// an enemy core the radar lost (a jammer hides a titan past 150 m) is still aimed at where it should be (`known`), so
// the beam is on its line and burns as soon as the sight shows it. Below, as it was:
// Laser turrets (M14): every placed `laser-turret` on this robot aims and burns by itself. A turret is a rotator
// carrying a laser; its parts are tagged <turret>.rot and <turret>.laser (`pnpm sim place` names them), so this one
// script works with any number of turrets, whatever they are called.
// - Target: robots on the other side the radar tracks within `track` meters that this turret can swing to (it turns
//   `swing` degrees either way from how it was built). Something light (under `light` kg: a missile, a drone bomb)
//   coming at us faster than `closing` m/s comes first, nearest first; then the nearest of the rest. A robot it could
//   not burn for `hold` seconds (a friend or its own robot in the way) is left for `skip` seconds.
// - Which part: something light is aimed at its middle. On anything heavier it scans the parts and picks the best per
//   second of beam: what the part is worth (guns, lasers, and warheads most, then its core, radar, and lift, frames
//   least) over the health to burn through, its own and that of everything of that robot in front of it on the line.
//   A beam burns armor in full, so a core behind three plates costs 800 health, not 8000. It picks again every
//   `repick` seconds, and when the part is gone; at most one turret picks per tick.
// - Aim: straight at that point (a beam takes no time to get there), a tick ahead of how it moves against us.
// - Burn: only while the laser's sight says the first thing on its line is an enemy within `reach`: it never burns a
//   friend, its own robot, or the ground, and never spends energy on empty air. It also holds while a friend the radar
//   tracks is within `clear` meters of the line, nearer than what it burns (the sight is a tick old). A wreck (nobody's) it burns only when
//   it hangs in front of the target. A laser draws 2400 W while it
//   burns, so below `reserve` of the robot's energy it stops (a flier keeps enough to stay up) and says so once.
const reach = param('reach', 300, { min: 1, max: 1000 }); // m: the laser's range (the laser part)
const track = param('track', 450, { min: 1, max: 1000 }); // m: further than this it does not point at things
const swing = (param('swing', 90, { min: 1, max: 180 }) * Math.PI) / 180; // degrees either way a turret turns (the rotator's range)
const gain = param('gain', 6, { min: 0.1, max: 50 }); // turn rate per radian off the aim
const rate = param('rate', 2, { min: 0.1, max: 20 }); // rad/s, the rotator's fastest turn (for following a moving aim)
const hold = param('hold', 0.5, { min: 0, max: 10 }); // s blocked before it gives up on a target
const skip = param('skip', 1.5, { min: 0, max: 30 }); // s it leaves a target it gave up on
const light = param('light', 10, { min: 0, max: 1000 }); // kg: lighter targets are aimed at their middle, and come first when closing
const closing = param('closing', 5, { min: 0, max: 500 }); // m/s: a light robot coming at us this fast is a threat
const repick = param('repick', 0.3, { min: 0, max: 5 }); // s between choosing which part to aim at
const clear = param('clear', 10, { min: 0, max: 50 }); // m: a friend's center this close to the line holds fire
const reserve = param('reserve', 0.1, { min: 0, max: 1 }); // share of the robot's energy it never burns into
const remember = param('remember', 20, { min: 0, max: 120 }); // s a lost enemy is still aimed at, where it should be by now
const coast = param('coast', 3, { min: 0, max: 30 }); // s its last speed is carried on before it is taken to have stopped
const outside = (param('outside', 40, { min: 0, max: 90 }) * Math.PI) / 180; // degrees past the end of its swing a target is still pointed at
const huge = param('huge', 150, { min: 10, max: 100000 }); // parts: a robot bigger than this is weighed only near its closest part
const band = param('band', 4, { min: 0.5, max: 50 }); // m behind a huge robot's closest part that are weighed
const most = param('most', 150, { min: 10, max: 2000 }); // parts of a huge robot weighed at most
// What burning each kind of part is worth: disarm it, blow it up, kill or blind it, then ground it.
const WORTH = { laser: 12, gun: 10, heavywarhead: 12, warhead: 10, core: 8, radar: 6, rotator: 4, booster: 4, propeller: 4, thruster: 3, fabbay: 5, seeker: 3, battery: 2, densebattery: 2, heavygyro: 2, gyro: 2, wheel: 2, cell: 1, decoupler: 1, flare: 0.5, frame: 0.5, armorplate: 0.5 };
const SIGHT = { nothing: 0, own: 1, friend: 2, enemy: 3, none: 4, terrain: 5 };

function setup() {
  state.turrets = {};
  state.low = false;
}

// Its turrets' parts by tag, looked up again only when its part count changes (and once a second): a titan has 3000
// parts, and going through them all for a tag several times a tick cost more than the aiming.
let INDEX = null;
let INDEX_N = -1;
let INDEX_AT = -1000;
function index() {
  if (INDEX !== null && INDEX_N === parts.length && frame - INDEX_AT < 60) return INDEX;
  INDEX = { names: [], by: {} };
  INDEX_N = parts.length;
  INDEX_AT = frame;
  for (const p of parts) {
    for (const t of p.tags) {
      const m = /^(.*)\.(rot|laser)$/.exec(t);
      if (!m) continue;
      if (INDEX.by[t] === undefined) INDEX.by[t] = p;
      if (m[2] === 'laser' && !INDEX.names.includes(m[1])) INDEX.names.push(m[1]);
    }
  }
  return INDEX;
}

/** The turrets still on the robot, by name, from their lasers' tags. */
function turrets() {
  return index().names;
}

function wrap(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/**
 * A friend the radar tracks within `clear` meters of the line from `from` toward `angle`, nearer than `distance`. The
 * sight is a tick old and the beam sweeps, so a friend sliding into the line is caught before the sight shows it.
 */
function friendOnPath(from, angle, distance) {
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  for (const c of contacts) {
    if (c.side !== 'friend') continue;
    const rx = c.center.x - from.x;
    const ry = c.center.y - from.y;
    const along = rx * ux + ry * uy;
    if (along < 0 || along > distance) continue;
    if (Math.abs(rx * uy - ry * ux) < clear) return true;
  }
  return false;
}

/** The part with this tag, or undefined. */
function tagged(tag) {
  return index().by[tag];
}

/** A robot's parts as the radar scans them, once per tick however many turrets ask (at most 4 scans a tick). */
function scanned(id) {
  if (state.scanTick !== frame) {
    state.scanTick = frame;
    state.scans = {};
  }
  if (!(id in state.scans)) state.scans[id] = scan(id);
  return state.scans[id];
}

/** The parts the turrets aim at on a huge robot, scanned by id once per tick for all of them. */
function aimedParts(id) {
  if (state.aimTick !== frame) {
    state.aimTick = frame;
    state.aimed = {};
  }
  if (!(id in state.aimed)) {
    const ids = [];
    for (const name in state.turrets) {
      const st = state.turrets[name];
      if (st.id === id && st.part !== undefined && !ids.includes(st.part)) ids.push(st.part);
    }
    // A scan names at most 64 parts: for more, it asks 64 at a time, each a scan of the 4 a tick. Turrets whose part
    // is left when the scans run out go without it and pick again.
    if (ids.length <= 64) state.aimed[id] = ids.length > 0 ? scan(id, { of: ids }) : [];
    else {
      const list = [];
      for (let k = 0; k < ids.length; k += 64) {
        const got = scan(id, { of: ids.slice(k, k + 64) });
        if (!got) break;
        for (const p of got) list.push(p);
      }
      state.aimed[id] = list;
    }
  }
  return state.aimed[id];
}

/**
 * The part of `target` worth the most per second of beam from `from`: its worth over its health plus the health of
 * everything of that robot within half a cell of the line in front of it. Undefined when it cannot be scanned;
 * otherwise the part as scanned.
 */
function bestPart(target, from) {
  // A huge robot is never scanned whole (thousands of parts handed over every tick cost more than the rest of the
  // battle): the radar hands over only the parts nearest this turret, with the health in front of each (`cover`,
  // counted over the whole robot).
  const big = target.parts > huge;
  let list = big ? scan(target.id, { near: from, most, from, wide: 0.6 }) : scanned(target.id);
  if (!list || list.length === 0) return undefined;
  // A huge robot: only the parts within `band` m of its part nearest this turret, `most` of them at most.
  if (list.length > huge || big) {
    let near = Infinity;
    const ds = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const d = Math.hypot(p.pos.x - from.x, p.pos.y - from.y);
      ds[i] = d;
      if (d < near) near = d;
    }
    const cut = [];
    for (let i = 0; i < list.length; i++) {
      if (ds[i] > near + band) continue;
      cut[cut.length] = list[i];
      if (cut.length >= most) break;
    }
    list = cut;
  }
  // Best first by what each could score with nothing in front of it; stop once none left can beat the best.
  // Each part's place from here, worked out once, not once per part it may be in front of.
  const n = list.length;
  const xs = [];
  const ys = [];
  const bs = [];
  for (let i = 0; i < n; i++) {
    const p = list[i];
    xs[i] = p.pos.x - from.x;
    ys[i] = p.pos.y - from.y;
    bs[i] = (WORTH[p.type] ?? 1) / Math.max(1, p.health);
  }
  let best;
  // Best first in the order a stable sort by bound gives (equal bounds in list order), one bound at a time: there are
  // few different ones, and a pass over them costs less than a sort's calls to compare.
  let top = Infinity;
  let first = true;
  walk: for (;;) {
    let bound = -Infinity;
    for (let j = 0; j < n; j++) {
      const b = bs[j];
      if ((first || b < top) && b > bound) bound = b;
    }
    if (bound === -Infinity) break;
    first = false;
    top = bound;
    for (let i = 0; i < n; i++) {
      if (bs[i] !== bound) continue;
      if (best && bound <= best.score) break walk;
      const p = list[i];
      const worth = WORTH[p.type] ?? 1;
      const rx = xs[i];
      const ry = ys[i];
      const d = Math.hypot(rx, ry);
      if (d < 0.1) continue;
      const ux = rx / d;
      const uy = ry / d;
      const end = d - 0.3;
      let cost = Math.max(1, p.health);
      if (big) cost += p.cover;
      else for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const qx = xs[j];
        const qy = ys[j];
        const along = qx * ux + qy * uy;
        if (along <= 0 || along >= end) continue;
        if (Math.abs(qx * uy - qy * ux) < 0.6) {
          cost += list[j].health;
          // More in front only costs more: once it cannot beat the best, the rest need not be counted.
          if (best && worth / cost <= best.score) break;
        }
      }
      const score = worth / cost;
      if (!best || score > best.score) best = { p, score };
    }
  }
  return best && best.p;
}

/**
 * Every enemy core the radar has shown, kept for `remember` s after it is lost (a jammer hides a titan past 150 m, and
 * the pilot flies on at it all the same): a lost one is aimed at where it should be by now, its last speed carried
 * on for `coast` s and then taken to have stopped. Once a tick for all the turrets. Each has `guess` when unseen.
 */
function known() {
  if (state.knownFrame === frame) return state.known;
  const mem = state.mem || (state.mem = {});
  const out = [];
  const seen = {};
  for (const c of contacts) {
    if (c.side !== 'enemy') continue;
    seen[c.id] = true;
    // Its core gone (a wreck now): nothing left to aim at.
    if (!c.core) {
      delete mem[c.id];
      continue;
    }
    mem[c.id] = { id: c.id, x: c.pos.x, y: c.pos.y, vx: c.vel.x, vy: c.vel.y, mass: c.mass, parts: c.parts, t: time };
    out.push(c);
  }
  for (const id in mem) {
    const m = mem[id];
    if (seen[m.id]) continue;
    const age = time - m.t;
    if (age > remember) {
      delete mem[id];
      continue;
    }
    const s = Math.min(age, coast);
    const pos = { x: m.x + m.vx * s, y: m.y + m.vy * s };
    out.push({ id: m.id, side: 'enemy', core: true, mass: m.mass, parts: m.parts, pos, vel: { x: 0, y: 0 }, distance: Math.hypot(pos.x - self.pos.x, pos.y - self.pos.y), guess: true });
  }
  state.knownFrame = frame;
  state.known = out;
  return out;
}

/** Where to point to burn a point at `pos` moving at `vel` from `from`: a tick ahead of how it moves against us. */
function point(pos, vel, from) {
  const px = pos.x + (vel.x - self.vel.x) * dt - from.x;
  const py = pos.y + (vel.y - self.vel.y) * dt - from.y;
  return { angle: Math.atan2(py, px), distance: Math.hypot(px, py) };
}

/** How fast a contact comes at us (m/s, positive closing). */
function closingSpeed(c) {
  const rx = c.pos.x - self.pos.x;
  const ry = c.pos.y - self.pos.y;
  const d = Math.max(0.1, Math.hypot(rx, ry));
  return -((c.vel.x - self.vel.x) * rx + (c.vel.y - self.vel.y) * ry) / d;
}

function aimTurret(name, charged) {
  const laser = tagged(name + '.laser');
  const rot = tagged(name + '.rot');
  if (!laser || !rot) return;
  const st = state.turrets[name] || (state.turrets[name] = { id: 0, blocked: 0, skip: {}, want: undefined, part: undefined, aimed: undefined, picked: -Infinity });
  const aim = laser.out.aim;
  // How it was built: its aim now, less how far it has turned (-1 to 1 of its range).
  const rest = aim - get(name + '.rot', 'angle') * swing;
  // The barrel's end: the base cell's center plus a cell and a half along the aim.
  const from = { x: laser.pos.x + 1.5 * Math.cos(aim), y: laser.pos.y + 1.5 * Math.sin(aim) };
  let best;
  for (const c of known()) {
    if (c.distance > track || (st.skip[c.id] || 0) > time) continue;
    const l = point(c.pos, c.vel, from);
    // Just outside its swing it is still a target, after any inside it: the turret goes to the end of its swing.
    const outBy = Math.abs(wrap(l.angle - rest)) - swing;
    if (outBy > outside) continue;
    // Threats first; keep the target it has unless something is much closer.
    const threat = c.mass < light && closingSpeed(c) > closing;
    const d = l.distance - (c.id === st.id ? 10 : 0) - (threat ? 10000 : 0) + (outBy > 0 ? 20000 + outBy * 1000 : 0);
    if (!best || d < best.d) best = { c, l, d };
  }
  // No target from the radar (blinded by a jammer pod), but its own sight is on an enemy in reach: burn it.
  if (!best && laser.out.sightSide === SIGHT.enemy && laser.out.sight <= reach) {
    set(name + '.rot', 'turn', clamp(-self.angVel / rate, -1, 1));
    set(name + '.laser', 'fire', charged ? 1 : 0);
    return;
  }
  if (!best) {
    st.id = 0;
    st.want = undefined;
    set(name + '.laser', 'fire', 0);
    set(name + '.rot', 'turn', clamp(-3 * get(name + '.rot', 'angle'), -1, 1));
    return;
  }
  if (best.c.id !== st.id) {
    st.id = best.c.id;
    st.blocked = 0;
    st.want = undefined;
    st.part = undefined;
    st.picked = -Infinity;
  }
  // A heavy target: aim at the part chosen, if it is still there.
  let l = best.l;
  if (best.c.mass >= light) {
    let p;
    // A target it cannot see cannot be scanned: its core is aimed at, where it should be.
    if (best.c.guess) st.part = undefined;
    else if ((time - st.picked >= repick || st.part === undefined) && state.pickFrame !== frame) {
      state.pickFrame = frame;
      p = bestPart(best.c, from);
      st.part = p && p.id;
      st.picked = time;
    } else if (st.part !== undefined) {
      const list = best.c.parts > huge ? aimedParts(best.c.id) : scanned(best.c.id);
      p = list && list.find((x) => x.id === st.part);
    }
    if (p) l = point(p.pos, best.c.vel, from);
    else st.part = undefined;
    // A new part is a jump in the aim point, not its motion: do not turn at that jump's rate.
    if (st.part !== st.aimed) st.want = undefined;
    st.aimed = st.part;
  }
  const want = l.angle;
  // The aim point moves: turn at its rate, plus a push toward it, less its own robot's spin (the rotator turns
  // against its base; a drone pitching while it flies swung the beam off a part 200 m away).
  const moving = st.want === undefined ? 0 : wrap(want - st.want) / dt;
  st.want = want;
  const err = wrap(want - aim);
  // Turned toward it as far as its swing goes: a target past the end holds the turret at that end.
  const reachable = rest + clamp(wrap(want - rest), -swing, swing);
  const turnErr = wrap(reachable - aim);
  set(name + '.rot', 'turn', clamp(((Math.abs(wrap(want - rest)) > swing ? 0 : moving) - self.angVel + gain * turnErr) / rate, -1, 1));
  const side = laser.out.sightSide;
  // Something of ours in the way of the target: its own robot, a friend, or the ground.
  const blocked = ((side === SIGHT.own || side === SIGHT.friend || side === SIGHT.terrain) && laser.out.sight < l.distance) || friendOnPath(from, aim, Math.min(laser.out.sight, l.distance) + 2);
  st.blocked = blocked ? st.blocked + dt : 0;
  if (st.blocked > hold) {
    st.skip[best.c.id] = time + skip;
    st.id = 0;
  }
  // Burn whatever enemy is first on the line (sweeping across one on the way to the target burns it too), or a wreck
  // just in front of the target (a part burnt off it and hanging on the line kept the beam off for 10 s). Only near
  // the target: a wreck of ours still carrying a warhead or a laser could be anywhere else on the line.
  const wreck = side === SIGHT.none && laser.out.sight < l.distance + 2 && laser.out.sight > l.distance - 15;
  const burn = charged && (side === SIGHT.enemy || wreck) && laser.out.sight <= reach && !blocked;
  set(name + '.laser', 'fire', burn ? 1 : 0);
  mark(from.x + Math.cos(want) * l.distance, from.y + Math.sin(want) * l.distance, name);
}

function tick() {
  const cap = self.energy.capacity;
  const share = cap > 0 ? self.energy.stored / cap : 0;
  // A little above the reserve before it starts again, so it does not flicker on the line.
  // A robot with no batteries at all (cap 0) has nothing to keep: it burns while the pool lets it.
  const charged = cap <= 0 || (state.low ? share > reserve + 0.02 : share > reserve);
  if (!charged && !state.low) log('lasers low on energy: holding fire');
  if (charged && state.low) log('lasers back on');
  state.low = !charged;
  const names = turrets();
  // None made: it looks again in half a second. On its first ticks it keeps what the radar sees (`known`): the other
  // Anvil 800 m off, before the jammer pods are lit, when its turrets come up later.
  if (frame < 3) known();
  if (names.length === 0) {
    sleep(frame < 3 ? 0 : 30);
    return;
  }
  for (const name of names) aimTurret(name, charged);
}
