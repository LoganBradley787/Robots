// Repair of titan-bastion-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot fights on whatever is left. Param `repair` 0 turns it all off.
//
// Jobs are near instant and any number run at once, each landing the tick it is done (2026-11-18), so the waiting is all
// in how often it looks: while it has jobs under way it looks every `fast` ticks (a well fills a ring at a time, as a new
// part must touch one that has landed); quiet, it wakes every `idle` ticks and looks only if it lost a part, or every
// `every` ticks to heal. Until 2026-11-18 it looked twice a second (four times dug into), to the engine's old half
// second beat, and a well ten rows deep took ten looks to fill.
//
// A fortress that never moves: a 141 by 9 slab of plates, the core one row under its top, a tower of plates over the
// core, 20 dart bays on the wings, two pod bays that keep a jammer's bubble over the core, six lasers on the tower and
// four radars on the end masts. Every enemy dart flies at the core, so they all dig on one spot: what ends it is a well
// down to the core, most often on the slant from the enemy's side (seed 1, against Bastion-r: the tower's enemy half
// gone from its top down to the core). While its pods hide it, the enemy sends its darts round the core's last place,
// 60 m to either side as often as at it: those come down on its wing ends, on the bays and the radar masts there.
// Against its twin what decides it is the lasers: with them gone, nothing stops the darts, and the bays, the radars and
// then the core go within two minutes. A laser dies to a dart that bursts a metre or two from it, whatever its health.
//
// What it makes, most wanted first:
// 1. The keep: anything lost within `keepR` of the core goes back at once, the nearest first (the bottom of the well),
//    under fire or not, and its plates healed to full: a plate comes back at 1 percent, and one at 1 percent dies to the
//    splash of any dart that lands near it.
// 2. The pod bays and the way to them: hidden, two darts in three miss the core.
// 3. The lasers, healed while they stand, and the plates their rotators stand on (one gone, the laser falls off).
//    Never made again: the pilot keeps the laser it found at setup and aims by what that one reads, so one made again
//    turns to the end of its rotator's swing and stays there.
// 4. The dart bays (Logan: "bastion probably just cares about keeping the fab bays up"): standing ones healed once their
//    region is calm (healed under fire, they died again: 485 of its first 900 juice went to bays in the wings the
//    enemy's darts sweep); lost ones made again, and the way to one that hangs in the air, with what is over half the
//    float. All of it within `bayBudget` a minute (`bayRoom`).
// 5. The eyes: radars and the masts they stand on, sold for while it has one or none and lasers left. The lasers aim at
//    what the radars see: blind, they stand still.
// 6. Power: a lost reactor and the way to it, sold for while fewer than `minPower` stand.
// 7. With what is over half the float: the cover over the keep out to `coverR`, worn plates there healed, reactors and
//    anchors.
// What it cannot pay for it sells for (and for a `float` in the tank ahead of need, 0 unless asked: see the param):
// plates that guard nothing first (the tops of the wing pillars over the bays), then wing
// batteries down to `minDense` (its energy stayed full all fight), then the reactors past `chestReactors` furthest out
// (it drew 4.5 kW of their 9.6, and the furthest stand where the enemy's darts sweep), then the wing slab under the bays
// as a sieve (holes that never join into a cut), then the wing's plates out past `coverR`. For the keep, the pods, a
// laser, the last radar or power, it goes on to its reactors down to `minReactors` and then anything far from the core.
// Never what `spare` says would cut it in two.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 30, { min: 1, max: 30 }); // ticks between looks when nothing happens, to heal
const fast = param('fast', 3, { min: 1, max: 30 }); // ticks between looks while it has jobs under way
const idle = param('idle', 6, { min: 1, max: 30 }); // ticks between wakes when quiet: it looks if it lost a part
const keepR = param('keepR', 10, { min: 1, max: 40 }); // cells round the core that make the keep
const coverR = param('coverR', 22, { min: 1, max: 60 }); // cells round the core whose lost plates it makes with what is over half the float
const quiet = param('quiet', 4, { min: 0, max: 30 }); // s since a region lost a part before it counts as calm
const region = param('region', 8, { min: 1, max: 60 }); // cells to a side of a region
const bayQuiet = param('bayQuiet', 6, { min: 0, max: 60 }); // s a bay's region must be calm before it is made again or healed
// Juice it keeps in the tank ahead of need, sold for while it has jobs to spare. 0: a float of 200, paid with its pillar
// tops and batteries in the first minutes, cost it its offense: in the right seat it took 889 to 1095 s to kill Bastion-r
// where Bastion-r takes 340 to 530, and with 0 it killed it at 339.72 s on seed 3, the same tick as Bastion-r does.
const float = param('float', 0, { min: 0, max: 1000 });
const plateAt = param('plateAt', 0.9, { min: 0, max: 1 }); // share of health under which a plate round the core is healed
const minDense = param('minDense', 60, { min: 0, max: 400 }); // dense batteries it keeps (it has 182)
const chestReactors = param('chestReactors', 6, { min: 0, max: 8 }); // reactors it keeps when it sells for the float
const minReactors = param('minReactors', 4, { min: 0, max: 8 }); // reactors it keeps when it sells its last
const minPower = param('minPower', 3, { min: 0, max: 8 }); // reactors under which a lost one is sold for
const keepRing = param('keepRing', 3, { min: 0, max: 20 }); // cells round the core it never sells, even last
const routeMax = param('routeMax', 60, { min: 0, max: 500 }); // juice it pays on a way to a bay or a radar
const bayBudget = param('bayBudget', 120, { min: 0, max: 2000 }); // juice a minute it spends on dart bays, made and healed: a bay is 50.5 to make and 49.5 to heal (at 50 it never made one)
const heldFor = param('heldFor', 10, { min: 0, max: 120 }); // s it does not offer again what `spare` turned down
const needMax = param('needMax', 250, { min: 10, max: 2000 }); // juice of wants it sells for in one look

