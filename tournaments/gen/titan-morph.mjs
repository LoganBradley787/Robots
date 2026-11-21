// titan-morph (Logan's design, 2026-11-15): a brick that sells itself from the inside out and grows fighting forms,
// then changes form through the fight. Run from anywhere: node tournaments/gen/titan-morph.mjs
// Writes blueprints/titan-morph.json. The scripts are written by hand: titan-morph.morph.js (the brain and the pilot),
// titan-morph.lasers.js and titan-morph.cannon.js (copies of Anvil-nano's turret scripts), and
// titan-morph.missile-up.guide.js (the fab drone's missile guide, for the carrier's bays). The children's
// scripts (round 7b) are copied from morph-scout.*.js and morph-guard.*.js: edit those.
//
// Every form is a module anchored on the core, so module(name, coreCell) puts it round the core wherever the core is
// in the grid. Rules every form keeps, so one form can be grown out of another on the ground:
// - the core is at (0, 0) and the heart round it is the same in every form (radar over the core, dense batteries
//   round it), so the heart is never rebuilt;
// - the bottom row is y -4 and is a keel of frames, so a form landed on the ground can be swapped for another without
//   anything having to go under the ground;
// - lift boosters (tag `lift`) hang under a body row, pushers (`pushr`, `pushl`) stand at the ends.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../blueprints');
const NAME = 'titan-morph';

const MASS = { radio: 1, jammer: 0.5, grapple: 1, core: 2, radar: 1, densebattery: 3, armorplate: 20, frame: 1, smallreactor: 20, heavygyro: 1.5, booster: 1.5, rotator: 1.5, laser: 4, heavyrotator: 6, cannon: 40, fabbay: 13 };
const JUICE = { radio: 1, jammer: 1, grapple: 1, core: 50, radar: 5, densebattery: 3, armorplate: 5, frame: 1, smallreactor: 30, heavygyro: 1.5, booster: 1.5, rotator: 1.5, laser: 20, heavyrotator: 6, cannon: 30, fabbay: 100 };

/** Tokens every form shares. */
const BASE = {
  C: { part: 'core' },
  O: { part: 'radar', tags: ['radar'] },
  Z: { part: 'densebattery' },
  A: { part: 'armorplate' },
  F: { part: 'frame' },
  k: { part: 'smallreactor' },
  Y: { part: 'heavygyro', tags: ['gyro'], auto: false },
  u: { part: 'booster', rot: 0, tags: ['lift'], auto: false },
  p: { part: 'booster', rot: 270, tags: ['pushr'], auto: false },
  q: { part: 'booster', rot: 90, tags: ['pushl'], auto: false },
};

