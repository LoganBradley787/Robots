// Repair of titan-palisade-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot flies on whatever is left. It looks every `busyEvery` ticks
// while jobs run and every `every` without (a job is a few ticks and lands the tick it is done, and a new part must touch
// one that has landed, so a hole closes a ring a look), and ends each look with `sleep`; while its core's cover is being
// hit it heals that cover every tick. Param `repair` 0 turns it all off.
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
// - A keep wrecked on the ground is its cover and what shoots back: it sells what drags it about (its propellers and
//   thrusters, nothing else) whatever it needs, and the rest from the outside in to keep its reserve, its guns, turrets
//   and radar last; over its reserve it makes those, then thickens what is round its cover (`wreckR`).
// - A panel sells for what it wants: its link, batteries past `minDense`, propellers past `liftSell`; for the cover, lift
//   it is short of or a bare turret, its frames (`spare` keeps those that hold something on), and, once it cannot hold
//   itself up, its small reactor.
// Never what `spare` says would cut it in two.
// Every part it keeps that is hurt is mended once every `mendEvery` s from what is over its reserve (it healed only what
// it made, its cover, guns, rotators, radar and propellers).
//
// The busy rule (2026-11-22): a part in use (a gun firing, a propeller or thruster pushing, a rotator turning, a radar
// on) cannot be healed, nor for 1 s after. Plates, frames, batteries, reactors and the core heal any time, as before.
// For the rest it rests what it can spare: it writes the part's channel to 0 by id after the pilot's writes (this
// script runs second on every core, so its `set()` wins), heals it once it has been idle 1 s, and lets go once it is
// full, its heal ended, or after `restMax` s. What it may spare, the most hurt first, only while the tank can pay at
// least half the heal: propellers while their lift left over its weight stays over `restLift`, at most `restProps` and
// half of them a side; one thruster a side; one gun a turret while another of its guns shoots, and one rotator while
// another turret has guns, each only once nothing has hit it for `restQuiet` s; the radar only under `restRadar`. A
// part it makes (at 1 percent) is held off from the tick it lands until it is healed: in use at once, it could never be
// healed and died to the next shell (a keep on the ground made its radar back 11 times in 45 s, and sold itself into a
// wreck for it, rw against r seed 1).
// The pilot is not told: it flies and aims on what is left, as it does when a part is shot away.
//
// For the any-number-of-jobs engine and the welder (2026-11-18): it counts every order against the 16 a tick, refused
// ones too, keeping 4 for sales, pays builds and heals from what the tank holds now (it built on sales not yet landed),
// stops each sale loop at the first refusal (the rest of a `spare()` list holds together only sold whole and in order),
// never offers for sale a part with a job on it or one it made and has not healed, counts what it is selling as gone
// for lift, batteries and the cells round a frame, passes over a build refused for anything but money for the next, and
// says what it made and sold at most once a second. A wreck's sale of what drags it is propellers and thrusters only: it
// sold one part a look of whatever came next when `spare` turned those down, and stripped itself at 70 juice idle in
// the tank (rw against r, seed 1).

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
// Ticks between looks with no job running. It looked every 30 ticks, off the old half second beat builds landed on: with
// jobs landing the tick they are done, each ring of a hole waited up to half a second. Eleven robots run this script, so
// the idle look stays at 10.
const every = param('every', 10, { min: 1, max: 60 });
const busyEvery = param('busyEvery', 3, { min: 1, max: 60 }); // and with jobs running: a plate is 4 ticks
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
// s it does not offer again what `spare` turned down (it was 8: with a look every few ticks, one turned down only
// because a sale beside it was still running sat out 8 s).
const heldFor = param('heldFor', 2, { min: 0, max: 60 });
const blockFor = param('blockFor', 5, { min: 0, max: 60 }); // s a lost part found `blocked` or `not touching` is passed over
const skipFor = param('skipFor', 1, { min: 0, max: 60 }); // and one refused for another reason but money (`cut off by a sale`)
const mendEvery = param('mendEvery', 1, { min: 0.1, max: 30 }); // s between looks that mend every hurt part it keeps
const mendAt = param('mendAt', 0.9, { min: 0, max: 1 }); // share of full health under which a part not made is mended
const wreckR = param('wreckR', 5, { min: 0, max: 20 }); // cells round its core a wreck over its reserve makes back
const medicFor = param('medicFor', 3, { min: 0, max: 30 }); // s after its cover was last hit that it heals it every tick
const wayMax = param('wayMax', 8, { min: 0, max: 40 }); // cells it builds through to reach a lost rotator, gun or radar
const burnFor = param('burnFor', 4, { min: 0, max: 60 }); // s it does not make again what it made and lost before it was healed
const crashV = param('crashV', 15, { min: 5, max: 100 }); // m/s down: a hit this hard takes most of a keep
const crashIn = param('crashIn', 1.5, { min: 0.1, max: 5 }); // s to the ground at which it sells what the hit would take
// Resting (the busy rule, 2026-11-22: a part in use cannot be healed, nor for 1 s after). A hurt gun, propeller,
// thruster, rotator or radar it can spare is switched off by id after the pilot's own writes (this script runs second,
// so its `set()` wins), healed once it has been idle long enough, and let go. Param `rest` 0 turns it off.
const restOn = param('rest', 1, { min: 0, max: 1 });
const restAt = param('restAt', 0.85, { min: 0, max: 1 }); // share of full health under which a part in use is rested
const restMax = param('restMax', 2.5, { min: 1.1, max: 10 }); // s a part is held off at most, healed or not
const restProps = param('restProps', 2, { min: 0, max: 20 }); // propellers held off at once, at most half on a side
const restLift = param('restLift', 1.5, { min: 1, max: 3 }); // its lift over its weight with them off must stay over this
const restRadar = param('restRadar', 0.5, { min: 0, max: 1 }); // a radar only under this share: it is a panel's eyes
// A gun or a rotator is rested only once nothing has hit it for `restQuiet` s: one under fire would die resting, and a
// second of a gun not firing is 10 shells, twice its health in damage (v1 rested them under fire: its panels lost the
// melee faster, rw against r seeds 4 to 9, right seat). At 1.2 s, with 4 propellers at once, it lost 5 of 24 where at
// 2 and 2 it lost 2 (seeds 4 to 15, both seats, 600 s).
const restQuiet = param('restQuiet', 2, { min: 0, max: 30 });
const gunsHot = param('gunsHot', 1, { min: 0, max: 1 }); // 1: a panel makes its guns back under fire too (see wants)

