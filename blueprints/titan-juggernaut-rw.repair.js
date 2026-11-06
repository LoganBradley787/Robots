// Repair of titan-juggernaut-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot drives on whatever is left. It looks twice a second; with an
// enemy within `alertR` it also heals its beams and what an enemy beam is on every tick. Param `repair` 0 turns it all off.
//
// A sled of 3609 plates round a core 50 cells deep, so what ends a Juggernaut is a beam, not a hit: its guns all point
// up, and a ram breaks a few plates of a face 80 cells thick. Its own two beams sit outside the armor (the front one on
// a perch above the nose), and a laser has 40 health and takes a beam in full (600 a second): 4 ticks. Two of them face
// to face burn each other's lasers first (a laser is worth most per health to the pilot's pick), and the one left with a
// beam burns a tunnel to the other's core. So, most wanted first:
// 1. Its beams: the lasers and their rotators healed every tick while an enemy is near (a heal adds 11 health a tick to
//    a laser, a beam takes 10), made again at once when lost, and the perch that holds a rotator to the hull.
// 2. The keep: the core, its radars (with no radar the pilot sees nothing to aim at) and what is round it.
// 3. What an enemy beam is on: each enemy laser in reach is scanned for where it points, and the first of its own parts
//    on each line are healed every tick. A plate takes a quarter of a beam, 1.7 s of it, so the tunnel never gets dug.
// 4. Its drive: the push banks (`fwd`, `rev`), the one that lost the larger share first.
// 5. Reactors, wheels, then its faces (plates that close a hole first, facing the front first), then guns and the rest.
// Nothing is made where an enemy beam points (it comes out at 1 percent and dies on the tick it lands), and outside the
// keep and the beams nothing is made in a region that lost a part in the last `quiet` s.
//
// What it cannot pay for it sells for, keeping a `float` in the tank (the heal on a laser under a beam costs 2.5 a tick):
// plates off the outside of the hull, those facing away from the front and furthest from the core first; then plates
// facing the front; for the beams or the keep, the spar and guns, then batteries in a sieve, then the keep's plates
// outside `keepRing`. Never what an enemy beam is on, the floor the wheels hang from, the perches, and never what would
// cut it in two (`spare`). A scrap gives back all a part is worth: a plate sold whole makes a plate whole elsewhere.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 30, { min: 1, max: 30 }); // ticks between looks
const keepR = param('keepR', 6, { min: 1, max: 30 }); // cells round the core that make the keep
const keepRing = param('keepRing', 2, { min: 0, max: 6 }); // cells round the core whose plates it never sells
const quiet = param('quiet', 3, { min: 0, max: 30 }); // s since a region lost a part before it counts as calm
const region = param('region', 10, { min: 1, max: 80 }); // cells to a side of a region
const hurtAt = param('hurtAt', 0.7, { min: 0, max: 1 }); // share of a push bank under which it comes back even under fire
const float = param('float', 60, { min: 0, max: 500 }); // juice it keeps in the tank ahead of need
// m: an enemy core this near, it heals every tick. Two of it closing on flat ground lose their nose lasers at 19.4 s
// with the cores 440 m apart (each laser sits 77 m ahead of its core, and reaches 300): at 420 the first draft was
// asleep through the only beam fight there is, and lost its laser like the r did (seed 1).
const alertR = param('alertR', 700, { min: 0, max: 2000 });
const beamR = param('beamR', 310, { min: 0, max: 1000 }); // m: how far an enemy beam reaches (a laser's range is 300)
// m: an enemy core this near is scanned for its lasers: its laser up to 90 m ahead of its core, its beam's reach, and
// what it burns up to 90 m ahead of this core.
const scanR = param('scanR', 500, { min: 0, max: 2000 });
const rayScans = param('rayScans', 2, { min: 0, max: 3 }); // enemies scanned for lasers a look, nearest first
const frontR = param('frontR', 600, { min: 0, max: 2000 }); // m: the nearest enemy core within this is its front
const frontAt = param('frontAt', 0.3, { min: -1, max: 1 }); // how square to the front a plate faces before it is not sold first
const bridgeMax = param('bridgeMax', 12, { min: 0, max: 60 }); // cells it builds through to reach a lost rotator or push bank
// Cells it builds through to reach a lost rotator with no laser left at all. Stripped to its keep (hurt test "bare"),
// the perches are 100 cells off and 12 never got there: it made all 528 boosters back and sat there with no beam, and
// a Juggernaut without a beam ends nothing. A plate costs 2.5 to make: the way is about 250, a tenth of the boosters.
const bridgeFar = param('bridgeFar', 140, { min: 0, max: 300 });
const keepMade = param('keepMade', 30, { min: 0, max: 600 }); // s after it makes a part before it may sell it
// 0: no heal between looks, the beams and what an enemy beam is on are healed twice a second like the rest. A test of
// how much of its edge is the every-tick heal (repair is near instant: TIME_SCALE 0.03).
const tickHeal = param('tickHeal', 1, { min: 0, max: 1 });

