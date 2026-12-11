// titan-morph: a brick that turns into one fighting robot after another (Logan's design, 2026-11-15).
// - The brick: a core, batteries, an inner store of small reactors and a shell of armor plates. It sells itself from
//   the inside out, reactors first, and grows the dart inside the hollow; the brick's floor holds the dart up while the
//   rest is sold. Then it sells the roof over the dart and the rest of the shell, and flies out. Hit hard while still
//   inside, it stops selling, opens the roof, cuts what holds it to the shell and leaves the shell behind.
// - Forms are the blueprint's modules, anchored on the core: `dart` (light and fast, two lasers), `tank` (an armored
//   flier, three cannons and two lasers), `carrier` (five fabricator bays making missiles, grown at most once a fight),
//   `fortress` (a ground base and a stepped pyramid, nine cannons and two lasers, grown in two tiers: `fortress1` first)
//   `cocoon` (an armor box round the dart) and `hunter` (round 6: the dart with three cannons and four jammer pods,
//   for an enemy that hides in a jammer's bubble and sends salvos from out of sight). A change of form is one
//   list: what the next form has that the robot lacks is made, what it has that the form lacks is sold. Air to air
//   forms change in the air; a ground form lands first. Badly hurt, it lands, wraps itself in the cocoon, grows a new
//   dart inside and cracks out: the same move as the opening.
// - Round 7a (Logan: read the fight, pick the best plan, hold it while it is best): once a second `read()` sums up the
//   last minute (does the enemy fly, is it grounded or slow, does it close, is it a heavy rammer, how many parts this
//   robot lost, how much of the time its guns were on it), and `choose()` keeps a plan until a reason ends it, logged
//   as `plan: <new> because <reason>`. Plans: `chase` (the tank after it), `strafe` (over a ground enemy, belly guns
//   under the keel), `bastion` (a heavy flier), `fortress` (out-gunned in the air), `wall` (a slow ground enemy chase
//   and strafe do not hurt: it lands 40 m off its side as a tower of 30 lasers) and `hunt` (round 6). A plan that did
//   not work waits `retry` s. Shield walls and a roof grow toward missiles and rams and go once the threat is past.
//   Part 3 (Logan's replay: a tank hovering over a Palisade panel for 220 s, shot at and giving nothing back): hurt is
//   measured as health taken (parts' worth, healed or not), not parts lost; what its guns give is lasers burning and
//   bolts let go (`aim`); a chase whose guns give nothing tries other spots (`angleWatch`: level, under, close, the
//   far side), then another target or a plan with other guns.
//   Every form keeps its keel (frames along its bottom row) and its heart (radar, batteries round the core), so any
//   form can grow out of any other on the ground.
// - The pilot flies whatever form it has: it finds its lift (tag `lift`), pushers (`pushr`, `pushl`) and gyros
//   (`gyro`) in its parts, holds itself level with gyros and the lift's spread, leans to move, and keeps away from
//   the enemy's rams. It never lifts off or climbs with the enemy over it, and never leaves the arena. A ground form
//   never lifts, except to hop clear when it is shoved along the ground. The lasers script aims and fires by itself.
// - Round 3 (Logan: too passive): the brick fights from four roof lasers and two cannons while it sells its reactors,
//   then cuts loose; every part it keeps is healed before it breaks (weapons and what is being hit first); under heavy
//   fire an empty cannon slot gets a laser turret instead (a cannon is shot away in the 6 s it charges).
// - Round 6 (Logan: flashy and effective, against Mirage): a salvo from an enemy it cannot see sends it hunting. It
//   hides in its own jammer's bubble, flies off from where the missiles are going, grows the hunter, finds the hull
//   low down by its lasers' sights, gets under the core and fires up through it (see `salvoWatch`, `huntSteer`).
// - Round 7b (Logan: "It can build fab bays, and those fab bays can build literally anything"): children. A fab bay
//   grown for the moment on the end of the form away from the enemy builds a small robot of its own (a recipe of the
//   blueprint, with its own scripts), lets it go and is sold again once enough are out (see `KIDS`, `scoutBay`, `kids`).
//   Scouts (radar and radio) go after a launcher that flies and hides in a jam; while one may be out, the battery under
//   the core is a radio and the cloak has a gap every `listen` s to hear them. Guards (two laser turrets) screen it from
//   missiles sent by an enemy it can see.
// - Everything goes by its own cells (`own()`, `module()`), so it works flipped.

const hurtShare = param('hurtShare', 0.55, { min: 0.1, max: 1 }); // a form under this share of its parts goes to the cocoon
const quiet = param('quiet', 5, { min: 0, max: 60 }); // s a cell that lost a part waits before it is made again
const reserve = param('reserve', 600, { min: 0, max: 10000 }); // juice kept in the tank for a cocoon, once it fights
const verbose = param('verbose', 1, { min: 0, max: 2 }); // 1: logs each change of form and phase
const fireHits = param('fireHits', 8, { min: 1, max: 200 }); // parts hit in 3 s that count as heavy fire
const fireLost = param('fireLost', 3, { min: 1, max: 200 }); // or parts shot off in 8 s
const calm = param('calm', 20, { min: 0, max: 300 }); // s without heavy fire before a cannon slot wants its cannon back
const standShare = param('standShare', 0.85, { min: 0, max: 1 }); // changing form, its old cover stays till this share of the new one is there
const hop = param('hop', 3, { min: 0, max: 60 }); // s the dart flies out of the brick, low, before it digs in as the fortress
const trace = param('trace', 0, { min: 0, max: 30 }); // s between trace lines (where it is, its tilt, the enemy); 0 for none
const giantMass = param('giantMass', 6000, { min: 0, max: 1e6 }); // kg: a flier this heavy now (not at its peak) gets the bastion
const rise = param('rise', 10, { min: 2, max: 100 }); // m over the lowest it was seen at: the enemy flies
const strafeLoss = param('strafeLoss', 30, { min: 5, max: 500 }); // parts shot off in 20 s that end a strafe (its guns point up)
const wallGap = param('wallGap', 40, { min: 10, max: 250 }); // m off a ground enemy's side the wall lands (its beams graze a low enemy from far off)
const strafeGap = param('strafeGap', 90, { min: 30, max: 250 }); // m over a grounded enemy's top it strafes from
const veilHurt = param('veilHurt', 60, { min: 0, max: 10000 }); // parts' worth of hurt in 20 s strafing that grows the veil
const poleCut = param('poleCut', 12, { min: 2, max: 100 }); // m under its keel it cuts an enemy's tall part that comes at its side
const slow = param('slow', 60, { min: 15, max: 600 }); // s a plan may go without hurting the enemy before it pivots
const retry = param('retry', 120, { min: 0, max: 900 }); // s before a plan that did not work is tried again
const bastionHurt = param('bastionHurt', 0.35, { min: 0, max: 1 }); // the bastion goes to the cocoon only under this share
const float = param('float', 800, { min: 0, max: 10000 }); // juice kept over `reserve` for mending; the rest heals the bastion's ballast
const gunMove = param('gunMove', 10, { min: 1, max: 120 }); // s the enemy keeps to one side before the bastion's guns move to it
const arc = (param('arc', 100, { min: 10, max: 120 }) * Math.PI) / 180; // degrees out from straight up a side cannon swings
const huntOn = param('hunt', 1, { min: 0, max: 1 }); // 1: a salvo from an enemy it cannot see sends it hunting as the hunter
const huntLow = param('huntLow', 40, { min: 10, max: 200 }); // m over the ground it searches at (out of a hull's radar reach)
const huntGap = param('huntGap', 90, { min: 30, max: 140 }); // m under the enemy's core it holds (its radar sees 150 m into a bubble)
const payLow = param('payLow', 0.15, { min: 0, max: 5 }); // kg off the enemies for each juice spent, over 30 s, under which a plan does not pay
const payMin = param('payMin', 400, { min: 0, max: 10000 }); // juice spent in 30 s before `payLow` is judged
const podEvery = param('podEvery', 4.5, { min: 1, max: 5 }); // s between its jammer pods while it hunts (a pod jams 5 s)
const siegeOff = param('siegeOff', 320, { min: 100, max: 550 }); // m to the side of a base it shells from (its turrets reach 300 m)
const siegeUp = param('siegeUp', 190, { min: 20, max: 300 }); // m over a base's core it shells from (the belly gun shoots down through its roof)
const huntFor = param('huntFor', 45, { min: 10, max: 600 }); // s a hunt goes on with no clue (no hull, no core seen) before it ends
const armOn = param('gunArm', 0, { min: 0, max: 1 }); // 1: the tank grows its gun arm when its roof guns cannot bear (off: it cost Palisade-r, Hive-rw and Woodpecker-r, 2026-11-21)
const tankHunt = param('tankHunt', 1, { min: 0, max: 1 }); // 1: a salvo met in the tank is hidden from and hunted in the tank
const scoutsOut = param('scouts', 2, { min: 0, max: 6 }); // round 7b: scouts it keeps out while its own sensors cannot find the enemy (0: none)
const scoutMax = param('scoutMax', 6, { min: 0, max: 40 }); // scouts it makes in a fight at most
const blindFor = param('blindFor', 8, { min: 0, max: 120 }); // s without the enemy in its own sensors before it sends scouts
const guardsOut = param('guards', 2, { min: 0, max: 6 }); // guards it keeps out while missiles come at the tank (0: none)
const guardMax = param('guardMax', 4, { min: 0, max: 40 }); // guards it makes in a fight at most
const strong = param('strong', 40, { min: 1, max: 1000 }); // parts a salvo ride cost: its launcher is too strong to hunt, and gets no scouts
const flier = param('flier', 80, { min: 0, max: 1000 }); // m: a salvo from this high up or more came from a flier (scouts search for it)
const listen = param('listen', 15, { min: 2, max: 60 }); // s between gaps in its cloak while scouts are out (a radio in a jam neither sends nor hears)

const G = 9.81;
// Seconds a job to make each part takes (its def's build time, times 3).
const JOB = { frame: 0.6, booster: 3.3, heavygyro: 1.5, densebattery: 4.5, armorplate: 6, smallreactor: 15, cannon: 18, heavyrotator: 6, rotator: 2.4, laser: 6, fabbay: 3, radar: 4.5 };
const BOOST = 400; // N, a booster at full
const GYRO = 200; // N m, a heavy gyro at full

// What the forms are for: in the air or on the ground, and how the pilot flies each.
const FORMS = {
  dart: { air: true, range: 240, above: 70, vmax: 60, lean: 0.5 },
  tank: { air: true, range: 200, above: 35, vmax: 35, lean: 0.25 },
  carrier: { air: true, range: 420, above: 0, vmax: 45, lean: 0.3 },
  fortress1: { air: false, next: 'fortress' },
  fortress: { air: false },
  bastion: { air: false },
  wall: { air: false },
  cocoon: { air: false },
  hunter: { air: true, range: 200, above: 0, vmax: 60, lean: 0.45 },
};

// --- small helpers

const key = (x, y) => x * 4096 + y;
function wrap(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}
function say(text) {
  if (verbose > 0) log(text);
}

// --- what the robot is made of: every part it has or made, by id, at its cell

function learnOwn() {
  const list = own();
  if (!list) return false;
  for (const p of list) state.info[p.id] = { type: p.type, x: p.cell.x, y: p.cell.y, rot: p.rot };
  const core = list.find((p) => p.type === 'core');
  if (core) state.core = { x: core.cell.x, y: core.cell.y };
  // Deployed flipped, the battery tagged east is west of the core (tags do not flip, cells do).
  const east = parts.find((p) => p.tags.includes('east'));
  const mark = east ? list.find((p) => p.id === east.id) : undefined;
  state.flipped = mark !== undefined && core !== undefined && mark.cell.x < core.cell.x;
  // The brick's shell: what stays while the form grows inside it.
  state.shell = list.filter((p) => p.type === 'armorplate').map((p) => p.id);
  return true;
}

/** The ids of its own parts now (not a bay's held copy), and the live part objects by id. */
function liveParts() {
  if (state.liveAt === frame) return state.live;
  const live = new Map();
  for (const p of parts) if (state.info[p.id] !== undefined) live.set(p.id, p);
  state.live = live;
  state.liveAt = frame;
  return live;
}

// --- the enemy

function enemy() {
  let best = null;
  let skipped = null;
  for (const c of contacts) {
    if (c.side !== 'enemy' || !c.core || c.mass < 30) continue;
    // One its guns found no angle on from any spot is left a minute while there is another.
    if (time - (state.skipFoe[c.id] ?? -99) < 60) {
      if (!skipped || c.mass > skipped.mass) skipped = c;
      continue;
    }
    if (!best || c.mass > best.mass) best = c;
  }
  best ??= skipped;
  if (best) {
    // Round 7b: seen by its own radar, or only through a friend's radio (a scout's, near an enemy hidden in a jam).
    const own = best.by.some((b) => b !== 'radio');
    const was = state.foe && state.foe.id === best.id ? state.foe.own : -99;
    state.foe = { id: best.id, x: best.pos.x, y: best.pos.y, vx: best.vel.x, vy: best.vel.y, mass: best.mass, at: time, cx: best.center.x, cy: best.center.y, own: own ? time : was };
    if (own) state.ownSeenAt = time;
    else if (time - (state.radioSaid ?? -99) > 20) {
      say(`its scouts see the enemy its own radar cannot: ${Math.round(best.mass)} kg at x ${Math.round(best.pos.x)}, ${Math.round(best.pos.y)} up (t=${time.toFixed(1)})`);
      state.radioSaid = time;
    }
  }
  const f = state.foe;
  if (!f || time - f.at > 30) return null;
  // Where it should be by now, if it was lost for a moment (a jammer).
  const dt0 = Math.min(time - f.at, 3);
  return { ...f, x: f.x + f.vx * dt0, y: f.y + f.vy * dt0, seen: time - f.at < 0.5, own: time - f.own < 0.5 };
}

// --- reading the fight (round 7a): once a second, what the enemy is doing and how the plan is going

/**
 * One look a second. Keeps a minute of samples (the enemy's mass when seen, where it is, the parts this robot lost)
 * and works out what the plans go by:
 * - `seen`, `range`, `dy`; `mass`, what it weighed when last seen (round 5 kept its peak for good: a Morph's 783
 *   part brick made every Morph build a bastion, even after it hatched into a 121 part dart);
 * - `flies`: its core was `rise` m over the lowest it was seen at in the last 30 s, climbs, or is well off the ground;
 *   `grounded`: seconds it has been down and still; `airborne`: seconds it has not;
 * - `closing`, m/s; `rammer`: heavy (`giantMass`) while it flies, in the last 30 s (Anvil: 15 t, and it comes at it
 *   jammed, unseen);
 * - `lost20`: parts shot off this robot in 20 s; `on`: the share of its guns with the enemy in their sight or arc,
 *   over 10 s; `seen60`: the share of the last minute it was seen; `slow`: seconds it has gone under 6 m/s.
 */
function read(e) {
  const F = (state.F ??= { samples: [], grounded: 0, airborne: 0, seenFor: 0 });
  const me = self.pos;
  const gy = groundY();
  const seen = !!(e && e.seen);
  let on = 0, guns = 0, nl = 0, lon = 0, nc = 0, anl = 0, alon = 0;
  // Round 7b: a gun arm laser on the enemy with no power to burn gives nothing (the lasers script holds fire under a
  // tenth of the store, and burns again over 12%). On Logan's replay the arm's lasers sat on a panel 80% of a minute
  // while the store was spent, so the tank read as giving and was never out-gunned. (The roof guns are read as before.)
  const cap = self.energy.capacity;
  const share = cap > 0 ? self.energy.stored / cap : 1;
  state.lasersLow = state.lasersLow ? share <= 0.12 : share <= 0.1;
  const power = !state.lasersLow;
  for (const p of liveParts().values()) {
    if (p.type === 'laser') {
      guns++;
      nl++;
      const arm = isArm(p.id);
      if (p.out.sightSide === 3 && (power || !arm)) on++;
      const burns = p.out.sightSide === 3 && (p.out.sight ?? 0) <= 300;
      if (burns && (power || !arm)) lon++;
      if (arm) {
        anl++;
        if (burns && power) alon++;
      }
    } else if (p.type === 'cannon') {
      guns++;
      nc++;
      if (p.out.sightSide === 3 || (seen && p.out.sightSide !== 1 && state.can[(p.tags.find((t) => t.endsWith('.cannon')) ?? '').slice(0, -7)]?.outAt === undefined)) on++;
    }
  }
  while (state.lossLog.length > 0 && state.lossLog[0] < time - 60) state.lossLog.shift();
  // What its guns really give (round 7a part 3): lasers whose sight is the enemy in their reach, and the bolts let go.
  const bolts = state.bolts - (F.boltsWas ?? state.bolts);
  F.boltsWas = state.bolts;
  const s = { t: time, seen, mass: seen ? e.mass : undefined, y: seen ? e.y : undefined, on: guns > 0 ? on / guns : 0, nl, lon, nc, anl, alon, bolts, hurt: state.hurtAcc, juice: tank() ?? 0, id: e ? e.id : -1, off: foesOff(), all: state.jNow ?? 0 };
  state.hurtAcc = 0;
  F.samples.push(s);
  while (F.samples.length > 0 && F.samples[0].t < time - 60) F.samples.shift();
  const last = F.samples.filter((q) => q.seen && q.t > time - 30).pop();
  F.seen = seen;
  F.mass = last ? last.mass : 0;
  F.range = e ? Math.hypot(e.x - me.x, e.y - me.y) : Infinity;
  F.dy = e ? e.y - me.y : 0;
  F.speed = e ? Math.hypot(e.vx, e.vy) : 0;
  F.closing = e && F.range > 1 ? -((e.x - me.x) * (e.vx - self.vel.x) + (e.y - me.y) * (e.vy - self.vel.y)) / F.range : 0;
  const box = e && state.foeBox && state.foeBox.id === e.id ? state.foeBox : null;
  const low = e ? e.y - (box ? box.low : 3) - gy : 0;
  const ys = F.samples.filter((q) => q.seen && q.t > time - 30).map((q) => q.y);
  const minY = ys.length > 0 ? Math.min(...ys) : Infinity;
  // Anvil, seed 1: seen for its first 2.5 s, climbing 4 m/s, then dark in its jammer's bubble until it is upon it.
  F.flies = seen && (e.y - minY > rise || low > 25 || e.vy > 2.5);
  if (F.flies) state.flewAt = time;
  // A base: an enemy seen sitting still on the ground, never seen off it. Where it sits is known from then on, seen
  // or not (a jammer hides its core past 150 m).
  // It is sure of it (`sure`) seen still twice 10 s apart, or once a salvo came from there (see `salvoWatch`): a
  // flier sits on the ground for its first second or two (Hive).
  if (seen && state.flewAt === undefined && !state.noBase && low < 8 && Math.hypot(e.vx, e.vy) < 1) {
    const was = state.base;
    const sure = !!was && (was.sure || time - was.first > 10);
    if (sure && !was.sure) say(`a base: it still sits on the ground at x ${Math.round(e.x)} (t=${time.toFixed(0)})`);
    state.base = { id: e.id, x: e.x, y: e.y, mass: e.mass, at: time, first: was ? was.first : time, sure };
  }
  // Seen moving (Juggernaut sits still a while, then drives at 20 m/s): not a base.
  if (state.flewAt !== undefined || (seen && Math.hypot(e.vx, e.vy) > 3)) state.base = undefined;
  const down = seen && low < 8 && Math.abs(e.vy) < 3;
  F.grounded = down ? F.grounded + 1 : 0;
  F.airborne = seen && !down ? F.airborne + 1 : seen ? 0 : F.airborne;
  F.seenFor = seen ? F.seenFor + 1 : 0;
  F.slow = seen && Math.hypot(e.vx, e.vy) < 6 ? (F.slow ?? 0) + 1 : 0;
  F.blind = e ? time - e.at : 99;
  // Heavy and flying at once: a Morph's dart lifting off its brick is neither, nor its bastion that flew as a tank.
  if (F.flies && F.mass >= giantMass) state.heavyFlewAt = time;
  F.rammer = time - (state.heavyFlewAt ?? -99) < 30;
  if (F.rammer) state.rammerAt = time;
  F.lost20 = state.lossLog.filter((t) => t > time - 20).length;
  F.hurt20 = F.samples.filter((q) => q.t > time - 20).reduce((a, q) => a + q.hurt, 0);
  // Juice spent in the last minute (on heals, mostly, while it is shot at): it pays for the fight either way.
  F.drain = F.samples.length > 0 ? F.samples[0].juice - s.juice : 0;
  F.on = onShare(10);
  F.seen60 = F.samples.filter((q) => q.seen).length / Math.max(1, F.samples.length);
}

/**
 * Kg taken off every enemy robot it sees since the last look (`pay`): the drop in each one's mass seen now and seen
 * before, and the whole of one whose core died. A robot that mends gains its mass back, and that counts against it: a
 * swarm of panels that heal as fast as they are hurt gives nothing (2026-11-20, Logan's replay).
 */
function foesOff() {
  const was = (state.foeMass ??= {});
  let off = 0;
  for (const c of contacts) {
    const w = was[c.id];
    if (c.side === 'enemy' && c.core) {
      if (w !== undefined) off += w - c.mass;
      was[c.id] = c.mass;
    } else if (w !== undefined) {
      off += w;
      delete was[c.id];
    }
  }
  return off;
}

/**
 * What its juice buys (round 7b, Logan: a fixed budget, 24% left after a swarm of menders), over the last `window` s:
 * kg taken off enemies and juice spent (its whole worth, tank and parts as they are, gone down). Kg and juice are near
 * one to one in parts, so `off / spent` is the trade: 1 is even, 0 is juice poured into enemies that mend.
 */
function pay(window) {
  const list = state.F ? state.F.samples.filter((q) => q.t > time - window - 0.5) : [];
  if (list.length < 2) return { off: 0, spent: 0, trade: 1 };
  let off = 0;
  for (const q of list.slice(1)) off += q.off;
  const spent = list[0].all - list[list.length - 1].all;
  return { off, spent, trade: spent > 0 ? off / spent : 1 };
}

/** The share of its guns that had the enemy in their sight or arc, over the last `window` s. */
function onShare(window) {
  const list = state.F ? state.F.samples.filter((q) => q.t > time - window) : [];
  return list.reduce((a, q) => a + q.on, 0) / Math.max(1, list.length);
}

