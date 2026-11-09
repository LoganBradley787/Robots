// Repair of titan-shatter-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the king and the pilots fly on whatever is left. It looks twice a second
// and ends each look with `sleep`. Param `repair` 0 turns it all off.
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
//    pod once past the last). A pod a part hangs on goes first.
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
// It sells its decoupler, then frames that hold nothing, then batteries past `shipDense` once the pool has room for what
// one holds: never a charged one. Never its core, reactor, lasers, rotators, radar, radio, gyro or propellers.
// Never what `spare` says would cut it in two.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 30, { min: 1, max: 30 }); // ticks between looks
const soon = param('soon', 6, { min: 1, max: 30 }); // ticks to the next look with something just made to heal
const quiet = param('quiet', 3, { min: 0, max: 30 }); // s since it lost a part before it counts as calm
const keepR = param('keepR', 1, { min: 1, max: 6 }); // cells round the king's core that make its cover
const reserve = param('reserve', 16, { min: 0, max: 100 }); // juice the king keeps for power and its cover: pods do not take it under this
const kingLift = param('kingLift', 1.6, { min: 1, max: 4 }); // the king's lift over its weight under which propellers come back under fire (it has 2.77)
const kingSide = param('kingSide', 0.7, { min: 0, max: 1 }); // share of a propeller side's start under which its propellers come back under fire
const kingSell = param('kingSell', 2.0, { min: 1, max: 4 }); // and over which it sells propellers
const kingDense = param('kingDense', 2, { min: 0, max: 4 }); // batteries the king keeps (it has 4)
const shipDense = param('shipDense', 1, { min: 0, max: 3 }); // batteries a gunship keeps (it has 3; a laser burns only over 1000 J, the core holds 600)
const float = param('float', 2, { min: 0, max: 50 }); // juice a gunship keeps in the tank ahead of need
const medicFor = param('medicFor', 3, { min: 0, max: 30 }); // s after the king's cover was last hit that it heals it every tick
const wayMax = param('wayMax', 6, { min: 0, max: 30 }); // cells it builds through to reach a lost part it wants
const heldFor = param('heldFor', 8, { min: 0, max: 60 }); // s it does not offer again what `spare` turned down
// s it does not make again what it made and lost before it was healed: under a beam a gunship made the same propellers
// six times in 1.5 s (rw against r, seed 2, left seat), each one gone the tick after it landed.
const burnFor = param('burnFor', 4, { min: 0, max: 60 });

const ORDERS = 16; // most orders a script may give a tick (the prelude)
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
// A plain tag from `lost()`'s tags (`g3.lp` as well as `lp`).
const hasTag = (tags, t) => tags.some((q) => q === t || q.endsWith('.' + t));
const sideOf = (tags) => (hasTag(tags, 'lp') ? 'lp' : hasTag(tags, 'rp') ? 'rp' : '');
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
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.live = null;
  state.blocked = {};
  state.held = {};
  state.fresh = {}; // what it made, until healed
  state.burnt = {}; // part: until when it is not made again (made, then lost at 1 percent)
  state.spent = {};
  state.tellAt = 0;
  state.last = '';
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
  state.ties = {};
  for (const p of all) {
    if (p.type !== 'smallreactor') continue;
    const r = cellOf(p.id);
    for (const q of all) if (q.type === 'jammer' && near(cellOf(q.id), r) === 1 && (cellOf(q.id).x === r.x || cellOf(q.id).y === r.y)) state.ties[q.id] = true;
  }
  // The roof: the king's top row (its frames hold only pods under them).
  state.roof = Math.max(...all.map((p) => cellOf(p.id).y));
  state.ready = true;
  return true;
}

const near = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

