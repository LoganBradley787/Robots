// Repair of titan-shatter-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the king and the pilots fly on whatever is left. It looks every
// `busyEvery` ticks while jobs run and every `every` without (a job is a few ticks and lands the tick it is done, and a
// new part must touch one that has landed, so a way to a lost part grows a cell a look), each robot on a tick of its
// own, and ends each look with `sleep`; while the king's cover is being hit it heals that cover every tick. Param
// `repair` 0 turns it all off.
//
// Shatter is 31 robots: a king (the main core: the match is lost with it) and 30 gunships it lets go on its first tick,
// each with its own pilot. Every one runs this script on its own parts (titan-shatter-rw.repair.js is the one to edit;
// the gunships' copies, titan-shatter-rw.g<N>.repair.js, are the same file, since the validator wants one file per
// script). A gunship has its own scope (`gN`), so it may make its own lost parts; the king may never make what it let go.
// The tanks are apart: what a gunship sells, that gunship spends.
//
// How Shatter-r fights with no arena (r against r, seeds 1 to 6: the left seat won 1 to 3, the right 4 to 6):
// - The two swarms meet in the middle and burn each other down in 15 to 60 s. A gunship ends with its core burned
//   through while whole (27 parts, both lasers), or after its propellers go and it lies on the ground. Up to a dozen
//   gunships of the side that wins come out of it with beams. Some seeds end with both swarms in a heap on the ground
//   where they woke, whole and charged, for good (seed 4).
// - Each king keeps 1200 m from the other and hides in a jammer's bubble, a pod every 5 s. Its pods burn out and are
//   destroyed. Its small reactor hangs on two pods (jam9, ja31): the 32nd pod burns out 160 s in, the reactor falls
//   away, and the king flies on its batteries until they are dry, about 375 s in, and falls (the crash ends it or not).
// - The king of the side that lost the melee lights its 52nd pod about 320 s in, and its hunters burn it within 10 s.
// So what wins is a king that does not run out of pods or power, and gunships that keep flying and come back armed.
//
// The king, most wanted first:
// 1. Power: a lost small reactor is made again (one at 1 percent gives its full 240 W), and the way to it. Its script
//    (titan-shatter-rw.king.js) never lights a pod `spare` says it cannot lose, so its reactor stays on.
// 2. The cover: what is lost round the core; healed every tick while hit.
// 3. Pods: a burnt pod is made again (1 juice), in the order the king lights them (its script starts over at the first
//    pod once past the last). A pod a part hangs on goes first. With fewer than `podsLow` pods on, pods are paid from
//    all it holds; past that they leave `reserve` in the tank.
// 4. Lift, short of `kingLift` times its weight; then the rest when calm.
// It sells for that: its roof first (with its pods made again they hold each other and the comb's walls), propellers
// past `kingSell` times its weight (a side at a time, so it stays level), batteries past `kingDense` once the pool has
// room for what one holds, and only for power or the cover the comb's other frames. A pod every 5 s is 0.2 juice a
// second: with its swarm lost, what it can sell keeps it hidden to about 560 s against the 4 to 6 gunships left
// (rw against r, seeds 3 and 6, left seat), where the r's king is burned at 320 s.
// A gunship, most wanted first:
// 1. Lift: a lost propeller, under fire too, the weaker side first (it starts at 1.48 times its weight: at five
//    propellers its pilot can barely lean). What it made is healed at the next look; what it made and lost before
//    that is not made again for `burnFor` s.
// 2. Its radar (it flies at what that and the radio show).
// 3. A turret: the rotator, then the laser, once it lost nothing for `quiet` s. Made at 1 percent, a laser burns a king
//    as well as a whole one. A gunship with no laser left makes one even under fire.
// 4. The rest when calm.
// It sells its decoupler, then frames that hold nothing (never a mount: one beside where a propeller, the radar or a
// turret goes), then batteries past `shipDense` once the pool has room for what one holds; a charged one only for a
// turret or when calm, only when the sale pays for what it lacks, and never with its small reactor gone. Never its
// core, reactor, lasers, rotators, radar, radio, gyro or propellers.
// Never what `spare` says would cut it in two.
// Both mend, once every `mendEvery` s and not while hit, every hurt part they keep under `mendAt` from what is over the
// float or reserve (a laser, small reactor or pod excepted: those work as well at 1 percent).
//
// For the any-number-of-jobs engine and the welder (2026-11-18). It looked every 30 ticks, on a tick off the old half
// second beat builds landed on, so a gunship under a beam made its propellers half a second apart, and a way to a lost
// radar or turret grew a cell a half second. Now:
// - It looks every `busyEvery` ticks while jobs run and every `every` without (31 robots run it, so the idle look stays
//   at 10), each robot from a tick of its own draw.
// - It counts every order against the 16 a tick, refused ones too (`jobs().free`, the medic's counted), keeping 4 for
//   sales; a build refused `busy` was read as no free slot and ended the look.
// - It pays builds and heals from what the tank holds now: it counted the sales under way as money and built on them,
//   refused `tank short`. What the sales under way will bring is taken off what it still sells for, and counts toward
//   the floor a build leaves in the tank (`reserve`, `float`), so it builds the look after it sold.
// - It never offers for sale a part that a lost part it wants would hang on (the king's roof frame over a burnt pod).
// - A part it ordered this look was taken for one made and lost before the look was out: nothing it made was ever
//   healed as made (a gunship's made radar or rotator stayed at 1 percent), and each was put under `burnFor` as it was
//   ordered, not when it was lost.
// - Each sale loop stops at the first refusal (the rest of a `spare()` list holds together only sold whole and in
//   order), it never offers for sale a part with a job on it or one it made and has not healed, and it counts what it
//   is selling as gone for lift and the battery floors.
// - It passes over a build refused `blocked` or `not touching` for `blockFor` s and one refused for anything else but
//   money (`cut off by a sale`) for `skipFor` s, for the next.
// - With fewer than `podsLow` pods on, the king pays for pods from all it holds, its reserve too: its bubble is what
//   hides it.
// - It says what it made and sold at most once a second.
// - What it sold blocked a way for good: a gunship sold the frame a lost turret's rotator goes on (it held nothing with
//   the turret gone) and could never make the turret again. Mounts are not sold, and a sold cell is made again when it
//   is the way to a lost part it wants.
// - A gunship with its lasers gone and its pool full had nothing it may sell for one (its batteries were charged): it
//   now sells a charged battery past `shipDense` for a turret or when calm, and only when that pays for what it lacks.
// - What it made and the rest are healed after the builds it wants, and never from what it is saving for one.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 10, { min: 1, max: 60 }); // ticks between looks with no job running
const busyEvery = param('busyEvery', 3, { min: 1, max: 60 }); // and with jobs running: a propeller is a tick, a laser 4
const quiet = param('quiet', 3, { min: 0, max: 30 }); // s since it lost a part before it counts as calm
const keepR = param('keepR', 1, { min: 1, max: 6 }); // cells round the king's core that make its cover
const reserve = param('reserve', 16, { min: 0, max: 100 }); // juice the king keeps for power and its cover: pods do not take it under this
const podsLow = param('podsLow', 4, { min: 0, max: 60 }); // pods on the king under which pods are paid from all it holds
const kingLift = param('kingLift', 1.6, { min: 1, max: 4 }); // the king's lift over its weight under which propellers come back under fire (it has 2.77)
const kingSide = param('kingSide', 0.7, { min: 0, max: 1 }); // share of a propeller side's start under which its propellers come back under fire
const kingSell = param('kingSell', 2.0, { min: 1, max: 4 }); // and over which it sells propellers
const kingDense = param('kingDense', 2, { min: 0, max: 4 }); // batteries the king keeps (it has 4)
const shipDense = param('shipDense', 1, { min: 0, max: 3 }); // batteries a gunship keeps (it has 3; a laser burns only over 1000 J, the core holds 600)
const float = param('float', 2, { min: 0, max: 50 }); // juice a gunship keeps in the tank ahead of need
const medicFor = param('medicFor', 3, { min: 0, max: 30 }); // s after the king's cover was last hit that it heals it every tick
const wayMax = param('wayMax', 6, { min: 0, max: 30 }); // cells it builds through to reach a lost part it wants
// s it does not offer again what `spare` turned down (it was 8: with a look every few ticks, one turned down only
// because a sale beside it was still running sat out 8 s).
const heldFor = param('heldFor', 2, { min: 0, max: 60 });
const blockFor = param('blockFor', 5, { min: 0, max: 60 }); // s a lost part found `blocked` or `not touching` is passed over
const skipFor = param('skipFor', 0.25, { min: 0, max: 60 }); // and one refused for another reason but money (`cut off by a sale`)
const mendEvery = param('mendEvery', 1, { min: 0.1, max: 30 }); // s between looks that mend every hurt part it keeps
const mendAt = param('mendAt', 0.9, { min: 0, max: 1 }); // share of full health under which a part not made is mended
// s it does not make again what it made and lost before it was healed: under a beam a gunship made the same propellers
// six times in 1.5 s (rw against r, seed 2, left seat), each one gone the tick after it landed.
const burnFor = param('burnFor', 4, { min: 0, max: 60 });