/**
 * How much its guns give, over the last `window` s the enemy (this one) was seen: lasers burning it (the share of them
 * whose sight is on it, in reach) and cannons letting go (against one bolt a cannon each 7 s), weighed by their count.
 * The old `on` took a cannon in its arc and not blocked as on, so a tank whose roof guns could not see down past its
 * own roof read as half on (2026-11-20, Logan's replay: 220 s hovering over a Palisade panel, taking fire, giving none).
 * Returns the share and the seconds seen.
 */
function aim(window) {
  const F = state.F;
  const id = F && F.samples.length > 0 ? F.samples[F.samples.length - 1].id : -1;
  const list = F ? F.samples.filter((q) => q.t > time - window && q.seen && q.id === id) : [];
  if (list.length === 0) return [0, 0];
  let nl = 0, lon = 0, nc = 0, bolts = 0;
  for (const q of list) {
    nl += q.nl;
    lon += q.lon;
    nc += q.nc;
    bolts += q.bolts;
  }
  const L = nl > 0 ? lon / nl : 0;
  const C = nc > 0 ? Math.min(1, (bolts * 7) / nc) : 0;
  const n = (nl + nc) / list.length;
  return [n > 0 ? (L * nl + C * nc) / (nl + nc) : 0, list.length];
}

/** The share of its mass the enemy lost in the last `window` s: the first and the last few seconds it was seen. */
function drop(window) {
  const F = state.F;
  if (!F) return 0;
  const seen = F.samples.filter((q) => q.seen && q.t > time - window - 1);
  if (seen.length < 6 || seen[0].t > time - 0.7 * window) return 0;
  const a = Math.max(...seen.slice(0, 3).map((q) => q.mass));
  const b = Math.max(...seen.slice(-3).map((q) => q.mass));
  return a > 0 ? (a - b) / a : 0;
}

/** A heavy flier (Anvil) was about lately: the bastion's reason to be. */
function giant() {
  return time - (state.rammerAt ?? -999) < 90;
}

function groundY() {
  return ground ? ground.y : 0;
}

/**
 * How far from the middle it may go, m: inside the arena's edge when there is one (a duel is lost past it), else well
 * inside the ground's ends (shoved off one, it falls out of the world). Round 1 clamped to the ground's ends less
 * 3000 m, which on the arena's 4 km ground is an empty range and sent every target to x 1000, through the enemy.
 */
function xLimit() {
  if (arena) return Math.max(50, arena.x - 150);
  if (ground) return Math.max(50, ground.x - 3000);
  return 1e9;
}

/**
 * The enemy's size, from the parts furthest left, right, up and down (4 cheap scans, every few seconds): `halfW` from
 * its core to its furthest side, `low` and `top` from its core down and up.
 */
function foeSize(e) {
  const f = state.foeBox;
  // On its own beat (frame 27 of each 30): the plan's module() and spare(), and guardHeart's own(), share the 4 scans a tick.
  if (frame % 30 !== 27 || !e || !e.own || (f && f.id === e.id && time - f.at < 3)) return;
  const far = 1e6;
  const pick = (dx, dy) => {
    const l = scan(e.id, { near: { x: e.x + dx * far, y: e.y + dy * far }, most: 1 });
    return l && l[0] ? l[0].pos : null;
  };
  const L = pick(-1, 0), R = pick(1, 0), D = pick(0, -1), U = pick(0, 1);
  if (!L || !R || !D || !U) return;
  state.foeBox = { id: e.id, at: time, halfW: Math.max(e.x - L.x, R.x - e.x, 3) + 1, low: Math.max(e.y - D.y, 1) + 1, top: Math.max(U.y - e.y, 1) + 1, tallDx: U.x - e.x };
}

/** Its own half width, m: the furthest of its parts from its core, sideways. */
function myHalfW() {
  if (state.myHalfWAt === parts.length) return state.myHalfW;
  let w = 3;
  const cs = Math.cos(self.angle), sn = Math.sin(self.angle);
  for (const p of liveParts().values()) if (!isArm(p.id)) w = Math.max(w, Math.abs((p.pos.x - self.pos.x) * cs + (p.pos.y - self.pos.y) * sn));
  state.myHalfW = w + 1;
  state.myHalfWAt = parts.length;
  return state.myHalfW;
}

/**
 * The enemy is over it, or will be soon: its lowest part not far below this robot's top, and their sides within
 * `margin` m of overlapping, now or where it will be in `ahead` s. Lifting off or climbing then risks being caught
 * under it and crushed (round 1, seed 1: it lifted off right under Anvil-r).
 */
function overhead(e, margin = 40, ahead = 3) {
  if (!e) return false;
  const box = state.foeBox && state.foeBox.id === e.id ? state.foeBox : { halfW: 40, low: 25, top: 25 };
  const reach = box.halfW + myHalfW() + margin;
  for (const t of [0, ahead]) {
    const ex = e.x + e.vx * t - self.vel.x * t;
    const ey = e.y + e.vy * t;
    // Its underside off the ground, too: one lying on the ground beside it is not over it (2026-11-20, Mirage-r brought
    // down 49 m off: the tank held on the ground beside it for 90 s, "the enemy is over it, 0 m up").
    if (Math.abs(ex - self.pos.x) < reach && ey - box.low > Math.max(self.pos.y - 15, groundY() + 3)) return true;
  }
  return false;
}

/** The lowest point of the robot over the ground, m. */
function clearance() {
  if (state.clearAt === frame) return state.clear;
  let low = Infinity;
  // The gun arm hangs 18 m under the hull and swings: the pilot keeps the hull clear, and the arm high enough (steer).
  for (const p of liveParts().values()) if (p.pos.y < low && !isArm(p.id)) low = p.pos.y;
  state.clear = low - groundY() - 0.5;
  state.clearAt = frame;
  return state.clear;
}

// --- the plan: what to make, what to sell

/** Where a module goes: on the core, or, for one without a core, on its anchor's cell from the core (params). */
function placeOf(name) {
  let dx = param(name + 'X', 0);
  let dy = param(name + 'Y', 0);
  if (state.flipped) dx = -dx;
  // Grown the other way up (see turnOver): the module turned half round the core.
  if (state.up === 180) {
    dx = -dx;
    dy = -dy;
  }
  return { x: state.core.x + dx, y: state.core.y + dy, rot: state.up };
}

/** How far a cell is over the core, and to its right, the way the robot is grown now (the world's way up, standing). */
function upOf(i) {
  return state.up === 180 ? state.core.y - i.y : i.y - state.core.y;
}

/**
 * The gun ports: two cannon turrets the brick grows on the corners of its roof first thing, so it is never a brick
 * with nothing to shoot. Not a module: a coreless module is anchored on its first part, which a flip moves.
 */
function gunports() {
  const out = [];
  const roof = state.core.y + 20;
  [[-12, 'gc1'], [11, 'gc2']].forEach(([x, name]) => {
    // Flipped, a cell x is -x, and a cannon two cells wide has its first cell on the other column.
    const rx = state.flipped ? -x : x;
    const cx = state.flipped ? -x - 1 : x;
    out.push({ part: 'heavyrotator', x: state.core.x + rx, y: roof + 1, rot: 0, tags: ['gunports', name + '.rot'], auto: false });
    out.push({ part: 'cannon', x: state.core.x + cx, y: roof + 2, rot: 0, tags: ['gunports', name + '.cannon'] });
  });
  // Round 3 (Logan: it sat there for minutes doing nothing): four laser turrets on the roof as well, so the brick
  // shoots from its first seconds. They stand over the dart, so they are the last of the way up to be sold. (Lasers on
  // its walls too got it rammed onto its roof by Anvil-r.) A laser is 1 wide, so flipped its cell is just -x.
  [[-8, 'gl1'], [-3, 'gl2'], [3, 'gl3'], [8, 'gl4']].forEach(([x, name]) => {
    const rx = state.flipped ? -x : x;
    out.push({ part: 'rotator', x: state.core.x + rx, y: roof + 1, rot: 0, tags: ['gunports', name + '.rot'], auto: false });
    out.push({ part: 'laser', x: state.core.x + rx, y: roof + 2, rot: 0, tags: ['gunports', name + '.laser'] });
  });
  return out;
}

/**
 * The hunter's four jammer pods on top of the heart (round 6), as a list of their own: the dart flies off from a salvo
 * with them before it grows its cannons (the hunter is 140 kg heavier and slower off the mark).
 */
function pods() {
  const s = state.up === 180 ? -1 : 1;
  // On the tank (2026-11-20) they stand on its roof, between the middle cannon and the right laser.
  const tank = state.targets[0] === 'tank';
  const out = [];
  for (let dx = -1; dx <= 2; dx++) {
    const x = tank ? dx + 4 : dx;
    out.push({ part: 'jammer', x: state.core.x + (state.flipped ? -x : x) * s, y: state.core.y + (tank ? 6 : 3) * s, rot: state.up, tags: ['pod'], auto: false });
  }
  return out;
}

// --- attachments (round 7a): quick answers grown on the tank for the moment and sold again, not changes of form

/**
 * The veil (round 7b): three jammer pods hanging under one end of the tank's keel, and a radar under the other end.
 * Lit one after another (`cloak`), they hide it from every sensor more than 150 m off. A pod's bubble (30 m round it)
 * blinds a sensor inside it past 150 m too, so the tank's own radar in its heart goes blind with it: the radar out at
 * the far end, 40 m from the pods, keeps the enemy in sight. Clear of the belly lasers' swing.
 */
function veil() {
  const c = state.core;
  const out = [-5, -6, -7].map((y) => ({ part: 'jammer', x: c.x - 20, y: c.y + y, rot: 0, tags: ['pod'], auto: false }));
  out.push({ part: 'radar', x: c.x + 20, y: c.y - 5, rot: 0, tags: ['radar'] });
  return out;
}

/**
 * The belly guns, while it strafes an enemy on the ground: four laser turrets and a cannon turret hanging under the
 * tank's keel, pointing down (the tank's own guns reach no lower than level).
 */
function belly() {
  const c = state.core;
  const out = [];
  [-16, -8, 8, 16].forEach((x, i) => {
    out.push({ part: 'rotator', x: c.x + x, y: c.y - 5, rot: 180, tags: [`bz${i}.rot`], auto: false });
    out.push({ part: 'laser', x: c.x + x, y: c.y - 6, rot: 180, tags: [`bz${i}.laser`] });
  });
  // A cannon hung by its heavy rotator: two cells wide, its barrel down to y -9.
  out.push({ part: 'heavyrotator', x: c.x + 1, y: c.y - 5, rot: 180, tags: ['bzc.rot'], auto: false });
  out.push({ part: 'cannon', x: c.x + 1, y: c.y - 6, rot: 180, tags: ['bzc.cannon'] });
  return out;
}

/**
 * The hunter's siege guns (2026-11-20): two more cannons hung under its keel either side of its belly gun, pointing
 * down, and two small reactors to charge them, grown while it shells a base (see `siegeSteer`). Its top turrets cannot
 * swing down past its wings, so the belly guns are the ones that reach a base's roof from over its side. About 160 kg:
 * the hunter still lifts 1.2 times its weight.
 */
function siegeSpecs() {
  const c = state.core;
  const out = [];
  [[-6, 'hcl'], [7, 'hcr']].forEach(([x, name]) => {
    out.push({ part: 'heavyrotator', x: c.x + x, y: c.y - 5, rot: 180, tags: [`${name}.rot`], auto: false });
    out.push({ part: 'cannon', x: c.x + x, y: c.y - 6, rot: 180, tags: [`${name}.cannon`] });
  });
  for (const x of [-3, 4]) out.push({ part: 'smallreactor', x: c.x + x, y: c.y - 5, rot: 0, tags: ['siege'] });
  return out;
}

/**
 * A shield wall toward what is coming at the tank: out to its side (`shieldL`, `shieldR`), an arm of three frames
 * off the top of its end wall and a wall of armor plates 17 tall, 24 m out (one plate thick: the lift holds a heavier
 * one level only just); or over its roof (`shieldT`), a row of plates on two struts, clear of its turrets.
 */
function shieldSpecs(side) {
  const c = state.core;
  const out = [];
  if (side === 'shieldT') {
    for (const x of [-11, 11]) for (let y = 6; y <= 12; y++) out.push({ part: 'frame', x: c.x + x, y: c.y + y, rot: 0, tags: ['shield'] });
    for (let x = -14; x <= 14; x++) out.push({ part: 'armorplate', x: c.x + x, y: c.y + 13, rot: 0, tags: ['shield'] });
    return out;
  }
  const s = side === 'shieldR' ? 1 : -1;
  for (let k = 21; k <= 23; k++) out.push({ part: 'frame', x: c.x + s * k, y: c.y + 4, rot: 0, tags: ['shield'] });
  for (let y = -6; y <= 10; y++) out.push({ part: 'armorplate', x: c.x + s * 24, y: c.y + y, rot: 0, tags: ['shield'] });
  return out;
}

/**
 * Where the shield goes: toward two or more missiles within 500 m (or one within 250 m), or a heavy enemy coming to
 * ram. It stays 6 s after the last of them, and moves only for a threat from another side.
 */
function shieldSide(e) {
  const inb = state.inbound;
  let src = null;
  let why = '';
  if (inb && time - inb.at < 0.6 && ((inb.n >= 2 && inb.d < 500) || inb.d < 250)) {
    src = inb;
    why = `${inb.n} missile${inb.n > 1 ? 's' : ''} coming, ${Math.round(inb.d)} m off`;
  } else if (state.dodging && e && e.mass > 0.5 * self.mass) {
    src = e;
    why = `a ram coming (${(e.mass / 1000).toFixed(1)} t)`;
  }
  if (src) {
    const rel = wrap(Math.atan2(src.y - self.pos.y, src.x - self.pos.x) - self.angle);
    const side = Math.abs(rel) < 0.7 ? 'shieldR' : Math.abs(rel) > Math.PI - 0.7 ? 'shieldL' : rel > 0 ? 'shieldT' : Math.cos(rel) >= 0 ? 'shieldR' : 'shieldL';
    if (side !== state.shield) state.shieldWhy = why;
    state.shield = side;
    state.shieldAt = time;
  }
  if (state.shield && time - state.shieldAt > 6) state.shield = undefined;
  return state.shield;
}

/**
 * The gun arm (round 7b, Logan's replay: the tank's roof guns could not bear on a panel 200 m off and 33 m under it for
 * 220 s): a limb hanging from the keel near one end, on a heavy rotator (`gaj`), nine frames down to a crossbar, and on
 * the crossbar a hand of three laser turrets (`ga0` to `ga2`), 18 m under the core. Built hanging straight down, then
 * the shoulder swings it out toward the enemy (`armSwing`), so its lasers see under the hull and past its ends. Its
 * cells touch nothing else of the tank (a part touching both would weld the joint still). Side `armR` or `armL`.
 */
function armSpecs(side) {
  const c = state.core;
  const X = c.x + (side === 'armR' ? 19 : -19);
  const out = [{ part: 'heavyrotator', x: X, y: c.y - 5, rot: 180, tags: ['gunarm', 'gaj'], auto: false }];
  for (let y = 6; y <= 14; y++) out.push({ part: 'frame', x: X, y: c.y - y, rot: 0, tags: ['gunarm'] });
  for (let k = -2; k <= 2; k++) out.push({ part: 'frame', x: X + k, y: c.y - 15, rot: 0, tags: ['gunarm'] });
  [-2, 0, 2].forEach((k, i) => {
    out.push({ part: 'rotator', x: X + k, y: c.y - 16, rot: 180, tags: [`ga${i}.rot`, 'gunarm'], auto: false });
    out.push({ part: 'laser', x: X + k, y: c.y - 17, rot: 180, tags: [`ga${i}.laser`, 'gunarm'] });
  });
  return out;
}

/** An arm part (of either side), by the module it was made for. */
function isArm(id) {
  const m = state.info[id]?.mod;
  return m === 'armL' || m === 'armR';
}

/**
 * The share of the arm's lasers (or, `roof`, of the tank's other lasers) whose sight was the enemy in reach, over the
 * last `window` s the enemy was seen. Returns the share and how many samples had such lasers.
 */
function laserAim(window, arm) {
  const list = state.F ? state.F.samples.filter((q) => q.t > time - window && q.seen) : [];
  let n = 0, on = 0, k = 0;
  for (const q of list) {
    const a = arm ? q.anl : q.nl - q.anl;
    if (a <= 0) continue;
    n += a;
    on += arm ? q.alon : q.lon - q.alon;
    k++;
  }
  return [n > 0 ? on / n : 0, k];
}

/**
 * Where the enemy is from the tank, in its own frame (x along it, y up it), and whether its roof guns cannot see it:
 * under the roof line past the hull's end (the roof guns stand 6 m over the core, the hull ends 21 m out: a target
 * further down than a tenth of its distance is behind the roof), or under the hull.
 */
function bearing(e) {
  const ca = Math.cos(self.angle), sa = Math.sin(self.angle);
  const rx = e.x - self.pos.x, ry = e.y - self.pos.y;
  const dx = rx * ca + ry * sa;
  const dy = -rx * sa + ry * ca;
  const hidden = Math.abs(dx) > 25 ? dy - 6 < -0.1 * Math.abs(dx) : dy < 0;
  return { dx, dy, hidden };
}

/**
 * Whether the tank wants its gun arm now, and on which side (round 7b). Up when the enemy is within its lasers' reach
 * and its roof guns cannot bear (behind the roof line for 2 s, or they gave under 12% of 8 s); on the enemy's side,
 * and grown again on the other side once the enemy has kept there 6 s. Sold back when the enemy is out of reach or lost
 * for 10 s, when the roof guns have had the angle for 15 s, or when the arm itself got next to nothing for 15 s (then
 * not again for 40 s). Only while chasing: a strafe has its belly guns.
 */
function gunArm(e) {
  const A = (state.arm ??= { side: undefined, hidSince: undefined, seenOk: time, openSince: undefined, otherSince: undefined, blockUntil: -99, at: -99 });
  const F = state.F;
  const off = (why, block = 0) => {
    if (A.side) state.armWhy = why;
    A.side = undefined;
    A.blockUntil = time + block;
    return undefined;
  };
  if (!armOn) return undefined;
  if (state.plan !== 'chase' || state.hunt || !e || !F) return off('no longer chasing');
  const b = bearing(e);
  const range = Math.hypot(e.x - self.pos.x, e.y - self.pos.y);
  const inReach = e.seen && range < (A.side ? 420 : 330);
  if (inReach) A.seenOk = time;
  if (b.hidden && e.seen) A.hidSince ??= time;
  else A.hidSince = undefined;
  if (!b.hidden && e.seen) A.openSince ??= time;
  else A.openSince = undefined;
  const pct = (x) => `${Math.round(x * 100)}%`;
  if (!A.side) {
    if (!inReach || time < A.blockUntil || (tank() ?? 0) < reserve + 150) return undefined;
    const [ra, rn] = laserAim(8, false);
    const hid = A.hidSince !== undefined && time - A.hidSince > 2;
    if (!hid && !(rn >= 6 && ra < 0.12)) return undefined;
    A.side = b.dx >= 0 ? 'armR' : 'armL';
    A.at = time;
    A.otherSince = undefined;
    state.armWhy = hid
      ? `its roof guns cannot bear: the enemy is ${Math.round(Math.abs(b.dx))} m off and ${Math.round(-b.dy)} m under it, behind its roof line`
      : `its roof guns gave ${pct(ra)} of 8 s on it, ${Math.round(range)} m off`;
    return A.side;
  }
  if (time - A.seenOk > 10) return off(`the enemy is out of its reach or lost for 10 s (${Math.round(range)} m)`);
  const up = time - A.at;
  const [ra] = laserAim(10, false);
  if (up > 20 && A.openSince !== undefined && time - A.openSince > 15 && ra >= 0.25) return off(`its roof guns have the angle again (${pct(ra)} of 10 s)`);
  const [aa, an] = laserAim(15, true);
  if (up > 30 && an >= 10 && aa < 0.05) return off(`the arm's lasers gave ${pct(aa)} of 15 s too`, 40);
  // The enemy keeps to the tank's other side: the arm is grown again there.
  const s = A.side === 'armR' ? 1 : -1;
  if (e.seen && Math.sign(b.dx) === -s && Math.abs(b.dx) > 30) A.otherSince ??= time;
  else if (e.seen) A.otherSince = undefined;
  if (A.otherSince !== undefined && time - A.otherSince > 6 && up > 10) {
    A.side = s > 0 ? 'armL' : 'armR';
    A.at = time;
    A.otherSince = undefined;
    state.armWhy = `the enemy went round to its ${s > 0 ? 'left' : 'right'}: the arm grows again on that side`;
  }
  return A.side;
}

/**
 * The gun arm's shoulder: swings the arm from hanging straight down toward the enemy, out over its own side only (15
 * degrees in under the hull at most, 95 out, so it never sweeps the keel; 60 with a shield wall on that side, whose
 * plates come down to 6 m under the core). With no enemy it hangs. A heavy rotator turns about 0.5 rad/s with the hand on.
 */
function armSwing(e) {
  if (frame % 2 !== 0) return;
  const live = liveParts();
  if (state.armJ === undefined || !live.has(state.armJ)) {
    state.armJ = undefined;
    if (frame % 30 !== 0) return;
    for (const [id, p] of live) if (p.type === 'heavyrotator' && isArm(id)) state.armJ = id;
    if (state.armJ === undefined) return;
  }
  const sh = live.get(state.armJ);
  const j = (sh.out.angle ?? 0) * 2.0944;
  const s = (state.info[sh.id]?.x ?? 0) > state.core.x ? 1 : -1;
  if (!e || !e.seen) {
    set(sh.id, 'turn', clamp(-2 * j, -1, 1));
    return;
  }
  // Joint angle wanted: from hanging (straight down the tank) to the enemy, counterclockwise.
  const want = wrap(Math.atan2(e.y - sh.pos.y, e.x - sh.pos.x) - (self.angle - Math.PI / 2));
  const hi = state.targets.includes(s > 0 ? 'shieldR' : 'shieldL') ? 1.05 : 1.66;
  const goal = s > 0 ? clamp(want, -0.26, hi) : clamp(want, -hi, 0.26);
  set(sh.id, 'turn', clamp(2 * (goal - j), -1, 1));
  state.armGoal = goal;
}

const ADDS = { tpods: 'jammer pods', belly: 'belly guns', veil: 'jammer pods (the veil)', siege: 'siege guns', shieldL: 'shield wall (left)', shieldR: 'shield wall (right)', shieldT: 'shield roof', armL: 'gun arm (left)', armR: 'gun arm (right)', kbay: 'fab bay' };

