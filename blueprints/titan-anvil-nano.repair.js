// Repair of titan-anvil-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot flies on whatever is left. It looks `every` ticks, and every
// `busyEvery` while jobs it ordered are running: a job is a few ticks and lands the tick it is done, and a new part must
// touch one that has landed, so it grows back a ring at a time, a look for each. Param `repair` 0 turns it all off.
//
// A brick that rams: a hard hit breaks what is near the contact, about 6 m deep, so what it loses is one face at a time.
// What it makes, most wanted first:
// 1. The keep: anything lost round the core goes back at once, hit or not.
// 2. Its boosters, the group that lost most first. Each of the six (lift halves `la` `lb`, push sides `pa` `pb`, ends
//    `ra` `rb`) is one side of a pair: the pilot flies on what each can give, and one side short turns it (the pilot's
//    Hurt). A group under `hurtAt` of what it had comes back even while hit.
// 3. Its lasers and what brings them out (piston, rotator, the lid's decouplers).
// 4. Its faces: plates, frames and batteries that close a hole (two or more neighbors standing) first, then the rest.
// 5. Its guns, then reactors and radar.
// Fighting on what is left (Logan, 2026-11-05: "make armor on the side that I want to ram on, right as I'm about to
// ram, or systematically place armor only where I think enemies are", "a couple guns in strategic locations"): the
// nearest enemy core within `frontR` is its front. Plates facing it come back first (a part comes back at 1 percent,
// so what makes a plate armor is the heal after it). Lean (the plates it lost weigh more than its lift has room for,
// or cost more than it has and can sell), it makes no plate or gun facing away from the front (`backAt`), and its
// guns that point at the front come back ahead of its faces. An enemy core within `ramR`, closing at `ramClose` or
// more or with a part lost lately: it heals the plates that face it to full, most square to it first, ahead of all
// but the keep and a hurt group, selling for it.
// A region (`region` cells square) that lost a part in the last `quiet` s is left alone, the keep and a hurt group apart:
// what it makes in the middle of a ram dies with the next hit.
// What it cannot pay for it sells for, keeping a `float` in the tank: jammers first (never made again), then batteries,
// a hole at a time: one with three sides or more filled, whose every neighbor keeps two sides or more, down to
// `minDense` (for the keep, or a hurt group, `minDenseHard`), then push boosters, a pair at a time (one a side), down to
// `pushKeep` of each side. Never a battery that ties anything else in (built next to anything but batteries), a lift or
// end booster, or a plate, and never what would cut it in two (`spare`).
//
// Grounded, it sheds weight (Logan, 2026-11-05: on the ground it is useless, so it gets up by any means). Its lift rows
// at full throttle for `climbAt` s without climbing, or too few lift boosters left to hold its weight at all: it sells
// what it can best do without until its lift holds `liftMargin` times its weight (once started, it goes on to that
// even once it rises: it rose at 1.08 and was down again 20 s later), and while it still cannot climb, more. A section
// swung off the hull first (on a body turned away from the core's), lowest first; then its plates, the bottom rows
// first; then the rest of the hull, the bottom first; then push boosters, a pair at a time, down to `shedPush` of each
// side. Never the core and what is round it (`keepR`), a reactor, a laser or what brings it out, or a lift or end
// booster, nor what holds the core and the lasers to the reactors (`tiesCore`, `tiesLaser` paths that share no part,
// through no jammer or booster). What it sells is no loss: a scrap gives back all a part is worth, and
// what it shed is built again once it is up and calm, as long as its lift still holds `liftMargin` times its weight
// with it. While it sheds it builds nothing but lift boosters, the keep, and its way to its lift (below).
// Last resort (Logan, 2026-11-05, down to its keep, four reactors and ten lift boosters on the ground: "look at all
// those plates on the bottom. We could definitely sell some of those"): grounded, with nothing else sold for `bareAt`
// s, it sells the keep's plates, the outermost first and the bottom first, never the ring of `keepRing` round the core;
// none of those left, its reactors, the furthest from the core first, keeping enough to run the lift it needs (a
// reactor gives 1200 W, a lift booster at full draws 60). A keep plate it sold comes back once it is up, ahead of the
// rest, as far as its lift has room for it.
// In the air with a push side all but gone (`steerAt`) and nothing else to sell, it sells the keep's plates and then
// batteries for it, as on the ground (it cannot steer: it leans to go anywhere, and only one way leaned well).
// Grounded, it also builds its way to its lift: the lost parts that lead to a lost lift booster, the nearest first (in
// Logan's replay its lift boosters sat three batteries apart, the batteries gone, and none it had lost touched it: it
// sat 3 minutes with 38 in the tank it could spend on nothing); in the air, to any booster group under `hurtAt` with no
// lost booster it can reach. Not past `bridgeMax` cells, and never a jammer (the
// pilot lit each one it made, every 5 s). What it makes to fly (lift boosters, and the way to them) it heals to full,
// the weakest first, with what is over the float: in the air before anything else past the keep, on the ground with
// half its jobs. Made at 1 percent, two bumps in that replay took 27 lift boosters and 53 batteries it had just made,
// with 190 in the tank.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 10, { min: 1, max: 60 }); // ticks between looks (and between loadouts) with no job running
const busyEvery = param('busyEvery', 3, { min: 1, max: 60 }); // and with jobs running: what lands opens the next ring (a plate is 4 ticks)
const keepR = param('keepR', 6, { min: 1, max: 30 }); // cells round the core that make the keep
const quiet = param('quiet', 3, { min: 0, max: 30 }); // s since a region lost a part before it counts as calm
const region = param('region', 10, { min: 1, max: 80 }); // cells to a side of a region
const hurtAt = param('hurtAt', 0.7, { min: 0, max: 1 }); // share of a booster group under which its boosters come back even under fire
const minDense = param('minDense', 400, { min: 0, max: 1000 }); // dense batteries it keeps (it has 803): its energy for the rams (600 left it nothing to sell for its last 999 parts lost)
const minDenseHard = param('minDenseHard', 250, { min: 0, max: 1000 }); // and for the keep or a hurt group
const fullOn = param('full', 1, { min: 0, max: 1 }); // Nano: 1, on full reactors its batteries go under their floor (see fullNow)
const fullAt = param('fullAt', 0.95, { min: 0, max: 1 }); // Nano: share of its energy it holds for `fullFor` s to count as full
const fullFor = param('fullFor', 30, { min: 0, max: 600 }); // Nano: s
const fullOff = param('fullOff', 0.6, { min: 0, max: 1 }); // Nano: share of its energy under which it no longer counts as full
const fullDense = param('fullDense', 250, { min: 0, max: 1000 }); // Nano: batteries it keeps while full
const fullDenseHard = param('fullDenseHard', 150, { min: 0, max: 1000 }); // Nano: and for the keep or a hurt group
const pushKeep = param('pushKeep', 0.8, { min: 0, max: 1 }); // share of each push side (154) it keeps when the batteries are down to their floor
const float = param('float', 15, { min: 0, max: 300 }); // juice it keeps in the tank ahead of need
const plateAt = param('plateAt', 0.5, { min: 0, max: 1 }); // share of health under which a plate is healed with what is over the float
const climbAt = param('climbAt', 2, { min: 0.5, max: 20 }); // s at full lift without climbing before it sheds weight
const liftMargin = param('liftMargin', 1.2, { min: 1, max: 3 }); // its lift over its weight: it sheds down to this, and builds nothing that takes it under (it has 1.31)
const shedPush = param('shedPush', 0.33, { min: 0, max: 1 }); // share of each push side it keeps when shedding
const stillAt = param('stillAt', 3, { min: 0, max: 30 }); // m/s under which one lift half at full is righting itself, not leaning to fly
const frontR = param('frontR', 600, { min: 0, max: 2000 }); // m: the nearest enemy core within this is its front
const ramR = param('ramR', 150, { min: 0, max: 2000 }); // m: an enemy core this near, it hardens the plates that face it
const frontAt = param('frontAt', 0.5, { min: -1, max: 1 }); // how square to the front a plate faces to be hardened
const ramClose = param('ramClose', 6, { min: 0, max: 100 }); // m/s it and that enemy close at, or a part lost in the last `quiet` s, for it to harden
const backAt = param('backAt', -0.2, { min: -1, max: 1 }); // lean, a plate or gun facing the front less than this is not made
const bareAt = param('bareAt', 6, { min: 0, max: 60 }); // s grounded with nothing else sold before it sells its keep's plates, then reactors
const keepRing = param('keepRing', 1, { min: 0, max: 6 }); // cells round the core whose plates it never sells, even then
const bridgeMax = param('bridgeMax', 12, { min: 0, max: 60 }); // cells it builds through, grounded, to reach a lost lift booster
const liftEnough = param('liftEnough', 1.6, { min: 1, max: 5 }); // its lift over its weight past which a hurt lift half is no longer first
const leanMargin = param('leanMargin', 1.6, { min: 1, max: 3 }); // the lift over its weight it builds no further than with its push sides gone
const steerAt = param('steerAt', 0.1, { min: 0, max: 1 }); // share of a push side under which, in the air, it sells its keep's plates and batteries to bring it back
const tiesCore = param('tiesCore', 8, { min: 1, max: 30 }); // paths sharing no part that shedding leaves from the keep to the reactors
const tiesLaser = param('tiesLaser', 3, { min: 1, max: 10 }); // and from each laser's mount
const frontGuns = param('frontGuns', 12, { min: 0, max: 100 }); // Nano: lost guns toward the enemy made a look, under fire too, right after the keep
const neckOn = param('neck', 1, { min: 0, max: 1 }); // Nano: 1, what holds its keep to the hull is made back first while it is thin (see neckNow)
const neckK = param('neckK', 8, { min: 1, max: 30 }); // Nano: paths sharing no part from the keep to the reactors it counts up to
const neckMin = param('neckMin', 6, { min: 1, max: 30 }); // Nano: under this many it is thin
const neckSpan = param('neckSpan', 6, { min: 1, max: 30 }); // Nano: lost cells a way it makes back may run through
const popShare = param('popShare', 0.15, { min: 0, max: 1 }); // Nano: share of the most guns and lasers the main enemy had, under which its pop-out lasers are made back first (see wants)
const starveSell = param('starveSell', 1, { min: 0, max: 1 }); // Nano: 1, starved for its keep or a hurt group, it sells batteries the usual rule keeps (see offers)

const GROUPS = ['la', 'lb', 'pa', 'pb', 'ra', 'rb'];

// A part's cell, read off its id once: a look reads it for thousands of parts. A part it made (`n12`) has no cell in
// its id: `make()` was told it, and it is kept here then (`MADE`); one it does not know, it asks `own()` for, once.
const CELLS = new Map();
const MADE = new Map();
const cellOf = (id) => {
  let c = CELLS.get(id);
  if (c === undefined) {
    const m = id.match(/@(-?\d+),(-?\d+)/);
    if (m) c = { x: Number(m[1]), y: Number(m[2]) };
    else {
      c = MADE.get(id);
      if (c === undefined) {
        const mine = (own({ of: [id] }) ?? [])[0];
        c = mine && mine.cell ? { x: mine.cell.x, y: mine.cell.y } : { x: 0, y: -1000 };
      }
    }
    CELLS.set(id, c);
  }
  return c;
};
const key = (x, y) => x * 4096 + y;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
// Every cell a part fills: a reactor is 3 by 3 from its own cell (built unturned in this robot), a laser two cells
// along its barrel, a cannon two wide (either side of its cell: flipped, it is the other side) and four along it.
const cellsOfPart = (p) => cellsAt(p.type, p.rot, cellOf(p.id));
const cellsAt = (type, rot, c) => {
  if (type === 'reactor') {
    const out = [];
    for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) out.push({ x: c.x + dx, y: c.y + dy });
    return out;
  }
  if (type === 'laser') return [c, { x: c.x, y: c.y + (rot === 180 ? -1 : 1) }];
  if (type === 'cannon') {
    const out = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = 0; dy < 4; dy++) out.push({ x: c.x + dx, y: c.y + dy });
    return out;
  }
  return [c];
};
const groupOf = (p) => (p.type === 'booster' && p.tags.length > 0 && GROUPS.includes(p.tags[0]) ? p.tags[0] : null);
const isLift = (p) => p.type === 'booster' && (p.tags[0] === 'la' || p.tags[0] === 'lb');
// What it makes for a fight and sells after (`loadout`): parts of these modules are its own to make and to sell, so the
// rest of repair leaves them alone, and what of them is lost is forgotten (`module()` gives it back on demand).
const LOADOUT = ['toplaser', 'sidelaser', 'cannon', 'bellyguns', 'sideguns'];
// And its shield plates (see shield): made, healed and forgotten by the shield alone.
const NANO_TAGS = [...LOADOUT, 'shield', 'eyes'];
const isLoadout = (p) => p.tags.some((t) => NANO_TAGS.includes(t));
// What it never sheds to get up: what it is for, and what makes it fly.
const NEVER_SHED = new Set(['core', 'reactor', 'laser', 'piston', 'rotator', 'decoupler', 'booster']);
// A booster pushes 400 N at full throttle (booster.json).
const BOOST_N = 400;
// A booster at full throttle draws 60 W (booster.json); a reactor gives 1200 (reactor.json).
const BOOST_W = 60;
const REACTOR_W = 1200;
// Each type's mass, from the parts it starts with: what a lost part would weigh again, built.
const MASS = {};
const JUICE = {};

// What it may sell, worked out once at setup (a sort over every battery each look cost more than it was worth):
// - Batteries built with batteries on all four sides, the middle of the block (about 210 it may sell). One that touches
//   anything else ties that in, and is never sold. Sold furthest from the core first, it ate the ties first and left its
//   core, lasers and reactors held to the hull by one battery (Logan, 2026-11-03); selling every battery that tied no
//   reactor, laser or core in (about 330), its whole block broke away from the walls and boosters.
// - Its push boosters as pairs, one a side, the furthest first, so the two sides stay even.
let SELL = [];
let PAIRS = [];

function setup() {
  const core = parts.find((p) => p.type === 'core');
  state.c = cellOf(core.id);
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.heat = {}; // region: when it last lost a part there
  state.seen = {}; // what was lost at the last look
  state.blocked = {}; // part: when its cell was last found blocked
  state.last = '';
  state.shed = {}; // what it sold to get off the ground: built again once it is up
  state.strainAt = -1; // since when its lift rows have been at full throttle without climbing
  state.shedding = false; // shedding until its lift holds `liftMargin` times its weight
  state.held = {}; // part: when `spare` last turned it down for shedding (it holds the hull together)
  state.bareSince = -1; // since when shedding has found nothing else to sell
  state.bridge = {}; // what it built, grounded, to reach its lift: never shed
  state.fresh = {}; // lift boosters and bridge parts it made, until they are healed to full
  state.keepFresh = {}; // of those, the keep's: healed first
  state.armFresh = {}; // and of those, what its loadout made for a weapon: healed by the loadout at once
  state.refill = {}; // batteries sold for juice: a frame goes in each one's cell (see refill)
  state.dense = minDense; // the batteries it keeps: its mini shape keeps a share of what it has then
  state.denseHard = minDenseHard;
  state.denseBase = [minDense, minDenseHard]; // Nano: the floors when not full (see fullNow)
  for (const p of parts) MASS[p.type] = p.mass;
  see();
  // What each type is worth to repair (its `juice`, else its mass): one of each, from `own()`.
  const one = {};
  for (const p of parts) if (one[p.type] === undefined) one[p.type] = p.id;
  for (const q of own({ of: Object.values(one) }) ?? []) JUICE[q.type] = q.juice;
  state.front = null;
  state.lean = false;
  shapeUp();
  loadoutSetup();
}

/**
 * What it reads off its shape: the middle of its hull, what each booster group had, and what it may sell. At setup, and
 * again once it has made itself into its mini shape.
 */
function shapeUp() {
  // The middle of the hull and its half sizes: what a cell faces is read off where it is in the brick.
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of parts) {
    for (const c of cellsOfPart(p)) {
      x0 = Math.min(x0, c.x);
      x1 = Math.max(x1, c.x);
      y0 = Math.min(y0, c.y);
      y1 = Math.max(y1, c.y);
    }
  }
  state.mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, hw: Math.max(1, (x1 - x0) / 2), hh: Math.max(1, (y1 - y0) / 2) };
  // What each booster group had to start with: the share it keeps is of this, not of what it has after selling.
  state.had = {};
  for (const k of GROUPS) state.had[k] = 0;
  for (const p of parts) if (groupOf(p)) state.had[groupOf(p)]++;
  // And what it had lost before this script ran (none at a spawn): the script swapped in mid fight; or, made into its
  // mini shape, what of that it has lost.
  for (const p of lost() ?? []) if (groupOf(p)) state.had[groupOf(p)]++;
  const far = (p) => fromCore(cellOf(p.id).x, cellOf(p.id).y);
  const byFar = (list) => list.filter((p) => far(p) > keepR).sort((a, b) => far(b) - far(a)).map((p) => p.id);
  const battery = new Set(parts.filter((p) => p.type === 'densebattery').map((p) => key(cellOf(p.id).x, cellOf(p.id).y)));
  SELL = parts
    .filter((p) => p.type === 'densebattery' && far(p) > keepR)
    .filter((p) => SIDES.every(([dx, dy]) => battery.has(key(cellOf(p.id).x + dx, cellOf(p.id).y + dy))))
    .map((p) => p.id);
  const pa = byFar(parts.filter((p) => groupOf(p) === 'pa'));
  const pb = byFar(parts.filter((p) => groupOf(p) === 'pb'));
  PAIRS = pa.slice(0, pb.length).map((id, i) => [id, pb[i]]);
}

const regionOf = (x, y) => `${Math.floor(x / region)},${Math.floor(y / region)}`;
const calm = (x, y) => time - (state.heat[regionOf(x, y)] ?? -1000) > quiet;
const fromCore = (x, y) => Math.max(Math.abs(x - state.c.x), Math.abs(y - state.c.y));

function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

/**
 * Its front: the nearest enemy core it sees within `frontR`, as `{ x, y, d }`, a unit direction in its own frame (the
 * grid's, y up) and the meters to it. null with none.
 */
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
    // How fast the two close, m/s (contacts carry the velocity of the body their core is on).
    const closing = c.vel.x === null || c.vel.y === null ? 0 : -((dx * (c.vel.x - self.vel.x) + dy * (c.vel.y - self.vel.y)) / Math.max(1e-6, Math.hypot(dx, dy)));
    return { x: bx / n, y: by / n, d: c.distance, closing };
  }
  return null;
}

/** How square a cell faces the front, -1 to 1: where it is in the brick, as a share of its half sizes, toward it. */
function facing(x, y, f) {
  const m = state.mid;
  const ux = (x - m.x) / m.hw;
  const uy = (y - m.y) / m.hh;
  const n = Math.hypot(ux, uy);
  return n < 1e-6 ? 0 : (ux * f.x + uy * f.y) / n;
}

/** How square a gun built at `rot` points at the front: its barrel is north unturned (gun.json, `acts`). */
const aims = (rot, f) => -Math.sin((rot * Math.PI) / 180) * f.x + Math.cos((rot * Math.PI) / 180) * f.y;

/** The face a direction in its own frame is: what it says. */
const faceName = (f) => (Math.abs(f.x) >= Math.abs(f.y) ? (f.x < 0 ? 'left' : 'right') : f.y < 0 ? 'bottom' : 'top');

/**
 * Each booster group: how many it has now, and had to start with. Counted as what it has plus what it lost, a group
 * shrank with every booster sold, and selling down to 90 percent of that went on until one side of a pair had 144 to
 * the other's 188 and it rolled over.
 */
function groups() {
  const now = census().now;
  const g = {};
  for (const k of GROUPS) g[k] = { now: now[k], had: Math.max(1, state.had[k]) };
  return g;
}

/**
 * One walk over its parts for what a look and the rest of the tick read of them all: each booster group's count
 * (`now`), its lift boosters in parts order (`lift`, for their throttles), its dense batteries (`cells`), and the cells
 * it fills (`at`, from `cells()`, once asked). `groups`, `liftKg`, `stuck`, `cells` and the battery counts each walked
 * every part, some twice a tick. Kept while `parts` is the very list of the last walk, part for part (a part keeps its
 * object while unchanged): live values (a throttle) are read off those same objects.
 */
let CENSUS = null;
function census() {
  const last = CENSUS;
  if (last !== null) {
    if (last.parts === parts) return last;
    if (last.parts.length === parts.length) {
      let i = 0;
      while (i < parts.length && parts[i] === last.parts[i]) i++;
      if (i === parts.length) {
        last.parts = parts;
        return last;
      }
    }
  }
  const now = {};
  for (const k of GROUPS) now[k] = 0;
  const lift = [];
  const dense = [];
  for (const p of parts) {
    const type = p.type;
    if (type === 'booster') {
      const k = p.tags[0];
      // As groupOf and isLift read it.
      if (GROUPS.includes(k)) now[k]++;
      if (k === 'la' || k === 'lb') lift.push(p);
    } else if (type === 'densebattery') dense.push(p);
  }
  CENSUS = { parts, now, lift, cells: dense, at: null };
  return CENSUS;
}

/** Its parts' ids. Read only: kept with the census. */
function liveIds() {
  const c = census();
  if (c.ids === undefined) c.ids = new Set(parts.map((p) => p.id));
  return c.ids;
}

/** Cells with a part in them now (each part's own cell). Read only: kept with the census. */
function cells() {
  const c = census();
  if (c.at === null) {
    const at = new Set();
    for (const p of parts) {
      const cell = cellOf(p.id);
      at.add(key(cell.x, cell.y));
    }
    c.at = at;
  }
  return c.at;
}