const SELL = 4; // orders a look leaves for sales
const LIFT = 120; // N, a propeller at full
const BATTERY = 6000; // J a dense battery holds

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
// A plain tag from `lost()`'s tags (`g3.lp` as well as `lp`). One pass with no closure: it runs for every propeller on
// every look of 31 robots, and in sort comparators.
const sideOf = (tags) => {
  let rp = false;
  for (let i = 0; i < tags.length; i++) {
    const q = tags[i];
    if (q === 'lp' || q.endsWith('.lp')) return 'lp';
    if (!rp && (q === 'rp' || q.endsWith('.rp'))) rp = true;
  }
  return rp ? 'rp' : '';
};
const podOf = (tags) => {
  for (const t of tags) {
    const m = t.match(/(?:^|\.)jam(\d+)$/);
    if (m) return Number(m[1]);
  }
  return -1;
};

let BP = new Map(); // id -> { id, type, x, y, tags }

function setup() {
  state.ready = false;
  state.next = -1;
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.live = null;
  state.blocked = {};
  state.skip = {};
  state.held = {};
  state.fresh = {}; // what it made, until healed
  state.burnt = {}; // part: until when it is not made again (made, then lost at 1 percent)
  state.spent = {};
  state.tally = {};
  state.toldAt = -100;
  state.tellAt = 0;
  state.mendAt = -100;
  state.hitAt = -100; // when it last lost a part it did not sell
  state.coverAt = -100; // the king: when its cover last lost health or a part
  state.coverHp = -1;
}