const TURRET = ['rotF', 'laserF', 'rotB', 'laserB'];
const BANKS = ['fwd', 'rev'];
// A rotator's reach either way (rotator.json, heavyrotator.json): where a lost laser on it would come back.
const RANGE = { rotator: Math.PI / 2, heavyrotator: 2.0944 };
// Most orders a script may give a tick (the prelude).
const ORDERS = 16;

const CELLS = new Map();
const cellOf = (id) => {
  let c = CELLS.get(id);
  if (c === undefined) {
    const m = id.match(/@(-?\d+),(-?\d+)/);
    c = { x: Number(m[1]), y: Number(m[2]) };
    CELLS.set(id, c);
  }
  return c;
};
const key = (x, y) => x * 4096 + y;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const tag0 = (p) => (p.tags.length > 0 ? p.tags[0] : '');
const turretOf = (p) => (TURRET.includes(tag0(p)) ? tag0(p) : null);
const bankOf = (p) => (p.type === 'booster' && BANKS.includes(tag0(p)) ? tag0(p) : null);
// The cell a part's second cell is in, for a laser (two cells, the second one up unturned).
const second = (c, rot) => (rot === 90 ? { x: c.x - 1, y: c.y } : rot === 180 ? { x: c.x, y: c.y - 1 } : rot === 270 ? { x: c.x + 1, y: c.y } : { x: c.x, y: c.y + 1 });

