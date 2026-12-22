import { isFace } from './faces';
import { MATERIAL_LIST } from '../terrain/materials';
import { GUN_OUTPUTS } from '../weapons/shells';
import { keyProblem } from '../control/keys';
import { cupFootprint, defaultSize } from './footprint';
import type { ChannelDef, ColliderSpec, ExplodeSpec, Face, FootprintCell, JointSpec, PartDef, ReactorSpec, SpriteSpec } from './types';

export class PartDefError extends Error {}

type Obj = Record<string, unknown>;

/** Small strict reader: every error names the file and the field path. Unknown keys are errors. */
class Reader {
  readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  fail(path: string, msg: string): never {
    throw new PartDefError(`${this.file}: ${path} ${msg}`);
  }

  obj(v: unknown, path: string, allowed: readonly string[]): Obj {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) this.fail(path || 'def', 'must be an object');
    const o = v as Obj;
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) this.fail(path ? `${path}.${k}` : k, `is not a known field (expected one of: ${allowed.join(', ')})`);
    }
    return o;
  }

  req(o: Obj, key: string, path: string): unknown {
    const v = o[key];
    if (v === undefined) this.fail(join(path, key), 'is required');
    return v;
  }

  str(o: Obj, key: string, path: string): string {
    const v = this.req(o, key, path);
    if (typeof v !== 'string' || v === '') this.fail(join(path, key), 'must be a non-empty string');
    return v;
  }

  num(o: Obj, key: string, path: string): number {
    const v = this.req(o, key, path);
    if (typeof v !== 'number' || !Number.isFinite(v)) this.fail(join(path, key), 'must be a finite number');
    return v;
  }

  positive(o: Obj, key: string, path: string): number {
    const v = this.num(o, key, path);
    if (v <= 0) this.fail(join(path, key), 'must be greater than 0');
    return v;
  }

  arr(o: Obj, key: string, path: string): unknown[] {
    const v = this.req(o, key, path);
    if (!Array.isArray(v)) this.fail(join(path, key), 'must be an array');
    return v;
  }
}

/** A number from 0 to 1, with what it means in the error ("limp.floor must be 0 to 1 (...), got 2"). */
function share(r: Reader, o: Obj, key: string, path: string, means: string): number {
  const v = r.num(o, key, path);
  if (v < 0 || v > 1) r.fail(join(path, key), `must be 0 to 1 (${means}), got ${v}`);
  return v;
}

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

const DEF_KEYS = [
  'id', 'name', 'category', 'about', 'footprint', 'mass', 'health', 'symmetry', 'inputs', 'outputs', 'powerDraw', 'role', 'behavior', 'shellDamage', 'beamDamage', 'electric', 'ionShield', 'ion', 'bond',
  'behaviorConfig', 'acts', 'autoControl', 'joint', 'collider', 'resource', 'onDestroyed', 'impact', 'crash', 'arming', 'sensor', 'radio', 'decoy', 'jammer', 'gun', 'laser', 'heat', 'radiator', 'cannon', 'drill', 'solar', 'reactor', 'fuse', 'charge', 'smoke', 'grapple', 'canopy', 'fabricate', 'build', 'juice', 'busy', 'stretch', 'sprite', 'sound', 'defaultTags', 'limp',
] as const;

/** `crash.hardness`: a positive finite number no sum of shares can overflow, with what the scale means in the error. */
function hardness(r: Reader, co: Obj): number {
  const v = co.hardness;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0.001 || v > 1000) r.fail('crash.hardness', 'must be a positive finite number from 0.001 to 1000: 1 is a default part, 2 a frame, 6 heavy armor');
  return v;
}

function faces(r: Reader, v: unknown, path: string): Face[] {
  if (!Array.isArray(v)) r.fail(path, 'must be an array');
  const out: Face[] = [];
  v.forEach((f, i) => {
    if (!isFace(f)) r.fail(`${path}[${i}]`, 'must be one of N, E, S, W');
    if (out.includes(f)) r.fail(`${path}[${i}]`, `repeats face ${f}`);
    out.push(f);
  });
  return out;
}

function channels(r: Reader, o: Obj, key: string): ChannelDef[] {
  return r.arr(o, key, '').map((c, i) => {
    const path = `${key}[${i}]`;
    const co = r.obj(c, path, ['name', 'min', 'max', 'default', 'holds']);
    // Servo: an input whose default is null has no value until something writes it (NaN to the behavior), so a part
    // can tell "not used" from any number (a rotator's `target`).
    const unset = co.default === null && key === 'inputs';
    const ch: ChannelDef = { name: r.str(co, 'name', path), min: r.num(co, 'min', path), max: r.num(co, 'max', path), default: unset ? NaN : r.num(co, 'default', path) };
    if (co.holds !== undefined) {
      if (co.holds !== true) r.fail(`${path}.holds`, 'must be true when present');
      if (key === 'outputs') r.fail(`${path}.holds`, 'is for inputs: only a script write can hold');
      ch.holds = true;
    }
    if (ch.min > ch.max) r.fail(`${path}.min`, 'must not exceed max');
    if (!unset && (ch.default < ch.min || ch.default > ch.max)) r.fail(`${path}.default`, 'must be between min and max (or null: no value until written)');
    return ch;
  });
}

