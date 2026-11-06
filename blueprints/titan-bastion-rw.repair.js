// Repair of titan-bastion-rw: what it gives up and what it makes, in what order. The engine only takes orders (`scrap`,
// `build`, `heal`): every decision is here, and the pilot fights on whatever is left. It wakes twice a second, and ends
// each look with `sleep`, so a quiet fortress pays nothing for it. Param `repair` 0 turns it all off.
//
// A fortress that never moves: a 141 by 9 slab of plates, the core one row under its top, a tower of plates over the
// core, 20 dart bays on the wings, two pod bays that keep a jammer's bubble over the core, six lasers on the tower and
// four radars on the end masts. What ends it is a well dug down to the core: every enemy dart flies at the core, so
// they all dig on one spot. While its pods hide it, the enemy sends them round the core's last place, and two in three
// come down on the wings, on its bays.
// What it makes, most wanted first:
// 1. The keep: anything lost within `keepR` of the core goes back at once, the nearest first (the bottom of the well),
//    under fire or not. A plate comes back at 1 percent, and one at 1 percent dies to the splash of any dart that lands
//    near it: what makes the well's floor armor is the heal after it, so the keep's plates are healed to full next.
// 2. The pod bays and the way to them: hidden, two darts in three miss the core.
// 3. The dart bays (Logan: "bastion probably just cares about keeping the fab bays up"), standing ones healed, lost
//    ones made again once their region is calm, and the way to one that hangs in the air.
// 4. The eyes: radars and the masts they stand on. Blind, it has nothing to send its darts at.
// 5. The cover over the keep out to `coverR`. Lasers are healed while they stand, never made again (`wants`).
// 6. Reactors, anchors, batteries.
// What it cannot pay for it sells for, keeping a `float` in the tank: plates that guard nothing first (the tops of the
// wing pillars over the bays), then wing batteries down to `minDense`, then the wing slab under the bays as a sieve
// (holes that never join into a cut), and for the keep, anything far from the core, never what `spare` says would cut
// it in two.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const every = param('every', 30, { min: 1, max: 30 }); // ticks between looks
const keepR = param('keepR', 10, { min: 1, max: 40 }); // cells round the core that make the keep
const coverR = param('coverR', 22, { min: 1, max: 60 }); // cells round the core whose lost plates it makes when it has money over the float
const quiet = param('quiet', 4, { min: 0, max: 30 }); // s since a region lost a part before it counts as calm
const region = param('region', 8, { min: 1, max: 60 }); // cells to a side of a region
const bayQuiet = param('bayQuiet', 6, { min: 0, max: 60 }); // s a lost bay's region must be calm before it is made again
const float = param('float', 200, { min: 0, max: 1000 }); // juice it keeps in the tank ahead of need, sold for while it has jobs to spare: nothing can shoot the tank
const siegeEvery = param('siegeEvery', 15, { min: 1, max: 30 }); // ticks between looks while the keep is being dug
const plateAt = param('plateAt', 0.9, { min: 0, max: 1 }); // share of health under which a keep plate is healed
const minDense = param('minDense', 60, { min: 0, max: 400 }); // dense batteries it keeps
const keepRing = param('keepRing', 3, { min: 0, max: 20 }); // cells round the core it never sells, even last
const routeMax = param('routeMax', 60, { min: 0, max: 500 }); // juice it pays on a way to a bay or a radar
const minReactors = param('minReactors', 4, { min: 0, max: 8 }); // reactors it keeps when it sells its last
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
// What a part sells for at full health (`own` has the real figure).
const WORTH = { armorplate: 5, densebattery: 3, fabbay: 100, reactor: 150, radar: 5, laser: 20, grapple: 1, rotator: 1.5 };
const worth = (p) => WORTH[p.type] ?? 1;

// What it may sell, worked out once at setup.
let LOOSE = []; // plates on the wing pillars over the bays: they guard nothing
let DENSE = []; // wing batteries, the furthest from the core first
let SLAB = []; // wing slab plates under the bays, the furthest first
let SEATS = []; // the plates the lasers' rotators stand on: one gone, its laser falls off with it

