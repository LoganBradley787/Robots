// Repair of titan-woodpecker-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the brain fights on whatever is left (it reads its bays, flares and
// anchors by tag every tick, so a bay made again builds and lets go like the first). Param `repair` 0 turns it all off.
//
// Jobs are near instant and any number run at once, each landing the tick it is done (2026-11-18), so the waiting is all
// in how often it looks: while it has jobs under way it looks every `fast` ticks (the keep and the deck grow a ring at a
// time, as a new part must touch one that has landed); quiet, it wakes every `idle` ticks and looks only if it lost a
// part, or every `every` ticks to heal. Until 2026-11-18 it looked twice a second (every 8 ticks under fire), to the
// engine's old half second beat, so a well in the keep five rows deep took five looks to fill.
//
// A roped base 181 cells long and three rows thick (plates on the ground, batteries and small reactors, frames on top;
// at each of its 20 anchors the grapple in the floor, three plates over and beside it, and two batteries in the roof),
// a keep of 241 plates 19 wide and 13 tall over the core, which sits on the ground in the bottom row with the radar and
// the radio beside it. The rack's darts and burners go in the first 20 s; then what fights is twelve bays at the two
// ends (six of darts, six of burners) and the reactors that feed them.
// How Woodpecker-r dies against itself (seeds 1 to 5, its core gone at 47 to 195 s): not by the darts' well (seed 1:
// its keep at 95 percent when the core went), but by its wings and by beams.
// - The wings (until 2026-11): under each of its 20 anchors the bottom row had a gap (the hook cast down through it)
//   and the anchor holds on by its top face only, so every 8 cells a wing hung by one frame of the deck (60 health). A
//   dart that landed on the deck cut a wing off with its bays, reactors and batteries (seed 1: 208 parts at 24.9 s).
//   Now the grapple is in the floor and the battery row over and beside it is plates, under the deck: a dart right
//   over it does about 125 of their 250, so a wing hangs by plates all along.
// - Beams: the enemy's burners burn along the thinnest line to the core, low along the bottom rows: six plates, two
//   batteries and the radio on its right (seed 1, 187 to 195 s: one burner). A plate takes a quarter of a beam (150 a
//   second, 1.7 s for a whole one), and healing it costs a hundredth of a juice a point: a plate kept healed under a
//   beam costs 1.5 juice a second and never goes. Batteries, the radio and the core take a beam in full and go before a
//   look can see them, so they live as long as the plates in front of them.
// - A cut wing is debris: once it has lain still 10 s it is swept away and its cells are free to build in again.
//
// What it makes, most wanted first:
// 1. Its plates under fire: every plate of the keep and of the floor within `linkR` cells of it that has lost health is
//    healed to full, the most hurt first; the core, the radar and the radio first of all.
// 2. The keep: anything lost within it goes back, the nearest the core first (the bottom of a well), once its cell has
//    lost nothing for `hot` s: a part made under a beam comes out at 1 percent and dies on the tick it lands.
// The rest only with what is over the `float`, and never sold for past what guards nothing:
// 3. Lost bays it touches, then the deck out to the furthest lost bay a frame at a time (0.5 to make, where a plate is
//    2.5; beside an anchor the deck is two batteries): a cut wing grows back to its bays, within `bayBudget` a minute. Bays are not healed: a beam burns one in a
//    quarter of a second whatever its health, and the darts come down on the keep, not the wings.
// 4. Small reactors while the pool is under `lowPower`, then the link's plates and frames, then anchors.
// What it sells, a job each, never what `spare` says would cut it in two, by how badly it needs it:
// - For the float: grips that hold nothing (the rack's darts and burners gone, flares let go), the bottom plates past
//   `farR` cells from the core, and while the pool is full (its reactors make more than its bays draw) or nearly empty,
//   batteries down to `minDense` and reactors past what its bays draw.
// - For the keep: also the deck's frames and the bottom plates out of the link, and batteries down to `minDense`
//   whatever their charge.
// - For a keep plate under a beam (it lost health two looks running), and for what is within `critR` of the core and
//   lost or nearly gone (the next part to go there may be the core): reactors its bays do not draw on, the keep's top
//   `roofRows` rows (13 plates over the core, 6 beside it), batteries down to `minDenseHard`, reactors down to
//   `minReactors`, the link's bottom plates, and its bays, the furthest first. A base with no core has no use for them.
//   Not for a plate a dart scratched: a blast is halved by a plate whatever its health.
// It sold more and lost (v1, r against rw, seed 1): batteries and reactors for the link under fire, and it sat with an
// empty tank and no bays and lost its core at 261 s.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 30, { min: 1, max: 60 }); // ticks between looks when nothing happens, to heal
const fast = param('fast', 3, { min: 1, max: 30 }); // ticks between looks while it has jobs under way or a plate under a beam
const idle = param('idle', 6, { min: 1, max: 30 }); // ticks between wakes when quiet: it looks if it lost a part
const burnFor = param('burnFor', 0.25, { min: 0, max: 5 }); // s a keep plate loses health look after look before it is under a beam
const newFor = param('newFor', 3, { min: 0, max: 60 }); // s after it made a part that it does not offer it for sale
const linkR = param('linkR', 24, { min: 0, max: 90 }); // cells either side of the keep whose floor is its link to the wings
const farR = param('farR', 40, { min: 10, max: 90 }); // cells from the core past which the bottom plates guard nothing
const hot = param('hot', 1.5, { min: 0, max: 30 }); // s since a cell lost a part before a part is made there again
const quiet = param('quiet', 4, { min: 0, max: 30 }); // s since a region lost a part before it counts as calm
const region = param('region', 6, { min: 1, max: 60 }); // cells to a side of a region
const float = param('float', 30, { min: 0, max: 500 }); // juice it keeps in the tank ahead of need
const plateAt = param('plateAt', 0.98, { min: 0, max: 1 }); // share of health under which a plate near the keep is healed
const bayBudget = param('bayBudget', 200, { min: 0, max: 5000 }); // juice a minute it spends making bays
const lowEnergy = param('lowEnergy', 0.15, { min: 0, max: 1 }); // pool share under which batteries are sold for the float
const fullEnergy = param('fullEnergy', 0.95, { min: 0, max: 1 }); // pool share over which batteries and spare reactors are sold for the float
const lowPower = param('lowPower', 0.8, { min: 0, max: 1 }); // pool share under which lost small reactors are made again
const spareReactorsKept = param('spareReactors', 2, { min: 0, max: 24 }); // small reactors it keeps past what its bays draw
const minDense = param('minDense', 40, { min: 0, max: 200 }); // batteries it keeps when it sells them for the float (it has 119)
const minDenseHard = param('minDenseHard', 10, { min: 0, max: 200 }); // and for the core
const minReactors = param('minReactors', 8, { min: 0, max: 24 }); // small reactors it keeps when it sells them for the core
const nearGone = param('nearGone', 0.35, { min: 0, max: 1 }); // share of health under which a plate near the core is sold for as the core
const roofRows = param('roofRows', 3, { min: 0, max: 10 }); // the keep's top rows it sells when the core is in danger
const critR = param('critR', 3, { min: 0, max: 12 }); // cells round the core where a part lost or hurt is the core in danger
const heldFor = param('heldFor', 10, { min: 0, max: 120 }); // s it does not offer again what `spare` turned down
const needMax = param('needMax', 200, { min: 10, max: 2000 }); // juice of wants it sells for in one look
const debug = param('debug', 0, { min: 0, max: 2 }); // 1 logs what it spent on what, every minute; 2 also what it wants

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
// What it heals of what it made out of the keep.
const CHEAP = new Set(['armorplate', 'frame', 'grapple']);
// What a bay draws building, about (fabbay.json 800 W at most): a dart (1242 J in 6.7 s) and a burner (19480 J in 24.4 s).
const DRAW = { b: 185, c: 800 };
// A small reactor makes 240 W (smallreactor.json).
const REACTOR_W = 240;
// What leaves the base: the rack's darts (`dN`) and burners (`uN`), and the flares (`fN`). Never made again: each was a
// piece of its own, and a grip with nothing on it is only juice.
const RIDER = /^(d|u|f)\d+$/;
const GRIP = /^(g|ug|fg)(\d+)$/;