function learn() {
  const core = parts.find((p) => p.type === 'core');
  if (!core) return false;
  state.coreId = core.id;
  state.c = cellOf(core.id);
  state.king = parts.some((p) => p.type === 'jammer');
  BP = new Map();
  const all = parts.map((p) => ({ id: p.id, type: p.type, tags: p.tags })).concat((lost() ?? []).map((p) => ({ id: p.id, type: p.type, tags: p.tags })));
  state.had = { lp: 0, rp: 0 };
  for (const p of all) {
    const q = cellOf(p.id);
    BP.set(p.id, { id: p.id, type: p.type, x: q.x, y: q.y, tags: p.tags });
    if (p.type === 'propeller' && sideOf(p.tags) !== '') state.had[sideOf(p.tags)]++;
  }
  // The king's cover: what is within `keepR` cells of its core. Its reactor's ties: the pods it hangs on.
  state.cover = state.king ? all.filter((p) => p.id !== core.id && near(cellOf(p.id), state.c) <= keepR).map((p) => p.id) : [];
  state.inCover = new Set(state.cover);
  state.ties = {};
  for (const p of all) {
    if (p.type !== 'smallreactor') continue;
    const r = cellOf(p.id);
    for (const q of all) if (q.type === 'jammer' && near(cellOf(q.id), r) === 1 && (cellOf(q.id).x === r.x || cellOf(q.id).y === r.y)) state.ties[q.id] = true;
  }
  // A gunship's mounts: the frames beside where a propeller, radar, rotator or laser goes. With the turret shot off one
  // holds nothing, and sold it left the rotator nothing to be made on, for good (rw against r, seed 1: a gunship flew the
  // rest of the fight on one laser with the other side's turret lost and out of reach).
  state.mounts = new Set();
  if (!state.king) {
    const goes = new Set();
    for (const p of all) if (p.type === 'propeller' || p.type === 'radar' || p.type === 'rotator' || p.type === 'laser') goes.add(key(cellOf(p.id).x, cellOf(p.id).y));
    for (const p of all) {
      if (p.type !== 'frame') continue;
      const c = cellOf(p.id);
      if (SIDES.some(([dx, dy]) => goes.has(key(c.x + dx, c.y + dy)))) state.mounts.add(p.id);
    }
  }
  // The roof: the king's top row (its frames hold only pods under them).
  state.roof = Math.max(...all.map((p) => cellOf(p.id).y));
  state.ready = true;
  return true;
}