// Of the 16 orders a tick (`jobs().free`, refused ones counted), those a look keeps for selling: with all 16 on heals
// the tank turned down it would never sell. And what a part sells for whole.
const SELL = 4;
const WORTH = { frame: 1, propeller: 1, gun: 1, rotator: 1.5, thruster: 1, densebattery: 3, smallreactor: 30, armorplate: 5, radar: 5, decoupler: 1, core: 50 };
const worth = (type) => WORTH[type] ?? 1;
const LIFT = 120; // N, a propeller at full
// What it writes to 0 to rest each kind of part it may rest (its def's `busy` channel).
const REST = { gun: 'fire', propeller: 'throttle', thruster: 'throttle', rotator: 'turn', radar: 'on' };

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
  state.skip = {}; // part: when a build of it was refused for another reason but money or a blocked cell
  state.tally = {}; // what it made and sold since it last said so
  state.toldAt = -100;
  state.mendAt = -100;
  state.next = -1; // tick of its next look
  state.hp = {}; // part id: { h, at } its health at the last look and when it last fell
  state.rest = {}; // part id: { ch, since, fresh, healed } while it is held off to be healed
  state.restWake = -1; // tick at which a part held off is next due to be healable
}

/** Holds off every part it rests: written every tick it runs, and made again while it sleeps. */
function holdRests() {
  for (const id in state.rest) set(id, state.rest[id].ch, 0);
}

/**
 * Which hurt parts in use to rest now, and which to let go. `kit` is this look's `own()` list, `live` the ids alive,
 * `busy` the parts with a job on them. A part is let go once full, once its heal ended, or after `restMax` s. Started:
 * the most hurt first, one gun a turret while another of its guns shoots, one rotator while another turret has guns,
 * propellers while the lift left stays over `restLift`, one thruster a side, the radar only under `restRadar`.
 */
