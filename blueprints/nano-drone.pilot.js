// Pilot for the nano drone: the repair drone's flying and repair, and nanotech on top (`make`, `module`, `forget`): it
// carries the weapon the fight calls for and sells the rest. Its blueprint has two modules, a laser turret on its mast
// (`toplaser`) and a gun pod (`gunpod`) it hangs under each end of its belly. The laser swings only over the top, so:
// - a target level with it or above: the laser, and it hides under the target as the repair drone does;
// - a target below it (anything on the ground): the guns, and it hovers over the target;
// - nothing tracked for `idleAfter` seconds: it sells both into its tank (a laser is the first thing shot off), and
//   makes again what the next target calls for.
// Whatever it does not want any more it sells, outermost first, and forgets: `module()` gives it back on demand.
// When it is short of lift and cannot reach the cell a propeller was lost from, it makes one wherever one fits on the
// side that is short (`canMake`), not where it was. No keys, it runs from deploy.
// - Flying: as the enemy drone (time-optimal leaning, balance from its parts, height braking just in time): it holds a
//   spot `standoff` meters beside and `above` meters over what its radar tracks, home with nothing tracked. Left and
//   right go by where the propellers are, not their tags, and the sums are made every tick, so it flies on what it has.
// - Repair (`repair` 1, 0 turns it all off): see `repairs()` at the bottom.

const repairOn = param('repair', 1, { min: 0, max: 1 }); // 0: it never scraps, builds or heals
const climb = param('climb', 10, { min: 0.5, max: 30 }); // m/s, fastest climb or sink it asks for
const lift = param('lift', 120, { min: 10, max: 1000 }); // N, one propeller's full push (the propeller part)
const gyroTorque = param('gyroTorque', 40, { min: 0, max: 1000 }); // N m, the gyro's full torque (the gyro part)
const lean = (param('lean', 50, { min: 0, max: 70 }) * Math.PI) / 180; // most it leans, degrees
const steer = param('steer', 0.08, { min: 0.01, max: 0.5 }); // radians of lean per m/s it is off the sideways speed it wants
const turnLift = param('turnLift', 0.15, { min: 0, max: 1 }); // most throttle it adds over what the height asks for, to turn
const margin = param('margin', 0.7, { min: 0.1, max: 1 }); // share of its turning or climbing power it plans braking on
const speed = param('speed', 12, { min: 1, max: 40 }); // m/s, fastest it flies sideways to get somewhere
const standoff = param('standoff', 150, { min: 5, max: 300 }); // m to the side of the robot it tracks
const above = param('above', -15, { min: -100, max: 100 }); // m above it (its laser is on top: it wants the target over it)
const minMass = param('minMass', 10, { min: 0, max: 1000 }); // kg: lighter robots are missiles (dodged, not chased)
const maxSpeed = param('maxSpeed', 30, { min: 1, max: 1000 }); // m/s: anything faster is a missile or a drone bomb
const reserve = param('reserve', 0.65, { min: 0.2, max: 1 }); // share of full lift it may lean on
const floor = param('floor', 10, { min: 0, max: 200 }); // m: its lowest part never asked to go below this height
const every = param('every', 6, { min: 1, max: 60 }); // ticks between looks at what repair could do
const safe = param('safe', 1.3, { min: 1, max: 3 }); // times its weight in lift: under this, propellers come before anything
const landAt = param('landAt', 1.12, { min: 0.5, max: 2 }); // times its weight in lift: under this, with nothing to trade, it lands
const tradeAt = param('tradeAt', 2, { min: 1, max: 20 }); // propellers more on one side than the other before it trades
const lopsided = param('lopsided', 6, { min: 1, max: 20 }); // propellers more on one side than the other that it cannot leave, under fire or not
const healAt = param('healAt', 0.9, { min: 0.1, max: 1 }); // share of full health under which it heals what it can
const wanted = param('wanted', 1.6, { min: 1, max: 3 }); // times its weight in lift: over this it leaves propellers lost under fire
const quiet = param('quiet', 3, { min: 0, max: 30 }); // s since it last lost a part before it counts as out of the fire
const quick = param('quick', 2, { min: 0, max: 30 }); // s: a part lost this soon after it was made says the cell is under fire
const hot = param('hot', 6, { min: 0, max: 60 }); // s it leaves such a cell alone
const away = param('away', 330, { min: 50, max: 500 }); // m it stays from what it tracks while it has no weapon
const idleAfter = param('idleAfter', 8, { min: 0, max: 120 }); // s with nothing tracked before it sells its weapons
const below = param('below', 4, { min: 0, max: 100 }); // m a target's center is under its core for the guns to be wanted
const settle = param('settle', 1.5, { min: 0, max: 30 }); // s a new weapon is wanted before it changes
const gunAbove = param('gunAbove', 45, { min: 5, max: 200 }); // m over a target it hovers with its guns
const gunSide = param('gunSide', 25, { min: 0, max: 200 }); // m to the side of it
const reach = param('reach', 6, { min: 1, max: 20 }); // cells from its core it looks for a free spot for a propeller