export function parsePartDef(raw: unknown, file: string): PartDef {
  const r: Reader = new Reader(file);
  const o = r.obj(raw, '', DEF_KEYS);

  const footprint: FootprintCell[] = r.arr(o, 'footprint', '').map((c, i) => {
    const path = `footprint[${i}]`;
    const co = r.obj(c, path, ['x', 'y', 'faces', 'grips']);
    const x = r.num(co, 'x', path);
    const y = r.num(co, 'y', path);
    if (!Number.isInteger(x) || !Number.isInteger(y)) r.fail(path, 'x and y must be integers');
    const cell: FootprintCell = { x, y, faces: faces(r, r.req(co, 'faces', path), `${path}.faces`) };
    if (co.grips !== undefined) {
      cell.grips = faces(r, co.grips, `${path}.grips`);
      if (cell.grips.some((f) => cell.faces.includes(f))) r.fail(`${path}.grips`, 'a face is either a face or a grip, not both');
    }
    return cell;
  });
  const seen = new Set<string>();
  for (const c of footprint) {
    if (seen.has(`${c.x},${c.y}`)) r.fail('footprint', `cell (${c.x}, ${c.y}) is listed twice`);
    seen.add(`${c.x},${c.y}`);
  }
  if (footprint.length === 0) r.fail('footprint', 'must have at least one cell');
  if (footprint[0]?.x !== 0 || footprint[0]?.y !== 0) r.fail('footprint[0]', 'must be the origin cell (0, 0)');

  const symmetry = r.num(o, 'symmetry', '');
  if (symmetry !== 1 && symmetry !== 2 && symmetry !== 4) r.fail('symmetry', 'must be 1, 2, or 4');

  const def: PartDef = {
    id: r.str(o, 'id', ''),
    name: r.str(o, 'name', ''),
    footprint,
    mass: r.positive(o, 'mass', ''),
    health: r.positive(o, 'health', ''),
    symmetry,
    inputs: channels(r, o, 'inputs'),
    outputs: channels(r, o, 'outputs'),
    powerDraw: r.num(o, 'powerDraw', ''),
    sprite: sprite(r, r.req(o, 'sprite', '')),
  };
  if (def.powerDraw < 0) r.fail('powerDraw', 'must not be negative');

  // M16: where the builder lists it and what it says about it. Any text; the builder falls back for what it does not know.
  if (o.category !== undefined) def.category = r.str(o, 'category', '');
  if (o.about !== undefined) def.about = r.str(o, 'about', '');
  if (o.role !== undefined) {
    if (o.role !== 'core') r.fail('role', 'must be "core" when present');
    def.role = 'core';
  }
  if (o.behavior !== undefined) def.behavior = r.str(o, 'behavior', '');
  if (o.behaviorConfig !== undefined) {
    const raw = o.behaviorConfig;
    const bc = r.obj(raw, 'behaviorConfig', typeof raw === 'object' && raw !== null ? Object.keys(raw) : []);
    const cfg: Record<string, number> = {};
    for (const k of Object.keys(bc)) cfg[k] = r.num(bc, k, 'behaviorConfig');
    def.behaviorConfig = cfg;
  }
  if (o.acts !== undefined) {
    if (!isFace(o.acts)) r.fail('acts', 'must be one of N, E, S, W');
    def.acts = o.acts;
  }
  if (o.autoControl !== undefined) {
    const ao = r.obj(o.autoControl, 'autoControl', ['channel', 'kind', 'keys', 'labels']);
    const channel = r.str(ao, 'channel', 'autoControl');
    if (!def.inputs.some((c) => c.name === channel)) r.fail('autoControl.channel', `'${channel}' is not one of this part's inputs`);
    if (ao.kind !== 'axis' && ao.kind !== 'push') r.fail('autoControl.kind', 'must be "axis" or "push"');
    if (ao.kind === 'push' && def.acts === undefined) r.fail('autoControl.kind', '"push" needs "acts" (the direction the part pushes)');
    def.autoControl = { channel, kind: ao.kind };
    for (const key of ['keys', 'labels'] as const) {
      const v = ao[key];
      if (v === undefined) continue;
      if (ao.kind !== 'axis') r.fail(`autoControl.${key}`, 'is only for "axis" parts');
      if (!Array.isArray(v) || v.length !== 2 || !v.every((s) => typeof s === 'string' && s !== '')) r.fail(`autoControl.${key}`, 'must be two non-empty strings, positive then negative');
      def.autoControl[key] = [v[0] as string, v[1] as string];
    }
    const badKey = def.autoControl.keys?.map(keyProblem).find((p) => p !== undefined);
    if (badKey) r.fail('autoControl.keys', badKey);
  }
  if (o.joint !== undefined) def.joint = joint(r, o.joint, footprint);
  if (o.collider !== undefined) def.collider = collider(r, o.collider);
  if (o.resource !== undefined) {
    const ro = r.obj(o.resource, 'resource', ['kind', 'capacity']);
    def.resource = { kind: r.str(ro, 'kind', 'resource'), capacity: r.positive(ro, 'capacity', 'resource') };
  }
  if (o.onDestroyed !== undefined) {
    const od = r.obj(o.onDestroyed, 'onDestroyed', ['explode']);
    if (od.explode !== undefined) {
      def.onDestroyed = { explode: explodeSpec(r, od.explode, 'onDestroyed.explode') };
    } else {
      def.onDestroyed = {};
    }
  }
  if (o.electric !== undefined) {
    if (typeof o.electric !== 'boolean') r.fail('electric', 'must be true or false (whether an ion burst cuts its power)');
    def.electric = o.electric as boolean;
  }
  if (o.ionShield !== undefined) {
    if (typeof o.ionShield !== 'boolean') r.fail('ionShield', 'must be true or false (whether it shields what is behind it from an ion burst)');
    def.ionShield = o.ionShield as boolean;
  }
  if (o.bond !== undefined) {
    const f = r.num(o, 'bond', '');
    if (!(f > 0) || f > 1e7) r.fail('bond', 'must be a positive number of newtons up to 10000000 (what a face to this part holds under the structure rule; without it, 500 N per point of health: a frame holds 30000)');
    def.bond = f;
  }
  if (o.shellDamage !== undefined) {
    const f = r.num(o, 'shellDamage', '');
    if (f < 0 || f > 10) r.fail('shellDamage', 'must be 0 to 10 (the share of a shell\'s damage the part takes)');
    def.shellDamage = f;
  }
  if (o.beamDamage !== undefined) {
    const f = r.num(o, 'beamDamage', '');
    if (f < 0 || f > 10) r.fail('beamDamage', 'must be 0 to 10 (the share of a laser beam\'s damage the part takes)');
    def.beamDamage = f;
  }
  if (o.impact !== undefined) {
    const io = r.obj(o.impact, 'impact', ['speed']);
    def.impact = { speed: r.positive(io, 'speed', 'impact') };
  }
  if (o.crash !== undefined) {
    const co = r.obj(o.crash, 'crash', ['safe', 'range', 'hardness']);
    if (co.safe === undefined && co.range === undefined && co.hardness === undefined) r.fail('crash', 'needs at least one of safe, range, hardness');
    def.crash = {
      ...(co.safe !== undefined ? { safe: r.positive(co, 'safe', 'crash') } : {}),
      ...(co.range !== undefined ? { range: r.positive(co, 'range', 'crash') } : {}),
      ...(co.hardness !== undefined ? { hardness: hardness(r, co) } : {}),
    };
  }
  if (o.arming !== undefined) {
    if (o.arming !== true && o.arming !== false) r.fail('arming', 'must be true or false');
    if (o.arming === true) {
      if (!def.inputs.some((c) => c.name === 'arm')) r.fail('arming', 'a part that needs arming must have an "arm" input');
      if (!def.outputs.some((c) => c.name === 'armed')) r.fail('arming', 'a part that needs arming must have an "armed" output');
      def.arming = true;
    }
  }
  if (o.sensor !== undefined) {
    const so = r.obj(o.sensor, 'sensor', ['cone', 'range']);
    const cone = r.positive(so, 'cone', 'sensor');
    if (cone > 360) r.fail('sensor.cone', 'must be at most 360 degrees (360 sees all around)');
    if (cone < 360 && def.acts === undefined) r.fail('sensor', 'a cone narrower than 360 degrees needs "acts" (the way the part looks)');
    def.sensor = { cone, range: r.positive(so, 'range', 'sensor') };
  }
  if (o.radio !== undefined) {
    // Batch: a radio is switched on and powered like a sensor part; the world does the sharing.
    const ro = r.obj(o.radio, 'radio', ['range']);
    if (def.behavior !== 'sensor') r.fail('radio', 'a radio must use the "sensor" behavior (switched on, powered)');
    if (!def.inputs.some((c) => c.name === 'on')) r.fail('radio', 'a radio must have an "on" input');
    def.radio = { range: r.positive(ro, 'range', 'radio') };
  }
  if (o.decoy !== undefined) {
    const d = r.obj(o.decoy, 'decoy', ['burn']);
    if (!def.inputs.some((c) => c.name === 'ignite')) r.fail('decoy', 'a decoy must have an "ignite" input');
    if (!def.outputs.some((c) => c.name === 'burning')) r.fail('decoy', 'a decoy must have a "burning" output');
    def.decoy = { burn: r.positive(d, 'burn', 'decoy') };
  }
  if (o.jammer !== undefined) {
    const j = r.obj(o.jammer, 'jammer', ['radius', 'seconds', 'near']);
    if (!def.inputs.some((c) => c.name === 'ignite')) r.fail('jammer', 'a jammer must have an "ignite" input');
    if (!def.outputs.some((c) => c.name === 'jamming')) r.fail('jammer', 'a jammer must have a "jamming" output');
    def.jammer = { radius: r.positive(j, 'radius', 'jammer'), seconds: r.positive(j, 'seconds', 'jammer'), ...(j.near !== undefined ? { near: r.positive(j, 'near', 'jammer') } : {}) };
  }
  if (o.gun !== undefined) {
    const g = r.obj(o.gun, 'gun', ['speed', 'damage', 'rate', 'life', 'recoil', 'range', 'spread', 'energy', 'gravity']);
    if (def.acts === undefined) r.fail('gun', 'a gun needs "acts" (the way it fires)');
    if (!def.inputs.some((c) => c.name === 'fire')) r.fail('gun', 'a gun must have a "fire" input');
    for (const out of GUN_OUTPUTS) if (!def.outputs.some((c) => c.name === out)) r.fail('gun', `a gun must have a "${out}" output`);
    const recoil = r.num(g, 'recoil', 'gun');
    if (recoil < 0) r.fail('gun.recoil', 'must not be negative');
    const range = r.positive(g, 'range', 'gun');
    const spread = g.spread === undefined ? 0 : r.num(g, 'spread', 'gun');
    if (spread < 0 || spread > 45) r.fail('gun.spread', 'must be 0 to 45 degrees');
    const sight = def.outputs.find((c) => c.name === 'sight');
    if (sight && sight.max !== range) r.fail('gun', `its "sight" output's max must be its range (${range})`);
    let ion: { radius: number; seconds: number } | undefined;
    if (o.ion !== undefined) {
      const io = r.obj(o.ion, 'ion', ['radius', 'seconds']);
      ion = { radius: r.positive(io, 'radius', 'ion'), seconds: r.positive(io, 'seconds', 'ion') };
    }
    const damage = ion !== undefined && g.damage === 0 ? 0 : r.positive(g, 'damage', 'gun');
    def.gun = { speed: r.positive(g, 'speed', 'gun'), damage, rate: r.positive(g, 'rate', 'gun'), life: r.positive(g, 'life', 'gun'), recoil, range, spread };
    if (g.energy !== undefined) {
      const e = r.num(g, 'energy', 'gun');
      if (e < 0) r.fail('gun.energy', `must be 0 or more (joules a shot takes), got ${e}`);
      def.gun.energy = e;
    }
    if (g.gravity !== undefined) {
      const v = r.num(g, 'gravity', 'gun');
      if (v < 0 || v > 1) r.fail('gun.gravity', `must be 0 to 1 (how much gravity pulls its shells), got ${v}`);
      def.gun.gravity = v;
    }
    if (ion !== undefined) {
      def.ion = ion;
      if (!def.inputs.some((c) => c.name === 'surge')) r.fail('ion', 'an ion gun must have a "surge" input (above 0.5: a surge shot)');
    }
  }
  if (o.ion !== undefined && o.gun === undefined) r.fail('ion', 'is for guns: an ion burst rides a gun\'s shells, so give the part a "gun" block or drop it');
  if (o.laser !== undefined) {
    const l = r.obj(o.laser, 'laser', ['dps', 'range']);
    if (def.acts === undefined) r.fail('laser', 'a laser needs "acts" (the way it fires)');
    if (def.behavior !== 'laser') r.fail('laser', 'a laser needs "behavior": "laser" (it draws its energy through it)');
    if (!def.inputs.some((c) => c.name === 'fire')) r.fail('laser', 'a laser must have a "fire" input');
    for (const out of GUN_OUTPUTS) if (!def.outputs.some((c) => c.name === out)) r.fail('laser', `a laser must have a "${out}" output`);
    const range = r.positive(l, 'range', 'laser');
    const sight = def.outputs.find((c) => c.name === 'sight');
    if (sight && sight.max !== range) r.fail('laser', `its "sight" output's max must be its range (${range})`);
    if (o.gun !== undefined) r.fail('laser', 'a part is a gun or a laser, not both');
    if (def.powerDraw <= 0) r.fail('laser', 'a laser needs a "powerDraw" above 0 (what it costs while it burns)');
    def.laser = { dps: r.positive(l, 'dps', 'laser'), range };
  } else if (def.behavior === 'laser') r.fail('behavior', 'the laser behavior needs a "laser" block (dps and range)');
  if (o.drill !== undefined) {
    const d = r.obj(o.drill, 'drill', ['terrainDps', 'partSeconds', 'reach', 'width']);
    if (def.acts === undefined) r.fail('drill', 'a drill needs "acts" (the way it grinds)');
    if (def.behavior !== 'drill') r.fail('drill', 'a drill needs "behavior": "drill" (it draws its energy through it)');
    if (!def.inputs.some((c) => c.name === 'on')) r.fail('drill', 'a drill must have an "on" input');
    def.drill = { terrainDps: r.positive(d, 'terrainDps', 'drill'), partSeconds: r.positive(d, 'partSeconds', 'drill'), reach: r.positive(d, 'reach', 'drill'), width: r.positive(d, 'width', 'drill') };
  } else if (def.behavior === 'drill') r.fail('behavior', 'the drill behavior needs a "drill" block (terrainDps, partSeconds, reach, width)');
  if (o.heat !== undefined) {
    const hb = r.obj(o.heat, 'heat', ['hold', 'make', 'shot', 'shed']);
    const make = hb.make === undefined ? 0 : r.num(hb, 'make', 'heat');
    const shot = hb.shot === undefined ? 0 : r.num(hb, 'shot', 'heat');
    if (make < 0) r.fail('heat.make', 'must not be negative (watts of heat at full output)');
    if (shot < 0) r.fail('heat.shot', 'must not be negative (joules of heat a shot)');
    if (make === 0 && shot === 0) r.fail('heat', 'needs "make" (watts at full output, for a laser) or "shot" (joules a shot, for a gun) above 0');
    if (make > 0 && def.laser === undefined) r.fail('heat.make', 'only a laser warms by its output ("make"); a gun warms by "shot"');
    if (shot > 0 && def.gun === undefined) r.fail('heat.shot', 'only a gun warms by the shot ("shot"); a laser warms by "make"');
    const shed = r.num(hb, 'shed', 'heat');
    if (shed < 0) r.fail('heat.shed', 'must not be negative (watts it sheds itself when full)');
    def.heat = { hold: r.positive(hb, 'hold', 'heat'), make, shot, shed };
  }
  if (o.radiator !== undefined) {
    const rb = r.obj(o.radiator, 'radiator', ['shed']);
    if (def.acts === undefined) r.fail('radiator', 'a radiator needs "acts" (its open side, which must face out of the robot)');
    def.radiator = { shed: r.positive(rb, 'shed', 'radiator') };
  }
  if (o.cannon !== undefined) {
    const c = r.obj(o.cannon, 'cannon', ['charge', 'hold', 'dead', 'damage', 'speed', 'width', 'life', 'range', 'recoil', 'backfire']);
    if (def.acts === undefined) r.fail('cannon', 'a cannon needs "acts" (the way it fires)');
    if (def.behavior !== 'cannon') r.fail('cannon', 'a cannon needs "behavior": "cannon" (it charges through it)');
    if (!def.inputs.some((ch) => ch.name === 'fire')) r.fail('cannon', 'a cannon must have a "fire" input');
    for (const out of [...GUN_OUTPUTS, 'charged']) if (!def.outputs.some((ch) => ch.name === out)) r.fail('cannon', `a cannon must have a "${out}" output`);
    const range = r.positive(c, 'range', 'cannon');
    const sight = def.outputs.find((ch) => ch.name === 'sight');
    if (sight && sight.max !== range) r.fail('cannon', `its "sight" output's max must be its range (${range})`);
    if (o.gun !== undefined || o.laser !== undefined) r.fail('cannon', 'a part is a gun, a laser, or a cannon, not two of them');
    if (def.powerDraw <= 0) r.fail('cannon', 'a cannon needs a "powerDraw" above 0 (what it costs while it charges)');
    const width = r.num(c, 'width', 'cannon');
    if (width < 0 || width > 10) r.fail('cannon.width', 'must be 0 to 10 meters');
    const recoil = r.num(c, 'recoil', 'cannon');
    if (recoil < 0) r.fail('cannon.recoil', 'must not be negative');
    const backfire = r.num(c, 'backfire', 'cannon');
    if (backfire < 0) r.fail('cannon.backfire', 'must not be negative');
    def.cannon = {
      charge: r.positive(c, 'charge', 'cannon'), hold: r.positive(c, 'hold', 'cannon'), dead: r.positive(c, 'dead', 'cannon'), damage: r.positive(c, 'damage', 'cannon'),
      speed: r.positive(c, 'speed', 'cannon'), width, life: r.positive(c, 'life', 'cannon'), range, recoil, backfire,
    };
  } else if (def.behavior === 'cannon') r.fail('behavior', 'the cannon behavior needs a "cannon" block');
  if (o.solar !== undefined) {
    const so = r.obj(o.solar, 'solar', ['power']);
    if (def.acts === undefined) r.fail('solar', 'a solar panel needs "acts" (the face that catches the sun)');
    def.solar = { power: r.positive(so, 'power', 'solar') };
  }
  if (o.reactor !== undefined) {
    const ro = r.obj(o.reactor, 'reactor', ['power', 'cap', 'tau', 'burn', 'blast']);
    const spec: ReactorSpec = { power: r.positive(ro, 'power', 'reactor'), cap: r.positive(ro, 'cap', 'reactor'), tau: r.positive(ro, 'tau', 'reactor'), burn: r.positive(ro, 'burn', 'reactor') };
    if (ro.blast !== undefined) spec.blast = explodeSpec(r, ro.blast, 'reactor.blast');
    if (spec.cap <= 1) r.fail('reactor.cap', 'must be above 1: it is how many times its rating the reactor can run');
    const push = def.inputs.find((c) => c.name === 'push');
    if (!push) r.fail('reactor', 'a reactor must have a "push" input (0 automatic, 1 to cap: that many times its rating)');
    if (push.min !== 0 || push.max !== spec.cap || push.default !== 0) r.fail('reactor', `a reactor's "push" input must go from 0 to its cap (${spec.cap}), default 0 (automatic)`);
    for (const out of ['heat', 'load']) if (!def.outputs.some((c) => c.name === out)) r.fail('reactor', `a reactor must have a "${out}" output`);
    def.reactor = spec;
  }
  if (o.fuse !== undefined) {
    if (o.fuse !== true) r.fail('fuse', 'must be true when present');
    def.fuse = true;
  }
  if (o.charge !== undefined) {
    const m = r.obj(o.charge, 'charge', ['radius', 'crash']);
    if (def.arming !== true) r.fail('charge', 'a charge needs arming (an "arm" input, an "armed" output, and "arming": true)');
    if (def.onDestroyed?.explode === undefined) r.fail('charge', 'a charge needs "onDestroyed.explode" (the blast it goes off with)');
    if (!def.inputs.some((c) => c.name === 'detonate')) r.fail('charge', 'a charge must have a "detonate" input');
    def.charge = { radius: r.positive(m, 'radius', 'charge') };
    if (m.crash !== undefined) def.charge.crash = r.positive(m, 'crash', 'charge');
  }
  if (o.smoke !== undefined) {
    const sm = r.obj(o.smoke, 'smoke', ['radius', 'seconds']);
    if (!def.inputs.some((c) => c.name === 'on')) r.fail('smoke', 'a smoke pod must have an "on" input');
    def.smoke = { radius: r.positive(sm, 'radius', 'smoke'), seconds: r.positive(sm, 'seconds', 'smoke') };
  }
  if (o.limp !== undefined) {
    const lo = r.obj(o.limp, 'limp', ['floor', 'start', 'sputter', 'spreadAt0', 'leak']);
    const floor = share(r, lo, 'floor', 'limp', 'the output left at 0 health');
    def.limp = { floor };
    if (lo.start !== undefined) {
      const start = share(r, lo, 'start', 'limp', 'the share of max health where the limp starts');
      if (start <= 0) r.fail('limp.start', 'must be above 0 (1: from the first point of damage)');
      def.limp.start = start;
    }
    if (lo.sputter !== undefined) def.limp.sputter = share(r, lo, 'sputter', 'limp', 'the share of max health under which it sputters');
    if (lo.spreadAt0 !== undefined) {
      if (def.gun === undefined) r.fail('limp.spreadAt0', 'is for guns: give the part a "gun" block or drop it');
      const v = r.num(lo, 'spreadAt0', 'limp');
      if (v < 0 || v > 45) r.fail('limp.spreadAt0', `must be 0 to 45 degrees, got ${v}`);
      def.limp.spreadAt0 = v;
    }
    if (lo.leak !== undefined) {
      if (def.resource === undefined) r.fail('limp.leak', 'is for containers: give the part a "resource" block or drop it');
      def.limp.leak = share(r, lo, 'leak', 'limp', 'the share of capacity leaked per second at 0 health');
    }
  }
  if (o.grapple !== undefined) {
    const g = r.obj(o.grapple, 'grapple', ['speed', 'reelSpeed', 'minLength', 'maxLength', 'strength', 'rope', 'snap']);
    if (def.acts === undefined) r.fail('grapple', 'a grapple needs "acts" (the way it fires)');
    for (const input of ['fire', 'reel', 'release']) if (!def.inputs.some((c) => c.name === input)) r.fail('grapple', `a grapple must have a "${input}" input`);
    for (const out of ['hooked', 'length']) if (!def.outputs.some((c) => c.name === out)) r.fail('grapple', `a grapple must have a "${out}" output`);
    const minLength = r.positive(g, 'minLength', 'grapple');
    const maxLength = r.positive(g, 'maxLength', 'grapple');
    if (maxLength < minLength) r.fail('grapple.maxLength', 'must be at least minLength');
    def.grapple = {
      speed: r.positive(g, 'speed', 'grapple'),
      reelSpeed: r.positive(g, 'reelSpeed', 'grapple'),
      minLength,
      maxLength,
      strength: r.positive(g, 'strength', 'grapple'),
      rope: r.positive(g, 'rope', 'grapple'),
      snap: r.positive(g, 'snap', 'grapple'),
    };
  }
  if (o.canopy !== undefined) {
    const c = r.obj(o.canopy, 'canopy', ['nodes', 'line', 'width', 'mass', 'health', 'area', 'cd', 'volume', 'gas', 'packed', 'eject', 'fill']);
    if (!def.inputs.some((ch) => ch.name === 'cut')) r.fail('canopy', 'a canopy must have a "cut" input');
    if (c.packed === true && !def.inputs.some((ch) => ch.name === 'open')) r.fail('canopy', 'a packed canopy must have an "open" input');
    const nodes = r.positive(c, 'nodes', 'canopy');
    if (!Number.isInteger(nodes) || nodes > 9) r.fail('canopy.nodes', 'must be a whole number from 1 to 9');
    const volume = r.num(c, 'volume', 'canopy');
    if (volume < 0) r.fail('canopy.volume', 'must be 0 or more');
    if (typeof c.packed !== 'boolean') r.fail('canopy.packed', 'must be true or false');
    def.canopy = {
      nodes,
      line: r.positive(c, 'line', 'canopy'),
      width: r.positive(c, 'width', 'canopy'),
      mass: r.positive(c, 'mass', 'canopy'),
      health: r.positive(c, 'health', 'canopy'),
      area: r.positive(c, 'area', 'canopy'),
      cd: r.positive(c, 'cd', 'canopy'),
      volume,
      gas: r.num(c, 'gas', 'canopy'),
      packed: c.packed === true,
      eject: r.positive(c, 'eject', 'canopy'),
      fill: r.positive(c, 'fill', 'canopy'),
    };
  }
  if (o.stretch !== undefined) {
    const so = r.obj(o.stretch, 'stretch', ['shape', 'min', 'max', 'massPerCell']);
    if (so.shape !== 'cup') r.fail('stretch.shape', 'must be "cup" (the only stretchy shape)');
    const pair = (k: 'min' | 'max'): [number, number] => {
      const v = so[k];
      if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isInteger(n) && n >= 1)) r.fail(`stretch.${k}`, 'must be [width, height], whole numbers of 1 or more');
      return [v[0] as number, v[1] as number];
    };
    const min = pair('min');
    const max = pair('max');
    if (max[0] < min[0] || max[1] < min[1]) r.fail('stretch', 'max must be at least min');
    if (def.acts !== 'N') r.fail('stretch', 'a cup opens on its acts face, which must be N');
    def.stretch = { shape: 'cup', min, max, massPerCell: r.positive(so, 'massPerCell', 'stretch') };
    const size = defaultSize(def) as [number, number];
    const listed = JSON.stringify(sortCells(def.footprint));
    if (listed !== JSON.stringify(sortCells(cupFootprint(size[0], size[1])))) r.fail('stretch', `its footprint must be a cup (its default size, ${size[0]} by ${size[1]})`);
    if (size[0] < min[0] || size[1] < min[1] || size[0] > max[0] || size[1] > max[1]) r.fail('stretch', 'its default size must be within min and max');
    if (Math.abs(def.mass - def.stretch.massPerCell * def.footprint.length) > 1e-9) r.fail('stretch', `its mass must be massPerCell times its default cells (${def.stretch.massPerCell * def.footprint.length})`);
  }
  if (o.fabricate !== undefined) {
    const f = r.obj(o.fabricate, 'fabricate', ['joulesPerKg', 'secondsPerKg', 'separation', 'clearAfter']);
    if (!def.footprint.some((c) => (c.grips ?? []).length > 0)) r.fail('fabricate', 'a fabricator needs grips to hold what it builds');
    if (def.acts === undefined) r.fail('fabricate', 'a fabricator needs "acts" (the way it lets things go)');
    if (!def.inputs.some((c) => c.name === 'release')) r.fail('fabricate', 'a fabricator must have a "release" input');
    for (const out of ['ready', 'progress', 'built']) if (!def.outputs.some((c) => c.name === out)) r.fail('fabricate', `a fabricator must have a "${out}" output`);
    def.fabricate = { joulesPerKg: r.positive(f, 'joulesPerKg', 'fabricate'), secondsPerKg: r.positive(f, 'secondsPerKg', 'fabricate'), separation: r.positive(f, 'separation', 'fabricate') };
    // Batch: seconds after which a copy that never left the hollow is pushed out (without it: it blocks the bay).
    if (f.clearAfter !== undefined) def.fabricate.clearAfter = r.positive(f, 'clearAfter', 'fabricate');
  }
  // Batch: seconds a fabricator needs to build one of this part (without it: the bay's secondsPerKg times its mass).
  if (o.build !== undefined) def.build = r.positive(o, 'build', '');
  // What the part is worth to repair (without it: its mass).
  if (o.juice !== undefined) def.juice = r.positive(o, 'juice', '');
  // What says the part is in use, so it cannot be healed (Logan, 2026-11-22). Its own channels only, by name.
  if (o.busy !== undefined) {
    const names: string[] = [];
    r.arr(o, 'busy', '').forEach((n, i) => {
      if (typeof n !== 'string' || n === '') r.fail(`busy[${i}]`, 'must be a channel name');
      if (!def.inputs.some((c) => c.name === n) && !def.outputs.some((c) => c.name === n)) {
        const known = [...def.inputs, ...def.outputs].map((c) => c.name);
        r.fail(`busy[${i}]`, `'${n}' is not one of this part's inputs or outputs (${known.join(', ') || 'it has none'})`);
      }
      if (names.includes(n)) r.fail(`busy[${i}]`, `repeats '${n}'`);
      names.push(n);
    });
    if (names.length === 0) r.fail('busy', 'must list at least one channel (leave it out for a part that is never in use)');
    if (def.role === 'core') r.fail('busy', 'a core can always be healed: leave it out');
    def.busy = names;
  }
  // M15: voice names for the app; the sim only carries them.
  if (o.sound !== undefined) {
    const so = r.obj(o.sound, 'sound', ['run', 'hit', 'fire']);
    def.sound = {};
    if (so.run !== undefined) def.sound.run = r.str(so, 'run', 'sound');
    if (so.hit !== undefined) def.sound.hit = r.str(so, 'hit', 'sound');
    if (so.fire !== undefined) def.sound.fire = r.str(so, 'fire', 'sound');
  }
  if (o.defaultTags !== undefined) {
    def.defaultTags = r.arr(o, 'defaultTags', '').map((t, i) => {
      if (typeof t !== 'string' || t === '') r.fail(`defaultTags[${i}]`, 'must be a non-empty string');
      return t;
    });
  }
  return def;
}