// Worked out once at setup, from the robot as it was built.
let BP = new Map(); // every part it had: id to { id, type, x, y, tags, rider } (`rider`: a tag of what leaves the base)
let KEEP = null; // the keep's box: { x0, x1, y1 }
let BAYS = []; // its bays
let POWER = []; // small reactors, the furthest from the core first
let GRIPS = []; // decouplers: { id, rider } where rider is the tag of what each held
let BOTTOM = []; // bottom plates past `farR`, the furthest first
let NEAR_BOTTOM = []; // the rest of the bottom plates out of the keep, the furthest first
let DECK = []; // the deck's frames out of the link, the furthest first
let DENSE = []; // batteries out of the keep, the furthest first
let ROOF = []; // the keep's top rows, the top first, the furthest from the core first

function setup() {
  const core = parts.find((p) => p.type === 'core' && !p.tags.some((t) => RIDER.test(t)));
  state.core = core.id;
  state.c = cellOf(core.id);
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.heat = {}; // region: when it last lost a part there
  state.cellHeat = {}; // cell: when it last lost a part there
  state.live = null; // the ids standing at the last look
  state.blocked = {}; // part: when it last could not be made there
  state.held = {}; // part: when `spare` last turned it down
  state.bayJuice = []; // { t, juice }: what went to bays, for `bayBudget`
  state.fresh = {}; // what it made, until it is healed to full
  state.madeAt = {}; // part: when it last made it (not offered for sale for `newFor` s)
  state.healing = {}; // part: { pay, s } of a heal under way, which pays as it goes
  state.spent = {};
  state.tellAt = 0;
  state.last = '';
  state.sayAt = -1000; // when it last logged a look's sales
  state.lookAt = -1000; // frame of the last look
  state.n = parts.length; // parts it had then
  state.busy = false; // it had jobs under way, or a plate under a beam, after the last look
  state.hp = {}; // keep plate: its health at the last look
  state.burn = {}; // keep plate: since when it has lost health look after look
  const all = parts.map((p) => ({ id: p.id, type: p.type, tags: p.tags })).concat((lost() ?? []).map((p) => ({ id: p.id, type: p.type, tags: p.tags })));
  BP = new Map();
  let x0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of all) {
    const q = cellOf(p.id);
    BP.set(p.id, { id: p.id, type: p.type, x: q.x, y: q.y, tags: p.tags, rider: p.tags.some((t) => RIDER.test(t)) });
    if (p.tags.includes('keep')) {
      x0 = Math.min(x0, q.x);
      x1 = Math.max(x1, q.x);
      y1 = Math.max(y1, q.y);
    }
  }
  KEEP = { x0, x1, y1 };
  const far = (b) => Math.abs(b.x - state.c.x);
  const byFar = (a, b) => far(b) - far(a) || a.y - b.y;
  const list = [...BP.values()];
  BAYS = list.filter((b) => b.type === 'fabbay').map((b) => b.id);
  POWER = list.filter((b) => b.type === 'smallreactor').sort(byFar).map((b) => b.id);
  GRIPS = [];
  for (const b of list) {
    if (b.type !== 'decoupler') continue;
    for (const t of b.tags) {
      const m = t.match(GRIP);
      if (m) GRIPS.push({ id: b.id, rider: (m[1] === 'g' ? 'd' : m[1] === 'ug' ? 'u' : 'f') + m[2], y: b.y });
    }
  }
  // The flare masts' grips stand one on another: the top first, so each sale leaves the rest held.
  GRIPS.sort((a, b) => b.y - a.y);
  const bottomRow = state.c.y;
  const out = (b) => !inKeep(b.x, b.y);
  BOTTOM = list.filter((b) => b.type === 'armorplate' && b.y === bottomRow && out(b) && far(b) > farR).sort(byFar).map((b) => b.id);
  NEAR_BOTTOM = list.filter((b) => b.type === 'armorplate' && b.y === bottomRow && out(b) && far(b) <= farR).sort(byFar).map((b) => b.id);
  // Not the frames a bay stands on (its bottom row is 3 or 4 wide from its own cell).
  const underBay = (x) => list.some((q) => q.type === 'fabbay' && x >= q.x - 1 && x <= q.x + 2);
  DECK = list.filter((b) => b.type === 'frame' && b.y === bottomRow + 2 && out(b) && !inLink(b.x) && !underBay(b.x)).sort(byFar).map((b) => b.id);
  ROOF = list.filter((b) => b.type === 'armorplate' && b.tags.includes('keep') && b.y > KEEP.y1 - roofRows).sort((a, b) => b.y - a.y || far(b) - far(a)).map((b) => b.id);
  DENSE = list.filter((b) => b.type === 'densebattery' && out(b) && !b.tags.some((t) => RIDER.test(t))).sort(byFar).map((b) => b.id);
}