function setup() {
  const core = parts.find((p) => p.type === 'core');
  state.core = core.id;
  state.c = cellOf(core.id);
  state.sold = {}; // what it gave up: not fire
  state.due = {}; // what a scrap under way will bring
  state.heat = {}; // region: when it last lost a part there
  state.seen = {}; // what was lost at the last look
  state.blocked = {}; // part: when its cell was last found blocked
  state.fresh = {}; // what it made, until it is healed to full
  state.spent = {}; // juice spent by what for, for its log
  state.tellAt = 0;
  state.last = '';
  const c = state.c;
  // The tower: the columns that have a plate 13 rows over the core.
  let t0 = Infinity;
  let t1 = -Infinity;
  let bayTop = -Infinity;
  let floor = Infinity;
  const radarX = new Set();
  for (const p of parts) {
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
  const plateAt0 = new Map();
  for (const p of parts) if (p.type === 'armorplate') plateAt0.set(key(cellOf(p.id).x, cellOf(p.id).y), p.id);
  SEATS = [];
  for (const p of parts) {
    if (p.type !== 'rotator') continue;
    const id = plateAt0.get(key(cellOf(p.id).x, cellOf(p.id).y - 1));
    if (id !== undefined) SEATS.push(id);
  }
  state.tower = { x0: t0, x1: t1 };
  state.floor = floor;
  const far = (p) => fromCore(cellOf(p.id).x, cellOf(p.id).y);
  const wing = (q) => q.x < t0 || q.x > t1;
  LOOSE = parts
    .filter((p) => p.type === 'armorplate' && wing(cellOf(p.id)) && cellOf(p.id).y > bayTop && !radarX.has(cellOf(p.id).x))
    .sort((a, b) => cellOf(b.id).y - cellOf(a.id).y || far(b) - far(a))
    .map((p) => p.id);
  DENSE = parts
    .filter((p) => p.type === 'densebattery' && far(p) > keepR)
    .sort((a, b) => far(b) - far(a))
    .map((p) => p.id);
  SLAB = parts
    .filter((p) => p.type === 'armorplate' && wing(cellOf(p.id)) && cellOf(p.id).y < floor && cellOf(p.id).y > 0 && far(p) > keepR)
    .sort((a, b) => far(b) - far(a) || cellOf(b.id).y - cellOf(a.id).y)
    .map((p) => p.id);
}

const fromCore = (x, y) => Math.max(Math.abs(x - state.c.x), Math.abs(y - state.c.y));
const regionOf = (x, y) => `${Math.floor(x / region)},${Math.floor(y / region)}`;
const calmFor = (x, y, s) => time - (state.heat[regionOf(x, y)] ?? -1000) > s;
const calm = (x, y) => calmFor(x, y, quiet);

function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

/** The lost parts to make to reach `target` from the living robot, nearest the robot first, or null. */
function route(target, gone) {
  if (target.touching) return [target];
  const cells = new Map();
  for (const p of gone) if (p.type === 'armorplate' || p.type === 'densebattery') cells.set(key(p.x, p.y), p);
  // A bay and a radar stand on what is under them.
  const start = target.type === 'fabbay' ? [[target.x - 1, target.y - 1], [target.x, target.y - 1], [target.x + 1, target.y - 1]] : SIDES.map(([dx, dy]) => [target.x + dx, target.y + dy]);
  const from = new Map();
  const queue = [];
  for (const [x, y] of start) {
    const p = cells.get(key(x, y));
    if (p && !from.has(p)) {
      from.set(p, null);
      queue.push(p);
    }
  }
  for (let i = 0; i < queue.length && i < 300; i++) {
    const p = queue[i];
    if (p.touching) {
      const path = [];
      for (let q = p; q; q = from.get(q)) path.push(q);
      path.push(target);
      return path;
    }
    for (const [dx, dy] of SIDES) {
      const n = cells.get(key(p.x + dx, p.y + dy));
      if (n && !from.has(n)) {
        from.set(n, p);
        queue.push(n);
      }
    }
  }
  return null;
}

/** What the look wants made, most wanted first: `{ id, cost, why, hard }`. */
function wants(gone, eyes) {
  const list = [];
  const open = new Set();
  const add = (p, why, hard) => {
    if (open.has(p.id) || time - (state.blocked[p.id] ?? -1000) < 10) return;
    open.add(p.id);
    list.push({ id: p.id, cost: p.create, why, hard });
  };
  const reach = gone.filter((p) => p.touching);
  const near = (p) => fromCore(p.x, p.y);
  // 1: the keep, the nearest first: the bottom of the well.
  for (const p of reach.filter((q) => near(q) <= keepR && q.type !== 'reactor').sort((a, b) => near(a) - near(b) || a.create - b.create)) add(p, 'keep', true);
  // 2: the pod bays, and the way to one.
  for (const p of gone.filter(isPod)) {
    const path = route(p, gone);
    if (path) add(path[0], path.length > 1 ? 'way to pods' : 'pods', true);
  }
  // 3: the dart bays, once their region is calm, the nearest the core first; one way to a bay a look.
  let ways = 0;
  for (const p of gone.filter((q) => isDartBay(q) && calmFor(q.x, q.y, bayQuiet)).sort((a, b) => near(a) - near(b))) {
    const path = route(p, gone);
    if (!path) continue;
    if (path.length > 1) {
      const bill = path.reduce((n, q) => n + q.create, 0) - p.create;
      if (bill > routeMax || ways > 0) continue;
      ways++;
    }
    add(path[0], path.length > 1 ? 'way to bay' : 'bay', true);
  }
  // 4: the eyes. With none left it cannot aim at anything: hard.
  for (const p of gone.filter((q) => q.type === 'radar')) {
    const path = route(p, gone);
    if (path) add(path[0], path.length > 1 ? 'way to radar' : 'radar', eyes === 0);
  }
  // 5: the cover out to `coverR`, in calm regions. Not its lasers: the pilot keeps each laser it found at setup and
  // aims by what that one reads, so one made again turns to the end of its rotator's swing and stays there.
  for (const p of reach.filter((q) => q.type === 'armorplate' && near(q) <= coverR && calm(q.x, q.y)).sort((a, b) => near(a) - near(b))) add(p, 'cover', false);
  // 6: the rest.
  for (const p of reach.filter((q) => (q.type === 'reactor' || q.type === 'grapple') && calm(q.x, q.y))) add(p, p.type, false);
  return list;
}

/**
 * What it gives up for `short` juice, best first, for `think` to pick from (`spare` keeps what would cut it in two).
 * `hard`: for the keep, the pods, or a bay, it goes further down the list.
 */
function offers(short, hard, busy) {
  const out = [];
  const live = new Set();
  const at = new Set();
  let dense = -minDense;
  for (const p of parts) {
    if (state.sold[p.id]) continue;
    const c = cellOf(p.id);
    at.add(key(c.x, c.y));
    live.add(p.id);
    if (p.type === 'densebattery') dense++;
  }
  const most = Math.min(200, Math.ceil((2 * short) / 2.5) + 8);
  const ok = (id) => live.has(id) && !busy.has(id);
  for (const id of LOOSE) {
    if (out.length >= most) return out;
    if (ok(id)) out.push({ id, gives: 5 });
  }
  for (const id of DENSE) {
    if (out.length >= most || dense <= 0) break;
    if (!ok(id)) continue;
    out.push({ id, gives: 3 });
    dense--;
  }
  if (!hard) return out;
  // The wing slab as a sieve: a plate goes only with three sides or more filled, and only if each of its neighbors keeps
  // two sides or more.
  const sides = (x, y) => SIDES.reduce((n, [dx, dy]) => n + (at.has(key(x + dx, y + dy)) ? 1 : 0), 0);
  for (const id of SLAB) {
    if (out.length >= most) break;
    if (!ok(id)) continue;
    const c = cellOf(id);
    if (sides(c.x, c.y) < 3) continue;
    if (SIDES.some(([dx, dy]) => at.has(key(c.x + dx, c.y + dy)) && sides(c.x + dx, c.y + dy) - 1 < 2)) continue;
    out.push({ id, gives: 5 });
    at.delete(key(c.x, c.y));
  }
  return out;
}

/**
 * Last: for the keep with nothing else to sell, anything outside `keepRing`. Its reactors past `minReactors` first, the
 * furthest first: 150 in one job, where a plate is 5, and jobs are what runs out (stripped to a thousand parts it had
 * 11 a beat, and each plate in the well took a sale, a build and a heal; it was dug faster than that). Its energy stayed
 * full all fight on eight. Then plates, batteries, the rest of its reactors and its bays, the furthest from the core
 * first. Its core with nothing over it is a core lost to the next dart.
 */
function lastResort(busy) {
  const far = (p) => fromCore(cellOf(p.id).x, cellOf(p.id).y);
  const ok = (p) => !state.sold[p.id] && !busy.has(p.id) && far(p) > keepRing && !isPod(p);
  const reactors = parts.filter((p) => p.type === 'reactor' && ok(p)).sort((a, b) => far(b) - far(a));
  const first = reactors.slice(0, Math.max(0, reactors.length - minReactors));
  const rank = { armorplate: 0, densebattery: 1, grapple: 1, reactor: 2, fabbay: 3 };
  const rest = parts.filter((p) => rank[p.type] !== undefined && ok(p) && !first.includes(p)).sort((a, b) => rank[a.type] - rank[b.type] || far(b) - far(a));
  return first.concat(rest).slice(0, 200).map((p) => ({ id: p.id, gives: worth(p) * 0.5 }));
}

function think() {
  const gone = (lost() ?? []).filter((p) => !state.sold[p.id]);
  const seen = {};
  for (const p of gone) {
    seen[p.id] = true;
    if (!state.seen[p.id]) state.heat[regionOf(p.x, p.y)] = time;
  }
  state.seen = seen;
  const work = jobs();
  let money = tank();
  for (const j of work.jobs) if (j.kind === 'scrap') money += state.due[j.part] ?? 0;
  const busy = new Set(work.jobs.map((j) => j.part));
  let free = work.free;
  let eyes = 0;
  for (const p of parts) if (p.type === 'radar') eyes++;
  const wish = wants(gone, eyes).filter((w) => !busy.has(w.id));
  const made = {};
  let need = 0;
  let hard = false;
  let why = '';
  const make = (list) => {
    for (const w of list) {
      if (free > 0 && money >= w.cost) {
        const done = build(w.id);
        if (done.ok) {
          state.fresh[w.id] = true;
          state.spent[w.why] = (state.spent[w.why] ?? 0) + w.cost;
          money -= w.cost;
          free--;
          made[w.why] = (made[w.why] ?? 0) + 1;
        } else if (done.why === 'blocked') state.blocked[w.id] = time;
        else if (done.why === 'too many orders this tick') return;
        continue;
      }
      if (money < w.cost) {
        need += w.cost;
        hard = hard || w.hard;
        if (why === '') why = w.why;
        if (need > needMax) return;
      }
    }
  };
  make(wish.filter((w) => w.hard));
  // Heals, sold for: the pods, the keep's plates, the lasers and the plates their rotators stand on, the bays in calm
  // regions; then with what is over half the float, the radars, the plates over the keep out to `coverR`, and the rest
  // of what it made. Made at 1 percent, a bay dies to the splash of any dart that lands near it, and a laser the pilot
  // found at setup is the only one it aims (`wants`): healing them is what keeps them. A bay healed under fire died
  // again: 485 of its first 900 juice went to healing bays, most of them in the wings the enemy's darts sweep. Two
  // scans: what it made and its kit in one, the plates round the core in the other (`lost`, these two and `spare` are
  // the four a tick allows).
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
  const corePart = parts.find((p) => p.id === state.core);
  // The plates round a point 8 m over the core: the keep and the tower's lower half, where a well is dug.
  const round = corePart ? own({ of: 'armorplate', near: { x: corePart.pos.x, y: corePart.pos.y + 8 }, most: 400 }) ?? [] : [];
  for (const q of round) if (q.health < plateAt * q.maxHealth && !listed.has(q.id)) heals.push(q);
  const pods = new Set();
  for (const p of parts) if (isPod(p)) pods.add(p.id);
  const seats = new Set(SEATS);
  const rankHeal = (q) => {
    const c = cellOf(q.id);
    if (pods.has(q.id)) return 0;
    if (q.type === 'armorplate' && fromCore(c.x, c.y) <= keepR) return 1 + fromCore(c.x, c.y) / 100;
    if (q.type === 'laser' || q.type === 'rotator' || seats.has(q.id)) return 2;
    if (q.type === 'fabbay') return calmFor(c.x, c.y, bayQuiet) ? 3 : 9;
    if (q.type === 'radar' || (q.type === 'armorplate' && fromCore(c.x, c.y) <= coverR) || state.fresh[q.id]) return 5;
    return 9;
  };
  heals.sort((a, b) => rankHeal(a) - rankHeal(b) || a.health / a.maxHealth - b.health / b.maxHealth);
  let healed = 0;
  for (const q of heals) {
    const rank = rankHeal(q);
    if (free <= 0 || busy.has(q.id) || rank >= 9) continue;
    const urgent = rank < 5;
    const pay = Math.min(q.heal, urgent ? money : money - float / 2);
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
    if (done.ok) {
      const what = 'heal ' + q.type;
      state.spent[what] = (state.spent[what] ?? 0) + pay;
      money -= pay;
      free--;
      healed++;
      busy.add(q.id);
    } else if (done.why === 'too many orders this tick') break;
  }
  if (healed > 0) made.healed = healed;
  make(wish.filter((w) => !w.hard));
  const short = need + float - money;
  if (short > 0 && free > 0) {
    let offer = offers(short, hard, busy);
    let got = 0;
    for (const s of offer) got += s.gives;
    if (hard && got < short) offer = offer.concat(lastResort(busy)).slice(0, 200);
    const may = new Set(spare(offer.map((s) => s.id)) ?? []);
    got = 0;
    let n = 0;
    for (const s of offer) {
      if (free <= 0 || got >= short) break;
      if (!may.has(s.id) || busy.has(s.id) || state.sold[s.id]) continue;
      const done = scrap(s.id);
      if (done.ok) {
        state.sold[s.id] = true;
        state.due[s.id] = s.gives;
        got += s.gives;
        free--;
        n++;
      } else if (done.why === 'too many orders this tick') break;
    }
    if (n > 0) log(`sell ${n} for ${why || 'the float'}: need ${need.toFixed(1)}, have ${money.toFixed(1)}`);
  }
  if (time >= state.tellAt) {
    state.tellAt = time + 60;
    log(`spent: ${Object.keys(state.spent).map((k) => `${k} ${state.spent[k].toFixed(0)}`).join(', ')}`);
  }
  const list = Object.keys(made).map((k) => `${k} ${made[k]}`).join(', ');
  if (list !== '') say(`made ${list}: tank ${money.toFixed(1)}, ${gone.length} lost, ${eyes} radars`);
  // Its keep dug into: twice as many looks, so twice the orders (16 a look) go into the well.
  state.siege = wish.some((w) => w.why === 'keep') || heals.some((q) => rankHeal(q) < 2);
}

function tick() {
  // Its first look waits for a tick of the beat its builds land on (every 30 ticks) away from the landing, so a look and
  // a landing never fall on the same tick; which tick is its own draw (`random` is seeded per robot).
  if (!state.onBeat) {
    state.onBeat = true;
    const at = 3 + Math.floor(random() * 25);
    const wait = (at - (Math.round(time * 60) % 30) + 30) % 30;
    if (wait > 1) {
      sleep(wait - 1);
      return;
    }
  }
  if (repairOn >= 1) think();
  sleep((state.siege ? Math.min(every, siegeEvery) : every) - 1);
}