function explodeSpec(r: Reader, v: unknown, path: string): ExplodeSpec {
  const eo = r.obj(v, path, ['radius', 'damage', 'pushRadius', 'push', 'lift', 'fill']);
  const lift = eo.lift === undefined ? 0 : r.num(eo, 'lift', path);
  if (lift < 0) r.fail(`${path}.lift`, 'must not be negative');
  const spec: ExplodeSpec = { radius: r.positive(eo, 'radius', path), damage: r.positive(eo, 'damage', path), pushRadius: r.positive(eo, 'pushRadius', path), push: r.positive(eo, 'push', path), lift };
  if (eo.fill !== undefined) {
    const fo = r.obj(eo.fill, `${path}.fill`, ['material', 'radius']);
    const material = r.str(fo, 'material', `${path}.fill`);
    const m = MATERIAL_LIST.find((x) => x.id === material);
    if (!m || m.drill === 0) r.fail(`${path}.fill.material`, `must be a terrain material that can be dug (${MATERIAL_LIST.filter((x) => x.drill > 0).map((x) => x.id).join(', ')}), got "${material}"`);
    const radius = r.num(fo, 'radius', `${path}.fill`);
    if (!(radius > 0 && radius <= 12)) r.fail(`${path}.fill.radius`, 'must be more than 0 and at most 12');
    spec.fill = { material, radius };
  }
  return spec;
}