function setup() {
  state.home = { x: self.pos.x, y: self.pos.y };
  state.last = '';
  state.landing = false;
  state.lastLoss = -Infinity;
  state.sold = {};
  state.goneCount = 0;
  state.made = {};
  state.hot = {};
  // Its height when its lowest part is on the ground: where it is on the ground.
  let low = self.pos.y;
  for (const p of parts) if (p.pos.y < low) low = p.pos.y;
  state.low = self.pos.y - low + 0.5;
  // The middle of the drone in cells: the core's. `lost()` says cells, not places.
  const cell = (p) => p.id.match(/@(-?\d+),(-?\d+)/).slice(1).map(Number);
  const [mx, my] = cell(parts.find((p) => p.type === 'core'));
  state.mid = mx;
  state.core = my;
  // Where its weapons go: the laser on the mast, a gun pod under each end of the belly row.
  state.mast = Math.max(...parts.filter((p) => p.type === 'frame' && cell(p)[0] === mx).map((p) => cell(p)[1]));
  const ends = parts.filter((p) => p.type === 'frame' && cell(p)[1] === 0).map((p) => cell(p)[0]);
  state.pods = [Math.min(...ends), Math.max(...ends)];
  state.mode = 'laser';
  state.want = 'laser';
  state.since = 0;
  state.seen = 0;
}

/** One of its own propellers. */
const prop = (p) => p.type === 'propeller';

/** The drone as a body that turns: moment of inertia and propeller lever arms, from every part still attached. */
function body() {
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  // Each part along and across the robot, read once (not once per loop below).
  const n = parts.length;
  const us = [];
  const vs = [];
  let mass = 0;
  let mu = 0;
  let mv = 0;
  for (let i = 0; i < n; i++) {
    const p = parts[i];
    const dx = p.pos.x - self.pos.x;
    const dy = p.pos.y - self.pos.y;
    const u = dx * c + dy * s;
    const v = -dx * s + dy * c;
    us[i] = u;
    vs[i] = v;
    mass += p.mass;
    mu += p.mass * u;
    mv += p.mass * v;
  }
  const cu = mass > 0 ? mu / mass : 0;
  const cv = mass > 0 ? mv / mass : 0;
  let inertia = 0;
  for (let i = 0; i < n; i++) inertia += parts[i].mass * ((us[i] - cu) ** 2 + (vs[i] - cv) ** 2 + 1 / 6);
  let sum = 0; // equal throttle on every propeller turns it by lift * throttle * sum
  let split = 0; // rprop minus lprop: a throttle difference d turns it by lift * d * split
  let right = 0; // lever arms of the propellers right of the center of mass: all at full is the hardest ccw turn
  let left = 0;
  for (let i = 0; i < n; i++) {
    const p = parts[i];
    if (!prop(p)) continue;
    const u = us[i] - cu;
    sum += u;
    split += p.tags.includes('rprop') ? u : -u;
    if (u > 0) right += u;
    else left -= u;
  }
  return { inertia, sum, split, right, left };
}

