// Repair of titan-palisade-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot flies on whatever is left. It looks twice a second and ends
// each look with `sleep`; while its core's cover is being hit it heals that cover every tick. Param `repair` 0 turns it
// all off.
//
// Palisade is eleven robots: a keep (the main core: the match is lost with it) and ten gun panels it lets go on its first
// ticks. Every one runs this script on its own parts (titan-palisade-rw.repair.js is the one to edit; the panels' copies,
// titan-palisade-rw.p<N>.repair.js, are the same file, since the validator wants one file per script). A piece that broke
// off and woke may make only what was placed as its own scope (a panel its `pN` parts, not its small reactor), and the
// keep never what it let go. The tanks are apart: what a panel sells, that panel spends.
//
// (Until 2026-11-10; the keep now sets down whole, and the guard panels hunt once no armed enemy is near the keep.)
// How Palisade-r fought with no arena (r against r, seeds 1 to 3): the keep climbed to about 140 m, rolls over and comes
// down at 38 m/s 19 s in, and the crash takes 150 of its 187 parts: what is left is its core in a shell of plates on the
// ground. The panels meet in the middle and shoot each other's guns and propellers off; a panel short on one side rolls
// over and lies on the ground, guns and all. By 60 s each side has its two guard panels (which never leave the keep) and a
// few attackers with no guns: nothing can hurt a stub any more, and the match is a draw, or lost by a stub that kept a few
// propellers and dragged itself 40 km along the ground off the end of the world (1698 s, seeds 1 and 3). So what wins is
// attackers that come out of the melee still flying and armed, and a stub that does not go when one reaches it.
//
// What it makes, most wanted first:
// 1. The cover: what is lost within `keepR` cells of the core, the nearest first, under fire too, and healed every tick
//    while it is hit. On the keep nothing else may take the tank under `reserve`.
// 2. Lift: a panel below `liftSafe` times its weight makes propellers under fire too, the side with the smaller share
//    first, and heals those standing (15 health, three shells). Not on a keep wrecked on the ground, nor under fire on
//    a keep set down on it.
// 3. Power: a keep with no small reactor makes one back.
// 4. The radar, then the turrets: a rotator and what carries its guns, then the guns; a bare turret under fire too.
// 5. The rest when calm.
// What it sells, and when:
// - A keep coming down hard sells its small reactors and batteries just before the ground (`crashSale`): their worth is
//   kept, and a reactor that is gone does not blow up in the crash.
// - A keep wrecked on the ground is its cover and what shoots back: it sells what drags it about whatever it needs, and
//   the rest from the outside in to keep its reserve, its guns, turrets and radar last; over its reserve it makes those.
// - A panel sells for what it wants: its link, batteries past `minDense`, propellers past `liftSell`; for the cover, lift
//   it is short of or a bare turret, its frames (`spare` keeps those that hold something on), and, once it cannot hold
//   itself up, its small reactor.
// Never what `spare` says would cut it in two.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 30, { min: 1, max: 30 }); // ticks between looks
const soon = param('soon', 6, { min: 1, max: 30 }); // ticks to the next look with something just made to heal
const keepR = param('keepR', 2, { min: 1, max: 10 }); // cells round the core that make its cover
const quiet = param('quiet', 3, { min: 0, max: 30 }); // s since a region lost a part before it counts as calm
const region = param('region', 4, { min: 1, max: 20 }); // cells to a side of a region
const float = param('float', 0, { min: 0, max: 300 }); // juice a panel keeps in the tank ahead of need
// Juice the keep keeps for its cover: nothing else may take the tank under it. With none, its stub spent the 69 the crash
// sale gave on turrets, a reactor and propellers in 8 s, had nothing to heal its cover with, and lost its core at 74 s
// (rw against r, seed 2).
const reserve = param('reserve', 40, { min: 0, max: 300 });
const plateAt = param('plateAt', 0.85, { min: 0, max: 1 }); // share of health under which the cover is healed at a look
// Its propellers' lift over its weight under which they come back even under fire (a panel starts at 2.5). At 1.25,
// panels at 1.5 to 1.75 rolled over in the melee and lay on the ground with 11 to 16 guns (rw against r, seed 2).
const liftSafe = param('liftSafe', 1.8, { min: 1, max: 3 });
const liftSell = param('liftSell', 2.2, { min: 1, max: 3 }); // and over which spare propellers may be sold
const minDense = param('minDense', 2, { min: 0, max: 10 }); // dense batteries it keeps
const heldFor = param('heldFor', 8, { min: 0, max: 60 }); // s it does not offer again what `spare` turned down
const medicFor = param('medicFor', 3, { min: 0, max: 30 }); // s after its cover was last hit that it heals it every tick
const coreLow = param('coreLow', 0.5, { min: 0, max: 1 }); // share of its core's health under which healing it comes before making its cover
const wayMax = param('wayMax', 8, { min: 0, max: 40 }); // cells it builds through to reach a lost rotator, gun or radar
const burnFor = param('burnFor', 4, { min: 0, max: 60 }); // s it does not make again what it made and lost before it was healed
const crashV = param('crashV', 15, { min: 5, max: 100 }); // m/s down: a hit this hard takes most of a keep
const crashIn = param('crashIn', 1.5, { min: 0.1, max: 5 }); // s to the ground at which it sells what the hit would take