/** A form being drawn: cells by "x,y", tokens and the legend they need. */
class Form {
  constructor(name) {
    this.name = name;
    this.cells = new Map();
    this.legend = { ...BASE };
  }
  put(x, y, token) {
    this.cells.set(`${x},${y}`, token);
  }
  get(x, y) {
    return this.cells.get(`${x},${y}`);
  }
  /** A row of tokens from x0 on, one per cell; '.' leaves a cell as it is. */
  row(x0, y, tokens) {
    tokens.trim().split(/\s+/).forEach((t, i) => {
      if (t !== '.') this.put(x0 + i, y, t);
    });
  }
  fill(x0, x1, y, token) {
    for (let x = x0; x <= x1; x++) this.put(x, y, token);
  }
  /**
   * The heart: radar over the core, dense batteries round it, a ring of armor round them. The same in every form.
   * (Round 7b: while its scouts may be out, the script swaps the battery under the core for a radio.)
   */
  heart() {
    this.row(-2, 2, 'A A A A A');
    this.row(-2, 1, 'A Z O Z A');
    this.row(-2, 0, 'A Z C Z A');
    this.row(-2, -1, 'A Z Z Z A');
    this.row(-2, -2, 'A A A A A');
  }
  /** A laser turret pointing up, its rotator at (x, y). */
  laser(x, y, id) {
    const r = `r${id}`;
    const z = `z${id}`;
    this.legend[r] = { part: 'rotator', rot: 0, tags: [`${this.tag}l${id}.rot`], auto: false };
    this.legend[z] = { part: 'laser', rot: 0, tags: [`${this.tag}l${id}.laser`] };
    this.put(x, y, r);
    this.put(x, y + 1, z);
    this.put(x, y + 2, '=');
  }
  /** A cannon turret pointing up, its heavy rotator at (x, y); the cannon takes x and x + 1, y + 1 to y + 4. */
  cannon(x, y, id) {
    const r = `R${id}`;
    const c = `c${id}`;
    this.legend[r] = { part: 'heavyrotator', rot: 0, tags: [`${this.tag}c${id}.rot`], auto: false };
    this.legend[c] = { part: 'cannon', rot: 0, tags: [`${this.tag}c${id}.cannon`] };
    this.put(x, y, r);
    this.put(x, y + 1, c);
    this.put(x + 1, y + 1, '=');
    for (let k = 2; k <= 4; k++) {
      this.put(x, y + k, '=');
      this.put(x + 1, y + k, '=');
    }
  }
  /** A fabricator bay making missile-up, its floor's middle at (x, y): walls x - 1 and x + 1 up to y + 5, hollow between. */
  bay(x, y, scope) {
    const b = `b${scope}`;
    this.legend[b] = { part: 'fabbay', rot: 0, tags: ['bay', scope], makes: 'missile-up' };
    this.put(x, y, b);
    this.put(x - 1, y, '=');
    this.put(x + 1, y, '=');
    for (let k = 1; k <= 5; k++) {
      this.put(x - 1, y + k, '=');
      this.put(x + 1, y + k, '=');
    }
  }
  bounds() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const k of this.cells.keys()) {
      const [x, y] = k.split(',').map(Number);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return { x0, x1, y0, y1 };
  }
  grid() {
    const { x0, x1, y0, y1 } = this.bounds();
    const rows = [];
    for (let y = y1; y >= y0; y--) {
      const row = [];
      for (let x = x0; x <= x1; x++) row.push(this.get(x, y) ?? '.');
      rows.push(row.join(' '));
    }
    return rows;
  }
  /** Only the legend entries the grid uses. */
  usedLegend() {
    const used = new Set(this.cells.values());
    return Object.fromEntries(Object.entries(this.legend).filter(([t]) => used.has(t)));
  }
  module() {
    return { grid: this.grid(), legend: this.usedLegend() };
  }
  /** Mass, juice, lift and parts, for the summary this prints. */
  stats() {
    let mass = 0, juice = 0, parts = 0, lift = 0, push = 0;
    for (const t of this.cells.values()) {
      if (t === '=') continue;
      const e = this.legend[t];
      if (!e) throw new Error(`${this.name}: no legend for ${t}`);
      mass += MASS[e.part];
      juice += JUICE[e.part];
      parts++;
      if (e.part === 'booster' && (e.tags ?? []).includes('lift')) lift += 400;
      if (e.part === 'booster' && (e.tags ?? []).includes('pushr')) push += 400;
    }
    return { parts, mass: Math.round(mass), juice: Math.round(juice), tw: +(lift / (mass * 9.81)).toFixed(2), sideG: +(push / (mass * 9.81)).toFixed(2) };
  }
}

/** The keel (frames along y -4) and a lift row at y -3 hanging under the body, with frame struts every `every` cells. */
function keelAndLift(f, x0, x1, every = 5) {
  f.fill(x0, x1, -4, 'F');
  for (let x = x0 + 1; x <= x1 - 1; x++) f.put(x, -3, (x - x0) % every === 0 ? 'F' : 'u');
  f.put(x0, -3, 'p');
  f.put(x1, -3, 'q');
}