/**
 * What it grows on itself now, logged as it goes up and comes down: the tank's belly guns and shields, and (round 7b)
 * the scouts' fab bay on the tank, the dart or the hunter. Only flying, the right way up. What else the targets hold
 * (the hunt's pods) stays.
 */
function attachments(e) {
  const want = [];
  const fly = state.phase === 'fight' && state.flying && state.up === 0;
  if (fly && state.form === 'tank') {
    // The tank's own pods while it hunts in the tank (`tpods`: not the dart's hunt `pods`, which stay in its targets).
    if (state.hunt && state.hunt.tank) want.push('tpods');
    if (state.plan === 'strafe') want.push('belly');
    // Shot at from below while it strafes (guns that point up, Juggernaut's roof) and the strafe is not taking the
    // enemy apart: the veil, for the rest of the strafe. Out of the enemy's radar's sight it is not aimed at, and what
    // the enemy mends by watching its beams goes unmended. A strafe that works stays low and takes the hits.
    if (state.plan !== 'strafe') state.veilWhy = undefined;
    else if (state.veilWhy === undefined && (state.F?.hurt20 ?? 0) >= veilHurt && drop(20) < 0.05) state.veilWhy = `${Math.round(state.F.hurt20)} parts' worth of hurt in 20 s over it, and it took ${Math.round(drop(20) * 100)}% off it`;
    if (state.veilWhy !== undefined) want.push('veil');
    const side = shieldSide(e);
    if (side) want.push(side);
    const arm = gunArm(e);
    if (arm) want.push(arm);
  } else if (state.arm) state.arm.side = undefined;
  // The hunter shelling a base, there and the right way up: its siege guns.
  const h = state.hunt;
  if (h && fly && state.form === 'hunter' && h.thereAt !== undefined && time - (h.siegeAt ?? -99) < 2) want.push('siege');
  if (scoutBay(fly)) want.push(KB);
  const base = state.targets.filter((t) => ADDS[t] === undefined);
  const now = state.phase === 'fight' ? state.targets.filter((t) => ADDS[t] !== undefined) : [];
  if (want.join() === now.join()) return;
  const upWhy = { tpods: 'it hides from a launcher it cannot see and hunts it in the tank', belly: 'it strafes an enemy on the ground', veil: state.veilWhy, siege: 'it shells a base from out of its reach', [KB]: state.kidWhy };
  const downWhy = { tpods: 'not hunting as the flying tank now', belly: 'no longer strafing', veil: 'no longer strafing', siege: 'no longer shelling', [KB]: state.kidGone };
  for (const a of want) if (!now.includes(a)) log(`${ADDS[a]} up because ${a.startsWith('arm') ? state.armWhy ?? '' : upWhy[a] ?? state.shieldWhy} (t=${time.toFixed(0)})`);
  for (const a of now) if (!want.includes(a)) log(`${ADDS[a]} down: ${a.startsWith('arm') ? state.armWhy ?? 'the tank changes' : downWhy[a] ?? 'the threat is past'} (t=${time.toFixed(0)})`);
  state.targets = [...base, ...want];
  state.replan = true;
}

// --- children (round 7b): small robots made in a fab bay grown for the moment, let go, and the bay sold again

/**
 * The children, each a recipe of the blueprint with scripts of its own: `scout` (14 kg: a radar and a radio, finds an
 * enemy hidden in a jam and keeps it seen) and `guard` (29 kg: two laser turrets, screens it from what comes at it).
 * Each is made in a bay sized for it with a meter of slack, grown on top of an end of the form, the bay's near wall a
 * cell clear of the outermost turret (a part beside a rotator would lock it); `y` is the row its floor stands on.
 * A bay draws 800 W while it builds: the hunter that made scouts on half its store ran it dry and landed.
 */
const KIDS = {
  scout: { size: [5, 3], at: { tank: { near: 17, y: 6 }, dart: { near: 9, y: 1 }, hunter: { near: 9, y: 1 } } },
  guard: { size: [10, 5], at: { tank: { near: 17, y: 6 } } },
};
// The bay's tag: made at run time, so not a name the validator can find in the blueprint. One bay, on the end away
// from the enemy: a second on the tank's other end blocked its guns' low shots at a salvo (60 parts lost riding it out,
// not 14).
const KB = 'kbay';

/**
 * Its children out now, by kind: those let go in the last 12 s, or seen (by its radar, or a friend's radio) in the last
 * 12 s. Told apart by weight: a guard is 20 kg or more, a scout less (a friend under 30 kg is one of them: its other
 * friends are missiles from the carrier's bays, and only while they fly).
 */
function kidsOut() {
  const live = state.kidSeen;
  for (const c of contacts) if (c.side === 'friend' && c.core && c.mass < 30) live[c.id] = { at: time, kind: c.mass >= 20 ? 'guard' : 'scout' };
  const out = { scout: 0, guard: 0 };
  for (const id in live) {
    if (time - live[id].at < 12) out[live[id].kind]++;
    else delete live[id];
  }
  for (const k in out) out[k] = Math.max(out[k], state.kidsLaunch[k].filter((t) => time - t < 12).length);
  return out;
}

/**
 * What riding the salvo out cost it, in parts shot off (so far, while it still rides). A launcher whose salvo took
 * `strong` parts or more off the tank is armed past what the hunter can fight (Hive-rw: 57 parts, and the hunter that
 * found it was shot down; Mirage's ghosts took 13 to 26): it sends no scouts after it.
 */
function rideLost(h) {
  return h.rideLost ?? state.lossLog.filter((q) => q > h.at).length;
}

/**
 * The radio under its core: while a scout let go in the last 150 s may be out, the heart's battery under the core is
 * swapped for a radio (what its scouts see is then in its own contacts), and back after. The heart is the same in every
 * form, so the swap holds through changes of form; only the right way up.
 */
function radio() {
  const on = state.kidsLaunch.scout.some((t) => time - t < 150) && state.up === 0 && state.phase !== 'open' && state.phase !== 'crack';
  if (on === !!state.radioOn) return;
  state.radioOn = on;
  state.replan = true;
  say(on ? 'a radio under its core in place of a battery: its scouts are out' : 'the battery under its core again: no scout out');
}

/** The radio's spec, and the cell it takes from the form. */
function radioSpec() {
  const c = state.core;
  return { part: 'radio', x: c.x, y: c.y - 1, rot: 0, tags: ['kradio'] };
}

/**
 * Which kind of child it wants made now, or null. Scouts while it hunts an enemy that hides in a jam and its own
 * sensors have not had it for `blindFor` s (a jam hides a robot from sensors further off than 150 m; the scouts fly
 * close and their radios tell it what they see): `scouts` of them out, `scoutMax` made at most. Guards, on the tank
 * only, when missiles from an enemy it can see have come at it in the last 40 s: `guards` out, `guardMax` made. A bay making one kind keeps on while that kind is wanted; the bay goes once
 * enough are out (or it sees the enemy itself, or no missile has come for a while), and its juice goes back in the tank.
 */
function scoutBay(fly) {
  const out = kidsOut();
  state.kidsOut = out.scout + out.guard;
  const blind = time - (state.ownSeenAt ?? -99) > blindFor;
  const shot = time - (state.inbound?.at ?? -99) < 40;
  // Scouts only while it hunts a flier that sends salvos from where it cannot see (it hides in a jam: the salvo came
  // from `flier` m up or more; a hidden base on the ground the hunter cannot fight, and the scouts search high);
  // guards only against missiles from an enemy it can see (a hidden one is hunted instead).
  const h = state.hunt;
  state.scoutOk = !!h && rideLost(h) < strong;
  const wants = {
    scout: scoutsOut > 0 && !!h && h.est.y - groundY() >= flier && blind && out.scout < scoutsOut && state.kidsMade.scout < scoutMax && rideLost(h) < strong,
    guard: guardsOut > 0 && !state.hunt && !blind && shot && out.guard < guardsOut && state.kidsMade.guard < guardMax,
  };
  radio();
  // A bay draws 800 W while it builds (a scout is 6.6 kJ): only with enough in its store, and it goes under less. Counted
  // in joules, not as a share: a form just grown has its batteries empty (they come back empty), and the tank's share
  // stayed under a third for the whole of a salvo ride with 20 kJ and more in it.
  const store = self.energy.stored;
  // Only on the form its plan wants (the dart it flies out of the brick on was about to land as the bastion; the dart
  // that flees a salvo before it grows the hunter was knocked off its line), or the tank riding a salvo out.
  const settled = state.form === formFor(state.plan) || (h && h.ride && state.form === 'tank');
  // The hunter has the smallest store (90 kJ), and its cannons charge from it (6 kJ a bolt): a bay only over 30 kJ,
  // sold under 20 kJ (one that made scouts on half its store ran it dry and landed); 20 and 10 kJ on the others.
  const hunter = state.form === 'hunter';
  const ok = (k) => fly && settled && wants[k] && KIDS[k].at[state.form] !== undefined && store > (state.targets.includes(KB) ? (hunter ? 20000 : 10000) : hunter ? 30000 : 20000);
  const up = state.targets.includes(KB) ? state.kidKind : undefined;
  if (up && ok(up)) return true;
  const next = ['scout', 'guard'].find((k) => ok(k) && k !== up) ?? null;
  if (up && !next) {
    const n = up === 'scout' ? out.scout : out.guard;
    const most = up === 'scout' ? scoutsOut : guardsOut;
    state.kidGone = up === 'scout' && !blind ? 'it sees the enemy itself' : up === 'guard' && !shot ? 'nothing has come at it for 40 s' : n >= most ? `${n} ${up}s out` : state.kidsMade[up] >= (up === 'scout' ? scoutMax : guardMax) ? `all the ${up}s it makes` : store <= (hunter ? 20000 : 10000) ? 'its store is low' : 'not on this form';
    return false;
  }
  if (!next || (tank() ?? 0) < reserve + 200) return false;
  // Behind it: away from the enemy's last place, else from where a salvo came, else from the middle of the arena.
  const f = state.foe;
  const from = f ? f.x : state.hunt ? state.hunt.est.x : 0;
  const away = Math.sign(self.pos.x - from) || 1;
  state.kidSide = state.flipped ? -away : away;
  state.kidKind = next;
  ADDS[KB] = `fab bay (${next}s)`;
  state.kidWhy = next === 'scout' ? `its own sensors have not had the enemy for ${Math.round(time - (state.ownSeenAt ?? 0))} s: scouts to find it (${out.scout} out)` : `missiles came at it ${Math.round(time - state.inbound.at)} s ago: guards to screen it (${out.guard} out)`;
  // A bay for the other kind is sold and the new one grown in its place.
  if (up) {
    log(`fab bay (${up}s) down: it wants ${next}s now`);
    state.targets = state.targets.filter((t) => t !== KB);
    state.replan = true;
    return false;
  }
  return true;
}

/** The bay as a spec for make(). */
function kidBay() {
  const kid = KIDS[state.kidKind];
  const k = kid?.at[state.form];
  if (!k) return [];
  const c = state.core;
  const s = state.kidSide ?? 1;
  const w = kid.size[0];
  const ox = s > 0 ? k.near + 1 : -(k.near + w);
  return [{ part: 'fabbay', x: c.x + ox, y: c.y + k.y, rot: 0, size: kid.size, makes: state.kidKind, tags: [KB] }];
}

/**
 * A child ready in the bay is let go at once (the robot no more than 20 degrees off level), except a scout while
 * missiles are coming (one let go into a salvo was blown up 2 s out): a copy in a bay is sealed, so it waits there.
 * A bay that is no longer wanted lets its copy go whatever comes (sold with it, the copy falls as loose parts). A scout
 * is told where to look: the enemy's last place, else where a salvo came from, else the far half of the arena. The
 * first sweeps that place and past it, the next the near band between this robot and that place, and so on. A guard is told which side of the line to the threat it takes, every other one the other side.
 */
function kids(e) {
  const ready = get(KB, 'ready');
  if (ready === undefined) return;
  const kind = state.kidKind ?? 'scout';
  const leaving = !state.targets.includes(KB);
  const salvo = kind === 'scout' && time - (state.inbound?.at ?? -99) < 2;
  // A scout no longer wanted (the salvo cost too much) stays in the bay and is sold with it.
  const go = ready > 0 && Math.abs(tilt()) < 0.35 && (leaving || !salvo) && (kind !== 'scout' || state.scoutOk);
  if (go) {
    const n = ++state.kidsMade[kind];
    state.kidsLaunch[kind].push(time);
    if (kind === 'guard') {
      send(KB + get(KB, 'built'), { slot: n % 2 === 1 ? 1 : -1 });
      say(`guard ${n} out: to screen it (t=${time.toFixed(1)})`);
    } else {
      const f = state.foe;
      const far = f ? f.x : state.hunt ? state.hunt.est.x : -self.pos.x;
      const h = f && f.y - groundY() > 60 ? f.y - groundY() - 25 : 170;
      // The first sweeps that place and past it (a launcher that hides keeps its distance), the next the near band.
      const near = n % 2 === 0;
      const x = near ? (self.pos.x + far) / 2 : far;
      const leg = near ? Math.abs(far - self.pos.x) / 2 + 100 : 400;
      const dir = near ? Math.sign(far - self.pos.x) || 1 : Math.sign(self.pos.x - far) || -1;
      send(KB + get(KB, 'built'), { x, h, dir, leg });
      say(`scout ${n} out: to sweep ${Math.round(leg)} m either way of x ${Math.round(x)}, ${Math.round(h)} m up (t=${time.toFixed(1)})`);
    }
  }
  set(KB, 'release', go ? 1 : 0);
}

/**
 * Under fire, a cannon slot not yet filled gets a laser turret instead (round 3, Logan: a cannon is a sitting duck for
 * the 8 s it takes to get a shot off, and is shot away first; a laser fires at once and is cheap to make again). The
 * laser stands on an ordinary rotator on the heavy rotator's cell, pointing the same way. A cannon already there
 * stays. Calm again for a while, the slot wants its cannon back and the laser in it is sold.
 */
function laserSlots(list) {
  if (!state.lz) return { list, conflict: [] };
  const rots = {};
  for (const e of list) for (const t of e.tags ?? []) if (/\.rot$/.test(t) && e.part === 'heavyrotator') rots[t.slice(0, -4)] = e;
  const at = liveAt();
  const out = [];
  const conflict = [];
  const swap = {};
  for (const e of list) {
    if (e.part !== 'cannon') continue;
    const name = (e.tags ?? []).map((t) => /^(.*)\.cannon$/.exec(t)).find((m) => m)?.[1];
    const r = name !== undefined ? rots[name] : undefined;
    if (!r) continue;
    const i = e.taken !== undefined ? state.info[e.taken] : undefined;
    if (i && i.type === 'cannon' && i.x === e.x && i.y === e.y && i.rot === e.rot) continue;
    swap[name] = r;
  }
  for (const e of list) {
    const name = (e.tags ?? []).map((t) => /^(.*)\.(cannon|rot)$/.exec(t)).find((m) => m)?.[1];
    const r = name !== undefined ? swap[name] : undefined;
    if (!r || (e.part !== 'cannon' && e !== r)) {
      out.push(e);
      continue;
    }
    if (e.part === 'cannon') continue;
    const up = r.rot === 180 ? -1 : 1;
    const tags = (r.tags ?? []).filter((t) => t !== name + '.rot');
    const specs = [
      { part: 'rotator', x: r.x, y: r.y, rot: r.rot, tags: [...tags, name + '.rot'], auto: false },
      { part: 'laser', x: r.x, y: r.y + up, rot: r.rot, tags: [...tags, name + '.laser'] },
    ];
    for (const sp of specs) {
      const id = at.get(`${sp.part}@${sp.x},${sp.y}/${sp.rot}`);
      if (id !== undefined) sp.taken = id;
    }
    // What stands in the slot that is not the laser turret (a heavy rotator, a cannon) goes first.
    const c = list.find((x) => x.part === 'cannon' && (x.tags ?? []).includes(name + '.cannon'));
    for (const t of [r.taken, c?.taken]) if (t !== undefined && t !== specs[0].taken && t !== specs[1].taken) conflict.push(t);
    out.push(...specs);
  }
  return { list: out, conflict };
}

/**
 * The bastion's gun slots (round 5): each step's slot on each side and the top one are drawn as cannon turrets
 * (`bcl0`, `bcr3`, `bct`). With the guns spread (`gunSide` 0) the even steps keep their cannons and the odd ones get
 * laser turrets; with the enemy kept to one side, that side's slots all get cannons and the other side's get nothing,
 * so what stood there is sold and grown again facing the enemy (Logan: visible rebuilds mid-fight). The top one is a
 * cannon always. Sides are the grid's: cell x against the core's.
 */
function bastionSlots(list) {
  const gs = state.gunSide ?? 0;
  const slot = (e) => (e.tags ?? []).map((t) => /^(bc(?:[lr](\d)|t))\.(rot|cannon)$/.exec(t)).find((m) => m);
  const rots = {};
  for (const e of list) {
    const m = slot(e);
    if (m && m[3] === 'rot') rots[m[1]] = e;
  }
  const at = liveAt();
  const out = [];
  for (const e of list) {
    const m = slot(e);
    if (!m) {
      out.push(e);
      continue;
    }
    const name = m[1];
    const r = rots[name];
    const k = m[2] === undefined ? -1 : Number(m[2]);
    const side = r ? Math.sign(r.x - state.core.x) * (state.up === 180 ? -1 : 1) : 0;
    let mode = 'cannon';
    if (k >= 0 && gs === 0 && k % 2 === 1) mode = 'laser';
    if (k >= 0 && gs !== 0 && side === -gs) mode = 'none';
    if (mode === 'none') continue;
    if (mode === 'cannon') {
      out.push(e);
      continue;
    }
    // A laser turret: an ordinary rotator on the heavy rotator's cell and a laser over it, made once, from the rotator.
    if (e !== r) continue;
    const up = r.rot === 180 ? -1 : 1;
    const tags = (r.tags ?? []).filter((t) => t !== name + '.rot');
    for (const sp of [
      { part: 'rotator', x: r.x, y: r.y, rot: r.rot, tags: [...tags, name + '.rot'], auto: false },
      { part: 'laser', x: r.x, y: r.y + up, rot: r.rot, tags: [...tags, name + '.laser'] },
    ]) {
      const id = at.get(`${sp.part}@${sp.x},${sp.y}/${sp.rot}`);
      if (id !== undefined) sp.taken = id;
      else {
        // Something else on its cell (the slot's heavy rotator, a cannon's back): sold first, as a conflict.
        const other = [...at.entries()].find(([k2]) => k2.includes(`@${sp.x},${sp.y}/`));
        if (other) sp.taken = other[1];
      }
      out.push(sp);
    }
  }
  return out;
}

/**
 * Which side the bastion's guns face (round 5): the enemy kept to one side for `gunMove` s (over the bastion does
 * not count either way), its guns move there. -1 the grid's left, 1 its right, 0 both (until it has kept to one).
 */
function gunSides(e) {
  if (state.form !== 'bastion' || (state.phase !== 'fight' && state.phase !== 'morph') || !e || !e.seen) return;
  const a = self.angle + (state.up === 180 ? Math.PI : 0);
  const dx = (e.x - self.pos.x) * Math.cos(a) + (e.y - self.pos.y) * Math.sin(a);
  if (Math.abs(dx) < 25) return;
  const s = Math.sign(dx);
  if (s !== state.sideNow) {
    state.sideNow = s;
    state.sideSince = time;
  }
  if (s !== (state.gunSide ?? 0) && time - state.sideSince > gunMove) {
    say(`the enemy keeps to its ${s < 0 ? 'left' : 'right'} (${Math.round(time - state.sideSince)} s): the guns move to that side (t=${time.toFixed(0)}, tank ${Math.round(tank() ?? 0)})`);
    state.gunSide = s;
    state.gunMoves = (state.gunMoves ?? 0) + 1;
  }
}

/**
 * module(), asked of the host at most once every 5 s for each form (round 5: the bastion's 1353 parts, asked for every
 * few ticks while parts came and went, were most of the script's time). Between asks the list is the last one, its
 * `taken` worked out here: the live part whose cell is the spec's own, else the one the host named last time if it
 * is still there (a cannon's barrel over the cell).
 */
function moduleList(name, place) {
  const pk = `${place.x},${place.y},${place.rot},${state.flipped}`;
  const c = (state.modCache ??= {})[name];
  if (!c || c.key !== pk || frame - c.at >= 300) {
    const list = module(name, place);
    if (!list) return null;
    state.modCache[name] = { key: pk, at: frame, list: list.map((e) => ({ ...e })) };
    return list;
  }
  const at = liveCells();
  const live = liveParts();
  return c.list.map((e) => {
    const o = { ...e };
    const id = at.get(key(e.x, e.y));
    if (id !== undefined) o.taken = id;
    else if (e.taken !== undefined && live.has(e.taken)) o.taken = e.taken;
    else delete o.taken;
    return o;
  });
}

/** Its live parts by their own cell. */
function liveCells() {
  if (state.cellsAt === frame) return state.cells;
  const m = new Map();
  for (const id of liveParts().keys()) {
    const i = state.info[id];
    if (i) m.set(key(i.x, i.y), id);
  }
  state.cells = m;
  state.cellsAt = frame;
  return m;
}

/** Its live parts by anchor cell, type and turn, for matching a list of specs that is not a module. */
function liveAt() {
  const m = new Map();
  for (const id of liveParts().keys()) {
    const i = state.info[id];
    m.set(`${i.type}@${i.x},${i.y}/${i.rot}`, id);
  }
  return m;
}

/**
 * The target: each module in `state.targets` round the core. Returns the parts of the target already there
 * (`have`), those still to make (`want`, in module order), and its own parts the target has no place for (`extra`).
 */