// Most orders a script may give a tick (the prelude), and what a part sells for whole.
const ORDERS = 16;
const WORTH = { frame: 1, propeller: 1, gun: 1, rotator: 1.5, thruster: 1, densebattery: 3, smallreactor: 30, armorplate: 5, radar: 5, decoupler: 1, core: 50 };
const worth = (type) => WORTH[type] ?? 1;
const LIFT = 120; // N, a propeller at full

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
// A turret's name from a part's tags: `t1` from `t1.gun`, and from `p3.t1.gun` as `lost()` gives a panel's tags.
const turretOf = (tags) => {
  for (const t of tags) {
    const m = t.match(/(t\d+)\.(rot|gun)$/);
    if (m) return m[1];
  }
  return null;
};

// Worked out at the first look, from the robot as it then is (the keep's own parts once the panels are let go).
let BP = new Map(); // id -> { id, type, x, y, turret }

function setup() {
  state.ready = false;
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.heat = {}; // region: when it last lost a part there
  state.live = null;
  state.blocked = {};
  state.held = {};
  state.fresh = {}; // what it made, until healed to full
  state.spent = {};
  state.tellAt = 0;
  state.last = '';
  state.hitAt = -100; // when its cover last lost health or a part
  state.coverHp = -1;
  state.burnt = {}; // part: until when it is not made again (made, then lost at 1 percent)
  state.unsell = {}; // sold before a crash: made again once it is gone
  state.keep = parts.length > 400; // the keep wakes with the panels still on it
}

function learn() {
  const core = parts.find((p) => p.type === 'core');
  if (!core) return false;
  state.coreId = core.id;
  state.c = cellOf(core.id);
  BP = new Map();
  const all = parts.map((p) => ({ id: p.id, type: p.type, tags: p.tags })).concat((lost() ?? []).map((p) => ({ id: p.id, type: p.type, tags: p.tags })));
  for (const p of all) {
    const q = cellOf(p.id);
    BP.set(p.id, { id: p.id, type: p.type, x: q.x, y: q.y, turret: turretOf(p.tags) });
  }
  // What each propeller side had to start with: which is the weaker is a share of this (a panel has 15 `pa`, 12 `pb`).
  state.had = { pa: 0, pb: 0 };
  for (const p of all) if (p.type === 'propeller' && sideOf(p.tags) !== '') state.had[sideOf(p.tags)]++;
  state.cover = all.filter((p) => p.id !== core.id && fromCore(cellOf(p.id).x, cellOf(p.id).y) <= keepR).map((p) => p.id);
  // What of the cover is worth healing under fire: plates and frames. A shell takes 0.005 juice of healing off a plate
  // and 0.01 off a frame, 0.25 off a battery: stripped of its cover by hand, the keep's stub spent 18 of its last 28
  // juice healing the battery beside its core (seed 1, right seat).
  state.armor = state.cover.filter((id) => BP.get(id).type === 'armorplate' || BP.get(id).type === 'frame');
  state.ready = true;
  return true;
}