// The dart: light and fast, two laser turrets on top, most of its juice left in the tank.
function dart(name = 'dart') {
  const f = new Form(name);
  f.tag = name === 'dart' ? 'd' : 'h';
  keelAndLift(f, -10, 10);
  f.row(-10, -2, 'p F k Z Y Z Z Z A A A A A Z Z Z Y Z k F q');
  f.row(-10, -1, 'p u u u u u F u . . . . . u F u u u u u q');
  f.row(-10, 0, 'p F k k k F Y F . . . . . F Y F k k k F q');
  f.heart();
  // The lasers stand a row up, on frames: its top is then as far over the core as its keel is under it, so lying on
  // its back it can grow itself again the other way up without a cell under the ground.
  f.put(-7, 1, 'F');
  f.put(7, 1, 'F');
  f.laser(-7, 2, 1);
  f.laser(7, 2, 2);
  return f;
}

// The hunter (round 6, 2026-11-19, against a launcher that hides in a jammer's bubble): the dart with two cannon turrets
// and four jammer pods on its top and one cannon under its keel, still under a ton (a launcher may let a lighter robot under its deck be). It hides
// in its own bubble, finds the hidden enemy, gets under its core and fires up through it: one bolt is 1500 damage.
function hunter() {
  const f = dart('hunter');
  f.legend.J = { part: 'jammer', tags: ['pod'], auto: false };
  // The heavy rotators stand on the gyros at x -4 and 4, nothing beside them (a part there would lock the turret).
  f.cannon(-4, 1, 1);
  f.cannon(4, 1, 2);
  for (let x = -1; x <= 2; x++) f.put(x, 3, 'J');
  // A belly gun: a cannon turret hanging under the keel, pointing down, for an enemy brought down to the ground (the
  // cannons on top reach only 60 degrees either way of straight up).
  f.legend.Rd = { part: 'heavyrotator', rot: 180, tags: ['hcd.rot'], auto: false };
  f.legend.cd = { part: 'cannon', rot: 180, tags: ['hcd.cannon'] };
  f.put(0, -5, 'Rd');
  f.put(0, -6, 'cd');
  f.put(-1, -6, '=');
  for (let k = 7; k <= 9; k++) {
    f.put(0, -k, '=');
    f.put(-1, -k, '=');
  }
  return f;
}

// The tank: a wide armored flier, two cannon turrets and two laser turrets on an armor roof.
function tank() {
  const f = new Form('tank');
  f.tag = 't';
  const W = 20;
  f.fill(-W, W, -4, 'F');
  // Walls of armor up both ends, an armor roof, and the pushers outside the walls.
  for (let y = -3; y <= 5; y++) {
    f.put(-W, y, 'A');
    f.put(W, y, 'A');
  }
  f.fill(-W, W, 5, 'A');
  for (let y = -3; y <= 2; y++) {
    f.put(-W - 1, y, 'p');
    f.put(W + 1, y, 'q');
  }
  // Inside: body rows with lift hanging under each.
  for (let x = -W + 1; x <= W - 1; x++) {
    f.put(x, 4, x % 4 === 0 ? 'k' : 'Z');
    f.put(x, 3, x % 6 === 0 ? 'F' : 'u');
    f.put(x, 2, x % 3 === 0 ? 'Y' : 'F');
    f.put(x, 1, x % 6 === 0 ? 'F' : 'u');
    f.put(x, 0, x % 3 === 0 ? 'k' : 'Z');
    f.put(x, -1, x % 6 === 0 ? 'F' : 'u');
    f.put(x, -2, x % 3 === 0 ? 'Y' : 'F');
    f.put(x, -3, x % 6 === 0 ? 'F' : 'u');
  }
  f.heart();
  f.cannon(-15, 6, 1);
  f.cannon(-1, 6, 3);
  f.cannon(14, 6, 2);
  f.laser(-8, 6, 1);
  f.laser(8, 6, 2);
  return f;
}