// A part's cell, read off its id once.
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
const isPod = (p) => p.type === 'fabbay' && p.tags.length > 0 && (p.tags[0] === 'jl' || p.tags[0] === 'jr');
const isDartBay = (p) => p.type === 'fabbay' && !isPod(p);
// What a part sells for at full health, and what making one costs (`own` and `lost` have the real figures).
const WORTH = { armorplate: 5, densebattery: 3, fabbay: 100, reactor: 150, radar: 5, laser: 20, grapple: 1, rotator: 1.5 };
const worth = (type) => WORTH[type] ?? 1;
const createOf = (type) => worth(type) * 0.505;

// Worked out once at setup, from the robot as it was built: a look reads lists, it does not sort the robot.
let BP = new Map(); // every part it had: id to { id, type, x, y, pod }
let PLATES = new Map(); // its plates and batteries by cell, for the way to a bay or a radar
let KIT = []; // its pod bays, dart bays and radars
let SEATS = []; // the plates the lasers' rotators stand on
let LOOSE = []; // plates on the wing pillars over the bays: they guard nothing
let DENSE = []; // wing batteries, the furthest from the core first
let CHEST = []; // reactors, the furthest from the core first
let SLAB = []; // wing slab plates under the bays, the furthest first
let LAST = []; // everything it would sell last, in order