const fromCore = (x, y) => Math.max(Math.abs(x - state.c.x), Math.abs(y - state.c.y));
const regionOf = (x, y) => Math.floor(x / region) * 4096 + Math.floor(y / region);
const calm = (x, y) => time - (state.heat[regionOf(x, y)] ?? -1000) > quiet;

function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

/**
 * The lost part to make first on the way to a lost `target` that does not touch the living robot: through lost cells,
 * the nearest one that touches. Null if there is none within `wayMax` cells.
 */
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

/** Which propeller group a part is in: `pa` or `pb` (the two sides the pilot throttles apart), from its tags. */
const sideOf = (tags) => {
  for (const t of tags) {
    if (t === 'pa' || t.endsWith('.pa')) return 'pa';
    if (t === 'pb' || t.endsWith('.pb')) return 'pb';
  }
  return '';
};

/** What the look wants made, most wanted first: `{ id, cost, why, hard }`. `gone`: every lost part it may make, by cell. */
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
  // 1: the cover round the core, the nearest first. A keep wrecked on the ground makes nothing else: it sells all it
  //    has outside the cover to keep it whole (`offers`), and what it made out there would be sold again.
  for (const p of reach.filter((q) => fromCore(q.x, q.y) <= keepR).sort((a, b) => fromCore(a.x, a.y) - fromCore(b.x, b.y))) add(p, 'cover', true);
  if (now.wreck) {
    // Then what sees and shoots, from what it holds over its reserve (2026-11-10: the keep no longer falls, it sets
    // down whole, and the panels that came for it shot its propellers away; counted a wreck, it sold its guns and
    // radar, made only its cover, and lost its core to panels it could no longer shoot back at, rw against r seed 3).
    for (const p of all.filter((q) => q.type === 'radar')) add(wayTo(p, gone), 'eyes', false);
    for (const p of all.filter((q) => q.type === 'rotator')) add(wayTo(p, gone), 'turret', false);
    for (const p of all.filter((q) => q.type === 'gun')) {
      const t = BP.get(p.id)?.turret;
      if (!t || now.rot[t]) add(wayTo(p, gone), 'gun', false);
    }
    return list;
  }
  // 2: lift, short of `liftSafe` under fire too, the side with less first: a panel lopsided past what its pilot can
  //    right rolled over, fell, and lay on its back for the rest of the match with 11 guns (rw against r, seed 2). Not
  //    on a keep wrecked on the ground: a few propellers on a wreck only drag it along.
  const short = now.lift < liftSafe * now.weight && !now.down;
  if (!now.wreck) {
    const props = reach.filter((q) => q.type === 'propeller' && (short || calm(q.x, q.y)));
    const weak = now.pa / Math.max(1, state.had.pa) <= now.pb / Math.max(1, state.had.pb) ? 'pa' : 'pb';
    props.sort((a, b) => (sideOf(a.tags) === weak ? 0 : 1) - (sideOf(b.tags) === weak ? 0 : 1));
    for (const p of props) add(p, 'lift', short);
  }
  // 3: power: a keep with no small reactor makes one back (one at 1 percent gives its full 240 W). It sold both
  //    before the crash, and sat at 2 to 4 percent of its batteries, its radar and turrets on what the core held.
  if (state.keep && now.reactors === 0) for (const p of reach.filter((q) => q.type === 'smallreactor').slice(0, 1)) add(p, 'power', true);
  // 4: the eyes: with no radar the pilot sees nothing to fly at or aim at.
  for (const p of all.filter((q) => q.type === 'radar')) add(wayTo(p, gone), 'eyes', now.radar === 0);
  // 5: the turrets: a rotator, then what carries its guns and the guns. A turret with no gun left gets one back under
  //    fire too; the rest when calm.
  for (const p of all.filter((q) => q.type === 'rotator')) add(wayTo(p, gone), 'turret', !state.keep);
  for (const p of all.filter((q) => q.type === 'gun')) {
    const t = BP.get(p.id)?.turret;
    if (t && !now.rot[t]) continue;
    const bare = t ? !now.guns[t] : false;
    if (bare || calm(p.x, p.y)) add(wayTo(p, gone), 'gun', bare && !state.keep);
  }
  // 6: the rest when calm: what closes a hole first. No propellers on a wreck (above), no reactor past the first.
  const around = (p) => SIDES.reduce((n, [dx, dy]) => n + (now.at.has(key(p.x + dx, p.y + dy)) ? 1 : 0), 0);
  const rest = reach.filter((q) => calm(q.x, q.y) && q.type !== 'smallreactor' && !(q.type === 'propeller' && now.wreck)).sort((a, b) => around(b) - around(a));
  for (const p of rest) add(p, p.type, false);
  return list;
}