const near = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** The lost part to make first on the way to a lost `target` that does not touch: through lost cells, the nearest that touches. */
function wayTo(target, gone) {
  if (target.touching) return target;
  const seen = new Set([key(target.x, target.y)]);
  let queue = [target];
  for (let d = 1; d <= wayMax && queue.length > 0; d++) {
    const next = [];
    for (const p of queue) {
      for (let s = 0; s < 4; s++) {
        const k = key(p.x + SIDES[s][0], p.y + SIDES[s][1]);
        if (seen.has(k)) continue;
        seen.add(k);
        const q = gone.get(k);
        if (!q) continue;
        if (q.touching) return q;
        next.push(q);
      }
    }
    queue = next;
  }
  return null;
}

/** What the look wants made, most wanted first: `{ id, cost, why, hard, keep, type }` (`keep`: what it leaves in the tank). */
function wants(gone, now) {
  const list = [];
  const open = new Set();
  const add = (p, why, hard, keep) => {
    if (!p || open.has(p.id) || time < (state.burnt[p.id] ?? -1)) return;
    if (time - (state.blocked[p.id] ?? -1000) < blockFor || time - (state.skip[p.id] ?? -1000) < skipFor) return;
    open.add(p.id);
    list.push({ id: p.id, cost: p.create, why, hard, keep, type: p.type });
  };
  // Every lost part not sold, and those it can reach, sorted out by type in one pass (each list in lost() order).
  const sold = state.sold;
  const reach = [];
  const reactors = [];
  const cover = [];
  const jammers = [];
  const propellers = [];
  const radars = [];
  const rotators = [];
  const lasers = [];
  for (const q of gone.values()) {
    if (sold[q.id]) continue;
    const type = q.type;
    if (type === 'smallreactor') reactors.push(q);
    else if (type === 'radar') radars.push(q);
    else if (type === 'rotator') rotators.push(q);
    else if (type === 'laser') lasers.push(q);
    if (!q.touching) continue;
    reach.push(q);
    if (type === 'jammer') jammers.push(q);
    else if (type === 'propeller') propellers.push(q);
    if (state.inCover.has(q.id)) cover.push(q);
  }
  const calm = time - state.hitAt > quiet;
  if (state.king) {
    for (const p of reactors) add(wayTo(p, gone), 'power', true, 0);
    for (const p of cover) add(p, 'cover', true, 0);
    // Pods: from all it holds while it has few left (its bubble is what hides it), else over its reserve. Each pod's
    // number is read once, not in every comparison.
    const podKeep = now.pods < podsLow ? 0 : reserve;
    const podNo = new Map();
    for (const q of jammers) podNo.set(q, podOf(q.tags));
    const pods = jammers.sort((a, b) => (state.ties[b.id] ? 1 : 0) - (state.ties[a.id] ? 1 : 0) || podNo.get(a) - podNo.get(b));
    for (const p of pods) add(p, 'pod', true, podKeep);
    // Lift: short of `kingLift` times its weight, or a side under `kingSide` of what it had (one side's lift alone
    // rolls it over: stripped of its left propellers by hand it had 1.9 times its weight and fell), the weaker first.
    const lpShare = now.lp / Math.max(1, state.had.lp);
    const rpShare = now.rp / Math.max(1, state.had.rp);
    const short = now.lift < kingLift * now.weight || Math.min(lpShare, rpShare) < kingSide;
    const weak = lpShare <= rpShare ? 'lp' : 'rp';
    const props = short || calm ? propellers.sort((a, b) => (sideOf(a.tags) === weak ? 0 : 1) - (sideOf(b.tags) === weak ? 0 : 1)) : [];
    for (const p of props) add(p, 'lift', short, reserve);
    if (calm) for (const p of reach) if (p.type !== 'propeller' || now.lift < kingSell * now.weight) add(p, p.type, false, reserve);
    return list;
  }
  // A gunship: lift first, the weaker side first.
  const weak = now.lp / Math.max(1, state.had.lp) <= now.rp / Math.max(1, state.had.rp) ? 'lp' : 'rp';
  const props = propellers.sort((a, b) => (sideOf(a.tags) === weak ? 0 : 1) - (sideOf(b.tags) === weak ? 0 : 1));
  for (const p of props) add(p, 'lift', true, 0);
  for (const p of radars) add(wayTo(p, gone), 'eyes', now.radar === 0, 0);
  const bare = now.lasers === 0;
  if (calm || bare) {
    for (const p of rotators) add(wayTo(p, gone), 'turret', bare, 0);
    for (const p of lasers) add(wayTo(p, gone), 'turret', bare, 0);
  }
  if (calm) for (const p of reach) if (p.type !== 'densebattery' && p.type !== 'decoupler') add(p, p.type, false, float);
  return list;
}