function pickRests(kit, live, busy, now, cash) {
  const t = Math.round(time * 60);
  const held = { gun: {}, rotator: 0, pa: 0, pb: 0, props: 0, ta: 0, tb: 0, radar: 0 };
  const byId = new Map(kit.map((q) => [q.id, q]));
  // When each part it may rest last lost health (`own()` lists them all at each look).
  for (const q of kit) {
    if (!REST[q.type]) continue;
    const h = state.hp[q.id];
    if (!h) state.hp[q.id] = { h: q.health, at: -100 };
    else {
      if (q.health < h.h - 0.01) h.at = time;
      h.h = q.health;
    }
  }
  let owed = 0; // what the heals of the parts it holds off still cost
  for (const id of Object.keys(state.rest)) {
    const r = state.rest[id];
    const q = byId.get(id);
    const share = q ? q.health / q.maxHealth : 0;
    const done = !live.has(id) || state.sold[id] || share >= 1 || (r.healed && !busy.has(id)) || time - r.since > restMax;
    if (done) {
      delete state.rest[id];
      continue;
    }
    if (r.fresh) continue;
    if (!r.healed && q) owed += q.heal;
    countRest(held, id);
  }
  if (restOn < 1 || cash < 0.05) return;
  const want = kit.filter((q) => REST[q.type] && !state.rest[q.id] && !busy.has(q.id) && !state.sold[q.id] && q.busy > 0 && q.health / q.maxHealth < (q.type === 'radar' ? restRadar : restAt));
  want.sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
  const turrets = Object.keys(now.guns).filter((k) => now.rot[k] && now.guns[k] > 0).length;
  for (const q of want) {
    const b = BP.get(q.id);
    if (!b) continue;
    // Only what the tank can pay at least half the heal of now: held off and not healed, it is downtime for nothing.
    if (cash - owed < 0.5 * q.heal) continue;
    if ((q.type === 'gun' || q.type === 'rotator') && time - (state.hp[q.id]?.at ?? -100) < restQuiet) continue;
    if (q.type === 'gun') {
      if (!b.turret || (held.gun[b.turret] ?? 0) > 0 || (now.guns[b.turret] ?? 0) < 2) continue;
    } else if (q.type === 'rotator') {
      if (held.rotator > 0 || turrets < 2) continue;
    } else if (q.type === 'propeller') {
      const side = b.side;
      if (now.wreck || now.down || held.props >= restProps || (side !== '' && held[side] >= Math.ceil(restProps / 2))) continue;
      if (now.lift - LIFT * (held.props + 1) < restLift * now.weight) continue;
    } else if (q.type === 'thruster') {
      const side = b.side;
      if (side === '' || held[side] > 0) continue;
    } else if (q.type === 'radar') {
      if (held.radar > 0) continue;
    }
    state.rest[q.id] = { ch: REST[q.type], since: time, fresh: false, healed: false };
    owed += q.heal;
    countRest(held, q.id);
    state.tally['rested ' + q.type] = (state.tally['rested ' + q.type] ?? 0) + 1;
    const wake = t + Math.ceil(q.busy * 60) + 1;
    if (state.restWake < t || wake < state.restWake) state.restWake = wake;
  }
}

const thrusterSide = (tags) => {
  for (const t of tags) {
    if (t === 'ta' || t.endsWith('.ta')) return 'ta';
    if (t === 'tb' || t.endsWith('.tb')) return 'tb';
  }
  return '';
};

