// Repair of titan-mirage-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the helm flies on whatever is left. Param `repair` 0 turns it all off.
//
// Jobs are near instant and any number run at once, each landing the tick it is done (2026-11-18), so the waiting is all
// in how often it looks: while it has work under way it looks again every `fast` ticks (a ring of parts every few ticks,
// as each new part must touch one that has landed); quiet, it wakes every `idle` ticks and looks only if it lost a part,
// or every `every` ticks to heal. Until 2026-11-18 it looked twice a second, to the engine's old half second beat, and
// a keep breached three rings deep took a second and a half to close.
//
// A look makes a list of wants, most wanted first, and works down it with the orders it has left this tick (16):
// 1. The keep: anything lost round the core goes back at once, under fire or not. A blast is halved by every part in
//    the way, whatever its health, so a part at 1 percent is as good as a whole one until it dies. What ends a Mirage
//    is one volley through the keep with the core at full health.
// 2. Staying up: lift held level, not lift on paper. About to fall, propellers on the side that is short.
// 3. The link: the columns of the hull with the fewest rows still joined. Cut near the keep, it loses all it would pay with.
// 4. Reactors, the cells round them first, in a calm region: a made part comes at 1 percent, and a reactor at 3 health
//    goes off at the first blast, in the keep.
// 5. Bays: lost ones made again (`remake` 1), with a route of parts to reach one that hangs in the air, if that route is
//    worth it, and only once it can pay for the bay whole (made and healed). A bay just made comes at 1 percent: it is
//    held idle (`make` 0) from the tick it lands, healed to full, and only then let build (`bayHold`, Logan,
//    2026-11-26: he would rather it start a moment later at full health). One bay a `bayGap` at most. Standing bays
//    under `bayMend` are healed: one holding a ghost at once, one building held idle (`make` 0, `bayRest` at a time)
//    until the busy second is over, healed, and let go on (a bay is in use only while it builds, since 2026-11-26).
// 6. More lift, when it could do better.
// 7. The eyes and the side boosters, and what the helm needs to hold its place.
// Then mending (`care`, `rest`): what is hurt all over the hull and can be healed now, sold for within `careSell` juice a
// minute, and hurt parts in use that others can stand in for, switched off a little over a second to be healed.
// What it cannot pay for it sells for, from `sell()`, and only for a want (a `float` ahead of need is off): for a want, the
// batteries in the stern block first, then batteries that hold nothing up, then bottom row propellers while it has lift
// to spare, then plates and bays far from the core for a want it cannot do without, then the hull's far end a column
// at a time while it stays up. It stops where `sell()` says, and never sells what would cut it in two (`spare`). For a
// dear want (`dear`) it first asks `canMake` whether the cell is free: it sells nothing for a part it could not place.
//
// The stern block is half its weight and has half the lift it needs, so the hull is a seesaw: a column off the bow moves
// its weight aft, and cut at 120 it sinks though it has 1.7 times its weight in propellers (Logan's replays, 2026-11-02).
// Every kilo off the stern is lift it can use, and lets it shrink further.
//
// Under fire, what it makes dies: a region of the hull that lost a part in the last `quiet` seconds is left alone,
// the keep and an emergency apart. What it scrapped itself is not fire: `state.sold` keeps it apart from what was shot.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 30, { min: 1, max: 30 }); // ticks between looks when nothing happens
const fast = param('fast', 3, { min: 1, max: 30 }); // ticks between looks while it has jobs under way or just gave orders
const idle = param('idle', 6, { min: 1, max: 30 }); // ticks between wakes when quiet: it looks if it lost a part
const keepR = param('keepR', 8, { min: 1, max: 30 }); // cells round the core that make the keep
const safe = param('safe', 1.15, { min: 1, max: 3 }); // times its weight in lift held level: under this, propellers come before all but the keep
const wanted = param('wanted', 1.3, { min: 1, max: 3 }); // times its weight: under this it makes propellers once the region is calm
const sellTo = param('sellTo', 1.4, { min: 1, max: 3 }); // times its weight: it sells no propeller under this
const neck = param('neck', 2, { min: 1, max: 8 }); // rows joined across a column at or under which it is a link in danger (whole, 4)
const quiet = param('quiet', 6, { min: 0, max: 30 }); // s since a region of the hull lost a part before it counts as calm
const region = param('region', 12, { min: 1, max: 60 }); // cells along the hull to a region
const bayQuiet = param('bayQuiet', 8, { min: 0, max: 60 }); // s a bay's region must be calm: a volley comes about every 11 s (a bay takes about 1 s to make, 30 before 2026-11-02)
const bayDense = param('bayDense', 70, { min: 0, max: 300 }); // dense batteries it keeps against the keep: bays do not get these
const spar = param('spar', 20, { min: 0, max: 170 }); // cells from the core where the spar is kept longest
const bayMend = param('bayMend', 0.5, { min: 0, max: 1 }); // share of health under which a standing bay is healed: bays are what fires, and what stops ghosts short of the keep
const plateAt = param('plateAt', 0.75, { min: 0, max: 1 }); // share of health under which a plate of the keep is healed: a whole plate stops many blasts, one at 1 percent stops one
const routeMax = param('routeMax', 12, { min: 0, max: 200 }); // juice it pays on a route to reach a bay
const minDense = param('minDense', 40, { min: 0, max: 300 }); // dense batteries it keeps
const minBays = param('minBays', 6, { min: 0, max: 20 }); // bays it never sells under while it can hold itself up
const bayHeal = param('bayHeal', 0.3, { min: 0.01, max: 1 }); // share of health it heals a made bay to in a calm region
// Juice it keeps in the tank ahead of need, sold while calm. Off (2026-11-11): at 30 it sold 13 batteries of the spar next
// to the keep at 0 s, with nothing lost, and the twin it fought in the left seat at 400 m was a robot the r is not. It
// lost there at 461 s, where the r wins at 315 s; with the float off it wins at 315 s too.
const float = param('float', 0, { min: 0, max: 300 });
const lift1 = param('lift1', 120, { min: 1, max: 1000 }); // N, a propeller
const lift2 = param('lift2', 400, { min: 1, max: 4000 }); // N, a lift booster
const trimTo = param('trimTo', 1.05, { min: 1, max: 3 }); // times its weight held level: it sells no far column that would leave it under this
const trimMin = param('trimMin', 40, { min: 0, max: 170 }); // cells from the core it never trims under
const lightenTo = param('lightenTo', 1.1, { min: 1, max: 3 }); // times its weight held level: under 1 it sells for weight up to this
const blockWait = param('blockWait', 10, { min: 0, max: 120 }); // s before it tries again to make a part whose cell was blocked
const dear = param('dear', 20, { min: 0, max: 200 }); // juice a want costs before it asks `canMake` whether the cell is free, before it sells for it
const linkTip = param('linkTip', 20, { min: 0, max: 170 }); // columns that hang past a link under fire before it is worth making back there
// s a part it made is not for sale, but for weight (2026-11-11): with an empty tank it sold the batteries of the stern
// block it had just made for the next ones there, and a part it sold is never wanted back; a keep breach ended with 9 of
// its 22 parts gone for good
const keepMade = param('keepMade', 20, { min: 0, max: 600 });
// A lost bay was not made again on the morning of 2026-11-26: made at 1 percent and never healable (a bay was always in
// use), it went at the next volley. Against its twin from the right seat it sold 150 parts for 8 bays at 103 s, lost
// them all, and its keep was breached at 148 s. Held idle until healed (`bayHold`), a made bay is a whole one.
const remake = param('remake', 1, { min: 0, max: 1 }); // 1: it makes lost bays again, with a route of parts to one out of reach
const bayHold = param('bayHold', 1, { min: 0, max: 1 }); // 1: a bay it made is held idle (`make` 0) until it is healed to `bayReady`
const bayReady = param('bayReady', 0.98, { min: 0.01, max: 1 }); // share of health a held bay is healed to before it may build
const bayWait = param('bayWait', 20, { min: 1, max: 600 }); // s at most a bay is held: then it builds whole or not
// s between bays it orders: a whole bay costs about 100 juice, 33 dense batteries. Made as fast as it could pay, in the
// left seat against its twin it was under `bayDense` (70 of its 209) by 100 s and made no bay after (2026-11-26).
const bayGap = param('bayGap', 60, { min: 0, max: 600 });
const bayRest = param('bayRest', 4, { min: 0, max: 20 }); // hurt bays (under `bayMend`) held idle at once to be healed while they build: 0 for none
// A part in use cannot be healed, or for a second after (the busy rule, 2026-11-22). A bay is in use while it builds
// (since 2026-11-26; until then always), so it is healed while it holds a ghost or is held idle. What it can mend it mends all over the hull
// (`care`), and what is in use but has others doing its job it switches off for a little over a second, heals and
// switches back on (`rest`): a lift propeller while the rest hold it up with `restLift` to spare, a side booster or a
// radar while `restPeers` others of its group still work.
const care = param('care', 1, { min: 0, max: 1 }); // 1: it mends what is hurt all over the hull, and sells for it
const careEvery = param('careEvery', 30, { min: 1, max: 600 }); // ticks between looks over the whole hull for what to mend
const careAt = param('careAt', 0.8, { min: 0, max: 1 }); // share of health under which a part is mended
const careSell = param('careSell', 0, { min: 0, max: 300 }); // juice a minute it may sell for mending: 0, it mends only with what the tank has (2026-12-16: at 12, with no fire on it, it sold itself from 1,100 parts to 392, batteries first, fell and died; 0 took its twin score from 24 to 30.5 of 42 over 21 start heights)
const rest = param('rest', 1, { min: 0, max: 1 }); // 1: a hurt part in use with others to do its job is switched off and healed
const restAt = param('restAt', 0.6, { min: 0, max: 1 }); // share of health under which a part in use is rested to be healed
const restLift = param('restLift', 1.25, { min: 1, max: 3 }); // times its weight held level it keeps with propellers at rest
const restMax = param('restMax', 6, { min: 0, max: 64 }); // parts at rest at once
const restStrip = param('restStrip', 2, { min: 1, max: 64 }); // of them in one lift strip
const restPeers = param('restPeers', 2, { min: 1, max: 64 }); // others of its group that must still work
const restFor = param('restFor', 3, { min: 1.2, max: 30 }); // s at rest before it gives up on a part
const restSide = param('restSide', 0, { min: 0, max: 1 }); // 1: side boosters too (0: they idle on their own whenever the helm is not pushing that way, and are mended then)