function setup() {
  const core = parts.find((p) => p.type === 'core');
  state.coreId = core.id;
  state.c = cellOf(core.id);
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.heat = {}; // region: when it last lost a part there
  state.seen = {}; // what was lost at the last look
  state.blocked = {}; // part: when its cell was last found blocked
  state.fresh = {}; // what it made, until it is healed to full
  state.made = {}; // what it made: { why, t }
  state.held = {}; // part: when `spare` last turned it down
  state.watch = []; // ids healed every tick: the beams, and what an enemy beam is on
  state.rays = []; // enemy beams as last seen: { x, y, dx, dy }
  state.alert = false;
  state.last = '';
  state.phase = -1;
  // The hull's middle and half sizes: what a cell faces is read off where it is in the sled.
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of parts) {
    const c = cellOf(p.id);
    x0 = Math.min(x0, c.x);
    x1 = Math.max(x1, c.x);
    y0 = Math.min(y0, c.y);
    y1 = Math.max(y1, c.y);
  }
  state.mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, hw: Math.max(1, (x1 - x0) / 2), hh: Math.max(1, (y1 - y0) / 2) };
  state.floor = y0; // the lowest row of the hull (the wheels hang under the row above it)
  // What each push bank had to start with (and what it had lost before this script ran: swapped in mid fight).
  state.had = { fwd: 0, rev: 0 };
  for (const p of parts) if (bankOf(p)) state.had[bankOf(p)]++;
  for (const p of lost() ?? []) if (p.type === 'booster' && BANKS.includes(p.tags[0])) state.had[p.tags[0]]++;
  // The perches: cells within 2 of a beam turret's rotator. Never sold: they hold the turret to the hull.
  state.perch = new Set();
  for (const p of parts) {
    if (p.type !== 'rotator' && p.type !== 'heavyrotator') continue;
    const c = cellOf(p.id);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) state.perch.add(key(c.x + dx, c.y + dy));
  }
  // The plates a turret carries: beside its rotator and laser, off the side away from the hull. Never made again. They
  // fall off with the turret, and a part made goes on the body of the first live part it touches: two of the front
  // turret's four came back on the hull, under the barrel, and held it from turning down past 0.05 rad (it asked for
  // 0.2): 360 s chasing the r with both lasers up and nothing burnt (hurt test "turrets", seed 1).
  state.rides = new Set();
  for (const p of parts) {
    if (p.type !== 'rotator' && p.type !== 'heavyrotator') continue;
    const r = cellOf(p.id);
    const las = parts.find((q) => q.type === 'laser' && Math.abs(cellOf(q.id).x - r.x) + Math.abs(cellOf(q.id).y - r.y) === 1);
    if (!las) continue;
    const l = cellOf(las.id);
    const base = key(2 * r.x - l.x, 2 * r.y - l.y);
    const skip = new Set([key(r.x, r.y), key(l.x, l.y), base]);
    const s2 = second(l, las.rot);
    skip.add(key(s2.x, s2.y));
    for (const c of [r, l]) for (const [dx, dy] of SIDES) if (!skip.has(key(c.x + dx, c.y + dy))) state.rides.add(key(c.x + dx, c.y + dy));
  }
}

const regionOf = (x, y) => `${Math.floor(x / region)},${Math.floor(y / region)}`;
const calm = (x, y) => time - (state.heat[regionOf(x, y)] ?? -1000) > quiet;
const fromCore = (x, y) => Math.max(Math.abs(x - state.c.x), Math.abs(y - state.c.y));

function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

/** Its front: the nearest enemy core it sees within `frontR`, as a unit direction in its own frame and the meters to it. */
function frontNow() {
  for (const c of contacts) {
    if (c.side !== 'enemy' || !c.core || c.pos.x === null || c.pos.y === null) continue;
    if (c.distance > frontR) return null;
    const dx = c.pos.x - self.pos.x;
    const dy = c.pos.y - self.pos.y;
    const co = Math.cos(self.angle);
    const si = Math.sin(self.angle);
    const bx = dx * co + dy * si;
    const by = -dx * si + dy * co;
    const n = Math.hypot(bx, by);
    if (n < 1e-6) return null;
    return { x: bx / n, y: by / n, d: c.distance };
  }
  return null;
}

/** How square a cell faces the front, -1 to 1: where it is in the sled, as a share of its half sizes, toward it. */
function facing(x, y, f) {
  const m = state.mid;
  const ux = (x - m.x) / m.hw;
  const uy = (y - m.y) / m.hh;
  const n = Math.hypot(ux, uy);
  return n < 1e-6 ? 0 : (ux * f.x + uy * f.y) / n;
}

/**
 * Where each enemy laser within reach points now: `{ x, y, dx, dy }`, the barrel and a unit direction. The nearest
 * `rayScans` enemies with a core are scanned for their lasers only (a titan's thousands of parts are never handed over).
 */
function raysNow() {
  const out = [];
  let n = 0;
  for (const c of contacts) {
    if (n >= rayScans) break;
    if (c.side !== 'enemy' || !c.core || c.distance > scanR) continue;
    n++;
    const list = scan(c.id, { of: 'laser', acts: true });
    if (!list) continue;
    for (const p of list) if (p.health > 0 && typeof p.acts === 'number') out.push({ x: p.pos.x, y: p.pos.y, dx: Math.cos(p.acts), dy: Math.sin(p.acts) });
  }
  return out;
}