function setup() {
  const core = parts.find((p) => p.type === 'core');
  state.core = core.id;
  state.c = cellOf(core.id);
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.heat = {}; // region: when it last lost a part there
  state.walk = null; // what stood at the last look (`standing`)
  state.blocked = {}; // part: when it last could not be made there
  state.held = {}; // part: when `spare` last turned it down (it holds something else on)
  state.bayJuice = []; // { t, juice }: what went to dart bays, for `bayBudget`
  state.fresh = {}; // what it made, until it is healed to full
  state.healing = {}; // part: { pay, s } of a heal under way, which pays as it goes
  state.spent = {}; // juice spent by what for, for its log
  state.tellAt = 0;
  state.last = '';
  state.lookAt = -1000; // frame of the last look
  state.n = parts.length; // parts it had then
  state.busy = false; // it had jobs under way after the last look
  const c = state.c;
  // What it lost before this script ran too (none at a spawn): the script swapped in mid fight.
  const all = parts.map((p) => ({ id: p.id, type: p.type, tags: p.tags })).concat((lost() ?? []).map((p) => ({ id: p.id, type: p.type, tags: p.tags })));
  BP = new Map();
  PLATES = new Map();
  for (const p of all) {
    const q = cellOf(p.id);
    BP.set(p.id, { id: p.id, type: p.type, x: q.x, y: q.y, pod: isPod(p) });
    if (p.type === 'armorplate' || p.type === 'densebattery') PLATES.set(key(q.x, q.y), p.id);
    idRecord(p.id);
  }
  // The tower: the columns that have a plate 13 rows over the core.
  let t0 = Infinity;
  let t1 = -Infinity;
  let bayTop = -Infinity;
  let floor = Infinity;
  const radarX = new Set();
  for (const p of all) {
    const q = cellOf(p.id);
    if (p.type === 'armorplate' && q.y === c.y + 13) {
      t0 = Math.min(t0, q.x);
      t1 = Math.max(t1, q.x);
    }
    // Dart bays stand on the slab's top row; their hollow is 6 rows tall.
    if (isDartBay(p)) {
      bayTop = Math.max(bayTop, q.y + 5);
      floor = Math.min(floor, q.y - 1);
    }
    if (p.type === 'radar') radarX.add(q.x);
  }
  KIT = all.filter((p) => p.type === 'fabbay' || p.type === 'radar' || p.type === 'reactor').map((p) => p.id);
  SEATS = [];
  for (const p of all) {
    if (p.type !== 'rotator') continue;
    const q = cellOf(p.id);
    const id = PLATES.get(key(q.x, q.y - 1));
    if (id !== undefined) SEATS.push(id);
  }
  const far = (p) => fromCore(cellOf(p.id).x, cellOf(p.id).y);
  const wing = (q) => q.x < t0 || q.x > t1;
  // Each list sorted on numbers read once a part (`f` its cells from the core, `y` its row, `r` its rank), not once a
  // comparison: the same comparisons, so the same order, in a fraction of setup's time (the busiest call it made).
  const keyed = (list, rank) => list.map((p) => ({ id: p.id, f: far(p), y: cellOf(p.id).y, r: rank ? rank[p.type] : 0 }));
  LOOSE = keyed(all.filter((p) => p.type === 'armorplate' && wing(cellOf(p.id)) && cellOf(p.id).y > bayTop && !radarX.has(cellOf(p.id).x)))
    .sort((a, b) => b.y - a.y || b.f - a.f)
    .map((s) => s.id);
  DENSE = keyed(all.filter((p) => p.type === 'densebattery' && far(p) > keepR)).sort((a, b) => b.f - a.f).map((s) => s.id);
  CHEST = keyed(all.filter((p) => p.type === 'reactor')).sort((a, b) => b.f - a.f).map((s) => s.id);
  SLAB = keyed(all.filter((p) => p.type === 'armorplate' && wing(cellOf(p.id)) && cellOf(p.id).y < floor && cellOf(p.id).y > 0 && far(p) > keepR))
    .sort((a, b) => b.f - a.f || b.y - a.y)
    .map((s) => s.id);
  const rank = { armorplate: 0, densebattery: 1, grapple: 1, fabbay: 2 };
  LAST = keyed(all.filter((p) => rank[p.type] !== undefined && !isPod(p) && far(p) > keepRing), rank)
    .sort((a, b) => a.r - b.r || b.f - a.f)
    .map((s) => s.id);
}

const fromCore = (x, y) => Math.max(Math.abs(x - state.c.x), Math.abs(y - state.c.y));
const regionOf = (x, y) => Math.floor(x / region) * 4096 + Math.floor(y / region);
const calmFor = (x, y, s) => time - (state.heat[regionOf(x, y)] ?? -1000) > s;
const calm = (x, y) => calmFor(x, y, quiet);

/**
 * Juice it may still spend on dart bays this minute. Unbudgeted, seed 1 in the left seat spent 4000 by 1080 s keeping
 * all 22 standing (2700 of it healing them, 1300 making them again), its plates went from 1951 to 721 to pay for it,
 * and the twin whose lasers stopped those darts lost 60 parts. A bay pays when the enemy's lasers are down, not before.
 */
function bayRoom() {
  while (state.bayJuice.length > 0 && time - state.bayJuice[0].t > 60) state.bayJuice.shift();
  let spent = 0;
  for (const e of state.bayJuice) spent += e.juice;
  return bayBudget - spent;
}

function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