// The carrier: a flat deck with five fabricator bays standing on it, each making missile-up.
function carrier() {
  const f = new Form('carrier');
  f.tag = 'm';
  const W = 14;
  keelAndLift(f, -W, W);
  for (let x = -W + 1; x <= W - 1; x++) {
    f.put(x, -2, x % 3 === 0 ? 'Y' : x % 4 === 0 ? 'k' : 'Z');
    f.put(x, -1, x % 5 === 0 ? 'F' : 'u');
    f.put(x, 0, x % 4 === 0 ? 'k' : 'F');
    f.put(x, 1, x % 5 === 0 ? 'F' : 'u');
    f.put(x, 2, 'F');
  }
  for (let y = -2; y <= 2; y++) {
    f.put(-W, y, 'p');
    f.put(W, y, 'q');
  }
  f.heart();
  // The heart's top row is y 1: the deck over it carries the middle bay.
  f.put(0, 2, 'F');
  ['mba', 'mbb', 'mbc', 'mbd', 'mbe'].forEach((s, i) => f.bay(-10 + 5 * i, 3, s));
  return f;
}

// The fortress: a wide armored base on the ground and a stepped pyramid on it, a cannon turret on each step and one on
// the top, lasers on its ends. Each step is 5 cells in and 3 up from the one below, so a cannon looking out over its
// own side clears the step and the cannon in front of it even aimed level (round 2: on three flat tiers most cannons
// had another cannon in their line of fire). Against an enemy on one side, that side's four and the top one shoot.
// It rises in two tiers (round 2): `fortress1` is the base with its two lowest cannons and the lasers, and `fortress`
// is the whole. The first fights while the second grows on it.
function fortress(tier = 3) {
  const f = new Form(tier === 3 ? 'fortress' : `fortress${tier}`);
  f.tag = 'f';
  const W = 25;
  f.fill(-W, W, -4, 'F');
  // The base: armor on its ends and its top, frames inside with a battery every third cell and a reactor every
  // eighth (round 2: a base of solid batteries and reactors took two to three minutes to grow under fire).
  for (let y = -3; y <= 1; y++) {
    f.put(-W, y, 'A');
    f.put(W, y, 'A');
    for (let x = -W + 1; x <= W - 1; x++) f.put(x, y, (x + 3 * y) % 8 === 0 ? 'k' : (x + y) % 3 === 0 ? 'Z' : 'F');
  }
  // Its top is armor only where the steps leave it open, out at the ends.
  for (let x = -W; x <= W; x++) f.put(x, 2, x < -18 || x > 17 ? 'A' : 'F');
  f.heart();
  // The steps: band k is rows 3k to 3k + 2, from x 5k - 23 to 22 - 5k. Frames, armor on its top row.
  for (let k = 1; k <= (tier === 1 ? 0 : 4); k++) {
    const x0 = 5 * k - 23;
    const x1 = 22 - 5 * k;
    for (let y = 3 * k; y <= 3 * k + 2; y++) {
      for (let x = x0; x <= x1; x++) f.put(x, y, y === 3 * k + 2 ? 'A' : 'F');
    }
  }
  // Cannon k stands on step k's floor: left at x 5k - 22, right at 21 - 5k (a cannon is two cells wide).
  for (let k = 0; k <= (tier === 1 ? 0 : 3); k++) {
    f.cannon(5 * k - 22, 3 + 3 * k, 2 * k + 1);
    f.cannon(21 - 5 * k, 3 + 3 * k, 2 * k + 2);
  }
  if (tier === 3) f.cannon(-1, 15, 9);
  f.laser(-24, 3, 1);
  f.laser(24, 3, 2);
  // Round 3: the first tier keeps the dart's two lasers where they stand (on a frame, as on the dart), so digging in
  // under the enemy it fires all through the growing; the first step of the whole fortress covers their cells.
  if (tier === 1) {
    for (const x of [-7, 7]) {
      f.put(x, 1, 'F');
      f.laser(x, 2, x < 0 ? 3 : 4);
      // Nothing beside the rotator: a frame there would hold the turret to the base and lock it (as on the dart).
      f.cells.delete(`${x - 1},2`);
      f.cells.delete(`${x + 1},2`);
    }
  }
  return f;
}