/** Whether a point in the world is on an enemy beam's line, within `pad` m of it and within its reach. */
function onRay(x, y, pad) {
  for (const r of state.rays) {
    const ex = x - r.x;
    const ey = y - r.y;
    const along = ex * r.dx + ey * r.dy;
    if (along <= 0 || along > beamR) continue;
    if (Math.abs(ex * r.dy - ey * r.dx) < pad) return true;
  }
  return false;
}

/** Its own parts first on each enemy beam's line, two a line: what the beam burns now, and what it burns next. */
function hitsNow() {
  const best = state.rays.map(() => []);
  for (const p of parts) {
    for (let i = 0; i < state.rays.length; i++) {
      const r = state.rays[i];
      const ex = p.pos.x - r.x;
      const ey = p.pos.y - r.y;
      const along = ex * r.dx + ey * r.dy;
      if (along <= 0 || along > beamR) continue;
      if (Math.abs(ex * r.dy - ey * r.dx) > 0.75) continue;
      const b = best[i];
      if (b.length < 2) b.push({ id: p.id, along });
      else if (along < b[1].along) b[1] = { id: p.id, along };
      else continue;
      b.sort((u, v) => u.along - v.along);
    }
  }
  const ids = [];
  for (const b of best) for (const h of b) if (!ids.includes(h.id)) ids.push(h.id);
  return ids;
}

/**
 * Where a lost part would come back, in the world: on the hull from the core, a turret's laser from its rotator, turned
 * as the rotator is now. Null when that cannot be told (its rotator is gone too).
 */
function worldOf(lp, live) {
  let at = live.core;
  let angle = self.angle;
  if (lp.type === 'laser') {
    const rot = live.rot[lp.tags[0] === 'laserF' ? 'rotF' : 'rotB'];
    if (!rot) return null;
    at = rot;
    angle = rot.angle + (rot.out.angle || 0) * (RANGE[rot.type] ?? Math.PI / 2);
  }
  if (!at) return null;
  const c0 = cellOf(at.id);
  const dx = lp.x - c0.x;
  const dy = lp.y - c0.y;
  const co = Math.cos(angle);
  const si = Math.sin(angle);
  return { x: at.pos.x + co * dx - si * dy, y: at.pos.y + si * dx + co * dy, angle };
}

/** Whether a lost part would land in an enemy beam: both cells of a laser, the one cell of anything else. */
function inBeam(lp, live) {
  if (state.rays.length === 0) return false;
  const w = worldOf(lp, live);
  if (!w) return false;
  if (onRay(w.x, w.y, 1.2)) return true;
  if (lp.type !== 'laser') return false;
  const s = second({ x: 0, y: 0 }, lp.rot);
  return onRay(w.x + Math.cos(w.angle) * s.x - Math.sin(w.angle) * s.y, w.y + Math.sin(w.angle) * s.x + Math.cos(w.angle) * s.y, 1.2);
}

/**
 * The beams, and what an enemy beam is on, healed to full: blind orders, refused at once for what is whole, so a quiet
 * tick costs a few calls. Returns the orders it gave.
 */
function medic() {
  let n = 0;
  for (const id of state.watch) {
    if (n >= ORDERS - 4) break;
    heal(id, 1);
    n++;
  }
  return n;
}