/** What it may give up for `short` juice, best first (`spare` keeps what would cut it in two). */
function offers(why, live, now, busy, wanted, gap) {
  const out = [];
  // Never what a lost part it wants would hang on (the welder refuses a part that touches only one being sold).
  const holds = (id) => {
    const c = cellOf(id);
    for (let s = 0; s < 4; s++) if (wanted.has(key(c.x + SIDES[s][0], c.y + SIDES[s][1]))) return true;
    return false;
  };
  const ok = (id) => live.has(id) && !busy.has(id) && !state.sold[id] && !state.fresh[id] && time - (state.held[id] ?? -1000) >= heldFor && id !== state.coreId && !state.inCover.has(id) && !state.mounts.has(id) && !holds(id);
  const mine = [];
  for (const id of live) {
    const b = BP.get(id);
    if (b && ok(id)) mine.push(b);
  }
  const far = (a, b) => near(b, state.c) - near(a, state.c);
  const keepDense = state.king ? kingDense : shipDense;
  let dense = now.dense - keepDense;
  if (!state.king) {
    // A gunship: its decoupler, then frames that hold nothing (`spare` says which), the furthest from the core first.
    for (const b of mine) if (b.type === 'decoupler') out.push({ id: b.id, gives: 1 });
    for (const b of mine.filter((q) => q.type === 'frame' && near(q, state.c) > 1).sort(far)) out.push({ id: b.id, gives: 1 });
  }
  // Batteries only once the pool has room for what one holds: sold full, its charge is lost with it. A gunship sells one
  // charged for a turret (wanted only when calm or with no laser left) or when calm, and only when with the rest it pays
  // for what it is short of, and never with its small reactor gone (its charge is then all it flies on): the charge is
  // for the beams, and with the pool full a gunship that lost its lasers or two propellers had nothing else to sell and
  // flew the rest of the fight bare or listing.
  const others = out.reduce((n, o) => n + o.gives, 0);
  const sellable = Math.max(0, Math.min(dense, mine.filter((q) => q.type === 'densebattery').length));
  const charged = !state.king && now.reactors > 0 && (why === 'turret' || time - state.hitAt > quiet) && others + 3 * sellable >= gap;
  const room = self.energy.capacity - self.energy.stored >= BATTERY + 600 || charged;
  // A battery only once the pool has room for what it holds, never one still charged: its charge is a gunship's beams
  // (18.6 kJ in all, a laser takes 2400 W). Sold charged to make a propeller under fire, the gunships of the left seat
  // lost every melee of seeds 1 to 3 (rw against r: 1, 1 and 2 gunships left at 60 s against 10, 18 and 14).
  if (room) {
    for (const b of mine.filter((q) => q.type === 'densebattery').sort(far)) {
      if (dense <= 0) break;
      out.push({ id: b.id, gives: 3 });
      dense--;
    }
  }
  if (state.king) {
    // The roof first (the top row of frames, the furthest from the core first): with its pods made again they hold
    // each other and the comb's walls, and the roof holds nothing else. Then propellers past `kingSell`, one side then
    // the other, the outermost first, so it stays level. Then the comb's other frames, for power or the cover.
    for (const b of mine.filter((q) => q.type === 'frame' && q.y === state.roof).sort(far)) out.push({ id: b.id, gives: 1 });
    let props = Math.floor((now.lift - kingSell * now.weight) / LIFT);
    const lps = mine.filter((q) => q.type === 'propeller' && sideOf(q.tags) === 'lp').sort((a, b) => Math.abs(b.x - state.c.x) - Math.abs(a.x - state.c.x));
    const rps = mine.filter((q) => q.type === 'propeller' && sideOf(q.tags) === 'rp').sort((a, b) => Math.abs(b.x - state.c.x) - Math.abs(a.x - state.c.x));
    let l = now.lp;
    let r = now.rp;
    while (props > 0 && (lps.length > 0 || rps.length > 0)) {
      const b = (l >= r && lps.length > 0) || rps.length === 0 ? lps.shift() : rps.shift();
      if (sideOf(b.tags) === 'lp') l--;
      else r--;
      out.push({ id: b.id, gives: 1 });
      props--;
    }
    if (why !== 'power' && why !== 'cover') return out;
    for (const b of mine.filter((q) => q.type === 'frame' && q.y !== state.roof && near(q, state.c) > 2).sort(far)) out.push({ id: b.id, gives: 1 });
    return out;
  }
  return out;
}