const bayWeight = param('bayWeight', 10, { min: 0, max: 600 }); // s under its own weight before its bays are sold for weight too

// A part's cell from its id, read once an id: a look asks it of most of its parts, often more than once. The same
// object every time: never written to.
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
// What a first tag says, read once a tag (the same few tags, on every part, every look): a lift strip's (`l0` to `l7`),
// or a held ghost's (`ga0` and on).
const TAGS = new Map();
const tagOf = (t) => {
  let r = TAGS.get(t);
  if (r === undefined) {
    r = { strip: /^l\d$/.test(t), ghost: /^g.\d/.test(t) };
    TAGS.set(t, r);
  }
  return r;
};
/** One of the lift strips (`l0` to `l7`): not a copy a bay holds. */
const lifter = (p) => (p.type === 'propeller' || p.type === 'booster') && p.tags.length > 0 && tagOf(p.tags[0]).strip;

function setup() {
  const core = parts.find((p) => p.type === 'core');
  state.core = core.id;
  state.c = cellOf(core.id);
  let sum = 0;
  for (const p of parts) sum += cellOf(p.id).x - state.c.x;
  state.dir = sum >= 0 ? 1 : -1; // the way the bow lies from the core, in cells
  state.sold = {}; // what it gave up
  state.bayMade = {}; // bays it made: they are not for sale while it can hold itself up
  state.baySold = false; // it has sold a bay: it makes no more
  state.trimmed = {}; // what went off the far end
  state.heat = {}; // region: when it last lost a part there
  state.seen = {}; // what was lost at the last look
  state.last = '';
  state.due = {}; // what a scrap under way will bring
  state.blocked = {}; // part: when its cell was last found blocked
  state.under = null; // since when it has been under its own weight (lift held level under 1)
  state.made = {}; // part: when it last made it
  state.lookAt = -1000; // frame of the last look
  state.n = parts.length; // parts it had then
  state.busy = false; // it had jobs under way or gave orders at the last look
  state.rest = {}; // part at rest: { at, ch, healed } (when it was switched off, the input, when the heal went in)
  state.restNo = {}; // part: when it last gave up resting it
  state.careAt = -1000; // frame of the last look over the whole hull
  state.spent = []; // what it sold for mending: [time, juice]
  state.coming = {}; // bay being made: { at, heal } (when it was ordered, what healing it to full will cost)
  state.hold = {}; // bay held idle to be healed: { at, heal } (since when, what healing it to full still costs)
  state.wake = 0; // frame of the next wake
  state.bayAt = -1000; // when it last ordered a bay
}

/** Cells from the core toward the bow. */
const fore = (x) => (x - state.c.x) * state.dir;
const regionOf = (x) => Math.floor(fore(x) / region);
/**
 * A part's column, counted from its stern end (2026-11-09): an id names a part's left column whichever way the hull
 * faces, the stern end of a 3-wide bay or reactor unflipped and its bow end flipped. Counted from the left, a flipped
 * hull had its bays 2 cells further out, in other regions, and took other ways to them: the seat changed how it fought.
 */
const colOf = (type, x) => (state.dir < 0 && (type === 'fabbay' || type === 'reactor') ? x + 2 : x);
const calm = (x) => time - (state.heat[regionOf(x)] ?? -1000) > quiet;

function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

// Whether `parts` is the very list `last` was read from, part for part (a part keeps its object while unchanged).
function sameList(last) {
  if (last === null || last.length !== parts.length) return false;
  let i = 0;
  while (i < parts.length && parts[i] === last[i]) i++;
  return i === parts.length;
}

// What `liftNow` reads of the parts that never changes: each part's id and mass, and its lift strips' parts (where each
// is in `parts`, its push and its strip). Kept while `parts` is the same list part for part (`sameList`).
let SHAPE = null; // { parts, id, mass, lidx, lid, lf, lk }
function liftShape() {
  if (SHAPE !== null && sameList(SHAPE.parts)) {
    SHAPE.parts = parts;
    return SHAPE;
  }
  const S = { parts, id: [], mass: [], lidx: [], lid: [], lf: [], lk: [] };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    S.id.push(p.id);
    S.mass.push(p.mass);
    if (!lifter(p)) continue;
    S.lidx.push(i);
    S.lid.push(p.id);
    S.lf.push(p.type === 'propeller' ? lift1 : lift2);
    S.lk.push(p.tags[0]);
  }
  SHAPE = S;
  return S;
}