/** What the look wants, most wanted first: `{ id, cost, why, hard }`. */
function wants(gone, g, at, front, lean, grounded, liftShort, neck) {
  const list = [];
  const open = new Set();
  // `to`: the booster group what it makes is for (a booster's own, or the group a bridge leads to).
  const add = (p, why, hard, to) => {
    if (open.has(p.id) || time - (state.blocked[p.id] ?? -1000) < 10) return;
    open.add(p.id);
    list.push({ id: p.id, cost: p.create, why, hard, lift: p.type === 'booster' && (p.tags[0] === 'la' || p.tags[0] === 'lb'), kg: MASS[p.type] ?? p.juice, shed: !!state.shed[p.id], to: to ?? (p.type === 'booster' ? p.tags[0] : '') });
  };
  const reach = gone.filter((p) => p.touching && !isLoadout(p));
  // Nano: first what joins its keep to the hull again, while that is thin (see neckNow).
  for (const p of neck) if (p.touching) add(p, 'neck', true);
  // 1: the keep, nearest the core first.
  // What of the keep it sold to get up comes back first too, once it is up, as its lift has room for it: else a hurt
  // lift half came first, and it took every last juice to 89 lift boosters and flew at a cannon tower with its core
  // all but bare.
  for (const p of reach.filter((q) => fromCore(q.x, q.y) <= keepR && q.type !== 'jammer').sort((a, b) => fromCore(a.x, a.y) - fromCore(b.x, b.y))) add(p, 'keep', true);
  // Nano: then its pop-out lasers and what brings them out, once the main enemy has few guns and lasers left (under
  // `popShare` of the most it had, or 2): they finish it (round 7, seed 9 left against rw: its last 3 were shot off
  // under its floor at 921 s and made back only once a region was calm, which it never was; rw went 900 s with 0 to 4
  // guns, and its pilot never could burn it). Its lids are not: a lid made back would close a bay it already opened.
  const w = state.weapons;
  if (w && w.arms !== undefined && state.main && w.armsId === w.id && time - w.at < 10 && w.arms <= Math.max(2, popShare * (w.most ?? 0))) {
    const rank = { piston: 0, rotator: 1, laser: 2 };
    const pop = reach.filter((q) => q.tags.some((t) => t === 'zap' || t === 'zpush' || t === 'zrot'));
    pop.sort((a, b) => rank[a.type] - rank[b.type]);
    for (const p of pop) add(p, 'pop-out', true);
  }
  // Nano: then the guns on the face toward the enemy, under fire too, and what each mounts on if that is lost too
  // (round 4, seeds 4 and 5 against rw: chased 77 m behind for 80 s, rw's wall fired 10 guns into it and its own wall
  // had none left. The 17 it had lost there cost half a juice each, and its tank went to hurt boosters first, which the
  // shells took again). Healed first, with the keep (see healFresh): made at 1 percent, a gun is one shell.
  if (front && frontGuns >= 1) {
    const lostAt = new Map();
    for (const p of gone) lostAt.set(key(p.x, p.y), p);
    let n = 0;
    for (const p of gone) {
      if (p.type !== 'gun' || aims(p.rot, front) < frontAt || n >= frontGuns) continue;
      let q = p;
      if (!p.touching) {
        // Its base is the cell behind its barrel (north unturned).
        const a = (p.rot * Math.PI) / 180;
        q = lostAt.get(key(p.x + Math.round(Math.sin(a)), p.y - Math.round(Math.cos(a))));
        if (!q || !q.touching || q.type === 'jammer' || isLoadout(q)) continue;
      }
      add(q, 'front gun', true);
      n++;
    }
  }
  // 2: boosters, the group that lost the largest share first.
  const share = (k) => (g[k].had > 0 ? g[k].now / g[k].had : 1);
  // A lift half is hurt only while its lift is short of `liftEnough` times its weight: stripped, a hurt half came
  // first until it had 81 lift boosters, 2.5 times its weight, and nothing left for the push sides it had lost.
  const order = GROUPS.filter((k) => share(k) < 1 && (liftShort || (k !== 'la' && k !== 'lb'))).sort((a, b) => share(a) - share(b));
  const later = GROUPS.filter((k) => share(k) < 1 && !liftShort && (k === 'la' || k === 'lb'));
  for (const k of order) {
    const hurt = share(k) < hurtAt;
    for (const p of reach.filter((q) => q.type === 'booster' && q.tags[0] === k && (hurt || calm(q.x, q.y)))) add(p, hurt ? 'hurt' : 'boosters', hurt);
  }
  // The way to its boosters, each lost part by how many lost cells lie between it and a lost booster of a group:
  // grounded, its lift halves; else any group under `hurtAt` with no lost booster it can reach (stripped, its push
  // sides were all gone and none it could reach: it crept 1 m/s along the ground at a tower it meant to ram, with 153
  // in the tank).
  if (bridgeMax > 0) {
    const lostAt = new Map();
    for (const p of gone) if (p.type !== 'reactor' && p.type !== 'jammer') lostAt.set(key(p.x, p.y), p);
    // The half with the smaller share of its lift first: one half built back alone (6 of 132 to 63) it could not
    // climb at 2.25 times its weight, the pilot holding the strong half back to stay level.
    const half = (k) => {
      const dist = new Map();
      let queue = [];
      for (const p of gone) {
        if (p.type === 'booster' && p.tags[0] === k) {
          dist.set(key(p.x, p.y), 0);
          queue.push(p);
        }
      }
      for (let d = 1; d <= bridgeMax && queue.length > 0; d++) {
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
      const way = reach.filter((q) => !isLift(q) && dist.has(key(q.x, q.y)));
      way.sort((a, b) => dist.get(key(a.x, a.y)) - dist.get(key(b.x, b.y)) || a.create - b.create);
      return way;
    };
    const cut = (k) => share(k) < hurtAt && !reach.some((q) => q.type === 'booster' && q.tags[0] === k);
    const groupsTo = grounded ? ['la', 'lb'] : GROUPS.filter(cut);
    for (const k of groupsTo.sort((a, b) => share(a) - share(b))) for (const p of half(k)) add(p, 'bridge', false, k);
  }
  for (const k of later) for (const p of reach.filter((q) => q.type === 'booster' && q.tags[0] === k && calm(q.x, q.y))) add(p, 'boosters', false);
  // 3: the lasers and what brings them out.
  for (const p of reach.filter((q) => ['laser', 'piston', 'rotator', 'decoupler'].includes(q.type) && calm(q.x, q.y))) add(p, 'lasers', false);
  // Its guns, those pointing at the front first; lean, only those that point its way, and ahead of the faces.
  const guns = reach.filter((q) => q.type === 'gun' && calm(q.x, q.y) && !(lean && front && aims(q.rot, front) < backAt));
  if (front) guns.sort((a, b) => aims(b.rot, front) - aims(a.rot, front));
  if (lean) for (const p of guns) add(p, 'gun', false);
  // 4: the faces: what closes a hole first, and a plate facing the front ahead of one that does not; lean, no plate
  // facing away from it.
  const around = (p) => [[1, 0], [-1, 0], [0, 1], [0, -1]].reduce((n, [dx, dy]) => n + (at.has(key(p.x + dx, p.y + dy)) ? 1 : 0), 0);
  const faces = reach.filter((q) => ['armorplate', 'frame', 'densebattery'].includes(q.type) && calm(q.x, q.y));
  const plate = (p) => (front && p.type === 'armorplate' ? facing(p.x, p.y, front) : 0);
  const score = (p) => around(p) + 2 * plate(p);
  // Each face scored once, not once per comparison: the scores do not change while it sorts.
  const scored = new Map();
  for (const p of faces) scored.set(p, score(p));
  faces.sort((a, b) => scored.get(b) - scored.get(a));
  for (const p of faces) if (!(lean && front && p.type === 'armorplate' && plate(p) < backAt)) add(p, 'face', false);
  // 5: the rest.
  // Not jammers: they are the first thing it sells.
  for (const p of guns) add(p, 'gun', false);
  for (const type of ['reactor', 'radar']) for (const p of reach.filter((q) => q.type === type && calm(q.x, q.y))) add(p, type, false);
  return list;
}

/**
 * What it gives up for `short` juice, best first, for `think` to pick from (`spare` keeps what would not cut it in two):
 * enough to cover it twice over, so what `spare` turns down still leaves enough. A push booster comes with the one it
 * is paired with (`pair`): the two go together or not at all.
 */
function offers(short, hard, keepNeed) {
  const out = [];
  const live = new Set();
  // Cells filled now, less what is already sold (it is still there until its scrap lands).
  const at = new Set();
  let dense = -(hard ? state.denseHard : state.dense);
  const side = { pa: 0, pb: 0 };
  for (const p of parts) {
    if (state.sold[p.id]) continue;
    for (const c0 of cellsOfPart(p)) at.add(key(c0.x, c0.y));
    if (p.type === 'jammer') {
      // Nanotech keeps its jammer pods, and makes back each one it lights (see jammers).
      const c = cellOf(p.id);
      if (jamsOn < 1 && fromCore(c.x, c.y) > keepR && out.length < 200) out.push({ id: p.id, gives: 2 });
    } else if (p.type === 'densebattery') {
      dense++;
      live.add(p.id);
    } else if (p.type === 'booster' && (p.tags[0] === 'pa' || p.tags[0] === 'pb')) {
      side[p.tags[0]]++;
      live.add(p.id);
    }
  }
  const most = Math.min(200, out.length + Math.ceil((2 * short) / 1.2) + 8);
  // Never its lift or end boosters: the lift rows hold 1.3 times its weight, and a tenth of them sold took what it can
  // brake a fall by from 1 m/s² to nothing. Never its plates: they are the brick (sold for a hurt group, 169 went off
  // its faces, and Anvil-r broke it to 60 parts).
  // A battery goes only with three sides or more filled, and only if each of its neighbors keeps two sides or more: the
  // holes spread out like a sieve and never join into a cut.
  const sides = (x, y) => SIDES.reduce((n, [dx, dy]) => n + (at.has(key(x + dx, y + dy)) ? 1 : 0), 0);
  let sold = 0;
  for (const id of SELL) {
    if (dense <= 0 || out.length >= most) break;
    if (!live.has(id)) continue;
    const c = cellOf(id);
    if (sides(c.x, c.y) < 3) continue;
    if (SIDES.some(([dx, dy]) => at.has(key(c.x + dx, c.y + dy)) && sides(c.x + dx, c.y + dy) - 1 < 2)) continue;
    out.push({ id, gives: 3 });
    at.delete(key(c.x, c.y));
    dense--;
    sold++;
  }
  // Nano: for its keep and what holds it to the hull (`keepNeed`), with none of those left, any battery clear of the
  // keep with two sides or more filled, those on the face away from the enemy first, as many as that need (round 5,
  // seed 5 against rw: 385 batteries and not one with the sides that rule asks for, so its tank sat empty for 34 s
  // while shells cut the hull round its keep away; for its hurt groups too, it sold 330 in 300 s for boosters that were
  // shot off again).
  // Full on its reactors (see fullNow), the same for whatever it is short of: the sieve had none left there either.
  if (sold === 0 && (keepNeed > 0 || state.full) && starveSell >= 1 && dense > 0) {
    const front = state.front;
    const list = [];
    for (const p of parts) {
      if (p.type !== 'densebattery' || state.sold[p.id]) continue;
      const c = cellOf(p.id);
      if (fromCore(c.x, c.y) > keepR + 2) list.push({ id: p.id, c, away: front ? facing(c.x, c.y, front) : -fromCore(c.x, c.y) });
    }
    list.sort((a, b) => a.away - b.away);
    let n = Math.ceil((keepNeed > 0 ? keepNeed : short) / 3);
    for (const { id, c } of list) {
      if (dense <= 0 || n <= 0) break;
      if (sides(c.x, c.y) < 2) continue;
      out.push({ id, gives: 3 });
      at.delete(key(c.x, c.y));
      dense--;
      sold++;
      n--;
    }
  }
  if (sold > 0) return out;
  // Batteries down to their floor: push boosters, a pair at a time. Sold from one side only, a tenth of them, and it ran
  // out of the arena chasing Anvil-r to the edge; a pair keeps the sides even, and `pushKeep` keeps it able to stop.
  let pairs = Math.min(side.pa - Math.ceil(pushKeep * state.had.pa), side.pb - Math.ceil(pushKeep * state.had.pb));
  for (const [a, b] of PAIRS) {
    if (pairs <= 0 || out.length + 2 > most) break;
    if (!live.has(a) || !live.has(b)) continue;
    out.push({ id: a, gives: 1.5, pair: b });
    out.push({ id: b, gives: 1.5, pair: a });
    pairs--;
  }
  return out;
}

/**
 * The weight (kg) its lift boosters hold up at full throttle, level: twice its weaker half, as the pilot holds the
 * stronger half back to stay level. Counting all of them, stripped to 16 on one half and 23 on the other it read 1.2
 * times its weight, built plates to that, and sat on the ground.
 */
function liftKg() {
  const now = census().now;
  return (2 * Math.min(now.la, now.lb) * BOOST_N) / 9.81;
}

/**
 * Stuck at full lift: whether it sheds weight this look. On the ground (its lowest part within 2.5 m of it, at y 0),
 * going neither up nor down (under 0.5 m/s), for `climbAt` s, with both its lift halves at 0.9 throttle or more, or
 * one of them (righting itself) while it is all but still (under `stillAt` m/s); or too few lift boosters to hold its
 * weight. Going down at full lift is braking, a landing as often as not (the first try shed 5 t on its way down to
 * charge); held still at full lift in the air it is hovering on what its reactors give, or pushing on an enemy (it
 * shed and built back 700 kg over and over). One half at full while it goes along is the pilot leaning to fly low:
 * at 1.2 times its weight it skimmed the ground at 20 m/s under an enemy, read as stuck, and shed and built back 500 kg
 * twice in 20 s (2026-11-05).
 */
function stuck(lift) {
  const sum = { la: 0, lb: 0 };
  const n = { la: 0, lb: 0 };
  for (const p of census().lift) {
    sum[p.tags[0]] += p.in.throttle || 0;
    n[p.tags[0]]++;
  }
  const a = n.la > 0 ? sum.la / n.la : 0;
  const b = n.lb > 0 ? sum.lb / n.lb : 0;
  const still = Math.hypot(self.vel.x, self.vel.y) < stillAt;
  const full = Math.min(a, b) >= 0.9 || (Math.max(a, b) >= 0.9 && still);
  state.throttle = `${a.toFixed(2)} ${b.toFixed(2)}`;
  // Its lowest part, read only when the rest holds: a part's place is read off the tick's numbers, a getter each.
  const lowest = () => {
    let low = Infinity;
    for (const p of parts) low = Math.min(low, p.pos.y);
    return low;
  };
  if (full && Math.abs(self.vel.y) < 0.5 && lowest() < 2.5) {
    if (state.strainAt < 0) state.strainAt = time;
  } else state.strainAt = -1;
  return lift < self.mass || (state.strainAt >= 0 && time - state.strainAt >= climbAt);
}

/** Angle between two body angles, -pi to pi. */
const turned = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

// What can hold it together: parts that bear on every face. Not a jammer (lit, it burns away: the pilot lit the last one
// its core hung by, and the core fell off the hull, Logan 2026-11-05), nor a booster (its reactors' heat burns them).
const TIE = new Set(['armorplate', 'frame', 'densebattery', 'reactor', 'core']);

/**
 * The graph `ties` finds its paths in, for one set of parts being scrapped (`gone`): a flow of 1 a part, part i two
 * nodes, in (2i) and out (2i + 1), S and T the ends, edge e's reverse e ^ 1. Built once a `backbone` in flat arrays and
 * shared by its calls (one for the keep, one a laser mount: each built its own from scratch, 5000 nodes and 25000
 * edges, with a Set and a list of cells a part). The edges are made in the order they always were, but for those from
 * S, which each call adds at the end: a node's edges are walked newest first, and the one back to S from a part's in
 * node, the only one moved, is never taken (S is where every search starts), so each search finds the same paths.
 */
function tieGraph(gone) {
  const live = [];
  for (const p of parts) if (TIE.has(p.type) && p.on === '' && !gone.has(p.id)) live.push(p);
  const n = live.length;
  const cx = new Int32Array(n);
  const cy = new Int32Array(n);
  const big = new Uint8Array(n); // a reactor: 3 by 3 from its own cell
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  let cellsN = 0;
  let ends = 0;
  for (let i = 0; i < n; i++) {
    const p = live[i];
    const c = cellOf(p.id);
    cx[i] = c.x;
    cy[i] = c.y;
    const r = p.type === 'reactor' ? 1 : 0;
    big[i] = r;
    const s = r ? 2 : 0;
    if (c.x < x0) x0 = c.x;
    if (c.x + s > x1) x1 = c.x + s;
    if (c.y < y0) y0 = c.y;
    if (c.y + s > y1) y1 = c.y + s;
    cellsN += r ? 9 : 1;
    ends += r;
  }
  if (n === 0) x0 = x1 = y0 = y1 = 0;
  // Each cell's part (its index and 1, 0 for none) on a grid one cell wider all round than the parts, so a side is
  // always on it. Written in parts order, a later part over an earlier, as the Map of cells was.
  const W = x1 - x0 + 3;
  const H = y1 - y0 + 3;
  const grid = new Int32Array(W * H);
  const ox = 1 - x0;
  const oy = 1 - y0;
  for (let i = 0; i < n; i++) {
    if (big[i]) {
      for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) grid[(cx[i] + dx + ox) * H + cy[i] + dy + oy] = i + 1;
    } else grid[(cx[i] + ox) * H + cy[i] + oy] = i + 1;
  }
  const S = 2 * n;
  const T = 2 * n + 1;
  const most = 2 * n + 2 * ends + 8 * cellsN + 2 * n;
  const to = new Int32Array(most);
  const next = new Int32Array(most);
  const cap0 = new Int32Array(most);
  const first0 = new Int32Array(2 * n + 2).fill(-1);
  const inner = new Int32Array(n);
  const toT = new Int32Array(n).fill(-1);
  let m = 0;
  const edge = (a, b, c) => {
    to[m] = b;
    to[m + 1] = a;
    cap0[m] = c;
    next[m] = first0[a];
    next[m + 1] = first0[b];
    first0[a] = m;
    first0[b] = m + 1;
    m += 2;
  };
  const seen = new Int32Array(n); // the part (and 1) whose sides last met it: each neighbor once a part
  const side = (i, x, y) => {
    const j = grid[(x + ox) * H + y + oy] - 1;
    if (j < 0 || j === i || seen[j] === i + 1) return;
    seen[j] = i + 1;
    edge(2 * i + 1, 2 * j, 1);
  };
  for (let i = 0; i < n; i++) {
    inner[i] = m;
    edge(2 * i, 2 * i + 1, 1);
    if (big[i]) {
      toT[i] = m;
      edge(2 * i + 1, T, 0);
    }
    const nx = big[i] ? 3 : 1;
    for (let dx = 0; dx < nx; dx++) {
      for (let dy = 0; dy < nx; dy++) {
        const x = cx[i] + dx;
        const y = cy[i] + dy;
        // SIDES, in its order.
        side(i, x + 1, y);
        side(i, x - 1, y);
        side(i, x, y + 1);
        side(i, x, y - 1);
      }
    }
  }
  return { live, n, big, S, T, m0: m, grid, W, H, ox, oy, to, next, cap0, first0, inner, toT, cap: new Int32Array(most), first: new Int32Array(2 * n + 2), by: new Int32Array(2 * n + 2), queue: new Int32Array(2 * n + 2), src: new Uint8Array(n) };
}

/**
 * The parts on up to `k` paths from any part in `from` to a reactor that share no part: what holds `from` to the hull.
 * Shed bottom first with only `spare` to keep it in one piece, it dug out the hull round its core and left the core hung
 * by one jammer (Logan, 2026-11-05). `G`: the graph (`tieGraph`) for the parts being scrapped. Returns `{ ids, n }`,
 * `n` the paths it found; with `sides`, also the two sides of a smallest cut (see neckNow): `near` the parts a path
 * could still leave from the `from` side, `far` the parts that could still reach a reactor, `cut` the parts of the
 * cut, `G` the graph (`tieAt` reads which part is in a cell).
 */
function ties(G, from, k, sides) {
  const { live, n, big, S, T, to, next, inner, toT, cap, first, by, queue, src } = G;
  cap.set(G.cap0);
  first.set(G.first0);
  let m = G.m0;
  for (let i = 0; i < n; i++) {
    const s = from.has(live[i].id) ? 1 : 0;
    src[i] = s;
    if (s || big[i]) cap[inner[i]] = k;
    if (big[i]) cap[toT[i]] = k;
    if (s) {
      // Edge S to 2i, as `edge` made it.
      to[m] = 2 * i;
      to[m + 1] = S;
      cap[m] = k;
      cap[m + 1] = 0;
      next[m] = first[S];
      next[m + 1] = first[2 * i];
      first[S] = m;
      first[2 * i] = m + 1;
      m += 2;
    }
  }
  let found = 0;
  while (found < k) {
    by.fill(-1);
    by[S] = -2;
    queue[0] = S;
    let tail = 1;
    for (let h = 0; h < tail && by[T] === -1; h++) {
      const u = queue[h];
      for (let e = first[u]; e !== -1; e = next[e]) {
        const v = to[e];
        if (cap[e] > 0 && by[v] === -1) {
          by[v] = e;
          queue[tail++] = v;
        }
      }
    }
    if (by[T] === -1) break;
    for (let v = T; v !== S; v = to[by[v] ^ 1]) {
      cap[by[v]]--;
      cap[by[v] ^ 1]++;
    }
    found++;
  }
  const ids = new Set();
  for (let i = 0; i < n; i++) if (!src[i] && !big[i] && cap[inner[i]] === 0) ids.add(live[i].id);
  if (!sides) return { ids, n: found };
  // What S still reaches, and what still reaches T, along edges with room left (each a set: the order it is found in
  // does not matter).
  const fromS = new Uint8Array(2 * n + 2);
  const toTs = new Uint8Array(2 * n + 2);
  fromS[S] = 1;
  toTs[T] = 1;
  queue[0] = S;
  let tail = 1;
  for (let h = 0; h < tail; h++) {
    for (let e = first[queue[h]]; e !== -1; e = next[e]) {
      const v = to[e];
      if (cap[e] > 0 && !fromS[v]) {
        fromS[v] = 1;
        queue[tail++] = v;
      }
    }
  }
  queue[0] = T;
  tail = 1;
  for (let h = 0; h < tail; h++) {
    for (let e = first[queue[h]]; e !== -1; e = next[e]) {
      const v = to[e];
      if (cap[e ^ 1] > 0 && !toTs[v]) {
        toTs[v] = 1;
        queue[tail++] = v;
      }
    }
  }
  const near = new Uint8Array(n);
  const far = new Uint8Array(n);
  const cut = [];
  for (let i = 0; i < n; i++) {
    near[i] = fromS[2 * i + 1];
    far[i] = toTs[2 * i];
    if (fromS[2 * i] && !fromS[2 * i + 1]) cut.push(live[i].id);
  }
  return { ids, n: found, near, far, cut, G };
}