function plan() {
  const want = [];
  const have = new Set();
  const conflict = new Set();
  const totals = {};
  let total = 0;
  const rs = state.radioOn ? radioSpec() : null;
  for (const name of rs ? [...state.targets, 'kradio'] : state.targets) {
    let list;
    const specs = name === 'gunports' ? gunports() : name === 'pods' || name === 'tpods' ? pods() : name === 'belly' ? belly() : name === 'veil' ? veil() : name === 'siege' ? siegeSpecs() : name === KB ? kidBay() : name === 'kradio' ? [rs] : name.startsWith('shield') ? shieldSpecs(name) : name.startsWith('arm') ? armSpecs(name) : null;
    if (specs) {
      const at = liveAt();
      list = specs.map((e) => {
        // The radio takes the battery's cell: that battery is in the way, and goes first.
        const id = at.get(`${e.part}@${e.x},${e.y}/${e.rot}`) ?? (name === 'kradio' ? liveCells().get(key(e.x, e.y)) : undefined);
        return id !== undefined ? { ...e, taken: id } : e;
      });
    } else {
      list = moduleList(name, placeOf(name));
      if (list && rs) list = list.filter((e) => e.x !== rs.x || e.y !== rs.y);
    }
    if (!list) return null;
    if (name === 'bastion') list = bastionSlots(list);
    // The hunter's cannons are what it is for: they stay cannons under fire. What is grown on the tank for the
    // moment is grown as it is.
    const ls = name === 'hunter' || (specs && name !== 'gunports') ? { list, conflict: [] } : laserSlots(list);
    list = ls.list;
    for (const id of ls.conflict) if (liveParts().has(id)) conflict.add(id);
    totals[name] = list.length;
    for (const e of list) {
      total++;
      if (e.taken !== undefined) {
        const i = state.info[e.taken];
        if (i && i.type === e.part && i.x === e.x && i.y === e.y && i.rot === e.rot) {
          have.add(e.taken);
          continue;
        }
        conflict.add(e.taken);
      }
      e.mod = name;
      want.push(e);
    }
  }
  const keep = new Set(state.keep);
  const extra = [];
  for (const id of liveParts().keys()) if (!have.has(id) && !keep.has(id)) extra.push(id);
  return { want, have, conflict, extra, total, totals, key: planKey() };
}

/** How many parts the form itself has in a plan, without what is grown on it. */
function formTotal(p) {
  return p.totals[state.form] ?? p.total;
}

/** The order to sell the extra parts in, for this phase. */
function sellOrder(p) {
  const at = (id) => state.info[id];
  const d = (id) => Math.hypot(at(id).x - state.core.x, at(id).y - state.core.y);
  const flying = state.flying;
  const rank = (id) => {
    const i = at(id);
    let r = 0;
    // A part on a cell the target needs goes first, unless it is a gun: that goes after the rest of the old form, so it
    // fires on while the new one grows round it (round 3: the dart's lasers stood on cells the fortress wants).
    const gun = i.type === 'laser' || i.type === 'rotator' || i.type === 'cannon' || i.type === 'heavyrotator';
    if (p.conflict.has(id)) r -= gun && state.phase !== 'crack' && state.phase !== 'open' ? 2e4 : 1e6; // a gun: 3e4 with the 5e4 below
    if (state.phase === 'open') r += (i.type === 'smallreactor' ? 0 : 1000) + d(id);
    else if (state.phase === 'crack') {
      // Escaping: the way up first. Else from the inside out, the shell after, its roof and gun ports last: they are
      // what keeps it covered and armed while it is still in there.
      if (state.escape || state.cut) r += (inColumn(i) ? 0 : 1e4) - 10 * upOf(i);
      // Round 3: the reactors first (most of its juice), then the way up over the form (its roof lasers last of that,
      // they fight till then), and then it cuts loose: the plate walls are 5 juice each and took a minute to sell.
      else r += (i.type === 'smallreactor' ? 0 : inColumn(i) ? 1e4 + (i.type === 'laser' || i.type === 'rotator' ? 5e3 : 0) : 2e4 + (i.type === 'armorplate' ? 1e4 : 0) + (i.type === 'cannon' || i.type === 'heavyrotator' ? 4e4 : 0)) + d(id);
    }
    // Round 3: changing form, the old form's guns go last (unless the new form needs their cells), so it fires all through
    // the change (in round 2 the dart's lasers, far from the core, were the first thing sold).
    else r += -d(id) + (i.type === 'laser' || i.type === 'rotator' || i.type === 'cannon' || i.type === 'heavyrotator' ? 5e4 : 0);
    // In the air the lift goes last.
    if (flying && i.type === 'booster') r += 1e5;
    return r;
  };
  return p.extra.map((id) => [rank(id), id]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

/** Over the form being grown, in its columns: what has to go before it can fly out. */
function inColumn(i) {
  return upOf(i) > formTop(state.form) && Math.abs(i.x - state.core.x) <= 11;
}

/** The order to make what is wanted: the target's own order, lift first in the air. */
function makeOrder(p) {
  const air = state.flying;
  // Any number of jobs run at once (2026-11-18), so the order counts only when the tank or the tick's 16 orders run
  // short: quick parts first, in the module's own order (parts touching the robot first).
  const rank = (e, i) => {
    // Reactors early too, whatever their time: lift without them drains the batteries (round 2, seed 2: a half grown
    // tank fell out of the sky with its reactors still to come).
    let r = i + 12 * (e.part === 'smallreactor' ? 0 : JOB[e.part] ?? 3);
    if (air && e.part === 'booster') r -= 1e6;
    if (air && e.part === 'heavygyro') r -= 5e5;
    if (air && e.part === 'smallreactor') r -= 4e5;
    // Round 3: then its guns, lasers first (a laser fires the moment it lands; a cannon takes 6 s to charge). One the
    // robot cannot reach yet is refused and comes back at the next plan.
    if (e.part === 'jammer') r -= 6e5;
    else if (e.part === 'laser' || e.part === 'rotator') r -= 3e5;
    else if (e.part === 'cannon' || e.part === 'heavyrotator') r -= 2e5;
    if (state.quietAt[key(e.x, e.y)] !== undefined && time - state.quietAt[key(e.x, e.y)] < quiet) r += 1e7;
    return r;
  };
  return p.want.map((e, i) => [rank(e, i), e]).sort((a, b) => a[0] - b[0]).map((x) => x[1]).filter((e) => !(state.quietAt[key(e.x, e.y)] !== undefined && time - state.quietAt[key(e.x, e.y)] < quiet));
}

// --- the jobs: any number at once, landing on the half second beat

/** Notices parts that landed (to heal them) and parts that went (shot off, or sold). */
function watchParts() {
  const live = liveParts();
  const n = live.size;
  if (n === state.lastN && frame % 30 !== 1) return;
  // Parts landed or went: plan again now, not at the next half second.
  if (n !== state.lastN) state.replan = true;
  state.lastN = n;
  const now = new Set(live.keys());
  for (const id of state.known) {
    if (now.has(id)) continue;
    const i = state.info[id];
    if (state.selling.has(id)) state.selling.delete(id);
    // Left behind with the shell when it cut loose: not shot off.
    else if (state.cutFrom && state.cutFrom.has(id)) state.cutFrom.delete(id);
    // A jammer pod that jammed its 5 s and went: spent, not shot off.
    else if (i && i.type === 'jammer') state.lit.delete(id);
    else if (i) {
      state.quietAt[key(i.x, i.y)] = time;
      state.lossT.push(time);
      state.lossLog.push(time);
      state.hurtAcc += state.hp[id] !== undefined && state.hpMax[id] ? state.hp[id] / state.hpMax[id] : 1;
      state.lostHere++;
      if (state.shellSet.has(id)) state.shellLost++;
    }
    state.gone.push(id);
  }
  for (const id of now) {
    if (!state.known.has(id) && state.made.has(id)) state.healQ.push(id);
  }
  state.known = now;
}

function runJobs() {
  const w = frame % 30;
  // A new plan once what was ordered has landed, at most every third tick (a ring takes 4 ticks or more to land), on
  // ticks the guards' own() and foeSize's 4 scans leave free; one every half second anyway. Since 2026-11-18 parts
  // land every tick, and a plan each tick spent the tick's scans and kept every queue in flux.
  if ((state.replan && frame % 3 === 0 && w !== 27) || w === 12) {
    const p = plan();
    if (p) {
      state.replan = false;
      state.p = p;
      state.makeQ = makeOrder(p);
      const order = sellOrder(p).filter((id) => !state.selling.has(id)).slice(0, 200);
      state.sellQ = state.cut ? cutList(p).filter((id) => !state.selling.has(id)) : (spare(order) ?? []);
      state.formShare = p.total > 0 ? 1 - p.want.length / p.total : 1;
      state.formShareKey = p.key;
    }
  }
  const j = jobs();
  if (!j) return;
  // Orders left this tick (16 a tick): every order spends one, refused or not.
  let free = j.free;
  // Heals first: a part that just landed is at one percent and dies to anything. One in use waits in the queue (its
  // `busy` from the guards' last own(); one refused `in use` waits for their next look).
  const wait = [];
  while (free > 0 && state.healQ.length > 0) {
    const id = state.healQ.shift();
    if (!liveParts().has(id)) continue;
    // The bastion's ballast is there for its weight: healed later by guardAll, from juice to spare.
    if (state.ballast.has(id)) continue;
    if ((state.busyTo[id] ?? 0) > time) {
      wait.push(id);
      continue;
    }
    const r = heal(id);
    free--;
    if (r && r.why === 'in use') {
      state.busyTo[id] = time + 0.2;
      wait.push(id);
    }
  }
  if (wait.length > 0) state.healQ = wait.concat(state.healQ);
  // Between stages: heals only.
  if (time < (state.pauseUntil ?? -1)) return;
  let tankNow = tank() ?? 0;
  const keepBack = state.phase === 'fight' ? reserve : 0;
  // Cells a build is under way on: ordering them again only spends an order.
  const building = new Set();
  for (const x of j.jobs) {
    const i = x.kind === 'build' ? state.info[x.part] : undefined;
    if (i) building.add(key(i.x, i.y));
  }
  // Cells next to a part that has landed: tried first, as make() needs a part that has landed to touch.
  let near;
  const reachable = (e) => {
    if (!near) {
      near = new Set();
      for (const id of liveParts().keys()) {
        const i = state.info[id];
        if (i) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) near.add(key(i.x + dx, i.y + dy));
      }
    }
    return near.has(key(e.x, e.y));
  };
  const later = [];
  // Changing form, what the old form has on cells the new one does not need is its cover: it stays until the new form
  // stands (`standShare` of it there), unless the tank needs it to go on growing. Without the beat, sales ran
  // the moment every reachable cell was ordered, so it sold its cover a tick into a change (2026-11-18: a 783 part
  // brick sold 773 of them, then lost).
  const p0 = state.p;
  const holdCover = (state.phase === 'morph' || state.phase === 'cocoon') && p0 && p0.key === planKey() && p0.want.length > (1 - standShare) * p0.total;
  while (free > 0) {
    let next = state.makeQ[0];
    while (next !== undefined && (building.has(key(next.x, next.y)) || !reachable(next))) {
      const e = state.makeQ.shift();
      if (!building.has(key(e.x, e.y))) later.push(e);
      next = state.makeQ[0];
    }
    if (next === undefined && later.length > 0 && state.sellQ.length === 0) next = later[0];
    const short = next !== undefined && tankNow - keepBack < 30;
    if (state.sellQ.length > 0 && (next === undefined || short || state.cut || state.sellFirst)) {
      // Holding its cover: only what stands on the new form's cells goes (the new form needs them).
      const at = holdCover && !short ? state.sellQ.findIndex((x) => p0.conflict.has(x)) : 0;
      // Nothing it may sell: a cell its plan could not see a way to yet, tried anyway.
      if (at < 0) {
        if (next === undefined) next = later[0];
      } else {
        const id = state.sellQ.splice(at, 1)[0];
        if (!liveParts().has(id) || state.selling.has(id)) continue;
        const r = scrap(id);
        free--;
        if (r && r.ok) {
          state.selling.add(id);
          state.sold++;
        } else if (r && !state.cut) {
          // spare() said the list holds together sold as a whole, in order: one refused (cut off by a sale, or it would
          // cut off one) and the rest may strand what it held (2026-11-18: dense batteries fell so). Plan again.
          state.sellQ = [];
          state.replan = true;
        }
        continue;
      }
    }
    if (next === undefined || state.cut) break;
    if (next === later[0]) later.shift();
    else state.makeQ.shift();
    const spec = { part: next.part, x: next.x, y: next.y, rot: next.rot, tags: next.tags };
    if (next.makes !== undefined) spec.makes = next.makes;
    if (next.auto === false) spec.auto = false;
    if (next.size !== undefined) spec.size = next.size;
    const r = make(spec);
    free--;
    if (r && r.ok) {
      tankNow -= r.cost;
      building.add(key(next.x, next.y));
      state.info[r.id] = { type: next.part, x: next.x, y: next.y, rot: next.rot, mod: next.mod };
      state.made.add(r.id);
      if ((next.tags ?? []).includes('ballast')) state.ballast.add(r.id);
      state.making++;
    } else if (r) {
      const why = String(r.why).replace(/[0-9,]+/g, '#');
      state.whys[why] = (state.whys[why] ?? 0) + 1;
      if (r.why === 'tank short' && state.sellQ.length === 0) break;
    }
  }
  // What could not be reached yet waits for the next plan, in its order.
  if (later.length > 0) state.makeQ = later.concat(state.makeQ);
  // Forget what is gone, so the robot's memory of its layout stays small.
  if (w === 20 && state.gone.length > 0 && free > 0) {
    forget(state.gone.splice(0, 400));
  }
}

/** Cutting loose: the parts outside the form that touch it, sold all at once, so the rest falls away. */
function cutList(p) {
  const near = new Set();
  for (const id of p.have) {
    const i = state.info[id];
    if (!i) continue;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) near.add(key(i.x + dx, i.y + dy));
  }
  const out = [];
  for (const id of p.extra) {
    const i = state.info[id];
    if (i && near.has(key(i.x, i.y))) out.push(id);
  }
  return out;
}

// --- healing in a fight

/** When a part of an own() list can next be healed, for the heal queue, which reads no list of its own. */
function noteBusy(p) {
  if (p.busy > 0) state.busyTo[p.id] = time + p.busy;
  else if (state.busyTo[p.id] !== undefined) delete state.busyTo[p.id];
}

/** The parts round the core, healed as soon as they are hurt: a beam on the heart is the one thing that ends it. */
function guardHeart() {
  if (frame % 3 !== 1) return;
  const list = own({ near: { x: self.pos.x, y: self.pos.y }, most: 40 });
  if (!list) return;
  for (const p of list) noteBusy(p);
  const hurt = list.filter((p) => !(p.busy > 0) && p.health < 0.85 * p.maxHealth && state.info[p.id] !== undefined);
  if (hurt.length === 0) return;
  hurt.sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth);
  const j = jobs();
  if (!j) return;
  let free = j.free;
  const healing = new Set(j.jobs.filter((x) => x.kind === 'heal').map((x) => x.part));
  for (const p of hurt) {
    if (free <= 0) break;
    if (healing.has(p.id)) continue;
    heal(p.id);
    free--;
  }
  state.heartHit = time;
}

/**
 * Every part, healed before it breaks (round 3, Logan: it let parts break and made them again, and only the heart's
 * armor was healed as it went). Ten times a second it reads its own parts' health; a part that lost health since the
 * last look was hit. The hurt are healed most urgent first: weapons, then what is being hit now, then the lowest, as
 * many as the tick's orders allow. It also keeps the fire meter: heavy fire is many parts hit or shot off.
 */
const GUARD = { laser: 30, cannon: 30, rotator: 25, heavyrotator: 25, radar: 20, booster: 10, heavygyro: 6, armorplate: 8, smallreactor: 8, fabbay: 6 };
function guardAll() {
  // Ten looks a second; five on a robot of over 800 parts (own() of the bastion's 1350 parts is costly).
  if (frame % 6 !== 2 || (liveParts().size > 800 && frame % 12 !== 2)) return;
  const list = own();
  if (!list) return;
  const hp = state.hp;
  const cand = [];
  // All its juice as it stands (what scrapping each part would give, and the tank): what the fight has cost it so far.
  let worth = 0;
  for (const p of list) {
    worth += p.gives ?? 0;
    noteBusy(p);
  }
  state.jNow = worth + (tank() ?? 0);
  const spare = (tank() ?? 0) > reserve + float;
  // What the plan sells is not healed (round 3: healing the brick's shell under fire kept it in there twice as long).
  if (state.extraSet === undefined || state.extraOf !== state.p) {
    state.extraOf = state.p;
    state.extraSet = new Set(state.p ? state.p.extra : []);
  }
  for (const p of list) {
    if (state.info[p.id] === undefined || state.extraSet.has(p.id)) continue;
    const was = hp[p.id];
    if (was === undefined) state.hpMax[p.id] = p.maxHealth;
    else if (p.health < was - 0.01) {
      state.hitAt[p.id] = state.lastHit = time;
      // Damage taken, in parts' worth: a robot that heals what is hit loses few parts but is still being hurt.
      state.hurtAcc += (was - p.health) / p.maxHealth;
    }
    hp[p.id] = p.health;
    const share = p.health / p.maxHealth;
    // In use (or within the last second): heal() would refuse it. It is listed again once it is not.
    if (share >= 0.9 || p.busy > 0) continue;
    const hit = time - (state.hitAt[p.id] ?? -99) < 2;
    // Ballast (the bastion's inside plates) is healed only when hit, or from juice over the reserve and the float, and
    // after everything else (round 5: the tank is spent on armor, not kept idle).
    if (state.ballast.has(p.id) && !hit) {
      if (!spare) continue;
      cand.push([1 - share, p, share, hit]);
      continue;
    }
    cand.push([(GUARD[p.type] ?? 2) + (hit ? 20 : 0) + 25 * (1 - share), p, share, hit]);
  }
  let hits = 0;
  for (const id in state.hitAt) {
    if (time - state.hitAt[id] < 3) hits++;
    else if (time - state.hitAt[id] > 30) delete state.hitAt[id];
  }
  while (state.lossT.length > 0 && state.lossT[0] < time - 8) state.lossT.shift();
  if (hits >= fireHits || state.lossT.length >= fireLost) state.hot = time;
  const lz = time - (state.hot ?? -99) < calm;
  if (lz !== state.lz) {
    state.lz = lz;
    say(lz ? `under heavy fire (${hits} parts hit, ${state.lossT.length} shot off): lasers in the empty cannon slots` : 'calm: the cannon slots want their cannons');
    if (lz) {
      // A cannon still being made would land at one percent into the fire: stopped, its juice handed back.
      const j = jobs();
      for (const x of j ? j.jobs : []) {
        const i = state.info[x.part];
        if (x.kind !== 'heal' && x.kind !== 'scrap' && i && (i.type === 'cannon' || i.type === 'heavyrotator') && x.left > 2) stopJob(x.part);
      }
    }
  }
  if (cand.length === 0) return;
  cand.sort((a, b) => b[0] - a[0]);
  const j = jobs();
  if (!j) return;
  let free = j.free;
  const healing = new Set(j.jobs.filter((x) => x.kind === 'heal').map((x) => x.part));
  for (const c of cand) {
    if (free <= 0) break;
    if (healing.has(c[1].id)) continue;
    const r = heal(c[1].id);
    free--;
    if (r && r.ok) state.healed++;
  }
}

// --- choosing forms

function setTargets(targets, keep) {
  state.targets = targets;
  state.keep = keep ?? [];
  state.cut = false;
  state.sellFirst = false;
  state.lostHere = 0;
  state.since = time;
  state.wantWas = undefined;
  state.wantAt = time;
}

function goPhase(phase, form, why) {
  if (state.form !== form) state.prevForm = state.form;
  state.hop = false;
  if (state.phase !== phase || state.form !== form) {
    state.changes++;
    say(`${phase} ${form}${why ? ': ' + why : ''} (t=${time.toFixed(0)}, tank ${Math.round(tank() ?? 0)})`);
  }
  state.phase = phase;
  state.form = form;
}

// --- the plans (round 7a, Logan: "pick the best form for the situation, and hold it as long as it is best")

/**
 * What it is doing, not only what shape it is. Each plan has a form and a way of flying it:
 * - `chase`, the default: the tank (the dart when it cannot pay for one), after the enemy in the air, off it by the
 *   tank's range and a little over it.
 * - `strafe`: the enemy is on the ground: the tank over it, laser turrets and a cannon grown under its keel (`belly`).
 * - `bastion` (round 5): a heavy flier is about (Anvil rams): a base it cannot shove.
 * - `fortress`: out-gunned in the air by a flier, or held on the ground under one: the stepped pyramid, guns up.
 * - `wall`: chasing or strafing has not hurt it in `slow` s and it is slow: down, out of its reach, a tower of reactors
 *   under armor with fifteen lasers down each face.
 * - `hunt` (round 6): salvos from an enemy it cannot see (set by `salvoWatch`).
 * A plan holds until a trigger fires (a heavy flier, out-gunned, the enemy landing or lifting, lost for long) or it
 * has not hurt the enemy in `slow` s; one that did not work waits `retry` s before it is tried again.
 */