function sprite(r: Reader, v: unknown): SpriteSpec {
  const so = r.obj(v, 'sprite', ['frame', 'mountFrame', 'animation', 'overlay', 'armedFrame', 'litFrame', 'tiles']);
  const s: SpriteSpec = { frame: r.str(so, 'frame', 'sprite') };
  if (so.mountFrame !== undefined) s.mountFrame = r.str(so, 'mountFrame', 'sprite');
  if (so.animation !== undefined) s.animation = r.str(so, 'animation', 'sprite');
  if (so.overlay !== undefined) s.overlay = r.str(so, 'overlay', 'sprite');
  if (so.armedFrame !== undefined) s.armedFrame = r.str(so, 'armedFrame', 'sprite');
  if (so.litFrame !== undefined) s.litFrame = r.str(so, 'litFrame', 'sprite');
  if (so.tiles !== undefined) {
    const t = r.obj(so.tiles, 'sprite.tiles', ['floor', 'corner', 'wall', 'mouth', 'back']);
    s.tiles = { floor: r.str(t, 'floor', 'sprite.tiles'), corner: r.str(t, 'corner', 'sprite.tiles'), wall: r.str(t, 'wall', 'sprite.tiles'), mouth: r.str(t, 'mouth', 'sprite.tiles'), back: r.str(t, 'back', 'sprite.tiles') };
  }
  return s;
}