/** The king's core and cover healed, every tick while hit: only what is hurt, has no job on it and is not in use. */
function medic() {
  if (tank() <= 0) return;
  const kit = own({ of: [state.coreId].concat(state.cover) }) ?? [];
  const work = jobs();
  const busy = new Set(work.jobs.map((j) => j.part));
  let left = work.free;
  const hurt = kit.filter((q) => q.health < q.maxHealth && !busy.has(q.id) && !(q.busy > 0));
  hurt.sort((a, b) => (a.id === state.coreId ? -1 : b.id === state.coreId ? 1 : a.health / a.maxHealth - b.health / b.maxHealth));
  for (const q of hurt) {
    if (left <= SELL) break;
    heal(q.id, 1);
    left--;
  }
}

/** One look. Returns whether it has jobs running or gave an order that took: then it looks again soon. */
function think() {
  const live = new Set();
  const now = { lift: 0, lp: 0, rp: 0, weight: self.mass * 9.81, dense: 0, reactors: 0, radar: 0, lasers: 0, pods: 0 };
  const selling = state.sold;
  const ps = parts;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    const id = p.id;
    live.add(id);
    // What it is selling counts as gone already, for lift and the battery floors.
    if (selling[id]) continue;
    const type = p.type;
    if (type === 'propeller') {
      now.lift += LIFT;
      const side = sideOf(p.tags);
      if (side !== '') now[side]++;
    } else if (type === 'densebattery') now.dense++;
    else if (type === 'smallreactor') now.reactors++;
    else if (type === 'radar') now.radar++;
    else if (type === 'laser') now.lasers++;
    else if (type === 'jammer') now.pods++;
  }
  // What went since the last look that it did not sell, nor burnt out (a pod): fire.
  if (state.live) {
    for (const id of state.live) {
      if (live.has(id) || state.sold[id]) continue;
      const b = BP.get(id);
      if (!b || b.type === 'jammer') continue;
      state.hitAt = time;
      if (state.fresh[id]) {
        state.burnt[id] = time + burnFor;
        delete state.fresh[id];
      }
      if (state.inCover.has(id) || id === state.coreId) state.coverAt = time;
    }
  }
  state.live = live;
  const gone = new Map();
  // Every lost cell, sold ones too: what it sold is never wanted for itself, but it is made again when it is the way to
  // a lost part it wants.
  for (const p of lost() ?? []) gone.set(key(p.x, p.y), p);
  const work = jobs();
  const busy = new Set();
  for (const j of work.jobs) busy.add(j.part);
  // What the sales under way will bring: not money yet, but taken off what it still sells for.
  let due = 0;
  for (const id of Object.keys(state.due)) {
    if (busy.has(id)) due += state.due[id];
    else delete state.due[id];
  }
  let money = tank();
  // The orders it has left this tick (16 less the medic's), refused ones counted too.
  let left = work.free;
  let oks = 0;
  const wish = wants(gone, now).filter((w) => !busy.has(w.id));
  const made = {};
  let need = 0;
  // What the first want it could not pay costs, with the floor it leaves, and the wants for the same reason after it up to
  // the first dear one (a turret is its rotator and its laser: sold for the rotator alone, the laser was never paid).
  let first = 0;
  let firstDone = false;
  let hard = false;
  let why = '';
  const make = (list) => {
    for (const w of list) {
      if (left <= SELL) return;
      // Paid from the tank now; the floor it keeps counts what the sales under way will bring.
      if (money >= w.cost && money + due - w.cost >= w.keep) {
        const done = build(w.id);
        left--;
        if (done.ok) {
          delete state.sold[w.id];
          state.fresh[w.id] = w.why;
          state.spent[w.why] = (state.spent[w.why] ?? 0) + w.cost;
          money -= w.cost;
          made[w.why] = (made[w.why] ?? 0) + 1;
          busy.add(w.id);
          oks++;
        } else if (done.why === 'blocked' || done.why === 'not touching') state.blocked[w.id] = time;
        else if (done.why === 'tank short') money = tank();
        else state.skip[w.id] = time;
        continue;
      }
      if (need === 0) first = w.keep;
      if (!firstDone && (need === 0 || w.why === why)) {
        first += w.cost;
        firstDone = w.cost >= 5;
      }
      need += w.cost;
      hard = hard || w.hard;
      if (why === '') why = w.why;
      if (need > 40) return;
    }
  };
  make(wish.filter((w) => w.hard));
  // Heals: what it made, then (the king) its cover, (a gunship) its propellers; once every `mendEvery` s, not while
  // hit, every hurt part it keeps. One scan.
  const mendNow = time - state.mendAt >= mendEvery && time - state.hitAt > quiet;
  if (mendNow) state.mendAt = time;
  const fresh = Object.keys(state.fresh).slice(0, 40);
  const kit = (mendNow ? own() : own({ of: fresh.concat(state.king ? [state.coreId].concat(state.cover) : ['propeller']) })) ?? [];
  const alive = new Set();
  for (const q of kit) alive.add(q.id);
  if (state.king) {
    let hp = 0;
    for (const q of kit) if (q.id === state.coreId || state.inCover.has(q.id)) hp += q.health;
    if (state.coverHp >= 0 && hp < state.coverHp - 0.01) state.coverAt = time;
    state.coverHp = hp;
  }
  for (const id of fresh) {
    if (alive.has(id) || busy.has(id)) continue;
    // Landed and gone before the next look: not made again for a while. A pod burns out.
    if (BP.get(id)?.type !== 'jammer') state.burnt[id] = time + burnFor;
    delete state.fresh[id];
  }
  const heals = [];
  for (const q of kit) {
    if (state.sold[q.id] || busy.has(q.id)) continue;
    if (q.health >= q.maxHealth) {
      delete state.fresh[q.id];
      continue;
    }
    // Propellers (15 health, a shell or a tick of beam) to full: cheap, and lift is what keeps a gunship up. A laser,
    // reactor or pod is left as it is: at 1 percent it works as well, and the juice is the bubble's or the turret's.
    if (q.type === 'laser' || q.type === 'smallreactor' || q.type === 'jammer') {
      delete state.fresh[q.id];
      continue;
    }
    // In use (`busy`: a propeller pushing, a radar on, within the last second): heal() refuses it. What it made stays
    // on `fresh` for a look it is not.
    if (q.busy > 0) continue;
    if (q.type === 'propeller') q.rank = 0;
    else if (q.id === state.coreId || state.inCover.has(q.id)) q.rank = 1;
    else if (state.fresh[q.id]) q.rank = 2;
    else if (q.health / q.maxHealth < mendAt) q.rank = 3;
    else continue;
    heals.push(q);
  }
  heals.sort((a, b) => a.rank - b.rank || a.health / a.maxHealth - b.health / b.maxHealth);
  let healed = 0;
  const keep = state.king ? reserve : float;
  const mend = (list, floor) => {
    for (const q of list) {
      if (left <= SELL) break;
      const pay = Math.min(q.heal, q.rank === 0 ? money : money - floor);
      if (pay < 0.02) continue;
      const share = q.health / q.maxHealth;
      const done = heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6));
      left--;
      if (done.ok) {
        state.spent['heal ' + q.type] = (state.spent['heal ' + q.type] ?? 0) + pay;
        money -= pay;
        healed++;
        oks++;
        busy.add(q.id);
      }
    }
  };
  // Propellers and the king's cover before the builds it wants when calm; what it made and the rest after them, and
  // never from what it is saving for a build it could not pay (a gunship sold two batteries for a laser and mended
  // with the juice, and the laser was never made).
  mend(heals.filter((q) => q.rank <= 1), keep);
  make(wish.filter((w) => !w.hard));
  mend(heals.filter((q) => q.rank >= 2), keep + need);
  if (healed > 0) made.healed = healed;
  // Sales: for what it could not pay and what it keeps in the tank, less what the sales under way will bring.
  let shortBy = need + keep - money - due;
  if (!state.king && shortBy <= 0 && money + due < float) shortBy = float - money - due;
  let sold = 0;
  let got = 0;
  if (shortBy > 0 && left > 0) {
    const wanted = new Set();
    for (const w of wish) {
      const c = cellOf(w.id);
      wanted.add(key(c.x, c.y));
    }
    const offer = offers(why, live, now, busy, wanted, first > 0 ? first - money - due : Infinity);
    // The king asks with every pod first: a sale must leave it whole as if every pod that can burn out had (r against
    // rw, seed 3: with its roof sold the pods held a wall of its comb, the pod there burnt out 328 s in, the wall and
    // its propellers broke away, and the king fell and crashed at 337 s, untouched by any beam).
    const pods = state.king ? parts.filter((p) => p.type === 'jammer').map((p) => p.id) : [];
    const asked = offer.length > 0 ? spare(pods.concat(offer.slice(0, 60).map((s) => s.id))) : [];
    const may = new Set(asked ?? []);
    if (asked) for (const s of offer) if (!may.has(s.id)) state.held[s.id] = time;
    for (const s of offer) {
      if (left <= 0 || got >= shortBy) break;
      if (!may.has(s.id)) continue;
      const done = scrap(s.id);
      left--;
      // The rest of a `spare()` list holds together only sold whole: a refused sale ends this look's selling.
      if (!done.ok) break;
      state.sold[s.id] = true;
      state.due[s.id] = s.gives;
      got += s.gives;
      sold++;
      oks++;
    }
  }
  // What it made and sold, at most once a second.
  const t = state.tally;
  for (const k of Object.keys(made)) t[k] = (t[k] ?? 0) + made[k];
  if (sold > 0) {
    t.sold = (t.sold ?? 0) + sold;
    t.for = why || (state.king ? 'the reserve' : 'the float');
  }
  if (time - state.toldAt >= 1 && Object.keys(t).length > 0) {
    state.toldAt = time;
    const list = Object.keys(t).filter((k) => k !== 'sold' && k !== 'for').map((k) => `${k} ${t[k]}`).join(', ');
    const sale = t.sold ? `sold ${t.sold} for ${t.for}` : '';
    log(`${[list === '' ? '' : `made ${list}`, sale].filter((x) => x !== '').join('; ')}: tank ${money.toFixed(1)}, ${gone.size} lost`);
    state.tally = {};
  }
  if (state.king && time >= state.tellAt) {
    state.tellAt = time + 60;
    log(`spent: ${Object.keys(state.spent).map((k) => `${k} ${state.spent[k].toFixed(1)}`).join(', ')}`);
  }
  return oks > 0 || work.jobs.length > 0;
}

function tick() {
  if (repairOn < 1) {
    sleep(30);
    return;
  }
  // The king looks once its gunships are gone: its parts until then are all 31.
  if (!state.ready) {
    if (parts.length > 400 || !learn()) {
      sleep(10);
      return;
    }
  }
  const t = Math.round(time * 60);
  // Its first look on a tick of its own draw (`random` is seeded per robot): 31 of it spawned together look on
  // different ticks.
  if (state.next < 0) state.next = t + 1 + Math.floor(random() * every);
  const medicNow = state.king && time - state.coverAt < medicFor;
  if (medicNow) medic();
  if (t >= state.next) state.next = t + (think() ? busyEvery : every);
  if (medicNow) return;
  sleep(Math.max(0, Math.min(60, state.next - t - 1)));
}