function choose() {
  const F = state.F;
  const cur = state.plan;
  const held = time - (state.planAt ?? 0);
  const juice = tank() ?? 0;
  // Being hurt (healed or not) it tries a plan that failed again sooner: holding on as it is costs it too.
  const hurt = F.hurt20 >= 15;
  const failed = (p) => time - (state.failed[p] ?? -1e9) < (hurt ? retry / 2 : retry);
  const [a20] = aim(20);
  // Round 7b: what its juice buys over 30 s. Shot at for 40 s and more, taking off under a tenth of a kg for each juice
  // it pays: its guns may be on them, but they mend as fast (aim counts time on target, not what it does).
  const p30 = pay(30);
  const notPaying = held > 40 && hurt && p30.spent > payMin && p30.trade < payLow;
  const paid = `${Math.round(p30.spent)} juice spent in 30 s for ${Math.round(p30.off)} kg off them`;
  const tons = `${(F.mass / 1000).toFixed(1)} t`;
  const pct = (x) => `${Math.round(Math.max(0, x) * 100)}%`;
  if (F.rammer && cur !== 'bastion' && cur !== 'hunt' && (juice > 3500 || !cur)) return ['bastion', `it is ${tons} and flies, ${Math.round(F.range)} m off: a base it cannot shove`];
  if (!cur) {
    if (F.grounded >= 2) return ['strafe', `it sits on the ground ${Math.round(F.range)} m off: over it, guns under the keel`];
    return ['chase', 'out of the brick: after it in the air'];
  }
  if (cur === 'hunt') {
    // Found and brought down (2026-11-20, Hive-rw: its lift burned from under, it sat on the ground 30 m from the
    // hunter, and both idled for 60 s): no longer hidden from it, so the hunt is over and the ground plans take it on.
    const h = state.hunt;
    // Brought down, that is: seen flying since the hunt began (Bastion-r, a 40 t fortress that never flies, shot 194
    // parts off the tank strafing over it in 20 s, then 360).
    if (h && !h.ride && h.bow !== undefined && F.seen && F.grounded >= 5 && (state.flewAt ?? -1) > h.at) {
      state.hunt = undefined;
      state.huntDoneAt = time;
      return ['strafe', `the enemy it hunted is down on the ground, ${Math.round(F.range)} m off: the hunt is over, over it with guns under the keel`];
    }
    return huntEnd(F) ?? [cur];
  }
  // A base that hides and sends salvos (seen sitting still, sure of it, now in its jammer's bubble): shelled from out
  // of its reach, not strafed or chased (2026-11-20, Bastion-r: found again after the hunt ended, the tank strafed it
  // and died in 10 s). Not one in plain sight (Woodpecker-r: the wall beats it), and never while missiles are coming:
  // the hunter grows out of the tank's armor (Woodpecker-r: shed in a salvo of 36, dead 3 s later).
  const b = state.base;
  const quiet = time - (state.inbound?.at ?? -99) > 3;
  if ((cur === 'chase' || cur === 'strafe') && b && b.sure && quiet && time - (state.salvoAt ?? -1e9) < 120 && huntOn) {
    state.hunt = { at: time, est: { x: b.x, y: b.y }, fromX: self.pos.x, dir: 1, evadeUntil: time, sweep: 1, along: 1 };
    return ['hunt', `a base at x ${Math.round(b.x)} that sends salvos: the hunter shells it from out of its reach`];
  }
  if (cur === 'bastion') {
    if (giant()) return [cur];
    return ['chase', `no heavy flier for 90 s (the enemy is ${tons} now): up after it`];
  }
  if ((cur === 'fortress' || cur === 'wall') && F.blind > 25 && time - (state.lastHit ?? -99) > 15) return ['chase', `not seen for ${Math.round(F.blind)} s: off to look for it`];
  if (cur === 'chase' || cur === 'strafe') {
    // Out-gunned: being shot up by a flier while its own guns are seldom on it (an enemy that mends itself loses no
    // mass, so what its guns get onto is the measure of what it gives back).
    // Round 7a part 3: or hurt (parts' worth of health taken in 20 s, healed or not) while its guns give next to nothing
    // after it tried two other spots (a strafe has one spot).
    const outGunned = (F.lost20 >= 15 && onShare(20) < 0.2) || (hurt && a20 < 0.15 && (cur === 'strafe' || state.slotsTried >= 2 || time - (state.noAngle ?? -99) < 2));
    if (held > 20 && time - (state.flewAt ?? -99) < 10 && (outGunned || notPaying) && juice > 2500 && !failed('fortress')) {
      state.failed[cur] = time;
      if (!outGunned) return ['fortress', `not paying in the air: ${paid}: down to the fortress, guns up`];
      return ['fortress', `out-gunned in the air: ${F.lost20} parts lost and ${Math.round(F.hurt20)} parts' worth of hurt in 20 s, its guns gave ${pct(a20)}: down to the fortress, guns up`];
    }
    // Slow, not only grounded: a ground titan that follows it about (Juggernaut, 20 m/s under it) would ram the wall.
    // The wall costs: 4500 in the tank, or 3000 when the fight drains it anyway (heals under fire).
    const wallJuice = F.drain > 400 ? 3000 : 4500;
    // No angle from any spot (see `angleWatch`) on a slow enemy: the wall now, not after `slow` s.
    const stuck = cur === 'chase' && time - (state.noAngle ?? -99) < 2;
    if ((held > slow || stuck || notPaying) && F.seen60 > 0.6 && F.slow > 10 && (drop(slow) < 0.08 || notPaying) && juice > wallJuice && !failed('wall')) {
      state.failed[cur] = time;
      if (notPaying && !(held > slow || stuck)) return ['wall', `not paying ${cur === 'strafe' ? 'over it' : 'after it'}: ${paid}: down to a wall of lasers`];
      return ['wall', `${Math.round(held)} s ${cur === 'strafe' ? 'over it' : 'after it'} took ${pct(drop(slow))} off it: down to a wall of lasers`];
    }
  }
  // Strafing a ground titan whose guns point up (a fortress, a bastion) costs parts every pass: back to chasing it
  // from the side, at the tank's range. Not lightly: off to the side of Juggernaut (a 250 m pole at one end) it was
  // shoved along by the pole and out of the arena in 60 s, where over it, it lived 250 s: so not while a tall part it
  // cannot fly round stands to one side of it (`tallSide`, set by the steering), nor while the strafe is cutting it up,
  // nor while it moves (one that follows it to its side is no better there).
  if (cur === 'strafe' && held > 10 && F.lost20 >= strafeLoss && drop(20) < 0.05 && !state.tallSide && F.slow > 10) {
    state.failed.strafe = time;
    return ['chase', `${F.lost20} parts shot off in 20 s over it: its guns point up, back to its side at range`];
  }
  if (cur === 'chase' && F.grounded >= 3 && !failed('strafe')) return ['strafe', `it is on the ground, ${Math.round(F.range)} m off: over it, guns under the keel`];
  if (cur === 'strafe' && F.airborne >= 4) return ['chase', 'it is off the ground'];
  if (cur === 'wall' || cur === 'fortress') {
    // Counted from when the form stands grown and fights (2026-11-19: the wall was judged on 30 s that were mostly its
    // flight down and its growing, and lifted 13 s after it was done).
    const stood = state.phase === 'fight' && state.form === formFor(cur) ? time - state.since : 0;
    // And not while the enemy is coming apart: the wall's beams fire in bursts as its store allows (on 7% of the time,
    // Woodpecker went from 891 to 562 parts in 30 s).
    // Nor while it pays (a swarm's panels picked off one by one, none of them the one it calls the enemy).
    if (stood > 30 && F.seen60 > 0.3 && onShare(30) < 0.1 && drop(30) < 0.05 && !(p30.off > 100 && p30.trade > 0.3)) {
      state.failed[cur] = time;
      return ['chase', `the ${cur}'s guns have had it in their sights ${pct(onShare(30))} of 30 s: up after it`];
    }
    // Round 7b: shot at as it stands and its juice buys next to nothing (menders it cannot outpace): it stops paying for
    // the form and goes up after it.
    if (stood > 30 && hurt && p30.spent > payMin && p30.trade < payLow) {
      state.failed[cur] = time;
      return ['chase', `the ${cur} is not paying: ${paid}: up after it`];
    }
    if (cur === 'wall' && F.seen && F.range < 380) state.nearAt = time;
    if (cur === 'wall' && stood > 30 && time - (state.nearAt ?? 0) > 20) return ['chase', `it keeps out of the wall's reach (${Math.round(F.range)} m): up after it`];
    if (cur === 'fortress' && held > 45 && time - (state.flewAt ?? -99) > 30) return ['chase', 'it no longer flies: up after it'];
  }
  return [cur];
}

/**
 * When the hunt is over (2026-11-20, Bastion-r: a salvo in the opening sent it hunting for good, and it hung 1450 m off
 * the base for 250 s doing nothing). It hunts while it rides a salvo out, while it has a clue (a hull over it, the core
 * seen) and while its guns work on what it found. It ends:
 * - with nothing found: no hull and no core seen for `huntFor` s, and no hull seen at all in this hunt. Up after it as
 *   the tank: the chase searches from where it was last seen.
 * - on an enemy found on the ground that its guns give next to nothing on (a base under thick armor), or one that
 *   takes the hunter apart while they give little. The chase, whose next look picks the strafe, the fortress or the
 *   wall.
 * A hunt that ended is not begun again for 15 s: a salvo meanwhile is the tank's shield's.
 */
function huntEnd(F) {
  const h = state.hunt;
  if (!h) return ['chase', 'no hunt under way'];
  if (h.ride) return null;
  if (F.seen) h.seenAt ??= time;
  if (F.seen) h.lastSeen = time;
  const clue = Math.max(h.at + 8, h.lastSeen ?? -99, state.hull?.at ?? -99, h.siegeAt ?? -99);
  const pct = (x) => `${Math.round(Math.max(0, x) * 100)}%`;
  let why;
  // A hunt that saw a hull goes on: the enemy is a flier hiding near, which is what the hunt is for (2026-11-20, Hive-rw:
  // ended 57 s after its last hull, the chase was found by the next salvo and shot down).
  if (time - clue > huntFor && !h.hullSeen) why = `the hunt found nothing in ${Math.round(time - clue)} s: up after it`;
  else if (h.seenAt !== undefined && time - h.seenAt > 15) {
    const [a, n] = aim(15);
    if (n >= 8 && a < 0.1 && F.grounded >= 5) why = `found it on the ground, but the hunter's guns gave ${pct(a)} of 15 s on it`;
    else if (n >= 8 && a < 0.15 && F.hurt20 >= 30) why = `the hunter is being taken apart (${Math.round(F.hurt20)} parts' worth in 20 s) and its guns gave ${pct(a)}`;
  }
  if (!why) return null;
  state.failed.hunt = time;
  return ['chase', why];
}

/** One line for each change of plan, logged whatever `verbose` is (Logan watches these in the app). */
function setPlan(next, why) {
  log(`plan: ${next} because ${why} (t=${time.toFixed(0)}, ${state.form}, tank ${Math.round(tank() ?? 0)})`);
  // Out of the hunt: no more pods lit, flown and grown by the new plan.
  if (next !== 'hunt') state.hunt = undefined;
  state.plan = next;
  state.planAt = time;
  state.plans++;
  state.slot = 0;
  state.slotAt = time;
  state.slotsTried = 0;
  state.slotSide = undefined;
  state.groundTried = false;
}

/**
 * Where the chase holds, against the enemy (round 7a part 3, Logan: "this IDIOT just sits there hovering in the air as
 * it gets shot at constantly"): `over` (the tank's range off, a little over it), `level`, `under`, `close` and the
 * `far side`. The tank's guns are on its roof: an enemy under its roof line is hidden by the roof (2026-11-20: 33 m
 * over a Palisade panel 200 m off, its lasers saw its own parts and its cannons were blocked for 220 s).
 */
const SLOTS = ['over', 'level', 'under', 'close', 'far side'];

/**
 * Once a second while it chases: its guns have given under a tenth of what they could for 12 s while the enemy was
 * seen, 20 s into a spot: the next spot. A spot that works is held. Every spot tried and none works: another enemy
 * robot its guns may reach, or, with none, `noAngle` for `choose()` (a plan that brings other guns).
 */
function angleWatch(e) {
  const air = FORMS[state.form]?.air === true;
  if (state.plan !== 'chase' || state.phase !== 'fight' || !air || state.hunt || !e) return;
  if (e.id !== state.slotFoe) {
    state.slotFoe = e.id;
    state.slot = 0;
    state.slotAt = time;
    state.slotsTried = 0;
    state.slotSide = undefined;
    state.groundTried = false;
  }
  if (time - state.slotAt < 20) return;
  const [a, n] = aim(12);
  if (n < 8 || a >= 0.1) return;
  state.slotAt = time;
  // A ground enemy: the wall's beams, not another spot for the tank's roof guns (2026-11-20, Woodpecker-r: level and
  // under it the tank got nothing either, and the wall came 100 s later than it had).
  if (time - (state.flewAt ?? -99) > 30 && !state.groundTried) {
    state.groundTried = true;
    state.noAngle = time;
    say(`its guns gave ${Math.round(a * 100)}% of 12 s on it on the ground`);
    return;
  }
  state.slotsTried++;
  state.slotSide = undefined;
  const was = SLOTS[state.slot];
  if (state.slotsTried >= SLOTS.length) {
    state.slotsTried = 0;
    state.slot = 0;
    // Another of its robots (a swarm's other module, its main body) may be in reach of its guns.
    if (altFoe(e)) {
      state.skipFoe[e.id] = time;
      say(`no angle from any spot on it (its guns on it ${Math.round(a * 100)}% of 12 s): another target`);
      return;
    }
    state.noAngle = time;
    say(`no angle from any spot on it (its guns on it ${Math.round(a * 100)}% of 12 s)`);
    return;
  }
  state.slot = (state.slot + 1) % SLOTS.length;
  say(`its guns gave ${Math.round(a * 100)}% of 12 s from ${was} it (${Math.round(state.F.hurt20)} parts' worth of hurt in 20 s): tries ${SLOTS[state.slot]} it`);
}

/** Another live enemy robot with a core, not the one it has, not one it gave up on lately. */
function altFoe(e) {
  for (const c of contacts) {
    if (c.side !== 'enemy' || !c.core || c.mass < 30 || c.id === e.id || time - (state.skipFoe[c.id] ?? -99) < 60) continue;
    return c;
  }
  return null;
}

/** Once a second after the crack: read the fight and choose. */
function decide(e) {
  read(e);
  if (state.phase === 'open' || state.phase === 'crack' || state.plan === undefined) return;
  angleWatch(e);
  const [next, why] = choose();
  if (next !== state.plan) setPlan(next, why);
}

/** The form a plan flies or stands as. */
function formFor(plan) {
  if (plan === 'bastion' || plan === 'wall') return plan;
  if (plan === 'fortress') return state.form === 'fortress' ? 'fortress' : 'fortress1';
  if (plan === 'hunt') return 'hunter';
  // The tank costs about 1700 juice: short of that, the dart (it costs least).
  return state.form === 'tank' || (tank() ?? 0) > 1300 ? 'tank' : 'dart';
}

/** Changes form: in the air to an air form, on the ground to anything, landing first for a ground form. */
function become(next, why) {
  const air = FORMS[state.form]?.air === true;
  if (FORMS[next].air || !air || !state.flying) {
    goPhase('morph', next, why);
    setTargets([next], []);
  } else {
    const cur = state.form;
    goPhase('land', next, why);
    setTargets([cur], []);
  }
}

/** The fortress or its first tier. */
function isFort(form) {
  return form === 'fortress' || form === 'fortress1' || form === 'bastion';
}

/** A stage done: the robot fights as it is for `pause` s, making nothing new (heals go on), before the next. */
// Since parts land the tick they are done (2026-11-18) a tier grows in a second or two, so the pause is what shows it.
const pause = param('pause', 4, { min: 0, max: 60 }); // s the fortress's first tier fights before the second grows

/**
 * Whether growing toward the targets has come as far as it will: all but a few of `want` there and next to nothing
 * of the old form left, or nothing gained for 8 s with most of it there (a cell under the ground or in rubble, one a
 * turret swings through, a part it cannot sell without cutting itself in two).
 */
function settled(p, want, extraOk = 2) {
  if (want !== state.wantWas) {
    state.wantWas = want;
    state.wantAt = time;
  }
  const stalled = time - (state.wantAt ?? time) > 8;
  return (want <= Math.max(3, 0.04 * p.total) && p.extra.length <= extraOk) || (stalled && want < 0.25 * p.total && p.extra.length <= extraOk + 6);
}

/** What a plan is for: the targets, the phase and what it keeps. A plan made for anything else is stale. */
function planKey() {
  return `${state.targets.join(',')}|${state.phase}|${state.keep.length}|${state.up}|${state.gunSide}`;
}

/** The last plan, if it was made for the targets there are now. */
function current() {
  return state.p && state.p.key === planKey() ? state.p : null;
}

/**
 * Lying on its back for a few seconds (a ram rolled it), it grows its form again the other way up: the module turned
 * half round the core, so what was its roof is now under it and its lift points at the sky again.
 */
function turnOver() {
  // Only lying on the ground: a flier tumbling in the air rights itself with its gyros (2026-11-18: a dart rolled by a
  // ram 40 m up grew itself again upside down in mid air, and left the arena).
  // Or lying still on something else (2026-11-20, Hive-rw: the hunter lay on its back on the enemy's grounded hull,
  // 9 m up, for 170 s: upside down its lift is off, so not moving it is lying on something, not tumbling).
  const resting = Math.hypot(self.vel.x, self.vel.y) < 1.5 && Math.abs(self.angVel) < 0.2;
  if (Math.abs(tilt()) < 2.0 || (clearance() > 5 && !resting)) {
    state.overSince = undefined;
    return false;
  }
  state.overSince ??= time;
  if (time - state.overSince < 3) return false;
  state.overSince = undefined;
  state.up = state.up === 180 ? 0 : 180;
  state.quietAt = {};
  state.tops = {};
  // The brick rolled onto its roof (a ram): the dart inside is sold and grown again the other way up, and it cracks
  // out of what is now the brick's top (round 2, seed 3: it cracked out upside down and fell on its back).
  if (state.phase === 'open' || state.phase === 'crack') {
    say('the brick turned over: it grows the dart again the other way up');
    state.changes++;
    goPhase('crack', 'dart', 'turned over');
    setTargets(['dart'], []);
    state.escape = false;
    return true;
  }
  say(`turned over: it grows the ${state.form} again the other way up`);
  state.changes++;
  const air = FORMS[state.form]?.air === true;
  goPhase(state.form === 'cocoon' ? 'cocoon' : 'morph', state.form, 'turned over');
  setTargets(state.form === 'cocoon' ? ['cocoon', 'dart'] : [state.form], []);
  if (air) state.flying = false;
  return true;
}

