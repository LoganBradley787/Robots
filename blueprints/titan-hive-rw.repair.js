// Repair of titan-hive-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot flies on whatever is left (it finds its propellers, bays and
// turrets again by tag when its parts change, so what is made back flies and fires). It looks every `busyEvery` ticks
// while jobs run and every `every` without, and ends each look with `sleep`: a job is a few ticks and lands the tick it
// is done, and a new part must touch one that has landed, so a well grows back a ring a look. Param `repair` 0 turns it
// all off.
//
// A flying box 115 cells long: a keep of 48 plates round the core in the middle of a block of frames, wings of
// propellers out to either side, 14 dart bays on top, two pod bays over the keep that keep a jammer's bubble on the
// core, three lasers over them, guns on the ends and the belly, four radars at the wing tips. Two of them stand 900 m
// apart and throw darts. Every dart flies at the core, so they all dig on one spot, from the side the enemy is on: what
// ends a Hive is a well into the keep with most of the ship still up (r against r, seeds 1 to 5: 86 to 114 s, 75
// percent of it left). What wins is the other well getting there first, so the darts must keep going: bays, and energy
// for them.
//
// What it makes, most wanted first:
// 0. The pod bays on the keep's roof, and the way to them: their jammer pods hide it, and seen it is tracked by every dart.
// 1. The keep: anything lost within `keepR` of the core goes back at once, the nearest the core first, under fire or
//    not. A blast is halved by every part in its way, whatever that part's health, and a dart bursts on the first part
//    it meets, so a part made at 1 percent keeps the next burst a cell further out. Its plates are healed to full (a
//    whole plate stops a burst), the inner ones first, and its frames near the core.
// 2. The eyes: the radars at the wing tips. Blind, the pilot sends no dart and aims no gun. Urgent only with under 2
//    standing: the pair at either tip sees all round.
// 3. Somewhere to keep energy: under `minStore` batteries the pilot never lets a dart go.
// 4. Staying up: lift held level (as the pilot flies, `liftNow`) under `safe` times its weight, the short wing first,
//    and the deck they stand on; and the short wing while holding level wastes over `evenAt` of its lift.
// 5. Dart bays at least `bayAway` from the core, nearest first, in calm regions, and healed to full: they are its only
//    way to kill. Under `fightBays` standing a lost one is wanted from all it has, paid by reactors down to
//    `bayReactors` (never batteries: the darts wait while the pool is low), and healed from all it has. With none
//    standing it is a hard want, and a pod bay is for sale too. A Hive's darts come one per bay, so the side that keeps
//    its bays digs the other's well first: on seeds 1 and 8 (rw on the left) the r cut its bays from 14 to 3 or 4 by
//    80 s while it made one back (bays were paid only over the float), kept its keep whole, and lost the dart race
//    with 3 bays to the r's 6 to 10. The r found it no more often than its twin (its radars saw the rw 474 ticks of
//    111 s, the r in its seat 817): darts on both sides fly mostly at where the other's darts came from.
// 6. More lift under `wanted`, then turrets, reactors and the rest of the hull, in calm regions.
// The first four may sell for what they need; the rest are paid only from what is over the `float`. A region
// (`region` cells along the hull) that lost a part in the last `quiet` s is not calm: what it makes there dies in the
// same volley.
//
// What it sells, a job each, so the big things first, and nothing before its first loss: one reactor for the float
// (it draws 3 to 4.6 kW of its 6) and spare propellers when calm; for a dart bay, reactors down to `bayReactors`; for the first four wants, batteries far from the keep down to `minDense`;
// for the keep near the core, a fourth reactor and its dart bays furthest out down to `minBays`. Falling, batteries
// down to `minStore`. Never what `spare` says would cut it in two.
//
// It once sold more and lost (`v2`, seed 2): two reactors and 27 batteries by 120 s, and its pool fell to 24 kJ of 73,
// so the pilot held its darts; it sent 271 darts to the r's 388 and lost its core at 179 s. Its offense is not for sale
// while the keep can be paid for otherwise.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 10, { min: 1, max: 60 }); // ticks between looks with no job running
// And with jobs running: what lands opens the next ring (a plate is 4 ticks). It looked every 30 ticks (10 while its
// keep was dug), on the half second its builds landed on when jobs waited for slots: with jobs landing the tick they are
// done, each ring of a well waited up to half a second for the next look.
const busyEvery = param('busyEvery', 3, { min: 1, max: 60 });
const keepR = param('keepR', 7, { min: 1, max: 30 }); // cells round the core that make the keep (its block is 15 wide)
const quiet = param('quiet', 4, { min: 0, max: 30 }); // s since a region lost a part before it counts as calm
const region = param('region', 10, { min: 1, max: 60 }); // cells along the hull to a region
const plateAt = param('plateAt', 0.9, { min: 0, max: 1 }); // share of health under which a plate of the keep is healed
const frameAt = param('frameAt', 0.5, { min: 0, max: 1 }); // and a frame of the keep within `deepR` + 1 of the core
const float = param('float', 40, { min: 0, max: 300 }); // juice it keeps in the tank ahead of need: what a volley takes from the keep
const minDense = param('minDense', 16, { min: 0, max: 40 }); // dense batteries it keeps (it has 40)
// Dense batteries it must have (6 kJ each): under this it makes them back whatever it must sell, a bay too. The pilot
// holds every dart while its pool is under 15 s of hover, about 35 kJ: stripped of its batteries (a pool of 1 kJ) a draft
// sat 90 s with its reactors full, its bays full, and never let a dart go.
const minStore = param('minStore', 10, { min: 0, max: 40 });
const minReactors = param('minReactors', 4, { min: 0, max: 5 }); // reactors it keeps when it sells for the float or a hard want
const deepReactors = param('deepReactors', 3, { min: 0, max: 5 }); // and for a well near the core
// Dart bays it keeps when it sells for a well near the core. 8 left it nothing to sell in its last 17 s (seed 4): tank
// empty, batteries and reactors at their floors, 7 bays, and the well went down to the core in one volley.
const minBays = param('minBays', 4, { min: 0, max: 14 });
// Cells from the core under which a lost dart bay is not made again: the four nearest stand in the scatter of every
// volley at the keep, and the three it made there for 152 died again (seed 4).
const bayAway = param('bayAway', 12, { min: 0, max: 60 });
const sellTo = param('sellTo', 1.45, { min: 1, max: 3 }); // times its weight in lift: in calm it sells propellers over this
const deepR = param('deepR', 3, { min: 1, max: 7 }); // cells round the core: a part lost this near is a well near the core
const siegeFor = param('siegeFor', 3, { min: 0, max: 30 }); // s after the keep last lost a part that it is being dug: it sells no propellers
const safe = param('safe', 1.2, { min: 1, max: 3 }); // times its weight in lift held level: under this, propellers are a hard want
const evenAt = param('evenAt', 0.04, { min: 0, max: 1 }); // share of its lift that holding level may waste before the short side is a hard want
const fightBays = param('fightBays', 10, { min: 0, max: 14 }); // dart bays under which a lost one is a hard want
const bayReactors = param('bayReactors', 3, { min: 0, max: 5 }); // reactors it keeps when it sells for a dart bay
// Reactors it keeps when it sells for a pod bay: 2 make 2.4 kW, over the hover's 2 kW of a ship worn to 2300 kg.
const podReactors = param('podReactors', 2, { min: 0, max: 5 });
const wanted = param('wanted', 1.35, { min: 1, max: 3 }); // times its weight: under this it makes propellers in calm regions
const bayMend = param('bayMend', 0.5, { min: 0, max: 1 }); // share of health under which a bay in a calm region is healed
const routeMax = param('routeMax', 12, { min: 0, max: 200 }); // juice it pays on a way to a bay or a radar
const blockWait = param('blockWait', 6, { min: 0, max: 120 }); // s before it tries again a part whose cell was blocked
const needMax = param('needMax', 120, { min: 10, max: 2000 }); // juice of wants it sells for in one look
const debug = param('debug', 0, { min: 0, max: 1 }); // 1 logs what it spent and sold, by what for, every 30 s