function fly(vx, height, vy) {
  const g = 9.81;
  const props = parts.filter(prop).length;
  const up = props * lift * Math.max(0.3, Math.cos(self.angle));
  const rise = Math.max(0.5, up / self.mass - g);
  let climbing = vy;
  if (climbing === undefined) {
    const err = height - self.pos.y;
    const stop = err > 0 ? g : rise;
    climbing = Math.sign(err) * Math.min(Math.sqrt(2 * margin * stop * Math.abs(err)), 3 * Math.abs(err), climb);
  }
  const upward = clamp(5 * (climbing - self.vel.y), -g, rise);
  const throttle = clamp((self.mass * (g + upward)) / Math.max(up, 1e-9), 0, 1);

  // Leaning left (counterclockwise) pushes it left: lean against the sideways speed it is short of. A heavy drone
  // leans less: never so far that `reserve` of its full lift, tilted, no longer holds its weight.
  const most = Math.min(lean, Math.acos(clamp((self.mass * g) / Math.max(1, reserve * props * lift), 0, 1)));
  const want = clamp(-steer * (vx - self.vel.x), -most, most);
  const off = want - self.angle;
  const b = body();
  const ccw = lift * b.right + gyroTorque;
  const cw = lift * b.left + gyroTorque;
  const stopping = off >= 0 ? cw : ccw;
  const spinUp = (margin * stopping) / Math.max(1, b.inertia);
  const spin = Math.sign(off) * Math.min(Math.sqrt(2 * spinUp * Math.abs(off)), 6 * Math.abs(off));
  const torque = clamp((b.inertia * (spin - self.angVel)) / (4 * dt), -cw, ccw);
  const gyro = clamp(torque, -gyroTorque, gyroTorque);
  let base = throttle;
  let diff = 0;
  // Turning comes first, but it may add at most `turnLift` to the throttle the height asked for.
  for (let i = 0; i < 4; i++) {
    diff = b.split !== 0 ? (torque - gyro - lift * base * b.sum) / (lift * b.split) : 0;
    const d = Math.abs(diff);
    base = d >= 0.5 ? 0.5 : clamp(throttle, d, 1 - d);
    base = Math.min(base, Math.max(throttle + turnLift, Math.min(throttle, 1 - d)));
  }
  set('lprop', 'throttle', clamp(base - diff, 0, 1));
  set('rprop', 'throttle', clamp(base + diff, 0, 1));
  set('stab', 'spin', gyroTorque > 0 ? clamp(-gyro / gyroTorque, -1, 1) : 0); // the gyro's spin is clockwise positive
}

/** The lowest height its core may be asked for: `floor` plus how far its lowest part hangs below its core. */
function lowestOk() {
  if (state.lowAt === frame) return state.low;
  let low = self.pos.y;
  for (const p of parts) if (p.pos.y < low) low = p.pos.y;
  state.lowAt = frame;
  state.low = floor + (self.pos.y - low);
  return state.low;
}

/** Gives a part up, remembering it was given up and not shot off. */
function sell(id) {
  state.sold[id] = true;
  scrap(id);
}

/** Makes a lost part, which is then its own again to lose. Whether it could. */
function rebuild(id) {
  const ok = build(id).ok;
  if (ok) delete state.sold[id];
  return ok;
}

/** Says a line once, when it changes. */
function say(text) {
  if (text === state.last) return;
  state.last = text;
  log(text);
}

/** What it has and what it lacks, for the rest of repair to read. */
function look() {
  const gone = lost();
  // What it scrapped itself is no sign of fire: counted as one, each sale stopped it spending what the sale brought,
  // and the tank drained into healing the laser, one propeller at a time, until it fell.
  const shot = gone.filter((p) => !state.sold[p.id]).length;
  if (shot > state.goneCount) state.lastLoss = time;
  state.goneCount = shot;
  // A part it made that is gone again within `quick` seconds: that cell is under fire, and left alone for `hot` seconds.
  for (const p of gone) {
    if (state.made[p.id] === undefined) continue;
    if (time - state.made[p.id] < quick) state.hot[p.id] = time + hot;
    delete state.made[p.id];
  }
  const mine = parts.filter(prop);
  const left = mine.filter((p) => p.tags.includes('lprop')).length;
  const right = mine.length - left;
  const weight = self.mass * 9.81;
  return {
    gone,
    mine,
    left,
    right,
    weight,
    lift: mine.length * lift,
    hold: tank(),
    plates: parts.filter((p) => p.type === 'armorplate'),
    // The nearest thing shooting at it: repair works away from it.
    enemy: contacts.find((c) => c.side === 'enemy' && c.core && c.mass >= minMass),
  };
}