function brain(e) {
  if (turnOver()) return;
  const t = time - state.since;
  const air = FORMS[state.form]?.air === true;
  switch (state.phase) {
    case 'open': {
      // Inside the brick: the dart grows while the inside is sold. Done when the dart is all there.
      const p = current();
      // The rest of the brick is the crack's to sell: only the dart counts here.
      if (p && settled(p, p.want.length, Infinity)) {
        goPhase('crack', 'dart', 'the dart is grown');
        setTargets(['gunports', 'dart'], []);
      } else if (danger(e)) {
        goPhase('crack', 'dart', 'the shell is breaking');
        setTargets(['dart'], []);
        state.escape = true;
      }
      break;
    }
    case 'crack': {
      // The roof over the form goes first; then the rest, or, in danger, what holds it to the shell.
      const p = current();
      if (!p) break;
      const roofLeft = p.extra.filter((id) => inColumn(state.info[id])).length;
      // The gun ports stay till the rest of the shell is sold, then go with the last of it.
      if (state.targets.includes('gunports') && !state.escape && p.extra.length === 0) setTargets([state.form], []);
      // A shell that stops shrinking (a part it cannot sell without cutting itself in two) is cut loose.
      if (p.extra.length !== state.extraWas) {
        state.extraWas = p.extra.length;
        state.extraAt = time;
      }
      if (!state.cut && p.extra.length > 0 && time - (state.extraAt ?? time) > 8 && roofLeft < 3) state.escape = true;
      // Round 3: its juice in the tank (the reactors sold), or 60 s in, the roof guns go too (the last of the way up to
      // be sold), and once the way up is open it cuts loose: the plate walls are 5 juice each and took a minute to sell.
      const reactorsLeft = p.extra.filter((id) => state.info[id]?.type === 'smallreactor').length;
      if (state.targets.includes('gunports') && (reactorsLeft === 0 || t > 60)) {
        say(`its juice is in the tank (${reactorsLeft} reactors left, tank ${Math.round(tank() ?? 0)}): the roof guns go, the way up opens`);
        setTargets([state.form], []);
        break;
      }
      if ((state.escape || danger(e)) && roofLeft < 3 && !state.cut) {
        say(`cutting loose from the shell (${p.extra.length} parts of it left behind)`);
        state.escape = true;
        state.cut = true;
        state.cutFrom = new Set(p.extra);
      }
      if ((p.extra.length === 0 && !state.targets.includes('gunports')) || (state.cut && t > 0.5 && lifted())) {
        state.cut = false;
        state.escape = false;
        goPhase('fight', state.form, 'out');
        setTargets([state.form], []);
        state.been[state.form] = true;
        if (!state.F) read(e);
        const [first, why] = choose();
        setPlan(first, why);
        // For a ground plan, a short low hop out of the brick and down again, grown before the enemy gets there
        // (2026-11-18: a dart that flew about for 10 s first was caught landing).
        state.hop = !FORMS[formFor(first)].air && (tank() ?? 0) > 2500;
      }
      break;
    }
    case 'fight': {
      const p = current();
      // Hurt counts on the form's own parts (a shield being grown is not missing armor).
      const share = p ? 1 - p.want.filter((w) => w.mod === state.form).length / Math.max(1, formTotal(p)) : 1;
      // Round 6: hunting, it is the hunter and nothing else (a new dart out of the cocoon grows its cannons again).
      // Hurt, it grows its lost parts again where it is: a cocoon has no pods, and seen it was shot down.
      if (state.hunt) {
        const h = state.hunt;
        if (h.ride) {
          // The salvo is past: nothing coming for 3 s (or 20 s gone). Then off as the dart with its pods, as before.
          const quiet = time - (state.inbound?.at ?? -99) > 3;
          if (state.form === 'tank' && !(quiet && time - h.at > 4) && time - h.at < 20) break;
          h.ride = false;
          h.fromX = self.pos.x;
          const lost = state.lossLog.filter((q) => q > h.at).length;
          h.rideLost = lost;
          // A base to shell (see `siegeSteer`): no dash off low as the dart (2026-11-20: the dart slimmed down at 60 m/s
          // 20 m up and rolled on the ground), it grows the hunter on the way up to where it shells from.
          if (state.base && state.base.sure) {
            h.evadeUntil = time;
            h.tank = false;
            say(`the salvo is past (t=${time.toFixed(1)}, ${lost} parts lost riding it out): the hunter, to shell the base`);
            goPhase('morph', 'hunter', 'hunting');
            setTargets(['hunter'], []);
            break;
          }
          // A salvo that ended by itself (Mirage: 13 s): the next is far off, so off as the dart and the hunter now, as
          // before. One still coming after 20 s is a stream (Hive, Bastion): the next is never far off, so it hides
          // and hunts in the tank (2026-11-20: hunting in the tank, Mirage's next salvos found it and wore it down).
          if (h.tank && state.form === 'tank' && !quiet) {
            h.evadeUntil = time;
            say(`still coming after 20 s, a stream (t=${time.toFixed(1)}, ${lost} parts lost riding it): hidden in its pods' bubble, it hunts in the tank`);
            break;
          }
          h.evadeUntil = time + 8;
          say(`the salvo is past (t=${time.toFixed(1)}, ${lost} parts lost riding it out): slims down to the dart and hunts`);
          goPhase('morph', 'dart', 'hunting');
          setTargets(['dart', 'pods'], []);
          break;
        }
        // Hunting in the tank (2026-11-20, Hive-rw: the dart it slimmed to was shot to 7% of its core 10 s later): its
        // armor and roof guns, for good. A stream has no lull for the dart escape: slimmed to the hunter at 315 s when its
        // juice ran low, against Bastion-r's stream, the hunter was shot down in 45 s (the tank had a draw).
        if (h.tank && state.form === 'tank') break;
        if (state.form !== 'hunter' && !(state.form === 'dart' && time < state.hunt.evadeUntil)) {
          goPhase('morph', 'hunter', `hunting: from the ${state.form}${air ? '' : ', on the ground'}`);
          setTargets(['hunter'], []);
        }
        break;
      }
      // A tier done: once it has fought a while, the next grows on it.
      const nextTier = state.form === 'fortress1' && state.plan === 'bastion' ? 'bastion' : FORMS[state.form]?.next;
      if (nextTier && t > pause && formFor(state.plan) !== 'tank' && formFor(state.plan) !== 'dart') {
        goPhase('morph', nextTier, `the ${state.form} rises`);
        setTargets([nextTier], []);
        break;
      }
      if (t > 8 && p && share < (state.form === 'bastion' ? bastionHurt : hurtShare) && (tank() ?? 0) > 300) {
        const cur = state.form;
        if (air) {
          goPhase('land', 'cocoon', `hurt: ${Math.round(share * 100)}% of the ${state.form} left`);
          setTargets([cur], []);
        } else {
          goPhase('cocoon', 'cocoon', `hurt: ${Math.round(share * 100)}% of the ${state.form} left`);
          setTargets(['cocoon', 'dart'], []);
        }
        break;
      }
      // Held on the ground under a flying enemy: it digs in where it is, guns up at it.
      if (air && state.heldAt !== undefined && time - state.heldAt > pause && (tank() ?? 0) > 2500 && e && e.y - groundY() > 25) {
        if (state.plan !== 'bastion' && state.plan !== 'fortress') setPlan('fortress', 'held on the ground under it: it digs in, guns up');
        const dig = formFor(state.plan);
        goPhase('morph', dig, 'the enemy is over it: it digs in');
        setTargets([dig], []);
        state.heldAt = undefined;
        break;
      }
      if (state.heldAt !== undefined || (state.hop && t < hop)) break;
      // The plan's form (the fortress's tiers count as one).
      const want = formFor(state.plan);
      const same = want === state.form || (want === 'fortress1' && state.form === 'fortress');
      // Off the ground under fire, the new form grows out of cover it sells: it waits till the shooting stops, 30 s
      // at most (2026-11-19: a fortress turning into the tank 415 m from another Morph's fortress was shot through).
      if (!same && FORMS[want].air && !air && time - (state.lastHit ?? -99) < 4 && time - state.planAt < 30) {
        if (time - (state.waitSaid ?? -99) > 15) {
          say(`waits to take off as the ${want}: under fire`);
          state.waitSaid = time;
        }
        break;
      }
      if (!same) become(want, `${state.plan}: from the ${state.form}`);
      break;
    }
    case 'land': {
      // Going down as the wall with the enemy coming after it (Juggernaut follows under it at 20 m/s): a wall it can
      // reach is a wall it rams, so the wall is off and it stays up after it.
      const F = state.F;
      // Its own motion toward it, not the closing speed (the wall flying to its landing spot closes on it too).
      const toward = e && F && F.range > 1 ? -((e.x - self.pos.x) * e.vx + (e.y - self.pos.y) * e.vy) / F.range : 0;
      if (state.form === 'wall' && F && F.seen && (F.speed > 6 || toward > 4)) state.followFrom ??= time;
      else state.followFrom = undefined;
      if (state.plan === 'wall' && t > 4 && time - (state.followFrom ?? time) > 2) {
        state.failed.wall = time;
        setPlan('chase', `it follows the wall down (${F.speed.toFixed(0)} m/s, ${toward.toFixed(0)} toward it): the wall is off, up after it`);
      }
      // The plan changed on the way down: an air form flies on, another ground form lands instead.
      const want = state.form === 'cocoon' ? 'cocoon' : formFor(state.plan);
      if (want !== state.form && !state.hunt) {
        if (FORMS[want].air) {
          const cur = state.targets[0];
          goPhase('fight', cur, `${state.plan}: landing called off`);
          setTargets([cur], []);
          break;
        }
        goPhase('land', want, `${state.plan}: lands as the ${want} instead`);
      }
      // Shoved about too long to land (a rammer pushing it along): it fights on as it is and tries the next form later.
      if (!landed() && t > 40) {
        const cur = state.targets[0];
        say(`could not land in 40 s: fights on as the ${cur}`);
        state.noLand = time + 90;
        if (state.plan === 'wall' || state.plan === 'fortress') {
          state.failed[state.plan] = time;
          setPlan('chase', `the ${state.plan} could not land in 40 s`);
        }
        goPhase('fight', cur, 'landing given up');
        setTargets([cur], []);
        break;
      }
      if (landed()) {
        if (state.form === 'cocoon') {
          goPhase('cocoon', 'cocoon', 'landed');
          setTargets(['cocoon', 'dart'], []);
        } else {
          goPhase('morph', state.form, 'landed');
          setTargets([state.form], []);
        }
      }
      break;
    }
    case 'morph': {
      // The plan changed while it grows: on to the plan's form from here.
      const want = formFor(state.plan);
      const tier = (want === 'fortress1' && state.form === 'fortress') || (state.plan === 'bastion' && state.form === 'fortress1');
      if (!state.hunt && want !== state.form && !tier) {
        become(want, `${state.plan}: from a half grown ${state.form}`);
        break;
      }
      const p = current();
      // How far it still has to go, and when that last got shorter.
      if (p && (state.progOf !== state.since || p.want.length + p.extra.length < state.progLeft)) {
        state.progOf = state.since;
        state.progLeft = p.want.length + p.extra.length;
        state.progAt = time;
      }
      // Grown as far as it will grow here: nothing gained for 20 s (longer than any one part takes), 30 s in (2026-11-20, Bastion-r: a hunter rolled
      // onto its back on the ground grew itself again the other way up, 25 of its cells under the ground and 27 old
      // parts it could not sell; it lay there for 250 s). It fights as it is, and grows the rest once it can.
      const stuck = p && t > 30 && time - state.progAt > 20;
      if (p && (settled(p, p.want.length) || stuck)) {
        if (stuck) say(`the ${state.form} grows no further here (${p.want.length} cells to make, ${p.extra.length} old parts): fights as it is`);
        goPhase('fight', state.form, 'grown');
        setTargets([state.form], []);
        state.been[state.form] = true;
        if (FORMS[state.form]?.next) state.pauseUntil = time + pause;
      }
      break;
    }
    case 'cocoon': {
      const p = current();
      const left = p ? p.want.filter((w) => w.mod === 'dart').length : 99;
      if (p && settled(p, left)) {
        goPhase('crack', 'dart', 'a new dart inside');
        setTargets(['dart'], []);
      }
      break;
    }
  }
}

/** The top row of a form, in cells over the core. */
function formTop(name) {
  if (state.tops[name + state.up] === undefined) {
    if (!FORMS[name]) return 99;
    const list = module(name, placeOf(name));
    if (!list) return 99;
    state.tops[name + state.up] = Math.max(...list.map((e) => upOf(e) + (e.part === 'laser' ? 1 : e.part === 'cannon' ? 3 : e.part === 'fabbay' ? 5 : 0)));
  }
  return state.tops[name + state.up];
}

/** In the shell and in danger: the shell is going, the core is hurt, or the enemy is upon it. */
function danger(e) {
  if (state.shellLost > 20) return true;
  if (e && Math.hypot(e.x - self.pos.x, e.y - self.pos.y) < 90 && liftRatio() > 1.3) return true;
  return false;
}

function lifted() {
  return liftRatio() > 1.2;
}

/** Down on the ground: low and not falling. Sliding along it (a rammer pushing it) counts: it is on the ground. */
function landed() {
  return clearance() < 1.5 && Math.abs(self.vel.y) < 3;
}

// --- the pilot

function groups() {
  if (state.groupsAt === parts.length && frame - state.groupsFrame < 120) return state.groups;
  const g = { lift: [], pushr: [], pushl: [], gyro: [] };
  for (const p of parts) {
    if (state.info[p.id] === undefined) continue;
    const t = p.tags;
    if (t.includes('lift')) g.lift.push(p);
    else if (t.includes('pushr')) g.pushr.push(p);
    else if (t.includes('pushl')) g.pushl.push(p);
    else if (t.includes('gyro')) g.gyro.push(p);
  }
  state.groups = g;
  state.groupsAt = parts.length;
  state.groupsFrame = frame;
  return g;
}

/** Its tilt from standing the way it is grown now, radians. */
function tilt() {
  return wrap(self.angle - (state.up * Math.PI) / 180);
}

function liftRatio() {
  return (groups().lift.length * BOOST) / Math.max(1, self.mass * G);
}

/** Where the center of mass is, and the moment of inertia about it. */
function massCenter() {
  let m = 0, x = 0, y = 0;
  for (const p of parts) {
    m += p.mass;
    const pm = p.mid; // its middle, not its first cell (p.mid, 2026-12-01)
    x += p.mass * pm.x;
    y += p.mass * pm.y;
  }
  x /= m;
  y /= m;
  let I = 0;
  for (const p of parts) I += p.mass * ((p.pos.x - x) ** 2 + (p.pos.y - y) ** 2);
  return { m, x, y, I: Math.max(I, 1) };
}

/** Sets one input on every part of a group, by id (the groups are made parts, found by their tags). */
function setAll(list, channel, v) {
  for (const p of list) set(p.id, channel, v);
}

function idle() {
  const g = groups();
  setAll(g.lift, 'throttle', 0);
  setAll(g.pushr, 'throttle', 0);
  setAll(g.pushl, 'throttle', 0);
  setAll(g.gyro, 'spin', 0);
}

/**
 * Flies its center of mass toward (tx, ty), no faster than vmax, leaning at most `lean` radians. In a `hurry` (already
 * flying, away from a salvo) it leans no more than 0.3 under 8 m up, keeps its full lift leaning, and is never slowed.
 */
function fly(tx, ty, vmax, lean, hurry = false) {
  // Never past the arena's edge, nor toward the ends of the world.
  const lim = xLimit();
  tx = clamp(tx, -lim, lim);
  // Lifting off and for a few seconds after: level, and slow sideways, so a lopsided start does not tip it over.
  const low = clearance();
  if (hurry && state.flying) {
    // Near the ground a lean costs the lift it needs to climb (it scraped along tilted 30 degrees): up first.
    if (low < 8) lean = Math.min(lean, 0.3);
  } else if (low < 25 || time - (state.liftAt ?? -99) < 6) {
    lean = Math.min(lean, low < 12 ? 0.08 : 0.15);
    vmax = Math.min(vmax, low < 12 ? 8 : 20);
  }
  const g = groups();
  if (g.lift.length === 0) return idle();
  const c = massCenter();
  const vx = self.vel.x;
  const vy = self.vel.y;
  let vxWant = clamp((tx - c.x) * 0.4, -vmax, vmax);
  // Round 3: toward the arena's edge it slows as it nears it (rammed while flying out there, it was carried over it).
  // 2026-11-19: and no faster than it can stop before the edge (the tank brakes sideways at under 1 m/s/s: running
  // from Juggernaut at 30 m/s it went 150 m past `lim` and out of the arena).
  if (vxWant * c.x > 0) vxWant = sign(vxWant) * Math.min(Math.abs(vxWant), Math.max(2, (lim - Math.abs(c.x)) * 0.15), Math.sqrt(1.6 * Math.max(0, lim + 100 - Math.abs(c.x))));
  const vyWant = clamp((ty - c.y) * 0.5, -Math.min(vmax, 25), Math.min(vmax, 30));
  const liftMax = g.lift.length * BOOST;
  const upMax = liftMax / c.m - G;
  const ax = clamp((vxWant - vx) * 0.8, -8, 8);
  if (trace > 0) state.flyT = `${Math.round(tx)},${Math.round(ty)} vx ${vxWant.toFixed(0)} ax ${ax.toFixed(1)}`;
  const ay = clamp((vyWant - vy) * 1.2, -0.8 * G, Math.max(0.5, upMax * 0.8));
  const ang = tilt();
  // Lean into the push, as far as the lift can still hold the weight.
  const leanOk = Math.min(lean, Math.acos(clamp((c.m * G * 1.05) / liftMax, 0, 1)));
  const want = clamp(-Math.atan2(ax, G), -leanOk, leanOk);
  const up = (c.m * (G + ay)) / Math.max(0.3, Math.cos(ang));
  // What the lean does not give, the pushers give, along the body.
  const side = c.m * ax + up * Math.sin(ang);
  const nr = g.pushr.length;
  const nl = g.pushl.length;
  setAll(g.pushr, 'throttle', side > 0 && nr > 0 ? clamp(side / (nr * BOOST), 0, 1) : 0);
  setAll(g.pushl, 'throttle', side < 0 && nl > 0 ? clamp(-side / (nl * BOOST), 0, 1) : 0);
  // Hold the lean: gyros first, the lift's spread for the rest.
  const w = 2.2;
  const torque = c.I * (w * w * wrap(want - ang) - 2 * w * self.angVel);
  const gyroMax = g.gyro.length * GYRO;
  const fromGyro = clamp(torque, -gyroMax, gyroMax);
  setAll(g.gyro, 'spin', gyroMax > 0 ? -fromGyro / gyroMax : 0);
  const rest = torque - fromGyro;
  const cs = Math.cos(ang);
  const sn = Math.sin(ang);
  let s2 = 0;
  const dx = [];
  for (const p of g.lift) {
    const d = (p.pos.x - c.x) * cs + (p.pos.y - c.y) * sn;
    dx.push(d);
    s2 += d * d;
  }
  // Tipped far over, lifting only pushes it sideways: the lift is all spent on turning it back. Tipping on the way up,
  // it lifts less until it is level again, so the spread of the lift has room to right it.
  const tip = Math.abs(ang);
  // Not for long, though (2026-11-20, Hive-rw): the hunter set down rests on its belly gun 9 degrees over, never
  // levels, and slid along the ground at 6 m/s for 300 s on 60% of its lift. After 2 s it lifts tilted.
  if (low < 12 && tip > 0.15 && !hurry) state.tipLow ??= time;
  else state.tipLow = undefined;
  const easing = state.tipLow !== undefined && time - state.tipLow < 2;
  const base = tip > 1.2 ? 0 : (up / liftMax) * (easing ? 0.6 : 1);
  for (let i = 0; i < g.lift.length; i++) {
    const t = base + (rest * dx[i]) / (BOOST * Math.max(s2, 1));
    set(g.lift[i].id, 'throttle', clamp(t, 0, 1));
  }
}

/** Where to be: off the enemy by the form's range, over it, out of the way of a ram. */
function steer(e) {
  if (state.hopUntil !== undefined) {
    const me = self.pos;
    const h = clearance();
    if (time < state.hopUntil) return fly(me.x, groundY() + 30, 6, 0.08);
    return fly(me.x, me.y - Math.min(h, 3 + h * 0.4), 4, 0.08);
  }
  if (state.hunt && state.phase !== 'land') return huntSteer(e);
  // Landing, it flies as the form it still is (the first target); the form it lands as may not fly at all.
  const flyAs = state.phase === 'land' ? state.targets[0] : state.form;
  const f = FORMS[flyAs]?.air ? FORMS[flyAs] : FORMS.dart;
  const gy = groundY();
  const me = self.pos;
  const lim = xLimit();
  // Landing with the enemy within ram reach ends in being shoved along or slammed into the ground (round 2, seed 2):
  // it flies and dodges as the form it still is until the enemy is off, then goes down.
  const box = state.foeBox ?? { halfW: 40 };
  let rammable = e && e.seen && Math.hypot(e.x - me.x, e.y - me.y) < box.halfW + myHalfW() + 60;
  // The wall goes down `wallGap` m off the side of a slow enemy on the ground, in its lasers' reach (300 m) and out of
  // a ram's. 100 m off a flat Woodpecker (232 m from its core) the beams grazed it and hit the ground or the wall's own
  // base first.
  if (state.phase === 'land' && state.form === 'wall' && e) {
    const side = Math.sign(me.x - e.x) || 1;
    const spot = clamp(e.x + side * (box.halfW + myHalfW() + wallGap), -lim + 60, lim - 60);
    if (Math.abs(me.x - spot) > 30) return fly(spot, Math.max(me.y, gy + 40, e.y + 30), 30, 0.25);
    rammable = rammable && state.F.closing > 3;
  }
  if (state.phase === 'land' && !rammable) {
    const side = e ? Math.sign(me.x - e.x) || 1 : 1;
    const h = clearance();
    // Never land under the enemy: off to the side first, holding height, then down.
    if (overhead(e, 60, 4)) return fly(me.x + side * 80, Math.max(me.y, gy + 25), 30, 0.25);
    // Down gently: fast while high, slow near the ground.
    const ty = me.y - Math.min(h, 4 + h * 0.5);
    return fly(me.x + side * 15, ty, h > 20 ? 20 : 4, 0.2);
  }
  if (state.phase === 'crack') {
    // Out of the shell: away from the enemy and low while it is anywhere near over it, straight up once clear.
    if (e && overhead(e, 60, 4)) {
      const side = Math.sign(me.x - e.x) || (me.x > 0 ? -1 : 1);
      return fly(me.x + side * 60, Math.min(me.y + 6, gy + 20), 15, 0.08);
    }
    return fly(me.x, me.y + 30, 12, 0.05);
  }
  if (!e) return search(f);
  state.searchSaid = false;
  let side = Math.sign(me.x - e.x) || 1;
  // Its tallest part stands to one side and reaches the ceiling (Juggernaut's 250 m pole): that side cannot be flown
  // round, and the pole shoves whatever is there along with it. Keep to its other side.
  const tallSide = arena && box.tallDx !== undefined && Math.abs(box.tallDx) > 20 && e.y + (box.top ?? 0) > arena.y - 70 ? Math.sign(box.tallDx) : 0;
  state.tallSide = tallSide;
  if (tallSide !== 0 && !state.hunt) {
    side = -tallSide;
    if (state.tallSaid !== tallSide) {
      say(`its tall part (${Math.round(e.y + box.top - groundY())} m) stands on its ${tallSide > 0 ? 'right' : 'left'}: keeps to its ${tallSide > 0 ? 'left' : 'right'}`);
      state.tallSaid = tallSide;
    }
  }
  // Near the arena's edge, the side away from it.
  if (Math.abs(e.x + side * f.range) > lim) side = -side;
  // Morphing in the air: stand well off while the new form is soft.
  const range = state.phase === 'morph' ? 600 : f.range;
  let tx = e.x + side * range;
  let ty = Math.max(e.y + f.above, gy + 50);
  // A ground enemy: over its top, out of its body's reach (2026-11-19, Juggernaut-rw: the tank kept 48 m up and 91 m
  // off a 190 m wide titan that followed it at 17 m/s, and was shoved out of the arena against its flank).
  const topY = e.y + (box.top ?? 25);
  // A spot that gives its guns an angle (see `angleWatch`).
  const slot = state.plan === 'chase' && state.phase === 'fight' && !state.hunt ? state.slot : 0;
  if (slot === 1) ty = Math.max(e.y + 3, gy + 30);
  else if (slot === 2) {
    tx = e.x + side * range * 0.8;
    ty = Math.max(e.y - 45, gy + 25);
  } else if (slot === 3) {
    tx = e.x + side * 110;
    ty = Math.max(e.y + 10, gy + 30);
  } else if (slot === 4) {
    state.slotSide ??= -side;
    if (Math.abs(e.x + state.slotSide * range) < lim) tx = e.x + state.slotSide * range;
  }
  if (state.F && state.F.grounded >= 2) ty = Math.max(ty, topY + 40);
  // The gun arm hangs 18 m under the core: high enough that it swings clear of the ground.
  if (state.targets.includes('armL') || state.targets.includes('armR')) ty = Math.max(ty, gy + 40);
  // Pinned between the enemy and the arena's edge: up over it, to its other side.
  const out = Math.sign(me.x) || 1;
  if (Math.abs(me.x) > 0.75 * lim && Math.sign(me.x - e.x) === out && Math.abs(me.x - e.x) < (box.halfW ?? 40) + myHalfW() + 120) {
    ty = Math.max(ty, topY + 70);
    tx = me.y > topY + 15 ? e.x - out * range : me.x;
    if (time - (state.edgeSaid ?? -99) > 10) {
      say(`pinned against the arena's edge (${Math.round(me.x)} m): over the enemy to its other side`);
      state.edgeSaid = time;
    }
  }
  // Strafing (round 7a): over the enemy on the ground and a little to the side, its belly guns pointing down at it.
  if (state.plan === 'strafe' && state.form === 'tank' && state.phase === 'fight') {
    tx = e.x + side * 20;
    ty = e.y + (box.top ?? 20) + strafeGap;
    // Veiled: past 150 m of its radar (by its core), and out of its guns' sights over its top, belly guns and a tilt
    // included (a sight is not a sensor and sees through a jam: Juggernaut's deck guns, 108 m up, see 100 m; with its
    // pole cut its top is the deck).
    if (state.targets.includes('veil')) ty = Math.max(ty, e.y + 165, e.y + (box.top ?? 20) + 120);
  }
  // A ram coming: where it passes closest in the next 3 s.
  const rx = me.x - e.x;
  const ry = me.y - e.y;
  const vx = self.vel.x - e.vx;
  const vy = self.vel.y - e.vy;
  const v2 = vx * vx + vy * vy;
  const tc = v2 > 1 ? -(rx * vx + ry * vy) / v2 : -1;
  if (tc > 0 && tc < 3) {
    const mx = rx + vx * tc;
    const my = ry + vy * tc;
    if (Math.hypot(mx, my) < 70) {
      ty = (ry >= 0 || me.y - gy < 60) && !(arena && me.y + 90 > arena.y - 90) ? me.y + 90 : me.y - 60;
      // Out past half way to the edge, it dodges toward the middle (round 3: a dodge outward and the ram after it
      // carried it out of the arena).
      tx = me.x + (Math.abs(me.x) > 0.5 * lim ? -Math.sign(me.x) : side) * 120;
      if (!state.dodging && time - (state.dodgeSaid ?? -9) > 5) {
        say(`dodging a ram (passes ${Math.round(Math.hypot(mx, my))} m off in ${tc.toFixed(1)} s)`);
        state.dodgeSaid = time;
      }
      state.dodging = true;
    } else state.dodging = false;
  } else state.dodging = false;
  // Under the enemy, or about to be: out sideways first and no higher than it is now, so it is never caught between
  // the enemy and the ground. It climbs again once their sides are clear.
  if (!state.dodging && overhead(e, 30, 3)) {
    let away = Math.sign(me.x - e.x) || side;
    if (Math.abs(e.x + away * (box.halfW + myHalfW() + 80)) > 0.8 * lim) away = -away;
    tx = e.x + away * (box.halfW + myHalfW() + 80);
    ty = Math.max(gy + 15, Math.min(me.y, e.y - 40));
    if (time - (state.underSaid ?? -99) > 10) {
      say(`under the enemy: out sideways before climbing (${Math.round(Math.abs(e.x - me.x))} m off, it is ${Math.round(e.y - me.y)} m up)`);
      state.underSaid = time;
    }
  }
  ty = Math.min(ty, gy + 450, arena ? arena.y - (state.targets.includes('veil') && state.plan === 'strafe' ? 24 : 60) : 1e9);
  // Hopping out of the brick: low, so it is down again in moments.
  if (state.hop) ty = Math.min(ty, gy + 20);
  fly(tx, ty, f.vmax, f.lean);
}