/**
 * The lost parts to make to reach a lost bay, radar or reactor from the living robot, nearest the robot first, as ids,
 * or null: through lost plates and batteries to one the robot touches now (`rim`, from `lost`). A bay stands on the three
 * cells under it; a radar on any side; a reactor, 3 by 3 from its own cell, on the row under it or a column beside it.
 */
function route(b, rim) {
  if (rim.has(b.id)) return [b.id];
  let start;
  if (b.type === 'fabbay') start = [[b.x - 1, b.y - 1], [b.x, b.y - 1], [b.x + 1, b.y - 1]];
  else if (b.type === 'reactor') {
    start = [];
    for (let k = 0; k < 3; k++) start.push([b.x + k, b.y - 1], [b.x - 1, b.y + k], [b.x + 3, b.y + k]);
  } else start = SIDES.map(([dx, dy]) => [b.x + dx, b.y + dy]);
  // On the records (`IDS`): standing is `on` this walk, in `rim` is `rim` this look, reached is `seen` this search,
  // and `prev` the one it was reached from. A map, a closure and a cell's key a step, it was a third of a look.
  const search = ++SEARCH;
  const queue = [];
  for (const [x, y] of start) {
    const id = PLATES.get(key(x, y));
    if (id === undefined) continue;
    const r = IDS.get(id);
    if (r.on === WALK || r.seen === search) continue;
    r.seen = search;
    r.prev = null;
    queue.push(r);
  }
  for (let i = 0; i < queue.length && i < 300; i++) {
    const r = queue[i];
    if (r.rim === RIM) {
      const path = [];
      for (let q = r; q !== null; q = q.prev) path.push(q.id);
      path.push(b.id);
      return path;
    }
    for (const n of besideOf(r)) {
      if (n.on === WALK || n.seen === search) continue;
      n.seen = search;
      n.prev = r;
      queue.push(n);
    }
  }
  return null;
}

/** The records of the plates and batteries beside a plate or battery's cell (`PLATES`), in `SIDES` order. */
function besideOf(r) {
  if (r.beside === null) {
    r.beside = [];
    const q = BP.get(r.id);
    for (const [dx, dy] of SIDES) {
      const id = PLATES.get(key(q.x + dx, q.y + dy));
      if (id !== undefined) r.beside.push(IDS.get(id));
    }
  }
  return r.beside;
}

/** What the look wants made, most wanted first: `{ id, cost, why, hard }`. `rim`: the lost parts it touches, by id. */
function wants(rim, live, eyes, power, lasers) {
  const list = [];
  const open = new Set();
  const add = (id, why, hard, bay) => {
    if (open.has(id) || time - (state.blocked[id] ?? -1000) < 10) return;
    const p = rim.get(id);
    if (!p) return;
    open.add(id);
    list.push({ id, cost: p.create, why, hard, bay: bay === true });
  };
  const reach = [...rim.values()];
  const near = (p) => fromCore(p.x, p.y);
  // 1: the keep, the nearest first: the bottom of the well.
  for (const p of reach.filter((q) => near(q) <= keepR && q.type !== 'reactor').sort((a, b) => near(a) - near(b) || a.create - b.create)) add(p.id, 'keep', true);
  // 2 to 5: pod bays, dart bays in calm regions (the nearest the core first, one way a look), radars. A lost dart bay is
  // made with what is over half the float, never sold for: seed 1 in the left seat, 2250 juice went to making and
  // healing bays in its first 600 s and 381 to the keep, the bays did nothing to a twin whose lasers stood, and it lost
  // its core at 602 s. A standing bay is still healed and sold for (`think`): a bay kept is cheaper than one made.
  const kit = KIT.map((id) => BP.get(id)).filter((b) => !live.has(b.id) && !state.sold[b.id]);
  for (const b of kit.filter((q) => q.pod)) {
    const path = route(b, rim);
    if (path) add(path[0], path.length > 1 ? 'way to pods' : 'pods', true);
  }
  let ways = 0;
  for (const b of kit.filter((q) => q.type === 'fabbay' && !q.pod && calmFor(q.x, q.y, bayQuiet)).sort((a, b) => near(a) - near(b))) {
    const path = route(b, rim);
    if (!path) continue;
    if (path.length > 1) {
      if ((path.length - 1) * createOf('armorplate') > routeMax || ways > 0) continue;
      ways++;
    }
    add(path[0], path.length > 1 ? 'way to bay' : 'bay', false, true);
  }
  // A radar is sold for only while it has one or none and lasers left to aim with what it sees (the pilot remembers a
  // hidden enemy that never moves without them), and its way is held to `routeMax` like a bay's: stripped and shot down
  // to no lasers, it spent 450 juice in two minutes on masts at its wing ends that the enemy's sweep kept knocking down,
  // and lost its core with nothing to fill its well.
  for (const b of kit.filter((q) => q.type === 'radar')) {
    const path = route(b, rim);
    if (!path || (path.length - 1) * createOf('armorplate') > routeMax) continue;
    add(path[0], path.length > 1 ? 'way to radar' : 'radar', eyes <= 1 && lasers > 0);
  }
  // Power: with fewer than `minPower` reactors a lost one is sold for, the nearest the core first. Stripped of the
  // batteries round them by hand, all eight fell off with their bottom row, and it sat with 27 in the tank and nothing
  // to build darts, pods or beams with.
  for (const b of kit.filter((q) => q.type === 'reactor' && (power < minPower || calm(q.x, q.y))).sort((a, b) => near(a) - near(b))) {
    const path = route(b, rim);
    if (path) add(path[0], path.length > 1 ? 'way to reactor' : 'reactor', power < minPower);
  }
  // 6: the cover out to `coverR` in calm regions, then the rest. Not lasers (see the top).
  for (const p of reach.filter((q) => q.type === 'armorplate' && near(q) <= coverR && calm(q.x, q.y)).sort((a, b) => near(a) - near(b))) add(p.id, 'cover', false);
  for (const p of reach.filter((q) => q.type === 'grapple' && calm(q.x, q.y))) add(p.id, p.type, false);
  return list;
}