// The bastion (round 5, 2026-11-18, Logan: "when faced with a giant opponent ... make a BIG ASS base that cant be
// rammed"): the fortress's stepped pyramid made big and solid. 81 cells wide, seven steps, every step 5 in and 3 up
// as on the fortress, so every cannon sees past the one in front. Armor inside and out (round 4's fortress was frames
// inside, 4 t, and Anvil bumped it along the ground for 90 s): the plates inside are tagged `ballast`, there for their
// weight, healed only with juice to spare. Reactors and batteries in the middle of the base feed the cannons.
// Grapples hang from the base pointing down, all along it, and hook the ground: anchors.
// Gun slots: one on each step on each side (`bcl0` to `bcl6`, `bcr0` to `bcr6`) and one on top (`bct`), drawn as
// cannon turrets. The script puts cannons on the even steps and laser turrets on the odd ones, both sides; with the
// enemy kept to one side, cannons on every step of that side and nothing on the other. No lasers on its ends: a
// cannon on the lowest step swings through them.
function bastion() {
  const f = new Form('bastion');
  f.tag = 'b';
  const W = 40;
  const K = 7;
  f.legend.B = { part: 'armorplate', tags: ['ballast'] };
  f.legend.G = { part: 'grapple', rot: 180, tags: ['anchor'], auto: false };
  // The keel, with a grapple every 6 cells (none under the heart: the heart's own keel stays frames).
  for (let x = -W; x <= W; x++) f.put(x, -4, Math.abs(x) > 4 && (x + W) % 6 === 3 ? 'G' : 'F');
  // The base: rows -3 to 2. Its skin (ends and top) armor; the middle (|x| <= 24) holds reactors and batteries as on
  // the fortress; the rest is ballast.
  for (let y = -3; y <= 2; y++) {
    for (let x = -W; x <= W; x++) {
      const skin = Math.abs(x) >= W - 1 || y === 2;
      let t = skin ? 'A' : 'B';
      if (!skin && Math.abs(x) <= 24) t = (x + 3 * y) % 8 === 0 ? 'k' : (x + y) % 3 === 0 ? 'Z' : 'B';
      f.put(x, y, t);
    }
  }
  f.heart();
  // The steps: band k is rows 3k to 3k + 2, from x 5k - (W - 2) to (W - 3) - 5k. Skin on its top row and its ends.
  for (let k = 1; k <= K; k++) {
    const x0 = 5 * k - (W - 2);
    const x1 = W - 3 - 5 * k;
    for (let y = 3 * k; y <= 3 * k + 2; y++) {
      for (let x = x0; x <= x1; x++) f.put(x, y, y === 3 * k + 2 || x <= x0 + 1 || x >= x1 - 1 ? 'A' : 'B');
    }
  }
  // Cannon k stands on step k's floor: left at x 5k - (W - 3), right at (W - 4) - 5k. The top one on the last step.
  for (let k = 0; k < K; k++) {
    f.cannon(5 * k - (W - 3), 3 + 3 * k, `l${k}`);
    f.cannon(W - 4 - 5 * k, 3 + 3 * k, `r${k}`);
  }
  f.cannon(-1, 3 + 3 * K, 't');
  return f;
}