// What `liftNow` reads of the parts this tick, read into arrays on its first call in a tick (`parts` is new every
// tick): a look asks it for its lift with this part or that one gone, once a part it might sell for weight. Each
// part's mass times where its middle is (`mx`) is worked out once: the same product each call.
let LIFTS = null; // { parts, L }
function liftParts() {
  const S = liftShape();
  const n = S.id.length;
  const x = new Array(n);
  const mx = new Array(n);
  for (let i = 0; i < n; i++) {
    x[i] = parts[i].mid.x; // weighed at its middle, as in the helm (2026-11-27)
    mx[i] = S.mass[i] * x[i];
  }
  const lx = new Array(S.lidx.length);
  for (let j = 0; j < lx.length; j++) lx[j] = parts[S.lidx[j]].pos.x;
  return { id: S.id, mass: S.mass, x, mx, lid: S.lid, lf: S.lf, lk: S.lk, lx };
}

/**
 * Lift it can hold level, as times its weight, and which end is short: 1 the bow, -1 the stern, 0 neither. Every strip
 * at full leaves a turn one way; cutting the strips furthest out that way undoes it for the least lift lost. Without
 * the parts in `without`, and the part `also`. Each call reads the tick's arrays (`liftParts`): the same numbers summed
 * in the same order as when the first call in a tick read the parts.
 */
function liftNow(without, also) {
  if (LIFTS === null || LIFTS.parts !== parts) LIFTS = { parts, L: liftParts() };
  const L = LIFTS.L;
  // An empty set has nothing: no lookup a part.
  const skip = without && without.size > 0 ? without : null;
  let m = 0;
  let mx = 0;
  let off = 0;
  const cap = {};
  const arm = {};
  const ids = L.id;
  const mass = L.mass;
  const mxs = L.mx;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if ((skip !== null && skip.has(id)) || id === also) {
      off += mass[i];
      continue;
    }
    m += mass[i];
    mx += mxs[i];
  }
  const cx = mx / m;
  const lid = L.lid;
  for (let i = 0; i < lid.length; i++) {
    const id = lid[i];
    if ((skip !== null && skip.has(id)) || id === also) continue;
    const f = L.lf[i];
    const k = L.lk[i];
    cap[k] = (cap[k] ?? 0) + f;
    arm[k] = (arm[k] ?? 0) + f * (L.lx[i] - cx) * state.dir;
  }
  const strips = Object.keys(cap).map((k) => ({ cap: cap[k], arm: arm[k] / cap[k] }));
  let held = 0;
  let turn = 0;
  for (const k of strips) {
    held += k.cap;
    turn += k.cap * k.arm;
  }
  const way = sign(turn);
  strips.sort((a, b) => way * (b.arm - a.arm));
  let left = Math.abs(turn);
  for (const k of strips) {
    const each = way * k.arm;
    if (left <= 0 || each <= 0) break;
    const cut = Math.min(k.cap, left / each);
    held -= cut;
    left -= cut * each;
  }
  return { times: held / ((self.mass - off) * 9.81), short: -way, cx };
}

/**
 * Where the hull is live, cell by cell, and how many rows are joined across each column. All of it is read off the
 * parts' ids, types and tags, so it is kept while `parts` is the same list part for part (`sameList`); a look gets its
 * own object (it adds `busy`), the sets and lists in it shared and never written to.
 */
let HULL = null; // { parts, h }
function hull() {
  if (HULL === null || !sameList(HULL.parts)) HULL = { parts, h: hullOf() };
  else HULL.parts = parts;
  const h = HULL.h;
  return { at: h.at, props: h.props, dense: h.dense, worst: h.worst, necks: h.necks, end: h.end };
}

function hullOf() {
  const at = new Set();
  const props = new Set();
  const dense = [];
  let end = 0;
  for (const p of parts) {
    if (p.tags.length > 0 && tagOf(p.tags[0]).ghost) continue;
    const c = cellOf(p.id);
    const x = colOf(p.type, c.x);
    at.add(key(x, c.y));
    if (fore(x) > end) end = fore(x);
    if (p.type === 'propeller') props.add(key(x, c.y));
    if (p.type === 'densebattery') dense.push(p);
  }
  let worst = Infinity;
  const necks = [];
  const lo = Math.min(state.c.x, state.c.x + state.dir * 165);
  const hi = Math.max(state.c.x, state.c.x + state.dir * 165);
  for (let x = lo; x < hi; x++) {
    // The decks and the spar each count, the three rows of propellers as one: they burn through in a shell or two.
    let n = 0;
    let lifts = 0;
    for (let y = 1; y <= 7; y++) {
      if (!at.has(key(x, y)) || !at.has(key(x + 1, y))) continue;
      if (props.has(key(x, y)) || props.has(key(x + 1, y))) lifts = 1;
      else n++;
    }
    n += lifts;
    // The link between x and x + 1 is named by its column nearer the core, as unflipped.
    const nx = state.dir > 0 ? x : x + 1;
    if (fore(nx) <= 8) continue;
    if (n < worst) worst = n;
    if (n <= neck) necks.push({ x: nx, n });
  }
  necks.sort((a, b) => a.n - b.n || fore(a.x) - fore(b.x));
  return { at, props, dense, worst, necks, end };
}

/**
 * A part that holds nothing up: outside the keep, with no more than one neighbor it is bolted to, or a battery with
 * nothing on it. A propeller has no top face, so one under a part does not count.
 */
function holdsNothing(p, h) {
  const c = cellOf(p.id);
  if (Math.abs(c.x - state.c.x) <= keepR + 4) return false;
  const under = h.at.has(key(c.x, c.y - 1)) && !h.props.has(key(c.x, c.y - 1));
  const up = h.at.has(key(c.x, c.y + 1));
  if (p.type === 'densebattery' && !up && !under) return true;
  return (under ? 1 : 0) + (up ? 1 : 0) + (h.at.has(key(c.x - 1, c.y)) ? 1 : 0) + (h.at.has(key(c.x + 1, c.y)) ? 1 : 0) <= 1;
}

/**
 * What it gives up for `need` juice, best first, as far as it may (`Infinity`: all it would, for `think` to pick
 * from). Batteries that hold nothing up, then frames left on nothing. Then propellers in the bottom row, off the end
 * with lift to spare: the row sits on the deck, so nothing hangs from one. Plates and bays only for the keep or the air (`hard`). If it cannot hold itself
 * up, every last bay, and then the batteries in the hull.
 */