const LIFT = 120; // N, a propeller at full (propeller.json)
const G = 9.81;
// What a part sells for whole, near enough (the defs' `juice`, else their mass): `own` has the real figure.
const WORTH = { densebattery: 3, propeller: 1, frame: 1, armorplate: 5, fabbay: 100, reactor: 150, radar: 5, gun: 1, rotator: 1.5, laser: 20 };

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

function setup() {
  const core = parts.find((p) => p.type === 'core');
  state.c = cellOf(core.id);
  // Its own parts: what it was built with. A dart or a pod a bay holds is not for sale.
  state.base = {};
  for (const p of parts) state.base[p.id] = true;
  state.sold = {}; // what it gave up
  state.heat = {}; // region: when it last lost a part there
  state.seen = {}; // what was lost at the last look
  state.due = {}; // what a scrap under way will bring
  state.blocked = {}; // part: when its cell was last found blocked
  state.tally = {}; // what it made and sold since it last said so
  state.spent = {};
  state.got = {};
}

const blocked = (id) => time - (state.blocked[id] ?? -1000) < blockWait;
const away = (c) => Math.max(Math.abs(c.x - state.c.x), Math.abs(c.y - state.c.y));
const inKeep = (c) => Math.abs(c.x - state.c.x) <= keepR && c.y - state.c.y >= -keepR && c.y - state.c.y <= keepR;
const regionOf = (x) => Math.floor((x - state.c.x) / region);
const calm = (x) => time - (state.heat[regionOf(x)] ?? -1000) > quiet;
const mine = (p) => state.base[p.id] === true;
// Its own parts of a type, less those it is selling: a sale is a few ticks, and it looks again before it lands. One walk
// of `parts` a look for every type (a look asks for these ten times), walked again once it sells. Read only.
let KEPT = null;
const kept = (type) => {
  if (KEPT === null || KEPT.parts !== parts) {
    const by = new Map();
    for (const p of parts) {
      if (state.sold[p.id]) continue;
      const list = by.get(p.type);
      if (list === undefined) by.set(p.type, [p]);
      else list.push(p);
    }
    KEPT = { parts, by };
  }
  return KEPT.by.get(type) ?? [];
};
const darts = () => kept('fabbay').filter((p) => mine(p) && p.tags.length > 0 && p.tags[0].startsWith('bay')).length;