// The wall (round 7a, 2026-11-19, Logan: "land and build a big bank of reactors under layers of heavy armor, plus a
// wall of 15 lasers that obliterates anything"): for an enemy whose armor is too thick to cut from the air. A base of
// reactors and batteries in an armor skin, and on it a tower nine cells wide, 31 tall: two plates of armor outside,
// reactors and batteries inside. Fifteen laser turrets stand out from each face of the tower, every other row, each
// pointing straight out (a rotator with nothing above or below it, so it is free to swing), so whichever side the enemy
// is on, fifteen beams reach it from a column 30 m tall: up to straight up and down to the ground.
function wall() {
  const f = new Form('wall');
  f.tag = 'w';
  const W = 14;
  f.fill(-W, W, -4, 'F');
  for (let y = -3; y <= 1; y++) {
    for (let x = -W; x <= W; x++) f.put(x, y, Math.abs(x) >= W - 1 ? 'A' : (x + y) % 2 === 0 ? 'k' : 'Z');
  }
  f.fill(-W, W, 2, 'A');
  f.heart();
  const T = 33;
  for (let y = 3; y <= T; y++) {
    for (let x = -4; x <= 4; x++) f.put(x, y, Math.abs(x) >= 3 || y >= T - 1 ? 'A' : (x + y) % 2 === 0 ? 'k' : 'Z');
  }
  for (let i = 0; i < 15; i++) {
    const y = 4 + 2 * i;
    for (const s of [-1, 1]) {
      const id = `${s < 0 ? 'l' : 'r'}${i}`;
      const rot = s < 0 ? 90 : 270;
      f.legend[`r${id}`] = { part: 'rotator', rot, tags: [`wl${id}.rot`], auto: false };
      f.legend[`z${id}`] = { part: 'laser', rot, tags: [`wl${id}.laser`] };
      f.put(5 * s, y, `r${id}`);
      f.put(6 * s, y, `z${id}`);
    }
  }
  return f;
}

// The cocoon: an armor box round the dart's cells, open at the bottom (the ground is its floor), held on by its
// lowest cells beside the dart's keel. The next form grows inside it; then its roof is sold and it cracks open.
function cocoon() {
  const f = new Form('cocoon');
  f.tag = 'k';
  const d = dart().bounds();
  for (let y = d.y0; y <= d.y1 + 3; y++) {
    for (const x of [d.x0 - 2, d.x0 - 1, d.x1 + 1, d.x1 + 2]) f.put(x, y, 'A');
  }
  for (const y of [d.y1 + 2, d.y1 + 3]) f.fill(d.x0 - 2, d.x1 + 2, y, 'A');
  return f;
}

// The brick: a core, batteries round it, an inner store of small reactors, an outer shell of heavy armor plates two
// thick. Inside is room for the dart (the first form), which sits on the floor with the core four rows up.
function brick() {
  const X = 14;
  const Y0 = -6;
  const Y1 = 20;
  const inner = [];
  const cells = new Map();
  for (let y = Y0; y <= Y1; y++) {
    for (let x = -X; x <= X; x++) {
      const shell = Math.abs(x) >= X - 1 || y <= Y0 + 1 || y >= Y1 - 1;
      if (shell) cells.set(`${x},${y}`, 'A');
      else if (x === 0 && y === 0) cells.set(`${x},${y}`, 'C');
      else if (Math.abs(x) <= 2 && Math.abs(y) <= 2) cells.set(`${x},${y}`, 'Z');
      else inner.push({ x, y, d: Math.hypot(x, y * 1.15) });
    }
  }
  inner.sort((a, b) => a.d - b.d || a.y - b.y || a.x - b.x);
  const REACTORS = 266;
  inner.forEach((c, i) => cells.set(`${c.x},${c.y}`, i < REACTORS ? 'k' : 'Z'));
  // The radar sits over the core in the brick too (it is the heart's). The battery right of the core is tagged `east`,
  // so the script can tell whether it was deployed flipped (tags do not flip).
  cells.set('0,1', 'O');
  cells.set('1,0', 'Ze');
  const grid = [];
  for (let y = Y1; y >= Y0; y--) {
    const row = [];
    for (let x = -X; x <= X; x++) row.push(cells.get(`${x},${y}`));
    grid.push(row.join(' '));
  }
  let juice = 0, mass = 0, parts = 0;
  const part = { A: 'armorplate', C: 'core', Z: 'densebattery', Ze: 'densebattery', k: 'smallreactor', O: 'radar' };
  for (const t of cells.values()) {
    juice += JUICE[part[t]];
    mass += MASS[part[t]];
    parts++;
  }
  return { grid, stats: { parts, juice: Math.round(juice), mass: Math.round(mass) } };
}