/**
 * Lost it (a jammer hides a robot more than 150 m off, or it ran off to rest): to where it was last seen, then a
 * sweep of 400 m either side of that, back and forth inside the arena, low enough to pass within 150 m of it. Never
 * seen: toward the middle and across, the way the enemy most likely is.
 */
function search(f) {
  const me = self.pos;
  const gy = groundY();
  const lim = xLimit();
  const f0 = state.foe;
  const cx = f0 ? clamp(f0.x + f0.vx * Math.min(time - f0.at, 5), -lim, lim) : 0;
  if (state.sweepFrom === undefined || (f0 && state.sweepFrom !== f0.at)) {
    state.sweepFrom = f0 ? f0.at : -1;
    state.sweepLeg = 0;
    state.sweep = f0 ? Math.sign(f0.vx) || Math.sign(cx - me.x) || 1 : (state.flipped ? -1 : 1);
  }
  // The first leg goes to where it was; then out and back, 400 m each way of it.
  let tx = state.sweepLeg === 0 ? cx : clamp(cx + state.sweep * 400, -lim, lim);
  if (Math.abs(tx - me.x) < 40) {
    if (state.sweepLeg > 0) state.sweep = -state.sweep;
    state.sweepLeg++;
    tx = clamp(cx + state.sweep * 400, -lim, lim);
  }
  if (!state.searchSaid) {
    say(f0 ? `lost the enemy: searching from where it was last seen (x ${Math.round(cx)})` : 'no enemy seen: searching');
    state.searchSaid = true;
  }
  const ty = gy + (f0 ? Math.max(40, Math.min(110, f0.y - gy + 30)) : 80);
  return fly(tx, ty, f.vmax ?? 30, f.lean ?? 0.2);
}

// --- the hunt (round 6): an enemy that hides in a jammer's bubble and sends salvos from out of sight

/**
 * A salvo: three or more light enemies (under 30 kg: missiles) coming at it fast, with the enemy that sent them not
 * seen. Where each was first seen, back along its path, is about where it came from (Mirage's ghosts, seed 1: seen
 * first 5 s out, their own pods lit as they left). Such an enemy cannot be fought from where it is: it hides and hunts.
 */
function salvoWatch(e) {
  let n = 0;
  let gx = 0;
  let gy = 0;
  let dmin = Infinity;
  for (const c of contacts) {
    if (c.side !== 'enemy' || !c.core || c.mass >= 30) continue;
    const rx = c.pos.x - self.pos.x;
    const ry = c.pos.y - self.pos.y;
    const d = Math.max(1, Math.hypot(rx, ry));
    if (-((c.vel.x - self.vel.x) * rx + (c.vel.y - self.vel.y) * ry) / d < 20) continue;
    n++;
    gx += c.pos.x;
    gy += c.pos.y;
    dmin = Math.min(dmin, d);
    if (state.salvoSeen[c.id] === undefined) {
      state.salvoSeen[c.id] = time;
      state.salvoPts.push({ x: c.pos.x - c.vel.x * 2.5, y: c.pos.y - c.vel.y * 2.5, at: time });
    }
  }
  // Round 7a: what is coming at it, for the shield wall (two or more within 500 m, or one within 250 m).
  if (n > 0) state.inbound = { n, x: gx / n, y: gy / n, d: dmin, at: time };
  // A salvo from a launcher it cannot see (one in plain sight is fought where it is).
  if (n >= 3 && !(e && e.own)) state.salvoAt = time;
  // (Round 7b: an enemy seen only through its scouts' radios is still hidden from it: hunted.)
  if (n < 3 || !huntOn || state.hunt || (e && e.own)) return;
  // A hunt that ended in the last 15 s is not begun again (the tank's shield and lasers take this salvo). After that a
  // salvo sends it hunting again (2026-11-20, Hive-rw: the chase after a hunt that found nothing was shot down by the
  // next salvos while the old rule kept it from hiding for 120 s).
  if (time - (state.failed.hunt ?? -1e9) < 15) return;
  if (state.phase !== 'fight' && state.phase !== 'land' && state.phase !== 'morph') return;
  // Where they came from: the first few seen of this salvo (the later ones were let go further along).
  const first = state.salvoPts.filter((q) => time - q.at < 2);
  let est = { x: first.reduce((a, q) => a + q.x, 0) / first.length, y: first.reduce((a, q) => a + q.y, 0) / first.length };
  // A base (seen sitting still, never off the ground) is still where it sat: the missiles' first points are only where
  // its radar first saw them. Not a flier that sat on the ground at the start (2026-11-20, Hive-rw: the hunt searched
  // its starting place and was shot down there).
  const b = state.base;
  // Close: Bastion's first salvos traced back to 0 to 17 m from where it sat; Hive-rw's (a flier that sat on the
  // ground at the start) to 134 m from there.
  if (b && !b.sure && Math.abs(est.x - b.x) < 80) {
    b.sure = true;
    say(`a base: the salvo came from where it sits on the ground (x ${Math.round(b.x)})`);
  }
  if (b && b.sure) est = { x: b.x, y: b.y };
  // An enemy seen in the last 15 s is not hunted on a salvo (2026-11-20, Hive-r: won at 338 s with this, lost at 142 s
  // without), but a base is (2026-11-21, Bastion-r: the hunt held back 10 s, the ride cost 137 parts and it lost).
  if (e && time - (state.foe?.own ?? -1e9) < 15 && !(b && b.sure)) return;
  // Off away from where the missiles are, unless the arena's edge is that way.
  let dir = Math.sign(self.pos.x - gx / n) || -1;
  if (Math.abs(self.pos.x + dir * 320) > xLimit()) dir = -dir;
  state.hunt = { at: time, est, fromX: self.pos.x, dir, evadeUntil: time + 8, sweep: Math.sign(est.x - self.pos.x) || 1, along: 1 };
  // Landing, it is still the form it lands from.
  const now = state.phase === 'land' ? state.targets[0] : state.form;
  // Flying, it sheds to the dart with its pods and flies off first (round 7a: the tank grew the hunter where it was and
  // the salvo caught it soft).
  const as = FORMS[now]?.air && state.flying ? 'dart' : 'hunter';
  // 2026-11-20 (Logan: shedding its armor the moment the missiles arrive is backwards): the tank, flying and grown,
  // rides the salvo out as it is, its shield toward the missiles, off low and away; it slims down for the hunt once
  // they are past (the next salvo at a place the launcher cannot see is about 45 s off).
  // Still growing, in the air, it grows on and rides it out the same (2026-11-20, Bastion-r: a salvo 0.2 s into the
  // dart's turning into the tank stripped it back to the dart).
  if (now === 'tank' && (state.phase === 'fight' || state.phase === 'morph') && state.flying) {
    state.hunt.ride = true;
    // Its pods grow and light at once, on the ride: hidden from the first seconds (2026-11-20, Hive-rw: grown once the
    // ride was over, the tank never brought the Hive down in 600 s; grown on the ride, it won at 466 to 540 s on three
    // param nudges). Mirage's salvo then goes on longer (a 13 s ride, a win at 300 s, not 69 s): still a win.
    // Not against a base (2026-11-21, Bastion-r: its pods hid the tank, so the ride ended in 6 s and the hunter grew
    // into the next salvo and died at 81 s; the hunter shells a base from out of its reach after the ride anyway).
    state.hunt.tank = tankHunt === 1 && !(b && b.sure);
    state.hunt.evadeUntil = Infinity;
    setPlan('hunt', `a salvo of ${n} from an enemy it cannot see (from about x ${Math.round(est.x)}, ${Math.round(est.y - groundY())} m up): rides it out in the tank, shield up, then hunts`);
    return;
  }
  setPlan('hunt', `a salvo of ${n} from an enemy it cannot see (from about x ${Math.round(est.x)}, ${Math.round(est.y - groundY())} m up): it hides in its own jammer's bubble and hunts`);
  goPhase('morph', as, 'hunting');
  setTargets(as === 'dart' ? ['dart', 'pods'] : ['hunter'], []);
}

/** While it hunts, a jammer pod lit every `podEvery` s: no sensor further than 150 m sees it (nor does its own). */
function cloak() {
  if (!state.hunt && !state.targets.includes('veil')) return;
  // The pod jamming now was shot off: the next one at once (a gap of seconds and the hull's radars have it again).
  const live = liveParts();
  if (time >= (state.podAt ?? 0) || (state.pod !== undefined && !live.has(state.pod))) {
    for (const p of live.values()) {
      if (p.type !== 'jammer' || state.lit.has(p.id)) continue;
      set(p.id, 'ignite', 1);
      state.lit.add(p.id);
      state.pod = p.id;
      state.podAt = time + podEvery;
      // Round 7b: a radio in a jam neither sends nor hears. With a scout let go in the last 150 s (it may be alive),
      // every `listen` s the next pod waits till this one is spent and 0.6 s more: a moment to hear what they see.
      if (state.radioOn && time - (state.listenAt ?? -99) > listen) {
        state.podAt = time + 5.6;
        state.listenAt = time + 5;
      }
      return;
    }
  }
}

/**
 * A hull over it: a laser's sight (not a sensor: it sees through a jammer's bubble) pointing up that shows an enemy
 * that is not a missile. Kept as the point the sight ends on.
 */
function hullCheck() {
  for (const p of liveParts().values()) {
    if (p.type !== 'laser') continue;
    const o = p.out;
    // A hull is high over it: something close is a missile or a wreck of one.
    if (o.sightSide !== 3 || !(o.sight < 290) || o.sight < 60 || Math.sin(o.aim) < 0.6) continue;
    const c = contacts.find((k) => k.id === o.sightId);
    if (c && c.mass < 30) continue;
    state.hull = { x: p.pos.x + Math.cos(o.aim) * o.sight, y: p.pos.y + Math.sin(o.aim) * o.sight, at: time };
    if (state.hunt) state.hunt.hullSeen = true;
    // A hull in the air: what it took for a base was a flier sitting at the start.
    if (state.base) say(`a hull in the air: the base at x ${Math.round(state.base.x)} was not one`);
    state.base = undefined;
    state.noBase = true;
    if (time - (state.hullSaid ?? -99) > 15) {
      say(`a hull over it: ${Math.round(o.sight)} m up at x ${Math.round(state.hull.x)} (t=${time.toFixed(0)})`);
      state.hullSaid = time;
    }
    return;
  }
}

/**
 * The hunter's flight. First off away from the salvo, low, for 8 s: in its bubble the missiles fly on to where it was
 * when they lost it, and see it again only within 150 m. Then low (`huntLow`, out of reach of a hull's radars 200 m up)
 * in legs either way of where the salvo came from, its lasers pointing up, until one's sight shows a hull. Under the
 * hull it climbs to `huntGap` under it and runs along it, back when it runs out over its head, until its radar sees the
 * core; then it holds `huntGap` under the core (Mirage lets nothing go at a light robot under its deck) and its
 * cannons fire up through it.
 */
function huntSteer(e) {
  const h = state.hunt;
  const me = self.pos;
  const gy = groundY();
  const lim = xLimit();
  // Hunting in the tank, it flies as the tank can (2026-11-20).
  const tk = state.form === 'tank';
  const go = (tx, ty, v, l, hurry) => fly(tx, ty, tk ? Math.min(v, FORMS.tank.vmax) : v, tk ? Math.min(l, FORMS.tank.lean) : l, hurry);
  // Riding the salvo out in the tank: off away from it, low, as fast as the tank goes (its shield turns to them).
  if (h.ride) return go(clamp(h.fromX + h.dir * 400, -lim, lim), gy + 30, FORMS.tank.vmax, FORMS.tank.lean, true);
  // Off, low and flat out: the missiles are 6 s out, and it must be 150 m from where they go by then.
  if (time < h.evadeUntil && !(e && e.own)) return go(clamp(h.fromX + h.dir * 400, -lim, lim), gy + 20, 60, 0.75, true);
  // A base (seen sitting still on the ground, never off it): shelled from out of its turrets' reach.
  if (e && state.base && state.base.sure && e.id === state.base.id) return siegeSteer(h, state.base);
  // Round 7b: a place its scouts' radios gave is heard only in the gaps of its cloak: kept twice as long.
  if (e && time - e.at < (state.radioOn ? 12 : 6)) {
    if (h.bow === undefined) {
      // Which way its deck runs from its core: toward where the hull was seen, else where it came from.
      h.bow = state.hull && time - state.hull.at < 10 ? Math.sign(state.hull.x - e.x) || 1 : Math.sign(me.x - e.x) || 1;
      say(`found it: its core ${Math.round(Math.hypot(e.x - me.x, e.y - me.y))} m off, ${Math.round(e.y - me.y)} m up: under it, cannons up (t=${time.toFixed(0)})`);
    }
    // On the ground and never seen flying since the hunt began: a ground fort, not a flier brought down. Over it is in
    // reach of every gun it has: it keeps out of a laser's reach (300 m) and low.
    if (e.y - gy < 40 && !((state.flewAt ?? -1) > h.at)) {
      if (!h.fort) say(`found it on the ground (t=${time.toFixed(0)}): a ground fort, not a flier brought down; it keeps off it`);
      // Only while it is in sight: parked 400 m off it for good, the tank was a sitting target for its salvos (Bastion-r,
      // 45 explosions every 10 s, lost at 507 s); moving on along its legs it took far fewer and drew.
      h.fort = true;
      const off = Math.sign(me.x - e.x) || 1;
      return go(e.x + off * 320, gy + 30, 45, 0.35);
    }
    // Down on the ground (its lift shot away, or cut off its hull): over it and a little off, for the belly gun.
    if (e.y - gy < 40) {
      const side = Math.sign(me.x - e.x) || h.bow;
      return go(e.x + side * 30, e.y + 70, 30, 0.25);
    }
    // A steady place to shoot from (leaning 0.45 it swung 24 degrees either way and its first bolt missed the core),
    // 45 m in under the deck from the core: fallen behind its stern it was no longer under the deck and had a salvo.
    return go(e.x + e.vx + h.bow * 45, Math.max(gy + 30, e.y - huntGap), 45, 0.35);
  }
  const hull = state.hull;
  if (hull && time - hull.at < 3) {
    if (time - hull.at > 0.4 && !(h.flipAt > hull.at)) {
      h.along = -h.along;
      h.flipAt = time;
    }
    // Up first, then along (2026-11-20, Hive-rw: climbing and running along at once it found the hull right under the
    // core, was past the core before it was high enough for its radar to see it, and came up by the wing's radars).
    const hy = Math.max(gy + 30, hull.y - huntGap - 5);
    const rising = me.y < hy - 20;
    return go(rising ? me.x + h.along * 5 : me.x + h.along * 40, hy, 25, 0.3);
  }
  // Legs either way of where the hull was last, else of where the salvo came from.
  const c = hull && time - hull.at < 60 ? hull.x : h.est.x;
  // Each pass out and back with nothing found goes 250 m wider, out to the arena's edges (2026-11-20, Hive-rw: an
  // enemy that loses sight of it goes elsewhere, here to the arena's middle, and legs 250 m either side of where the
  // salvo came from passed 280 m from it for 450 s).
  if (h.legC !== c) {
    h.legC = c;
    h.legN = 0;
  }
  if (h.legX === undefined || Math.abs(me.x - h.legX) < 30) {
    h.legX = h.legX === undefined ? c : clamp(c + h.sweep * 250 * (1 + Math.floor(h.legN / 2)), -lim, lim);
    if (h.legX !== c) {
      h.sweep = -h.sweep;
      h.legN++;
    }
    if (time - (h.legSaid ?? -99) > 10) {
      say(`hunting: low, toward x ${Math.round(h.legX)} (t=${time.toFixed(0)})`);
      h.legSaid = time;
    }
  }
  return go(h.legX, gy + huntLow, 45, 0.4);
}

/**
 * The siege (2026-11-20, Bastion-r: 40 t of armor that never moves, its core 20 plates deep, a dart from each of
 * twenty bays every 4 s at whatever its radars see, and laser turrets that reach 300 m). Close in, the tank lost 228
 * parts in 20 s over it and died in two minutes having taken 13 of its 2268; the wall cost 4500 juice to land and grow
 * and saw nothing from 200 m. So the hunter keeps `siegeOff` m to the side and `siegeUp` m over it, out of its
 * turrets' reach and inside its own jammer's bubble, and its belly gun's bolts (1500 each, through six plates; they fly
 * 600 m) dig toward the core from over its roof, every bolt down about the same line.
 */
function siegeSteer(h, b) {
  const me = self.pos;
  const lim = xLimit();
  let side = h.siegeSide ?? (Math.sign(me.x - b.x) || 1);
  if (Math.abs(b.x + side * siegeOff) > lim - 40) side = -side;
  // Found by its darts where it shells from (hurt fast there, not on the way): the other side.
  const ty = Math.min(b.y + siegeUp, arena ? arena.y - 60 : 1e9);
  const there = Math.hypot(me.x - (b.x + side * siegeOff), me.y - ty) < 60;
  h.thereAt = there ? (h.thereAt ?? time) : undefined;
  if (there && time - h.thereAt > 10 && state.F && state.F.hurt20 > 60 && time - (h.sideAt ?? -99) > 30 && Math.abs(b.x - side * siegeOff) < lim - 40) {
    side = -side;
    h.sideAt = time;
    say(`shelled where it shells from (${Math.round(state.F.hurt20)} parts' worth in 20 s): to its other side`);
  }
  h.siegeSide = side;
  h.siegeAt = time;
  const tx = b.x + side * siegeOff;
  if (time - (h.siegeSaid ?? -99) > 30) {
    say(`shelling the base at x ${Math.round(b.x)} from ${Math.round(Math.hypot(tx - b.x, ty - b.y))} m, its ${side > 0 ? 'right' : 'left'} (t=${time.toFixed(0)}, ${state.bolts} bolts so far)`);
    h.siegeSaid = time;
  }
  return fly(tx, ty, 45, 0.3);
}

function pilot(e) {
  const air = FORMS[state.form]?.air === true;
  let flying = false;
  if (state.phase === 'fight' && air && (state.flying || liftRatio() > 1.15)) flying = true;
  if (state.phase === 'morph' && state.flying && air) flying = true;
  if (state.phase === 'morph' && !state.flying && air && liftRatio() > 1.5 && state.p && state.p.want.length < Math.max(5, 0.05 * state.p.total)) flying = true;
  if (state.phase === 'crack' && state.cut && lifted()) flying = true;
  // A landing that drags on (shoved about, or hanging over the enemy) ends in a drop from low down: a frame keel
  // takes a fall of about 25 m.
  // Once down it stays down: bouncing on its keel it read as landed and not, and lifted off and set down a dozen times
  // in half a second (2026-11-18).
  if (state.phase === 'land') flying = state.flying ? !landed() && !(time - state.since > 20 && clearance() < 20) : clearance() > 4;
  // Out of energy it lands, and waits for a fifth of its store before it lifts again.
  const share = self.energy.capacity > 0 ? self.energy.stored / self.energy.capacity : 1;
  if (share < 0.02) state.drained = true;
  else if (share > 0.05) state.drained = false;
  if (state.drained && state.phase !== 'land') flying = false;
  // Never off the ground with the enemy over it or coming over: it waits where it is, guns up, till the sky is clear.
  // (Not only right on the ground: a brick rolled onto its roof holds its new dart 16 m up.)
  // Once up, the steering keeps it out from under (steer).
  // Not for an enemy sitting still on the ground beside it (round 7b, Palisade-rw: the tank grew again on the ground 29 m
  // from the keep's 33 part stub, read it as over it, and sat there 470 s with its roof guns unable to bear on it).
  // Round 7b: hunting, an enemy down on the ground is not over it, whatever its box says (a hull's stern block, cut off
  // and fallen with its core, sat 66 m beside a hunter that held on the ground for 130 s, its cannons unable to reach
  // level and its belly gun pointing into the ground).
  const downed = state.hunt && e && e.y - groundY() < 40;
  const sits = state.F && state.F.grounded >= 3 && e && e.y - groundY() < 25;
  if (flying && !state.flying && !downed && overhead(e, 60, 4) && !sits) {
    flying = false;
    state.heldAt ??= time;
    if (time - (state.holdSaid ?? -99) > 10) {
      say(`holding on the ground: the enemy is over it (${Math.round(Math.abs(e.x - self.pos.x))} m off, ${Math.round(e.y - self.pos.y)} m up)`);
      state.holdSaid = time;
    }
  }
  // Shoved along the ground (a rammer, or a runaway wreck whose boosters kept their last push): while it still has the
  // lift, it hops up out of the way and sets down again gently.
  if (!flying && clearance() < 3 && Math.abs(self.vel.x) > 8 && state.phase !== 'open' && state.phase !== 'crack') {
    state.shovedSince ??= time;
    if (time - state.shovedSince > 2 && liftRatio() > 1.2 && !state.drained && !overhead(e, 20, 2) && state.hopUntil === undefined) {
      state.hopUntil = time + 5;
      say(`shoved along the ground at ${Math.round(Math.abs(self.vel.x))} m/s: hops clear`);
    }
  } else if (Math.abs(self.vel.x) < 4) state.shovedSince = undefined;
  if (time < (state.hopUntil ?? -1) || (state.hopUntil !== undefined && state.flying && clearance() > 2)) flying = true;
  else state.hopUntil = undefined;
  if (flying && !state.flying) state.liftAt = time;
  if (flying || state.phase !== 'fight') state.heldAt = undefined;
  if (flying !== state.flying) say(flying ? 'lifting off' : 'down');
  state.flying = flying;
  if (!flying) return idle();
  steer(e);
}

// --- the cannons: every cannon turret it has, aimed at the enemy's core