function sell(need, h, l, hard, real, mending) {
  const out = [];
  let got = 0;
  const take = (id, gives) => {
    out.push({ id, gives });
    got += gives;
  };
  // Every battery gone breaks the spar there, and a cut near the keep loses all it would pay with: the spar nearest the
  // keep goes last. Past that, from the end that keeps it level: 85 sold off the bow moved its weight 10 m aft, and it
  // fell with 360 propellers.
  const rank = (p) => {
    const f = fore(cellOf(p.id).x);
    return (f < spar ? 1000 : 0) - l.short * f;
  };
  // Each list below is sorted by a number worked out once a part (`by`), not once a comparison: the same numbers, so the
  // same order.
  const by = (list, value) => list.map((p) => ({ p, v: value(p) }));
  let left = h.dense.length - minDense;
  // The stern block first, for a want, furthest from the core first. Not the rows level with the core: those are all
  // that joins it to the hull. Not what it has just made there (`keepMade`, in `think`), and not next to a part of the
  // keep it lost (`mending`, cells), or a plate shot to nothing: that is what the part goes on, and a part it sold is
  // never wanted back. A keep breach with an empty tank sold the cells round the hole and ended with 6 of its 22 parts
  // gone for good (2026-11-11).
  if (real) {
    const fromCore = (p) => Math.max(Math.abs(cellOf(p.id).x - state.c.x), Math.abs(cellOf(p.id).y - state.c.y));
    const holds = (p) => {
      const c = cellOf(p.id);
      return mending.some((m) => Math.abs(m.x - c.x) <= 1 && Math.abs(m.y - c.y) <= 1);
    };
    const stern = by(h.dense, fromCore).filter((s) => s.v <= keepR - 3 && Math.abs(cellOf(s.p.id).y - state.c.y) > 1 && !state.sold[s.p.id] && !holds(s.p)).sort((a, b) => b.v - a.v);
    for (const { p } of stern) {
      if (got >= need || left <= 0) break;
      take(p.id, 2.4);
      left--;
    }
  }
  const dense = by(h.dense.filter((p) => holdsNothing(p, h) && !state.sold[p.id]), rank).sort((a, b) => a.v - b.v);
  for (const { p } of dense) {
    if (got >= need || left <= 0) break;
    take(p.id, 2.4);
    left--;
  }
  // Frames left standing on nothing, once the batteries under them are gone.
  if (got < need) {
    for (const p of parts) {
      if (got >= need) break;
      if (p.type === 'frame' && cellOf(p.id).y === 6 && holdsNothing(p, h) && !state.sold[p.id]) take(p.id, 1);
    }
  }
  if (got < need && l.times > sellTo) {
    const spare = Math.ceil(((l.times - sellTo) * self.mass * 9.81) / lift1);
    const row = by(parts.filter((p) => p.type === 'propeller' && lifter(p) && cellOf(p.id).y === 2 && !state.sold[p.id]), (p) => p.pos.x);
    row.sort((a, b) => (l.short * (b.v - l.cx) - l.short * (a.v - l.cx)) * state.dir);
    for (const { p } of row.slice(0, spare)) {
      if (got >= need) break;
      take(p.id, 1);
    }
  }
  if (got < need && hard) {
    // Cells from the core, across and up: whole numbers, so the sum is the same in any order.
    const plates = by(parts.filter((p) => p.type === 'armorplate' && !state.sold[p.id]), (p) => Math.abs(cellOf(p.id).x - state.c.x) + Math.abs(cellOf(p.id).y - state.c.y));
    plates.sort((a, b) => b.v - a.v);
    for (const { p } of plates) {
      if (got >= need || Math.abs(cellOf(p.id).x - state.c.x) <= 3) break;
      take(p.id, 5);
    }
  }
  if (got < need && hard) {
    // On the ground a bay does it no good: under its own weight it sells down to none, and bays it made itself too. Up, a
    // bay it just paid 50.5 for sells for 50 at most, and a hurt one for less: a loss.
    const falling = l.times < 1;
    const bays = by(parts.filter((p) => p.type === 'fabbay'), (p) => fore(cellOf(p.id).x)).sort((a, b) => b.v - a.v);
    const forSale = bays.filter((s) => falling || !state.bayMade[s.p.id]);
    for (const { p } of forSale.slice(0, Math.max(0, bays.length - (falling ? 0 : minBays)))) {
      if (got >= need) break;
      take(p.id, 100);
    }
    // Last, under its own weight: the batteries in the hull, from the far ends, where they are not all that holds it
    // together (`think` leaves those).
    if (got < need && falling) {
      const taken = new Set(out.map((o) => o.id));
      const rest = by(h.dense, (p) => fore(cellOf(p.id).x)).filter((s) => s.v > keepR && !state.sold[s.p.id] && !taken.has(s.p.id)).sort((a, b) => b.v - a.v);
      for (const { p } of rest) {
        if (got >= need) break;
        take(p.id, 2.4);
      }
    }
  }
  // The far end a column at a time, after the bays: a bay is 80 in one job, a column 10 in eight, and the far end ate
  // every job before the keep's want reached a bay.
  if (got < need && real) {
    for (const s of trim(need - got, h, hard)) take(s.id, s.gives);
  }
  return out;
}

/**
 * A plate that is only weight when it cannot fly: off the walls round the core, and not in the rows level with it,
 * where the keep's side walls are what joins the core's rows to the spar.
 */
const dead = (c) => Math.abs(c.x - state.c.x) > 3 && Math.abs(c.y - state.c.y) > 2;

/**
 * Under its own weight, what to sell to hold more of it level, best first: the plates that are only weight (`dead`),
 * and once it has been under its weight for `bayWeight` s its bays too (`bays`), by how much lift held level it would
 * gain without each, as long as the ones before it still leave it under `lightenTo`. The stern block is half its weight
 * with half the lift it needs: a plate there is worth more lift than any propeller it could buy (Logan's replay 211337:
 * 14 such plates sold took it from 0.51 to 0.95, and at 255 s, still falling, to 1.14). Bays are its guns: sold at once,
 * eight went while its propellers were bringing it back within 3 s; never sold for weight, it lay on the ground in
 * Logan's replay 091616 and lost its core at 653 s, where with them it flew again and lived. Never its reactors, which
 * drive the propellers.
 */
function lighten(l, bays, going) {
  const ranked = [];
  for (const p of parts) {
    if (state.sold[p.id] || (p.tags.length > 0 && tagOf(p.tags[0]).ghost)) continue;
    if (!(p.type === 'armorplate' && dead(cellOf(p.id))) && !(bays && p.type === 'fabbay')) continue;
    const gain = liftNow(going, p.id).times - l.times;
    if (gain > 0.002) ranked.push({ p, gain });
  }
  ranked.sort((a, b) => b.gain - a.gain);
  const out = [];
  // What is being scrapped already counts as gone: looking every few ticks, it sold for weight again what was still
  // on its way off (2026-11-18).
  const gone = new Set(going);
  for (const { p } of ranked) {
    if (liftNow(gone).times >= lightenTo) break;
    gone.add(p.id);
    out.push({ id: p.id, gives: worth(p), light: true });
    if (out.length >= 16) break;
  }
  return out;
}

/** What selling a part brings at full health, near enough: `own` has the real figure, for too much to ask here. */
const worth = (p) => (p.type === 'densebattery' ? 3 : p.type === 'armorplate' ? 5 : p.type === 'fabbay' ? 100 : p.type === 'reactor' ? 150 : p.type === 'radar' ? 5 : 1);

/**
 * The far end of the hull, a column at a time, for as long as it would still hold itself up with `trimTo` to spare. It
 * waits for a column to go before it starts the next: pulled from under what is left of one, the rest falls off unpaid.
 * A bay in the way goes first, for a want it cannot do without, if it has bays to spare; if not it stops there.
 */
function trim(need, h, hard) {
  const out = [];
  const gone = new Set();
  let got = 0;
  const colFore = (p) => fore(colOf(p.type, cellOf(p.id).x));
  const hullParts = parts.filter((p) => !(p.tags.length > 0 && tagOf(p.tags[0]).ghost) && colFore(p) > trimMin);
  if (hullParts.some((p) => state.sold[p.id] && state.trimmed[p.id])) return out;
  // The hull's parts by column, each in parts order: a column is one lookup, not a walk of the hull.
  const byCol = new Map();
  for (const p of hullParts) {
    const f = colFore(p);
    const list = byCol.get(f);
    if (list === undefined) byCol.set(f, [p]);
    else list.push(p);
  }
  for (let column = h.end; column > trimMin && got < need; column--) {
    const here = (byCol.get(column) ?? []).filter((p) => !state.sold[p.id]);
    if (here.length === 0) continue;
    const bays = parts.filter((p) => p.type === 'fabbay');
    const bay = bays.find((p) => Math.abs(colFore(p) - column) <= 3);
    if (bay) {
      gone.add(bay.id);
      if (hard && !state.bayMade[bay.id] && bays.length > minBays && liftNow(gone).times >= trimTo) {
        out.push({ id: bay.id, gives: 100 });
        state.trimmed[bay.id] = true;
      }
      break;
    }
    for (const p of here) gone.add(p.id);
    if (liftNow(gone).times < trimTo) break;
    for (const p of here) {
      out.push({ id: p.id, gives: worth(p) });
      got += worth(p);
      state.trimmed[p.id] = true;
    }
    break;
  }
  return out;
}