/**
 * What it gives up for `short` juice, best first, at most `most` of them, for `think` to pick from (`spare` keeps what
 * would cut it in two). `hard`: for the keep, the pods, a bay, a laser or the last radar, it goes further down the list.
 */
function offers(short, hard, busy, live, at, most) {
  const out = [];
  const offered = new Set(); // the ids in `out`
  let got = 0;
  const ok = (id) => live.has(id) && !busy.has(id) && !state.sold[id] && !(time - (state.held[id] ?? -1000) < heldFor);
  const take = (id, gives) => {
    out.push({ id, gives });
    offered.add(id);
    got += gives;
  };
  for (const id of LOOSE) {
    if (out.length >= most) return out;
    if (ok(id)) take(id, 5);
  }
  let dense = -minDense;
  for (const id of DENSE) if (ok(id)) dense++;
  for (const id of DENSE) {
    if (out.length >= most || dense <= 0) break;
    if (!ok(id)) continue;
    take(id, 3);
    dense--;
  }
  let reactors = 0;
  for (const id of CHEST) if (live.has(id) && !state.sold[id]) reactors++;
  for (const id of CHEST) {
    if (out.length >= most || reactors <= chestReactors) break;
    if (!ok(id)) continue;
    take(id, 150);
    reactors--;
  }
  // The wing slab as a sieve: a plate goes only with three sides or more filled, and only if each of its neighbors keeps
  // two sides or more.
  const sides = (x, y) => SIDES.reduce((n, [dx, dy]) => n + (at.has(key(x + dx, y + dy)) ? 1 : 0), 0);
  for (const id of SLAB) {
    if (out.length >= most) return out;
    if (!ok(id)) continue;
    const c = cellOf(id);
    if (sides(c.x, c.y) < 3) continue;
    if (SIDES.some(([dx, dy]) => at.has(key(c.x + dx, c.y + dy)) && sides(c.x + dx, c.y + dy) - 1 < 2)) continue;
    take(id, 5);
    at.delete(key(c.x, c.y));
  }
  if (!hard) {
    // For the float, last, the wing's plates out past `coverR`, the furthest first: a plate at the wing's end guards
    // nothing a bay made with it does not do better. With nothing easier left it kept 27 in the tank and made nothing
    // that was not the keep's.
    for (const id of LAST) {
      if (out.length >= most) break;
      const b = BP.get(id);
      if (b.type !== 'armorplate' || fromCore(b.x, b.y) <= coverR) break;
      if (ok(id) && !offered.has(id)) take(id, 5);
    }
    return out;
  }
  if (got >= short) return out;
  // Last: its reactors past `minReactors`, the furthest first: 150 in one order, where a plate is 5, and orders are what
  // runs out (16 a look, and each plate in the well takes a sale, a build and a heal). Then plates, batteries and bays,
  // the furthest from the core first. Its core with nothing over it is a core lost to the next dart.
  for (const id of CHEST) {
    if (out.length >= most || reactors <= minReactors) break;
    if (!ok(id) || offered.has(id)) continue;
    take(id, 150);
    reactors--;
  }
  for (const id of LAST) {
    if (out.length >= most) break;
    if (ok(id) && !offered.has(id)) take(id, worth(BP.get(id).type) * 0.5);
  }
  return out;
}