/** What the look wants, most wanted first: `{ id, cost, why, hard }`. */
function wants(gone, live, front) {
  const list = [];
  const open = new Set();
  const add = (p, why, hard) => {
    if (open.has(p.id) || time - (state.blocked[p.id] ?? -1000) < 10) return;
    if (inBeam(p, live) || state.rides.has(key(p.x, p.y))) return;
    open.add(p.id);
    list.push({ id: p.id, cost: p.create, why, hard, type: p.type });
  };
  const reach = gone.filter((p) => p.touching);
  const lostAt = new Map();
  for (const p of gone) if (p.type !== 'reactor') lostAt.set(key(p.x, p.y), p);
  // The way to a lost part that does not touch: the lost parts between it and the living robot, the nearest first.
  const way = (targets, most = bridgeMax) => {
    const dist = new Map();
    let queue = [];
    for (const p of targets) {
      dist.set(key(p.x, p.y), 0);
      queue.push(p);
    }
    for (let d = 1; d <= most && queue.length > 0; d++) {
      const next = [];
      for (const p of queue) {
        for (const [dx, dy] of SIDES) {
          const c = key(p.x + dx, p.y + dy);
          const q = lostAt.get(c);
          if (q === undefined || dist.has(c)) continue;
          dist.set(c, d);
          next.push(q);
        }
      }
      queue = next;
    }
    return reach.filter((q) => dist.has(key(q.x, q.y)) && dist.get(key(q.x, q.y)) > 0).sort((a, b) => dist.get(key(a.x, a.y)) - dist.get(key(b.x, b.y)));
  };
  // 1: the beams: rotators, then lasers, then the way to a rotator that hangs in the air.
  for (const t of ['rotF', 'rotB', 'laserF', 'laserB']) for (const p of reach.filter((q) => q.tags[0] === t)) add(p, 'beam', true);
  const rots = gone.filter((q) => (q.tags[0] === 'rotF' || q.tags[0] === 'rotB') && !q.touching);
  if (rots.length > 0) for (const p of way(rots, live.lasers > 0 ? bridgeMax : bridgeFar)) add(p, 'perch', true);
  // 2: the keep and the eyes, nearest the core first.
  for (const p of reach.filter((q) => q.type === 'radar')) add(p, 'eyes', true);
  for (const p of reach.filter((q) => fromCore(q.x, q.y) <= keepR).sort((a, b) => fromCore(a.x, a.y) - fromCore(b.x, b.y))) add(p, 'keep', true);
  // 3: the push banks, the one that lost the larger share first; under `hurtAt`, even under fire.
  const share = (k) => live.bank[k] / Math.max(1, state.had[k]);
  for (const k of BANKS.slice().sort((a, b) => share(a) - share(b))) {
    if (share(k) >= 1) continue;
    const hurt = share(k) < hurtAt;
    const mine = reach.filter((q) => q.type === 'booster' && q.tags[0] === k && (hurt || calm(q.x, q.y)));
    for (const p of mine) add(p, 'drive', hurt);
    if (hurt && mine.length === 0) for (const p of way(gone.filter((q) => q.type === 'booster' && q.tags[0] === k))) add(p, 'drive', false);
  }
  // 4: power and wheels.
  for (const p of reach.filter((q) => q.type === 'reactor' && calm(q.x, q.y))) add(p, 'power', false);
  for (const p of reach.filter((q) => q.type === 'wheel' && calm(q.x, q.y))) add(p, 'wheels', false);
  // 5: its faces: what closes a hole first, facing the front first, then the nearest the core.
  const around = (p) => SIDES.reduce((n, [dx, dy]) => n + (live.at.has(key(p.x + dx, p.y + dy)) ? 1 : 0), 0);
  const faces = reach.filter((q) => ['armorplate', 'densebattery', 'frame'].includes(q.type) && calm(q.x, q.y));
  const score = (p) => around(p) + 2 * (front ? facing(p.x, p.y, front) : 0) - fromCore(p.x, p.y) / 100;
  faces.sort((a, b) => score(b) - score(a));
  for (const p of faces) add(p, 'face', false);
  // 6: the rest: guns, then anything else.
  for (const p of reach.filter((q) => q.type === 'gun' && calm(q.x, q.y))) add(p, 'gun', false);
  for (const p of reach.filter((q) => calm(q.x, q.y))) add(p, 'rest', false);
  return list;
}

/**
 * What it gives up for `short` juice, best first, for `think` to pick from (`spare` keeps what would not cut it in two):
 * enough to cover it twice over, so what `spare` turns down still leaves enough. `hard`: for the beams or the keep.
 */