/** The parts to make to reach `target` from the living robot, nearest the robot first, or null. */
function route(target, gone) {
  if (target.touching) return [target];
  const cells = new Map();
  for (const p of gone) if (p.type === 'frame' || p.type === 'densebattery') cells.set(key(p.x, p.y), p);
  // Sternward first, by the way the hull faces, not by world left and right (a flipped hull went the other way round).
  const d = state.dir;
  const sx = colOf(target.type, target.x);
  const start = target.type === 'fabbay' ? [[sx - d, target.y - 1], [sx, target.y - 1], [sx + d, target.y - 1]] : [[sx - d, target.y], [sx + d, target.y], [sx, target.y - 1], [sx, target.y + 1]];
  const from = new Map();
  const queue = [];
  for (const [x, y] of start) {
    const p = cells.get(key(x, y));
    if (p && !from.has(p)) {
      from.set(p, null);
      queue.push(p);
    }
  }
  for (let i = 0; i < queue.length && i < 200; i++) {
    const p = queue[i];
    if (p.touching) {
      const path = [];
      for (let q = p; q; q = from.get(q)) path.push(q);
      path.push(target);
      return path;
    }
    for (const [dx, dy] of [[d, 0], [-d, 0], [0, 1], [0, -1]]) {
      const n = cells.get(key(p.x + dx, p.y + dy));
      if (n && !from.has(n)) {
        from.set(n, p);
        queue.push(n);
      }
    }
  }
  return null;
}

/** What the look wants, most wanted first: `{ id, cost, why, hard }`. */
function wants(gone, h, l) {
  const list = [];
  const open = new Set();
  const add = (p, why, hard, cost) => {
    if (open.has(p.id)) return;
    open.add(p.id);
    list.push({ id: p.id, cost: cost ?? p.create, why, hard, heal: p.heal });
  };
  const close = (p) => Math.max(Math.abs(colOf(p.type, p.x) - state.c.x), Math.abs(p.y - state.c.y));
  // What has a job on it already, or was found blocked, is out before any list below is cut short: looking every few
  // ticks, a cut list of propellers being made left none to order.
  const reach = gone.filter((p) => p.touching && !h.busy.has(p.id) && !(time - (state.blocked[p.id] ?? -1000) < blockWait));
  // 1: the keep, nearest the core first, cheapest first, under fire or not.
  const keep = reach.filter((p) => close(p) <= keepR && p.type !== 'reactor').sort((a, b) => close(a) - close(b) || a.create - b.create);
  for (const p of keep) add(p, 'keep', true);
  // 2: the air, when it would fall. On the short side, the deck first if a propeller has nothing to stand on.
  const props = reach.filter((p) => p.type === 'propeller' || (p.type === 'booster' && p.tags.length > 0 && p.tags[0] === 'l0'));
  const side = (p) => -l.short * fore(p.x);
  props.sort((a, b) => side(a) - side(b));
  const emergency = l.times < safe;
  const short = (to) => Math.ceil(((to - l.times) * self.mass * 9.81) / lift1) + 8;
  if (emergency) {
    for (const p of props.slice(0, Math.max(short(safe), 16))) add(p, 'lift', true);
    for (const p of reach.filter((q) => q.type === 'frame' && q.y === 1).slice(0, 8)) add(p, 'deck', true);
  }
  // 3: the link: the columns with the fewest rows joined, what is nearest the core first: a cut there loses it the most.
  // Past where the hull ends now is no link at all, and with lift to spare it is not worth going back for.
  // Under fire, only a link with `linkTip` columns or more past it: the bow tip, which every volley hits, it made again
  // fifty parts at a time and lost again within 25 s (2026-11-18, once it looked every few ticks).
  const linkFor = (q) => (l.times < wanted || fore(q.x) < h.end) && (h.end - fore(q.x) >= linkTip || calm(q.x));
  for (const n of h.necks.filter(linkFor).slice(0, 12)) {
    const near = reach.filter((p) => Math.abs(colOf(p.type, p.x) - n.x) <= 1 && p.y >= 1 && p.y <= 7 && p.type !== 'propeller');
    for (const p of near.sort((a, b) => a.create - b.create)) add(p, 'link', true);
  }
  // 4: reactors, what stands round one first.
  for (const p of gone.filter((q) => q.type === 'reactor')) {
    const round = reach.filter((q) => q.id !== p.id && q.x >= p.x - 2 && q.x <= p.x + 4 && q.y >= p.y - 2 && q.y <= p.y + 4);
    for (const q of round) add(q, 'round reactor', false);
    // Only in a calm region (2026-11-11): made under fire next to the core, three went off in the keep in one duel, with
    // about 150 parts sold to pay for them.
    if (p.touching && round.length === 0 && calm(colOf(p.type, p.x))) add(p, 'reactor', false);
  }
  // 5: bays, the nearest first, in calm regions, if the way there is worth it.
  const bays = gone.filter((p) => p.type === 'fabbay' && time - (state.heat[regionOf(colOf(p.type, p.x))] ?? -1000) > bayQuiet).sort((a, b) => fore(a.x) - fore(b.x));
  // Once it has sold a bay, the only money for one is the next bay: it sold 80s to pay 50s, six in a row, and walked its
  // bays down the hull.
  for (const p of remake > 0 && h.dense.length > bayDense && !state.baySold && time - state.bayAt >= bayGap ? bays : []) {
    // A bay being made is on its way: the next one is wanted (one at a time with the old one job, 2026-11-18).
    if (h.busy.has(p.id)) continue;
    const path = route(p, gone);
    if (path && h.busy.has(path[0].id)) break;
    if (!path) continue;
    // A bay whose cells were found blocked waits, and the next one is tried: the ghost a shot bay held lies on the deck
    // where the bay was, a robot of its own, and it can lie there for minutes. Wanted first, it kept every other lost
    // bay waiting (the left seat, 2026-11-11: three bays lost at 110 and 160 s, none made again until 245 s, and 13
    // batteries sold at 117 s for one it could not make).
    if (time - (state.blocked[path[0].id] ?? -1000) < blockWait) continue;
    const bill = path.reduce((n, q) => n + q.create, 0) - p.create;
    if (bill > routeMax) continue;
    // Made only once it can pay for it whole: held idle at 1 percent, a bay it cannot heal does nothing.
    add(path[0], path.length > 1 ? 'way to bay' : 'bay', false, path.length > 1 || bayHold <= 0 ? undefined : p.create + p.heal);
    break;
  }
  // 6: the air again, when it could do better, in calm regions.
  if (l.times < wanted) for (const p of props.filter((q) => calm(q.x)).slice(0, short(wanted))) add(p, 'lift', false);
  // 7: eyes, the radio, and what moves it.
  for (const p of reach) if (calm(p.x) && (p.type === 'radar' || p.type === 'radio' || p.type === 'booster')) add(p, 'eyes', false);
  return list;
}

/**
 * Heals what it may with what the tank holds over the wants. `bays0`: its own bays as `own` read them this look, or null
 * (a tick has 4 of `lost`, `own` and `spare`, past that they give null: read a fifth time, its bays were never healed).
 * Never a part in use (`busy`: a bay making, a propeller pushing, within the last second): heal() refuses it, and the
 * next look lists it again.
 */