/** Its cannon turrets now: a cannon tagged `<name>.cannon` on a rotator tagged `<name>.rot`. */
function turrets() {
  if (state.tiN === parts.length && frame - state.tiAt < 60) return state.ti;
  const by = {};
  for (const p of parts) {
    if (state.info[p.id] === undefined) continue;
    for (const t of p.tags) {
      const m = /^(.*)\.(rot|cannon)$/.exec(t);
      if (m) (by[m[1]] ??= {})[m[2]] = p;
    }
  }
  state.ti = Object.keys(by).filter((k) => by[k].cannon && by[k].rot).map((k) => ({ name: k, cannon: by[k].cannon, rot: by[k].rot }));
  state.tiN = parts.length;
  state.tiAt = frame;
  return state.ti;
}

/**
 * Each cannon swings to where the enemy's core will be when the bolt gets there (lead and drop), charges while the
 * enemy is in reach, and once full lets go when it is on that point and its sight shows nothing of its own first; a
 * charge held too long goes at the enemy anyway, if nothing of its own is in the way. Two bolts down one line reach
 * a core under 2000 health of armor, and a robot that hangs still over it gets the second down the first one's hole.
 */
function cannons(e) {
  const list = turrets();
  const cap = self.energy.capacity;
  // Hunting, the cannons are what ends it: they charge on what the lasers leave (they stop at a tenth of the store).
  // Shelling a base it hangs in the air for minutes: its lift comes first, so the guns charge only on what is over 40%
  // of the store (2026-11-20, Bastion-r: three guns charging on a 2000 floor emptied it, and the hunter sank to the
  // ground and was worn down there). The tank hunting keeps the flier's floor (2026-11-20, Hive-rw: its cannons charged
  // it down to 2000 under a shield roof 106 m up, it ran dry, fell and lost its core).
  // Round 7b: with the gun arm out, its beams have first call on the store: a cannon starts a charge only well over the
  // lasers' line (they burn again over 12%). On Logan's replay the store sat at 10% for 80 s, the cannons charging on
  // every joule over 9.7% and the arm's lasers never let burn.
  const armOut = state.armJ !== undefined && (state.targets.includes('armL') || state.targets.includes('armR'));
  const siege = !!(state.hunt && e && e.still);
  const enough = cap <= 0 || self.energy.stored > (siege ? 0.4 * cap : state.hunt && state.form !== 'tank' ? 2000 : 6000 + (armOut ? 0.14 : 0.08) * cap);
  // Round 5 (Logan's screenshot: the far side's cannons swung across the pyramid and jammed on the step above, charged
  // and never firing): each cannon left or right of the core swings only across its own side and up (`arc` out from
  // straight up, a little past up the other way), the one over the core either way. With the enemy outside its arc it
  // parks pointing up and outward, and does not charge.
  const upAng = self.angle + Math.PI / 2 + (state.up === 180 ? Math.PI : 0);
  const ux = Math.cos(upAng);
  const uy = Math.sin(upAng);
  for (const t of list) {
    const c = t.cannon;
    const r = t.rot;
    const st = (state.can[t.name] ??= { full: -1 });
    const aim = c.out.aim ?? 0;
    const charged = c.out.charged ?? 0;
    const side = c.out.sightSide ?? 0;
    if (!e) {
      set(c.id, 'fire', charged > 0.02 && charged < 0.999 ? 1 : 0);
      set(r.id, 'turn', 0);
      continue;
    }
    const bx = c.pos.x + Math.cos(aim) * 3.5;
    const by = c.pos.y + Math.sin(aim) * 3.5;
    const tf = Math.hypot(e.x - bx, e.y - by) / 300;
    const tx = e.x + e.vx * tf - self.vel.x * tf;
    const ty = e.y + e.vy * tf - self.vel.y * tf + 0.5 * G * tf * tf;
    const d = Math.hypot(tx - bx, ty - by);
    // Its side: right of the core (as grown) is 1, left -1, over it 0. The hunter's cannons (round 6) have nothing of
    // the robot round them: they swing either way, and its belly gun points down (built turned half round).
    const down = (((state.info[r.id]?.rot ?? 0) - state.up + 360) % 360) === 180;
    const dxb = (r.pos.x - self.pos.x) * uy - (r.pos.y - self.pos.y) * ux;
    const sd = down || t.name.startsWith('hc') || Math.abs(dxb) < 1.5 ? 0 : Math.sign(dxb);
    const want = Math.atan2(ty - by, tx - bx);
    // Counterclockwise from straight up (from straight down for the belly gun): toward the left is positive.
    const base = upAng + (down ? Math.PI : 0);
    const rel = wrap(want - base);
    const lo = sd < 0 ? -0.15 : -arc;
    const hi = sd > 0 ? 0.15 : arc;
    const inArc = rel >= lo && rel <= hi;
    const goal = inArc ? want : base - sd * 0.5;
    const err = wrap(goal - aim);
    if (t.name.startsWith('hc')) {
      // The hunter's cannons shoot from a robot that rocks as it holds its place: the turn follows the aim point's
      // own swing and takes out the robot's spin, as the lasers do (turning on the error alone it lagged 0.02 to 0.05
      // rad, 2 to 5 m at 100 m, and both bolts missed the core). A heavy rotator turns 1 rad/s at most.
      const moving = st.goal === undefined ? 0 : wrap(goal - st.goal) / dt;
      st.goal = goal;
      set(r.id, 'turn', clamp(moving - self.angVel + 6 * err, -1, 1));
    } else set(r.id, 'turn', clamp(err * 4, -1, 1));
    if (!inArc) st.outAt ??= time;
    else st.outAt = undefined;
    // In reach, or seen near lately (a jammer hides it until it is within 150 m): a charge takes 6 s, so it starts early.
    // A base that never moves is hit from as far as a bolt flies (600 m in its 2 s): the siege shells it from 370 m.
    const reach = (d < 330 || (e.still === true && d < 560)) && inArc;
    const near = inArc && (reach || (time - e.at < 20 && d < 650) || (!e.seen && time - e.at < 10));
    let fire = 0;
    if (charged >= 0.999) {
      if (st.full < 0) st.full = time;
      const ours = side === 1 || side === 2;
      const onIt = Math.abs(err) < Math.max(0.006, 0.8 / Math.max(d, 1));
      const letGo = !ours && ((onIt && reach) || time - st.full > 3.3);
      fire = letGo ? 0 : 1;
      if (letGo) {
        state.bolts++;
        st.shots = (st.shots ?? 0) + 1;
      }
      if (ours && reach) st.blocked = (st.blocked ?? 0) + dt;
    } else {
      st.full = -1;
      // Once started it holds on to the end: let go early, it drains and cannot start again until empty. Out of its arc
      // for 2 s, it lets the charge drain back into the batteries.
      fire = (charged > 0.02 && !(st.outAt !== undefined && time - st.outAt > 2)) || (near && enough) ? 1 : 0;
    }
    set(c.id, 'fire', fire);
    if (verbose > 1 && frame % 120 === 7) say(`${t.name}: charged ${charged.toFixed(2)} err ${err.toFixed(2)} d ${Math.round(d)} sight ${side} fire ${fire} tilt ${Math.round((self.angle * 180) / Math.PI)} e (${Math.round(e.x)},${Math.round(e.y)}) seen ${e.seen}`);
  }
}

/**
 * Shoved along the ground for a while: the piece doing it, as a target for the cannons, aimed at the nearest of its
 * thrusters that push the way it is being shoved. A wreck that broke off a robot keeps its last push (round 2: an 830
 * part piece of Anvil-r drove a half grown fortress 40 km to the end of the world with nobody steering it).
 */
function shover() {
  if (state.flying || state.shovedSince === undefined || time - state.shovedSince < 2) {
    state.shover = undefined;
    return null;
  }
  const dir = Math.sign(self.vel.x);
  let best = null;
  for (const c of contacts) {
    if (c.side === 'friend' || c.mass < 100) continue;
    const d = Math.hypot(c.pos.x - self.pos.x, c.pos.y - self.pos.y);
    if (d > 150 || Math.abs(c.vel.x - self.vel.x) > 6) continue;
    // The heaviest piece moving along with it: scraps it shoves ahead of itself move with it too.
    if (!best || c.mass > best.c.mass) best = { c, d };
  }
  if (!best) return null;
  const c = best.c;
  if (!state.shover || state.shover.id !== c.id || frame % 30 === 13) {
    const list = scan(c.id, { has: 'throttle', acts: true, near: { x: self.pos.x, y: self.pos.y }, most: 40 });
    const pushers = (list ?? []).filter((p) => Math.cos(p.acts) * dir > 0.5);
    const p = pushers[0] ?? (list ?? [])[0];
    state.shover = { id: c.id, dx: p ? p.pos.x - c.pos.x : 0, dy: p ? p.pos.y - c.pos.y : 0 };
    if (time - (state.shoverSaid ?? -99) > 15) {
      say(`shoved along by ${c.side === 'enemy' ? 'the enemy' : 'a wreck'} (${Math.round(c.mass)} kg): cannons on its thrusters`);
      state.shoverSaid = time;
    }
  }
  // Its thruster moves with it: kept as an offset from the piece.
  const s0 = state.shover;
  return { id: c.id, x: c.pos.x + s0.dx, y: c.pos.y + s0.dy, vx: c.vel.x, vy: c.vel.y, at: time, seen: true };
}

/**
 * Round 7b: the enemy's tall part (`foeBox`: its topmost part well to one side of its core) reaches over this robot's
 * keel and stands near its side, or is coming: a target for the cannons, the part of it nearest a point `poleCut` m
 * under the keel. One bolt takes everything its width touches until its damage is spent, so it cuts a pole of frames
 * across and the pole above falls away. (Juggernaut has a 3 m pole 250 m tall at one end and drives it into a flier:
 * a flier at its side could never get round it and was shoved out of the arena.) Only a cannon that can swing to it
 * charges (the belly gun, mostly), which leaves more of the store to the lasers, and they burn the parts nearest them:
 * the pole too. Null with no such part.
 */
function poleTarget(e) {
  const box = state.foeBox;
  if (!e || !e.seen || !state.flying || !box || box.id !== e.id || box.tallDx === undefined || Math.abs(box.tallDx) < 20) {
    state.pole = undefined;
    return null;
  }
  const me = self.pos;
  const keel = groundY() + clearance();
  const px = e.x + box.tallDx;
  const dx = px - me.x;
  // Near its side, or coming at it within 4 s.
  const relV = e.vx - self.vel.x;
  const room = myHalfW() + 30;
  const coming = Math.abs(dx) < room || (Math.abs(dx) < room + 200 && dx * relV < 0 && Math.abs(dx) - room < 4 * Math.abs(relV));
  // Only a part that stands far over the rest of it and reaches near the ceiling (or 150 m over its core with no
  // arena): what it can drive into a flier that cannot go over it.
  const tall = e.y + box.top > (arena ? arena.y - 70 : e.y + 150);
  if (!coming || !tall || e.y + box.top < keel - 10) {
    state.pole = undefined;
    return null;
  }
  const P = state.pole;
  if (!P || P.id !== e.id || (frame % 30 === 12 && time - P.at > 0.4)) {
    const want = { x: px, y: keel - poleCut };
    const l = scan(e.id, { near: want, most: 1 });
    // Null: the 4 scans of this tick were spent. The old reading holds till the next beat.
    if (l === null) {
      if (P && !P.none && P.id === e.id) return { id: e.id, x: e.x + P.dx, y: e.y + P.dy, vx: e.vx, vy: e.vy, at: time, seen: true, pole: true };
      state.pole = { id: e.id, at: time - 1, none: true };
      return null;
    }
    const q = l[0];
    // Nothing of it near that point: the pole is cut there already (what is left is lower down, or not there).
    if (!q || Math.hypot(q.pos.x - want.x, q.pos.y - want.y) > 12) {
      state.pole = { id: e.id, at: time, none: true };
      return null;
    }
    state.pole = { id: e.id, at: time, dx: q.pos.x - e.x, dy: q.pos.y - e.y };
    if (time - (state.poleSaid ?? -99) > 15) {
      say(`its tall part (${Math.round(e.y + box.top - groundY())} m) is ${Math.abs(dx) < room ? 'at' : 'coming at'} its side: cannons on it ${poleCut} m under the keel`);
      state.poleSaid = time;
    }
  }
  const s0 = state.pole;
  if (s0.none) return null;
  return { id: e.id, x: e.x + s0.dx, y: e.y + s0.dy, vx: e.vx, vy: e.vy, at: time, seen: true, pole: true };
}

// --- the bastion's anchors

/**
 * Round 5: the bastion's grapples (tag `anchor`) hang from its base pointing down. Down on the ground they hook it,
 * each a rope of a meter or so that holds the base where it stands (a rope pulls up to 30 kN); one whose rope went
 * (shot off and made again) casts again. Off the ground, or with a sale coming, they let go.
 */
function anchors() {
  if (frame % 2 !== 0) return;
  if (state.anchorsN !== parts.length) {
    state.anchorsN = parts.length;
    state.anchorList = [];
    for (const p of liveParts().values()) if (p.tags.includes('anchor')) state.anchorList.push(p);
  }
  const list = state.anchorList;
  if (list.length === 0) return;
  const hold = state.form === 'bastion' && !state.flying && clearance() < 1.5 && (state.phase === 'fight' || state.phase === 'morph');
  let hooked = 0;
  for (const p of list) {
    const on = (get(p.id, 'hooked') ?? 0) > 0.5;
    if (on) hooked++;
    set(p.id, 'release', hold ? 0 : 1);
    // A hook flies once per press: fire on every other look, so each press is a new one.
    set(p.id, 'fire', hold && !on && frame % 4 === 0 ? 1 : 0);
  }
  // Said once all are hooked in the fight, and when ropes are lost.
  const said = state.hookSaid;
  if (hold && state.phase === 'fight' && hooked !== said && (hooked === list.length || (said !== undefined && hooked < said && time - (state.hookSaidT ?? -99) > 10))) {
    say(`anchored: ${hooked} of ${list.length} grapples hooked in the ground (t=${time.toFixed(0)})`);
    state.hookSaid = hooked;
    state.hookSaidT = time;
  }
  state.hooked = hooked;
}

// --- the carrier's bays

function bays(e) {
  // One missile every 1.5 s at most, from the bay furthest from the last one, always over the top (`arc` 1): they
  // leave straight up, clear of the deck, and spread out in the climb instead of crossing in front of the hull.
  const tagsList = ['mba', 'mbb', 'mbc', 'mbd', 'mbe'];
  const d = e ? Math.hypot(e.x - self.pos.x, e.y - self.pos.y) : 1e9;
  const can = e && e.seen && time - (state.lastShot ?? -9) > 1.5 && d < 900 && d > 120 && Math.abs(tilt()) < 0.25;
  let pick = null;
  if (can) {
    let best = -1;
    for (let i = 0; i < tagsList.length; i++) {
      if (!((get(tagsList[i], 'ready') ?? 0) > 0)) continue;
      const far = state.lastBay === undefined ? i : Math.abs(i - state.lastBay);
      if (far > best) {
        best = far;
        pick = i;
      }
    }
  }
  for (let i = 0; i < tagsList.length; i++) {
    const t = tagsList[i];
    if (get(t, 'ready') === undefined) continue;
    const go = i === pick;
    if (go) {
      send(t + get(t, 'built'), { x: e.x, y: e.y, vx: e.vx, vy: e.vy, id: e.id, arc: 1 });
      state.lastShot = time;
      state.lastBay = i;
      state.shots++;
    }
    set(t, 'release', go ? 1 : 0);
  }
}

/**
 * Out of the carrier form, a bay left holding a missile lets it go (at the enemy if it is seen, else it flies off on
 * its own and its fuse ends it), so the bay can be sold. Round 1: a held copy, core and all, rode along on whatever the
 * robot had become for the rest of the fight, and after the win it looked like a second core growing on it.
 */
function emptyBays(e) {
  for (const t of ['mba', 'mbb', 'mbc', 'mbd', 'mbe']) {
    const ready = get(t, 'ready');
    if (ready === undefined) continue;
    const go = ready > 0 && Math.abs(tilt()) < 0.4;
    if (go && e) send(t + get(t, 'built'), { x: e.x, y: e.y, vx: e.vx, vy: e.vy, id: e.id, arc: 1 });
    set(t, 'release', go ? 1 : 0);
  }
}

// --- the tick

function setup() {
  state.info = {};
  state.made = new Set();
  state.known = new Set();
  state.selling = new Set();
  state.gone = [];
  state.healQ = [];
  // When each part in use can next be healed (`busy` from the last own() that listed it, as a time): heal() refuses a
  // part in use within the last second.
  state.busyTo = {};
  state.makeQ = [];
  state.sellQ = [];
  state.quietAt = {};
  state.tops = {};
  state.been = {};
  state.changes = 0;
  state.sold = 0;
  state.making = 0;
  state.shots = 0;
  state.shellLost = 0;
  state.lostHere = 0;
  state.flying = false;
  state.up = 0;
  state.phase = 'open';
  state.form = 'dart';
  state.since = 0;
  state.targets = ['gunports', 'dart'];
  state.keep = [];
  state.shellSet = new Set();
  state.whys = {};
  state.can = {};
  state.bolts = 0;
  state.lossT = [];
  state.hp = {};
  state.hitAt = {};
  state.healed = 0;
  state.lz = false;
  state.gunSide = 0;
  state.ballast = new Set();
  state.lit = new Set();
  state.salvoSeen = {};
  state.salvoPts = [];
  state.lossLog = [];
  state.failed = {};
  state.adds = [];
  state.plans = 0;
  state.hurtAcc = 0;
  state.hpMax = {};
  state.skipFoe = {};
  state.slot = 0;
  state.slotAt = 0;
  state.slotsTried = 0;
  state.kidSeen = {};
  state.kidsLaunch = { scout: [], guard: [] };
  state.kidsMade = { scout: 0, guard: 0 };
  state.kidsOut = 0;
}

function tick() {
  if (state.core === undefined) {
    if (!learnOwn()) return;
    state.keep = state.shell;
    state.shellSet = new Set(state.shell);
    state.known = new Set(liveParts().keys());
    say(`brick: ${state.known.size} parts${state.flipped ? ', flipped' : ''}, the dart grows inside`);
    return;
  }
  let e = enemy();
  // Hunting a base it lost sight of: it is where it sat (see `read`).
  const b = state.base;
  if (!e && state.hunt && b && b.sure) e = { id: b.id, x: b.x, y: b.y, vx: 0, vy: 0, mass: b.mass, at: b.at, cx: b.x, cy: b.y, seen: false, still: true };
  foeSize(e);
  if (frame % 15 === 3) salvoWatch(e);
  if (state.hunt) {
    cloak();
    hullCheck();
  } else if (state.phase === 'fight') cloak();
  watchParts();
  guardHeart();
  guardAll();
  runJobs();
  if (frame % 60 === 42) decide(e);
  if (frame % 15 === 4) attachments(e);
  if (frame % 15 === 0) brain(e);
  if (frame % 15 === 7) gunSides(e);
  anchors();
  if (verbose > 1 && frame % 300 === 0) {
    const p = current();
    say(`${state.phase} ${state.form}: want ${p ? p.want.length : '?'} (${p ? p.want.slice(0, 3).map((w) => w.part + '@' + w.x + ',' + w.y).join(' ') : ''}) extra ${p ? p.extra.length : '?'} sellQ ${state.sellQ.length} makeQ ${state.makeQ.length} heal ${state.healQ.length} tank ${Math.round(tank() ?? 0)} refused ${JSON.stringify(state.whys)}`);
    state.whys = {};
  }
  pilot(e);
  if (trace > 0 && frame % Math.round(trace * 60) === 0) {
    const ex = e ? `e ${Math.round(e.x - self.pos.x)},${Math.round(e.y - self.pos.y)}${e.seen ? '' : ' unseen'}` : 'no enemy';
    log(`trace ${state.hunt ? 'hunting ' : ''}${state.phase} ${state.form} at ${Math.round(self.pos.x)},${Math.round(self.pos.y)} tilt ${Math.round((tilt() * 180) / Math.PI)} clear ${Math.round(clearance())} v ${Math.round(self.vel.x)},${Math.round(self.vel.y)} ${state.flying ? 'flying' : 'down'} parts ${liveParts().size} tank ${Math.round(tank() ?? 0)} energy ${Math.round((100 * self.energy.stored) / Math.max(1, self.energy.capacity))}% of ${Math.round(self.energy.capacity / 1000)} kJ ${ex}${state.flyT ? ` to ${state.flyT}` : ''}${(() => { const h = [0, 0, 0, 0, 0, 0]; let d = 0, n = 0; for (const p of liveParts().values()) if (p.type === 'laser') { h[p.out.sightSide ?? 0]++; if (p.out.sightSide === 0) { d += p.out.sight ?? 0; n++; } } let a = 0; for (const id of liveParts().keys()) if (ADDS[state.info[id]?.mod] !== undefined) a++; return ` sights ${h.join('/')} none-at ${n ? Math.round(d / n) : '-'} adds ${a}`; })()} slot ${SLOTS[state.slot]} aim ${Math.round(aim(10)[0] * 100)}%${state.armJ !== undefined ? ` arm ${Math.round(((liveParts().get(state.armJ)?.out.angle ?? 0) * 120))}/${Math.round(((state.armGoal ?? 0) * 180) / Math.PI)} deg on ${Math.round(laserAim(10, true)[0] * 100)}%` : ''} pay ${[30, 20].map((w) => { const q = pay(w); return `${Math.round(q.off)}/${Math.round(q.spent)}`; }).join(' ')} all ${Math.round(state.jNow ?? 0)} hurt ${Math.round(state.F?.hurt20 ?? 0)} foes ${contacts.filter((c) => c.side === 'enemy' && c.core).map((c) => `${Math.round(c.mass)}kg@${Math.round(c.pos.x - self.pos.x)},${Math.round(c.pos.y - self.pos.y)}`).join(' ')}${state.pole ? (state.pole.none ? ' pole cut' : ` pole at ${Math.round(state.pole.dx)},${Math.round(state.pole.dy)}`) : ''}`);
  }
  if (trace > 0 && frame % 1800 === 900) {
    const list = turrets().map((t) => `${t.name} ${state.can[t.name]?.shots ?? 0}/${Math.round(state.can[t.name]?.blocked ?? 0)}s`);
    if (list.length > 0) log(`cannons (shots/s blocked): ${list.join(' ')}`);
  }
  if (frame % 5 === 1) kids(e);
  if (state.form === 'carrier' && state.phase === 'fight') bays(e);
  else if (frame % 30 === 5) emptyBays(e);
  cannons(shover() ?? poleTarget(e) ?? e);
  armSwing(e);
}