/** The propeller to make next: on the side that has fewer, away from the enemy, nearest the middle first. */
function nextProp(s) {
  const open = s.gone.filter((p) => p.type === 'propeller' && p.touching && !(state.hot[p.id] > time));
  const short = s.left <= s.right ? 'lprop' : 'rprop';
  const side = open.filter((p) => p.tags.includes(short));
  const list = side.length > 0 ? side : open;
  const toward = s.enemy ? Math.sign(s.enemy.pos.x - self.pos.x) : 0;
  const rank = (p) => toward * (p.x - state.mid) + 0.1 * Math.abs(p.x - state.mid);
  return list.slice().sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * A plate to give up: from the heavier end, then the one furthest from the enemy. 20 kg each on 6 m arms: two off one end
 * throws the weight so far to the other that it flips over and falls.
 */
function sparePlate(s) {
  const toward = s.enemy ? s.enemy.pos.x - self.pos.x : 0;
  const heavier = Math.sign(s.plates.reduce((n, p) => n + p.pos.x - self.pos.x, 0));
  const rank = (p) => (Math.sign(p.pos.x - self.pos.x) === heavier ? -1e6 : 0) + (p.pos.x - self.pos.x) * toward;
  return s.plates.slice().sort((a, b) => rank(a) - rank(b))[0];
}

/**
 * Rung 3: propellers from the side that has more buy one for the side that has fewer, so it stays level. The outermost
 * one goes: it was the one doing most to tip it.
 */
function trade(s) {
  const more = s.right > s.left ? 'rprop' : 'lprop';
  if (Math.abs(s.right - s.left) < tradeAt) return undefined;
  const list = s.mine.filter((p) => p.tags.includes(more)).slice();
  list.sort((a, b) => Math.abs(b.pos.x - self.pos.x) - Math.abs(a.pos.x - self.pos.x));
  return list[0];
}

/** Module parts are tagged with their module's name; these are the weapons it makes and sells. */
const WEAPON = ['toplaser', 'gunpod'];
const weapon = (p) => p.tags.some((t) => WEAPON.includes(t));

/**
 * The weapon the target calls for, changed only once it has been wanted for `settle` seconds: the laser swings over
 * the top only, so a target below it calls for the guns.
 */
function choose(s) {
  let want = state.mode;
  if (s.enemy) {
    state.seen = time;
    want = s.enemy.pos.y < self.pos.y - below ? 'guns' : 'laser';
  } else if (time - state.seen > idleAfter) want = 'idle';
  if (want !== state.want) {
    state.want = want;
    state.since = time;
  }
  if (want !== state.mode && time - state.since >= settle) {
    say(`wants ${want}`);
    state.mode = want;
  }
  return state.mode;
}

/**
 * The parts of what it wants on it, as module() lays them out (one look: each counts as a scan). The pod is laid out
 * once and moved for the other end, its tags renamed so the gun script sees two turrets.
 */
function plan(mode) {
  if (mode === 'laser') return module('toplaser', { x: state.mid, y: state.mast + 2 }) ?? [];
  if (mode !== 'guns') return [];
  const pod = module('gunpod', { x: state.pods[0], y: -1 }) ?? [];
  return state.pods.flatMap((x, i) => pod.map((p) => ({ ...p, x: p.x + x - state.pods[0], tags: p.tags.map((t) => t.replace(/^pod\./, `pod${i + 1}.`)) })));
}

/** The next part of what it wants that it does not have, or undefined. A part is there if one has its own tag. */
function nextWeapon(mode) {
  for (const p of plan(mode)) {
    const { taken, ...spec } = p;
    const key = spec.tags[spec.tags.length - 1];
    if (!parts.some((q) => q.tags.includes(key))) return spec;
  }
  return undefined;
}

/** A weapon part it no longer wants, that it can give up and stay in one piece (outermost first), or undefined. */
function unwanted(mode) {
  const keep = mode === 'laser' ? 'toplaser' : mode === 'guns' ? 'gunpod' : '';
  const list = parts.filter((p) => weapon(p) && !p.tags.includes(keep)).map((p) => p.id);
  return list.length > 0 ? spare(list)[0] : undefined;
}

/**
 * A propeller where it fits, on the side short of them, nearest the middle: when no lost one is in reach (gone with
 * what it hung on, or its cell under fire), a new one goes in any free cell next to the body, not where one was. Its tag says its side, so the throttles find it.
 */
function placeProp(s) {
  const side = s.left <= s.right ? -1 : 1;
  const tag = side < 0 ? 'lprop' : 'rprop';
  const held = new Set(own().map((p) => p.cell.x + ',' + p.cell.y));
  const spots = [];
  // The rows from just over the body down to its belly row; the column above the mast is the laser's, and it turns.
  for (let d = 1; d <= reach; d++) for (let y = state.core + 2; y >= state.core - 1; y--) spots.push({ x: state.mid + side * d, y });
  let tries = 0;
  for (const c of spots) {
    if (held.has(c.x + ',' + c.y)) continue;
    if (++tries > 10) break;
    const spec = { part: 'propeller', x: c.x, y: c.y, tags: [tag], auto: false };
    const r = canMake(spec);
    if (r && (r.ok || r.why === 'tank short')) return { spec, cost: r.ok ? r.cost : r.needs };
  }
  return undefined;
}

/**
 * Repair: every decision there is, in order. Nothing here is general: it is what this drone wants.
 * - Staying up comes first: under `safe` times its weight in lift, a long job stops and a propeller is next.
 * - Rung 1: armor pays. A plate is 4 in the tank (a propeller is 1, a laser 20), so it gives one up as soon as
 *   something is lost, the plate furthest from the enemy, and goes back to the turret once it can fly.
 * - Rung 2: a laser it cannot pay for, with all the plates it has left, waits. What it has goes on propellers.
 * - Rung 3: with no plate left, propellers on the side that has more buy one on the side that has fewer.
 * - Rung 4: nothing left to trade and not enough lift: it lands while it still can, and on the ground propellers do
 *   nothing, so they pay for armor where the enemy is.
 * - What was made comes out at 1 percent health, so what it can reach it heals: the laser first, since a laser at 1
 *   percent goes off at the first shell, then what lifts. A part in use (`busy` in `own()`) waits until it is not.
 */
function repairs() {
  if (repairOn < 1 || frame % every !== 0) return;
  const s = look();
  // Lopsided is as bad as short: with one side gone it falls out of the air, whatever it lifts on paper.
  const tipping = Math.abs(s.left - s.right) >= lopsided;
  const short = s.lift < safe * s.weight || tipping;
  const running = job();
  const mode = choose(s);
  // What it sold and what was shot off of its weapons it forgets: module() gives it back, wherever it is wanted.
  const stale = s.gone.filter(weapon).map((p) => p.id);
  if (stale.length > 0) forget(stale);
  state.landing = state.landing || (s.lift < landAt * s.weight && s.plates.length === 0 && s.hold < 0.5 && !trade(s));
  if (state.landing) return ground(s, running);
  if (running) {
    if (short && running.kind !== 'scrap' && running.left > 0.7 && s.gone.some((p) => p.type === 'propeller' && p.touching)) {
      say('stop: it has to stay up');
      stopJob();
    }
    return;
  }
  // Under fire, what it makes dies at 1 percent health: it makes only what it cannot fly without, and leaves alone a
  // cell that just ate what it put there.
  const calm = time - state.lastLoss > quiet;
  const propeller = calm || tipping || s.lift < wanted * s.weight ? nextProp(s) : undefined;
  // What it no longer wants goes first: the tank pays for what it does want.
  const sale = unwanted(mode);
  if (sale) {
    say(`${mode}: sell ${sale}`);
    sell(sale);
    return;
  }
  // The mast, if it lost it, comes back before the laser.
  const mast = s.gone.filter((p) => p.type === 'frame' && p.x === state.mid && p.touching)[0];
  const want = mode === 'laser' && mast ? undefined : nextWeapon(mode);
  // Priced by asking: a part it could not make even with the juice (blocked, not touching) is not worth selling for.
  const can = want ? canMake(want) : undefined;
  const priced = can && (can.ok || can.why === 'tank short') ? { spec: want, create: can.ok ? can.cost : can.needs } : undefined;
  if (can && !priced) say(`cannot make ${want.part} at ${want.x},${want.y}: ${can.why}`);
  const arm = mode === 'laser' && mast ? mast : priced;
  // A frame the other parts hang on (the end of the lower row).
  const link = s.gone.filter((p) => p.type === 'frame' && p.touching && p.x !== state.mid)[0];
  // No lost propeller in reach when it needs one: a new one where it fits.
  const fresh = short && !propeller ? placeProp(s) : undefined;
  const lift1 = propeller ?? (fresh ? { spec: fresh.spec, create: fresh.cost } : link);
  // What it wants most, then what it can pay for.
  const first = short ? (lift1 ?? arm) : (arm ?? lift1);
  if (first && s.hold >= first.create) {
    if (first.spec) {
      const r = make(first.spec);
      say(`make ${first.spec.part} at ${first.spec.x},${first.spec.y}: ${r.ok ? r.id : r.why}`);
    } else {
      say(`build ${first.id}: ${first.create} of ${s.hold.toFixed(1)}`);
      if (rebuild(first.id)) state.made[first.id] = time;
    }
    return;
  }
  if (first) {
    const plate = sparePlate(s);
    if (plate) {
      say(`scrap ${plate.id}`);
      sell(plate.id);
      return;
    }
    const swap = trade(s);
    if (swap) {
      say(`trade: scrap ${swap.id} for the other side`);
      sell(swap.id);
      return;
    }
  }
  if (s.hold > 0.05) {
    const hurt = own({ has: ['throttle', 'fire', 'turn'] }).filter((p) => !(p.busy > 0) && p.health < healAt * p.maxHealth);
    const pick = hurt.find((p) => p.type === 'laser') ?? hurt.find((p) => p.type === 'rotator') ?? hurt[0];
    if (pick) heal(pick.id);
  }
}

/**
 * Rung 4: down, then every propeller goes to armor: on the ground they lift nothing. A plate if all of them can pay for
 * one, the frames it has lost if not, and then it heals what is left of its armor, lowest first.
 */
function ground(s, running) {
  if (running || self.pos.y > state.low + 1.5 || Math.abs(self.vel.y) > 0.5) return;
  const toward = s.enemy ? s.enemy.pos.x - self.pos.x : 0;
  const near = (a, b) => (b.x - state.mid) * toward - (a.x - state.mid) * toward;
  const plate = s.gone.filter((p) => p.type === 'armorplate' && p.touching).sort(near)[0];
  const props = s.mine.length > 0 ? own({ of: ['lprop', 'rprop'] }) : [];
  const worth = s.hold + props.reduce((n, p) => n + p.gives, 0);
  const frame = s.gone.filter((p) => p.type === 'frame' && p.touching).sort(near)[0];
  const next = plate && worth >= plate.create ? plate : frame;
  if (next && s.hold >= next.create) {
    say(`on the ground: build ${next.id}`);
    rebuild(next.id);
    return;
  }
  if (props[0]) {
    say(`on the ground: scrap ${props[0].id}`);
    sell(props[0].id);
    return;
  }
  if (s.hold > 0.05) {
    const hurt = own({ of: ['armor', 'frame', 'core'] }).filter((a) => !(a.busy > 0) && a.health < healAt * a.maxHealth);
    hurt.sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
    if (hurt[0]) heal(hurt[0].id);
  }
}

function tick() {
  repairs();
  if (state.landing) {
    // Down gently while it still can, then the propellers stop.
    const near = self.pos.y - state.low;
    if (near > 0.6 || Math.abs(self.vel.y) > 0.3) fly(0, 0, near > 6 ? -3 : -1);
    else {
      set('lprop', 'throttle', 0);
      set('rprop', 'throttle', 0);
    }
    return;
  }
  const target = contacts.find((c) => c.side === 'enemy' && c.core && c.mass >= minMass && Math.hypot(c.vel.x, c.vel.y) <= maxSpeed);
  // With no weapon it stays out of reach while it works; with its guns it hovers over the target.
  const laser = parts.some((p) => p.type === 'laser');
  const guns = parts.some((p) => p.type === 'gun');
  let goal = state.home;
  if (target) {
    const here = self.pos.x >= target.pos.x ? 1 : -1;
    if (state.mode === 'guns' && guns) goal = { x: target.pos.x + here * gunSide, y: target.pos.y + gunAbove };
    else goal = { x: target.pos.x + here * (laser ? standoff : away), y: target.pos.y + above };
  }
  const edge = arena ? arena.x - 100 : Infinity;
  goal = { x: clamp(goal.x, -edge, edge), y: Math.max(goal.y, lowestOk()) };
  fly(clamp(0.5 * (goal.x - self.pos.x), -speed, speed), goal.y);
  mark(goal.x, goal.y, target ? 'hold' : 'home');
}