function mend(free, spare, h, bays0, mine) {
  let left = free;
  const list = mine ?? own({ near: self.pos, most: 80 }) ?? [];
  // Bays only with `bayMend` on: since a bay holding a ghost can be healed (2026-11-26), one here cost the right seat
  // its twin duel (won at 303 s before, lost at 402 s with bays mended).
  const hurt = list.filter((p) => p.health < 0.95 * p.maxHealth && !h.busy.has(p.id) && !(p.busy > 0) && !(p.type === 'fabbay' && (bayMend === 0 || state.hold[p.id]))).sort((a, b) => b.maxHealth / Math.max(1, b.juice) - a.maxHealth / Math.max(1, a.juice));
  let money = spare;
  for (const p of hurt) {
    if (left <= 0 || money < 0.05) break;
    // Only what it has over the float: a heal left to itself runs the tank dry.
    const pay = Math.min(p.heal, money);
    const share = p.health / p.maxHealth;
    if (heal(p.id, share + ((1 - share) * pay) / Math.max(p.heal, 1e-6)).ok) {
      left--;
      money -= pay;
    }
  }
  if (bayMend > 0 && left > 0 && money > 2) {
    const bays = bays0 ?? (mine ? mine.filter((q) => q.type === 'fabbay') : own({ of: 'fabbay' })) ?? [];
    for (const p of bays.filter((q) => !state.hold[q.id] && q.health < bayHeal * q.maxHealth && calm(colOf(q.type, cellOf(q.id).x)) && !h.busy.has(q.id) && !(q.busy > 0))) {
      if (left <= 0) break;
      if (heal(p.id, bayHeal).ok) left--;
    }
  }
}

/** A held ghost's part (tags `ga0` and on): not the hull's. */
const ghostPart = (p) => p.tags !== undefined && p.tags.length > 0 && tagOf(p.tags[0]).ghost;

/**
 * Mends what is hurt and not in use, all over the hull: the core, reactors (one at 3 health goes off at the first
 * blast), the keep, what lifts and moves it and its eyes, then the rest, most hurt first. Plates are `plates` and bays
 * are never healable. Frames and batteries cost almost nothing to heal (half a juice a frame from nothing) and every
 * part in a blast's way halves it: a frame kept whole is one that is still there for the next one. What the tank
 * cannot pay it sells for, up to `careSell` juice a minute. Returns what is left and what it wants sold.
 */
function tend(mine, h, l, going, money, free, need, room) {
  const byId = new Map(parts.map((p) => [p.id, p]));
  const rank = (q) => {
    if (q.type === 'core') return 0;
    if (q.type === 'reactor') return 1;
    const c = cellOf(q.id);
    if (Math.max(Math.abs(c.x - state.c.x), Math.abs(c.y - state.c.y)) <= keepR) return 2;
    if (q.type === 'propeller' || q.type === 'booster' || q.type === 'radar' || q.type === 'radio') return 3;
    return 4;
  };
  const hurt = mine.filter((q) => {
    if (q.health <= 0 || q.health >= careAt * q.maxHealth || q.busy > 0 || q.type === 'armorplate' || q.type === 'fabbay') return false;
    if (h.busy.has(q.id) || going.has(q.id) || state.sold[q.id] || state.rest[q.id]) return false;
    const p = byId.get(q.id);
    return p !== undefined && !ghostPart(p);
  });
  hurt.sort((a, b) => rank(a) - rank(b) || a.health / a.maxHealth - b.health / b.maxHealth);
  let want = 0;
  for (const q of hurt) {
    if (free <= 0) break;
    if (money < Math.max(0.05, q.heal)) {
      // Sold for only while nothing else is wanted: what it makes comes first.
      if (need > 0) break;
      if (room.left < q.heal) break;
      room.left -= q.heal;
      want += q.heal;
      continue;
    }
    // A refused order counts against the tick's 16 too.
    free--;
    if (heal(q.id, 1).ok) money -= q.heal;
  }
  return { money, free, need: want };
}

/**
 * Parts at rest: kept switched off (`set` to 0 on every look; a sleeping script's orders hold), healed once the
 * engine says they can be (`busy` 0), and let go when whole, a moment after the heal went in, or after `restFor` s.
 * On a look over the whole hull (`mine`) it picks more: hurt under `restAt`, in use, with an input that switches it
 * off (`throttle`, `on`), and others to do its job: a lift strip's propeller while it still holds `restLift` times its
 * weight level, at most `restStrip` of a strip, else while `restPeers` others of its group (its first tag, or its
 * type) still work. Never while it would fall. Returns the orders left.
 */
function rested(mine, h, money, free, need, room, read) {
  let want = 0;
  if (rest <= 0) return { free, money, need: want };
  let ids = Object.keys(state.rest);
  if (mine) {
    const byId = new Map(parts.map((p) => [p.id, p]));
    const atRest = new Set(ids);
    const groupOf = (p) => (p.tags.length > 0 ? p.tags[0] : p.type);
    const work = {};
    for (const p of parts) {
      if (ghostPart(p) || atRest.has(p.id)) continue;
      const g = groupOf(p);
      work[g] = (work[g] ?? 0) + 1;
    }
    const strip = {};
    for (const id of ids) {
      const p = byId.get(id);
      if (p && lifter(p)) strip[p.tags[0]] = (strip[p.tags[0]] ?? 0) + 1;
    }
    // Only as many as the tank, and what it may sell for mending, can heal once they may be.
    let left = money + (need > 0 ? 0 : room.left);
    // Hurt bays stay on the list whether making or holding: rest is a luxury, and it stops at the first hurt part it
    // cannot pay for, so once a bay is badly hurt and dear, nothing rests. Tuned when a bay was always in use (it was
    // on this list by accident); with bays left off once one holding a ghost could be healed (2026-11-26), it rested
    // all fight and lost its twin duel from the right seat (303 s win, then 339 s loss).
    const hurt = mine.filter((q) => (q.busy > 0 || q.type === 'fabbay') && q.health > 0 && q.health < restAt * q.maxHealth && !atRest.has(q.id) && !h.busy.has(q.id) && !(time - (state.restNo[q.id] ?? -1000) < 10));
    hurt.sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
    for (const q of hurt) {
      if (atRest.size >= restMax || left < q.heal) break;
      const p = byId.get(q.id);
      if (!p || ghostPart(p) || !p.spec || !p.spec.in) continue;
      const ch = p.spec.in.throttle !== undefined ? 'throttle' : p.spec.in.on !== undefined ? 'on' : null;
      if (ch === null) continue;
      const g = groupOf(p);
      // A throttle that is not lift pushes it along: it rests on its own whenever the helm does not push that way.
      if (ch === 'throttle' && !lifter(p) && restSide <= 0) continue;
      if (lifter(p)) {
        if ((strip[g] ?? 0) >= restStrip) continue;
        const without = new Set([...atRest, q.id]);
        if (liftNow(without).times < restLift) continue;
        strip[g] = (strip[g] ?? 0) + 1;
      } else if ((work[g] ?? 0) - 1 < restPeers) continue;
      work[g] = (work[g] ?? 0) - 1;
      atRest.add(q.id);
      state.rest[q.id] = { at: time, ch, healed: -1 };
      left -= q.heal;
    }
    ids = [...atRest];
  }
  if (ids.length === 0) return { free, money, need: want };
  // From this look's read: parts picked to rest on this look are in it, as `mine` is the whole hull then.
  const info = new Map(read.filter((q) => state.rest[q.id]).map((q) => [q.id, q]));
  for (const id of ids) {
    const r = state.rest[id];
    const q = info.get(id);
    if (!q || q.health <= 0) {
      delete state.rest[id];
      continue;
    }
    const whole = q.health >= 0.98 * q.maxHealth;
    if (whole || (r.healed >= 0 && time - r.healed > 0.3) || time - r.at > restFor) {
      if (!whole) state.restNo[id] = time;
      delete state.rest[id];
      continue;
    }
    set(id, r.ch, 0);
    // Paid from what the tank holds now: an order it cannot pay is refused, and counts against the tick's 16.
    if (r.healed < 0 && !(q.busy > 0) && free > 0) {
      if (money < q.heal) {
        // Sold for, as `tend` sells, while nothing else is wanted.
        if (need === 0 && room.left >= q.heal) {
          room.left -= q.heal;
          want += q.heal;
        }
        continue;
      }
      free--;
      if (heal(id, 1).ok) {
        r.healed = time;
        money -= q.heal;
      }
    }
  }
  return { free, money, need: want };
}