function countRest(held, id) {
  const b = BP.get(id);
  if (!b) return;
  if (b.type === 'gun' && b.turret) held.gun[b.turret] = (held.gun[b.turret] ?? 0) + 1;
  else if (b.type === 'rotator') held.rotator++;
  else if (b.type === 'radar') held.radar++;
  else if (b.type === 'propeller') {
    held.props++;
    if (b.side) held[b.side]++;
  } else if (b.type === 'thruster' && b.side) held[b.side]++;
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
    BP.set(p.id, { id: p.id, type: p.type, x: q.x, y: q.y, turret: turretOf(p.tags), side: p.type === 'thruster' ? thrusterSide(p.tags) : sideOf(p.tags) });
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
  if (text === state.last || time - (state.saidAt ?? -100) < 1) return;
  state.last = text;
  state.saidAt = time;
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
    if (!p || open.has(p.id) || time - (state.blocked[p.id] ?? -1000) < blockFor || time - (state.skip[p.id] ?? -1000) < skipFor || time < (state.burnt[p.id] ?? -1)) return;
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
    // Then, over its reserve, what thickens its cover: it sat on 70 juice from 60 s on with its turrets out of reach
    // (rw against r, seed 1). Nothing that drags it about: it would sell that again.
    const thick = reach.filter((q) => fromCore(q.x, q.y) <= wreckR && q.type !== 'propeller' && q.type !== 'thruster' && q.type !== 'smallreactor' && calm(q.x, q.y));
    for (const p of thick.sort((a, b) => fromCore(a.x, a.y) - fromCore(b.x, b.y))) add(p, 'shell', false);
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
  //    fire too; the rest when calm. With `gunsHot` a panel makes every gun of a standing turret back under fire too,
  //    bare turrets first: held off from the tick it lands until healed, a gun is back whole for 1 juice in a few
  //    ticks, where one made at 1 percent and fired at once died to the next shell (the busy rule took the heals that
  //    kept its guns whole while they fired).
  for (const p of all.filter((q) => q.type === 'rotator')) add(wayTo(p, gone), 'turret', !state.keep);
  const hot = gunsHot >= 1 && restOn >= 1 && !state.keep;
  const guns = all.filter((q) => q.type === 'gun' && !(BP.get(q.id)?.turret && !now.rot[BP.get(q.id).turret]));
  const bareOf = (q) => (BP.get(q.id)?.turret ? !now.guns[BP.get(q.id).turret] : false);
  guns.sort((a, b) => (bareOf(a) ? 0 : 1) - (bareOf(b) ? 0 : 1));
  for (const p of guns) {
    const bare = bareOf(p);
    if (bare || hot || calm(p.x, p.y)) add(wayTo(p, gone), 'gun', (bare || hot) && !state.keep);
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
function offers(short, hard, live, now, busy, drag) {
  const out = [];
  // Never a part with a job on it, nor one it made and has not healed (at 1 percent it sells for half its build).
  const ok = (id) => live.has(id) && !busy.has(id) && !state.sold[id] && !state.fresh[id] && !state.rest[id] && time - (state.held[id] ?? -1000) >= heldFor && id !== state.coreId && !state.cover.includes(id);
  const most = drag ? 60 : Math.min(60, Math.ceil(2 * short) + 6);
  const byFar = (a, b) => fromCore(b.x, b.y) - fromCore(a.x, a.y);
  const mine = [];
  for (const id of live) {
    const b = BP.get(id);
    if (b && ok(id)) mine.push(b);
  }
  if (drag) {
    for (const b of mine.filter((q) => q.type === 'propeller' || q.type === 'thruster').sort(byFar)) if (out.length < most) out.push({ id: b.id, gives: 1 });
    return out;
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
 * The core and its cover healed while they are hit: only what is hurt, has no job on it and is not in use, the core
 * and what is lowest first, leaving `SELL` orders for the look. One scan.
 */
function medic() {
  const ids = [state.coreId];
  for (const id of state.armor) if (state.liveCover && state.liveCover.has(id)) ids.push(id);
  const list = own({ of: ids }) ?? [];
  const work = jobs();
  const busy = new Set(work.jobs.map((j) => j.part));
  let free = work.free;
  const hurt = list.filter((q) => q.health < q.maxHealth && !busy.has(q.id) && !(q.busy > 0));
  hurt.sort((a, b) => (a.id === state.coreId ? -1 : b.id === state.coreId ? 1 : a.health / a.maxHealth - b.health / b.maxHealth));
  for (const q of hurt) {
    if (free <= SELL) break;
    heal(q.id, 1);
    free--;
  }
}

function think() {
  const work = jobs();
  const busy = new Set(work.jobs.map((j) => j.part));
  const live = new Set();
  // What lives now and stays: a part being sold counts as gone for lift, batteries, power and the cells round a frame.
  const now = { at: new Set(), radar: 0, rot: {}, guns: {}, lift: 0, pa: 0, pb: 0, weight: self.mass * 9.81, dense: 0, reactors: 0, core: null, wreck: false, down: false, drags: 0 };
  for (const p of parts) {
    live.add(p.id);
    if (state.sold[p.id]) continue;
    const c = cellOf(p.id);
    now.at.add(key(c.x, c.y));
    if (p.type === 'radar') now.radar++;
    else if (p.type === 'propeller') {
      now.lift += LIFT;
      now.drags++;
      const side = sideOf(p.tags);
      if (side !== '') now[side]++;
    } else if (p.type === 'thruster') now.drags++;
    else if (p.type === 'smallreactor') now.reactors++;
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
  // `cash` is what the tank holds now, `money` that and what the sales under way will bring. Builds and heals are paid
  // from cash: a build ordered on a sale that has not landed is refused (`tank short`), and a heal on it stops short.
  let cash = tank();
  let money = cash;
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  // The orders it has left this tick (16 less the medic's), refused ones counted too.
  let free = work.free;
  const wish = wants(gone, now).filter((w) => !busy.has(w.id));
  const made = {};
  let need = 0;
  let hard = false;
  let why = '';
  let left = 0; // wants it could pay and had no order for
  // `sellFor`: what it cannot pay goes on `need`, sold for. Off for what the keep holds its reserve back from while it
  // flies, since it sells for its reserve only once wrecked.
  const make = (list, keepBack, sellFor) => {
    for (const w of list) {
      if (busy.has(w.id)) continue;
      if (money - w.cost >= keepBack) {
        // Paid, but the sale for it has not landed: the money is kept for it, and it waits a look.
        if (cash - w.cost < keepBack) {
          money -= w.cost;
          continue;
        }
        if (free <= SELL) {
          left++;
          continue;
        }
        const done = build(w.id);
        free--;
        if (done.ok) {
          state.fresh[w.id] = w.why;
          // Made at 1 percent: held off from the tick it lands, so it is healable at once and not shot up in use.
          if (restOn >= 1 && REST[w.type]) state.rest[w.id] = { ch: REST[w.type], since: time, fresh: true, healed: false };
          state.spent[w.why] = (state.spent[w.why] ?? 0) + w.cost;
          money -= w.cost;
          cash -= w.cost;
          busy.add(w.id);
          made[w.why] = (made[w.why] ?? 0) + 1;
        } else if (done.why === 'blocked' || done.why === 'not touching') {
          state.blocked[w.id] = time;
          if (w.why === 'cover') say(`cover ${w.id} ${done.why}`);
        } else if (done.why !== 'tank short' && done.why !== 'busy') state.skip[w.id] = time;
        continue;
      }
      if (!sellFor) continue;
      need += w.cost;
      hard = hard || w.hard;
      if (why === '') why = w.why;
      if (need > 40) return;
    }
  };
  const short = now.lift < liftSafe * now.weight && !now.down;
  // The keep holds `reserve` for its cover: only the cover may take the tank under it.
  const hold = state.keep ? reserve : float;
  // Power too while it still flies with its batteries all but empty: down to 4 percent with 41 held for its cover, it
  // would not pay 15 for a reactor (stripped by hand, alone).
  const dark = !now.wreck && self.energy.stored < 0.2 * self.energy.capacity;
  make(wish.filter((w) => w.hard && (w.why === 'cover' || (dark && w.why === 'power'))), 0, true);
  // What it cannot fly, see or shoot without is paid from all it holds, and what it sells for: the keep sold for lift
  // and a gun with its tank under its reserve, then held the reserve back from them, and sat on what it sold (6.9 in the
  // tank for 30 s, its lift never made; 17 in the old script). The reserve is for what it wants when calm.
  make(wish.filter((w) => w.hard && w.why !== 'cover'), 0, true);
  // Heals: what it made, the core, the cover, the turrets and the eyes; once every `mendEvery` s every hurt part it has
  // (it never healed a frame, a battery or a reactor it did not make). One scan either way, the same one each time the
  // cover's health is summed from.
  const mendNow = time - state.mendAt >= mendEvery && time - state.hitAt >= medicFor;
  if (mendNow) state.mendAt = time;
  const fresh = Object.keys(state.fresh).slice(0, 40);
  const kit = (mendNow ? own() : own({ of: fresh.concat(state.cover, Object.keys(state.rest), [state.coreId, 'gun', 'rotator', 'radar', 'propeller', 'thruster']) })) ?? [];
  pickRests(kit, live, busy, now, cash);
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
    // In use (`busy`: a gun firing, a rotator turning, a propeller pushing, the radar on, within the last second): heal()
    // refuses it, and what it made stays on `fresh` for a look it is not.
    if (busy.has(q.id) || state.sold[q.id] || q.busy > 0) continue;
    const b = BP.get(q.id);
    const cov = q.id === state.coreId ? 0 : state.liveCover.has(q.id) && state.armor.includes(q.id) ? 1 : -1;
    if (cov === 1 && share >= plateAt && !state.fresh[q.id]) continue;
    // A propeller is 15 health, three shells: healed while it stands it costs half of one made again, and is never at 1
    // percent. Short of lift, as soon as anything.
    const prop = q.type === 'propeller' && !now.wreck;
    q.rank = cov === 0 ? 0 : cov === 1 ? 1 : q.type === 'rotator' || q.type === 'radar' || (prop && short) || state.rest[q.id] ? 2 : q.type === 'gun' || prop ? 3 : 4;
    if (q.rank === 4 && !state.fresh[q.id] && share >= mendAt) continue;
    q.calm = b ? calm(b.x, b.y) : true;
    heals.push(q);
  }
  if (state.coverHp >= 0 && coverHp < state.coverHp - 0.01) state.hitAt = time;
  state.coverHp = coverHp;
  heals.sort((a, b) => a.rank - b.rank || a.health / a.maxHealth - b.health / b.maxHealth);
  let healed = 0;
  for (const q of heals) {
    if (free <= SELL) break;
    // Rotators, the radar and lift it is short of are healed from all it holds on the keep too: it made 29 propellers
    // and healed none, each left at 1 percent for one shell, while it held its reserve.
    const urgent = q.rank <= 2 || (!state.keep && q.rank === 3 && q.calm);
    const pay = Math.min(q.heal, q.rank <= 1 ? cash : cash - (urgent ? 0 : hold));
    if (pay < 0.02) {
      if (urgent && need <= 40) {
        need += q.heal;
        hard = true;
        if (why === '') why = 'healing';
      }
      continue;
    }
    const share = q.health / q.maxHealth;
    const done = heal(q.id, Math.min(1, share + ((1 - share) * pay) / Math.max(q.heal, 1e-6)));
    free--;
    if (done.ok) {
      const what = 'heal ' + q.type;
      const paid = done.cost ?? pay;
      state.spent[what] = (state.spent[what] ?? 0) + paid;
      money -= paid;
      cash -= paid;
      healed++;
      busy.add(q.id);
      if (state.rest[q.id]) state.rest[q.id].healed = true;
    }
  }
  if (healed > 0) made.healed = healed;
  make(wish.filter((w) => !w.hard), hold, !(state.keep && !now.wreck));
  // The keep sells for its reserve only once wrecked: flying, it keeps its weight as the pilot knows it (with 26 parts
  // sold at its spawn to fill the reserve it came down at 52 m/s where the r came down at 38, and lost its core in the
  // crash, seed 1).
  let shortBy = need + (state.keep && !now.wreck ? 0 : hold) - money;
  // A wreck sells what would drag it about whether it needs the juice or not: those, and nothing else.
  const drag = now.wreck && shortBy <= 0 && now.drags > 0;
  if (drag) shortBy = 1e9;
  let sold = 0;
  let got = 0;
  if (shortBy > 0 && free > 0) {
    const offer = offers(shortBy, hard, live, now, busy, drag);
    const gives = new Map(offer.map((s) => [s.id, s.gives]));
    const may = offer.length > 0 ? spare(offer.map((s) => s.id)) : null;
    if (may) {
      const kept = new Set(may);
      for (const s of offer) if (!kept.has(s.id)) state.held[s.id] = time;
      // `spare` keeps each id with all those before it gone: its list holds together only sold whole and in order, so
      // the first refusal (cut off by a sale under way, or it would cut one off) ends the loop, and the rest wait for
      // the next look and a fresh `spare`.
      for (const id of may) {
        if (free <= 0 || got >= shortBy) break;
        const done = scrap(id);
        free--;
        if (!done.ok) break;
        state.sold[id] = true;
        state.due[id] = gives.get(id) ?? 1;
        got += gives.get(id) ?? 1;
        sold++;
      }
    }
  }
  // What it made and sold, once a second at most: it looks every few ticks while it works.
  const t = state.tally;
  for (const k of Object.keys(made)) t[k] = (t[k] ?? 0) + made[k];
  if (sold > 0) {
    t.sold = (t.sold ?? 0) + sold;
    t.got = (t.got ?? 0) + got;
    t.for = drag ? 'what drags it' : why || (state.keep ? 'the reserve' : 'the float');
  }
  if (time - state.toldAt >= 1 && Object.keys(t).length > 0) {
    state.toldAt = time;
    const list = Object.keys(t).filter((k) => k !== 'sold' && k !== 'got' && k !== 'for').map((k) => `${k} ${t[k]}`).join(', ');
    const sale = t.sold ? `sold ${t.sold} (${t.got}) for ${t.for}` : '';
    log(`${[list === '' ? '' : `made ${list}`, sale].filter((x) => x !== '').join('; ')}: tank ${money.toFixed(1)}, ${gone.size} lost`);
    state.tally = {};
  }
  if (time >= state.tellAt) {
    state.tellAt = time + 60;
    log(`spent: ${Object.keys(state.spent).map((k) => `${k} ${state.spent[k].toFixed(1)}`).join(', ')}`);
  }
  // Out of orders with more it could pay for: look again next tick.
  return left > 0;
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
  if (list.length === 0) return;
  list.sort((a, b) => b.w - a.w);
  const may = spare(list.slice(0, 40).map((q) => q.id)) ?? [];
  let free = work.free;
  let n = 0;
  // Stopped at the first refusal: the rest of a `spare` list holds together only sold whole and in order.
  for (const id of may) {
    if (free <= 0) break;
    const done = scrap(id);
    free--;
    if (!done.ok) break;
    state.sold[id] = true;
    state.unsell[id] = true;
    state.due[id] = worth(BP.get(id)?.type);
    n++;
  }
  if (n > 0) say(`sell ${n} before the ground: ${self.vel.y.toFixed(0)} m/s down`);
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
  }
  holdRests();
  const t = Math.round(time * 60);
  // Its first look on a tick of its own draw (`random` is seeded per robot): eleven of it spawned together look on
  // different ticks.
  if (state.next < 0) state.next = t + 1 + Math.floor(random() * every);
  // The keep in the air: how soon it hits the ground, every few ticks.
  let air = false;
  if (state.keep) {
    const h = self.pos.y - (ground ? ground.y : 0) - 1.5;
    air = h > 4 || Math.abs(self.vel.y) > 4;
    if (self.vel.y < -crashV && h / -self.vel.y < crashIn) crashSale();
  }
  if (time - state.hitAt < medicFor) medic();
  if (t >= state.next) {
    const again = think();
    // Jobs running (what it just ordered, a sale, a heal): it looks again as soon as they land.
    const running = (jobs()?.jobs.length ?? 0) > 0;
    state.next = t + (again ? 1 : running ? busyEvery : every);
    // A part held off is looked at again the tick it can be healed.
    if (state.restWake > t) state.next = Math.min(state.next, state.restWake);
  }
  if (time - state.hitAt < medicFor) return;
  sleep(Math.max(0, Math.min(air ? 4 : 60, state.next - t - 1)));
}