/**
 * Lift it can hold level as the pilot flies, as times its weight, the share of its lift that holding level wastes, and
 * which wing is short (`lprop` or `rprop`, '' for neither). The pilot runs every propeller of a wing at one throttle,
 * so the long wing idles down until the turns about the middle match: lift = short wing whole plus the long wing at the
 * share that balances it. Counted whole, a draft read 1.36 and made nothing while it sat on the ground for 26 minutes:
 * 132 propellers left of its middle and 91 right, and the turn to stay level took all it had (hurt replay, seed 3).
 */
function liftNow() {
  let m = 0;
  let mx = 0;
  // The propellers counted below, met on this walk: their column and first tag, in the order of `parts`. A propeller
  // it is selling counts as gone: it looks every few ticks, and counted until it went, the same excess lift sold
  // propellers again each look.
  const px = [];
  const pt = [];
  for (const p of parts) {
    if (p.type === 'propeller' && p.tags.length > 0 && !state.sold[p.id]) {
      px.push(cellOf(p.id).x);
      pt.push(p.tags[0]);
    }
    if (!mine(p)) continue;
    m += p.mass;
    mx += p.mass * cellOf(p.id).x;
  }
  const cx = mx / Math.max(m, 1e-9);
  // Each wing by its tag, its side by where it is: deployed flipped (the right seat of a duel) the `lprop` wing is on
  // the right. Read by tag alone, a flipped ship counted both wings as turning it wrong, so it never saw a short wing.
  let nl = 0;
  let nr = 0;
  let sl = 0;
  let sr = 0;
  for (let i = 0; i < px.length; i++) {
    const a = px[i] - cx;
    if (pt[i] === 'lprop') {
      nl++;
      sl -= a;
    } else if (pt[i] === 'rprop') {
      nr++;
      sr += a;
    }
  }
  let lt = 'lprop';
  let rt = 'rprop';
  if (sl + sr < 0) {
    [nl, nr, sl, sr, lt, rt] = [nr, nl, -sr, -sl, rt, lt];
  }
  // Each wing's turn at full, both counted the way they lift the ship level (a wing past the middle turns it wrong).
  sl = Math.max(sl, 0);
  sr = Math.max(sr, 0);
  let held = nl + nr;
  let short = '';
  if (sl > sr * 1.0001) {
    held = nr + (sl > 0 ? (nl * sr) / sl : 0);
    short = rt;
  } else if (sr > sl * 1.0001) {
    held = nl + (sr > 0 ? (nr * sl) / sr : 0);
    short = lt;
  }
  const whole = nl + nr;
  return { times: (held * LIFT) / (self.mass * G), waste: whole > 0 ? 1 - held / whole : 0, short, props: whole };
}