const inKeep = (x, y) => x >= KEEP.x0 && x <= KEEP.x1 && y <= KEEP.y1;
const inLink = (x) => x >= KEEP.x0 - linkR && x <= KEEP.x1 + linkR;
const fromCore = (x, y) => Math.max(Math.abs(x - state.c.x), Math.abs(y - state.c.y));
const regionOf = (x, y) => Math.floor(x / region) * 4096 + Math.floor(y / region);
const calmFor = (x, y, s) => time - (state.heat[regionOf(x, y)] ?? -1000) > s;
const calm = (x, y) => calmFor(x, y, quiet);
const cool = (x, y) => time - (state.cellHeat[key(x, y)] ?? -1000) > hot;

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

/** What the look wants made, most wanted first: `{ id, cost, why, hard, bay }`. `rim`: the lost parts it touches. */
function wants(rim, live, energy) {
  const list = [];
  const open = new Set();
  const add = (id, why, hard, bay) => {
    if (open.has(id) || time - (state.blocked[id] ?? -1000) < 5) return;
    const p = rim.get(id);
    if (!p) return;
    open.add(id);
    list.push({ id, cost: p.create, why, hard, bay: bay === true, x: p.x, y: p.y });
  };
  const reach = [];
  for (const p of rim.values()) if (!p.tags.some((t) => RIDER.test(t)) && p.type !== 'decoupler' && p.type !== 'flare') reach.push(p);
  const near = (p) => fromCore(p.x, p.y);
  // 1: the keep, the nearest the core first, once its cell has cooled.
  for (const p of reach.filter((q) => inKeep(q.x, q.y) && cool(q.x, q.y)).sort((a, b) => near(a) - near(b))) add(p.id, 'keep', true);
  // The rest is paid only with what is over the float, and never sold for past what guards nothing.
  // 2: lost bays it touches, in calm regions, the nearest the core first.
  const lostKit = (ids) => ids.map((id) => BP.get(id)).filter((b) => !live.has(b.id) && !state.sold[b.id]);
  const lostBays = lostKit(BAYS);
  for (const b of lostBays.filter((q) => calm(q.x, q.y)).sort((x, y) => near(x) - near(y))) add(b.id, 'bay', false, true);
  // 3: the deck out to the furthest lost bay on each side, a frame at a time from the keep out. A cut wing is debris,
  // swept away once it has lain still 10 s, and then its cells are free: frames are the cheapest way back to its bays
  // (0.5 to make, where a plate is 2.5), and a bay stands on the deck. Beside each anchor the deck is two batteries:
  // made too, or the deck stops there.
  let outL = Infinity;
  let outR = -Infinity;
  for (const b of lostBays) {
    if (b.x < state.c.x) outL = Math.min(outL, b.x - 1);
    else outR = Math.max(outR, b.x + 2);
  }
  const deck = state.c.y + 2;
  for (const p of reach.filter((q) => (q.type === 'frame' || q.type === 'densebattery') && q.y === deck && !inKeep(q.x, q.y) && (q.x < state.c.x ? q.x >= outL : q.x <= outR) && calm(q.x, q.y)).sort((x, y) => near(x) - near(y))) add(p.id, 'deck', false);
  // 4: power it touches, the nearest the core first, while the pool is under `lowPower`: full, its bays draw less than
  // its reactors make, and one made was sold again as spare a look later.
  if (energy < lowPower) for (const b of lostKit(POWER).filter((q) => calm(q.x, q.y)).sort((x, y) => near(x) - near(y))) add(b.id, 'reactor', false);
  // 5: the link, the nearest the keep first. Not sold for (v1 sold its batteries and reactors for it under fire, sat with
  // an empty tank and no bays, and lost its core at 261 s, r against rw, seed 1): the wing's link is the floor, and three
  // plates of the battery row round each anchor.
  for (const p of reach.filter((q) => CHEAP.has(q.type) && !inKeep(q.x, q.y) && inLink(q.x) && q.y <= deck && calm(q.x, q.y)).sort((x, y) => near(x) - near(y))) add(p.id, 'link', false);
  // 6: anchors.
  for (const p of reach.filter((q) => q.type === 'grapple' && calm(q.x, q.y))) add(p.id, 'anchor', false);
  return list;
}

