// titan-anvil-nano's copy of cannon-turret.turrets.js: the same turrets, with their parts found by tag once and not every tick, and
// asleep while it has none (its repair script makes them for a fight and sells them after). Also (Logan, 2026-11-06:
// "shouldn't we just try firing it in the correct direction"): an enemy core the radar lost (a jammer hides a titan
// past 150 m) is still aimed at where it should be (`known`), and a charge starts as soon as the target will be in
// reach by the time it is full, from how fast it closes (`early` plus closing speed times `chargeTime`). Below, as it was:
// Charged gun turrets (M15): every placed `cannon-turret` or `lance-turret` on this robot charges, aims, and fires by
// itself. A turret is a rotator carrying a cannon or a lance; its parts are tagged <turret>.rot and <turret>.cannon
// (`pnpm sim place` names them), so this one script works with any number of turrets, whatever they are called.
// - How the part works: holding `fire` charges it (`charged` 0 to 1, energy all the way); letting go before it is full
//   drains it and gives the energy back; once full, letting go fires, and held full for longer than its hold it
//   backfires (a puff, a small push, nothing fired) and is dead for a while.
// - Charge: it starts when an enemy the radar tracks is within `reach` plus `early` meters, it can swing to it, and
//   the robot holds one shot's `cost` on top of `reserve` of its energy (or, when its batteries are too small for
//   both, when they are full). Once started it holds on to the end. With nothing to shoot at for `linger` seconds it
//   lets go and the charge drains (a contact lost for one tick must not throw six seconds away).
// - Target: the nearest such robot of `light` kg or more (the one it has is kept unless another is much closer). Which part: it scans the
//   robot and picks what is worth the most that one bolt can still reach (its main core first: the one the contact
//   is reported at; a missile's core on a rack is worth little): a bolt takes the health of each part in
//   front off its `damage` (armor in full: the gun's own, read off its part), so a part behind more health than that
//   is out of reach this shot.
// - A robot of more than `huge` parts (a titan) is never scanned whole: thousands of parts handed to the script every
//   tick cost more than the rest of the battle. To choose, it asks the radar for the `most` parts nearest the barrel,
//   each with the health in front of it on the line (`cover`, counted over the whole robot); after that only for the
//   parts its turrets aim at, by id.
// - Aim: at where that part will be when the bolt gets there (`speed` m/s), raised by the bolt's drop.
// - Fire: once full it lets go when the barrel is within `size` meters of the aim point and the target is within
//   `reach`. The sight is straight and the barrel points above the target by the drop, so the sight is not asked to
//   show the target, only that nothing of ours and no ground is first on the line. After `patience` of its hold any
//   enemy on the sight will do. It never lets go with its own robot or a friend first on the line, or a friend the
//   radar tracks within `clear` meters of it: then it holds, and if the hold runs out it backfires, which hurts
//   nobody. With the hold nearly up (`spare` seconds left) and the line clear of ours it fires anyway: a shot at
//   nothing beats a backfire.
// - `barrel` and `off` say where the barrel's end is from the part's first cell: `barrel` meters along the aim and
//   `off` meters to its left. A cannon is two cells wide, so its barrel's middle is half a cell to the right of its
//   first cell (`off` -0.5; 0.5 when the turret was placed mirrored). A lance is one wide (`off` 0).
const reach = param('reach', 250, { min: 1, max: 2000 }); // m: the part's sight (250 cannon, 400 lance)
const track = param('track', 400, { min: 1, max: 2000 }); // m: it charges and points at things this near
const speed = param('speed', 300, { min: 1, max: 5000 }); // m/s, the bolt (300 cannon, 600 lance)
const damage = param('damage', 0, { min: 0, max: 100000 }); // what one bolt carries; 0: the gun's own (its def's `cannon.damage`)
const full = param('full', 4, { min: 0.1, max: 60 }); // s the part can be held full (4 cannon, 2 lance)
const barrel = param('barrel', 3.5, { min: 0, max: 20 }); // m from the part's first cell to the barrel's end
const off = param('off', 0, { min: -5, max: 5 }); // m the barrel's middle is to the left of the part's first cell (cannon -0.5)
const swing = (param('swing', 90, { min: 1, max: 180 }) * Math.PI) / 180; // degrees either way a turret turns
const gain = param('gain', 6, { min: 0.1, max: 50 }); // turn rate per radian off the aim
const rate = param('rate', 1, { min: 0.1, max: 20 }); // rad/s, the rotator's fastest turn
const size = param('size', 0.6, { min: 0.05, max: 20 }); // m off the aim point that still counts as on it
const patience = param('patience', 0.5, { min: 0, max: 1 }); // share of the hold after which any enemy on the sight will do
const spare = param('spare', 0.25, { min: 0.05, max: 5 }); // s of hold left when it fires anyway (if the line is clear of ours)
const clear = param('clear', 8, { min: 0, max: 50 }); // m: a friend's center this close to the line holds fire
const reserve = param('reserve', 0.05, { min: 0, max: 1 }); // share of the robot's energy a charge must leave untouched
const cost = param('cost', 6000, { min: 0, max: 1000000 }); // J one charge takes (6000 cannon, 3000 lance)
const early = param('early', 30, { min: 0, max: 1000 }); // m past `reach` at which it already starts charging
const linger = param('linger', 0.5, { min: 0, max: 10 }); // s without a target before it lets a charge drain
const outside = (param('outside', 40, { min: 0, max: 90 }) * Math.PI) / 180; // degrees past the end of its swing a target is still pointed at
const near = (param('near', 4, { min: 0, max: 30 }) * Math.PI) / 180; // degrees off a target a full charge is let go at
const minClose = param('minClose', 20, { min: 0, max: 200 }); // m/s it takes a target to close at, at least, when it starts a charge
const chargeTime = param('chargeTime', 6, { min: 0, max: 60 }); // s from empty to full (the cannon part)
const blank = param('blank', 3, { min: 0, max: 30 }); // s from contact under which a full charge goes at anything near the aim (see aimTurret)
const blankSize = param('blankSize', 12, { min: 0, max: 100 }); // m off the aim point that is near enough then (its hull is 76 m wide)
const touch = param('touch', 70, { min: 0, max: 300 }); // m between cores at which two Anvils touch
const remember = param('remember', 20, { min: 0, max: 120 }); // s a lost enemy is still aimed at, where it should be by now
const coast = param('coast', 3, { min: 0, max: 30 }); // s its last speed is carried on before it is taken to have stopped
const repick = param('repick', 0.5, { min: 0, max: 5 }); // s between choosing which part to aim at
const huge = param('huge', 150, { min: 10, max: 100000 }); // parts: a robot bigger than this is weighed only near its closest part
const band = param('band', 6, { min: 0.5, max: 50 }); // m behind a huge robot's closest part that are weighed
const most = param('most', 150, { min: 10, max: 2000 }); // parts of a huge robot weighed at most
const wide = param('wide', 0.6, { min: 0.1, max: 3 }); // m either side of the line whose parts a bolt also goes through (0.6 lance, 1.2 cannon)
const light = param('light', 10, { min: 0, max: 1000 }); // kg: lighter robots (missiles, drone bombs) are not shot at
const spareCore = param('spareCore', 5, { min: 0, max: 100 }); // what a core that is not the robot's main one is worth (a missile's on its rack)
const g = 9.81;
// What taking each kind of part is worth to one shot: the core ends the robot, then what can hurt us.
const WORTH = { core: 20, cannon: 14, lance: 12, laser: 12, gun: 8, heavywarhead: 5, warhead: 4, fabbay: 8, radar: 6, heavyrotator: 4, rotator: 4, booster: 4, propeller: 4, thruster: 3, seeker: 3, densebattery: 3, battery: 2, heavygyro: 2, gyro: 2, wheel: 2, cell: 1, decoupler: 1, flare: 0.5, frame: 0.5, armorplate: 0.5 };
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
      const m = /^(.*)\.(rot|cannon)$/.exec(t);
      if (!m) continue;
      if (INDEX.by[t] === undefined) INDEX.by[t] = p;
      if (m[2] === 'cannon' && !INDEX.names.includes(m[1])) INDEX.names.push(m[1]);
    }
  }
  return INDEX;
}