/** The part of `G` (`tieGraph`) in a cell, by its index, or -1. */
function tieAt(G, x, y) {
  const X = x + G.ox;
  const Y = y + G.oy;
  if (X < 0 || X >= G.W || Y < 0 || Y >= G.H) return -1;
  return G.grid[X * G.H + Y] - 1;
}

/**
 * What shedding never sells, as it holds the core and the lasers to the hull: `tiesCore` paths from the keep to the
 * reactors, and `tiesLaser` from what each laser's piston is built on, none of them through a jammer or a booster.
 * Returns `{ hold, core, lasers }`: the parts, and the paths it found for the core and for the worst-held laser.
 */
function backbone(gone) {
  const keep = new Set();
  const mounts = [];
  const byCell = new Map();
  for (const p of parts) if (TIE.has(p.type) && p.on === '' && !gone.has(p.id)) byCell.set(key(cellOf(p.id).x, cellOf(p.id).y), p.id);
  for (const p of parts) {
    const c = cellOf(p.id);
    if (byCell.get(key(c.x, c.y)) === p.id && fromCore(c.x, c.y) <= keepR) keep.add(p.id);
    if (p.type === 'piston') {
      const m = new Set();
      for (const [dx, dy] of SIDES) {
        const id = byCell.get(key(c.x + dx, c.y + dy));
        if (id !== undefined) m.add(id);
      }
      if (m.size > 0) mounts.push(m);
    }
  }
  const G = tieGraph(gone);
  const core = ties(G, keep, tiesCore);
  const hold = new Set(core.ids);
  let lasers = tiesLaser;
  for (const m of mounts) {
    for (const id of m) hold.add(id);
    const t = ties(G, m, tiesLaser);
    for (const id of t.ids) hold.add(id);
    lasers = Math.min(lasers, t.n);
  }
  return { hold, core: core.n, lasers };
}

/**
 * Nano: what holds its keep to the hull (round 5, seed 5 against rw: shells through holes ate the hull round its keep
 * until the keep, 64 parts, hung by 3 parts for 36 s and then by 1, and fell off the rest of it, 1,700 parts; its core
 * died 4 s later. Its tank was empty all that time, and what of the keep it did make back was nearest the core, under
 * it). Every 2 s, and twice a second while it is thin: the paths sharing no part from the keep to its reactors (`ties`),
 * up to `neckK`. Under `neckMin` it is thin: the lost parts that join the keep's side of the smallest cut to the
 * other side again, through at most `neckSpan` lost cells, are made first, ahead of the keep (see wants), and the parts
 * of the cut are healed to full first with the keep (see healFresh). Returns those lost parts, shortest way first.
 */
function neckNow(gone) {
  if (neckOn < 1) return [];
  const thin = !!state.neck && state.neck.n < neckMin;
  // Twice a second while thin (every look, when a look was half a second): in between, the way it found, less what of
  // it was made since.
  if (time - (state.neckAt ?? -100) < (thin ? 0.5 : 2)) {
    if (!thin) return [];
    const now = new Map(gone.map((p) => [p.id, p]));
    return (state.neckWay ?? []).filter((id) => now.has(id)).map((id) => now.get(id));
  }
  state.neckAt = time;
  state.neckWay = [];
  const keep = new Set();
  for (const p of parts) {
    const c = cellOf(p.id);
    if (TIE.has(p.type) && p.on === '' && fromCore(c.x, c.y) <= keepR) keep.add(p.id);
  }
  const t = ties(tieGraph(new Set()), keep, neckK, true);
  const was = state.neck ? state.neck.n : neckK;
  state.neck = { n: t.n };
  if (t.n !== was && (t.n < neckMin || was < neckMin)) log(`neck: its keep holds to its reactors by ${t.n} paths${t.n < neckMin ? `, cut ${t.cut.length} parts` : ''}`);
  if (t.n >= neckMin) return [];
  for (const id of t.cut) state.fresh[id] = state.keepFresh[id] = true;
  // Lost cells a part of the hull could go back in, and which lie next to each side.
  const lostAt = new Map();
  for (const p of gone) if (p.type === 'armorplate' || p.type === 'frame' || p.type === 'densebattery') lostAt.set(key(p.x, p.y), p);
  const next = (p, side) => SIDES.some(([dx, dy]) => {
    const i = tieAt(t.G, p.x + dx, p.y + dy);
    return i >= 0 && side[i] === 1;
  });
  const by = new Map();
  let queue = [];
  for (const [c, p] of lostAt) {
    if (!next(p, t.near)) continue;
    by.set(c, null);
    queue.push(p);
  }
  const out = [];
  const used = new Set();
  for (let d = 1; d <= neckSpan && queue.length > 0 && out.length < 4 * neckK; d++) {
    const more = [];
    for (const p of queue) {
      if (next(p, t.far)) {
        // A way across: its cells from the keep's side out, each once.
        const way = [];
        for (let c = key(p.x, p.y); c !== null; c = by.get(c)) way.push(c);
        if (way.some((c) => used.has(c))) continue;
        for (const c of way.reverse()) {
          used.add(c);
          out.push(lostAt.get(c));
        }
        continue;
      }
      for (const [dx, dy] of SIDES) {
        const c = key(p.x + dx, p.y + dy);
        const q = lostAt.get(c);
        if (q === undefined || by.has(c)) continue;
        by.set(c, key(p.x, p.y));
        more.push(q);
      }
    }
    queue = more;
  }
  state.neckWay = out.map((p) => p.id);
  return out;
}

/**
 * Sells weight to get up: `want` kg, best first (see the top). Each look sells what its free jobs allow; `spare` keeps
 * it in one piece, so a section swung off the hull goes from its far end in.
 */
function shed(want, free, busy, gone) {
  const back = backbone(gone);
  const list = [];
  for (const p of parts) {
    if (NEVER_SHED.has(p.type) || (jamsOn >= 1 && p.type === 'jammer') || state.sold[p.id] || state.bridge[p.id] || busy.has(p.id) || back.hold.has(p.id) || time - (state.held[p.id] ?? -1000) < 5) continue;
    const c = cellOf(p.id);
    if (fromCore(c.x, c.y) <= keepR) continue;
    // A body turned more than 6 degrees from the hull's: a section that swung away (what is on a laser's joint is that
    // joint's load, and goes with the rest of the hull).
    const off = p.on === '' && Math.abs(turned(p.angle, self.angle)) > 0.1;
    list.push({ p, tier: off ? 0 : p.type === 'armorplate' ? 1 : 2, low: off ? p.pos.y : c.y });
  }
  list.sort((a, b) => a.tier - b.tier || a.low - b.low || b.p.mass - a.p.mass);
  const head = [];
  // Push boosters last, a pair at a time (one a side, or it turns), down to `shedPush` of each side.
  const live = new Map();
  const side = { pa: 0, pb: 0 };
  for (const p of parts) {
    if (p.tags[0] === 'pa' || p.tags[0] === 'pb') {
      if (p.type === 'booster') side[p.tags[0]]++;
      if (!busy.has(p.id)) live.set(p.id, p);
    }
  }
  let room = Math.min(side.pa - Math.ceil(shedPush * state.had.pa), side.pb - Math.ceil(shedPush * state.had.pb));
  const pairs = [];
  for (const [a, b] of PAIRS) {
    if (room <= 0 || pairs.length >= free) break;
    if (!live.has(a) || !live.has(b)) continue;
    pairs.push([a, b]);
    room--;
  }
  // `spare` looks at 200 a call, and turns down most of what is left once the loose plates are gone (the walls hold it
  // together): 112 asked, 3 allowed, and it hung at 1.12 times its weight. What it turned down is not asked again for
  // 5 s, so the next look reaches further down the list.
  for (const s of list) {
    if (head.length + 2 * pairs.length >= 200) break;
    head.push(s);
  }
  const may = new Set(spare(head.map((s) => s.p.id).concat(pairs.flat())) ?? []);
  for (const s of head) if (!may.has(s.p.id)) state.held[s.p.id] = time;
  let kg = 0;
  let n = 0;
  let refused = false;
  for (const s of head) {
    if (free <= 0 || kg >= want) break;
    if (!may.has(s.p.id)) continue;
    const done = scrap(s.p.id);
    if (done.ok) {
      state.shed[s.p.id] = true;
      kg += s.p.mass;
      free--;
      n++;
    } else {
      // Refused: the rest of the spare() list, pairs too, holds together only sold whole.
      refused = true;
      break;
    }
  }
  for (const [a, b] of pairs) {
    if (free < 2 || kg >= want || refused) break;
    if (!may.has(a) || !may.has(b)) continue;
    const one = scrap(a);
    if (!one.ok) break;
    const two = scrap(b);
    if (!two.ok) {
      stopJob(a);
      break;
    }
    for (const id of [a, b]) {
      state.shed[id] = true;
      kg += live.get(id).mass;
      free--;
      n++;
    }
  }
  if (n > 0) log(`shed ${n} (${kg.toFixed(0)} kg) to get up: mass ${self.mass.toFixed(0)}, lift ${(liftKg() / self.mass).toFixed(2)}, climbing ${self.vel.y.toFixed(1)} m/s, core held ${back.core} ways, lasers ${back.lasers}`);
  // Nothing else sold for `bareAt` s, and nothing of it still being sold: the last resort.
  if (n > 0 || gone.size > 0) state.bareSince = -1;
  else if (state.bareSince < 0) state.bareSince = time;
  if (n === 0 && state.bareSince >= 0 && time - state.bareSince >= bareAt && free > 0) free = lastResort(want, free, busy);
  return free;
}

/**
 * In the air, a push side all but gone (under `steerAt` of what it had) and nothing else to sell for what would bring
 * it back: the keep's plates outside `keepRing`, the outermost and the bottom first, then dense batteries, the furthest
 * from the core first; never what holds the core or a laser to the reactors, a bridge it made, or what would cut it
 * in two (`spare`). In Logan's replay, both push sides shot off, it had 0.3 in the tank and 31 plates and 77
 * batteries on it (350 juice), leaned only to the right, and drifted out of the arena chasing drones to its left.
 * What it sells comes back as shed parts do, once its lift has room for them.
 */
function sellToSteer(short, free, busy) {
  const back = backbone(new Set());
  const ok = (p) => !state.sold[p.id] && !busy.has(p.id) && !state.bridge[p.id] && !back.hold.has(p.id) && time - (state.held[p.id] ?? -1000) >= 5;
  const far = (p) => fromCore(cellOf(p.id).x, cellOf(p.id).y);
  const plates = parts.filter((p) => p.type === 'armorplate' && ok(p) && far(p) > keepRing).sort((a, b) => far(b) - far(a) || cellOf(a.id).y - cellOf(b.id).y);
  const cells = parts.filter((p) => p.type === 'densebattery' && ok(p) && far(p) > keepRing).sort((a, b) => far(b) - far(a));
  const head = plates.concat(cells).slice(0, 200);
  if (head.length === 0) return;
  const may = new Set(spare(head.map((p) => p.id)) ?? []);
  for (const p of head) if (!may.has(p.id)) state.held[p.id] = time;
  const worth = new Map((own({ of: head.filter((p) => may.has(p.id)).map((p) => p.id) }) ?? []).map((q) => [q.id, q.gives]));
  let got = 0;
  let n = 0;
  for (const p of head) {
    if (free <= 0 || got >= short) break;
    if (!may.has(p.id)) continue;
    const done = scrap(p.id);
    if (done.ok) {
      const gives = worth.get(p.id) ?? 0;
      state.sold[p.id] = true;
      state.due[p.id] = gives;
      state.shed[p.id] = true;
      got += gives;
      free--;
      n++;
    } else break; // refused: the rest of the spare() list holds together only sold whole
  }
  if (n > 0) log(`can't steer: sold ${n} for ${got.toFixed(1)} toward its push sides (${Math.round(100 * groups().pa.now / Math.max(1, state.had.pa))} and ${Math.round(100 * groups().pb.now / Math.max(1, state.had.pb))} percent)`);
}

/**
 * Grounded with nothing else to sell: the keep's plates, the outermost first and the bottom first, never within
 * `keepRing` of the core; none of those left, a reactor, the furthest first, keeping enough reactors to run the lift
 * boosters it needs to hold `liftMargin` times what it would weigh without it.
 */
function lastResort(want, free, busy) {
  // Keep plates that `spare` turned down a moment ago still count as there: none left is none at all, not none askable.
  const plates = parts
    .filter((p) => p.type === 'armorplate' && !state.sold[p.id] && !busy.has(p.id))
    .filter((p) => {
      const c = cellOf(p.id);
      return fromCore(c.x, c.y) <= keepR && fromCore(c.x, c.y) > keepRing;
    })
    .sort((a, b) => fromCore(cellOf(b.id).x, cellOf(b.id).y) - fromCore(cellOf(a.id).x, cellOf(a.id).y) || cellOf(a.id).y - cellOf(b.id).y);
  let list = plates.filter((p) => time - (state.held[p.id] ?? -1000) >= 5);
  let what = 'keep plates';
  if (plates.length === 0) {
    const reactors = parts.filter((p) => p.type === 'reactor' && !state.sold[p.id] && !busy.has(p.id));
    // What it needs: lift boosters for `liftMargin` times its weight less one reactor, and the reactors to run them.
    const need = Math.ceil((((self.mass - (MASS.reactor ?? 100)) * 9.81 * liftMargin) / BOOST_N) * BOOST_W / REACTOR_W);
    if (reactors.length - 1 < Math.max(1, need)) return free;
    list = reactors.filter((p) => time - (state.held[p.id] ?? -1000) >= 5).sort((a, b) => fromCore(cellOf(b.id).x, cellOf(b.id).y) - fromCore(cellOf(a.id).x, cellOf(a.id).y)).slice(0, 1);
    what = 'a reactor';
  }
  if (list.length === 0) return free;
  const head = list.slice(0, 200);
  const may = new Set(spare(head.map((p) => p.id)) ?? []);
  for (const p of head) if (!may.has(p.id)) state.held[p.id] = time;
  let kg = 0;
  let n = 0;
  for (const p of head) {
    if (free <= 0 || kg >= want) break;
    if (!may.has(p.id)) continue;
    const done = scrap(p.id);
    if (done.ok) {
      state.shed[p.id] = true;
      kg += p.mass;
      free--;
      n++;
    } else break; // refused: the rest of the spare() list holds together only sold whole
  }
  if (n > 0) log(`last resort: sold ${n} ${what} (${kg.toFixed(0)} kg) to get up: mass ${self.mass.toFixed(0)}, lift ${(liftKg() / self.mass).toFixed(2)}`);
  return free;
}

/**
 * Nano: whether it runs on its reactors (round 7, seeds 6 and 9 left against rw: from 900 s on, 19 reactors held its
 * energy at 100 percent while its 400 batteries sat on their floor, its tank at nothing; its cannon waited for 3 juice
 * for 500 s and rw, with 0 to 4 guns, healed 300 plates against its rams). Held over `fullAt` of its energy for
 * `fullFor` s, once it was drained under `fullOff`, it is full until under `fullOff` again, and while it is, its
 * battery floors are `fullDense` and `fullDenseHard`.
 */
function fullNow() {
  const cap = self.energy.capacity;
  const share = cap > 0 ? self.energy.stored / cap : 0;
  // Only once its energy has been under `fullOff` and its reactors filled it again: full at the start is its batteries.
  if (share < fullOff) state.drained = true;
  if (fullOn < 1 || share < fullAt || !state.drained) state.fullSince = -1;
  else if (!(state.fullSince >= 0)) state.fullSince = time;
  const was = !!state.full;
  state.full = fullOn >= 1 && ((state.fullSince >= 0 && time - state.fullSince >= fullFor) || (was && share >= fullOff));
  const [d, h] = state.denseBase;
  state.dense = state.full ? Math.min(d, fullDense) : d;
  state.denseHard = state.full ? Math.min(h, fullDenseHard) : h;
  if (state.full !== was) log(state.full ? `full on its reactors: it keeps ${state.dense} batteries` : `not full (${(100 * share).toFixed(0)}%): it keeps ${state.dense} batteries`);
}