/**
 * What it gives up for `short` juice, best first, at most `most` of them, for `think` to pick from (`spare` keeps what
 * would cut it in two). `level` 0: for the float, what guards nothing. 1: for the keep, the deck and batteries too. 2:
 * the core itself in danger, its energy and its bays as well: a base with no core has no use for them.
 */
function offers(short, level, busy, live, energy, most) {
  const out = [];
  const offered = new Set(); // the ids in `out`
  let got = 0;
  // Never a part with a job on it, nor one it made lately or has not healed yet: sold at 1 percent it gives back half of
  // what it cost, and the sale of what it just made for what it wants next is a loop.
  const ok = (id) =>
    live.has(id) && !busy.has(id) && !state.sold[id] && !state.fresh[id] && !(time - (state.madeAt[id] ?? -1000) < newFor) && !(time - (state.held[id] ?? -1000) < heldFor) && !offered.has(id);
  const take = (id, gives) => {
    out.push({ id, gives });
    offered.add(id);
    got += gives;
  };
  const enough = () => out.length >= most;
  // Grips that hold nothing: what they held is gone from the robot.
  const riders = new Set();
  for (const p of parts) for (const t of p.tags) if (RIDER.test(t)) riders.add(t);
  for (const g of GRIPS) {
    if (enough()) return out;
    if (!riders.has(g.rider) && ok(g.id)) take(g.id, 1);
  }
  for (const id of BOTTOM) {
    if (enough()) return out;
    if (ok(id)) take(id, 5);
  }
  const dense = (floor) => {
    let n = -floor;
    for (const id of DENSE) if (live.has(id) && !state.sold[id]) n++;
    for (const id of DENSE) {
      if (enough() || n <= 0) break;
      if (!ok(id)) continue;
      take(id, 3);
      n--;
    }
  };
  // An empty battery is only its worth: with the pool low, the bays build at what the reactors make anyway. With it
  // full, the reactors make more than the bays draw and a battery holds what nothing spends (both stubs sat at 100
  // percent from 70 s on, r against r, seed 1).
  if (energy < lowEnergy || energy > fullEnergy) dense(minDense);
  // Reactors its bays do not draw on, past `keepSpare`, the furthest first.
  const spareReactors = (keepSpare) => {
    let draw = 0;
    let n = 0;
    for (const p of parts) {
      if (p.type === 'smallreactor') {
        if (!state.sold[p.id]) n++;
      }
      else if (p.type === 'fabbay' && !state.sold[p.id]) for (const t of p.tags) if (/^[bc]\d+x$/.test(t)) draw += DRAW[t[0]];
    }
    let over = n - Math.ceil(draw / REACTOR_W) - keepSpare;
    for (const id of POWER) {
      if (enough() || over <= 0) break;
      if (!ok(id)) continue;
      take(id, 30);
      over--;
    }
  };
  // Full, the reactors make more than its bays draw.
  if (energy > fullEnergy) spareReactors(spareReactorsKept);
  if (level < 1 || got >= short) return out;
  for (const id of DECK) {
    if (enough()) return out;
    if (ok(id)) take(id, 1);
  }
  for (const id of NEAR_BOTTOM) {
    if (enough()) return out;
    if (!inLink(BP.get(id).x) && ok(id)) take(id, 5);
  }
  dense(minDense);
  if (level < 2 || got >= short) return out;
  // The core in danger: first what feeds nothing and what guards little. Reactors past what its bays draw, then the
  // keep's top `roofRows` rows, the top first and the furthest out first: over the core it is 13 plates thick and on
  // its side 6, so a beam's thinnest line stays on its side.
  spareReactors(0);
  for (const id of ROOF) {
    if (enough()) return out;
    if (ok(id)) take(id, 5);
  }
  if (got >= short) return out;
  dense(minDenseHard);
  let n = 0;
  for (const id of POWER) if (live.has(id) && !state.sold[id]) n++;
  for (const id of POWER) {
    if (enough() || n <= minReactors) break;
    if (!ok(id)) continue;
    take(id, 30);
    n--;
  }
  for (const id of NEAR_BOTTOM) {
    if (enough()) return out;
    if (ok(id)) take(id, 5);
  }
  // Its bays last, the furthest out first: 100 each, twenty plates healed from nothing.
  for (const id of BAYS.slice().sort((x, y) => Math.abs(BP.get(y).x - state.c.x) - Math.abs(BP.get(x).x - state.c.x))) {
    if (enough()) return out;
    if (ok(id)) take(id, 100);
  }
  return out;
}