/** The turrets still on the robot, by name, from their charged guns' tags. */
function turrets() {
  return index().names;
}

function wrap(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/** A friend the radar tracks within `clear` meters of the line from `from` toward `angle`, nearer than `distance`. */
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

/** A robot's parts as the radar scans them, once per tick however many turrets ask. */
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
 * The part of `target` worth the most to one bolt from `from`: its worth, scaled down when the health of everything
 * of that robot in front of it on the line (and its own) is more than a bolt carries. Undefined when it cannot be
 * scanned; otherwise the part as scanned.
 */
function bestPart(target, from, carries) {
  // A huge robot: the radar hands over only the parts nearest the barrel, with what covers each.
  const big = target.parts > huge;
  let list = big ? scan(target.id, { near: from, most, from, wide }) : scanned(target.id);
  if (!list || list.length === 0) return undefined;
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
  // The core that runs the robot is the one at the contact's own position. Any other core is a missile's or a spare
  // (Logan: it cut through four missiles on the rack and left the robot flying).
  const worth = (p) => (p.type === 'core' && Math.hypot(p.pos.x - target.pos.x, p.pos.y - target.pos.y) > 0.75 ? spareCore : (WORTH[p.type] ?? 1));
  // Best first by worth; stop once none left can beat the best.
  // Each part's place from here, worked out once, not once per part it may be in front of.
  const n = list.length;
  const xs = [];
  const ys = [];
  const bs = [];
  for (let i = 0; i < n; i++) {
    const p = list[i];
    xs[i] = p.pos.x - from.x;
    ys[i] = p.pos.y - from.y;
    bs[i] = worth(p);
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
        if (Math.abs(qx * uy - qy * ux) < wide) {
          cost += list[j].health;
          // More in front only costs more: once it cannot beat the best, the rest need not be counted.
          if (best && cost > carries && (bound * carries) / cost <= best.score) break;
        }
      }
      // Out of one bolt's reach: still worth its share, since the next bolt down the same line finishes the job.
      const score = cost <= carries ? bound : (bound * carries) / cost;
      if (!best || score > best.score) best = { p, score };
    }
  }
  return best && best.p;
}