function think() {
  // Nanotech: becoming its mini shape takes every look, and comes once it is too damaged to fight as itself.
  if (state.mini && !state.mini.done) return transform();
  if (miniNow() && startMini()) return transform();
  fullNow();
  const gone = (lost() ?? []).filter((p) => !state.sold[p.id] && !isLoadout(p));
  const seen = {};
  for (const p of gone) {
    seen[p.id] = true;
    if (!state.seen[p.id]) state.heat[regionOf(p.x, p.y)] = time;
  }
  state.seen = seen;
  const work = jobs();
  let money = tank();
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  // Nanotech: what it holds for a reactor it is making is not its repair's to spend (see power).
  money -= state.powerHold ?? 0;
  // And what a wall laser costs in a stalemate (see stallNow): it comes first.
  money -= state.stallHold ?? 0;
  const busy = new Set(work.jobs.map((j) => j.part));
  let free = work.free;
  const g = groups();
  // Grounded: shed down to `liftMargin`, counting what is being shed already; still stuck past that, 3 percent each
  // half second (it was a look, when a look was half a second: at a look every few ticks it sold a third of itself a
  // second).
  const lift = liftKg();
  const stuckNow = stuck(lift);
  let going = 0;
  for (const j of work.jobs) if (j.kind === 'scrap' && state.shed[j.part]) going += MASS[(parts.find((p) => p.id === j.part) ?? {}).type] ?? 0;
  const over = self.mass - going - lift / liftMargin; // kg to shed to get to `liftMargin`
  if (stuckNow && !state.shedding) log(`can't get up: lift ${(lift / self.mass).toFixed(2)} of its weight, climbing ${self.vel.y.toFixed(1)} m/s, going ${self.vel.x.toFixed(1)}, lift halves at ${state.throttle}`);
  state.shedding = (state.shedding || stuckNow) && (over > 0 || stuckNow);
  const grounded = state.shedding;
  if (!grounded) state.shedSince = -1;
  else if (!(state.shedSince >= 0)) state.shedSince = time;
  if (grounded && free > 0) {
    const more = stuckNow && time - (state.pushedAt ?? -1) >= 0.5;
    const want = more ? Math.max(over, 0.03 * self.mass - going) : over;
    if (more) state.pushedAt = time;
    if (want > 0) free = shed(want, free, busy, new Set(work.jobs.filter((j) => j.kind === 'scrap').map((j) => j.part)));
  }
  // What it builds must leave its lift at `liftMargin` (a lift booster adds lift); shedding, only lift and the keep.
  // Short of push it leans to go anywhere, and a lean takes from its lift: the margin it builds to rises to
  // `leanMargin` as its weaker push side goes (Logan's replay: up again on 13 push boosters a side of 154, it built
  // plates back to 1.2 times its weight, swung 57 degrees to and fro after a drone it never reached, and dove into
  // the ground from 150 m).
  const push = Math.min(g.pa.now / g.pa.had, g.pb.now / g.pb.had);
  const margin = liftMargin + (leanMargin - liftMargin) * Math.max(0, 1 - push / 0.5);
  let room = lift / margin - self.mass;
  // Its front, and whether it is lean: the plates it lost weigh more than its lift has room for, or its faces and guns
  // cost more than it has and can sell (a battery over its floor gives 3).
  const front = frontNow();
  let plateKg = 0;
  let faceCost = 0;
  for (const p of gone) {
    if (!p.touching) continue;
    if (p.type === 'armorplate') plateKg += MASS.armorplate ?? 20;
    if (['armorplate', 'frame', 'densebattery', 'gun'].includes(p.type)) faceCost += p.create;
  }
  let dense = 0;
  for (const p of census().cells) if (!state.sold[p.id]) dense++;
  const lean = (plateKg > 0 && plateKg > room) || (faceCost > 0 && faceCost > money + 3 * Math.max(0, dense - state.dense));
  if (lean !== state.lean) log(lean ? `lean: what it lost weighs ${plateKg.toFixed(0)} kg in plates to ${Math.max(0, room).toFixed(0)} of room, costs ${faceCost.toFixed(0)}: armor and guns only toward the enemy` : 'not lean: it makes every face again');
  state.lean = lean;
  if (front && (!state.front || faceName(front) !== faceName(state.front))) log(`front: its ${faceName(front)} face, ${front.d.toFixed(0)} m`);
  state.front = front;
  const neck = neckNow(gone);
  const wish = wants(gone, g, cells(), front, lean, grounded, lift < Math.max(liftEnough, margin) * self.mass, neck).filter((w) => !busy.has(w.id) && (!grounded || w.lift || ((w.why === 'keep' || w.why === 'neck') && !w.shed) || w.why === 'bridge'));
  const made = {};
  let need = 0;
  let hard = false;
  let why = '';
  let steer = false; // what it cannot pay for leads to a push side it has all but lost
  let frontNeed = 0; // what of that is guns toward the enemy (see shield)
  let keepNeed = 0; // and what is its keep, or what holds it to the hull (see offers)
  const makeList = (list) => {
    for (const w of list) {
      if (!w.lift && ((w.why !== 'keep' && w.why !== 'neck') || w.shed) && w.why !== 'bridge' && w.kg > room) continue;
      if (free > 0 && money >= w.cost) {
        const done = build(w.id);
        // A refused order counts toward the 16 a tick too.
        free--;
        if (done.ok) {
          delete state.shed[w.id];
          if (w.why === 'bridge') state.bridge[w.id] = true;
          if (w.lift || w.why === 'bridge') state.fresh[w.id] = true;
          // The keep too, and it is healed first (see healFresh): made back at 1 percent, a plate over its core lasted
          // nothing under a beam, and a pop-out laser 42 m off burnt through to its core.
          if (w.why === 'keep' || w.why === 'neck' || w.why === 'front gun') state.fresh[w.id] = state.keepFresh[w.id] = true;
          money -= w.cost;
          room += w.lift ? BOOST_N / 9.81 / margin - w.kg : -w.kg;
          made[w.why] = (made[w.why] ?? 0) + 1;
        } else if (done.why === 'blocked') state.blocked[w.id] = time;
        continue;
      }
      if (money < w.cost) {
        need += w.cost;
        if (w.why === 'front gun') frontNeed += w.cost;
        if (w.why === 'keep' || w.why === 'neck') keepNeed += w.cost;
        hard = hard || w.hard;
        if (why === '') why = w.why;
        if (w.to === 'pa' || w.to === 'pb') steer = true;
        if (need > 60) return;
      }
    }
  };
  makeList(wish.filter((w) => w.hard));
  // About to ram: the plates facing the front healed to full, most square to it first, with what is over the float;
  // what it cannot pay for yet it sells for.
  let ownPlates = null;
  const plates = () => {
    if (ownPlates === null) ownPlates = own({ of: 'armorplate' }) ?? [];
    return ownPlates;
  };
  // Only for a ram or under fire: finishing a gutted Mirage 44 m off for 40 s, it healed whatever face pointed at it,
  // sold its batteries and jammers for that, and had nothing left to rebuild with (Logan, 2026-11-05).
  let underFire = false;
  for (const k in state.heat) if (time - state.heat[k] <= quiet) underFire = true;
  if (front && front.d < ramR && (front.closing > ramClose || underFire) && !grounded && need <= 60) {
    const face = plates()
      .filter((q) => q.health < q.maxHealth && !busy.has(q.id) && !(q.busy > 0))
      .map((q) => ({ q, f: facing(cellOf(q.id).x, cellOf(q.id).y, front) }))
      .filter((h) => h.f >= frontAt)
      .sort((a, b) => b.f - a.f || a.q.health - b.q.health);
    let n = 0;
    for (const { q } of face) {
      if (need > 60) break;
      const pay = Math.min(q.heal, Math.max(0, money - float));
      if (free > 0 && pay > 0.05) {
        const share = q.health / q.maxHealth;
        if (heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6)).ok) {
          money -= pay;
          free--;
          n++;
          busy.add(q.id);
        }
      }
      if (q.heal - pay > 0.05) {
        need += q.heal - pay;
        if (why === '') why = 'hardening';
      }
    }
    if (n > 0) say(`hardening its ${faceName(front)} face: an enemy ${front.d.toFixed(0)} m off`);
  }
  // What it made to fly, healed: the weakest first, with what is over the float. Gone or whole, it is crossed off; one
  // in use (`busy`: a booster pushing, within the last second) stays on the list for a look it is not.
  const healFresh = (most) => {
    const ids = [...Object.keys(state.keepFresh), ...Object.keys(state.fresh).filter((id) => !state.keepFresh[id])].slice(0, 400);
    if (ids.length === 0 || free <= 0 || most <= 0 || money <= float) return;
    const mine = own({ of: ids }) ?? [];
    const alive = new Set(mine.map((q) => q.id));
    for (const id of ids) {
      if (alive.has(id) || busy.has(id)) continue;
      delete state.fresh[id];
      delete state.keepFresh[id];
    }
    const keepFirst = (q) => (state.keepFresh[q.id] ? 0 : 1);
    const weak = mine.filter((q) => !busy.has(q.id) && !(q.busy > 0) && q.health < q.maxHealth).sort((a, b) => keepFirst(a) - keepFirst(b) || a.health / a.maxHealth - b.health / b.maxHealth);
    for (const q of mine) {
      if (q.health < q.maxHealth) continue;
      delete state.fresh[q.id];
      delete state.keepFresh[q.id];
    }
    let n = 0;
    for (const q of weak) {
      if (free <= 0 || n >= most || money - float < 0.05) break;
      const pay = Math.min(q.heal, money - float);
      const share = q.health / q.maxHealth;
      if (heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6)).ok) {
        money -= pay;
        free--;
        n++;
        busy.add(q.id);
      }
    }
    if (n > 0) made.healed = (made.healed ?? 0) + n;
  };
  // Its 16 orders a look: stripped to 200 parts (when it had a job for each 100), making its way up took every one, and
  // it healed nothing. In the air healing comes first; on the ground it gets half.
  healFresh(grounded ? Math.ceil(free / 2) : free);
  // Starved: what its keep and hurt groups need, it cannot pay for; its modules go to it (see loadout).
  // Batteries it may still sell for them come first: those are what it has most of.
  state.starved = hard && need > money + 3 * Math.max(0, dense - state.denseHard);
  // What its keep and hurt groups still need comes before its shield, jammers, frames and modules (see spendable):
  // after the first ram took 144 of its end boosters, its shield and a cannon took the juice it was selling for them.
  state.hardNeed = hard ? need : 0;
  state.frontNeed = frontNeed;
  makeList(wish.filter((w) => !w.hard));
  healFresh(free);
  // What its loadout could not pay for, it sells for too, once its repairs are paid.
  if (!hard && state.loadNeed > 0 && need <= 60) {
    need += state.loadNeed;
    if (why === '') why = 'its loadout';
  }
  const short = need + float - money;
  if (grounded) {
    // Shedding: it sells only for weight, above.
  } else if (short > 0 && free > 0) {
    const offer = offers(short, hard, keepNeed + (state.stallHold ?? 0));
    const may = new Set(spare(offer.map((s) => s.id)) ?? []);
    let got = 0;
    let n = 0;
    for (const s of offer) {
      if (free <= 0 || got >= short) break;
      if (!may.has(s.id) || busy.has(s.id) || state.sold[s.id]) continue;
      if (s.pair !== undefined) {
        // A pair: both, or neither.
        if (free < 2 || !may.has(s.pair) || busy.has(s.pair) || state.sold[s.pair]) continue;
        const one = scrap(s.id);
        if (!one.ok) break;
        const two = scrap(s.pair);
        if (!two.ok) {
          // The first goes back: one side sold alone turns it (14 sold off one side to 12 off the other, 2026-11-03).
          stopJob(s.id);
          break;
        }
        for (const id of [s.id, s.pair]) {
          state.sold[id] = true;
          state.due[id] = s.gives;
          got += s.gives;
          free--;
          n++;
        }
        continue;
      }
      const done = scrap(s.id);
      if (done.ok) {
        state.sold[s.id] = true;
        state.due[s.id] = s.gives;
        // A battery sold gets a frame in its cell (see refill).
        if (fillOn >= 1 && /^densebattery@/.test(s.id)) state.refill[s.id] = cellOf(s.id);
        got += s.gives;
        free--;
        n++;
      } else break; // refused: the rest of the spare() list holds together only sold whole
    }
    if (n > 0) log(`sell ${n} for ${why || 'the float'}: need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
    // Can't steer: a push side all but gone, what would bring it back unpaid, and nothing else to sell.
    if (steer && got < short && free > 0 && Math.min(g.pa.now / g.pa.had, g.pb.now / g.pb.had) < steerAt) sellToSteer(short - got, free, busy);
  } else if (need === 0 && free > 0 && money > float) {
    // Plates worn thin, the most worn first, with what is over the float.
    let spareMoney = money - float;
    const worn = plates().filter((q) => q.health < plateAt * q.maxHealth && !busy.has(q.id) && !(q.busy > 0));
    const toward = (q) => (front ? facing(cellOf(q.id).x, cellOf(q.id).y, front) : 0);
    for (const p of worn.filter((q) => !(lean && front && toward(q) < backAt)).sort((a, b) => toward(b) - toward(a) || a.health - b.health)) {
      if (free <= 0 || spareMoney < 0.05) break;
      const pay = Math.min(p.heal, spareMoney);
      const share = p.health / p.maxHealth;
      if (heal(p.id, share + ((1 - share) * pay) / Math.max(p.heal, 1e-6)).ok) {
        spareMoney -= pay;
        free--;
      }
    }
  }
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '') say(`made ${list}: ${GROUPS.map((k) => `${k} ${g[k].now}/${g[k].had}`).join(' ')}, tank ${money.toFixed(1)}, ${gone.length} lost`);
}

// Nanotech (titan-anvil-nano, Logan 2026-11-05: "top-mounted lasers, more guns, a cannon maybe ... It builds it, it uses
// it, and then it gets rid of it"). On a tick of its own, between looks of the repair above (`loadout`), it reads the
// fight and makes from its blueprint's modules what the fight calls for, or sells what it no longer does:
// - `toplaser`: a laser turret at each end of its roof, for anything over its roof (its own lasers only look down, and
//   its guns barely scratch armor) or a swarm in the air. The turrets swing over the top only.
// - `cannon`: a cannon turret in the middle of its roof, for a heavy enemy: a bolt goes through armor in full.
// - `bellyguns`: a row of guns under each end of its floor, for an enemy it bombs (on the ground, slow, with few guns
//   pointing up: the pilot's own rule for a bombing pass).
// - `sideguns`: a column of guns down each wall, for a swarm.
// A module is wanted once its call has held for `settle` s and stays for `keepFor` s after it stops. Lasers and the
// cannon draw power: under `powerAt` of its energy they go. While the repair above cannot pay for its keep or a hurt
// booster group (`state.starved`), nothing is made and what it has is sold for it: a cannon is 30 juice, ten
// batteries. It pays from the tank; what it cannot pay for, the repair above sells batteries for (`state.loadNeed`).
// What is lost of a module, or sold, is forgotten: the rest of repair leaves module parts alone (`isLoadout`).
//
// The mini Anvil (`mini` module, its own core at the anchor): too damaged to fight as itself (under `miniAt` of the parts
// it started with, or grounded and shedding for `miniGround` s), it makes itself into a small Anvil round its core:
// every part outside that shape, or not what the shape has there, is sold (`spare` keeps it in one piece: the
// mismatches inside first, then the outside from the far end in, its boosters last so it keeps flying) and forgotten,
// and what the shape lacks is made (lost parts of it built again by id). Each look and loadout while it does. The shape has
// every booster group the pilot flies by (la lb pa pb ra rb), four reactors, its two inner pop-out lasers and its keep:
// 679 parts, 5.2 t, its lift 1.6 times its weight. Done, the repair above goes on with the shape it has now, and the
// roof turrets go on its new roof.
const nanoOn = param('nano', 1, { min: 0, max: 1 }); // 0: it never makes or sells a module
const settle = param('settle', 2, { min: 0, max: 30 }); // s a module's call holds before it is made
const keepLong = param('keepLong', 40, { min: 0, max: 300 }); // s its lasers, cannon and wall guns stay after the fight stopped calling for them
const keepFor = param('keepFor', 10, { min: 0, max: 120 }); // s a module stays after the fight stopped calling for it
const fightR = param('fightR', 1500, { min: 50, max: 3000 }); // m: enemies this near are the fight
const mainKg = param('mainKg', 30, { min: 0, max: 100000 }); // kg: lighter enemies (darts, missiles) are not the fight
const overBy = param('overBy', -5, { min: -50, max: 100 }); // m over its roof an enemy core must be for the top lasers
const laserR = param('laserR', 450, { min: 50, max: 1000 }); // m: and this near
const smallKg = param('smallKg', 1500, { min: 0, max: 100000 }); // kg: enemies lighter than this are small
const swarmN = param('swarmN', 3, { min: 1, max: 50 }); // small enemies within `swarmR` that make a swarm
const swarmR = param('swarmR', 500, { min: 50, max: 2000 }); // m
const cannonKg = param('cannonKg', 2000, { min: 0, max: 100000 }); // kg: an enemy this heavy calls for the cannon
const cannonR = param('cannonR', 1500, { min: 50, max: 3000 }); // m: when this near (a rammer backs off up to 800 m between rams: the cannon stays for the whole fight)
const bombLow = param('bombLow', 40, { min: 0, max: 250 }); // m: an enemy core this low, going under `bombSlow` m/s, is bombed
const bombSlow = param('bombSlow', 4, { min: 0, max: 100 }); // m/s
const bombUp = param('bombUp', 20, { min: 0, max: 1000 }); // guns and lasers pointing up on it past which it is raked, not bombed (the pilot's `bombGuns`)
const laserUp = param('laserUp', 5, { min: 1, max: 100 }); // guns a laser pointing up counts as for that (the pilot's `laserUp`)
const armR = param('armR', 150, { min: 0, max: 2000 }); // m: no weapon is started with the enemy this near
const armTime = param('armTime', 8, { min: 0, max: 60 }); // s from contact under which no weapon is started (made, healed a little, a cannon charged)
const sideFor = param('sideFor', 6, { min: 0, max: 60 }); // s an enemy is on the other side before the cannon moves to that end
const gunR = param('gunR', 450, { min: 0, max: 2000 }); // m: a heavy enemy this near and level with it calls for the guns down its wall toward it
const levelBy = param('levelBy', 80, { min: 0, max: 500 }); // m up or down that still counts as level with it
const memory = param('memory', 40, { min: 0, max: 600 }); // s it keeps an enemy in mind that its radar lost (a jammer hides one past 150 m)
const powerAt = param('powerAt', 0.25, { min: 0, max: 1 }); // share of energy under which its lasers and cannon are sold
const coastFor = param('coastFor', 3, { min: 0, max: 30 }); // s an enemy the radar lost is carried on at its last speed
const touchR = param('touchR', 70, { min: 0, max: 300 }); // m between cores at which two Anvils touch (its hull is 76 m wide)
const sellAt = param('sellAt', 2.5, { min: 0, max: 30 }); // s from contact under which its wall weapons go (see guard)
const lastSell = param('lastSell', 1, { min: 0, max: 10 }); // s from contact: a weapon left to fire goes now all the same
const guardR = param('guardR', 700, { min: 0, max: 3000 }); // m: the main enemy this near, it watches every `guardEvery` ticks
const guardEvery = param('guardEvery', 5, { min: 1, max: 30 }); // ticks between its guard's looks
const standLoss = param('standLoss', 120, { min: 0, max: 3000 }); // parts lost more than it broke while its weapons were on: losing, it rams
const standIdle = param('standIdle', 30, { min: 0, max: 600 }); // s its weapons are on with the enemy in `useR` and none of them used: it rams
const useR = param('useR', 350, { min: 0, max: 2000 }); // m: the enemy this near counts toward `standIdle`
const restFor = param('restFor', 30, { min: 0, max: 600 }); // s after it chose to ram before it makes weapons again
const hitFor = param('hitFor', 3, { min: 0, max: 60 }); // s since its front plates last lost health under which no weapon is made there
const burnt = param('burnt', 3, { min: 1, max: 100 }); // parts of a module shot off within `burntIn` s that make it give the module up
const burntIn = param('burntIn', 20, { min: 1, max: 300 }); // s
const coolFor = param('coolFor', 40, { min: 0, max: 600 }); // s it gives it up for
const powerOn = param('power', 1, { min: 0, max: 1 }); // 1: sells 3 by 3 blocks of batteries for reactors (see power)
const powerLow = param('powerLow', 0.5, { min: 0, max: 1 }); // share of its energy under which it starts making reactors
const powerFlat = param('powerFlat', 0.2, { min: 0, max: 1 }); // share of its energy under which it makes reactors even with an enemy near
const powerBats = param('powerBats', 5, { min: 1, max: 9 }); // batteries, at least, in the 3 by 3 area a reactor goes in
const powerFight = param('powerFight', 0.33, { min: 0, max: 1 }); // share of its energy under which it makes reactors in a fight too, with no contact due
const powerSafe = param('powerSafe', 10, { min: 0, max: 120 }); // s from contact over which a fight counts as no contact due
const powerCalm = param('powerCalm', 300, { min: 0, max: 2000 }); // m: no enemy this near for 5 s
const powerMax = param('powerMax', 10, { min: 0, max: 40 }); // reactors more than it started with, at most
const powerFloor = param('powerFloor', 150, { min: 0, max: 1000 }); // batteries it may sell down to for a reactor, under `powerFight` of its energy
const powerPlates = param('powerPlates', 1, { min: 0, max: 1 }); // 1: low, plates off the face away from its front pay for a reactor when its batteries cannot (see power)
const powerWait = param('powerWait', 30, { min: 1, max: 300 }); // s it waits for the juice it sold for a reactor before it gives it up
const deepOn = param('deep', 1, { min: 0, max: 1 }); // 1: boosters of a hurt group made deep in its hull (see deep)
const deepAt = param('deepAt', 0.7, { min: 0, max: 1 }); // share of what a group had under which it does
const deepMakes = param('deepMakes', 4, { min: 0, max: 16 }); // batteries sold for it a half beat at most
const fillOn = param('fill', 1, { min: 0, max: 1 }); // 1: a frame goes in the cell of each battery sold for juice
const fillMakes = param('fillMakes', 6, { min: 0, max: 16 }); // frames a half beat at most
const eyesOn = param('eyes', 1, { min: 0, max: 1 }); // 1: a radar on each end of its roof, clear of its jammer pods (see eyes)
const jamsOn = param('jams', 1, { min: 0, max: 1 }); // 1: never sells a jammer pod, and makes back each it lights
const jamMakes = param('jamMakes', 4, { min: 0, max: 16 }); // pods it makes back a half beat at most
const shieldOn = param('shield', 1, { min: 0, max: 1 }); // 0: no shield (see shield)
const shieldR = param('shieldR', 450, { min: 0, max: 2000 }); // m: an enemy core this near makes the face toward it its front
const shieldMakes = param('shieldMakes', 8, { min: 0, max: 16 }); // plates it makes a half beat at most
const shieldKeep = param('shieldKeep', 30, { min: 0, max: 600 }); // s a face stays shielded after it stopped being its front
const shieldHeal = param('shieldHeal', 0.7, { min: 0, max: 1 }); // share of full under which a plate on that face is healed
const farOn = param('far', 1, { min: 0, max: 1 }); // 1: plates off the face away from the enemy pay for holes in its front (see shield)
const farCalm = param('farCalm', 15, { min: 0, max: 600 }); // s the face away from the enemy has not been its front before its plates pay for holes in the front
const plateUse = param('plateUse', 0.5, { min: 0, max: 1 }); // share of full a plate made on a face under fire must have the juice to be healed to
const stallOn = param('stall', 1, { min: 0, max: 1 }); // 1: in a long stalemate at close range its wall weapons are made and kept (see stallNow)
const stallR = param('stallR', 150, { min: 0, max: 1000 }); // m: the main enemy this near
const stallFor = param('stallFor', 60, { min: 1, max: 600 }); // s it has lost no more than `stallLoss` parts with it that near
const stallLoss = param('stallLoss', 20, { min: 0, max: 1000 }); // parts
const loadOrders = param('loadOrders', 16, { min: 1, max: 16 }); // orders a loadout at most (it has its own tick: 8 left the rest to the repair's jobs when it had few)
const miniOn = param('mini', 1, { min: 0, max: 1 }); // 0: it never makes itself into its mini shape
const miniAt = param('miniAt', 0.45, { min: 0, max: 1 }); // share of its starting parts under which it does
const miniCalm = param('miniCalm', 800, { min: 0, max: 5000 }); // m: no enemy in mind this near for it to start
const miniGroundAt = param('miniGroundAt', 0.6, { min: 0, max: 1 }); // and under this share of its parts for the grounded one to count
const miniGround = param('miniGround', 20, { min: 1, max: 600 }); // or s grounded and shedding

// Its modules where they go: `inst` names one, `mod` the module, `spot` where its anchor goes (worked out once, from
// its own cells, so it is right flipped too), `specs` what `module()` gave, renamed for the turret scripts.
let INST = [];
let MINI = null; // the mini shape: specs for `make()`
let MINI_AT = null; // its cells: which spec fills each
const COST = {}; // what making a part of a type costs, as `canMake` said
const PROBES = {}; // a module laid out at 0, 0 (and turned): its shape never changes, so it is asked once

/** A module laid out at cell 0, 0, turned `rot`: asked once (a scan), then kept. Null when out of scans this tick. */
function probe(name, rot) {
  const k = name + '@' + (rot ?? 0);
  if (PROBES[k] === undefined) {
    const list = module(name, { x: 0, y: 0, rot: rot ?? 0 });
    if (!list) return null;
    PROBES[k] = list;
  }
  return PROBES[k];
}


function loadoutSetup(mini) {
  state.partStart = state.partStart ?? parts.length;
  state.want = state.want ?? {}; // module: { on, since, last } (see wanted)
  state.loadNeed = 0;
  state.starved = false;
  state.weapons = state.weapons ?? { id: -1, up: 0, lasers: 0, at: -100 };
  state.roofUp = roofUp();
  const c = state.c;
  INST = mini
    ? [
        { inst: 'lt1', mod: 'toplaser', spot: (i) => roofSpot(i, c.x - 9, 'toplaser') },
        { inst: 'lt2', mod: 'toplaser', spot: (i) => roofSpot(i, c.x + 9, 'toplaser') },
        { inst: 'ct1', mod: 'cannon', spot: (i) => roofSpot(i, c.x, 'cannon') },
      ]
    : [
        { inst: 'lt1', mod: 'toplaser', spot: (i) => roofSpot(i, c.x - 25, 'toplaser') },
        { inst: 'lt2', mod: 'toplaser', spot: (i) => roofSpot(i, c.x + 25, 'toplaser') },
        { inst: 'ct1', mod: 'cannon', side: -1, spot: (i) => wallTurretSpot(i, -1, 'cannon', 9) },
        { inst: 'ct2', mod: 'cannon', side: 1, spot: (i) => wallTurretSpot(i, 1, 'cannon', 9) },
        { inst: 'sl1', mod: 'sidelaser', side: -1, spot: (i) => wallTurretSpot(i, -1, 'sidelaser', 2) },
        { inst: 'sl2', mod: 'sidelaser', side: 1, spot: (i) => wallTurretSpot(i, 1, 'sidelaser', 2) },
        { inst: 'bl1', mod: 'bellyguns', spot: () => floorSpot(c.x - 36) },
        { inst: 'bl2', mod: 'bellyguns', spot: () => floorSpot(c.x + 20) },
        { inst: 'sg1', mod: 'sideguns', side: -1, spot: () => wallSpot(-1) },
        { inst: 'sg2', mod: 'sideguns', side: 1, spot: () => wallSpot(1) },
      ];
  for (const i of INST) {
    i.specs = null;
    i.bad = -100;
  }
}

/** Its live cells: which part fills each, and each column's top and bottom and its two walls (its hull's, modules left out). */
function occupancy() {
  const at = new Map();
  const top = new Map();
  const low = new Map();
  let x0 = Infinity;
  let x1 = -Infinity;
  for (const p of parts) {
    // Its modules and shield fill cells, but are not its hull: a laser on a wall stuck out past it, and the next
    // turret looked for that wall where the laser was.
    const hull = !isLoadout(p);
    for (const c of cellsOfPart(p)) {
      at.set(key(c.x, c.y), p);
      if (!hull) continue;
      if (!(top.get(c.x) >= c.y)) top.set(c.x, c.y);
      if (!(low.get(c.x) <= c.y)) low.set(c.x, c.y);
      if (c.x < x0) x0 = c.x;
      if (c.x > x1) x1 = c.x;
    }
  }
  return { at, top, low, x0, x1 };
}

/**
 * Where a roof turret goes: its base (its lowest part, the rotator) on top of a plate in a column near `x` (within 4),
 * with the cells over it free. Where the base is from the anchor is asked of the module itself: flipped, a cannon's
 * rotator sits under its other column. `{ at, list }`, null for no spot, undefined when out of scans or orders this
 * tick (it goes on from the same candidate next time).
 */
function roofSpot(i, x, mod) {
  const shape = probe(mod);
  if (!shape) return undefined;
  if (shape.length === 0) return null;
  let base = shape[0];
  for (const q of shape) if (q.y < base.y) base = q;
  const occ = occupancy();
  const free = (cx, y0, y1) => {
    for (let y = y0; y <= y1; y++) if (occ.at.has(key(cx, y))) return false;
    return true;
  };
  const xs = [0, 1, -1, 2, -2, 3, -3, 4, -4].map((d) => x + d);
  let asked = 0;
  for (let k = i.cursor ?? 0; k < xs.length; k++) {
    const cx = xs[k];
    const t = occ.top.get(cx);
    if (t === undefined || occ.at.get(key(cx, t))?.type !== 'armorplate') continue;
    if (!free(cx, t + 1, t + 2)) continue;
    if (asked >= 2) {
      i.cursor = k;
      return undefined;
    }
    asked++;
    const at = { x: cx - base.x, y: t + 1 - base.y };
    const list = module(mod, at);
    if (!list) {
      i.cursor = k;
      return undefined;
    }
    if (list.length === 0 || list.some((q) => q.taken !== undefined)) continue;
    const { taken, ...first } = list.find((q) => q.x === cx && q.y === t + 1) ?? list[0];
    const r = canMake(first);
    if (r && (r.ok || r.why === 'tank short')) {
      i.cursor = 0;
      // The base first: the rest goes on it.
      return { at, list: [list.find((q) => q.x === cx && q.y === t + 1), ...list.filter((q) => !(q.x === cx && q.y === t + 1))] };
    }
  }
  i.cursor = 0;
  return null;
}

/**
 * A turret on its wall toward `side`, turned to point out, so it covers that whole side, level and below too (Logan,
 * 2026-11-06: on its roof the cannon could not point 1.5 degrees under level, and sat pointing at the sky with the
 * other Anvil 383 m off and 10 m lower). Its base (the rotator) on a wall plate `down` cells under the top of the wall
 * (rams land low, on the core's row), the gun outside it. Which way to turn the module, and where its base is from
 * the anchor, is asked of the module itself.
 */
function wallTurretSpot(i, side, mod, down) {
  const occ = occupancy();
  const wall = side < 0 ? occ.x0 : occ.x1;
  const gunType = mod === 'cannon' ? 'cannon' : 'laser';
  let turn = -1;
  let shape = null;
  for (const r of [90, 270]) {
    const list = probe(mod, r);
    if (!list) return undefined;
    const gun = list.find((q) => q.part === gunType);
    // Turned 90 it points left (-x), 270 right.
    if (gun && (gun.rot === 90 ? -1 : gun.rot === 270 ? 1 : 0) === side) {
      turn = r;
      shape = list;
    }
  }
  if (!shape) return null;
  const base = shape.find((q) => q.part === 'rotator' || q.part === 'heavyrotator');
  let y = (occ.top.get(wall) ?? 0) - down - (i.tries ?? 0) * 2;
  while (y > 0 && occ.at.get(key(wall, y))?.type !== 'armorplate') y--;
  if (y <= state.c.y + 4) return null;
  const at = { x: wall + side - base.x, y: y - base.y, rot: turn };
  const list = module(mod, at);
  if (!list) return undefined;
  const taken = list.filter((q) => q.taken !== undefined).map((q) => q.taken);
  if (taken.length > 0) {
    // Its own shield plates and side guns there go (seed 1 against rw, 2026-11-06: a weapon sold before contact left
    // its cells open, the side gun column took them, and no wall weapon was made for the remaining 600 s of the duel).
    const plates = parts.filter((p) => taken.includes(p.id));
    if (plates.length === taken.length && plates.every((p) => p.tags[0] === 'shield' || p.tags[0] === 'sideguns')) {
      // Only once it could make the weapon now: they are what it fights with until then.
      if (armWhy() !== '') return undefined;
      let n = 0;
      for (const p of plates) if (!state.sold[p.id] && scrap(p.id).ok) {
        state.sold[p.id] = true;
        n++;
      }
      if (n > 0) say(`weapons: sold ${n} shield plates and side guns where ${i.inst} goes`);
      // Kept clear for it a while: the shield runs first each look, and would fill them again.
      state.keepClear ??= {};
      for (const q of list) state.keepClear[key(q.x, q.y)] = time;
      return undefined;
    }
    say(`weapons: ${i.inst} spot at ${at.x},${at.y} taken by ${plates.map((p) => p.tags[0]).join(' ')}`);
    i.tries = ((i.tries ?? 0) + 1) % 6;
    return null;
  }
  const first = list.find((q) => q.part === base.part);
  return { at, list: [first, ...list.filter((q) => q !== first)] };
}

/** A row of belly guns from column `x` on, under its floor there: flipped, the module grows the other way, so it is moved. */
function floorSpot(x) {
  const occ = occupancy();
  const l = occ.low.get(x);
  // Its floor there: a plate under the core's row (shot away, the column's lowest part was 40 cells up in the hull).
  if (l === undefined || l >= state.c.y || occ.at.get(key(x, l))?.type !== 'armorplate') return null;
  const list = module('bellyguns', { x, y: l - 1 });
  if (!list) return undefined;
  if (list.length === 0) return null;
  const dx = x - Math.min(...list.map((q) => q.x));
  return { at: { x, y: l - 1 }, list: list.map((q) => ({ ...q, x: q.x + dx, taken: undefined })) };
}

/**
 * A column of side guns down its wall on `side` (-1 left, 1 right), pointing out: the module as drawn points one way
 * (flipped, the other), so for the other wall it is turned round, its anchor then at the bottom gun.
 */
function wallSpot(side) {
  const occ = occupancy();
  const first = (probe('sideguns') ?? [])[0];
  if (!first) return undefined;
  const left = first.rot === 90; // as drawn it points left
  const wall = side < 0 ? occ.x0 : occ.x1;
  const turn = (side < 0) === left ? 0 : 180;
  // The highest plate in the wall at least two cells under its roof; the column runs 36 cells down from it.
  let y = (occ.top.get(wall) ?? 0) - 2;
  while (y > 0 && occ.at.get(key(wall, y))?.type !== 'armorplate') y--;
  return { at: { x: wall + side, y: turn === 0 ? y : y - 36, rot: turn } };
}

/** A module instance's specs for `make()`, renamed for it: worked out once and kept while they fit. */
function specsOf(i) {
  if (i.specs) return i.specs;
  if (time - i.bad < 10) return null;
  const spot = i.spot(i);
  if (spot === undefined) return null;
  if (spot === null) {
    i.bad = time;
    return null;
  }
  const list = spot.list ?? module(i.mod, spot.at);
  if (!list || list.length === 0) return null;
  i.specs = list.map((s, k) => {
    const { taken, ...spec } = s;
    // The turret scripts drive a turret by `<name>.rot` and `<name>.laser` (or `.cannon`): each its own name.
    const tags = spec.tags.map((t) => t.replace(/^(lt|ct|sl)\./, i.inst + '.'));
    const own = tags.find((t) => t.startsWith(i.inst + '.')) ?? `${i.inst}.${k}`;
    if (!tags.includes(own)) tags.push(own);
    return { ...spec, tags, key: own };
  });
  return i.specs;
}

/** The fight as it is: what calls for which module, and why (for the log). */
/**
 * What its radar shows now, into its memory of the enemies (`state.mind`). Also on its first ticks: then the radar sees
 * the other Anvil 800 m off, before either lights a jammer pod, and after that often not until 80 m (it made nothing
 * until the first ram).
 */
function see() {
  const mind = (state.mind ??= {});
  for (const c of contacts) {
    if (c.pos.x === null || c.pos.y === null) continue;
    if (c.side !== 'enemy' || !c.core) {
      delete mind[c.id];
      continue;
    }
    mind[c.id] = { id: c.id, side: c.side, core: true, mass: c.mass, parts: c.parts, pos: { x: c.pos.x, y: c.pos.y }, vel: { x: c.vel.x ?? 0, y: c.vel.y ?? 0 }, t: time, seen: true };
  }
  return mind;
}

/**
 * The enemies in its memory heavy enough to be the fight, each where it should be by now: one the radar lost (rw
 * hides in its own jammer bubble, seen only from 150 m) is carried on at its last speed for `coastFor` s. Read where
 * it was last seen, a rammer 800 m off 10 s ago read as 800 m off as it hit, and a cannon was made just before a ram.
 */
function enemiesNow() {
  const mind = see();
  const enemies = [];
  for (const k in mind) {
    const m = mind[k];
    if (time - m.t > memory) {
      delete mind[k];
      continue;
    }
    const age = Math.min(time - m.t, coastFor);
    const pos = { x: m.pos.x + m.vel.x * age, y: m.pos.y + m.vel.y * age };
    const distance = Math.hypot(pos.x - self.pos.x, pos.y - self.pos.y);
    if (m.mass >= mainKg && distance <= fightR) enemies.push({ ...m, pos, distance, live: m.t === time });
  }
  return enemies;
}

/**
 * The main enemy (the heaviest), into `state.main`: how far, how fast it closes, and `ttc`, the seconds until the two
 * hulls touch at that speed (Infinity when it does not close). A weapon's own sight sees through a jammer: one on it
 * says how far it is when the radar does not. Returns it, or null.
 */
function track(enemies) {
  if (enemies.length === 0) {
    state.main = null;
    return null;
  }
  let main = enemies[0];
  for (const c of enemies) if (c.mass > main.mass) main = c;
  const rx = main.pos.x - self.pos.x;
  const ry = main.pos.y - self.pos.y;
  const closing = -((main.vel.x - self.vel.x) * rx + (main.vel.y - self.vel.y) * ry) / Math.max(1, Math.hypot(rx, ry));
  let distance = main.distance;
  // Its cannons and wall lasers, in parts order: found once a layout (kept with the census).
  const cen = census();
  if (cen.sights === undefined) cen.sights = parts.filter((p) => p.type === 'cannon' || (p.type === 'laser' && !p.tags.includes('zap')));
  for (const p of cen.sights) {
    if (p.out.sightSide === 3 && p.out.sight < distance) distance = p.out.sight;
  }
  const ttc = closing > 0.5 ? Math.max(0, distance - touchR) / closing : Infinity;
  state.main = { distance, closing, ttc, t: time, seen: main.t, parts: main.parts, mass: main.mass };
  return main;
}

function callsNow() {
  state.sideOf ??= { at: time };
  // What its radar shows, and what it showed in the last `memory` s and lost since (jammed, or behind smoke), carried
  // on from where it was last seen. One seen as a wreck is gone for good.
  const enemies = enemiesNow();
  const calls = {};
  const main = track(enemies);
  if (!main) return calls;
  // Its roof over its core, as it leans.
  const roof = self.pos.y + (state.roofUp ?? 38) * Math.cos(self.angle);
  const over = enemies.find((c) => c.pos.y > roof + overBy && c.distance <= laserR);
  const small = enemies.filter((c) => c.mass < smallKg && c.distance <= swarmR);
  const flying = small.filter((c) => c.pos.y > bombLow);
  if (over) calls.toplaser = `an enemy ${(over.pos.y - roof).toFixed(0)} m over its roof`;
  else if (flying.length >= swarmN) calls.toplaser = `${flying.length} small enemies in the air`;
  // A laser down the wall toward a heavy enemy level with it and in reach: it chases or is chased in a line, and its
  // energy lasts (an Anvil that burns from above runs its own down to nothing).
  const levelL = Math.abs(main.pos.y - self.pos.y) < levelBy && Math.abs(main.pos.x - self.pos.x) > Math.abs(main.pos.y - self.pos.y);
  // Made as soon as it is known, far off, so it is ready (and the cannon charged) before contact.
  if (main.mass >= smallKg && main.distance <= cannonR) {
    calls.sidelaser = `a ${(main.mass / 1000).toFixed(1)} t enemy ${main.distance.toFixed(0)} m off`;
    const sd = main.pos.x < self.pos.x ? -1 : 1;
    if (!state.sideOf.sidelaser || sd === state.sideOf.sidelaser) state.sideOf.laserAt = time;
    if (!state.sideOf.sidelaser || time - (state.sideOf.laserAt ?? time) > sideFor) state.sideOf.sidelaser = sd;
  }
  if (main.mass >= cannonKg && main.distance <= cannonR) {
    calls.cannon = `${(main.mass / 1000).toFixed(1)} t enemy ${main.distance.toFixed(0)} m off`;
    // The cannon goes on the wall toward it, turned to face it. It moves only once the enemy has been on the other
    // side for `sideFor` s.
    const sd = main.pos.x < self.pos.x ? -1 : 1;
    const k = state.sideOf;
    if (k.cannon === undefined) k.cannon = sd;
    if (sd === k.cannon) k.at = time;
    else if (time - k.at > sideFor) {
      k.cannon = sd;
      k.at = time;
      log(`cannon to its ${sd < 0 ? 'left' : 'right'} wall: the enemy is that way`);
    }
  }
  // What the main enemy shoots with, read every 2 s: what points up at a bombing pass.
  const w = state.weapons;
  if (main.live && (w.id !== main.id || time - w.at > 2)) {
    const list = scan(main.id, { of: ['gun', 'laser', 'cannon', 'lance'], acts: true });
    if (list) {
      w.id = main.id;
      w.at = time;
      // A laser not pointing down counts as `laserUp` guns, as in the pilot's rule (a bastion's six beams burnt its core
      // out from below).
      w.up = list.filter((p) => p.acts !== undefined && Math.sin(p.acts) > (p.type === 'laser' ? -0.5 : 0.5)).reduce((n, p) => n + (p.type === 'laser' ? laserUp : 1), 0);
      w.lasers = list.filter((p) => p.type === 'laser').length;
      // Nano: all it shoots with, and the most it was seen with (see wants: its pop-out lasers).
      if (w.armsId !== main.id) w.most = 0;
      w.armsId = main.id;
      w.arms = list.length;
      w.most = Math.max(w.most ?? 0, list.length);
    }
  }
  const slow = Math.hypot(main.vel.x ?? 0, main.vel.y ?? 0) < bombSlow;
  if (main.mass >= smallKg && main.pos.y < bombLow && slow && w.id === main.id && w.up <= bombUp) calls.bellyguns = `a ${(main.mass / 1000).toFixed(1)} t enemy on the ground, ${w.up} guns up`;
  // Guns where they bite (long duels against rw): two Anvils chase each other in a line and shoot it out, side face to
  // side face. A column down the wall toward a heavy enemy level with it, or both walls for a swarm.
  if (small.length >= swarmN) {
    calls.sideguns = `${small.length} small enemies`;
    state.sideOf.sideguns = 0;
  } else if (main.mass >= smallKg && main.distance <= gunR && levelL) {
    calls.sideguns = `a ${(main.mass / 1000).toFixed(1)} t enemy level with it, ${main.distance.toFixed(0)} m off`;
    const sd = main.pos.x < self.pos.x ? -1 : 1;
    if (!state.sideOf.sideguns || sd === state.sideOf.sideguns) state.sideOf.gunsAt = time;
    if (!state.sideOf.sideguns || time - (state.sideOf.gunsAt ?? time) > sideFor) state.sideOf.sideguns = sd;
  }
  return calls;
}

/**
 * The modules wanted now: a call held for `settle` s turns one on, and it stays on until the call has been gone for
 * `keepFor` s. Short of power, the lasers and the cannon are off; starved for repair, all of them.
 */
function wanted(calls) {
  const cap = self.energy.capacity;
  const power = cap > 0 ? self.energy.stored / cap : 1;
  const on = {};
  for (const m of LOADOUT) {
    const w = state.want[m] ?? (state.want[m] = { on: false, since: -1, last: -1000 });
    const call = calls[m] !== undefined;
    if (call) {
      w.last = time;
      if (w.since < 0) w.since = time;
    } else w.since = -1;
    const was = w.on;
    if (!w.on && call && time - w.since >= settle) w.on = true;
    // A rammer backs off up to 800 m between rams and comes back: what fights it stays `keepLong` s.
    const keep = m === 'bellyguns' ? keepFor : keepLong;
    if (w.on && !call && time - w.last >= keep) w.on = false;
    let off = !w.on;
    let held = '';
    if (!off && (m === 'toplaser' || m === 'sidelaser' || m === 'cannon') && power < powerAt) {
      off = true;
      held = 'low on energy';
    }
    // In a stalemate its wall laser is made all the same (see stallNow).
    if (!off && state.starved && !(state.stalled && m === 'sidelaser')) {
      off = true;
      held = 'its repair comes first';
    }
    on[m] = !off;
    if (w.on !== was) log(w.on ? `wants ${m}: ${calls[m]}` : `done with ${m}`);
    if (held !== '' && w.held !== held) log(`holds off ${m}: ${held}`);
    w.held = held;
  }
  return on;
}

/**
 * The shield (Logan's long duels, 2026-11-06): two Anvils chasing each other in a line 100 to 500 m apart, the one in
 * front of the other's guns took 600 to 1900 shells a minute and lost 60 to 200 boosters a minute through holes in its
 * wall, while rw's repair waits for a region to be calm 3 s before it puts a plate back. On the face toward the enemy
 * (within `shieldR`), each row (or column) whose outermost part is not armor gets a plate in front of it, made
 * anywhere it fits and not only where one was (a lost wall plate there is built again by id), under fire or not; and
 * the plates on that face under `shieldHeal` of full are healed to full first. Never in front of a gun or a module, and
 * never past the lift it has room for. Returns the orders left.
 */
function shield(gone, orders) {
  const f = state.front;
  if (shieldOn < 1 || !f || f.d > shieldR || (state.mini && !state.mini.done) || orders <= 0) return orders;
  const work = jobs();
  let free = work.free;
  if (free <= 0) return orders;
  const busy = new Set(work.jobs.map((j) => j.part));
  const flat = Math.abs(f.x) >= Math.abs(f.y);
  const sd = flat ? Math.sign(f.x) : Math.sign(f.y);
  // Each shield plate is tagged with the face it was made for: read off where it is, a plate at a corner counted as
  // the next face and was sold and made again every half beat.
  const faceKey = (flat ? 'x' : 'y') + sd;
  // The outermost live cell of each row (or column) on that face, and what fills it, and every cell its parts fill:
  // the same while its parts are, so made once a layout (kept with the census), for each face it is asked for.
  const cen = census();
  const held = (cen.shield ??= { at: null, outer: {} });
  const faceSd = (flat ? 'x' : 'y') + (Object.is(sd, -0) ? '-0' : String(sd));
  let outer = held.outer[faceSd];
  if (outer === undefined) {
    outer = new Map();
    const all = held.at === null ? new Set() : null;
    for (const p of parts) {
      for (const c of cellsOfPart(p)) {
        if (all !== null) all.add(key(c.x, c.y));
        const line = flat ? c.y : c.x;
        const along = (flat ? c.x : c.y) * sd;
        const o = outer.get(line);
        if (!o || along > o.along) outer.set(line, { along, c, p });
      }
    }
    if (all !== null) held.at = all;
    held.outer[faceSd] = outer;
  }
  // Those cells and the cells of the parts being built (`at`, read only below).
  const partAt = held.at;
  const jobAt = new Set();
  for (const j of work.jobs) {
    const c = /@/.test(j.part) ? cellOf(j.part) : MADE.get(j.part);
    if (c) jobAt.add(key(c.x, c.y));
  }
  const at = { has: (k) => partAt.has(k) || jobAt.has(k) };
  // Lost plates and guns further out than what is there now: its wall and the guns in it, built again by id. A gun
  // comes first: a plate in front of the cell its gun was shot out of took the slot for good (its roof and floor guns
  // fire through gaps in the plates, and one by one the shield closed them).
  const back = new Map();
  for (const p of gone) {
    if ((p.type !== 'armorplate' && p.type !== 'gun') || !p.touching || busy.has(p.id) || isLoadout(p)) continue;
    // A gun sold out of a wall cannon's line stays sold while the cannon is there (see clearLine).
    if (p.type === 'gun' && state.sold[p.id]) continue;
    const line = flat ? p.y : p.x;
    const o = outer.get(line);
    if (!o || (flat ? p.x : p.y) * sd <= o.along || at.has(key(p.x, p.y))) continue;
    const had = back.get(line);
    // The nearest to what is there, a gun over a plate on the same cell.
    const near = (q) => (flat ? q.x : q.y) * sd;
    if (!had || near(p) < near(had) || (near(p) === near(had) && p.type === 'gun')) back.set(line, p);
  }
  let money = spendable();
  let room = liftKg() / liftMargin - self.mass;
  const kg = MASS.armorplate ?? 20;
  let made = 0;
  let need = 0;
  let holes = 0; // what the holes in that face it could not pay for cost (see the sale below)
  // Its plates on that face (the outermost of each row): read every look, for wear and for whether that face is being
  // shot (a plate that lost health since the last look; shells barely mark a plate, but they mark it).
  const plates = [];
  for (const o of outer.values()) if (o.p.type === 'armorplate') plates.push(o.p.id);
  const mine = plates.length > 0 ? (own({ of: plates.slice(0, 200) }) ?? []) : [];
  const hp = {};
  for (const q of mine) {
    hp[q.id] = q.health;
    if (state.faceHp && state.faceHp[q.id] !== undefined && q.health < state.faceHp[q.id] - 0.01) state.faceHit = time;
  }
  state.faceHp = hp;
  const hot = time - (state.faceHit ?? -100) < hitFor;
  // Healing first (Logan, 2026-11-06, watching rw's hole "repaired" to 1 percent and shot out again and again): a plate
  // healed from 1 percent to full costs what making one costs, and gives a hundred times the armor. Most worn first,
  // what it can pay of each, over the float.
  let healed = 0;
  const worn = mine.filter((q) => q.health < shieldHeal * q.maxHealth && !busy.has(q.id) && !(q.busy > 0));
  worn.sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
  for (const q of worn) {
    if (free <= 0 || orders <= 0) break;
    const pay = Math.min(q.heal, Math.max(0, money - float));
    if (q.heal - pay > 0.05) need += q.heal - pay;
    if (pay < 0.05) continue;
    const share = q.health / q.maxHealth;
    orders--;
    if (heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6)).ok) {
      money -= pay;
      free--;
      healed++;
    }
  }
  // A plate made under fire comes out at 1 percent, 2.5 health, five shells: on a face being shot it is made only with
  // the juice to heal it to `plateUse` of full on the next look kept back for that (the heal above, most worn first).
  const heal1 = (JUICE.armorplate ?? 5) * 0.5 * plateUse;
  // The middle rows first: that is where its boosters are.
  const lines = [...outer.keys()].sort((a, b) => Math.abs(a - (flat ? state.mid.y : state.mid.x)) - Math.abs(b - (flat ? state.mid.y : state.mid.x)));
  for (const line of lines) {
    const o = outer.get(line);
    const was = back.get(line);
    // A gun shot off that face comes back first, whatever is behind it: its side guns sit outside a plate, and with
    // them gone that face never fired again (the Anvil it chased stayed on that side, 200 m off, and shot it up).
    const gunBack = was?.type === 'gun';
    if (!gunBack && (o.p.type === 'armorplate' || o.p.type === 'gun' || o.p.type === 'core' || isLoadout(o.p))) continue;
    if (made >= shieldMakes || free <= 0 || orders <= 0 || (room < kg && was?.type !== 'gun')) continue;
    const spec = was ? null : { part: 'armorplate', x: flat ? o.c.x + sd : o.c.x, y: flat ? o.c.y : o.c.y + sd, tags: ['shield', `shield.${faceKey}`] };
    const cell = was ?? spec;
    if (time - (state.keepClear?.[key(cell.x, cell.y)] ?? -100) < 5) continue;
    const cost = was ? was.create : (COST.armorplate ?? 2.6);
    const keep = hot && !gunBack ? heal1 : 0;
    if (money < cost + keep) {
      need += cost + keep;
      holes += cost + keep;
      continue;
    }
    const r = was ? build(was.id) : make(spec);
    orders--;
    if (r.ok) {
      if (!was) MADE.set(r.id, { x: spec.x, y: spec.y });
      state.fresh[was ? was.id : r.id] = true;
      money -= r.cost + keep;
      room -= was?.type === 'gun' ? 0 : kg;
      free--;
      made++;
    } else if (r.why === 'too many orders this tick' || r.why === 'busy') break;
  }
  // Shield plates on a face that has not been its front for `shieldKeep` s are sold again: each is 20 kg its lift
  // carries, and 450 of them ran its energy down to nothing in a duel it led. With a hole in its front it cannot pay
  // for (Logan, 2026-11-06, watching it late in a duel, out of batteries, with a big hole toward the enemy and guns
  // pouring in: "shift armor from one side to the other?"), at once, and then the outermost plates of the face away
  // from the enemy, the end rows first, never within `keepR` of its core: armor moved, not batteries sold for it
  // (selling batteries for its shield is what left it 2.9 MJ to rw's 4.0 to 4.6). The shield builds them back by id
  // when that face is its front again.
  state.faceAt ??= {};
  state.faceAt[faceKey] = time;
  let sold = 0;
  let got = 0;
  // Only for the holes, not for healing what is there: paying the heals too, it sold 8 plates a look against shortfalls
  // of 80 to 160 and churned 471 plates in a duel, as rw rammed it from one side and then the other.
  // Nano: and for the guns toward the enemy its repair could not pay for (see wants): out of batteries it may sell, with
  // its tank at nothing, its wall toward rw stayed bare of guns for a minute while rw's wall fired into it.
  const owed = holes + (state.frontNeed ?? 0);
  const short = owed > 0 ? owed + float - money : 0;
  const farFace = (flat ? 'x' : 'y') + -sd;
  if (free > 0 && orders > 0) {
    const old = [];
    for (const p of parts) {
      if (p.tags[0] !== 'shield' || busy.has(p.id) || state.sold[p.id]) continue;
      const tag = p.tags.find((t) => t.startsWith('shield.'));
      const face = tag ? tag.slice(7) : '';
      if (face !== faceKey && (short > 0 || time - (state.faceAt[face] ?? -1000) > shieldKeep)) old.push(p.id);
    }
    // The far face only once it has not been its front for `farCalm` s.
    if (farOn >= 1 && short > 0 && old.length < 16 && time - (state.faceAt[farFace] ?? -1000) > farCalm) {
      // The far face's outermost plates, by row.
      const far = new Map();
      for (const p of parts) {
        if (p.type !== 'armorplate' || busy.has(p.id) || state.sold[p.id] || p.tags[0] === 'shield') continue;
        const c = cellOf(p.id);
        if (!c || fromCore(c.x, c.y) <= keepR) continue;
        const line = flat ? c.y : c.x;
        const along = -(flat ? c.x : c.y) * sd;
        const o = far.get(line);
        if (!o || along > o.along) far.set(line, { along, id: p.id, line });
      }
      // Only a plate with nothing outside it in its row (its wall's own plate, not one behind a gun or a booster).
      const outerFar = new Map();
      for (const p of parts) {
        for (const c of cellsOfPart(p)) {
          const line = flat ? c.y : c.x;
          const along = -(flat ? c.x : c.y) * sd;
          const o = outerFar.get(line);
          if (o === undefined || along > o) outerFar.set(line, along);
        }
      }
      const mid = flat ? state.mid.y : state.mid.x;
      const rows = [...far.values()].filter((o) => outerFar.get(o.line) === o.along).sort((a, b) => Math.abs(b.line - mid) - Math.abs(a.line - mid));
      for (const o of rows) old.push(o.id);
    }
    if (old.length > 0) {
      const ids = old.slice(0, 100);
      const may = new Set(spare(ids) ?? []);
      // What each gives, taken as a plate at 60 percent (not asked: its scans are few a tick, and spent above).
      const gives = (JUICE.armorplate ?? 5) * 0.8;
      for (const id of ids) {
        if (free <= 0 || orders <= 0 || sold >= 4) break;
        if (short > 0 && got >= short && sold > 0) break;
        if (!may.has(id)) continue;
        orders--;
        if (scrap(id).ok) {
          state.sold[id] = true;
          state.due[id] = gives;
          got += gives;
          free--;
          sold++;
        } else break; // refused: the rest of the spare() list holds together only sold whole
      }
    }
  }
  // What the plates sold do not cover, its repair sells batteries for (see loadNeed).
  state.shieldNeed = Math.max(0, need - got);
  if (sold > 0) say(short > 0 ? `shield: sold ${sold} plates off faces away from the enemy for its ${faceName(f)} face (${got.toFixed(1)} of ${short.toFixed(1)} short)` : `shield: sold ${sold} plates off a face that is not its front any more`);
  if (made + healed > 0) say(`shield on its ${faceName(f)} face${hot ? ' (under fire)' : ''}: ${made} plates made, ${healed} healed, tank ${money.toFixed(1)}`);
  return orders;
}

/**
 * Jammer pods (long duels against rw, 2026-11-06): inside a jammer's bubble a robot is seen only from within 150 m, and
 * the pilot fires only at what it sees: rw 200 m over it fired 25 guns down at it while none of its own fired back.
 * Both start with 44 pods; rw's repair sells them first and never makes them again, so each lit about 13 in a fight.
 * Nanotech never sells one, and makes back each it lit (spent, it is gone) in its own cell, a juice a pod, up to
 * `jamMakes` a half beat: it keeps jamming the whole fight, and the pilot lights them as before.
 */
function jammers(gone, orders) {
  state.jamNeed = 0;
  if (jamsOn < 1 || orders <= 0) return orders;
  const work = jobs();
  let free = work.free;
  if (free <= 0) return orders;
  const busy = new Set(work.jobs.map((j) => j.part));
  let money = spendable();
  let n = 0;
  for (const p of gone) {
    if (p.type !== 'jammer' || !p.touching || busy.has(p.id) || isLoadout(p)) continue;
    if (n >= jamMakes || free <= 0 || orders <= 0) break;
    if (money < p.create) {
      state.jamNeed = (state.jamNeed ?? 0) + p.create;
      break;
    }
    const r = build(p.id);
    orders--;
    if (r.ok) {
      money -= r.cost;
      free--;
      n++;
    } else if (r.why === 'too many orders this tick' || r.why === 'busy') break;
  }
  if (n > 0) say(`made back ${n} jammer pods`);
  return orders;
}

/**
 * A frame in the cell of each battery sold for juice (long duels against rw, 2026-11-06): it sold half again as many
 * batteries as rw (for its shield, jammers and modules), the middle of the hull between its keep and its lift went to a
 * sieve, and in a clinch its core's piece broke off its lift rows and fell. A frame weighs a third of a battery, costs
 * half a juice, and holds the hull together as the battery did. `fillMakes` a half beat.
 */
function refill(orders) {
  if (fillOn < 1 || orders <= 0) return orders;
  const ids = Object.keys(state.refill);
  if (ids.length === 0) return orders;
  const work = jobs();
  let free = work.free;
  const busy = new Set(work.jobs.map((j) => j.part));
  let money = spendable();
  const live = liveIds();
  const cost = COST.frame ?? 0.51;
  let n = 0;
  for (const id of ids) {
    if (live.has(id) || busy.has(id)) continue; // not sold yet
    if (n >= fillMakes || free <= 0 || orders <= 0 || money < cost) break;
    const c = state.refill[id];
    const r = make({ part: 'frame', x: c.x, y: c.y, tags: ['fill'] });
    orders--;
    if (r.ok) {
      MADE.set(r.id, { x: c.x, y: c.y });
      COST.frame = r.cost;
      money -= r.cost;
      free--;
      n++;
      delete state.refill[id];
    } else if (r.why === 'too many orders this tick' || r.why === 'busy') break;
    else if (r.why !== 'tank short') delete state.refill[id];
  }
  return orders;
}

/**
 * Power (long duels against rw, 2026-11-06): both Anvils ran their batteries flat by 10 minutes and sat for 13 more
 * on their reactors, which do not hold a 15 t hull up. A reactor makes 1200 W for good, and a battery only holds
 * 6 kJ: a 3 by 3 block of batteries inside its hull is sold (27 juice back) and a reactor made in its place (76 to
 * make, the rest healed over time from what is over the float), up to `powerMax` more than it started with, while its
 * lift has room for the 73 kg more. The block is the one nearest its middle, at least `keepR` from its core, that it
 * can sell and stay in one piece. Returns the orders left.
 * What it pays with is held for the reactor (`state.powerHold`) until it is made: in round 2 it sold a block 27 times
 * in ten duels and made no reactor, its repair spending the juice before the reactor's turn came. Under `powerFight`
 * of its energy it pays for the whole reactor from batteries, as many more as it takes past the block, down to
 * `powerFloor` and even while its repairs are short (they were, 38 times in those ten): 26 batteries a third full hold
 * 50 kJ, which the reactor makes back in under a minute.
 */
function power(orders) {
  if (powerOn < 1 || orders <= 0 || (state.mini && !state.mini.done)) return orders;
  const reactors = parts.filter((p) => p.type === 'reactor').length;
  state.reactors0 ??= reactors;
  const plan = state.power;
  const work = jobs();
  let free = work.free;
  const cost = COST.reactor ?? 76;
  if (plan) {
    // What of the block was refused (see the block's sale, below), in its order: a sale under way it would cut off has
    // landed by now, or it waits again.
    const busy = new Set(work.jobs.map((j) => j.part));
    const live = liveIds();
    for (const id of plan.ids) {
      if (free <= 0 || orders <= 0) break;
      if (state.sold[id] || busy.has(id) || !live.has(id)) continue;
      const done = scrap(id);
      orders--;
      if (!done.ok) break;
      state.sold[id] = true;
      free--;
    }
    // The batteries past the block, sold as orders and jobs come free (a look has 10 orders for this).
    while (plan.more.length > 0 && free > 0 && orders > 0) {
      const id = plan.more.shift();
      const done = scrap(id);
      orders--;
      if (done.ok) {
        state.sold[id] = true;
        // A frame goes back where a battery was, not where a plate was (see the plates that pay for one, below).
        if (!/^armorplate@/.test(id)) state.refill[id] = cellOf(id);
        free--;
      } else {
        // Refused (out of orders, or a sale or build under way it would cut off): it waits for the next loadout, and
        // what comes after it in the list waits too, as the list holds together only sold whole and in order.
        plan.more.unshift(id);
        break;
      }
    }
    const left = plan.ids.filter((id) => live.has(id));
    if (left.length > 0) {
      // Still selling the block (or one was turned down: it gives the block up after 10 s). The reactor goes in as soon
      // as its cells are clear and the tank holds its price, whatever of the rest is still being sold.
      if (time - plan.at > 10) {
        say(`power: gave up the block at ${plan.x},${plan.y}`);
        state.power = null;
        state.powerHold = 0;
      }
      return orders;
    }
    if (free <= 0) return orders;
    if (tank() < cost) {
      // Waiting for its scraps to land (they are paid at the end of each job).
      if (time - plan.at > powerWait) {
        say(`power: gave up the reactor at ${plan.x},${plan.y}: short of juice`);
        state.power = null;
        state.powerHold = 0;
      }
      return orders;
    }
    const r = make({ part: 'reactor', x: plan.x, y: plan.y, tags: ['power'] });
    orders--;
    if (r.ok) {
      MADE.set(r.id, { x: plan.x, y: plan.y });
      COST.reactor = r.cost;
      state.fresh[r.id] = true;
      log(`power: made a reactor at ${plan.x},${plan.y} (${reactors + 1} now)`);
      state.power = null;
      state.powerHold = 0;
    } else if (r.why !== 'busy' && r.why !== 'too many orders this tick' && r.why !== 'tank short') {
      say(`power: cannot make a reactor at ${plan.x},${plan.y}: ${r.why}`);
      state.power = null;
      state.powerHold = 0;
    }
    return orders;
  }
  state.powerHold = 0;
  if (free <= 0) return orders;
  if (reactors >= state.reactors0 + powerMax || time - (state.powerAt ?? -100) < 5) return orders;
  const cap = self.energy.capacity;
  const share = self.energy.stored / Math.max(1, cap);
  const low = cap > 0 && share < powerFight;
  if (liftKg() / liftMargin - self.mass < 80 || (state.hardNeed > 0 && !low)) {
    if (low) say(`power: no reactor: ${state.hardNeed > 0 ? 'its repairs come first' : 'no lift to carry one'}`);
    return orders;
  }
  // Only in a lull, once its batteries are going: selling 36 of them during the first ram left it short of what that
  // ram broke. Under `powerLow` of its energy, with no enemy in mind within `powerCalm` m for 5 s.
  if (cap > 0 && share > powerLow) return orders;
  const near = Object.values(state.mind ?? {}).some((e) => Math.hypot(e.pos.x - self.pos.x, e.pos.y - self.pos.y) < powerCalm);
  if (near) state.powerNear = time;
  // Under a fifth it goes ahead anyway: by then both sides sit on the ground with their batteries flat. In a fight
  // under `powerFight` (Logan, 2026-11-06, after it ran its batteries to 1 percent, overdrove its reactors and cooked
  // its batteries in a duel it led): when no contact is due within `powerSafe` s (a block's sale, the reactor made and
  // healed, each landing on the half second, take a few), so not in the first ram as df0c30f did.
  const fight = state.main;
  const safe = !fight || (fight.ttc > powerSafe && fight.distance > armR);
  if (time - (state.powerNear ?? -100) < 5 && share > powerFlat && !(low && safe)) return orders;
  state.powerAt = time;
  // Every 3 by 3 area of batteries, frames it put where batteries were and empty cells, with at least `powerBats`
  // batteries in it, nearest its middle first. Whole blocks of 9 only, and none was left once it had sold down to its
  // floor (it sells the middles of blocks): at 25 percent energy in a fight, 491 batteries and no reactor made. Low,
  // one battery will do: the batteries past the block pay, and by then its repair had sold every block into a sieve
  // (nano vs rw seed 5: 595 batteries sold, "no block of 9 batteries left" each time it was under a fifth).
  const fewest = low ? 1 : powerBats;
  const occ = occupancy();
  const m = state.mid;
  const blocks = [];
  const tried = new Set();
  for (const p of parts) {
    if (p.type !== 'densebattery' || state.sold[p.id]) continue;
    const c0 = cellOf(p.id);
    // Each area this battery could be the corner of, toward its middle.
    for (const ox of [0, -1, -2]) for (const oy of [0, -1, -2]) {
      const x = c0.x + ox;
      const y = c0.y + oy;
      const k = key(x, y);
      if (tried.has(k)) continue;
      tried.add(k);
      if (fromCore(x + 1, y + 1) <= keepR + 3) continue;
      const ids = [];
      let bats = 0;
      let ok = true;
      for (let dx = 0; dx < 3 && ok; dx++) for (let dy = 0; dy < 3 && ok; dy++) {
        const q = occ.at.get(key(x + dx, y + dy));
        if (!q) continue;
        if (state.sold[q.id] || !(q.type === 'densebattery' || (q.type === 'frame' && q.tags[0] === 'fill'))) ok = false;
        else if (!ids.includes(q.id)) {
          ids.push(q.id);
          if (q.type === 'densebattery') bats++;
        }
      }
      // Sold from the middle out (2026-11-18, the welder): sold all at once, the middle hung on only through the sales
      // round it and was refused ('cut off by a sale'), and no reactor was made. From the middle out, each part still
      // holds on through the outside until its own sale; one refused waits for the next loadout (see the plan, above).
      const mid = (id) => {
        const c = cellOf(id);
        return Math.hypot(c.x - x - 1, c.y - y - 1);
      };
      ids.sort((a, b) => mid(a) - mid(b));
      if (ok && bats >= fewest) blocks.push({ x, y, ids, bats, d: Math.hypot(x + 1 - m.x, y + 1 - m.y) });
    }
  }
  if (blocks.length === 0) {
    say('power: no reactor: no block of 9 batteries left to sell for one');
    return orders;
  }
  // Only with the juice to make it: from its tank (not what its repairs need), the block, and the batteries it may
  // sell past it, over its floor (low, over `powerFloor`).
  let dense = 0;
  for (const p of census().cells) if (!state.sold[p.id]) dense++;
  const floor = low ? Math.min(state.dense, powerFloor) : state.dense;
  const have = state.hardNeed > 0 ? 0 : spendable();
  blocks.sort((a, b) => a.d - b.d);
  let why = 'it cannot sell a block without cutting itself in two';
  for (const b of blocks.slice(0, 3)) {
    const more = Math.max(0, Math.ceil((cost - have - 3 * b.bats) / 3));
    if (dense - b.bats - more < floor) {
      say('power: no reactor: short of juice');
      return orders;
    }
    const may = new Set(spare(b.ids) ?? []);
    if (b.ids.some((id) => !may.has(id))) continue;
    if (free < b.ids.length || orders < b.ids.length) return orders;
    // The batteries past the block: outside its keep, tying in nothing but batteries and frames, nearest the block
    // first (the hollow it leaves is where the reactor goes), none that would cut it in two. Not its repair's list
    // (`offers`): that was sold out long before it ran low.
    let extra = [];
    if (more > 0) {
      const busy = new Set(work.jobs.map((j) => j.part));
      const pick = [];
      for (const p of parts) {
        if (p.type !== 'densebattery' || state.sold[p.id] || busy.has(p.id) || b.ids.includes(p.id)) continue;
        const c = cellOf(p.id);
        if (fromCore(c.x, c.y) <= keepR) continue;
        const ties = SIDES.some(([dx, dy]) => {
          const q = occ.at.get(key(c.x + dx, c.y + dy));
          return q && q.type !== 'densebattery' && q.type !== 'frame';
        });
        if (!ties) pick.push({ id: p.id, d: Math.hypot(c.x - b.x - 1, c.y - b.y - 1) });
      }
      pick.sort((p, q) => p.d - q.d);
      const want = pick.slice(0, Math.min(200 - b.ids.length, 2 * more + 10)).map((o) => o.id);
      const ok = new Set(spare([...b.ids, ...want]) ?? []);
      extra = want.filter((id) => ok.has(id)).slice(0, more).map((id) => ({ id }));
      // Low, plates off the face away from its front pay for the rest (round 10, Juggernaut-rw seed 1 right: hung 350 m
      // over it on 19 reactors, its batteries all tied in, "0 of the 21 batteries past the block it can sell" from 383 s;
      // its energy ran down to 7 percent, it sank into its beams' reach and they burnt its core at 529 s). A plate gives
      // about 4, a battery 3.
      if (extra.length < more && low && powerPlates > 0 && state.front) {
        const f = state.front;
        const plates = [];
        for (const p of parts) {
          if (p.type !== 'armorplate' || state.sold[p.id] || busy.has(p.id) || p.tags[0] === 'shield' || isLoadout(p)) continue;
          const c = cellOf(p.id);
          if (fromCore(c.x, c.y) <= keepR) continue;
          const away = facing(c.x, c.y, f);
          if (away < backAt) plates.push({ id: p.id, away });
        }
        plates.sort((p, q) => p.away - q.away);
        const need = Math.ceil(((more - extra.length) * 3) / 4);
        const wantP = plates.slice(0, Math.min(200 - b.ids.length - extra.length, 2 * need + 10)).map((o) => o.id);
        const okP = new Set(spare([...b.ids, ...extra.map((e) => e.id), ...wantP]) ?? []);
        const got = wantP.filter((id) => okP.has(id)).slice(0, need);
        if (got.length >= need) {
          for (const id of got) extra.push({ id, plate: true });
          say(`power: ${got.length} plates off its ${faceName({ x: -f.x, y: -f.y })} face pay for a reactor`);
        }
      }
      if (extra.length < more && !extra.some((e) => e.plate)) {
        why = `${extra.length} of the ${more} batteries past the block it can sell`;
        continue;
      }
    }
    for (const id of b.ids) {
      const r = scrap(id);
      orders--;
      // Refused (a sale under way it would cut off, likely the middle's): the rest wait for the next loadout.
      if (!r.ok) break;
      state.sold[id] = true;
      free--;
    }
    // Its frames are not put back where the reactor goes.
    for (const id in state.refill) {
      const c = state.refill[id];
      if (c.x >= b.x && c.x < b.x + 3 && c.y >= b.y && c.y < b.y + 3) delete state.refill[id];
    }
    // The rest it sells over the next looks: a few seconds each, as jobs come free.
    state.power = { x: b.x, y: b.y, ids: b.ids, more: extra.map((o) => o.id), at: time };
    state.powerHold = cost;
    say(`power: selling ${b.ids.length} batteries and frames at ${b.x},${b.y}${extra.length > 0 ? ` and ${extra.length} more` : ''} for a reactor (energy ${Math.round(100 * share)}%)`);
    return orders;
  }
  say(`power: no reactor: ${why}`);
  return orders;
}

/**
 * Boosters made deep (long duels against rw, 2026-11-06): rw's repair builds a lost booster back in its own cell, on
 * the face that is being shot, where at 1 percent it dies again at once: the nano built 1283 boosters in a duel to
 * rw's 282 and lost. A push booster pushes the same from anywhere, and an end or lift booster nearly so: for a group
 * under `deepAt` of what it had, whose lost cells were hit in the last `quiet` s, a battery deep in the hull on that
 * group's side (one of those it may sell, batteries all round) is sold and a booster of that group made in its cell,
 * turned as the group's are. `deepMakes` a half beat; what it makes is healed first after its keep.
 */
function deep(gone, orders) {
  if (deepOn < 1 || orders <= 0 || (state.mini && !state.mini.done)) return orders;
  const work = jobs();
  let free = work.free;
  if (free <= 0) return orders;
  const live = liveIds();
  let money = spendable();
  // Cells sold for boosters, waiting for the sale to land: make them now.
  state.deepCells ??= [];
  const still = [];
  let made = 0;
  for (const d of state.deepCells) {
    if (live.has(d.id)) {
      if (time - d.at < 10) still.push(d);
      continue;
    }
    if (free <= 0 || orders <= 0 || money < (COST.booster ?? 0.76)) {
      still.push(d);
      continue;
    }
    const r = make({ part: 'booster', x: d.x, y: d.y, rot: d.rot, tags: [d.g, 'deep'], auto: false });
    orders--;
    if (r.ok) {
      MADE.set(r.id, { x: d.x, y: d.y });
      COST.booster = r.cost;
      state.fresh[r.id] = state.keepFresh[r.id] = true;
      money -= r.cost;
      free--;
      made++;
    } else if (r.why === 'tank short' || r.why === 'busy' || r.why === 'too many orders this tick') still.push(d);
  }
  state.deepCells = still;
  if (made > 0) say(`made ${made} boosters deep in its hull`);
  // Groups short of what they had, hit where their boosters were: batteries sold for new ones deep inside.
  const g = groups();
  const m = state.mid;
  let sold = 0;
  for (const k of GROUPS) {
    if (g[k].now >= deepAt * g[k].had || state.deepCells.length >= 2 * deepMakes) continue;
    const lostHere = gone.filter((p) => p.type === 'booster' && p.tags[0] === k);
    if (lostHere.length === 0 || lostHere.every((p) => calm(p.x, p.y))) continue;
    const rot = lostHere[0].rot;
    const sideX = lostHere.reduce((n, p) => n + p.x, 0) / lostHere.length < m.x ? -1 : 1;
    const ids = SELL.filter((id) => live.has(id) && !state.sold[id] && Math.sign(cellOf(id).x - m.x) === sideX).slice(0, 40);
    if (ids.length === 0) continue;
    const may = spare(ids) ?? [];
    for (const id of may) {
      if (sold >= deepMakes || free <= 0 || orders <= 0) break;
      const r = scrap(id);
      orders--;
      if (!r.ok) break; // refused: the rest of the spare() list holds together only sold whole
      state.sold[id] = true;
      const c = cellOf(id);
      state.deepCells.push({ id, x: c.x, y: c.y, rot, g: k, at: time });
      free--;
      sold++;
    }
  }
  return orders;
}

/**
 * Eyes (Logan, watching, 2026-11-06: the made cannon sat idle with the other Anvil 235 m off on its sight): a sensor
 * inside a lit jammer pod's bubble (30 m) sees nothing past 150 m, and its pods sit 7 m from its radars, so every pod it
 * lit blinded it for 5 s, its turrets and its pilot with it. A radar goes on each end of its roof, more than 30 m from
 * every pod it has, and is made again when lost. Returns the orders left.
 */
function eyes(orders) {
  if (eyesOn < 1 || orders <= 0 || (state.mini && !state.mini.done)) return orders;
  if (time - (state.eyesAt ?? -100) < 2) return orders;
  state.eyesAt = time;
  const have = parts.filter((p) => p.tags[0] === 'eyes').map((p) => cellOf(p.id));
  if (have.length >= 2) return orders;
  const work = jobs();
  if (work.free <= 0) return orders;
  const pods = parts.filter((p) => p.type === 'jammer').map((p) => cellOf(p.id));
  const occ = occupancy();
  const far = (x, y) => pods.every((c) => Math.hypot(c.x - x, c.y - y) > 31);
  let money = spendable();
  // One near each end, the outermost column with a plate on top that is far enough from every pod.
  for (const sd of [-1, 1]) {
    if (have.some((c) => Math.sign(c.x - state.mid.x) === sd)) continue;
    const start = sd < 0 ? occ.x0 : occ.x1;
    for (let k = 0; k < 20; k++) {
      const x = start - sd * k;
      const t = occ.top.get(x);
      if (t === undefined || occ.at.get(key(x, t))?.type !== 'armorplate' || occ.at.has(key(x, t + 1)) || !far(x, t + 1)) continue;
      if (money < (COST.radar ?? 2.6) || orders <= 0) return orders;
      const r = make({ part: 'radar', x, y: t + 1, tags: ['eyes'] });
      orders--;
      if (r.ok) {
        MADE.set(r.id, { x, y: t + 1 });
        COST.radar = r.cost;
        state.fresh[r.id] = true;
        money -= r.cost;
        say(`eyes: a radar at ${x},${t + 1}, clear of its jammer pods`);
      }
      break;
    }
  }
  return orders;
}

/** What its nanotech may spend: the tank, less what its keep and hurt booster groups still need (see think). */
const spendable = () => Math.max(0, tank() - (state.hardNeed ?? 0) - (state.powerHold ?? 0));

const WEAPONS = ['toplaser', 'sidelaser', 'cannon'];

/**
 * Whether a weapon made at `spec` has time to be used before the fight reaches it (see loadout): not with the main
 * enemy inside `armR` m or under `armTime` s from contact (carried on from where the radar last saw it), not on a
 * region that lost a part in the last `quiet` s or, against a heavy enemy, with its front's plates losing health in
 * the last `hitFor` s (Logan, watching 11efdb3: a cannon made under gunfire just before a ram; at 1 percent a cannon
 * is 30 shells, a laser 8), and not for `restFor` s after it chose to ram.
 */
function timeToUse(spec) {
  const why = armWhy() || (calm(spec.x, spec.y) ? '' : 'that spot lost a part');
  // Said when the reason changes, else every 2 s: with a loadout every few ticks, each new distance was a log line.
  const kind = why.replace(/[\d.]+/g, '');
  if (why !== '' && (kind !== state.heldKind || time - (state.heldAt ?? -100) >= 2)) {
    say(`weapons held: ${why}`);
    state.heldKind = kind;
    state.heldAt = time;
  }
  return why === '';
}

/**
 * Whether it is in a stalemate (round 5, seed 2 against rw: both Anvils pinned in a corner of the roam box at its
 * ceiling, 55 m apart, for 900 s; nano had 45 guns to rw's 2 and more parts, its pop-out lasers 25 degrees short of rw's
 * core, and no wall weapon was ever made, as the enemy was always inside `armR`): the main enemy within `stallR` m and
 * it has lost no more than `stallLoss` parts in the last `stallFor` s (what it sold is not lost). Then a wall weapon is
 * made all the same, and the guard sells it only for contact closing on it (see guard). Read each half beat.
 */
function stallNow() {
  const m = state.main;
  if (stallOn < 1 || !m || m.distance > stallR) {
    if (state.stalled) log('stalemate over');
    state.stall = null;
    state.stalled = false;
    return;
  }
  const mine = parts.length + Object.keys(state.sold).length;
  const st = (state.stall ??= { at: time, mine });
  if (mine < st.mine - stallLoss) {
    st.at = time;
    st.mine = mine;
  } else if (mine > st.mine) st.mine = mine;
  const was = state.stalled;
  state.stalled = time - st.at > stallFor;
  if (state.stalled && !was) log(`stalemate: the enemy ${m.distance.toFixed(0)} m off and it lost no more than ${stallLoss} parts in ${stallFor} s: its wall weapons are made and kept`);
}

/** Why no weapon may be started now, anywhere on it ('' for none): see timeToUse. */
function armWhy() {
  const m = state.main;
  if (time < (state.armHold ?? -1)) return 'it chose to ram';
  if (m && m.distance < armR && !state.stalled) return `the enemy ${m.distance.toFixed(0)} m off`;
  if (m && m.ttc < armTime) return `contact in ${m.ttc.toFixed(1)} s`;
  // A heavy enemy's guns only: a laser drone burning its roof is what its roof lasers are for.
  if (m && m.mass >= cannonKg && time - (state.faceHit ?? -100) < hitFor) return 'its front is being shot';
  return '';
}

/** Its wall and roof weapons now, by instance: `{ i, parts, gun }`, `gun` the cannon or laser part. */
function weaponsNow() {
  // Its weapon parts with the instance each belongs to, in parts order: found once a layout and set of instances (kept
  // with the census), as every look and guard walked every part for them.
  const cen = census();
  if (cen.weapInst !== INST) {
    const found = [];
    for (const p of parts) {
      if (!WEAPONS.includes(p.tags[0])) continue;
      const i = INST.find((q) => p.tags.some((t) => t.startsWith(q.inst + '.')));
      if (i) found.push(p, i);
    }
    cen.weap = found;
    cen.weapInst = INST;
  }
  const out = [];
  const found = cen.weap;
  for (let k = 0; k < found.length; k += 2) {
    const p = found[k];
    const i = found[k + 1];
    let w = out.find((q) => q.i === i);
    if (!w) out.push((w = { i, parts: [], gun: null }));
    w.parts.push(p);
    if (p.type === 'cannon' || p.type === 'laser') w.gun = p;
  }
  return out;
}

/**
 * Sells a weapon instance, the gun first and then what holds it (outermost first). Returns the orders it took.
 */
function sellWeapon(w, why) {
  const work = jobs();
  let free = work.free;
  const busy = new Set(work.jobs.map((j) => j.part));
  const ids = w.parts.filter((p) => !busy.has(p.id) && !state.sold[p.id]).sort((a, b) => (b === w.gun ? 1 : 0) - (a === w.gun ? 1 : 0)).map((p) => p.id);
  if (ids.length === 0) return 0;
  const may = new Set(spare(ids) ?? []);
  let n = 0;
  for (const id of ids) {
    if (free <= 0 || !may.has(id)) continue;
    const r = scrap(id);
    if (!r.ok) break; // refused: the rest of the spare() list holds together only sold whole
    state.sold[id] = true;
    free--;
    n++;
  }
  if (n > 0) {
    state.weaponSold = (state.weaponSold ?? 0) + 1;
    log(`weapons: sold ${w.i.inst} (${w.i.mod}, ${n} parts): ${why}`);
  }
  return n;
}

/**
 * Whether the cells a wall cannon is about to land in are out of its own wall guns' line, selling the guns that fire
 * along them if not (seed 3 against rw, 2026-11-06: its wall has a gun on every other row firing out, a cannon is two
 * rows tall, and the shells already in the air shot each cannon dead on the tick it landed at 1 percent: 4 of 4, and
 * 6 of 8 cannons lost unfired at 11efdb3). Those guns stay sold while the cannon is there (`state.gunsFor`) and are
 * let go to be built back once it is gone. Returns false when it may not sell them now (no weapon may be started).
 */
function clearLine(i, spec) {
  if (spec.part !== 'cannon' && spec.part !== 'laser') return true;
  const side = i.side ?? 0;
  const ids = [];
  // Between its hull and the weapon's far end, in the rows it sweeps on its rotator: a cannon's two and three either
  // side, a laser's one and the one either side (round 5: all 8 weapons lost unfired against rw at 4c77f57 were
  // shot by its own wall guns, 0.4 to 4 s after they landed; a laser by the gun one row off whose line it swung into,
  // a cannon by guns 2 to 4 rows over it).
  const lo = spec.part === 'cannon' ? -3 : -1;
  const hi = spec.part === 'cannon' ? 4 : 1;
  const inLine = (c) => c.y - spec.y >= lo && c.y - spec.y <= hi && (c.x - spec.x) * side <= 0 && Math.abs(c.x - spec.x) <= 6;
  for (const p of parts) {
    if (p.type !== 'gun' || state.sold[p.id]) continue;
    if (inLine(cellOf(p.id))) ids.push(p.id);
  }
  // Guns already lost there are held off too, as if sold: its repair makes the guns toward the enemy again under fire
  // (see wants), and those in this line shot 7 cannons dead as they landed in ten duels.
  const gone = (lost({ of: 'gun' }) ?? []).filter((p) => !state.sold[p.id] && inLine(p));
  if (ids.length === 0 && gone.length === 0) return true;
  if (armWhy() !== '') return false;
  const held = ((state.gunsFor ??= {})[i.inst] ??= { ids: [], had: false, at: time });
  held.at = time;
  for (const p of gone) {
    state.sold[p.id] = true;
    held.ids.push(p.id);
  }
  if (ids.length === 0) return true;
  for (const id of ids) {
    if (!scrap(id).ok) continue;
    state.sold[id] = true;
    held.ids.push(id);
  }
  say(`weapons: sold ${ids.length} guns that fire along where ${i.inst} goes`);
  // Made the same look all the same: a look later its first cannon was not charged by the first ram (fired 0 times in
  // 4 of 6 duels, to 1 or 2 with it made at once).
  return true;
}

/**
 * The guard (Logan, watching 11efdb3 against rw: it made a wall cannon and a laser, the cannon charging, then went in
 * for a ram and lost both; "If I decide to go for a ram, I get rid of them first, get the juice back, and then go
 * in"). Its pilot never rams with them on (see its standOff), so contact comes only when the enemy forces it, at 100
 * m/s and more. Every `guardEvery` ticks while it has weapons on and the main enemy within `guardR` m: with contact
 * under `sellAt` s off (or the enemy closer than `touchR` and 30 m, or it chose to ram), what can still fire before it
 * does is left to: a charged cannon (its turret script lets go at point blank) or one that fills in time, a laser
 * burning the enemy; until `lastSell` s, then it goes too. Everything else is sold now (a sale lands in a few ticks:
 * a cannon's job is 0.09 s, a laser's 0.03), every juice back.
 */
function guard() {
  const ws = weaponsNow();
  if (ws.length === 0) {
    state.guardOn = false;
    return;
  }
  const main = track(enemiesNow());
  const m = state.main;
  state.guardOn = !!m && m.distance < guardR;
  if (!m) return;
  const ram = time - (state.ramCall ?? -100) < 5;
  const coming = m.ttc < sellAt || (m.distance < touchR + 30 && !state.stalled);
  if (!ram && !coming) return;
  for (const w of ws) {
    const g = w.gun;
    let wait = false;
    if (g && !ram && m.ttc > lastSell) {
      // In its arc: its sight on the enemy, or its barrel within 30 degrees of where it is.
      const d = Math.atan2(main.pos.y - g.pos.y, main.pos.x - g.pos.x) - g.out.aim;
      const off = Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
      const arc = g.out.sightSide === 3 || off < 0.5;
      if (g.type === 'cannon') wait = arc && (g.out.charged >= 0.999 || (g.out.charged > 0 && (1 - g.out.charged) * 6 < m.ttc - lastSell));
      else wait = g.in.fire > 0.5 && g.out.sightSide === 3;
    }
    if (wait) continue;
    const what = g ? `${g.type}${g.type === 'cannon' ? ` charged ${g.out.charged.toFixed(2)}` : ''}` : 'its mount';
    sellWeapon(w, ram ? `it rams (${what})` : `contact in ${m.ttc.toFixed(1)} s, ${m.distance.toFixed(0)} m off, seen ${(time - m.seen).toFixed(1)} s ago (${what})`);
  }
}

/**
 * Whether to ram (the pilot's old stand-off rules, now its repair's, as it sells the weapons first): while its weapons
 * are on, it lost `standLoss` parts more than it broke of the main enemy (as its radar last counted them), or none of
 * them was used for `standIdle` s with the enemy within `useR` m. Then it sells them (see guard) and makes none for
 * `restFor` s: the pilot rams once they are gone.
 */
function standWatch(ws) {
  const m = state.main;
  if (ws.length === 0 || !m) {
    state.stand = null;
    return;
  }
  // Lost, not sold: what it sells for juice (batteries, plates for its shield) is counted out.
  const soldN = Object.keys(state.sold).length;
  const st = (state.stand ??= { at: time, mine: parts.length, sold: soldN, theirs: m.parts, used: time, charged: 0 });
  if (st.theirs === undefined) st.theirs = m.parts;
  if (m.distance > useR) st.used = time;
  for (const w of ws) {
    const g = w.gun;
    if (!g) continue;
    if (g.type === 'laser' && g.in.fire > 0.5 && g.out.sightSide === 3) st.used = time;
    if (g.type === 'cannon') {
      if (st.charged >= 0.999 && g.out.charged < 0.5) st.used = time;
      st.charged = g.out.charged;
    }
  }
  const lost = st.mine - parts.length - (soldN - st.sold);
  const broke = st.theirs !== undefined && m.parts !== undefined ? Math.max(0, st.theirs - m.parts) : 0;
  const losing = lost - broke > standLoss;
  const idle = time - st.used > standIdle;
  if (!losing && !idle) return;
  state.ramCall = time;
  state.armHold = time + restFor;
  state.stand = null;
  log(`weapons: it rams, ${losing ? `losing (lost ${lost}, broke ${broke})` : `none used for ${standIdle} s`}: sells them first`);
}

/** Whether a module instance is wanted: its module is, and it is on the side its module is wanted on, if it has one. */
const instOn = (i, on) => on[i.mod] && (i.side === undefined || !state.sideOf?.[i.mod] || i.side === state.sideOf[i.mod]);

/** On its own tick between looks: reads the fight, makes what it wants of its modules and sells what it does not. */
function loadout() {
  if (nanoOn < 1) return;
  const lostNow = lost() ?? [];
  // Power first, with its own 10 orders (a block is 9 sales at once); the rest share what is left of the 16 a tick.
  const used = 10 - power(10);
  let orders = Math.min(loadOrders, 16 - used);
  orders = shield(lostNow, orders);
  orders = jammers(lostNow, orders);
  orders = eyes(orders);
  orders = refill(orders);
  orders = deep(lostNow, orders);
  // What of its modules (and its shield) was lost or sold is forgotten: module() gives it back where it is wanted next.
  const gone = lostNow.filter(isLoadout);
  if (gone.length > 0) forget(gone.map((p) => p.id));
  // A module shot off as fast as it makes it (`burnt` parts in `burntIn` s) is given up on for `coolFor` s: made at
  // 1 percent, each one died to the next hit and was made again, and it sold its batteries for them.
  for (const p of gone) {
    if (state.sold[p.id]) continue;
    const i = INST.find((q) => p.tags.some((t) => t.startsWith(q.inst + '.')));
    if (!i) continue;
    i.shot = (i.shot ?? []).filter((t) => time - t < burntIn);
    i.shot.push(time);
    if (i.shot.length >= burnt && !(i.cool > time)) {
      i.cool = time + coolFor;
      i.shot = [];
      log(`gives up on ${i.inst} (${i.mod}) for ${coolFor} s: shot off as fast as it is made`);
    }
  }
  const on = wanted(callsNow());
  stallNow();
  // Its weapons: whether it rams (sold first), and whether its guard watches for contact between looks.
  const ws = weaponsNow();
  standWatch(ws);
  state.guardOn = ws.length > 0 && !!state.main && state.main.distance < guardR;
  // Its module parts by the instance they belong to (each made part's key tag is `<inst>.<something>`).
  const have = new Set();
  const live = {};
  // Those parts and the instance of each (or null), in parts order: found once a layout and set of instances (kept
  // with the census).
  const cen = census();
  if (cen.loadInst !== INST) {
    const found = [];
    for (const p of parts) {
      if (!LOADOUT.includes(p.tags[0])) continue;
      found.push(p, INST.find((q) => p.tags.some((t) => t.startsWith(q.inst + '.'))) ?? null);
    }
    cen.load = found;
    cen.loadInst = INST;
  }
  const mods = cen.load;
  for (let k = 0; k < mods.length; k += 2) {
    const p = mods[k];
    for (const t of p.tags) have.add(t);
    const i = mods[k + 1];
    if (i) (live[i.inst] ??= []).push(p);
  }
  // Wall guns sold out of a cannon's line (see clearLine) are built back once it is gone: once it was made and is not
  // there now, or it never came within 20 s (let go at once, they went back before it was made, in its line again).
  for (const inst in state.gunsFor ?? {}) {
    const held = state.gunsFor[inst];
    if (live[inst]?.some((p) => p.type === 'cannon' || p.type === 'laser')) {
      held.had = true;
      continue;
    }
    if (!held.had && time - held.at < 20) continue;
    for (const id of held.ids) delete state.sold[id];
    delete state.gunsFor[inst];
  }
  // The rows its wall cannons and lasers sweep (see clearLine): no module gun is made in them.
  const swept = [];
  for (const inst in live) for (const p of live[inst]) if (p.type === 'cannon' || p.type === 'laser') swept.push({ c: cellOf(p.id), lo: p.type === 'cannon' ? -3 : -1, hi: p.type === 'cannon' ? 4 : 1 });
  const inSwept = (x, y) => swept.some((w) => y - w.c.y >= w.lo && y - w.c.y <= w.hi && Math.abs(x - w.c.x) <= 8);
  const work = jobs();
  let free = work.free;
  const busy = new Set(work.jobs.map((j) => j.part));
  // What it no longer wants goes first, outermost first (the reverse of how it was made).
  const sell = [];
  for (const i of INST) {
    if (instOn(i, on) || !live[i.inst]) continue;
    const order = i.specs ? i.specs.map((s) => s.key) : [];
    const mine = live[i.inst].filter((p) => !busy.has(p.id) && !state.sold[p.id]);
    mine.sort((a, b) => order.indexOf(b.tags.find((t) => order.includes(t))) - order.indexOf(a.tags.find((t) => order.includes(t))));
    for (const p of mine) sell.push(p.id);
  }
  if (sell.length > 0 && free > 0) {
    const may = new Set(spare(sell.slice(0, 200)) ?? []);
    let n = 0;
    for (const id of sell) {
      if (free <= 0 || orders <= 0) break;
      if (!may.has(id)) continue;
      const r = scrap(id);
      orders--;
      if (!r.ok) break; // refused: the rest of the spare() list holds together only sold whole
      state.sold[id] = true;
      free--;
      n++;
    }
    if (n > 0) say(`sold ${n} module parts`);
  }
  // Then what it wants, the cannon first: from the tank, and what it cannot pay for the repair above sells for. In a
  // stalemate its wall laser is paid ahead of its repair (see stallNow): what it costs is held from the repair above.
  let money = spendable();
  let need = 0;
  let stallNeed = 0;
  const made = [];
  let short = false;
  for (const mod of ['sidelaser', 'cannon', 'toplaser', 'bellyguns', 'sideguns']) {
    if (!on[mod] || short) continue;
    for (const i of INST) {
      if (i.mod !== mod || !instOn(i, on) || short || i.cool > time) continue;
      const specs = specsOf(i);
      if (!specs) {
        if (WEAPONS.includes(i.mod) && time - i.bad < 1) say(`weapons: no spot for ${i.inst}`);
        continue;
      }
      // A weapon is made only with time to use it (Logan, watching: a cannon made under fire just before a ram, gone
      // at once; "we just wasted two cannons and a laser"). Not with the enemy inside `armR` m or less than `armTime`
      // s from contact at the speed they close, and not on a face that lost parts in the last `quiet` s.
      // Checked for a part missing of one as well: its guard sold the gun first, and the next look made it again.
      if (WEAPONS.includes(i.mod) && !timeToUse(specs[0])) continue;
      const stallPay = state.stalled && mod === 'sidelaser';
      if (stallPay) money = Math.max(money, tank() - (state.powerHold ?? 0));
      for (const s of specs) {
        if (have.has(s.key)) continue;
        if (free <= 0 || orders <= 0) break;
        // Cells cleared for a wall weapon (see wallTurretSpot) are its for a while.
        if (!WEAPONS.includes(i.mod) && time - (state.keepClear?.[key(s.x, s.y)] ?? -100) < 5) continue;
        if (s.part === 'gun' && inSwept(s.x, s.y)) continue;
        if (i.side !== undefined && !clearLine(i, s)) break;
        const { key: own, ...spec } = s;
        if (COST[spec.part] === undefined) {
          const r = canMake(spec);
          orders--;
          if (r && (r.ok || r.why === 'tank short')) COST[spec.part] = r.ok ? r.cost : r.needs;
          else continue;
        }
        if (money < COST[spec.part]) {
          // What it wants most waits for the juice: nothing less wanted takes it first.
          if (WEAPONS.includes(i.mod)) say(`weapons: ${i.inst} waits for juice (${money.toFixed(1)} of ${COST[spec.part].toFixed(1)})`);
          need += COST[spec.part];
          if (stallPay) stallNeed += COST[spec.part];
          short = true;
          break;
        }
        const r = make(spec);
        orders--;
        if (r.ok) {
          MADE.set(r.id, { x: spec.x, y: spec.y });
          state.fresh[r.id] = true;
          // A wall weapon and what turns it are healed first, with the keep (round 5: made at 1 percent, one stray shell
          // of its own takes it, and the 8 lost unfired against rw were healed once or never). Sold before contact, a
          // healed part gives its heal back.
          if (WEAPONS.includes(i.mod)) state.keepFresh[r.id] = state.armFresh[r.id] = true;
          money -= r.cost;
          free--;
          have.add(own);
          made.push(spec.part);
        } else if (r.why === 'tank short') need += r.needs ?? COST[spec.part];
        else if (r.why === 'busy' || r.why === 'too many orders this tick') break;
        else if (r.why === 'not touching' && s === specs[0]) {
          // What it goes on was shot off: it looks for another spot in a while.
          i.specs = null;
          i.bad = time;
          break;
        } else if (r.why !== 'not touching' && !/being made/.test(r.why)) {
          // Its spot is gone (shot off, or something in the way): it looks for another in a while.
          say(`cannot make ${i.inst} ${spec.part} at ${spec.x},${spec.y}: ${r.why}`);
          i.specs = null;
          i.bad = time;
          break;
        }
      }
    }
    // What the repair above holds is not the rest's.
    if (mod === 'sidelaser') money = Math.min(money, spendable());
  }
  // What it made for a weapon, healed here at once with what it may spend, the weakest first (2026-11-18: looking every
  // few ticks, a roof turret's rotator sat at 1 percent for 14 ticks while its laser was made, as its repair heals only
  // with what is over its float, and the enemy's beam took it; the laser fell off with it and its spot was lost).
  const arm = Object.keys(state.armFresh).filter((id) => !busy.has(id)).slice(0, 100);
  if (arm.length > 0 && free > 0 && orders > 0 && money > 0.05) {
    const mine = own({ of: arm });
    if (mine) {
      const alive = new Set(mine.map((q) => q.id));
      for (const id of arm) if (!alive.has(id)) delete state.armFresh[id];
      // One in use (a laser firing, within the last second) stays on the list for a look it is not.
      const weak = mine.filter((q) => !(q.busy > 0) && q.health < q.maxHealth).sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
      for (const q of mine) if (q.health >= q.maxHealth) delete state.armFresh[q.id];
      for (const q of weak) {
        if (free <= 0 || orders <= 0 || money < 0.05) break;
        const pay = Math.min(q.heal, money);
        const share = q.health / q.maxHealth;
        const r = heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6));
        orders--;
        free--;
        if (r.ok) money -= pay;
      }
    }
  }
  state.loadNeed = need + (state.shieldNeed ?? 0) + (state.jamNeed ?? 0);
  state.stallHold = stallNeed;
  if (made.length > 0) say(`made ${made.length}: ${made.join(' ')}, tank ${money.toFixed(1)}`);
}

/**
 * Whether it is too damaged to fight as itself, and can pay for its mini shape: what the shape lacks, made and healed
 * half way, from its tank and what it would sell (a stump of 319 parts cut off the rest of it started on a shape it
 * could not pay for, and sold itself down to 37 parts waiting for juice). Asked every 10 s at most.
 */
function miniNow() {
  if (miniOn < 1 || state.mini) return false;
  // Grounded alone is not damage: out of energy it sat on the ground at 72 percent of its parts and its mini shape
  // sold 1100 of them in the last minutes of a duel it led.
  const damaged = parts.length < miniAt * state.partStart || (state.shedding && state.shedSince >= 0 && time - state.shedSince > miniGround && parts.length < miniGroundAt * state.partStart);
  // Not under fire: becoming the shape takes a minute or more, what it makes comes out at 1 percent, and started in a
  // fight at 1331 parts it took 264 s and ended at 97. Only with no enemy in mind within `miniCalm` m.
  const near = Object.values(state.mind ?? {}).some((m) => Math.hypot(m.pos.x - self.pos.x, m.pos.y - self.pos.y) < miniCalm);
  if (!damaged || near || time - (state.miniAsked ?? -100) < 10) return false;
  state.miniAsked = time;
  if (!MINI && !readMini()) return false;
  const worth = (type) => JUICE[type] ?? MASS[type] ?? 1;
  const occ = occupancy();
  let need = 0;
  for (const sp of MINI) {
    const there = occ.at.get(key(sp.x, sp.y));
    if (!there || !fitsMini(there.type, there.rot, there.tags[0], cellOf(there.id).x, cellOf(there.id).y)) need += 0.75 * worth(sp.part);
  }
  let has = tank();
  for (const p of parts) {
    if (p.type === 'core') continue;
    const c = cellOf(p.id);
    if (!fitsMini(p.type, p.rot, p.tags[0], c.x, c.y)) has += 0.75 * worth(p.type);
  }
  const ok = has >= need;
  log(`too damaged (${parts.length} of ${state.partStart} parts): its mini shape needs ${need.toFixed(0)}, it has ${has.toFixed(0)}${ok ? '' : ': it fights on as it is'}`);
  return ok;
}

/** Whether a live part, or a lost one (`lost()` reads), is where the mini shape has that part. */
function fitsMini(type, rot, tag0, x, y) {
  const s = MINI_AT.get(key(x, y));
  return s !== undefined && s.x === x && s.y === y && s.part === type && s.rot === rot && (type !== 'booster' || s.tags[0] === tag0);
}

/** The mini shape from its module, round its core: once. */
function readMini() {
  const list = module('mini', { x: state.c.x, y: state.c.y });
  if (!list || list.length === 0) return false;
  MINI = [];
  MINI_AT = new Map();
  for (const s of list) {
    if (s.part === 'core') continue;
    const spec = { part: s.part, x: s.x, y: s.y, rot: s.rot, tags: s.tags.filter((t) => t !== 'mini') };
    if (s.auto === false) spec.auto = false;
    MINI.push(spec);
    for (const c of cellsAt(spec.part, spec.rot, { x: spec.x, y: spec.y })) MINI_AT.set(key(c.x, c.y), spec);
  }
  return true;
}

function startMini() {
  if (!MINI && !readMini()) return false;
  state.mini = { at: time, done: false, stuck: {} };
  log(`making itself into its mini shape: ${MINI.length} parts, from ${parts.length} and ${self.mass.toFixed(0)} kg`);
  return true;
}

/** One step of becoming the mini Anvil (see the top of this part). */
function transform() {
  const work = jobs();
  let free = work.free;
  const busy = new Set(work.jobs.map((j) => j.part));
  let money = tank();
  let orders = 16;
  // What is lost and is not part of the shape is forgotten: the repair above would build it again.
  const gone = lost() ?? [];
  const keep = gone.filter((p) => fitsMini(p.type, p.rot, p.tags[0], p.x, p.y));
  const drop = gone.filter((p) => !fitsMini(p.type, p.rot, p.tags[0], p.x, p.y)).map((p) => p.id);
  if (drop.length > 0) forget(drop);
  const lostAt = new Map(keep.map((p) => [key(p.x, p.y), p]));
  const occ = occupancy();
  const doing = new Set();
  for (const j of work.jobs) {
    const c = /@/.test(j.part) ? cellOf(j.part) : MADE.get(j.part);
    if (c) doing.add(key(c.x, c.y));
  }
  // What it sells: what is not where the shape has it. The mismatches inside first (their cells are the shape's), then
  // the outside from the far end in, its boosters last.
  // Its lift boosters outside the shape go only once the shape's own hold its weight: it keeps flying while it changes.
  const fitLift = { la: 0, lb: 0 };
  for (const p of parts) {
    if (!isLift(p)) continue;
    const c = cellOf(p.id);
    if (fitsMini(p.type, p.rot, p.tags[0], c.x, c.y)) fitLift[p.tags[0]]++;
  }
  const liftOk = 2 * Math.min(fitLift.la, fitLift.lb) * BOOST_N > 1.1 * self.mass * 9.81;
  const out = [];
  for (const p of parts) {
    if (p.type === 'core' || busy.has(p.id) || state.sold[p.id]) continue;
    const c = cellOf(p.id);
    if (fitsMini(p.type, p.rot, p.tags[0], c.x, c.y)) continue;
    if (isLift(p) && !liftOk && !MINI_AT.has(key(c.x, c.y))) continue;
    const inside = MINI_AT.has(key(c.x, c.y));
    out.push({ id: p.id, rank: (inside ? 0 : p.type === 'booster' ? 2 : 1) * 1000 - fromCore(c.x, c.y) });
  }
  out.sort((a, b) => a.rank - b.rank);
  // What it makes: what the shape lacks, its boosters first (the outside's go last), a lost part of it built by id.
  const missing = MINI.filter((s) => {
    const k = key(s.x, s.y);
    return !occ.at.has(k) && !doing.has(k) && !(time - (state.mini.stuck[k] ?? -100) < 3);
  });
  missing.sort((a, b) => (a.part === 'booster' ? 0 : 1) - (b.part === 'booster' ? 0 : 1));
  let made = 0;
  let sold = 0;
  const makeMost = out.length > 0 ? Math.ceil(free / 2) : free;
  for (const s of missing) {
    if (made >= makeMost || free <= 0 || orders <= 6) break;
    const was = lostAt.get(key(s.x, s.y));
    const r = was ? build(was.id) : make(s);
    orders--;
    if (r.ok) {
      if (!was) MADE.set(r.id, { x: s.x, y: s.y });
      state.fresh[was ? was.id : r.id] = true;
      money -= r.cost;
      free--;
      made++;
    } else if (r.why === 'busy' || r.why === 'too many orders this tick') break;
    else if (r.why !== 'tank short') state.mini.stuck[key(s.x, s.y)] = time;
  }
  if (out.length > 0 && free > 0) {
    const head = out.slice(0, 200).map((o) => o.id);
    const may = new Set(spare(head) ?? []);
    for (const id of head) {
      if (free <= 0 || orders <= 0) break;
      if (!may.has(id)) continue;
      const r = scrap(id);
      orders--;
      if (!r.ok) break; // refused: the rest of the spare() list holds together only sold whole
      state.sold[id] = true;
      free--;
      sold++;
    }
  }
  // What it made comes out at 1 percent: healed with what is over the float, the weakest first.
  if (free > 0 && money > float) {
    const ids = Object.keys(state.fresh).slice(0, 300);
    const mine = (own({ of: ids }) ?? []).filter((q) => !busy.has(q.id) && !(q.busy > 0) && q.health < q.maxHealth);
    mine.sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
    for (const q of mine) {
      if (free <= 0 || orders <= 0 || money - float < 0.05) break;
      const pay = Math.min(q.heal, money - float);
      const share = q.health / q.maxHealth;
      if (heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6)).ok) {
        money -= pay;
        free--;
      }
      orders--;
    }
  }
  if (made + sold > 0) say(`mini shape: sold ${sold}, made ${made}, ${out.length} to sell, ${missing.length} to make, tank ${money.toFixed(1)}, ${parts.length} parts`);
  const left = missing.filter((s) => !(time - (state.mini.stuck[key(s.x, s.y)] ?? -100) < 3));
  const held = !liftOk && parts.some((p) => isLift(p) && !MINI_AT.has(key(cellOf(p.id).x, cellOf(p.id).y)));
  // Done with nothing left to sell or make, or after 150 s with what it has (a part `spare` keeps turning down, as it
  // holds something on, stays).
  const long = time - state.mini.at > 150;
  if (((out.length === 0 && !(held && time - state.mini.at < 120) && left.length === 0) || long) && work.jobs.length === 0) finishMini();
}

/** The shape is made: the repair above goes on with it, its groups counted as the shape has them. */
function finishMini() {
  state.mini.done = true;
  shapeUp();
  for (const k of GROUPS) state.had[k] = Math.max(1, MINI.filter((s) => s.part === 'booster' && s.tags[0] === k).length);
  const dense = parts.filter((p) => p.type === 'densebattery').length;
  state.dense = Math.floor(0.6 * dense);
  state.denseHard = Math.floor(0.4 * dense);
  state.denseBase = [state.dense, state.denseHard];
  state.shed = {};
  state.shedding = false;
  state.shedSince = -1;
  state.bridge = {};
  state.roofUp = roofUp();
  loadoutSetup(true);
  log(`mini shape done in ${(time - state.mini.at).toFixed(0)} s: ${parts.length} parts, mass ${self.mass.toFixed(0)}, lift ${(liftKg() / self.mass).toFixed(2)} of its weight`);
}

/** How far its roof is over its core, in cells. */
function roofUp() {
  let top = -Infinity;
  for (const p of parts) for (const c of cellsOfPart(p)) if (c.x === state.c.x && c.y > top) top = c.y;
  return top - state.c.y;
}

function tick() {
  // The first ticks' radar picture, before the jammer pods are lit (see see()): it looks every tick until then.
  if (frame < 3) {
    see();
    return;
  }
  const now = Math.round(time * 60);
  // Three things on ticks of their own, as each takes up to 4 scans and 16 orders: the look (`think`), the loadout
  // (nanotech), and the guard (see guard) every `guardEvery` ticks while it has weapons on and the enemy is near. The
  // first look on a tick of its own draw (`random` is seeded per robot): two of it spawned together looked on the same
  // tick and doubled the cost of that tick. Its loadout half a look on.
  if (!state.started) {
    state.started = true;
    state.thinkAt = now + Math.floor(random() * every);
    state.loadAt = state.thinkAt + Math.max(1, Math.floor(every / 2));
    state.guardAt = now;
  }
  if (repairOn < 1) {
    sleep(every - 1);
    return;
  }
  // Jobs running (what it just ordered, or a heal): it looks again as soon as they land. It looked twice a second when
  // jobs waited for slots and landed on the half second; with neither, a sale, a build and the next ring each waited
  // up to half a second, and it grew back a ring a beat.
  const next = () => ((jobs()?.jobs.length ?? 0) > 0 ? busyEvery : every);
  if (state.guardOn && now >= state.guardAt) {
    guard();
    state.guardAt = now + guardEvery;
  } else if (now >= state.thinkAt && state.thinkAt <= state.loadAt) {
    think();
    state.thinkAt = now + next();
  } else if (now >= state.loadAt) {
    if (state.mini && !state.mini.done) transform();
    else loadout();
    state.loadAt = now + next();
  }
  let at = Math.min(state.thinkAt, state.loadAt);
  if (state.guardOn) at = Math.min(at, Math.max(state.guardAt, now + 1));
  sleep(Math.max(0, at - now - 1));
}