const forms = [dart(), hunter(), tank(), carrier(), fortress(1), fortress(), bastion(), wall(), cocoon()];

/**
 * Where a module without a core sits from the core: module() anchors such a module on its first part in reading order
 * (top row first, left to right), so the morph script is told that part's cell, as params `<name>X` and `<name>Y`.
 */
function anchorOf(f) {
  const { x0, x1, y0, y1 } = f.bounds();
  for (let y = y1; y >= y0; y--) for (let x = x0; x <= x1; x++) {
    const t = f.get(x, y);
    if (t !== undefined && t !== '=' && t !== '.') return { x, y };
  }
  return { x: 0, y: 0 };
}
const anchors = {};
for (const f of forms) {
  if ([...f.cells.values()].includes('C')) continue;
  const a = anchorOf(f);
  anchors[`${f.name}X`] = a.x;
  anchors[`${f.name}Y`] = a.y;
}
const b = brick();
const fab = JSON.parse(fs.readFileSync(path.join(out, 'fab-drone.json'), 'utf8'));
const missile = JSON.parse(JSON.stringify(fab.recipes['missile-up']));
for (const s of missile.scripts) {
  s.source.file = `${NAME}.missile-up.${s.id}.js`;
  // Round 2 (Logan: they flew up, hit each other and the carrier): straight on for 25 m before turning, arcs spread
  // further apart, and 30 m kept over any friendly robot near the line (the carrier is 29 wide).
  if (s.id === 'guide') Object.assign(s.params, { clearDist: 25, spread: 0.4, passBy: 30 });
}

// Round 7b: the children it makes in a fab bay grown for the moment: the scout and the guard. Their scripts are
// copied here from `morph-scout.*.js` and `morph-guard.*.js` (edit those).
function child(name) {
  const bp = JSON.parse(fs.readFileSync(path.join(out, `morph-${name}.json`), 'utf8'));
  for (const s of bp.scripts) {
    const file = `${NAME}.${name}.${s.id}.js`;
    fs.copyFileSync(path.join(out, s.source.file), path.join(out, file));
    s.source.file = file;
  }
  return bp;
}
const scout = child('scout');
const guard = child('guard');

const bp = {
  format: 1,
  name: NAME,
  kind: 'robot',
  grid: b.grid,
  legend: { k: BASE.k, O: BASE.O, Ze: { part: 'densebattery', tags: ['east'] } },
  autoControls: false,
  scripts: [
    { id: 'morph', params: anchors, source: { file: `${NAME}.morph.js` } },
    // Round 6: a missile is 20 kg or less (Mirage's ghosts are 13.8): aimed at its middle, and closing fast, first.
    { id: 'lasers', params: { light: 20 }, source: { file: `${NAME}.lasers.js` } },
  ],
  modules: Object.fromEntries(forms.map((f) => [f.name, f.module()])),
  recipes: { 'missile-up': missile, scout, guard },
};
fs.writeFileSync(path.join(out, `${NAME}.json`), `${JSON.stringify(bp, null, 1)}\n`);
console.log(`brick: ${b.stats.parts} parts, ${b.stats.juice} juice, ${b.stats.mass} kg`);
for (const f of forms) console.log(`${f.name}: ${JSON.stringify(f.stats())} bounds ${JSON.stringify(f.bounds())}`);
