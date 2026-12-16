// Repair of titan-juggernaut-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot drives on whatever is left. It looks every `busyEvery` ticks
// while jobs run and every `every` without: a job is a few ticks and lands the tick it is done, and a new part must touch
// one that has landed, so a hole closes a ring a look. With an enemy within `alertR` it also heals its beams and what an
// enemy beam is on every tick. Param `repair` 0 turns it all off.
//
// A sled of 3609 plates round a core 50 cells deep, so what ends a Juggernaut is a beam, not a hit: its guns all point
// up, and a ram breaks a few plates of a face 80 cells thick. Its own two beams sit outside the armor (the front one on
// a perch above the nose), and a laser has 40 health and takes a beam in full (600 a second): 4 ticks. Two of them
// closing on flat ground burn each other's nose lasers at 19.4 s, the cores still 440 m apart (a laser is worth most per
// health to the pilot's pick). The pilot with no beam on its nose stands back for good, and with no arena two r's sit
// 1700 m apart to the end (a draw, seeds 1 and 2). One that keeps its nose beam chases the other and burns it down to
// its core, about 180 s of beam (seed 1 on an 80 km ground: core gone at 202 s). So, most wanted first:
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
// It mends too: hurt parts round where it last lost one, from what is over the float (`mend`).
//
// For the any-number-of-jobs engine and the welder (2026-11-18): it counts every order against the 16 a tick, refused
// ones too, and pays builds and heals from what the tank holds now, not from sales still running. Each sale loop stops
// at the first refusal (the rest of a `spare()` list holds together only sold whole and in order) and it never offers a
// part with a job on it, or one it made and has not healed. A build refused for anything but money is passed over for
// the next (`skipFor`, `blockFor`), and it says what it made and sold at most once a second.
//
// A part in use (a beam firing, a rotator turning, a booster pushing, a radar on) cannot be healed, or for 1 s after
// (2026-11-22). Its heals are blind orders, so it keeps when each part may next be healed (`state.busyTo`): a part
// refused `in use`, or one it made whose heal has ended (stopped, maybe, by the part going into use), is not ordered
// again until an `own()` of it, on a tick it does not look, says it is not in use. What it made is crossed off its
// list only once that `own()` finds it whole, or not in use after its heal (as it was crossed off before).

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 10, { min: 1, max: 60 }); // ticks between looks with no job running
// And with jobs running: what lands opens the next ring (a plate is 4 ticks). It looked every 30 ticks, on the half
// second its builds landed on when jobs waited for slots: with jobs landing the tick they are done, each ring of a hole
// waited up to half a second for the next look.
const busyEvery = param('busyEvery', 3, { min: 1, max: 60 });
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
// 0: no heal between looks, the beams and what an enemy beam is on are healed twice a second like the rest. A test of
// how much of its edge is the every-tick heal (repair is near instant: TIME_SCALE 0.03).
const tickHeal = param('tickHeal', 1, { min: 0, max: 1 });
// s a plate `spare` turned down waits before it is offered again (it was 5: with a look every few ticks, one turned down
// only because a sale beside it was still running sat out 5 s).
const heldFor = param('heldFor', 2, { min: 0, max: 30 });
// s a lost part whose build was refused for any reason but money (`blocked`, `not touching`, `cut off by a sale`) is
// passed over for the next.
const skipFor = param('skipFor', 1, { min: 0, max: 30 });
// Mending: hurt parts round where it last lost one, healed once every `mendEvery` s from what is over the float (and
// sold for, like a fresh part). It healed only what it made and what an enemy beam was on: the plates round a hole a
// dart blew stayed at a third for good.
const mendEvery = param('mendEvery', 1, { min: 0.1, max: 30 });
const mendFor = param('mendFor', 30, { min: 0, max: 300 }); // s after a loss that it mends round it
const mendMost = param('mendMost', 40, { min: 1, max: 200 }); // parts nearest the loss it looks at
const mendAt = param('mendAt', 0.8, { min: 0, max: 1 }); // share of full health under which a part is mended
const blockFor = param('blockFor', 10, { min: 0, max: 60 }); // s a lost part whose cell was found blocked is passed over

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
// What each walk of `parts` asks of a part, worked out once a part id (its id names its type and cell, its tags never
// change): its cell, the cell's key, its turret and its push bank; and, from what `setup` worked out (the core's cell,
// the perches, the floor), its cells from the core and whether it is a perch or the floor (`fixed`: never sold).
const FACTS = new Map();
const factsOf = (p) => {
  let f = FACTS.get(p.id);
  if (f === undefined) {
    const c = cellOf(p.id);
    const k = key(c.x, c.y);
    f = { x: c.x, y: c.y, k, turret: turretOf(p), bank: bankOf(p), far: fromCore(c.x, c.y), fixed: state.perch.has(k) || c.y <= state.floor, offer: -1 };
    f.offer = offerKind(p.type, f);
    FACTS.set(p.id, f);
  }
  return f;
};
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
  state.until = {}; // part: passed over until then, its build refused (its cell blocked, or nothing to land on)
  state.fresh = {}; // what it made, until it is healed to full
  // part: in use until then (from `own()`'s `busy`), or to be read again before its next heal once that is past
  state.busyTo = {};
  state.after = {}; // what it made and ordered healed: crossed off once read whole or not in use
  state.hits = []; // where it lost parts, newest first: { x, y, cx, cy, t } (world and cell)
  state.mendAt = -1000; // when it last mended
  state.mendNeed = 0; // what the last mend could not pay
  state.held = {}; // part: when `spare` last turned it down
  state.watch = []; // ids healed every tick: the beams, and what an enemy beam is on
  state.rays = []; // enemy beams as last seen: { x, y, dx, dy }
  state.alert = false;
  state.tally = {}; // what it made and sold since it last said so
  state.toldAt = -1;
  state.next = -1; // tick of its next look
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
  const had = lost();
  for (const p of had ?? []) if (p.type === 'booster' && BANKS.includes(p.tags[0])) state.had[p.tags[0]]++;
  // With nothing lost, `parts` is the whole blueprint in its order (`lostNow`).
  if (had !== null && had.length === 0) {
    ORDER = new Map();
    for (let i = 0; i < parts.length; i++) ORDER.set(parts[i].id, i);
  }
  // The perches: cells within 2 of a beam turret's rotator. Never sold: they hold the turret to the hull.
  state.perch = new Set();
  for (const p of parts) {
    if (p.type !== 'rotator' && p.type !== 'heavyrotator') continue;
    const c = cellOf(p.id);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) state.perch.add(key(c.x + dx, c.y + dy));
  }
  // The plates a turret carries: beside its rotator and laser, off the side away from the hull. Never made again. They
  // fall off with the turret, and a part made goes on the body of the first live part it touches: two of the front
  // turret's four came back on the hull, welded under the barrel of a turret that turns. A turret made again does not
  // turn down past 0.05 rad even without them (it asked for 0.2, and chased the r 360 s with nothing burnt, hurt test
  // "turrets", seed 1: an open question in the engine), so they stay off rather than risk a second jam.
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