/**
 * What it gives up for `short` juice, best first, for `think` to pick from (`spare` keeps what would cut it in two):
 * the link it no longer needs, a wreck's propellers, batteries past `minDense`, frames that hold nothing (a sieve),
 * propellers past `liftSell`. `hard` (the cover, lift it is short of, a bare turret): a panel that cannot hold itself
 * up sells its small reactor, 30 juice, the worth of 30 propellers; down, it does nothing for anyone.
 */
function offers(short, hard, live, now, busy) {
  const out = [];
  const ok = (id) => live.has(id) && !busy.has(id) && !state.sold[id] && time - (state.held[id] ?? -1000) >= heldFor && id !== state.coreId && !state.cover.includes(id);
  const most = Math.min(60, Math.ceil(2 * short) + 6);
  const byFar = (a, b) => fromCore(b.x, b.y) - fromCore(a.x, a.y);
  const mine = [];
  for (const id of live) {
    const b = BP.get(id);
    if (b && ok(id)) mine.push(b);
  }
  for (const b of mine) if (b.type === 'decoupler') out.push({ id: b.id, gives: 1 });
  if (now.wreck) {
    // A keep wrecked on the ground is its cover and what shoots back: what drags it about first, then the rest from the
    // outside in, what shoots and sees last (2026-11-10: sold early, the keep set down whole had nothing to shoot back with).
    const rank = { propeller: 0, thruster: 0, gun: 3, rotator: 3, radar: 3 };
    const outside = mine.filter((q) => q.type !== 'core').sort((a, b) => (rank[a.type] ?? 2) - (rank[b.type] ?? 2) || byFar(a, b));
    for (const b of outside) {
      if (out.length >= most) break;
      out.push({ id: b.id, gives: worth(b.type) });
    }
    return out;
  }
  let dense = now.dense - minDense;
  for (const b of mine.filter((q) => q.type === 'densebattery').sort(byFar)) {
    if (dense <= 0 || out.length >= most) break;
    out.push({ id: b.id, gives: 3 });
    dense--;
  }
  const at = new Set(now.at);
  const sides = (x, y) => SIDES.reduce((n, [dx, dy]) => n + (at.has(key(x + dx, y + dy)) ? 1 : 0), 0);
  for (const b of mine.filter((q) => q.type === 'frame' && !q.turret).sort(byFar)) {
    if (out.length >= most) break;
    if (sides(b.x, b.y) < 3) continue;
    if (SIDES.some(([dx, dy]) => at.has(key(b.x + dx, b.y + dy)) && sides(b.x + dx, b.y + dy) - 1 < 2)) continue;
    out.push({ id: b.id, gives: 1 });
    at.delete(key(b.x, b.y));
  }
  if (!now.wreck) {
    let props = Math.floor((now.lift - liftSell * now.weight) / LIFT);
    for (const b of mine.filter((q) => q.type === 'propeller').sort(byFar)) {
      if (props <= 0 || out.length >= most) break;
      out.push({ id: b.id, gives: 1 });
      props--;
    }
  }
  if (!hard || state.keep) return out;
  // For what it cannot fight without, frames, the furthest from the core first (`spare` keeps those that hold
  // something on): a panel is a frame ladder, and with only its batteries and spare propellers to sell every panel sat
  // at 0 to 2 juice from 30 s on, its turrets bare (rw against r, seed 2).
  for (const b of mine.filter((q) => q.type === 'frame' && fromCore(q.x, q.y) > 1).sort(byFar)) {
    if (out.length >= most) break;
    if (!out.some((o) => o.id === b.id)) out.push({ id: b.id, gives: 1 });
  }
  if (now.lift < now.weight) for (const b of mine) if (b.type === 'smallreactor') out.push({ id: b.id, gives: 30 });
  return out;
}