function joint(r: Reader, v: unknown, footprint: FootprintCell[]): JointSpec {
  const jo = r.obj(v, 'joint', ['kind', 'mountFace', 'motor', 'maxTorque', 'maxForce', 'motorFactor']);
  if (jo.kind !== 'revolute' && jo.kind !== 'prismatic') r.fail('joint.kind', 'must be "revolute" or "prismatic"');
  if (!isFace(jo.mountFace)) r.fail('joint.mountFace', 'must be one of N, E, S, W');
  if (jo.motor !== 'velocity' && jo.motor !== 'position') r.fail('joint.motor', 'must be "velocity" or "position"');
  if (footprint.length !== 1) r.fail('joint', 'is only supported on one-cell parts');
  const faces = footprint[0]?.faces ?? [];
  if (!faces.includes(jo.mountFace)) r.fail('joint.mountFace', `${jo.mountFace} is not an attachable face`);
  // A wheel is a ball: anything welded to its other faces would spin with it. Position joints carry parts.
  if (jo.motor === 'velocity' && faces.length !== 1) r.fail('footprint[0].faces', `must be exactly [${jo.mountFace}]: a velocity joint part attaches only through its mount face`);
  if (jo.motor === 'position' && jo.motorFactor !== undefined) r.fail('joint.motorFactor', 'is for velocity motors; a position motor gets its gains from its behavior');
  if (jo.kind === 'prismatic') {
    if (jo.motor !== 'position') r.fail('joint.motor', 'must be "position" for a prismatic joint');
    if (jo.maxTorque !== undefined) r.fail('joint.maxTorque', 'is for revolute joints; a prismatic joint has maxForce');
    return { kind: 'prismatic', mountFace: jo.mountFace, motor: 'position', maxTorque: 0, maxForce: r.positive(jo, 'maxForce', 'joint'), motorFactor: 0 };
  }
  if (jo.maxForce !== undefined) r.fail('joint.maxForce', 'is for prismatic joints; a revolute joint has maxTorque');
  return {
    kind: 'revolute',
    mountFace: jo.mountFace,
    motor: jo.motor,
    maxTorque: r.positive(jo, 'maxTorque', 'joint'),
    motorFactor: jo.motor === 'velocity' ? r.positive(jo, 'motorFactor', 'joint') : 0,
  };
}

function collider(r: Reader, v: unknown): ColliderSpec {
  const co = r.obj(v, 'collider', ['shape', 'radius', 'friction']);
  if (co.shape !== 'box' && co.shape !== 'ball') r.fail('collider.shape', 'must be "box" or "ball"');
  const c: ColliderSpec = { shape: co.shape };
  if (co.shape === 'ball') {
    const radius = r.positive(co, 'radius', 'collider');
    if (radius > 0.5) r.fail('collider.radius', 'must be at most 0.5 so the ball fits its cell');
    c.radius = radius;
  }
  if (co.friction !== undefined) {
    const f = r.num(co, 'friction', 'collider');
    if (f < 0) r.fail('collider.friction', 'must not be negative');
    c.friction = f;
  }
  return c;
}

/** Cells in a fixed order with sorted faces, to compare footprints. */
function sortCells(cells: readonly FootprintCell[]): unknown[] {
  return [...cells]
    .map((c) => ({ x: c.x, y: c.y, faces: [...c.faces].sort(), grips: [...(c.grips ?? [])].sort() }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}