// A cell's region, named once a cell: `calm` asks it for every lost part each look.
const REGIONS = new Map();
const regionOf = (x, y) => {
  const k = key(x, y);
  let r = REGIONS.get(k);
  if (r === undefined) {
    r = `${Math.floor(x / region)},${Math.floor(y / region)}`;
    REGIONS.set(k, r);
  }
  return r;
};
const calm = (x, y) => time - (state.heat[regionOf(x, y)] ?? -1000) > quiet;
const fromCore = (x, y) => Math.max(Math.abs(x - state.c.x), Math.abs(y - state.c.y));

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
  const rays = state.rays;
  for (const p of parts) {
    const px = p.pos.x;
    const py = p.pos.y;
    for (let i = 0; i < rays.length; i++) {
      const r = rays[i];
      const ex = px - r.x;
      const ey = py - r.y;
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
 * tick costs a few calls. A part with a heal running is passed over.
 */
function medic() {
  if (state.watch.length === 0) return;
  // A part with a heal running answers `busy`: no order spent on it.
  const busy = new Set((jobs()?.jobs ?? []).map((j) => j.part));
  const ids = state.watch.filter((id) => !busy.has(id) && !state.sold[id]);
  settle(ids, busy);
  let n = 0;
  for (const id of ids) {
    if (n >= ORDERS - 4) break;
    // In use, or not read since it was: heal() would refuse it.
    if (state.busyTo[id] !== undefined) continue;
    const done = heal(id, 1);
    n++;
    if (done && done.why === 'in use') state.busyTo[id] = time;
  }
}

/**
 * Of these parts, those `state.busyTo` holds back whose time is up (and with no job on them) are read with one `own()`:
 * in use, held back until it says; not, ordered again. One it made is crossed off its list whole, or not in use after
 * its heal (a heal stopped by use leaves it on). A scan: with none left this tick it reads them later.
 */
function settle(ids, busy) {
  const ask = ids.filter((id) => state.busyTo[id] !== undefined && state.busyTo[id] <= time && !busy.has(id)).slice(0, 200);
  if (ask.length === 0) return;
  const list = own({ of: ask });
  if (!list) return;
  const alive = new Set();
  for (const p of list) {
    alive.add(p.id);
    if (p.health >= p.maxHealth) delete state.fresh[p.id];
    if (p.busy > 0) {
      state.busyTo[p.id] = time + p.busy;
      delete state.after[p.id];
      continue;
    }
    delete state.busyTo[p.id];
    if (state.after[p.id]) delete state.fresh[p.id];
    delete state.after[p.id];
  }
  // Gone: a heal on it is refused and crosses it off as it always did.
  for (const id of ask) {
    if (alive.has(id)) continue;
    delete state.busyTo[id];
    delete state.after[id];
  }
}

/** What the look wants, most wanted first: `{ id, cost, why, hard }`. */
function wants(gone, live, front) {
  const list = [];
  const open = new Set();
  // What `add` turned down this look: why it was (its build refused lately, in a beam, on a turret) holds all look.
  const no = new Set();
  const add = (p, why, hard) => {
    if (open.has(p.id) || no.has(p.id)) return;
    if (time < (state.until[p.id] ?? -1) || inBeam(p, live) || state.rides.has(key(p.x, p.y))) {
      no.add(p.id);
      return;
    }
    open.add(p.id);
    list.push({ id: p.id, cost: p.create, why, hard, type: p.type });
  };
  // One walk of what was lost: what touches, by what it is for, each list in the order `lost()` gives.
  const reach = [];
  const reachKey = []; // each one's cell key
  const reachCalm = []; // whether its region is calm
  const lostAt = new Map();
  const rots = []; // lost rotators that do not touch
  const beams = { rotF: [], rotB: [], laserF: [], laserB: [] };
  const radars = [];
  const keepIn = []; // within `keepR` of the core: { p, far }
  const drive = { fwd: [], rev: [] }; // push banks: { p, calm }
  const reactors = [];
  const wheels = [];
  const faces = []; // { p, s }: s its score, below
  const guns = [];
  for (const p of gone) {
    const k = key(p.x, p.y);
    if (p.type !== 'reactor') lostAt.set(k, p);
    const t = p.tags[0];
    if (!p.touching) {
      if (t === 'rotF' || t === 'rotB') rots.push(p);
      continue;
    }
    const c = calm(p.x, p.y);
    reach.push(p);
    reachKey.push(k);
    reachCalm.push(c);
    if (t === 'rotF' || t === 'rotB' || t === 'laserF' || t === 'laserB') beams[t].push(p);
    if (p.type === 'radar') radars.push(p);
    const far = fromCore(p.x, p.y);
    if (far <= keepR) keepIn.push({ p, far });
    if (p.type === 'booster' && (t === 'fwd' || t === 'rev')) drive[t].push({ p, calm: c });
    if (!c) continue;
    if (p.type === 'reactor') reactors.push(p);
    else if (p.type === 'wheel') wheels.push(p);
    else if (p.type === 'gun') guns.push(p);
    else if (p.type === 'armorplate' || p.type === 'densebattery' || p.type === 'frame') {
      // 5, below: what closes a hole first, facing the front first, then the nearest the core.
      const around = (live.at.has(k + 4096) ? 1 : 0) + (live.at.has(k - 4096) ? 1 : 0) + (live.at.has(k + 1) ? 1 : 0) + (live.at.has(k - 1) ? 1 : 0);
      faces.push({ p, s: around + 2 * (front ? facing(p.x, p.y, front) : 0) - far / 100 });
    }
  }
  // The way to a lost part that does not touch: the lost parts between it and the living robot, the nearest first.
  const way = (targets) => {
    const dist = new Map();
    let queue = [];
    for (const p of targets) {
      dist.set(key(p.x, p.y), 0);
      queue.push(p);
    }
    for (let d = 1; d <= bridgeMax && queue.length > 0; d++) {
      const next = [];
      for (const p of queue) {
        const k = key(p.x, p.y);
        // SIDES, in its order: x + 1, x - 1, y + 1, y - 1.
        for (let s = 0; s < 4; s++) {
          const c = s === 0 ? k + 4096 : s === 1 ? k - 4096 : s === 2 ? k + 1 : k - 1;
          const q = lostAt.get(c);
          if (q === undefined || dist.has(c)) continue;
          dist.set(c, d);
          next.push(q);
        }
      }
      queue = next;
    }
    const out = [];
    for (let i = 0; i < reach.length; i++) {
      const d = dist.get(reachKey[i]);
      if (d !== undefined && d > 0) out.push({ p: reach[i], d });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  };
  // 1: the beams: rotators, then lasers, then the way to a rotator that hangs in the air.
  for (const t of ['rotF', 'rotB', 'laserF', 'laserB']) for (const p of beams[t]) add(p, 'beam', true);
  if (rots.length > 0) for (const w of way(rots)) add(w.p, 'perch', true);
  // 2: the keep and the eyes, nearest the core first.
  for (const p of radars) add(p, 'eyes', true);
  keepIn.sort((a, b) => a.far - b.far);
  for (const s of keepIn) add(s.p, 'keep', true);
  // 3: the push banks, the one that lost the larger share first; under `hurtAt`, even under fire.
  const share = (k) => live.bank[k] / Math.max(1, state.had[k]);
  for (const k of BANKS.slice().sort((a, b) => share(a) - share(b))) {
    if (share(k) >= 1) continue;
    const hurt = share(k) < hurtAt;
    let mine = 0;
    for (const s of drive[k]) {
      if (!hurt && !s.calm) continue;
      add(s.p, 'drive', hurt);
      mine++;
    }
    if (hurt && mine === 0) for (const w of way(gone.filter((q) => q.type === 'booster' && q.tags[0] === k))) add(w.p, 'drive', false);
  }
  // 4: power and wheels.
  for (const p of reactors) add(p, 'power', false);
  for (const p of wheels) add(p, 'wheels', false);
  // 5: its faces: what closes a hole first, facing the front first, then the nearest the core (scored above).
  faces.sort((a, b) => b.s - a.s);
  for (const s of faces) add(s.p, 'face', false);
  // 6: the rest: guns, then anything else.
  for (const p of guns) add(p, 'gun', false);
  for (let i = 0; i < reach.length; i++) if (reachCalm[i]) add(reach[i], 'rest', false);
  return list;
}

/**
 * The parts `offers` may give up, as far as what does not change while it has the same parts goes (`at`: the cells
 * that live, kept with them): in parts order, each its place in `parts`, its facts and its kind: 0 a plate past
 * `keepR` with a cell beside it empty (off the outside only: sold from the inside, the holes join into a cut), 1 a
 * plate in the ring past `keepRing`, 2 a frame or gun past `keepR` (for a hard want only). Kept with the look.
 */
// A part's kind for `offerable`, from its type and facts (neither ever changes): -1 never offered.
function offerKind(type, c) {
  if (type === 'armorplate') {
    if (c.fixed) return -1;
    if (c.far <= keepR) return c.far > keepRing ? 1 : -1;
    return 0;
  }
  if (type === 'frame' || type === 'gun') return c.far > keepR ? 2 : -1;
  return -1;
}

function offerable(at) {
  const look = LOOK;
  if (look !== null && look.parts === parts && look.offer !== undefined && look.offerAt === at) return look.offer;
  const list = [];
  let i = 0;
  for (const p of parts) {
    let c = FACTS.get(p.id);
    if (c === undefined) c = factsOf(p);
    const kind = c.offer;
    // The cells beside a plate past the keep: x + 1, x - 1, y + 1, y - 1, as keys.
    if (kind >= 0 && !(kind === 0 && at.has(c.k + 4096) && at.has(c.k - 4096) && at.has(c.k + 1) && at.has(c.k - 1))) list.push({ i, c, kind });
    i++;
  }
  if (look !== null && look.parts === parts) {
    look.offer = list;
    look.offerAt = at;
  }
  return list;
}

/**
 * What it gives up for `short` juice, best first, for `think` to pick from (`spare` keeps what would not cut it in two):
 * enough to cover it twice over, so what `spare` turns down still leaves enough. `hard`: for the beams or the keep.
 */
function offers(short, hard, live, front, busy) {
  const most = Math.min(200, Math.ceil((2 * short) / 5) + 12);
  const keepOut = new Set(state.watch);
  // Never what has a job on it (its scrap is refused, and the sale loop stops at the first refusal), nor what it made
  // and has not healed yet: a plate made at the back was the first offered, sold at 1 percent for next to nothing.
  const plates = [];
  const rest = [];
  const keepPlates = [];
  const at = live.at;
  // Only plates, and frames and guns for a hard want, can be offered: the type is read first (of 5000 parts, the
  // lookups below for each one were most of a look). What a part's facts are never changes, so reading fewer of them
  // changes nothing.
  // What of that never changes while it has the same parts (a part's type and facts, which cells live) is worked out
  // once a look (`offerable`): the plates past the keep with an empty cell beside, the plates in the ring, and the
  // frames and guns past the keep, in parts order. Each is then read for what does change, as before.
  for (const e of offerable(at)) {
    const kind = e.kind;
    if (kind === 2 && !hard) continue;
    const p = parts[e.i];
    const id = p.id;
    if (state.sold[id] || busy.has(id) || keepOut.has(id) || state.fresh[id] || p.on !== '' || time - (state.held[id] ?? -1000) < heldFor) continue;
    if (kind === 0) {
      const c = e.c;
      const f = front ? facing(c.x, c.y, front) : -1;
      plates.push({ p, f, far: c.far });
    } else if (kind === 1) keepPlates.push({ p, far: e.c.far });
    else rest.push({ p, y: e.c.y });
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

/**
 * Hurt parts round the places it lost one in the last `mendFor` s, newest first, healed with what is over the float,
 * fewest health first. What it cannot pay goes on `state.mendNeed`, sold for at the next look. A place with nothing
 * hurt left round it is crossed off.
 */
function mend(cash, free, busy) {
  let paid = 0;
  let healed = 0;
  let owed = 0;
  state.hits = state.hits.filter((h) => time - h.t < mendFor);
  for (const h of state.hits.slice()) {
    if (free <= 0) break;
    const list = own({ near: { x: h.x, y: h.y }, most: mendMost });
    if (!list) break;
    for (const p of list) {
      if (p.busy > 0) state.busyTo[p.id] = time + p.busy;
      else if (state.busyTo[p.id] !== undefined && !busy.has(p.id)) delete state.busyTo[p.id];
    }
    const hurt = list.filter((p) => p.health < mendAt * p.maxHealth && p.health > 0 && !(p.busy > 0) && !busy.has(p.id) && !state.sold[p.id] && !state.fresh[p.id]);
    if (hurt.length === 0) {
      state.hits = state.hits.filter((o) => o !== h);
      continue;
    }
    hurt.sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
    for (const p of hurt) {
      if (free <= 0) break;
      if (cash - paid - p.heal < float) {
        owed += p.heal;
        continue;
      }
      const done = heal(p.id, 1);
      free--;
      if (!done.ok) continue;
      paid += done.cost;
      healed++;
    }
    // One place a mend: `own` is a scan, 4 a tick.
    break;
  }
  state.mendNeed = Math.min(owed, 60);
  return { paid, healed };
}

// The parts it had at its last look (that look's `parts`), and what it read off them while they stay the same: the
// answer of `lost()` (and its entries by cell) and what lives (`liveNow`). `PREV`: the look before, once they changed.
let LOOK = null; // { parts, lost, byCell, live }
let PREV = null;
// Where each part is in the blueprint, from `parts` at setup when it had lost nothing: `lost()` lists in that order,
// and `parts` keeps it. Null when it had lost parts at setup: then a look with parts changed asks `lost()` for all.
let ORDER = null;
// Cells from a part's own cell within which a part made or lost may change whether a lost part touches: a footprint
// reaches 2 cells from a part's cell (a reactor, turned), so two parts whose cells are 5 apart can meet face to face.
const TOUCH = 5;
// Parts changed since the last look past which it asks `lost()` for all.
const CHANGED = 40;

/**
 * Whether it has the same parts as at its last look, id for id; if not, they are its look's parts from now on. A part
 * that is as it was is the same object as then, so most need no id read.
 */
function sameParts() {
  const was = LOOK === null ? null : LOOK.parts;
  if (was !== null && was.length === parts.length) {
    const n = parts.length;
    let i = 0;
    while (i < n && (parts[i] === was[i] || parts[i].id === was[i].id)) i++;
    if (i === n) {
      LOOK.parts = parts;
      return true;
    }
  }
  PREV = LOOK;
  LOOK = { parts, lost: null, byCell: null, live: null };
  return false;
}

/**
 * `lost()`, or its last answer again while the robot has the same parts it had then (`same`): what it lists, and which
 * of them touch, is its live parts and nothing else (it has no bays, decouplers or parts it made up), and reading
 * thousands of them back was most of a look. A look still spends its scan on it (`lost({ of: [] })` lists nothing), so
 * the scans after it give null on the same ticks as before.
 */
function lostNow(same) {
  if (same && LOOK.lost !== null) return lost({ of: [] }) === null ? null : LOOK.lost;
  const was = !same && PREV !== null && PREV.lost !== null && ORDER !== null ? PREV : null;
  PREV = null;
  const list = was !== null ? lostSince(was) : lost();
  if (list !== null) LOOK.lost = list;
  return list;
}

/**
 * `lost()` worked out from the last look's answer (`was`) and what changed since: the parts it lost and made since
 * (`parts` then and now, walked in blueprint order), and the lost parts within `TOUCH` cells of one of them (whether
 * they touch may have changed), asked again with one `lost({ of })`; the rest of the last answer stands as it was. The
 * same one scan as `lost()`. All of it asked again past `CHANGED` changed parts, or with a part not in `ORDER`.
 */
function lostSince(was) {
  const old = was.parts;
  const changed = []; // the cells of the parts lost and made since
  const ask = []; // ids to ask again
  let i = 0;
  let j = 0;
  const n0 = old.length;
  const n1 = parts.length;
  while (i < n0 || j < n1) {
    // The run of parts as they were, walked without a block of its own (on QuickJS a const made each pass is a good
    // part of it).
    while (i < n0 && j < n1 && (old[i] === parts[j] || old[i].id === parts[j].id)) {
      i++;
      j++;
    }
    if (i >= n0 && j >= n1) break;
    const a = i < n0 ? old[i] : null;
    const b = j < n1 ? parts[j] : null;
    const ia = a === null ? Infinity : ORDER.get(a.id);
    const ib = b === null ? Infinity : ORDER.get(b.id);
    if (ia === undefined || ib === undefined || changed.length >= CHANGED) return lost();
    if (ia < ib) {
      ask.push(a.id);
      changed.push(cellOf(a.id));
      i++;
    } else {
      changed.push(cellOf(b.id));
      j++;
    }
  }
  let byCell = was.byCell;
  if (byCell === null) {
    byCell = new Map();
    for (const e of was.lost) byCell.set(key(e.x, e.y), e);
  }
  const asked = new Set(ask);
  for (const c of changed) {
    for (let dx = -TOUCH; dx <= TOUCH; dx++) {
      for (let dy = -TOUCH; dy <= TOUCH; dy++) {
        const e = byCell.get(key(c.x + dx, c.y + dy));
        if (e !== undefined && !asked.has(e.id)) {
          asked.add(e.id);
          ask.push(e.id);
        }
      }
    }
  }
  const got = lost({ of: ask });
  if (got === null) return null;
  // The last answer less what was asked again, and what came back, both in blueprint order.
  const out = [];
  let k = 0;
  for (const e of was.lost) {
    if (asked.has(e.id)) {
      byCell.delete(key(e.x, e.y));
      continue;
    }
    const at = ORDER.get(e.id);
    while (k < got.length && ORDER.get(got[k].id) < at) out.push(got[k++]);
    out.push(e);
  }
  while (k < got.length) out.push(got[k++]);
  for (const e of got) byCell.set(key(e.x, e.y), e);
  LOOK.byCell = byCell;
  return out;
}

/**
 * What lives now: cells, the core, the rotators, the push banks, and its turrets' parts. The cells, banks and turrets
 * are kept while it has the same parts (`same`); the core and rotators are this tick's objects, by where they are in
 * `parts`.
 */
function liveNow(same) {
  let s = same ? LOOK.live : null;
  if (s === null) {
    s = { at: new Set(), core: -1, rotF: -1, rotB: -1, bank: { fwd: 0, rev: 0 }, turrets: [] };
    // Over every part (5000) each time one is lost or made: each id read once and its facts looked up here, not
    // through factsOf (a call a part).
    const at = s.at;
    const coreId = state.coreId;
    let i = 0;
    for (const p of parts) {
      const id = p.id;
      let f = FACTS.get(id);
      if (f === undefined) f = factsOf(p);
      at.add(f.k);
      if (id === coreId) s.core = i;
      const t = f.turret;
      if (t) {
        s.turrets.push(id);
        if (t === 'rotF') s.rotF = i;
        else if (t === 'rotB') s.rotB = i;
      }
      if (f.bank) s.bank[f.bank]++;
      i++;
    }
    LOOK.live = s;
  }
  const rot = {};
  if (s.rotF >= 0) rot.rotF = parts[s.rotF];
  if (s.rotB >= 0) rot.rotB = parts[s.rotB];
  return { live: { at: s.at, core: s.core >= 0 ? parts[s.core] : null, rot, bank: s.bank }, turrets: s.turrets };
}

function think() {
  const same = sameParts();
  const gone = (lostNow(same) ?? []).filter((p) => !state.sold[p.id]);
  const seen = {};
  for (const p of gone) {
    seen[p.id] = true;
    if (!state.seen[p.id]) {
      state.heat[regionOf(p.x, p.y)] = time;
      if (p.type !== 'laser') state.hit = { cx: p.x, cy: p.y };
    }
  }
  state.seen = seen;
  const work = jobs();
  // `cash` is what the tank holds now, `money` that and what the sales under way will bring. Builds and heals are paid
  // from cash: a build ordered on a sale that has not landed is refused (`tank short`), and a heal on it stops short.
  let cash = tank();
  let money = cash;
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  const busy = new Set(work.jobs.map((j) => j.part));
  // The orders it has left this tick (16 less the medic's), refused ones counted too.
  let free = work.free;
  // What lives now: cells, the core, the rotators, the push banks.
  const { live, turrets } = liveNow(same);
  // Where it was hit last, in the world (a part's cell from the core's): the place to mend round.
  if (state.hit && live.core) {
    const h = state.hit;
    state.hit = null;
    const w = worldOf({ type: 'plate', x: h.cx, y: h.cy }, live);
    if (w) {
      state.hits = state.hits.filter((o) => Math.abs(o.cx - h.cx) + Math.abs(o.cy - h.cy) > 6 && time - o.t < mendFor);
      state.hits.unshift({ x: w.x, y: w.y, cx: h.cx, cy: h.cy, t: time });
      if (state.hits.length > 4) state.hits.length = 4;
    }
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
  let left = 0; // wants it could pay and had no order for
  for (const w of wish) {
    if (money >= w.cost) {
      // Paid, but the sale for it has not landed: it waits a look or two.
      if (cash < w.cost) continue;
      if (free <= SELL) {
        left++;
        continue;
      }
      const done = build(w.id);
      free--;
      if (done.ok) {
        state.fresh[w.id] = w.why;
        delete state.busyTo[w.id];
        delete state.after[w.id];
        money -= w.cost;
        cash -= w.cost;
        made[w.why] = (made[w.why] ?? 0) + 1;
      } else if (done.why !== 'tank short') state.until[w.id] = time + (done.why === 'blocked' ? blockFor : skipFor);
      continue;
    }
    need += w.cost;
    hard = hard || w.hard;
    if (why === '') why = w.why;
    if (need > 100) break;
  }
  // What it made, healed to full with what is over the float, what it cannot fight without first.
  const rank = { beam: 0, perch: 1, eyes: 1, keep: 2, drive: 3, power: 4 };
  // Each one's rank read once, not twice a comparison: the same comparisons, so the same order.
  const fresh = Object.keys(state.fresh)
    .map((id) => ({ id, r: rank[state.fresh[id]] ?? 9 }))
    .sort((a, b) => a.r - b.r)
    .map((s) => s.id);
  let healed = 0;
  for (const id of fresh) {
    if (free <= SELL || cash <= 0.5) break;
    if (busy.has(id) || state.busyTo[id] !== undefined) continue;
    const urgent = (rank[state.fresh[id]] ?? 9) <= 2;
    if (!urgent && cash <= float) break;
    const done = heal(id, 1);
    free--;
    if (!done.ok) {
      // Whole, or gone again: crossed off. Short is short: it waits for money. Cut off by a sale: it waits for the
      // sale to land. In use: it waits for an `own()` that says it is not.
      if (done.why === 'in use') state.busyTo[id] = time;
      else if (done.why !== 'tank short' && done.why !== 'busy' && done.why !== 'cut off by a sale') delete state.fresh[id];
      continue;
    }
    if (!urgent && cash - done.cost < float) {
      stopJob(id);
      need += done.cost;
      if (why === '') why = 'healing';
      break;
    }
    money -= done.cost;
    cash -= done.cost;
    healed++;
    // Crossed off by an `own()` once the heal is over (see `settle`): a heal stops when its part goes into use.
    state.busyTo[id] = time;
    state.after[id] = true;
  }
  if (healed > 0) made.healed = healed;
  // Selling for what it needs and the float, and what the last mend could not pay.
  if (need === 0 && state.mendNeed > 0) {
    need = state.mendNeed;
    why = 'mending';
  }
  const short = need + float - money;
  let sold = 0;
  let got = 0;
  if (short > 0 && free > 0) {
    const offer = offers(short, hard, live, front, busy);
    const may = spare(offer) ?? [];
    const kept = new Set(may);
    for (const id of offer) if (!kept.has(id)) state.held[id] = time;
    // `spare` keeps each id with all those before it gone: its list holds together only sold whole and in order, so
    // the first refusal (cut off by a sale under way, or it would cut one off) ends the loop, and the rest wait for the
    // next look and a fresh `spare`. It went on past a refusal, and could sell what held up a part it kept.
    for (const id of may) {
      if (free <= 0 || got >= short) break;
      const done = scrap(id);
      free--;
      if (!done.ok) break;
      const gives = id.startsWith('armorplate') ? 5 : 1;
      state.sold[id] = true;
      state.due[id] = gives;
      got += gives;
      sold++;
    }
  }
  // Mending, last: `own` is a scan, and `lost`, the enemy's lasers and `spare` come first in the 4 a tick.
  if (time - state.mendAt >= mendEvery && free > 0) {
    state.mendAt = time;
    const m = mend(cash, free, busy);
    cash -= m.paid;
    money -= m.paid;
    if (m.healed > 0) made.mended = m.healed;
  }
  // What it made and sold, once a second at most: it looks every few ticks while it works.
  const t = state.tally;
  for (const k of Object.keys(made)) t[k] = (t[k] ?? 0) + made[k];
  if (sold > 0) {
    t.sold = (t.sold ?? 0) + sold;
    t.got = (t.got ?? 0) + got;
    t.for = why || 'the float';
  }
  if (time - state.toldAt >= 1 && Object.keys(t).length > 0) {
    state.toldAt = time;
    const list = Object.keys(t).filter((k) => k !== 'sold' && k !== 'got' && k !== 'for').map((k) => `${k} ${t[k]}`).join(', ');
    const sale = t.sold ? `sold ${t.sold} (${t.got}) for ${t.for}` : '';
    log(`${[list === '' ? '' : `made ${list}`, sale].filter((x) => x !== '').join('; ')}: fwd ${live.bank.fwd}/${state.had.fwd} rev ${live.bank.rev}/${state.had.rev}, tank ${money.toFixed(1)}, ${gone.length} lost, ${state.rays.length} beams on it`);
    state.tally = {};
  }
  // Out of orders with more it could pay for: look again next tick.
  return left > 0;
}

function tick() {
  if (repairOn < 1) {
    sleep(every - 1);
    return;
  }
  const now = Math.round(time * 60);
  // Its first look on a tick of its own draw (`random` is seeded per robot): two of it in one world, spawned together,
  // look on different ticks.
  if (state.next < 0) state.next = now + Math.floor(random() * every);
  if (state.alert && tickHeal > 0) medic();
  if (now >= state.next) {
    const again = think();
    // Jobs running (what it just ordered, a sale, a heal): it looks again as soon as they land.
    const running = (jobs()?.jobs.length ?? 0) > 0;
    state.next = now + (again ? 1 : running ? busyEvery : every);
  } else {
    // The tick before a look (it sleeps to it): what it made and holds back from healing, read for the look.
    const fresh = Object.keys(state.fresh);
    if (fresh.length > 0) settle(fresh, new Set((jobs()?.jobs ?? []).map((j) => j.part)));
  }
  if (state.alert && tickHeal > 0) return;
  sleep(Math.max(0, state.next - now - 1));
}