function offers(short, hard, live, front, busy) {
  const most = Math.min(200, Math.ceil((2 * short) / 5) + 12);
  const keepOut = new Set(state.watch);
  // Never what it made on the way to a turret, nor anything made in the last `keepMade` s: the way out to a perch is the
  // outermost plating furthest from the core, just what the order below sells first, and a stripped keep sold each
  // step of it to pay for the next (124 looks of building it, never a rotator back, hurt test "bare").
  const mine = (id) => {
    const m = state.made[id];
    return m !== undefined && (m.why === 'perch' || time - m.t < keepMade);
  };
  const ok = (p) => !state.sold[p.id] && !busy.has(p.id) && !keepOut.has(p.id) && !mine(p.id) && p.on === '' && time - (state.held[p.id] ?? -1000) >= 5;
  const plates = [];
  const rest = [];
  const keepPlates = [];
  for (const p of parts) {
    if (!ok(p)) continue;
    const c = cellOf(p.id);
    const far = fromCore(c.x, c.y);
    if (p.type === 'armorplate') {
      if (state.perch.has(key(c.x, c.y)) || c.y <= state.floor) continue;
      if (far <= keepR) {
        if (far > keepRing) keepPlates.push({ p, far });
        continue;
      }
      // Off the outside only: sold from the inside, the holes join into a cut.
      if (SIDES.every(([dx, dy]) => live.at.has(key(c.x + dx, c.y + dy)))) continue;
      const f = front ? facing(c.x, c.y, front) : -1;
      plates.push({ p, f, far });
    } else if (hard && far > keepR && (p.type === 'frame' || p.type === 'gun')) rest.push({ p, y: c.y });
  }
  const out = [];
  const back = plates.filter((s) => s.f < frontAt).sort((a, b) => a.f - b.f || b.far - a.far);
  for (const s of back) {
    if (out.length >= most) return out;
    out.push(s.p.id);
  }
  const toward = plates.filter((s) => s.f >= frontAt).sort((a, b) => b.far - a.far);
  for (const s of toward) {
    if (out.length >= most) return out;
    out.push(s.p.id);
  }
  if (!hard) return out;
  rest.sort((a, b) => b.y - a.y);
  for (const s of rest) {
    if (out.length >= most) return out;
    out.push(s.p.id);
  }
  keepPlates.sort((a, b) => b.far - a.far);
  for (const s of keepPlates) {
    if (out.length >= most) return out;
    out.push(s.p.id);
  }
  return out;
}