// The lost cells a route may go through, by cell: made once a look (`gone` is new every look), for every route it asks.
let ROUTES = { gone: null, cells: null };

/** The parts to make to reach `target` from the living robot, nearest the robot first, or null. */
function route(target, gone) {
  if (target.touching) return [target];
  if (ROUTES.gone !== gone) {
    const map = new Map();
    for (const p of gone) if (p.type === 'frame' || p.type === 'densebattery' || p.type === 'armorplate') map.set(key(p.x, p.y), p);
    ROUTES = { gone, cells: map };
  }
  const cells = ROUTES.cells;
  const from = new Map();
  const queue = [];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const p = cells.get(key(target.x + dx, target.y + dy));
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
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = cells.get(key(p.x + dx, p.y + dy));
      if (n && !from.has(n)) {
        from.set(n, p);
        queue.push(n);
      }
    }
  }
  return null;
}

/**
 * What the look wants, most wanted first: `{ id, cost, why, tier }`. `tier` is what it may sell for it (`sell`): 0
 * nothing, paid only from what it holds over the float; -1 nothing, paid only from what is over twice the float.
 */
function wants(gone, l) {
  const list = [];
  const open = new Set();
  const add = (p, why, tier) => {
    if (open.has(p.id)) return;
    open.add(p.id);
    list.push({ id: p.id, cost: p.create, why, tier });
  };
  const reach = gone.filter((p) => p.touching);
  // 0: the pod bays, and the way to them, before all else: they hide it. They stand on the keep's roof, 7 cells over the
  // core, so as part of the keep they came last, and a ship that keeps its core long enough to lose them never made
  // them again: seen every tick from then on, it was tracked by every dart (seed 10 right, 123 s to its death at 150).
  for (const p of gone.filter((q) => q.type === 'fabbay' && q.tags[0]?.startsWith('jam'))) {
    const path = route(p, gone);
    if (path) add(path[0], 'pods', 3);
  }
  // 1: the keep, nearest the core first (the bottom of the well), the cheapest first.
  const keep = reach.filter((p) => inKeep(p) && p.type !== 'laser').sort((a, b) => away(a) - away(b) || Math.hypot(a.x - state.c.x, a.y - state.c.y) - Math.hypot(b.x - state.c.x, b.y - state.c.y));
  for (const p of keep) add(p, 'keep', away(p) <= deepR ? 3 : 2);
  // 2: the eyes, and the way to them: worth selling for with under 2 radars standing (a pair at either wing tip sees
  // all round), else only in calm regions from what is over the float. Made whenever one went, the radars at the tip
  // facing the enemy cost 79 in a fight and died again each time (seed 4).
  const eyes = kept('radar').length;
  for (const p of gone.filter((q) => q.type === 'radar' && (eyes < 2 || calm(q.x)))) {
    const path = route(p, gone);
    if (path && path.reduce((n, q) => n + q.create, 0) - p.create <= routeMax) add(path[0], 'eyes', eyes < 2 ? 2 : 0);
  }
  // 3b: somewhere to keep energy, or it never lets a dart go (`minStore`). The nearest the core first.
  const store = kept('densebattery').length;
  if (store < minStore) {
    const cells = reach.filter((p) => p.type === 'densebattery').sort((a, b) => Math.abs(a.x - state.c.x) - Math.abs(b.x - state.c.x));
    for (const p of cells.slice(0, minStore - store)) add(p, 'store', 3);
  }
  // 4: the air, when it would fall: the short side first, and the deck under the propellers.
  const props = reach.filter((p) => p.type === 'propeller');
  const side = (p) => (l.short === '' ? 0 : p.tags[0] === l.short ? -1 : 1);
  props.sort((a, b) => side(a) - side(b) || a.y - b.y);
  const short = (to) => Math.ceil(((to - l.times) * self.mass * G) / LIFT) + 4;
  if (l.times < safe) {
    for (const p of props.slice(0, Math.max(short(safe), 12))) add(p, 'lift', 2);
    for (const p of reach.filter((q) => q.type === 'frame' && q.y === 2).slice(0, 8)) add(p, 'deck', 2);
  }
  // 4b: level: the short side's propellers while holding level wastes over `evenAt` of its lift.
  if (l.waste > evenAt) for (const p of props.filter((q) => side(q) < 0).slice(0, 24)) add(p, 'even', 2);
  // 5: dart bays in calm regions, the nearest the core first, and the way to one that hangs in the air. Under
  // `fightBays` standing it has nothing to kill with: a draft with none lived 1800 s and never fought again (hurt
  // replay, seed 3). Under it a lost bay is worth selling for (`sell`): reactors down to `bayReactors`, and with none
  // standing a pod bay too.
  const darting = darts();
  const bays = gone.filter((p) => p.type === 'fabbay' && p.tags[0]?.startsWith('bay') && calm(p.x) && Math.abs(p.x - state.c.x) >= bayAway).sort((a, b) => Math.abs(a.x - state.c.x) - Math.abs(b.x - state.c.x));
  for (const p of bays) {
    const path = route(p, gone);
    if (!path) continue;
    if (path.reduce((n, q) => n + q.create, 0) - p.create > routeMax) continue;
    // One whose next part was just found blocked (a dart's wreck in the hollow) is passed over for the next: it stopped
    // at the nearest bay before, so one blocked cell held up every bay for `blockWait`.
    if (blocked(path[0].id)) continue;
    // Paid from reactors, never batteries: v3 sold 26 for bays by 80 s, its pool fell under the 35 kJ the pilot keeps
    // back, and its darts waited (seed 5, right).
    add(path[0], path.length > 1 ? 'way to bay' : 'bay', darting === 0 ? 2 : darting < fightBays ? 1 : 0);
    break;
  }
  // 6: more lift, the turrets, reactors and the rest of the hull, in calm regions.
  if (l.times < wanted) for (const p of props.filter((q) => calm(q.x)).slice(0, short(wanted))) add(p, 'lift', 0);
  for (const p of reach) if (calm(p.x) && (p.type === 'rotator' || p.type === 'gun' || p.type === 'laser')) add(p, 'turret', 0);
  for (const p of reach) if (calm(p.x) && p.type === 'reactor') add(p, 'reactor', 0);
  // Batteries only up to `minDense`: past it the float sells them again.
  let more = minDense - store;
  for (const p of reach) if (calm(p.x) && (p.type === 'frame' || (p.type === 'densebattery' && more-- > 0))) add(p, 'hull', -1);
  return list;
}