// `lost()`'s last answer, and the parts it had then (that look's `parts`).
let LOST = null; // { parts, list }

/**
 * `lost()`, or its last answer again while the robot has the same parts it had then, id for id. What it lists, and
 * which of them touch, is its live parts and nothing else: it has no decouplers to cut a face, it makes no parts of its
 * own, and its bays' grips hold only what is in their hollows, which no part of the hull is (a copy a bay holds is
 * never listed). A look still spends its scan on it (`lost({ of: [] })` lists nothing), so the scans after it give
 * null on the same ticks as before.
 */
function lostNow() {
  const was = LOST === null ? null : LOST.parts;
  if (was !== null && LOST.list !== null && was.length === parts.length) {
    let i = 0;
    for (; i < parts.length; i++) {
      const a = parts[i];
      const b = was[i];
      if (a !== b && a.id !== b.id) break;
    }
    if (i === parts.length) {
      LOST.parts = parts;
      return lost({ of: [] }) === null ? null : LOST.list;
    }
  }
  const list = lost();
  LOST = { parts, list };
  return list;
}

function think() {
  const gone = (lostNow() ?? []).filter((p) => !state.sold[p.id] && p.tags[0]?.charAt(0) !== 'j');
  const seen = {};
  for (const p of gone) {
    seen[p.id] = true;
    if (state.seen[p.id]) continue;
    state.heat[regionOf(colOf(p.type, p.x))] = time;
  }
  state.seen = seen;
  const work = jobs();
  // What is being scrapped is money already: counted as nothing, it sold 32 batteries for a bay that wanted 21.
  let hold = tank();
  for (const j of work.jobs) if (j.kind === 'scrap') hold += state.due[j.part] ?? 0;
  const h = hull();
  h.busy = new Set(work.jobs.map((j) => j.part));
  // Where the keep has holes: what it lost there, and plates shot to nothing that are still on the books this tick.
  const holes = gone.filter((p) => Math.max(Math.abs(p.x - state.c.x), Math.abs(p.y - state.c.y)) <= keepR).map((p) => ({ x: p.x, y: p.y }));
  // Lift as it will be once what is being scrapped is off.
  const going = new Set(work.jobs.filter((j) => j.kind === 'scrap').map((j) => j.part));
  const l = liftNow(going);
  let free = work.free;
  // Under `safe`, nothing heavy that holds no one up: on the ground after a chop (Logan's replay 2026-11-02-211337) it
  // put plates and a reactor back on the heavy end, and the lift it could hold level fell from 0.54 to 0.41 of its
  // weight. A part whose cell was blocked (under the ground) waits `blockWait` s: it asked for one 780 times.
  const heavy = (id) => (id.startsWith('armorplate') && dead(cellOf(id))) || id.startsWith('reactor');
  const wish = wants(gone, h, l).filter((w) => !h.busy.has(w.id) && !(time - (state.blocked[w.id] ?? -1000) < blockWait) && !(l.times < safe && heavy(w.id)));
  // The plates of the keep, once what is lost there is back.
  // The whole hull as `own` reads it, every `careEvery` ticks: what to mend and what to rest (one read for all).
  const mine = care > 0 || rest > 0 ? (frame - state.careAt >= careEvery ? own({}) : null) : null;
  if (mine) state.careAt = frame;
  // Else one read for all this look needs: plates, bays, parts at rest. A tick has 4 of `lost`, `own` and `spare`, and
  // a fifth gives null: read apart, with bays mended, `spare` was the fifth, and it sold nothing.
  const some = mine ?? own({ of: ['armorplate', 'fabbay', ...Object.keys(state.rest)] });
  const read = some ?? [];
  // Bays held idle to be healed (`bayHold`): healed from the tank before any want (what it kept for them is theirs),
  // and let build once whole, or after `bayWait` s whatever their health. What healing them still costs is kept out of
  // what the wants below may spend, but for the keep and the air.
  let reserve = 0;
  let holdNeed = 0;
  const byBay = new Map(read.filter((q) => q.type === 'fabbay').map((q) => [q.id, q]));
  for (const id of Object.keys(state.hold)) {
    const k = state.hold[id];
    const q = byBay.get(id);
    if (!some) {
      reserve += k.heal;
      continue;
    }
    if (!q || q.health <= 0) {
      delete state.hold[id];
      continue;
    }
    if (q.health >= bayReady * q.maxHealth || time - k.at > bayWait) {
      set(id, 'make', 1);
      delete state.hold[id];
      continue;
    }
    set(id, 'make', 0);
    k.heal = q.heal;
    // A heal under way (it pays as it goes), or the second after the tick it worked as it landed.
    if (h.busy.has(id) || q.busy > 0 || free <= 0) {
      reserve += q.heal;
      continue;
    }
    const pay = Math.min(q.heal, hold);
    if (pay < 0.05) {
      holdNeed += q.heal;
      continue;
    }
    const share = q.health / q.maxHealth;
    free--;
    if (heal(id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6)).ok) {
      hold -= pay;
      holdNeed += q.heal - pay;
    }
  }
  for (const id of Object.keys(state.coming)) reserve += state.coming[id].heal;
  reserve = Math.max(0, Math.min(reserve, hold));
  const plates = [];
  if (!wish.some((w) => w.why === 'keep')) {
    for (const p of read.filter((q) => q.type === 'armorplate')) {
      if (p.health <= 0) holes.push(cellOf(p.id));
      else if (p.health < plateAt * p.maxHealth && !h.busy.has(p.id) && !(p.busy > 0)) plates.push(p);
    }
    plates.sort((a, b) => a.health - b.health);
  }
  // Bays still standing, nearest the core first: a bay kept is cheaper than a bay made, and it never stops firing. One
  // making (`busy`) cannot be healed: it is not sold for either, and waits for a look it is not.
  const mend2 = [];
  let bayList = null;
  if (bayMend > 0 && !wish.some((w) => w.why === 'keep') && h.dense.length > bayDense) {
    bayList = some ? [...byBay.values()] : null;
    for (const p of bayList ?? []) {
      if (p.health >= bayMend * p.maxHealth || h.busy.has(p.id) || state.hold[p.id]) continue;
      if (!(p.busy > 0)) mend2.push(p);
      else if (bayRest > 0 && Object.keys(state.hold).length < bayRest) {
        // Building, it is in use and cannot be healed: held idle (what it has built it keeps), healed, then let go on.
        set(p.id, 'make', 0);
        state.hold[p.id] = { at: time, heal: p.heal };
      }
    }
    mend2.sort((a, b) => fore(cellOf(a.id).x) - fore(cellOf(b.id).x));
  }
  // What it can pay for now it makes; what it cannot, it sells for, and the sale is kept for that want.
  // What the held bays' heals will take is not the wants' to spend, but for the keep and the air.
  let money = hold - reserve;
  const made = {};
  let need = holdNeed;
  let hard = false;
  let why = holdNeed > 0 ? 'bay heal' : '';
  for (const w of wish) {
    const purse = w.hard ? money + reserve : money;
    if (free > 0 && purse >= w.cost) {
      const done = build(w.id);
      if (done.ok) {
        money -= w.cost;
        if (money < 0) {
          reserve += money;
          money = 0;
        }
        free--;
        state.made[w.id] = time;
        made[w.why] = (made[w.why] ?? 0) + 1;
        if (w.id.startsWith('fabbay')) {
          state.bayMade[w.id] = true;
          if (bayHold > 0) state.coming[w.id] = { at: time, heal: w.heal };
          state.bayAt = time;
        }
      } else if (done.why === 'blocked') state.blocked[w.id] = time;
      continue;
    }
    if (purse < w.cost) {
      // A dear part whose cell is blocked is not sold for (2026-11-18): the ghost a shot bay at the bow tip held lay in
      // its cell all fight, and it sold 18 batteries for that bay at 45 s and held the juice idle until 190 s.
      if (w.cost >= dear && free > 0) {
        const lp = gone.find((g) => g.id === w.id);
        const fits = lp ? canMake({ part: lp.type, x: lp.x, y: lp.y, rot: lp.rot }) : null;
        free--;
        if (fits && !fits.ok && fits.why === 'blocked') {
          state.blocked[w.id] = time;
          continue;
        }
      }
      need += w.cost;
      hard = hard || w.hard;
      if (why === '') why = w.why;
      if (need > 60) break;
    }
  }
  // A plate it cannot pay to heal is a want it sells for, as a bay's mending is: with no float in the tank, the plates of
  // a keep made again stayed at 1 percent.
  let plateNeed = 0;
  for (const p of plates) {
    if (free <= 0) break;
    if (money < 0.05) {
      if (need + plateNeed > 60) break;
      plateNeed += p.heal;
      continue;
    }
    const pay = Math.min(p.heal, money);
    const share = p.health / p.maxHealth;
    if (heal(p.id, share + ((1 - share) * pay) / Math.max(p.heal, 1e-6)).ok) {
      money -= pay;
      free--;
    }
  }
  if (plateNeed > 0) {
    need += plateNeed;
    if (why === '') why = 'keep plates';
  }
  for (const p of mend2) {
    const pay = Math.min(p.heal, 25);
    if (free <= 0) break;
    if (money < pay) {
      need += pay;
      if (why === '') why = 'mending bays';
      if (need > 60) break;
      continue;
    }
    const share = p.health / p.maxHealth;
    if (heal(p.id, share + ((1 - share) * pay) / Math.max(p.heal, 1e-6)).ok) {
      money -= pay;
      free--;
      h.busy.add(p.id);
    }
  }
  // What else is hurt and can be healed now, and what is in use and can be spared a second to be healed.
  // What it may still sell for mending this minute (`careSell`), shared by both.
  state.spent = state.spent.filter((s) => time - s[0] < 60);
  const room = { left: careSell - state.spent.reduce((n, s) => n + s[1], 0) };
  const cared = mine && care > 0 ? tend(mine, h, l, going, money, free, need, room) : { money, free, need: 0 };
  money = cared.money;
  free = cared.free;
  const after = rested(mine, h, money, free, need, room, read);
  free = after.free;
  money = after.money;
  const mending = cared.need + after.need;
  if (mending > 0) {
    state.spent.push([time, mending]);
    need += mending;
    if (why === '') why = 'mending';
  }
  const short = need + float - money;
  // Under its own weight: what lifts it most, sold whatever the tank holds (`lighten`).
  if (l.times < 1) state.under ??= time;
  else state.under = null;
  const light = l.times < 1 ? lighten(l, time - state.under >= bayWeight, going) : [];
  if ((short > 0 || light.length > 0) && free > 0) {
    let n = 0;
    // Never what would cut it in two (Logan's replay 2026-11-02-225238): falling, it sold the spar a battery at a time
    // from column 80 in to 15, and the hull broke off twice with its propellers; then three plates of the keep's wall,
    // all that still joined the core to the hull, and the core was left with 9 parts. All it would give up, best first,
    // less what `spare` says would part it, and from the top of that as much as the want needs.
    const offer = light.concat(short > 0 ? sell(Infinity, h, l, hard, need > 0, holes) : []).slice(0, 200);
    const may = new Set(spare(offer.map((s) => s.id)) ?? []);
    let got = 0;
    for (const s of offer) {
      if (free <= 0 || (got >= short && !s.light)) break;
      if (!may.has(s.id) || state.sold[s.id] || (!s.light && time - (state.made[s.id] ?? -1000) < keepMade)) continue;
      const done = scrap(s.id);
      if (done.ok) {
        state.sold[s.id] = true;
        state.due[s.id] = s.gives;
        if (s.id.startsWith('fabbay')) state.baySold = true;
        got += s.gives;
        free--;
        n++;
      } else if (done.why === 'too many orders this tick') break;
    }
    if (n > 0) log(`sell ${n} for ${light.length > 0 ? 'weight' : why || 'the float'}: lift ${l.times.toFixed(2)}, need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
  } else if (need === 0 && free > 0 && money > float) {
    mend(free, money - float, h, [...byBay.values()], mine);
  }
  state.busy = work.jobs.length > 0 || free < work.free;
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '') say(`made ${list}: lift ${l.times.toFixed(2)}, link ${h.worst}${h.necks.length > 0 ? ` at ${fore(h.necks[0].x)}` : ''}, tank ${money.toFixed(1)}, ${gone.length} lost`);
}

/**
 * A bay it made is held idle (`make` 0) from the first tick it is there: it works the tick it lands, before any script
 * can stop it, and that tick makes it busy for a second (the busy rule), but no more. Only while one is on its way,
 * so it looks every tick then. Given up 3 s after it was ordered (the job failed: the cell filled, or what it touched
 * went).
 */
function catchBays() {
  const ids = Object.keys(state.coming);
  if (ids.length === 0) return false;
  for (const id of ids) {
    const k = state.coming[id];
    if (parts.some((p) => p.id === id)) {
      set(id, 'make', 0);
      state.hold[id] = { at: time, heal: k.heal };
      delete state.coming[id];
    } else if (time - k.at > 3) delete state.coming[id];
  }
  return Object.keys(state.coming).length > 0;
}

function tick() {
  if (repairOn < 1) {
    sleep(30);
    return;
  }
  const coming = catchBays();
  if (frame >= state.wake) {
    // Quiet, a wake costs a look only if it lost a part (or `every` ticks have gone, for heals).
    // Parts at rest are switched off again on every look: a wake that did not look would let them go.
    const resting = Object.keys(state.rest).length > 0;
    if (state.busy || resting || parts.length !== state.n || frame - state.lookAt >= every) {
      state.lookAt = frame;
      think();
      state.n = parts.length;
    }
    state.wake = frame + (state.busy || Object.keys(state.rest).length > 0 ? fast : idle);
  }
  // A bay on its way (ordered on this look, or one before) is watched every tick.
  sleep(coming || Object.keys(state.coming).length > 0 ? 0 : Math.max(0, state.wake - frame - 1));
}