/**
 * The core and its cover healed, blind: a whole part refuses at once. Returns the orders it gave. A heal takes a job,
 * so with a cover part to make and one job free, the job goes to the build unless the core is under `coreLow`:
 * stripped of its cover by hand, a 15 part stub healed its core shell by shell (2.5 juice a shell, where a plate in
 * the way takes one for 0.005) and made nothing more, until the tank was dry and the core went (seed 1, 258 s).
 */
function medic() {
  const core = own({ of: [state.coreId] });
  const share = core && core.length > 0 ? core[0].health / core[0].maxHealth : 1;
  if (state.coverWant && share >= coreLow && jobs().free <= 1) return 1;
  let n = 1;
  if (share < 1) {
    heal(state.coreId, 1);
    n++;
  }
  for (const id of state.armor) {
    if (n >= ORDERS - 6) break;
    if (!state.liveCover || !state.liveCover.has(id)) continue;
    heal(id, 1);
    n++;
  }
  return n;
}

function think(ordered) {
  const live = new Set();
  const now = { at: new Set(), radar: 0, rot: {}, guns: {}, lift: 0, pa: 0, pb: 0, weight: self.mass * 9.81, dense: 0, reactors: 0, core: null, wreck: false, down: false };
  for (const p of parts) {
    live.add(p.id);
    const c = cellOf(p.id);
    now.at.add(key(c.x, c.y));
    if (p.type === 'radar') now.radar++;
    else if (p.type === 'propeller') {
      now.lift += LIFT;
      const side = sideOf(p.tags);
      if (side !== '') now[side]++;
    } else if (p.type === 'smallreactor') now.reactors++;
    else if (p.type === 'densebattery') now.dense++;
    else if (p.id === state.coreId) now.core = p;
    const t = BP.get(p.id)?.turret;
    if (t) {
      if (p.type === 'rotator') now.rot[t] = true;
      else if (p.type === 'gun') now.guns[t] = (now.guns[t] ?? 0) + 1;
    }
  }
  // A keep on the ground that its propellers cannot lift: a wreck, which stays down. Sliding counts: a stub of Palisade-r
  // with 6 propellers left dragged itself along the ground at 24 m/s for 1700 s, off the end of the 80 km world (r
  // against r, seed 3).
  now.wreck = state.keep && now.lift < now.weight && self.pos.y - (ground ? ground.y : 0) < 8;
  // A keep resting on the ground, set down on purpose: lift is for taking off, not short under fire (2026-11-10: it
  // sold its batteries for propellers the panels shot away as fast as it made them).
  now.down = state.keep && self.pos.y - (ground ? ground.y : 0) < 8 && Math.abs(self.vel.x) + Math.abs(self.vel.y) < 2;
  // What went since the last look that it did not sell: fire, by region. What it made and lost before it was healed
  // is not made again for `burnFor` s: at 1 percent it lives one shell.
  if (state.live) {
    for (const id of state.live) {
      if (live.has(id) || state.sold[id]) continue;
      const b = BP.get(id);
      if (!b) continue;
      state.heat[regionOf(b.x, b.y)] = time;
      if (fromCore(b.x, b.y) <= keepR) state.hitAt = time;
      if (state.fresh[id]) {
        state.burnt[id] = time + burnFor;
        delete state.fresh[id];
      }
    }
  }
  state.live = live;
  for (const id of Object.keys(state.unsell)) {
    if (live.has(id)) continue;
    delete state.sold[id];
    delete state.unsell[id];
  }
  state.liveCover = new Set(state.cover.filter((id) => live.has(id)));
  const gone = new Map();
  for (const p of lost() ?? []) if (!state.sold[p.id]) gone.set(key(p.x, p.y), p);
  const work = jobs();
  let money = tank();
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  const busy = new Set(work.jobs.map((j) => j.part));
  let free = work.free;
  let orders = ordered;
  const wish = wants(gone, now).filter((w) => !busy.has(w.id));
  state.coverWant = false;
  const made = {};
  let need = 0;
  let hard = false;
  let why = '';
  const make = (list, spare) => {
    for (const w of list) {
      if (orders >= ORDERS - 4) return;
      if (free <= 0 && w.why === 'cover' && money >= w.cost) state.coverWant = true;
      if (free > 0 && money - w.cost >= spare) {
        const done = build(w.id);
        orders++;
        if (done.ok) {
          state.fresh[w.id] = w.why;
          state.spent[w.why] = (state.spent[w.why] ?? 0) + w.cost;
          money -= w.cost;
          free--;
          made[w.why] = (made[w.why] ?? 0) + 1;
        } else if (done.why === 'blocked' || done.why === 'not touching') {
          state.blocked[w.id] = time;
          if (w.why === 'cover') say(`cover ${w.id} ${done.why}`);
        } else if (done.why === 'busy') {
          if (w.why === 'cover') state.coverWant = true;
          free = 0;
        }
        continue;
      }
      if (money - w.cost < spare) {
        need += w.cost;
        hard = hard || w.hard;
        if (why === '') why = w.why;
        if (need > 40) return;
      }
    }
  };
  const short = now.lift < liftSafe * now.weight && !now.down;
  // The keep holds `reserve` for its cover: only the cover may take the tank under it.
  const hold = state.keep ? reserve : float;
  // Power too while it still flies with its batteries all but empty: down to 4 percent with 41 held for its cover, it
  // would not pay 15 for a reactor (stripped by hand, alone).
  const dark = !now.wreck && self.energy.stored < 0.2 * self.energy.capacity;
  make(wish.filter((w) => w.hard && (w.why === 'cover' || (dark && w.why === 'power'))), 0);
  make(wish.filter((w) => w.hard && w.why !== 'cover'), hold);
  // Heals: what it made, the core, the cover, the turrets and the eyes. One scan.
  const fresh = Object.keys(state.fresh).slice(0, 40);
  const kit = own({ of: fresh.concat(state.cover.slice(0, 14), [state.coreId, 'gun', 'rotator', 'radar', 'propeller']) }) ?? [];
  const alive = new Set(kit.map((q) => q.id));
  for (const id of fresh) if (!alive.has(id) && !busy.has(id)) delete state.fresh[id];
  let coverHp = 0;
  const heals = [];
  for (const q of kit) {
    const share = q.health / q.maxHealth;
    if (state.liveCover.has(q.id) || q.id === state.coreId) coverHp += q.health;
    if (share >= 1) {
      delete state.fresh[q.id];
      continue;
    }
    const b = BP.get(q.id);
    const cov = q.id === state.coreId ? 0 : state.liveCover.has(q.id) && state.armor.includes(q.id) ? 1 : -1;
    if (cov === 1 && share >= plateAt && !state.fresh[q.id]) continue;
    // A propeller is 15 health, three shells: healed while it stands it costs half of one made again, and is never at 1
    // percent. Short of lift, as soon as anything.
    const prop = q.type === 'propeller' && !now.wreck;
    q.rank = cov === 0 ? 0 : cov === 1 ? 1 : q.type === 'rotator' || q.type === 'radar' || (prop && short) ? 2 : q.type === 'gun' || prop ? 3 : 4;
    q.calm = b ? calm(b.x, b.y) : true;
    heals.push(q);
  }
  if (state.coverHp >= 0 && coverHp < state.coverHp - 0.01) state.hitAt = time;
  state.coverHp = coverHp;
  heals.sort((a, b) => a.rank - b.rank || a.health / a.maxHealth - b.health / b.maxHealth);
  let healed = 0;
  for (const q of heals) {
    if (free <= 0 || orders >= ORDERS - 4 || busy.has(q.id)) continue;
    const urgent = q.rank <= 1 || (!state.keep && (q.rank === 2 || (q.rank === 3 && q.calm)));
    const pay = Math.min(q.heal, q.rank <= 1 ? money : money - (urgent ? 0 : hold));
    if (pay < 0.02) {
      if (urgent && need <= 40) {
        need += q.heal;
        hard = true;
        if (why === '') why = 'healing';
      }
      continue;
    }
    const share = q.health / q.maxHealth;
    const done = heal(q.id, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6));
    orders++;
    if (done.ok) {
      const what = 'heal ' + q.type;
      state.spent[what] = (state.spent[what] ?? 0) + pay;
      money -= pay;
      free--;
      healed++;
      busy.add(q.id);
    }
  }
  if (healed > 0) made.healed = healed;
  make(wish.filter((w) => !w.hard), hold);
  // The keep sells for its reserve only once wrecked: flying, it keeps its weight as the pilot knows it (with 26 parts
  // sold at its spawn to fill the reserve it came down at 52 m/s where the r came down at 38, and lost its core in the
  // crash, seed 1).
  let shortBy = need + (state.keep && !now.wreck ? 0 : hold) - money;
  // A wreck sells what would drag it about whether it needs the juice or not.
  if (now.wreck && shortBy <= 0 && parts.some((p) => p.type === 'propeller' || p.type === 'thruster')) shortBy = 1;
  if (shortBy > 0 && free > 0 && orders < ORDERS) {
    const offer = offers(shortBy, hard, live, now, busy);
    const asked = offer.length > 0 ? spare(offer.map((s) => s.id)) : [];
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
    if (n > 0) log(`sell ${n} for ${why || (state.keep ? 'the reserve' : 'the float')}: need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
  }
  if (time >= state.tellAt) {
    state.tellAt = time + 60;
    log(`spent: ${Object.keys(state.spent).map((k) => `${k} ${state.spent[k].toFixed(1)}`).join(', ')}`);
  }
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '') say(`made ${list}: tank ${money.toFixed(1)}, ${gone.size} lost`);
  return Object.keys(state.fresh).length > 0 || (wish.length > 0 && money > 0.6);
}

/**
 * Coming down hard: it sells its small reactors and batteries, the dearest first, so their worth is kept in the tank.
 * In duels with no arena the keep climbs to about 140 m, rolls over and comes down at 38 m/s 19 s in: it lost 157 of its
 * 187 parts, its two small reactors (60 juice) among them, and had nothing to make anything with (r against r, seed 2).
 * Never armor, the core or its cover: with its belly plates sold on the way down, the crash took the core (seed 1).
 */
function crashSale() {
  const work = jobs();
  if (work.free <= 0) return;
  const busy = new Set(work.jobs.map((j) => j.part));
  const list = [];
  for (const p of parts) {
    if (p.id === state.coreId || state.cover.includes(p.id) || busy.has(p.id) || state.sold[p.id]) continue;
    if (p.type !== 'smallreactor' && p.type !== 'densebattery') continue;
    list.push({ id: p.id, w: worth(p.type) });
  }
  list.sort((a, b) => b.w - a.w);
  const may = spare(list.slice(0, 40).map((q) => q.id)) ?? [];
  let free = work.free;
  let n = 0;
  for (const id of may) {
    if (free <= 0) break;
    const done = scrap(id);
    if (!done.ok) continue;
    state.sold[id] = true;
    state.unsell[id] = true;
    state.due[id] = worth(BP.get(id)?.type);
    free--;
    n++;
  }
  if (n > 0) log(`sell ${n} before the ground: ${self.vel.y.toFixed(0)} m/s down`);
}

function tick() {
  if (repairOn < 1) {
    sleep(30);
    return;
  }
  // The keep looks once the panels are gone: its parts until then are all eleven.
  if (!state.ready) {
    if (parts.length > 400 || !learn()) {
      sleep(10);
      return;
    }
    state.phase = 3 + Math.floor(random() * 25);
  }
  const t = Math.round(time * 60);
  // The keep in the air: how soon it hits the ground, every tick.
  let air = false;
  if (state.keep) {
    const h = self.pos.y - (ground ? ground.y : 0) - 1.5;
    air = h > 4 || Math.abs(self.vel.y) > 4;
    if (self.vel.y < -crashV && h / -self.vel.y < crashIn) crashSale();
  }
  const medicNow = time - state.hitAt < medicFor;
  const look = t >= (state.nextLook ?? 0);
  const ordered = medicNow ? medic() : 0;
  if (look) {
    const again = think(ordered);
    // Looks off the beat builds land on (every 30 ticks), on a tick of its own.
    let next = t + every;
    next -= ((next - state.phase) % 30 + 30) % 30;
    if (next <= t) next += 30;
    if (again) next = Math.min(next, t + soon);
    if (state.coverWant) next = Math.min(next, t + 2);
    state.nextLook = next;
  }
  if (time - state.hitAt < medicFor) return;
  sleep(Math.max(0, Math.min(air ? 4 : 30, state.nextLook - t - 1)));
}