/** The lost part to make first on the way to a lost `target` that does not touch: through lost cells, the nearest that touches. */
function wayTo(target, gone) {
  if (target.touching) return target;
  const seen = new Set([key(target.x, target.y)]);
  let queue = [target];
  for (let d = 1; d <= wayMax && queue.length > 0; d++) {
    const next = [];
    for (const p of queue) {
      for (const [dx, dy] of SIDES) {
        const k = key(p.x + dx, p.y + dy);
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

/** What the look wants made, most wanted first: `{ id, cost, why, hard, type }`. */
function wants(gone, now) {
  const list = [];
  const open = new Set();
  const add = (p, why, hard) => {
    if (!p || open.has(p.id) || time - (state.blocked[p.id] ?? -1000) < 5 || time < (state.burnt[p.id] ?? -1)) return;
    open.add(p.id);
    list.push({ id: p.id, cost: p.create, why, hard, type: p.type });
  };
  const all = [...gone.values()];
  const reach = all.filter((q) => q.touching);
  const calm = time - state.hitAt > quiet;
  if (state.king) {
    for (const p of all.filter((q) => q.type === 'smallreactor')) add(wayTo(p, gone), 'power', true);
    for (const p of reach.filter((q) => state.cover.includes(q.id))) add(p, 'cover', true);
    const pods = reach.filter((q) => q.type === 'jammer').sort((a, b) => (state.ties[b.id] ? 1 : 0) - (state.ties[a.id] ? 1 : 0) || podOf(a.tags) - podOf(b.tags));
    for (const p of pods) add(p, 'pod', true);
    // Lift: short of `kingLift` times its weight, or a side under `kingSide` of what it had (one side's lift alone
    // rolls it over: stripped of its left propellers by hand it had 1.9 times its weight and fell), the weaker first.
    const lpShare = now.lp / Math.max(1, state.had.lp);
    const rpShare = now.rp / Math.max(1, state.had.rp);
    const short = now.lift < kingLift * now.weight || Math.min(lpShare, rpShare) < kingSide;
    const weak = lpShare <= rpShare ? 'lp' : 'rp';
    const props = reach.filter((q) => q.type === 'propeller' && (short || calm)).sort((a, b) => (sideOf(a.tags) === weak ? 0 : 1) - (sideOf(b.tags) === weak ? 0 : 1));
    for (const p of props) add(p, 'lift', short);
    if (calm) for (const p of reach) if (p.type !== 'propeller' || now.lift < kingSell * now.weight) add(p, p.type, false);
    return list;
  }
  // A gunship: lift first, the weaker side first.
  const weak = now.lp / Math.max(1, state.had.lp) <= now.rp / Math.max(1, state.had.rp) ? 'lp' : 'rp';
  const props = reach.filter((q) => q.type === 'propeller').sort((a, b) => (sideOf(a.tags) === weak ? 0 : 1) - (sideOf(b.tags) === weak ? 0 : 1));
  for (const p of props) add(p, 'lift', true);
  for (const p of all.filter((q) => q.type === 'radar')) add(wayTo(p, gone), 'eyes', now.radar === 0);
  const bare = now.lasers === 0;
  if (calm || bare) {
    for (const p of all.filter((q) => q.type === 'rotator')) add(wayTo(p, gone), 'turret', bare);
    for (const p of all.filter((q) => q.type === 'laser')) add(wayTo(p, gone), 'turret', bare);
  }
  if (calm) for (const p of reach) if (p.type !== 'densebattery' && p.type !== 'decoupler') add(p, p.type, false);
  return list;
}

/** What it may give up for `short` juice, best first (`spare` keeps what would cut it in two). */
function offers(short, hard, why, live, now, busy) {
  const out = [];
  const ok = (id) => live.has(id) && !busy.has(id) && !state.sold[id] && time - (state.held[id] ?? -1000) >= heldFor && id !== state.coreId && !state.cover.includes(id);
  const mine = [];
  for (const id of live) {
    const b = BP.get(id);
    if (b && ok(id)) mine.push(b);
  }
  const far = (a, b) => near(b, state.c) - near(a, state.c);
  // Batteries only once the pool has room for what one holds: sold full, its charge is lost with it.
  const room = self.energy.capacity - self.energy.stored >= BATTERY + 600;
  const keepDense = state.king ? kingDense : shipDense;
  let dense = now.dense - keepDense;
  if (!state.king) {
    // A gunship: its decoupler, then frames that hold nothing (`spare` says which), the furthest from the core first.
    for (const b of mine) if (b.type === 'decoupler') out.push({ id: b.id, gives: 1 });
    for (const b of mine.filter((q) => q.type === 'frame' && near(q, state.c) > 1).sort(far)) out.push({ id: b.id, gives: 1 });
  }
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

/** The king's core and cover healed, blind: a whole part refuses at once. Returns the orders it gave. */
function medic() {
  let n = 0;
  const kit = own({ of: [state.coreId].concat(state.cover) }) ?? [];
  kit.sort((a, b) => (a.id === state.coreId ? -1 : 0) - (b.id === state.coreId ? -1 : 0) || a.health / a.maxHealth - b.health / b.maxHealth);
  for (const q of kit) {
    if (n >= 6 || q.health >= q.maxHealth) continue;
    heal(q.id, 1);
    n++;
  }
  return n;
}

function think(ordered) {
  const live = new Set();
  const now = { lift: 0, lp: 0, rp: 0, weight: self.mass * 9.81, dense: 0, reactors: 0, radar: 0, lasers: 0 };
  for (const p of parts) {
    live.add(p.id);
    if (p.type === 'propeller') {
      now.lift += LIFT;
      const side = sideOf(p.tags);
      if (side !== '') now[side]++;
    } else if (p.type === 'densebattery') now.dense++;
    else if (p.type === 'smallreactor') now.reactors++;
    else if (p.type === 'radar') now.radar++;
    else if (p.type === 'laser') now.lasers++;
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
      if (state.cover.includes(id) || id === state.coreId) state.coverAt = time;
    }
  }
  state.live = live;
  const gone = new Map();
  for (const p of lost() ?? []) if (!state.sold[p.id]) gone.set(key(p.x, p.y), p);
  const work = jobs();
  let money = tank();
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  const busy = new Set(work.jobs.map((j) => j.part));
  let free = work.free;
  let orders = ordered;
  const wish = wants(gone, now).filter((w) => !busy.has(w.id));
  const made = {};
  let need = 0;
  let hard = false;
  let why = '';
  const make = (list, keep) => {
    for (const w of list) {
      if (orders >= ORDERS - 4) return;
      if (free > 0 && money - w.cost >= keep) {
        const done = build(w.id);
        orders++;
        if (done.ok) {
          state.fresh[w.id] = w.why;
          state.spent[w.why] = (state.spent[w.why] ?? 0) + w.cost;
          money -= w.cost;
          free--;
          made[w.why] = (made[w.why] ?? 0) + 1;
        } else if (done.why === 'blocked' || done.why === 'not touching') state.blocked[w.id] = time;
        else if (done.why === 'busy') free = 0;
        continue;
      }
      if (money - w.cost < keep) {
        need += w.cost;
        hard = hard || w.hard;
        if (why === '') why = w.why;
        if (need > 40) return;
      }
    }
  };
  if (state.king) {
    make(wish.filter((w) => w.why === 'power' || w.why === 'cover'), 0);
    make(wish.filter((w) => w.hard && w.why !== 'power' && w.why !== 'cover'), reserve);
  } else make(wish.filter((w) => w.hard), 0);
  // Heals: what it made, then (the king) its cover. One scan.
  const fresh = Object.keys(state.fresh).slice(0, 40);
  const kit = own({ of: fresh.concat(state.king ? [state.coreId].concat(state.cover) : ['propeller']) }) ?? [];
  const alive = new Set(kit.map((q) => q.id));
  if (state.king) {
    let hp = 0;
    for (const q of kit) if (q.id === state.coreId || state.cover.includes(q.id)) hp += q.health;
    if (state.coverHp >= 0 && hp < state.coverHp - 0.01) state.coverAt = time;
    state.coverHp = hp;
  }
  for (const id of fresh) {
    if (alive.has(id) || busy.has(id)) continue;
    // Landed and gone before the next look, or never landed: not made again for a while either way. A pod burns out.
    if (BP.get(id)?.type !== 'jammer') state.burnt[id] = time + burnFor;
    delete state.fresh[id];
  }
  const heals = [];
  for (const q of kit) {
    if (q.health >= q.maxHealth) {
      delete state.fresh[q.id];
      continue;
    }
    // Propellers (15 health, a shell or a tick of beam) to full: cheap, and lift is what keeps a gunship up. A made
    // laser, reactor or pod is left at 1 percent: it works as well, and the juice is the bubble's.
    if (q.type === 'propeller') q.rank = 0;
    else if (q.id === state.coreId || state.cover.includes(q.id)) q.rank = 1;
    else if (q.type === 'laser' || q.type === 'smallreactor' || q.type === 'jammer') continue;
    else q.rank = 2;
    heals.push(q);
  }
  heals.sort((a, b) => a.rank - b.rank || a.health / a.maxHealth - b.health / b.maxHealth);
  let healed = 0;
  const keep = state.king ? reserve : float;
  for (const q of heals) {
    if (free <= 0 || orders >= ORDERS - 4 || busy.has(q.id)) continue;
    const pay = Math.min(q.heal, q.rank === 0 ? money : money - keep);
    if (pay < 0.02) continue;
    const share = q.health / q.maxHealth;
    const done = heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6));
    orders++;
    if (done.ok) {
      state.spent['heal ' + q.type] = (state.spent['heal ' + q.type] ?? 0) + pay;
      money -= pay;
      free--;
      healed++;
      busy.add(q.id);
    }
  }
  if (healed > 0) made.healed = healed;
  make(wish.filter((w) => !w.hard), keep);
  let shortBy = need + keep - money;
  if (!state.king && shortBy <= 0 && money < float) shortBy = float - money;
  if (shortBy > 0 && free > 0 && orders < ORDERS) {
    const offer = offers(shortBy, hard, why, live, now, busy);
    // The king asks with every pod first: a sale must leave it whole as if every pod that can burn out had (r against
    // rw, seed 3: with its roof sold the pods held a wall of its comb, the pod there burnt out 328 s in, the wall and
    // its propellers broke away, and the king fell and crashed at 337 s, untouched by any beam).
    const pods = state.king ? parts.filter((p) => p.type === 'jammer').map((p) => p.id) : [];
    const asked = offer.length > 0 ? spare(pods.concat(offer.slice(0, 60).map((s) => s.id))) : [];
    const may = new Set(asked ?? []);
    if (asked) for (const s of offer) if (!may.has(s.id)) state.held[s.id] = time;
    let got = 0;
    let n = 0;
    for (const s of offer) {
      if (free <= 0 || got >= shortBy || orders >= ORDERS) break;
      if (!may.has(s.id)) continue;
      const done = scrap(s.id);
      orders++;
      if (done.ok) {
        state.sold[s.id] = true;
        state.due[s.id] = s.gives;
        got += s.gives;
        free--;
        n++;
      }
    }
    if (n > 0) log(`sell ${n} for ${why || 'the float'}: need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
  }
  if (state.king && time >= state.tellAt) {
    state.tellAt = time + 60;
    log(`spent: ${Object.keys(state.spent).map((k) => `${k} ${state.spent[k].toFixed(1)}`).join(', ')}`);
  }
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '') say(`made ${list}: tank ${money.toFixed(1)}, ${gone.size} lost`);
  return Object.keys(state.fresh).some((id) => state.fresh[id] === 'lift') || (wish.some((w) => w.hard) && money > 0.6);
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
    state.phase = 3 + Math.floor(random() * 25);
  }
  const t = Math.round(time * 60);
  let ordered = 0;
  if (state.king) {
    // The cover's health, every tick while it was lately hit, from one scan.
    const medicNow = time - state.coverAt < medicFor;
    if (medicNow) ordered = medic();
  }
  if (t >= (state.nextLook ?? 0)) {
    const again = think(ordered);
    // Looks off the beat a king's builds land on (every 30 ticks), on a tick of its own.
    let next = t + every;
    next -= ((next - state.phase) % 30 + 30) % 30;
    if (next <= t) next += 30;
    if (again) next = Math.min(next, t + soon);
    state.nextLook = next;
  }
  if (state.king && time - state.coverAt < medicFor) return;
  sleep(Math.max(0, Math.min(30, state.nextLook - t - 1)));
}