/**
 * What it gives up, best first, as far as it may: `tier` 1 for any want and the float, 2 for a hard want (the keep, the
 * eyes, the air), 3 for the keep near the core (a well within `deepR`). `falling`: under its own weight held level, it
 * sells its batteries down to `minStore` too, and nothing more: its remedy is propellers at 0.5 each on the short wing.
 * Falling once sold its reactors down to 1 and its bays to none, and a wing hit lopsided reads falling for a moment in
 * most fights: 3 reactors went by 180 s, and it lost to the r at 250 s (seed 5).
 * Big things first: a reactor brings 150, a battery 3, a propeller 1. When jobs were few, each sale took one a part of
 * the keep could have had (a draft that sold batteries and propellers for the keep made 6 parts a look where it had 10
 * jobs, and starved); now each takes one of its 16 orders a tick, and what is not sold stays power for the darts.
 */
function sell(tier, falling, l, calmNow, fight, forBays, forPods, busy) {
  const out = [];
  // Never a part with a job on it (a heal): its scrap is refused, and the sale loop stops at the first refusal.
  const free = (p) => mine(p) && !state.sold[p.id] && !busy.has(p.id);
  const reactors = kept('reactor').filter(mine);
  let floor = tier >= 3 ? deepReactors : forBays ? Math.min(minReactors, bayReactors) : minReactors;
  if (forPods) floor = Math.min(floor, podReactors);
  const sellable = reactors.filter(free).sort((a, b) => Math.abs(cellOf(b.id).x - state.c.x) - Math.abs(cellOf(a.id).x - state.c.x));
  for (const p of sellable.slice(0, Math.max(0, reactors.length - floor))) out.push({ id: p.id, gives: WORTH.reactor, why: 'reactor' });
  // Batteries far from the core (those beside the keep are its cover, under the bays' hollows), and never for the float
  // alone: they hold the energy for its darts. Sold for the float, 25 of them by 90 s left a pool of 61 kJ, and the
  // darts wait while it is under 35 (seed 4).
  const dense = parts.filter((p) => p.type === 'densebattery' && free(p) && (falling || (tier >= 2 && Math.abs(cellOf(p.id).x - state.c.x) > keepR + 5)));
  dense.sort((a, b) => Math.abs(cellOf(b.id).x - state.c.x) - Math.abs(cellOf(a.id).x - state.c.x));
  const all = kept('densebattery').length;
  for (const p of dense.slice(0, Math.max(0, Math.min(dense.length, all - (falling ? minStore : minDense))))) out.push({ id: p.id, gives: WORTH.densebattery, why: 'battery' });
  // Propellers over `sellTo`, when calm: never while the keep is being dug. From the long side only, while it is
  // uneven; the top row first (nothing stands on a propeller), the furthest out first.
  if (calmNow && l.times > sellTo) {
    const n = Math.floor(((l.times - sellTo) * self.mass * G) / LIFT);
    const long = (p) => l.waste <= evenAt / 2 || (p.tags.length > 0 && p.tags[0] !== l.short);
    const props = parts.filter((p) => p.type === 'propeller' && free(p) && long(p));
    props.sort((a, b) => cellOf(b.id).y - cellOf(a.id).y || Math.abs(cellOf(b.id).x - state.c.x) - Math.abs(cellOf(a.id).x - state.c.x));
    for (const p of props.slice(0, n)) out.push({ id: p.id, gives: WORTH.propeller, why: 'propeller' });
  }
  // With no dart bay to fight with, one of its two pod bays: hidden but harmless, it can only draw.
  if (tier >= 2 && !falling && fight) {
    const pods = kept('fabbay').filter((p) => mine(p) && p.tags.length > 0 && p.tags[0].startsWith('jam'));
    for (const p of pods.filter(free).slice(0, Math.max(0, pods.length - 1))) out.push({ id: p.id, gives: WORTH.fabbay, why: 'pod bay' });
  }
  if (tier >= 3) {
    const bays = kept('fabbay').filter((p) => mine(p) && !inKeep(cellOf(p.id)));
    const far = bays.filter(free).sort((a, b) => Math.abs(cellOf(b.id).x - state.c.x) - Math.abs(cellOf(a.id).x - state.c.x));
    for (const p of far.slice(0, Math.max(0, bays.length - minBays))) out.push({ id: p.id, gives: WORTH.fabbay, why: 'bay' });
  }
  return out;
}