function think(ordered) {
  const gone = (lost() ?? []).filter((p) => !state.sold[p.id]);
  const seen = {};
  for (const p of gone) {
    seen[p.id] = true;
    if (!state.seen[p.id]) state.heat[regionOf(p.x, p.y)] = time;
  }
  state.seen = seen;
  const work = jobs();
  let money = tank();
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  const busy = new Set(work.jobs.map((j) => j.part));
  let free = work.free;
  let orders = ordered;
  // What lives now: cells, the core, the rotators, the push banks.
  const live = { at: new Set(), core: null, rot: {}, bank: { fwd: 0, rev: 0 }, lasers: 0 };
  const turrets = [];
  for (const p of parts) {
    live.at.add(key(cellOf(p.id).x, cellOf(p.id).y));
    if (p.id === state.coreId) live.core = p;
    const t = turretOf(p);
    if (t) {
      turrets.push(p.id);
      if (t === 'rotF' || t === 'rotB') live.rot[t] = p;
      else live.lasers++;
    }
    const k = bankOf(p);
    if (k) live.bank[k]++;
  }
  const front = frontNow();
  // Enemy beams, and what they are on.
  state.rays = raysNow();
  state.alert = false;
  for (const c of contacts) if (c.side === 'enemy' && c.core && c.distance <= alertR) state.alert = true;
  state.watch = turrets.concat(state.rays.length > 0 ? hitsNow() : []).slice(0, ORDERS - 4);
  // Builds.
  const wish = wants(gone, live, front).filter((w) => !busy.has(w.id));
  const made = {};
  let need = 0;
  let hard = false;
  let why = '';
  // Orders kept back for selling: a stripped keep with an empty tank once spent all 16 a tick on heals the tank turned
  // down (25 fresh parts, each refused), never sold a plate, and sat at 0 for good (hurt test "bare").
  const SELL = 4;
  for (const w of wish) {
    if (free <= 0 || orders >= ORDERS - SELL) break;
    if (money >= w.cost) {
      const done = build(w.id);
      orders++;
      if (done.ok) {
        state.fresh[w.id] = w.why;
        state.made[w.id] = { why: w.why, t: time };
        money -= w.cost;
        free--;
        made[w.why] = (made[w.why] ?? 0) + 1;
      } else if (done.why === 'blocked') state.blocked[w.id] = time;
      continue;
    }
    need += w.cost;
    hard = hard || w.hard;
    if (why === '') why = w.why;
    if (need > 100) break;
  }
  // What it made, healed to full with what is over the float, what it cannot fight without first.
  const rank = { beam: 0, perch: 1, eyes: 1, keep: 2, drive: 3, power: 4 };
  const fresh = Object.keys(state.fresh).sort((a, b) => (rank[state.fresh[a]] ?? 9) - (rank[state.fresh[b]] ?? 9));
  let healed = 0;
  for (const id of fresh) {
    if (free <= 0 || orders >= ORDERS - SELL || money <= 0.5) break;
    if (busy.has(id)) continue;
    const urgent = (rank[state.fresh[id]] ?? 9) <= 2;
    if (!urgent && money <= float) break;
    const done = heal(id, 1);
    orders++;
    if (!done.ok) {
      // Whole, or gone again: crossed off. Short is short: it waits for money.
      if (done.why !== 'tank short' && done.why !== 'busy') delete state.fresh[id];
      continue;
    }
    if (!urgent && money - done.cost < float) {
      stopJob(id);
      need += done.cost;
      if (why === '') why = 'healing';
      break;
    }
    money -= done.cost;
    free--;
    healed++;
    delete state.fresh[id];
  }
  if (healed > 0) made.healed = healed;
  // Selling for what it needs and the float.
  const short = need + float - money;
  if (short > 0 && free > 0 && orders < ORDERS) {
    const offer = offers(short, hard, live, front, busy);
    const may = new Set(offer.length > 0 ? spare(offer) ?? [] : []);
    for (const id of offer) if (!may.has(id)) state.held[id] = time;
    let got = 0;
    let n = 0;
    for (const id of offer) {
      if (free <= 0 || got >= short || orders >= ORDERS) break;
      if (!may.has(id)) continue;
      const done = scrap(id);
      orders++;
      if (done.ok) {
        const gives = id.startsWith('armorplate') ? 5 : 1;
        state.sold[id] = true;
        state.due[id] = gives;
        got += gives;
        free--;
        n++;
      } else if (done.why === 'too many orders this tick') break;
    }
    if (n > 0) log(`sell ${n} for ${why || 'the float'}: need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
  }
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '') say(`made ${list}: fwd ${live.bank.fwd}/${state.had.fwd} rev ${live.bank.rev}/${state.had.rev}, tank ${money.toFixed(1)}, ${gone.length} lost, ${state.rays.length} beams on it`);
  // Out of orders with more to make: look again next tick.
  return orders >= ORDERS - SELL && wish.length > 0;
}

function tick() {
  if (repairOn < 1) {
    sleep(30);
    return;
  }
  const now = Math.round(time * 60);
  // Its looks fall on a tick of its own between the beat its builds land on (every 30 ticks): `random` is seeded per
  // robot, so two of it in one world do not look on the same tick.
  if (state.phase < 0) state.phase = 3 + Math.floor(random() * 25);
  const look = state.again || (now - state.phase) % every === 0;
  const ordered = state.alert && (tickHeal > 0 || look) ? medic() : 0;
  state.again = look ? think(ordered) : false;
  if ((state.alert && tickHeal > 0) || state.again) return;
  sleep(every - 1 - ((now - state.phase) % every + every) % every);
}