// What stands, kept from look to look instead of a set of ids and one of cells made each look (a walk over 2200 parts
// that was a quarter of a look): a record per part id, found by the part's object (a part keeps its object while it is
// unchanged), and one per cell, each with `on`, the walk it last stood at.
// `route` searches on the same records: every part it had has one from setup.
const OBJS = new Map(); // part object: its id's record
const IDS = new Map(); // id: { id, on, cell, rim, seen, prev, beside }
const FILLED = new Map(); // cell: { on }, for the parts whose own cell it is
let WALK = 0;
let RIM = 0; // looks, for `rim` on the records
let SEARCH = 0; // `route` searches, for `seen`
function idRecord(id) {
  let r = IDS.get(id);
  if (r === undefined) {
    const c = cellOf(id);
    const k = key(c.x, c.y);
    let cell = FILLED.get(k);
    if (cell === undefined) {
      cell = { on: -1 };
      FILLED.set(k, cell);
    }
    r = { id, on: -1, cell, rim: -1, seen: -1, prev: null, beside: null };
    IDS.set(id, r);
  }
  return r;
}
function recordOf(p) {
  const r = idRecord(p.id);
  OBJS.set(p, r);
  return r;
}

/**
 * What stands now: `{ parts, recs, eyes, power, lasers, corePart, pods }`, the records in parts order. Walked again only
 * when parts is not the very list of the last walk, part for part: a look with nothing lost or landed reads the last.
 */
function standing() {
  const last = state.walk;
  if (last) {
    let same = last.parts.length === parts.length;
    for (let i = 0; same && i < parts.length; i++) if (parts[i] !== last.parts[i]) same = false;
    if (same) return last;
  }
  WALK++;
  const recs = [];
  let eyes = 0;
  let power = 0;
  let lasers = 0;
  let corePart = null;
  const pods = new Set();
  for (const p of parts) {
    let r = OBJS.get(p);
    if (r === undefined) r = recordOf(p);
    r.on = WALK;
    r.cell.on = WALK;
    recs.push(r);
    if (p.type === 'radar') eyes++;
    else if (p.type === 'reactor') power++;
    else if (p.type === 'laser') lasers++;
    else if (p.type === 'core' && p.id === state.core) corePart = p;
    else if (isPod(p)) pods.add(p.id);
  }
  return { parts, recs, eyes, power, lasers, corePart, pods };
}