function think() {
  // What stands now, and what went since the last look that it did not sell: fire, by region and by cell.
  const live = new Set();
  let corePart = null;
  for (const p of parts) {
    live.add(p.id);
    if (p.id === state.core) corePart = p;
  }
  if (!corePart) return;
  if (state.live) {
    for (const id of state.live) {
      if (live.has(id) || state.sold[id]) continue;
      const b = BP.get(id);
      if (!b) continue;
      state.heat[regionOf(b.x, b.y)] = time;
      state.cellHeat[key(b.x, b.y)] = time;
      if (inKeep(b.x, b.y) || (inLink(b.x) && b.y <= state.c.y + 2)) state.hurtAt = time;
    }
  }
  state.live = live;
  const rim = new Map();
  for (const p of lost({ touching: true }) ?? []) if (!state.sold[p.id]) rim.set(p.id, p);
  const work = jobs();
  // Builds and heals pay from what the tank holds now: a build on a sale not landed yet is refused `tank short`. What the
  // sales under way will bring counts only against what it sells next. A heal pays from the tank as it goes and stops
  // when it is empty, so what the heals under way have still to pay is not money either: spent again on a build, it
  // left them half done.
  let money = tank();
  let coming = 0;
  const healing = {};
  for (const j of work.jobs) {
    if (j.kind === 'scrap') coming += state.due[j.part] ?? 0;
    else if (j.kind === 'heal' && state.healing[j.part]) {
      const h = state.healing[j.part];
      money -= h.s > 0 ? h.pay * Math.min(1, j.left / h.s) : 0;
      healing[j.part] = h;
    }
  }
  state.healing = healing;
  money = Math.max(0, money);
  const busy = new Set(work.jobs.map((j) => j.part));
  // The orders it has left this tick (16), refused ones counted too.
  let free = work.free;
  const energy = self.energy.capacity > 0 ? self.energy.stored / self.energy.capacity : 0;
  const wish = wants(rim, live, energy).filter((w) => !busy.has(w.id));
  if (debug > 1 && frame % 300 < fast) log(`wish ${wish.slice(0, 6).map((w) => w.why + ' ' + w.id + ' ' + w.cost.toFixed(1)).join(', ')}; tank ${tank().toFixed(1)} free ${work.free}`);
  const made = {};
  let need = 0;
  let level = 0;
  let why = '';
  // How far it sells for a part near the core: everything, when the next part to go there may be the core.
  const levelAt = (x, y) => (fromCore(x, y) <= critR ? 2 : 1);
  // Builds what it can pay for keeping `reserve` in the tank; what it cannot is added to what it sells for.
  const make = (list, reserve) => {
    for (const w of list) {
      if (free <= 0) return;
      if (w.bay && bayRoom() < w.cost) continue;
      if (money - reserve >= w.cost) {
        const done = build(w.id);
        free--;
        if (done.ok) {
          if (w.bay) state.bayJuice.push({ t: time, juice: w.cost });
          state.fresh[w.id] = true;
          state.madeAt[w.id] = time;
          state.spent[w.why] = (state.spent[w.why] ?? 0) + w.cost;
          money -= w.cost;
          made[w.why] = (made[w.why] ?? 0) + 1;
        } else if (done.why === 'too many orders this tick') {
          free = 0;
          return;
        }
        // Blocked, not touching, cut off by a sale: it passes over that cell for a few seconds, to the next.
        else if (done.why !== 'busy' && done.why !== 'tank short') state.blocked[w.id] = time;
        continue;
      }
      need += w.cost;
      if (w.hard) level = Math.max(level, levelAt(w.x, w.y));
      if (why === '') why = w.why;
      if (need > needMax) return;
    }
  };
  // Heals first: a plate under a beam goes in 1.7 s, and what is lost waits for its cell to cool anyway.
  // Two scans: the parts nearest the core (the keep and the floor of the link), and its kit with what it made.
  const heals = [];
  const round = own({ near: corePart.pos, most: 260 + 6 * linkR + 60 }) ?? [];
  const listed = new Set();
  let hurt = 0;
  for (const q of round) {
    const b = BP.get(q.id);
    if (b && b.rider) continue;
    const c = b ?? cellOf(q.id); // its cell: a record's x and y are its cell's
    const keep = inKeep(c.x, c.y);
    if (!keep && !(inLink(c.x) && c.y <= state.c.y + 2)) continue;
    // Under a beam: a plate of the keep that has lost health look after look for `burnFor` s (a dart's blast takes some
    // once, a beam every look until it is gone). Measured from what it had at the last look, not what a heal was to
    // bring it to: looking every few ticks, a heal not landed yet read as a beam's bite.
    if (keep && q.type === 'armorplate') {
      const was = state.hp[q.id];
      if (was !== undefined && q.health < was - 1) state.burn[q.id] ??= time;
      else delete state.burn[q.id];
      state.hp[q.id] = q.health;
      q.burnt = state.burn[q.id] !== undefined && time - state.burn[q.id] >= burnFor;
    }
    if (q.health >= plateAt * q.maxHealth && !(q.id === state.core && q.health < q.maxHealth)) continue;
    if (q.type !== 'armorplate' && q.id !== state.core && q.type !== 'radar' && q.type !== 'radio' && !(state.fresh[q.id] && CHEAP.has(q.type))) continue;
    const share = q.health / q.maxHealth;
    q.rank = q.id === state.core || q.type === 'radar' || q.type === 'radio' ? 0 : q.burnt || share < 0.6 ? 1 : keep ? 2 : 3;
    heals.push(q);
    listed.add(q.id);
    if (q.burnt) hurt++;
  }
  // What it made out of the keep: only the cheap structure is healed. A bay is not (a beam burns one in a quarter of a
  // second whatever its health, and the darts land on the keep, not on the wings), nor a reactor or a battery: each works
  // as well at 1 percent, and the solo test of a cut wing spent 45 healing reactors and 18 batteries of 220 it had.
  const fresh = Object.keys(state.fresh).filter((id) => !listed.has(id) && CHEAP.has(BP.get(id)?.type)).slice(0, 60);
  for (const id of Object.keys(state.fresh)) if (!CHEAP.has(BP.get(id)?.type)) delete state.fresh[id];
  const kit = fresh.length > 0 ? own({ of: fresh }) ?? [] : [];
  const alive = new Set(kit.map((q) => q.id));
  for (const q of round) alive.add(q.id);
  for (const id of Object.keys(state.fresh)) if (!alive.has(id) && !busy.has(id) && !live.has(id)) delete state.fresh[id];
  for (const q of round) if (state.fresh[q.id] && q.health >= q.maxHealth) delete state.fresh[q.id];
  for (const q of kit) {
    if (q.health >= q.maxHealth) {
      delete state.fresh[q.id];
      continue;
    }
    if (listed.has(q.id)) continue;
    q.rank = 5;
    heals.push(q);
  }
  heals.sort((a, b) => a.rank - b.rank || a.health / a.maxHealth - b.health / b.maxHealth);
  let healed = 0;
  for (const q of heals) {
    if (free <= 0) break;
    // A heal under 0.05 is never ordered (`pay` below), so it is not sold for either. Nor a part in use (`busy`: a radar
    // or radio on, within the last second): heal() refuses it, and the next look lists it again.
    if (busy.has(q.id) || q.busy > 0 || q.heal < 0.05) continue;
    const urgent = q.rank <= 2;
    const bay = q.type === 'fabbay';
    let pay = Math.min(q.heal, urgent ? money : money - float);
    if (bay) pay = Math.min(pay, bayRoom());
    if (pay < 0.05) {
      if (urgent && need <= needMax) {
        need += q.heal;
        // A plate near the core sells its energy and bays only when nearly gone: a blast is halved by a plate whatever
        // its health, so a hurt one is still cover (the hurt test sold two bays at 87 s and 112 s for plates the darts
        // had scratched).
        // A plate under a beam sells as the core does, with nothing else left: the hurt test (batteries and bottom
        // plates stripped, a wing cut) sat 30 s with an empty tank while three burners dug six plates along the bottom
        // row, and lost its core at 92.9 s with three bays and ten reactors standing.
        const c = cellOf(q.id);
        level = Math.max(level, q.burnt ? 2 : q.rank === 0 || q.health < nearGone * q.maxHealth ? levelAt(c.x, c.y) : 1);
        if (why === '') why = 'healing';
      }
      continue;
    }
    const share = q.health / q.maxHealth;
    const to = share + ((1 - share) * pay) / Math.max(q.heal, 1e-6);
    const done = heal(q.id, to);
    free--;
    if (done.ok) {
      if (bay) state.bayJuice.push({ t: time, juice: pay });
      state.healing[q.id] = { pay, s: done.seconds };
      const what = 'heal ' + q.type;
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
  make(wish.filter((w) => w.hard), 0);
  make(wish.filter((w) => !w.hard), float);
  const short = need + float - money - coming;
  if (short > 0 && free > 0) {
    // `spare` walks the whole robot for each part it is asked about: three for each job free.
    const offer = offers(short, level, busy, live, energy, Math.min(200, 3 * free + 6));
    const asked = offer.length > 0 ? spare(offer.map((s) => s.id)) : [];
    const may = new Set(asked ?? []);
    if (debug > 1) log(`offer ${offer.length} (${offer.slice(0, 4).map((o) => o.id).join(' ')}) spare ${asked ? asked.length : 'null'} short ${short.toFixed(1)} level ${level}`);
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
        // or it would cut off a job), what comes after it may strand a part that hung on through it. The next look
        // asks `spare` again.
        if (done.why === 'too many orders this tick') free = 0;
        break;
      }
    }
    if (n > 0 && (level > 0 || debug) && time - state.sayAt >= 1) {
      state.sayAt = time;
      log(`sell ${n} for ${why || 'the float'} (level ${level}): need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
    }
  }
  if (debug && time >= state.tellAt) {
    state.tellAt = time + 60;
    log(`spent: ${Object.keys(state.spent).map((k) => `${k} ${state.spent[k].toFixed(0)}`).join(', ')}`);
  }
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '' && debug) say(`made ${list}: tank ${money.toFixed(1)}, ${rim.size} lost at its edge`);
  // Busy: jobs under way (what it made lands in a few ticks, and the next ring can go on), out of orders with wants left,
  // a plate under a beam, or a part of the keep or the link lost lately (its cell cools in `hot` s, and is filled at once).
  state.busy = free <= 0 || (jobs()?.jobs.length ?? 0) > 0 || hurt > 0 || time - (state.hurtAt ?? -1000) < quiet || wish.some((w) => w.why === 'keep');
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