function think() {
  const gone = (lost() ?? []).filter((p) => !state.sold[p.id]);
  const seen = {};
  for (const p of gone) {
    seen[p.id] = true;
    if (state.seen[p.id]) continue;
    state.heat[regionOf(p.x)] = time;
    if (inKeep(p)) state.dug = time;
  }
  state.seen = seen;
  const work = jobs();
  const busy = new Set(work.jobs.map((j) => j.part));
  // `cash` is what the tank holds now, `money` that and what the sales under way will bring. Builds and heals are paid
  // from cash: a build ordered on a sale that has not landed is refused (`tank short`), and a heal on it stops short.
  let cash = tank();
  let money = cash;
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  const l = liftNow();
  // The orders it has left this tick (16), refused ones counted too.
  let free = work.free;
  const wish = wants(gone, l).filter((w) => !busy.has(w.id) && !blocked(w.id));
  const made = {};
  let need = 0;
  let tier = 0; // the most it may sell for what it cannot pay
  let fight = false; // a dart bay is wanted and it has none: a pod bay is for sale
  let forBays = false; // a dart bay is wanted and unpaid: reactors down to `bayReactors` are for sale
  let forPods = false; // a pod bay is wanted and unpaid: reactors down to `podReactors` are for sale
  let save = 0; // juice kept for an unpaid pod bay
  const darting = darts();
  let why = '';
  for (const w of wish) {
    // What can wait is paid only from what is over the float: a draft that sold for
    // bays spent 300 on six, made at 1 percent and shot away again, and had nothing for the keep when it was dug.
    // The rest of the hull (tier -1) only from twice the float: frames off the wings are little cover for the keep.
    const keepBack = Math.max(save, w.tier > 0 ? 0 : w.tier < 0 ? 2 * float : float);
    if (money - w.cost >= keepBack) {
      // Paid, but the sale for it has not landed: it waits a look or two.
      if (cash < w.cost || free <= 0) continue;
      const done = build(w.id);
      free--;
      if (done.ok) {
        money -= w.cost;
        cash -= w.cost;
        made[w.why] = (made[w.why] ?? 0) + 1;
        spend(w.why, w.cost);
      } else if (done.why === 'blocked') state.blocked[w.id] = time;
      continue;
    }
    if (w.tier > 0 && money < w.cost) {
      need += w.cost;
      tier = Math.max(tier, w.tier);
      if (why === '') why = w.why;
      // A pod bay costs 50, and a tank of 45 spent each look on what is cheap never got there (seed 10 right): what
      // comes after it leaves its price in the tank.
      if (w.why === 'pods') {
        forPods = true;
        save = Math.max(save, w.cost);
      }
      if (w.why === 'bay' || w.why === 'way to bay') {
        forBays = true;
        if (darting === 0) fight = true;
      }
      if (need > needMax) break;
    }
  }
  // The keep's plates and frames, the nearest the core first: a whole plate stops a blast, one at 1 percent none.
  const keep = (own({ near: self.pos, most: 260 }) ?? []).filter((p) => !busy.has(p.id) && !(p.busy > 0) && inKeep(cellOf(p.id)) && (p.type === 'armorplate' || p.type === 'frame'));
  // Frames only near the core: one at 1 percent halves a blast as well as a whole one, and the plates are what stops it.
  const mend = keep.filter((p) => p.health < (p.type === 'frame' ? (away(cellOf(p.id)) <= deepR + 1 ? frameAt : 0) : plateAt) * p.maxHealth).sort((a, b) => away(cellOf(a.id)) - away(cellOf(b.id)) || a.health / a.maxHealth - b.health / b.maxHealth);
  for (const p of mend) {
    if (free <= 0) break;
    if (money - save < p.heal) {
      need += p.heal;
      tier = Math.max(tier, 2);
      if (why === '') why = 'mending the keep';
      if (need > needMax) break;
    }
    const pay = Math.min(p.heal, cash - save);
    if (pay < 0.05) continue;
    const share = p.health / p.maxHealth;
    const done = heal(p.id, share + ((1 - share) * pay) / Math.max(p.heal, 1e-6));
    free--;
    if (done.ok) {
      money -= pay;
      cash -= pay;
      made.healed = (made.healed ?? 0) + 1;
      spend(p.type === 'frame' ? 'heal frames' : 'heal plates', pay);
    }
  }
  // Radars healed to full with what it has, as the eyes are made: one made comes out at 0.4 health, and a draft remade
  // them 20 times in a fight (seed 4). Then dart bays and pod bays standing, healed to full with what is over the float
  // in calm regions: one made comes out at 1.5 health and dies to the splash of any dart. Not one in use (`busy`: a radar
  // on, a bay making, within the last second): heal() refuses it, and the next look lists it again.
  if (free > 0 && cash - save > 0.5) {
    const kit = (own({ of: ['fabbay', 'radar'] }) ?? []).filter((q) => !busy.has(q.id) && !(q.busy > 0) && !state.sold[q.id] && q.health < (q.type === 'radar' ? 0.9 : bayMend) * q.maxHealth);
    const fewEyes = kept('radar').length <= 2;
    for (const p of kit.filter((q) => q.type === 'radar')) {
      if (free <= 0 || cash - p.heal < (fewEyes ? save : Math.max(save, float))) break;
      const done = heal(p.id, 1);
      free--;
      if (done.ok) {
        money -= p.heal;
        cash -= p.heal;
        made.healed = (made.healed ?? 0) + 1;
        spend('heal eyes', p.heal);
      }
    }
    const fewBays = darting < fightBays;
    for (const p of kit.filter((q) => q.type === 'fabbay' && calm(cellOf(q.id).x))) {
      if (free <= 0 || cash - p.heal < (fewBays ? save : Math.max(save, float))) break;
      const done = heal(p.id, 1);
      free--;
      if (done.ok) {
        money -= p.heal;
        cash -= p.heal;
        made.healed = (made.healed ?? 0) + 1;
        spend('heal bays', p.heal);
      }
    }
  }
  const short = need + float - money;
  const falling = l.times < 1;
  if (short > 0 && free > 0 && (need > 0 || gone.length > 0)) {
    const offer = sell(Math.max(falling ? 2 : 1, tier), falling, l, time - (state.dug ?? -1000) >= siegeFor, fight, forBays, forPods, busy).slice(0, 200);
    const may = new Set(spare(offer.map((s) => s.id)) ?? []);
    let got = 0;
    let n = 0;
    for (const s of offer) {
      if (free <= 0 || got >= short) break;
      if (!may.has(s.id)) continue;
      const done = scrap(s.id);
      free--;
      // Refused (cut off by a sale under way, or it would cut one off): the rest of the spare() list holds together
      // only sold whole and in order, so it stops here and asks spare() again next look. It went on past a refusal,
      // and could sell what held up a part it kept.
      if (!done.ok) break;
      state.sold[s.id] = true;
      KEPT = null;
      state.due[s.id] = s.gives;
      got += s.gives;
      n++;
      state.got[s.why] = (state.got[s.why] ?? 0) + s.gives;
    }
    if (n > 0) {
      const t = (state.tally.sold ??= { n: 0, got: 0, for: '' });
      t.n += n;
      t.got += got;
      t.for = why || 'the float';
    }
  }
  for (const k of Object.keys(made)) state.tally[k] = (state.tally[k] ?? 0) + made[k];
  // What it made and sold, once a second at most: it looks every few ticks while it works.
  if (time - (state.toldAt ?? -1) >= 1 && Object.keys(state.tally).length > 0) {
    state.toldAt = time;
    const t = state.tally;
    const list = Object.keys(t).filter((k) => k !== 'sold').map((k) => `${k} ${t[k]}`).join(', ');
    const sold = t.sold ? `sold ${t.sold.n} (${t.sold.got.toFixed(0)}) for ${t.sold.for}` : '';
    log(`${[list === '' ? '' : `made ${list}`, sold].filter((x) => x !== '').join('; ')}: lift ${l.times.toFixed(2)}, tank ${money.toFixed(1)}, ${gone.length} lost`);
    state.tally = {};
  }
  if (debug > 0.5 && time - (state.told ?? 0) >= 30) {
    state.told = time;
    const show = (o) => Object.keys(o).map((k) => `${k} ${o[k].toFixed(0)}`).join(', ');
    log(`spent: ${show(state.spent)}; sold: ${show(state.got)}`);
  }
}

/** What it paid, by what for: for the log. */
function spend(why, juice) {
  state.spent[why] = (state.spent[why] ?? 0) + juice;
}

function tick() {
  // Its first look on a tick of its own draw (`random` is seeded per robot): two of it in one world, spawned together,
  // look on different ticks.
  if (!state.started) {
    state.started = true;
    const wait = Math.floor(random() * every);
    if (wait > 0) {
      sleep(wait - 1);
      return;
    }
  }
  if (repairOn < 1) {
    sleep(every - 1);
    return;
  }
  think();
  // Jobs running (what it just ordered, a sale, a heal): it looks again as soon as they land.
  const running = (jobs()?.jobs.length ?? 0) > 0;
  sleep((running ? busyEvery : every) - 1);
}