function think() {
  // What stands now, and what went since the last look that it did not sell: fire, by region.
  const last = state.walk;
  const now = standing();
  const { eyes, power, lasers, corePart, pods } = now;
  // The ids standing (`live.has`) and the cells they fill (`at`), less what a sale this look takes out of `at`.
  const live = { has: (id) => IDS.get(id)?.on === WALK };
  const cut = new Set();
  const at = {
    has: (k) => FILLED.get(k)?.on === WALK && !cut.has(k),
    delete: (k) => cut.add(k),
  };
  if (last && now !== last) {
    for (const r of last.recs) {
      if (r.on === WALK || state.sold[r.id]) continue;
      const b = BP.get(r.id);
      if (b) state.heat[regionOf(b.x, b.y)] = time;
    }
  }
  state.walk = now;
  // Only the lost parts it touches: the whole list, a thousand parts deep in a long fight, was most of a look's time.
  const rim = new Map();
  RIM++;
  for (const p of lost({ touching: true }) ?? []) {
    if (state.sold[p.id]) continue;
    rim.set(p.id, p);
    const r = IDS.get(p.id);
    if (r !== undefined) r.rim = RIM;
  }
  const work = jobs();
  let money = tank();
  // A heal pays from the tank as it goes and stops when the tank is empty, so what the heals under way have still to pay
  // is not money: spent again on a build, it left them half done, to be ordered again a look later.
  const healing = {};
  for (const j of work.jobs) {
    if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
    else if (j.kind === 'heal' && state.healing[j.part]) {
      const h = state.healing[j.part];
      money -= h.s > 0 ? h.pay * Math.min(1, j.left / h.s) : 0;
      healing[j.part] = h;
    }
  }
  state.healing = healing;
  const busy = new Set(work.jobs.map((j) => j.part));
  // What is being scrapped counts as gone for the sieve: looking every few ticks, it would cut next to a hole still on
  // its way out.
  for (const j of work.jobs) {
    if (j.kind !== 'scrap') continue;
    const c = cellOf(j.part);
    at.delete(key(c.x, c.y));
  }
  // The orders it has left this tick (16), refused ones counted too.
  let free = work.free;
  const wish = wants(rim, live, eyes, power, lasers).filter((w) => !busy.has(w.id));
  const made = {};
  let need = 0;
  let hard = false;
  let why = '';
  // Juice it may still put into dart bays this minute, less what this look sold for: it sold 250 for five bays when
  // `bayBudget` let it make two, and held 100 to 180 idle in the tank for minutes (2026-11-18).
  let bayLeft = bayRoom();
  const make = (list) => {
    for (const w of list) {
      if (w.bay && bayLeft < w.cost) continue;
      if (free > 0 && money >= w.cost) {
        const done = build(w.id);
        free--;
        if (done.ok) {
          if (w.bay) {
            state.bayJuice.push({ t: time, juice: w.cost });
            bayLeft -= w.cost;
          }
          state.fresh[w.id] = true;
          state.spent[w.why] = (state.spent[w.why] ?? 0) + w.cost;
          money -= w.cost;
          made[w.why] = (made[w.why] ?? 0) + 1;
        } else if (done.why === 'too many orders this tick') {
          free = 0;
          return;
        }
        else if (done.why !== 'busy' && done.why !== 'tank short') state.blocked[w.id] = time;
        continue;
      }
      if (money < w.cost) {
        if (w.bay) bayLeft -= w.cost;
        need += w.cost;
        hard = hard || w.hard;
        if (why === '') why = w.why;
        if (need > needMax) return;
      }
    }
  };
  make(wish.filter((w) => w.hard));
  // Heals. Two scans: what it made and its kit in one, the plates round the core in the other (`lost`, these two and
  // `spare` are the four a tick allows).
  const heals = [];
  const fresh = Object.keys(state.fresh).slice(0, 64 - 4 - SEATS.length);
  const kit = own({ of: fresh.concat(SEATS, ['fabbay', 'laser', 'rotator', 'radar']) }) ?? [];
  const alive = new Set(kit.map((q) => q.id));
  for (const id of fresh) if (!alive.has(id) && !busy.has(id)) delete state.fresh[id];
  const listed = new Set();
  for (const q of kit) {
    if (q.health >= q.maxHealth) delete state.fresh[q.id];
    else {
      heals.push(q);
      listed.add(q.id);
    }
  }
  // The plates round a point 8 m over the core: the keep and the tower's lower half, where a well is dug.
  const round = corePart && money > 1 ? own({ of: 'armorplate', near: { x: corePart.pos.x, y: corePart.pos.y + 8 }, most: 250 }) ?? [] : [];
  for (const q of round) if (q.health < plateAt * q.maxHealth && !listed.has(q.id)) heals.push(q);
  const seats = new Set(SEATS);
  const rankHeal = (q) => {
    const c = cellOf(q.id);
    if (pods.has(q.id)) return 0;
    if (q.type === 'armorplate' && fromCore(c.x, c.y) <= keepR) return 1 + fromCore(c.x, c.y) / 100;
    if (q.type === 'laser' || q.type === 'rotator' || seats.has(q.id)) return 2;
    if (q.type === 'fabbay') return calmFor(c.x, c.y, bayQuiet) ? 3 : 9;
    if (q.type === 'radar' && eyes <= 1 && lasers > 0) return 4;
    if (q.type === 'radar' || (q.type === 'armorplate' && fromCore(c.x, c.y) <= coverR) || state.fresh[q.id]) return 5;
    return 9;
  };
  for (const q of heals) q.rank = rankHeal(q);
  heals.sort((a, b) => a.rank - b.rank || a.health / a.maxHealth - b.health / b.maxHealth);
  let healed = 0;
  for (const q of heals) {
    // A heal of under 0.05 is never ordered (`pay` below), so it is not sold for either: it sold a plate a look for one,
    // a dozen in a row (2026-11-18). Nor a part in use (`busy`: a laser firing, within the last second): heal() refuses
    // it, and it stays on `fresh` for a look it is not.
    if (free <= 0 || busy.has(q.id) || q.busy > 0 || q.rank >= 9 || q.heal < 0.05) continue;
    const urgent = q.rank < 5;
    const dartBay = q.type === 'fabbay' && !pods.has(q.id);
    let pay = Math.min(q.heal, urgent ? money : money - float / 2);
    if (dartBay) {
      pay = Math.min(pay, bayLeft);
      if (pay < 0.05) continue;
    }
    if (pay < 0.05) {
      if (urgent && need <= needMax) {
        need += q.heal;
        hard = true;
        if (why === '') why = 'healing';
      }
      continue;
    }
    const share = q.health / q.maxHealth;
    const done = heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6));
    free--;
    if (done.ok) {
      if (dartBay) {
        state.bayJuice.push({ t: time, juice: pay });
        bayLeft -= pay;
      }
      state.healing[q.id] = { pay, s: done.seconds };
      const what = pods.has(q.id) ? 'heal pods' : 'heal ' + q.type;
      state.spent[what] = (state.spent[what] ?? 0) + pay;
      money -= pay;
      healed++;
      busy.add(q.id);
    } else if (done.why === 'too many orders this tick') {
      free = 0;
      break;
    }
  }
  if (healed > 0) made.healed = healed;
  if (money > float / 2) make(wish.filter((w) => !w.hard));
  const short = need + float - money;
  if (short > 0 && free > 0) {
    // `spare` walks the whole robot for every part it is asked about: asked about 200 a look, it was a third of a look's
    // 100 ms. It is asked about three for each job free, enough for what it turns down.
    const offer = offers(short, hard, busy, live, at, Math.min(200, 3 * free + 6));
    const asked = spare(offer.map((s) => s.id));
    const may = new Set(asked ?? []);
    // What it turned down is not offered again for `heldFor` s, so the next look reaches further down the list: cut to
    // chains of plates, every one of the 57 it offered held something else on, and it offered the same 57 for three
    // minutes with its pods unmade.
    if (asked) for (const s of offer) if (!may.has(s.id)) state.held[s.id] = time;
    let got = 0;
    let n = 0;
    for (const s of offer) {
      if (free <= 0 || got >= short) break;
      if (!may.has(s.id)) continue;
      const done = scrap(s.id);
      free--;
      if (done.ok) {
        state.sold[s.id] = true;
        state.due[s.id] = s.gives;
        got += s.gives;
        n++;
      } else {
        // `spare` said the list holds together sold whole and in order: with one refused (cut off by a sale under way,
        // or it would cut off a job), what comes after it may strand a part that hung on through it (2026-11-18,
        // titan-morph's dense batteries). The next look asks `spare` again.
        if (done.why === 'too many orders this tick') free = 0;
        break;
      }
    }
    if (n > 0) say(`sell ${n} for ${why || 'the float'}: need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
  }
  if (time >= state.tellAt) {
    state.tellAt = time + 60;
    log(`spent: ${Object.keys(state.spent).map((k) => `${k} ${state.spent[k].toFixed(0)}`).join(', ')}`);
  }
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '') say(`made ${list}: tank ${money.toFixed(1)}, ${rim.size} lost at its edge, ${eyes} radars`);
  // Busy: jobs under way (what it made lands in a few ticks, and the next ring can go on), or it ran out of orders with
  // wants left.
  state.busy = free <= 0 || (jobs()?.jobs.length ?? 0) > 0;
}

function tick() {
  if (repairOn < 1) {
    sleep(30);
    return;
  }
  // Quiet, a wake costs a look only if it lost a part (or `every` ticks have gone, for heals).
  if (state.busy || parts.length !== state.n || frame - state.lookAt >= every) {
    state.lookAt = frame;
    think();
    state.n = parts.length;
  }
  sleep((state.busy ? fast : idle) - 1);
}