/** What one bolt of this gun carries: the `damage` param when set, else the gun's own, off its part's def. */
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

function boltDamage(gun) {
  return damage > 0 ? damage : gun.spec.cannon.damage;
}

/** Where to point so a bolt from `from` meets a point at `pos` moving at `vel`: led by its flight time, raised by its drop. */
function lead(pos, vel, from) {
  let t = Math.hypot(pos.x - from.x, pos.y - from.y) / speed;
  let px = 0;
  let py = 0;
  for (let i = 0; i < 2; i++) {
    px = pos.x + (vel.x - self.vel.x) * t - from.x;
    py = pos.y + (vel.y - self.vel.y) * t - from.y;
    t = Math.hypot(px, py) / speed;
  }
  return { angle: Math.atan2(py + 0.5 * g * t * t, px), distance: Math.hypot(px, py) };
}

function aimTurret(name, powered) {
  const gun = tagged(name + '.cannon');
  const rot = tagged(name + '.rot');
  if (!gun || !rot) return;
  const st = state.turrets[name] || (state.turrets[name] = { id: 0, want: undefined, part: undefined, aimed: undefined, picked: -Infinity, since: undefined, seen: -Infinity });
  const aim = gun.out.aim;
  const charged = gun.out.charged;
  // How long it has been full: the hold runs from the tick it filled.
  if (charged >= 1) {
    if (st.since === undefined) st.since = time;
  } else st.since = undefined;
  const held = st.since === undefined ? 0 : time - st.since;
  const rest = aim - get(name + '.rot', 'angle') * swing;
  const from = { x: gun.pos.x + barrel * Math.cos(aim) - off * Math.sin(aim), y: gun.pos.y + barrel * Math.sin(aim) + off * Math.cos(aim) };
  const side = gun.out.sightSide;
  // Ours first on the line, or a friend the radar tracks near it: never let go like this. A bolt goes through what it
  // breaks and flies 2 s, so a friend is looked for all the way out, not only as far as the sight's first thing.
  const ours = side === SIGHT.own || side === SIGHT.friend || friendOnPath(from, aim, speed * 2);
  let best;
  for (const c of known()) {
    // Not missiles and drone bombs: a shot that takes seconds to charge is for the robot that sent them.
    if (c.distance > track || c.mass < light) continue;
    const l = lead(c.pos, c.vel, from);
    // Just outside its swing it is still a target, after any inside it: the turret goes to the end of its swing and
    // keeps charging, and a shot within `near` of it is taken (see `close`).
    const outBy = Math.abs(wrap(l.angle - rest)) - swing;
    if (outBy > outside) continue;
    const d = l.distance - (c.id === st.id ? 20 : 0) + (outBy > 0 ? 10000 + outBy * 1000 : 0);
    if (!best || d < best.d) best = { c, l, d };
  }
  // No target from the radar (blinded by a jammer pod, its own or the enemy's), but its own sight is on an enemy in
  // reach: hold the aim, charge, and let go once full (Logan, watching: the other Anvil 235 m off on its sight, and it
  // never charged).
  if (!best && side === SIGHT.enemy && gun.out.sight <= reach + early) {
    st.seen = time;
    set(name + '.rot', 'turn', clamp(-self.angVel / rate, -1, 1));
    set(name + '.cannon', 'fire', charged < 1 ? 1 : 0);
    return;
  }
  if (!best) {
    st.id = 0;
    st.want = undefined;
    set(name + '.rot', 'turn', clamp(-3 * get(name + '.rot', 'angle'), -1, 1));
    // Nothing to shoot at. Charging: after `linger` let go, it drains and the energy comes back. Full: hold on for a
    // target; with the hold nearly up, fire at nothing if the line is clear of ours, else let it backfire.
    const keep = charged >= 1 ? ours || held < full - spare : charged > 0 && time - st.seen < linger;
    set(name + '.cannon', 'fire', keep ? 1 : 0);
    return;
  }
  st.seen = time;
  if (best.c.id !== st.id) {
    st.id = best.c.id;
    st.want = undefined;
    st.part = undefined;
    st.picked = -Infinity;
  }
  let l = best.l;
  let p;
  // A target it cannot see cannot be scanned: its core is aimed at, where it should be.
  if (best.c.guess) st.part = undefined;
  else if ((time - st.picked >= repick || st.part === undefined) && state.pickFrame !== frame) {
    state.pickFrame = frame;
    p = bestPart(best.c, from, boltDamage(gun));
    st.part = p && p.id;
    st.picked = time;
  } else if (st.part !== undefined) {
    const list = best.c.parts > huge ? aimedParts(best.c.id) : scanned(best.c.id);
    p = list && list.find((x) => x.id === st.part);
  }
  if (p) l = lead(p.pos, best.c.vel, from);
  else st.part = undefined;
  // A new part is a jump in the aim point, not its motion: do not turn at that jump's rate.
  if (st.part !== st.aimed) st.want = undefined;
  st.aimed = st.part;
  const want = l.angle;
  const moving = st.want === undefined ? 0 : wrap(want - st.want) / dt;
  st.want = want;
  const err = wrap(want - aim);
  // Turned toward it as far as its swing goes: a target past the end holds the turret at that end.
  const reachable = rest + clamp(wrap(want - rest), -swing, swing);
  const turnErr = wrap(reachable - aim);
  set(name + '.rot', 'turn', clamp(((Math.abs(wrap(want - rest)) > swing ? 0 : moving) - self.angVel + gain * turnErr) / rate, -1, 1));
  mark(from.x + Math.cos(want) * l.distance, from.y + Math.sin(want) * l.distance, name);
  if (charged < 1) {
    // Under way: hold on to the end. Not started (or dead, or draining: holding does nothing then): start when the
    // robot can pay for a shot and the target is near enough to be in reach by the time it is full.
    const rx = best.c.pos.x - self.pos.x;
    const ry = best.c.pos.y - self.pos.y;
    const closing = -((best.c.vel.x - self.vel.x) * rx + (best.c.vel.y - self.vel.y) * ry) / Math.max(0.1, Math.hypot(rx, ry));
    // At least `minClose` m/s: a target the radar lost has no speed to go by, and two Anvils close fast.
    const soon = reach + early + Math.max(minClose, closing) * chargeTime;
    // A target the radar lost (a jammer hides one past 150 m) can be anywhere: it charges anyway and holds it, ready
    // for the moment it shows (its own sight sees through a jammer).
    set(name + '.cannon', 'fire', charged > 0 || (powered && (l.distance <= soon || best.c.guess)) ? 1 : 0);
    return;
  }
  const enemy = side === SIGHT.enemy && gun.out.sight <= reach;
  // The ground first on the line, well short of the target: the bolt would only dig a hole.
  const ground = side === SIGHT.terrain && gun.out.sight < l.distance - 5;
  const on = Math.abs(err) * l.distance <= size && l.distance <= reach && !ground;
  const lastCall = held >= full - spare;
  // Within `near` of it (at the end of its swing, say) is close enough for a bolt 1.5 m wide on a hull 76 m long.
  const close = Math.abs(err) < near && l.distance <= reach && !ground;
  // Point blank (Logan, 2026-11-06: contact coming, a charged cannon in its arc fires, it does not wait): its repair
  // sells it before contact, so a shot held for a perfect aim is a shot never taken. Under `blank` s from contact, its
  // sight on the enemy or the barrel within `blankSize` m of the aim point will do.
  const rx = best.c.pos.x - self.pos.x;
  const ry = best.c.pos.y - self.pos.y;
  const closing = -((best.c.vel.x - self.vel.x) * rx + (best.c.vel.y - self.vel.y) * ry) / Math.max(0.1, Math.hypot(rx, ry));
  const soon = closing > 0.5 && Math.max(0, Math.hypot(rx, ry) - touch) / closing < blank;
  const blankOn = soon && !ground && (enemy || (Math.abs(err) * l.distance <= blankSize && l.distance <= reach));
  const go = !ours && (on || close || blankOn || (enemy && held >= full * patience) || lastCall);
  set(name + '.cannon', 'fire', go ? 0 : 1);
}

function tick() {
  const cap = self.energy.capacity;
  // One shot on top of the reserve; batteries too small for both must be full (review: a tower with one dense
  // battery charged down to its reserve, let go, drained, and started again for ever).
  const need = Math.min(cost + reserve * cap, 0.98 * cap);
  // A robot with no batteries at all (cap 0) has nothing to keep: it charges while the pool lets it.
  const powered = cap <= 0 || self.energy.stored >= need;
  if (!powered && !state.low) log('charged guns low on energy: not charging');
  if (powered && state.low) log('charged guns charging again');
  state.low = !powered;
  const names = turrets();
  // None made: it looks again in half a second. On its first ticks it keeps what the radar sees (`known`): the other
  // Anvil 800 m off, before the jammer pods are lit, when its turrets come up later.
  if (frame < 3) known();
  if (names.length === 0) {
    sleep(frame < 3 ? 0 : 30);
    return;
  }
  for (const name of names) aimTurret(name, powered);
}
