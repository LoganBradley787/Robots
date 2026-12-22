import { resolve } from 'node:path';
import { DEFAULT_LIMITS, inArena, MATCH_ARENA, orientRaw, parseWorldFile, partCells, partWorldPose, rootPartId, validateBlueprint, World, type Arena, type PartInstance, type Robot, type WorldFile, type WorldOptions } from '@robots/sim-core';
import { readJson, REPO_ROOT } from '../blueprintFiles';
import { scriptHost } from '../scriptHost';
import { timedHost, type ScriptPeak } from '../timedHost';
import { InvalidBlueprint } from './run';
import { HeatTally } from '../report/heat';

/** The rules of a match (docs/plans/titans-tournament.md). */
export const ARENA_WORLD = resolve(REPO_ROOT, 'worlds/arena.json');
/**
 * How wide the arena world's ground is in a duel with no bounds and no world given (Logan, 2026-11-06): 80 km, so a
 * chase never runs off the 4 km ground's end at x -2000 and a judging duel is decided by a destroyed core, never by
 * the cliff. Scripts read where it ends as the global `ground`.
 */
export const BOUNDS_OFF_GROUND = 80000;

/**
 * The world file a duel runs in when none is given, as JSON: the arena, its ground `BOUNDS_OFF_GROUND` wide with the
 * bounds off. What a tournament's kept results are keyed by too.
 */
export function defaultDuelWorld(bounds: Bounds | false): Record<string, unknown> {
  const arena = readJson(ARENA_WORLD) as Record<string, unknown>;
  if (bounds !== false) return arena;
  return { ...arena, ground: { ...(arena.ground as Record<string, unknown>), width: BOUNDS_OFF_GROUND } };
}

/** How far from the middle each main core spawns, meters: a on the left, b on the right. */
export const DUEL_X = 400;
/** The highest a main core may spawn, meters. */
export const MAX_SPAWN_Y = 150;
/** A main core past x -x or +x, or above y, has lost. The world's arena too, so scripts can read it (`arena`). */
export type Bounds = Arena;
export const DEFAULT_BOUNDS: Bounds = { ...MATCH_ARENA };
/** The match runs on this long after the first loss, seconds; the other side losing in that time makes it a draw. */
export const GRACE_SECONDS = 2;

export interface DuelEntry {
  /** What the robot is called in the report: the name it was asked for by. */
  name: string;
  /** The blueprint as read from its file, facing right; b is flipped here. */
  raw: unknown;
  /** The main core's spawn height; resting on the ground when absent. */
  y?: number;
}

export interface DuelOptions {
  seed: number;
  seconds: number;
  /** The world in place of the arena (`defaultDuelWorld`). */
  file?: WorldFile;
  /** The bounds in place of DEFAULT_BOUNDS; false for none. */
  bounds?: Bounds | false;
  /** The Sandbox rule that turns off what smoke and jammers do to sensors, from tick 0. */
  noSmokeOrJam?: boolean;
  /** The world rule Limping, from tick 0 (`--limp on`). */
  limp?: boolean;
  /** Ion's Faraday rule (an experiment), from tick 0 (`--faraday on`): armor plates shield what is behind them. */
  faraday?: boolean;
  /** World rule Heat from the start. */
  heat?: boolean;
  structure?: boolean;
  /** Seconds between rows of the report (default 10). */
  sampleEverySeconds?: number;
  /** More robots (`--add`), placed for side a or b; they never decide the match. */
  add?: readonly DuelAdd[];
  /** Half the distance between the main cores in place of DUEL_X (`--x`: terrain fights up close). */
  x?: number;
  /** Called after every tick: a reason ends the duel there with an error (`DuelStopped`). The pool's heartbeat, and a V8 run gone unsure. */
  stop?: (world: World) => string | undefined;
  /** Tests: a script host in place of the default. */
  world?: Pick<WorldOptions, 'scripts' | 'scriptProbe'>;
}

export type Side = 'a' | 'b';

/** An added robot (`--add`): another robot for side a (team 0) or b (team 1), placed at the start or later. */
export interface DuelAdd {
  name: string;
  /** The blueprint as read from its file, facing right. */
  raw: unknown;
  side: Side;
  /** Where its core goes; resting on the ground when `y` is absent. */
  x: number;
  y?: number;
  /** Seconds into the match it is placed at; at 0 it is placed before the two main robots. */
  at: number;
  /** Flipped to face left; by default it faces the middle (flipped when x > 0). */
  flip?: boolean;
}

/** What became of an added robot. */
export interface AddedReport {
  name: string;
  side: Side;
  team: number;
  at: number;
  /** Its robot id and where its core went, once placed (absent too when the match ended before its time). */
  robot?: number;
  spot?: { x: number; y: number };
  /** Why it could not be placed (the spot was taken when its time came). */
  refused?: string;
  /** Whether its core was alive at the end. */
  alive: boolean;
  /** Its scripts that stopped, and its pieces' (they are not in `scriptCrashes`, which is the main robots'). */
  scriptStops: number;
}

/** `--add` text: `<blueprint>@<x>[,<y>][,team=<a|b|0|1>][,at=<seconds>][,flip=<0|1>]`; side b, at 0, and on the ground by default. */
export function parseAdd(raw: string): Omit<DuelAdd, 'raw'> {
  const usage = `--add must look like titan-anvil@-600,40,team=b,at=60 (blueprint@x[,y][,team=a|b|0|1][,at=seconds][,flip=0|1]); got ${raw}`;
  const at = raw.lastIndexOf('@');
  const name = raw.slice(0, at).trim();
  if (at <= 0 || name === '') throw new Error(usage);
  const num = (v: string | undefined): number => (v === undefined || v.trim() === '' ? Number.NaN : Number(v));
  const [xs, ...rest] = raw.slice(at + 1).split(',');
  const x = num(xs);
  if (!Number.isFinite(x)) throw new Error(usage);
  const out: Omit<DuelAdd, 'raw'> = { name, side: 'b', x, at: 0 };
  rest.forEach((item, i) => {
    const eq = item.indexOf('=');
    if (eq < 0) {
      const y = num(item);
      if (i !== 0 || !Number.isFinite(y)) throw new Error(usage);
      out.y = y;
      return;
    }
    const key = item.slice(0, eq).trim();
    const value = item.slice(eq + 1).trim();
    if (key === 'team') {
      if (value === 'a' || value === '0') out.side = 'a';
      else if (value === 'b' || value === '1') out.side = 'b';
      else throw new Error(`--add ${name}: team must be a, b, 0 or 1, got ${value}`);
    } else if (key === 'at') {
      const t = num(value);
      if (!(t >= 0) || !Number.isFinite(t)) throw new Error(`--add ${name}: at must be seconds, 0 or more, got ${value}`);
      out.at = t;
    } else if (key === 'flip') {
      if (value !== '0' && value !== '1') throw new Error(`--add ${name}: flip must be 0 or 1, got ${value}`);
      out.flip = value === '1';
    } else {
      throw new Error(`--add ${name}: '${key}' is not team, at, or flip`);
    }
  });
  return out;
}

export interface SideCount {
  /** Starting cores still alive (the main core and any others, such as those of its starting missiles). */
  cores: number;
  /** Starting parts still alive, wherever they are now. */
  parts: number;
  /** `parts` over the starting count less the starting parts that ended themselves (blasted or burnt out). Tells how much is left; decides nothing. */
  share: number;
  /** Robots of this side's team with a core in charge: the robot, its woken pieces, and copies its bays let go. */
  robots: number;
}

export interface SideReport extends SideCount {
  name: string;
  /** The robot id it was placed with: 1 and 2 unless robots were added before it (`--add`). Absent from reports made before it was kept. */
  robot?: number;
  team: number;
  at: { x: number; y: number };
  startCores: number;
  startParts: number;
  /** When it lost, seconds, and how: its main core was destroyed, or left the bounds (at `lostWhere`). Absent while it is in the match. */
  lostAt?: number;
  lostBy?: 'core' | 'bounds';
  lostWhere?: { x: number; y: number };
  /** Starting parts that ended themselves: destroyed with a blast of their own, or burnt out. Left out of `share`. */
  spent: number;
  /** Copies its fabricator bays let go. */
  copies: number;
  /**
   * Every part alive now on the robot that holds the main core, parts it made or rebuilt included (0 once that core is
   * gone). `parts` counts only starting parts, so it understates a robot that rebuilds: a nanotech Anvil at "27% left"
   * had 1,591 parts to its enemy's 169. Absent from reports made before it was kept.
   */
  now?: number;
}

/** A script that stopped (a crash, or a tick over its budget): it stays stopped for the rest of the match. */
export interface ScriptStop {
  side: Side;
  /** The robot it ran on, and whether that robot held the side's main core (else a piece or a copy). */
  robot: number;
  main: boolean;
  /** The core in charge of that robot. */
  core?: string;
  script: string;
  t: number;
  kind: string;
  message: string;
}

export interface DuelReport {
  world: string;
  /** How wide the world's ground is, meters (`defaultDuelWorld`). */
  ground?: number;
  a: SideReport;
  b: SideReport;
  seed: number;
  /** The longest the match could run, and how long it ran. */
  seconds: number;
  length: number;
  ticks: number;
  winner: Side | 'draw';
  why: string;
  samples: { tick: number; t: number; a: SideCount; b: SideCount }[];
  bounds: Bounds | false;
  /** The added robots (`--add`), in the order given; absent without any. */
  added?: AddedReport[];
  /** Scripts that stopped, with whose they were. */
  scriptCrashes: ScriptStop[];
  /** Wall-clock milliseconds per tick on this machine, as `bench` measures them. */
  timing: { avgMs: number; p95Ms: number; worstMs: number; scriptMs: number; restMs: number; callsPerTick: number };
  /** Per script file, the most one call used (`timedHost`), busiest first. Absent from reports kept before it. */
  scriptPeaks?: ScriptPeak[];
  /** On a terrain grid: its recipe (a label) and what the fight did to it. Absent on flat ground. */
  terrain?: { recipe: string; cellsLost: number; cellsFilled: number; remeshes: number };
  /** World rule Heat (`--heat`): each side's lasers' strength while they burned, the hottest weapon, radiators lost. */
  heat?: { a: string; b: string };
  /** Stress (prototype): every seam that snapped under the structure rule. Absent when none did. */
  snaps?: { t: number; robot: number; a: string; b: string; load: number; rating: number }[];
  finalHash: string;
}

/** A spot the world will not take a robot at. */
export class SpawnRefused extends Error {}

/** A duel ended early by its `stop` option. */
export class DuelStopped extends Error {}

/**
 * One side's starting robot, followed through the match. A piece that breaks off (a split, a decoupler, a bay letting
 * go) is a new robot built from the same part objects (`rebuildRobot`), so a starting part is alive while some robot
 * in the world still holds that object, and the main core (the robot's primary core at spawn) is the same object
 * wherever it now is. Parts a bay builds later are new objects and are never counted. A robot destroyed whole logs
 * `removed` and never `coreLost`, so the main core is looked for among the world's robots, not in that event.
 */
export class SideWatch {
  readonly robot: number;
  readonly team: number;
  readonly startParts: number;
  readonly startCores: number;
  private readonly parts: Set<PartInstance>;
  private readonly cores: Set<PartInstance>;
  private readonly ids: Set<string>;
  private readonly main: PartInstance | undefined;
  /** The robot that holds the main core now. */
  private holder: Robot | undefined;
  lostTick: number | undefined;
  lostBy: 'core' | 'bounds' | undefined;
  lostWhere: { x: number; y: number } | undefined;
  spent = 0;
  copies = 0;

  constructor(robot: Robot) {
    this.robot = robot.id;
    this.team = robot.team;
    this.parts = new Set(robot.parts.values());
    this.cores = new Set([...robot.parts.values()].filter((p) => p.def.role === 'core'));
    this.ids = new Set(robot.parts.keys());
    this.main = robot.parts.get(robot.primaryCoreId ?? '');
    this.holder = robot;
    this.startParts = this.parts.size;
    this.startCores = this.cores.size;
  }

  /** The main core, looked for where it last was (a split leaves it in its robot), then in every robot. */
  private findMain(world: World): boolean {
    const main = this.main;
    if (!main || main.health <= 0) return false;
    const h = this.holder;
    if (h && world.robotById(h.id) === h && h.parts.get(main.id) === main) return true;
    this.holder = world.robots.find((r) => r.parts.get(main.id) === main);
    return this.holder !== undefined;
  }

  /** Every tick, a few lookups however big the robots are: the main core destroyed, or out of bounds, has lost. */
  check(world: World, bounds: Bounds | false): void {
    if (this.lostTick !== undefined) return;
    if (!this.findMain(world) || !this.holder || !this.main) {
      this.lostTick = world.tick;
      this.lostBy = 'core';
      return;
    }
    if (bounds === false) return;
    const p = partWorldPose(world, this.holder, this.main.id);
    if (inArena(bounds, p)) return;
    this.lostTick = world.tick;
    this.lostBy = 'bounds';
    this.lostWhere = { x: p.x, y: p.y };
  }

  /** A part of one of this team's robots ended itself (it blasted, or burnt out): if it was a starting part, it is spent. */
  ended(partId: string): void {
    // A bay's copy never has a starting part's id (ids already in the blueprint are kept for good), so the id is enough.
    if (this.ids.has(partId)) this.spent++;
  }

  /** Walks every robot's parts (so only for a row of the report): a part counts while a live robot holds it. */
  count(world: World, added?: { has(robot: number): boolean }): SideCount {
    let parts = 0;
    let cores = 0;
    let robots = 0;
    for (const robot of world.robots) {
      if (robot.team === this.team && world.canControl(robot.id) && !added?.has(robot.id)) robots++;
      for (const p of robot.parts.values()) {
        if (p.health <= 0 || !this.parts.has(p)) continue;
        parts++;
        if (this.cores.has(p)) cores++;
      }
    }
    const of = this.startParts - this.spent;
    return { cores, parts, share: of > 0 ? parts / of : 0, robots };
  }

  /** Every part alive on the robot that holds the main core now, made ones included; 0 once the main core is gone. */
  now(world: World): number {
    if (!this.findMain(world) || !this.holder) return 0;
    let n = 0;
    for (const p of this.holder.parts.values()) if (p.health > 0) n++;
    return n;
  }

  holds(robot: number): boolean {
    return this.holder?.id === robot;
  }

  get lost(): boolean {
    return this.lostTick !== undefined;
  }
}

/** Top level scripts all on (as `bench` turns them on): nobody presses the key that would start one. */
function scriptsOn(raw: unknown): unknown {
  const bp = structuredClone(raw) as { scripts?: { enabled?: boolean }[] } | null;
  if (bp && typeof bp === 'object' && Array.isArray(bp.scripts)) for (const s of bp.scripts) s.enabled = true;
  return bp;
}

/** The core height at which the blueprint's lowest part sits on the ground (y 0), measured as `World.canPlace` does. */
function restingY(world: World, raw: unknown): number {
  const bp = validateBlueprint(raw, world.registry).blueprint;
  const rootId = bp ? rootPartId(bp, world.registry) : undefined;
  const root = bp?.parts.find((p) => p.id === rootId);
  if (!bp || !root) return 0;
  let lowest = Infinity;
  for (const p of bp.parts) {
    const collider = world.registry.get(p.part).collider;
    const half = collider?.shape === 'ball' ? (collider.radius ?? 0.5) : 0.5;
    for (const { cell } of partCells(p, world.registry)) lowest = Math.min(lowest, cell.y - root.y - half);
  }
  return -lowest;
}

/**
 * Where the entry's main core goes: its own height when the world takes it there, or the lowest the world takes it at
 * from resting on the ground up. A height too low for the robot (`--ya 0` for a titan: its lowest part would be under
 * the ground) puts it on the ground, as leaving the height out does; a height the world refuses above that is refused.
 */
function spawnSpot(world: World, entry: Pick<DuelEntry, 'name' | 'y'>, raw: unknown, x: number, maxY = MAX_SPAWN_Y): { x: number; y: number } {
  if (entry.y === undefined) return groundSpot(world, entry.name, raw, x);
  if (entry.y > maxY) throw new SpawnRefused(`${entry.name} cannot spawn with its core at height ${entry.y}: the highest allowed is ${MAX_SPAWN_Y} m`);
  const at = { x, y: entry.y };
  const can = world.canPlace(raw, at);
  if (can.ok) return at;
  const refused = `${entry.name} cannot spawn with its core at (${x}, ${entry.y}): ${can.reason ?? 'the world refused the spot'}`;
  let ground: { x: number; y: number };
  try {
    ground = groundSpot(world, entry.name, raw, x);
  } catch (e) {
    if (e instanceof SpawnRefused) throw new SpawnRefused(`${refused}, and ${e.message}`);
    throw e;
  }
  if (ground.y > entry.y) return ground;
  throw new SpawnRefused(`${refused}. On the ground its core is at height ${ground.y}: leave the height out for that, or give one with room around the robot`);
}

/** The lowest core height at x the world takes the blueprint at, from its lowest part resting on the ground up 1 m. */
function groundSpot(world: World, name: string, raw: unknown, x: number): { x: number; y: number } {
  const rest = restingY(world, raw);
  // On a terrain grid the ground at x is wherever the land is: the lowest spot from a little under its surface up.
  if (world.terra) {
    const top = world.terra.grid.surfaceAt(x) ?? 0;
    const r = world.lowestPlace(raw, x, { from: Math.round((rest + top - 2) * 100) / 100, to: rest + top + 60 });
    if (r.ok) return { x, y: Math.round(r.y * 100) / 100 };
    throw new SpawnRefused(`${name} cannot spawn on the terrain with its core at x ${x}: ${r.reason}`);
  }
  let reason = '';
  // The placing check wants a little air under a part, so try a few heights from touching the ground up.
  for (let lift = 0; lift <= 1; lift += 0.05) {
    const at = { x, y: Math.round((rest + lift) * 100) / 100 };
    const can = world.canPlace(raw, at);
    if (can.ok) return at;
    reason = can.reason ?? 'the world refused the spot';
  }
  throw new SpawnRefused(`${name} cannot spawn on the ground with its core at x ${x} (height ${rest.toFixed(2)}): ${reason}`);
}

const pct = (share: number): string => `${(share * 100).toFixed(1)}%`;

/**
 * A match between two robots that run themselves (the titans tournament, docs/plans/titans-tournament.md): a on the
 * left on team 0, b on the right on team 1 and flipped, in the arena unless another world is given (its ground 80 km
 * wide with the bounds off, `defaultDuelWorld`). A side has lost
 * when its main core is destroyed or leaves the bounds; with both still in at the end it is a draw.
 */
export async function duel(a: DuelEntry, b: DuelEntry, opts: DuelOptions): Promise<DuelReport> {
  const bounds = opts.bounds ?? DEFAULT_BOUNDS;
  const file = opts.file ?? parseWorldFile(defaultDuelWorld(bounds));
  const { host, clock } = timedHost(opts.world?.scripts ?? (await scriptHost()), undefined, scriptLabels([a, ...(opts.add ?? []).map((d) => ({ name: d.name, raw: d.raw })), b]));
  // The world knows the bounds only so its scripts can read them (`arena`); they are judged here.
  const world = await World.create({ seed: opts.seed, ...opts.world, scripts: host, arena: bounds === false ? null : bounds }, file);
  try {
    const x = opts.x ?? DUEL_X;
    const entries: { entry: DuelEntry; raw: unknown; x: number; team: number }[] = [
      { entry: a, raw: scriptsOn(a.raw), x: -x, team: 0 },
      { entry: b, raw: orientRaw(scriptsOn(b.raw), { flip: true }, world.registry), x, team: 1 },
    ];
    // Added robots: checked before anything is placed, then those at 0 placed first, so the main robots are not 1 and 2.
    const adds = (opts.add ?? []).map((d) => {
      const raw = orientRaw(scriptsOn(d.raw), { flip: d.flip ?? d.x > 0 }, world.registry);
      const v = validateBlueprint(raw, world.registry);
      if (!v.ok) throw new InvalidBlueprint(v.issues);
      const report: AddedReport = { name: d.name, side: d.side, team: d.side === 'a' ? 0 : 1, at: d.at, alive: false, scriptStops: 0 };
      return { d, raw, report, tick: Math.round(d.at / world.dt), robot: undefined as Robot | undefined };
    });
    /** Added robots and their pieces, by robot id: never a main robot's, so they are kept out of its counts and stops. */
    const added = new Map<number, AddedReport>();
    const place = (one: (typeof adds)[number], strict: boolean): void => {
      let at: { x: number; y: number };
      try {
        at = spawnSpot(world, { name: one.d.name, ...(one.d.y !== undefined ? { y: one.d.y } : {}) }, one.raw, one.d.x, Infinity);
      } catch (e) {
        if (strict || !(e instanceof SpawnRefused)) throw e;
        one.report.refused = e.message;
        return;
      }
      const robot = world.spawnBlueprint(one.raw, at, { team: one.report.team });
      one.robot = robot;
      one.report.robot = robot.id;
      one.report.spot = at;
      added.set(robot.id, one.report);
    };
    for (const one of adds) if (one.tick <= 0) place(one, true);
    const watches: SideWatch[] = [];
    const spots: { x: number; y: number }[] = [];
    const teamOf = new Map<number, number>();
    for (const e of entries) {
      const v = validateBlueprint(e.raw, world.registry);
      if (!v.ok) throw new InvalidBlueprint(v.issues);
      const at = spawnSpot(world, e.entry, e.raw, e.x);
      const robot = world.spawnBlueprint(e.raw, at, { team: e.team });
      if (robot.primaryCoreId === undefined) throw new SpawnRefused(`${e.entry.name} has no core, so nothing runs it`);
      spots.push(at);
      teamOf.set(robot.id, robot.team);
      watches.push(new SideWatch(robot));
    }
    if (opts.noSmokeOrJam) world.setNoSmokeOrJam(true);
    if (opts.limp) world.setLimp(true);
    if (opts.faraday) world.setFaraday(true);
    if (opts.heat) world.setHeat(true);
    const heatA = new HeatTally();
    const heatB = new HeatTally();
    const radiatorsLost = [0, 0];
    if (opts.structure) world.setStructure(true);
    const [wa, wb] = watches as [SideWatch, SideWatch];
    const watchOf = (robot: number): SideWatch | undefined => watches[teamOf.get(robot) ?? -1];

    const ticks = Math.max(1, Math.round(opts.seconds / world.dt));
    const every = Math.max(1, Math.round((opts.sampleEverySeconds ?? 10) / world.dt));
    const grace = Math.round(GRACE_SECONDS / world.dt);
    const samples: DuelReport['samples'] = [];
    const crashes: ScriptStop[] = [];
    const times: number[] = [];
    /** ROBOTS_WORST=n: print the n slowest ticks to stderr at the end (profiling only). */
    const worstLog = process.env.ROBOTS_WORST ? ([] as { tick: number; ms: number; scripts: number }[]) : undefined;
    let seenEvents = world.events.length;
    let stopAt = ticks;
    clock.take();
    while (world.tick < stopAt) {
      for (const one of adds) if (one.tick > 0 && one.tick === world.tick) place(one, false);
      const t0 = performance.now();
      const s0 = clock.ms;
      world.step();
      times.push(performance.now() - t0);
      if (worstLog) worstLog.push({ tick: world.tick, ms: times[times.length - 1] ?? 0, scripts: clock.ms - s0 });
      const stop = opts.stop?.(world);
      if (stop !== undefined) throw new DuelStopped(stop);
      if (opts.heat) {
        for (const robot of world.robots) {
          const team = teamOf.get(robot.id);
          if (team === 0) heatA.add(robot, world.tick * world.dt);
          else if (team === 1) heatB.add(robot, world.tick * world.dt);
        }
      }
      for (; seenEvents < world.events.length; seenEvents++) {
        const e = world.events[seenEvents];
        if (!e) continue;
        // Every robot but the two that spawned is a piece of one of them, and is on its team.
        if (e.kind === 'split') for (const id of e.pieces) teamOf.set(id, teamOf.get(e.robot) ?? -1);
        const extra = added.get(e.robot);
        if (extra) {
          if (e.kind === 'split') for (const id of e.pieces) added.set(id, extra);
          if (e.kind === 'scriptCrashed') extra.scriptStops++;
          continue;
        }
        const w = watchOf(e.robot);
        if (!w) continue;
        if (e.kind === 'partDestroyed' && e.partType === 'radiator') radiatorsLost[w === wa ? 0 : 1] = (radiatorsLost[w === wa ? 0 : 1] ?? 0) + 1;
        if (e.kind === 'released') w.copies++;
        // A part that went off or burnt out on purpose is no loss. One cooked by its own reactor is.
        if (e.kind === 'partDestroyed' && e.cooked !== true && (e.exploded || e.burntOut === true)) w.ended(e.part);
        if (e.kind === 'scriptCrashed') {
          const core = world.robotById(e.robot)?.primaryCoreId;
          crashes.push({ side: w === wa ? 'a' : 'b', robot: e.robot, main: w.holds(e.robot), ...(core !== undefined ? { core } : {}), script: e.script, t: e.tick * world.dt, kind: e.error.kind, message: e.error.message });
        }
      }
      const before = wa.lost || wb.lost;
      for (const w of watches) w.check(world, bounds);
      if (!before && (wa.lost || wb.lost)) stopAt = Math.min(ticks, world.tick + grace);
      if (world.tick % every === 0 || world.tick === stopAt) samples.push({ tick: world.tick, t: world.tick * world.dt, a: wa.count(world, added), b: wb.count(world, added) });
    }

    const side = (w: SideWatch, entry: DuelEntry, at: { x: number; y: number }): SideReport => ({
      name: entry.name,
      robot: w.robot,
      team: w.team,
      at,
      startCores: w.startCores,
      startParts: w.startParts,
      ...w.count(world, added),
      ...(w.lostTick !== undefined && w.lostBy !== undefined ? { lostAt: w.lostTick * world.dt, lostBy: w.lostBy } : {}),
      ...(w.lostWhere ? { lostWhere: w.lostWhere } : {}),
      spent: w.spent,
      copies: w.copies,
      now: w.now(world),
    });
    const ra = side(wa, a, spots[0] as { x: number; y: number });
    const rb = side(wb, b, spots[1] as { x: number; y: number });
    if (worstLog) for (const w of [...worstLog].sort((p, q) => q.ms - p.ms).slice(0, Number(process.env.ROBOTS_WORST))) process.stderr.write(`slow tick ${w.tick}: ${w.ms.toFixed(1)} ms (scripts ${w.scripts.toFixed(1)})\n`);
    const scripts = clock.take();
    const run = times.length;
    const sorted = [...times].sort((p, q) => p - q);
    const avg = times.reduce((p, q) => p + q, 0) / run;
    const scriptMs = scripts.ms / run;
    return {
      world: file.name,
      ground: file.ground.width,
      a: ra,
      b: rb,
      seed: opts.seed,
      seconds: opts.seconds,
      length: world.tick * world.dt,
      ticks: world.tick,
      ...verdict(ra, rb),
      samples,
      bounds,
      ...(adds.length > 0 ? { added: adds.map((o) => ({ ...o.report, alive: o.robot !== undefined && world.robotById(o.robot.id) === o.robot && world.canControl(o.robot.id) })) } : {}),
      scriptCrashes: crashes,
      timing: {
        avgMs: avg,
        p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0,
        worstMs: sorted[sorted.length - 1] ?? 0,
        scriptMs,
        restMs: avg - scriptMs,
        callsPerTick: scripts.calls / run,
      },
      scriptPeaks: clock.peaks(),
      ...(world.terra ? { terrain: { recipe: world.file.terrain?.recipe ?? 'hand drawn', ...world.terra.stats } } : {}),
      ...(opts.heat ? { heat: { a: `${heatA.line('a', world.dt)}; radiators lost: ${radiatorsLost[0]}`, b: `${heatB.line('b', world.dt)}; radiators lost: ${radiatorsLost[1]}` } } : {}),
      ...(() => {
        const snaps = world.events.flatMap((e) => (e.kind === 'snap' ? [{ t: e.tick * world.dt, robot: e.robot, a: e.a, b: e.b, load: e.load, rating: e.rating }] : []));
        return snaps.length > 0 ? { snaps } : {};
      })(),
      finalHash: world.hash(),
    };
  } finally {
    world.dispose();
  }
}

/** Who won and why, from the two sides at the end. */
export function verdict(a: SideReport, b: SideReport): Pick<DuelReport, 'winner' | 'why'> {
  const how = (k: Side, s: SideReport): string => {
    const t = `t=${(s.lostAt ?? 0).toFixed(2)} s`;
    return s.lostBy === 'bounds' ? `${k}'s main core went out of bounds at ${t}, at (${(s.lostWhere?.x ?? 0).toFixed(0)}, ${(s.lostWhere?.y ?? 0).toFixed(0)})` : `${k}'s main core was destroyed at ${t}`;
  };
  if (a.lostAt !== undefined && b.lostAt !== undefined) {
    // A match stops GRACE_SECONDS after the first loss, so two losses in one match are always this close.
    if (Math.abs(a.lostAt - b.lostAt) <= GRACE_SECONDS + 1e-9) return { winner: 'draw', why: `both lost within ${GRACE_SECONDS} s: ${how('a', a)}; ${how('b', b)}` };
    return a.lostAt < b.lostAt ? { winner: 'b', why: how('a', a) } : { winner: 'a', why: how('b', b) };
  }
  if (a.lostAt !== undefined) return { winner: 'b', why: how('a', a) };
  if (b.lostAt !== undefined) return { winner: 'a', why: how('b', b) };
  return { winner: 'draw', why: `time ran out with both main cores alive (a has ${pct(a.share)} of its parts left, b ${pct(b.share)})` };
}

/**
 * Stopped scripts as lines, the same stop on many robots (a swarm's pieces) as one line. A stopped script is the
 * usual way a robot fails without a sound, so the report always says, even when there are none.
 */
export function formatStops(stops: readonly ScriptStop[], names: Record<Side, string>): string[] {
  if (stops.length === 0) return ['scripts stopped: none'];
  const groups = new Map<string, ScriptStop[]>();
  for (const c of stops) {
    const key = `${c.side}|${c.main ? 'main' : 'piece'}|${c.script}|${c.kind}|${c.message}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const lines = [`scripts stopped: ${stops.length} (a stopped script stays stopped)`];
  for (const g of groups.values()) {
    const c = g[0] as ScriptStop;
    const t = `t=${c.t.toFixed(2)} s`;
    const where = c.main ? `on the robot with its main core (robot ${c.robot})` : g.length === 1 ? `on a piece or copy (robot ${c.robot}${c.core !== undefined ? `, ${c.core}` : ''})` : `on ${g.length} pieces or copies (first robot ${c.robot}${c.core !== undefined ? `, ${c.core}` : ''})`;
    lines.push(`  ${c.side} ${names[c.side]}: script ${c.script} ${where} at ${g.length > 1 ? `${t} and after` : t} (${c.kind}): ${c.message}`);
  }
  return lines;
}

/** Names a script by its file (or robot and id) from its source text, for `timedHost`'s peaks; the host's own name otherwise. */
function scriptLabels(robots: readonly { name: string; raw: unknown }[]): (source: string, name: string) => string {
  const bySource = new Map<string, string>();
  for (const r of robots) {
    const scripts = (r.raw as { scripts?: unknown } | null)?.scripts;
    if (!Array.isArray(scripts)) continue;
    for (const s of scripts as { id?: unknown; source?: unknown; file?: unknown }[]) {
      if (typeof s.source !== 'string' || bySource.has(s.source)) continue;
      bySource.set(s.source, typeof s.file === 'string' ? s.file : `${r.name} ${String(s.id)}.js`);
    }
  }
  return (source, name) => bySource.get(source) ?? name;
}

/** A script past this share of its budget in one call gets a warning: nothing should run that close (Logan, 2026-11-13). */
export const BUDGET_WARN_SHARE = 0.5;

/**
 * The busiest script's peak, and a warning for every script past `BUDGET_WARN_SHARE` of `budget` in one call: a script
 * that close to its limit is a bug to look into (QuickJS stops it past the limit; V8 counts no units and would not).
 */
export function formatPeaks(peaks: readonly ScriptPeak[] | undefined, budget: number = DEFAULT_LIMITS.budgetPerTick): string[] {
  if (!peaks || peaks.length === 0) return [];
  const top = peaks[0] as ScriptPeak;
  const slow = peaks.reduce((p, q) => (q.ms > p.ms ? q : p), top);
  const lines = [
    top.units !== undefined
      ? `script budget: busiest ${top.name} at ${top.units} of ${budget} units in one call (slowest call ${slow.name}, ${slow.ms.toFixed(1)} ms)`
      : `script budget: not counted on this engine (slowest call ${slow.name}, ${slow.ms.toFixed(1)} ms)`,
  ];
  for (const p of peaks) {
    if (p.units !== undefined && p.units > budget * BUDGET_WARN_SHARE) lines.push(`warning: script ${p.name} used ${p.units} of ${budget} budget units in one call, past half its limit (find out why: QuickJS stops a script past ${budget})`);
  }
  return lines;
}

/** The match as text: a row every 10 s, then who won, each side, stopped scripts, and how long a tick took. */
export function formatDuel(r: DuelReport): string {
  const f = (v: number): string => v.toFixed(2);
  // With robots added the main ones may not be 1 and 2, so their ids are given.
  const where = (s: SideReport): string => `${r.added && s.robot !== undefined ? `robot ${s.robot}, ` : ''}core at (${s.at.x}, ${f(s.at.y)})`;
  const lines = [
    `duel: a ${r.a.name} (team 0, ${where(r.a)}) against b ${r.b.name} (team 1, flipped, ${where(r.b)})   world ${r.world}${r.ground !== undefined ? ` (ground ${r.ground / 1000} km)` : ''}   seed ${r.seed}   up to ${r.seconds} s   bounds ${r.bounds === false ? 'off' : `x ${r.bounds.x}, y ${r.bounds.y}`}`,
    '     t   tick   a: cores   parts  robots   b: cores   parts  robots',
  ];
  const cell = (c: SideCount, start: number): string => `${`${c.cores}/${start}`.padStart(8)} ${pct(c.share).padStart(7)} ${String(c.robots).padStart(7)}`;
  for (const s of r.samples) lines.push(`${f(s.t).padStart(6)} ${String(s.tick).padStart(6)}   ${cell(s.a, r.a.startCores)}   ${cell(s.b, r.b.startCores)}`);
  lines.push(`winner: ${r.winner === 'draw' ? 'draw' : `${r.winner} (${r[r.winner].name})`}`);
  lines.push(`why: ${r.why}`);
  for (const k of ['a', 'b'] as const) {
    const s = r[k];
    const spent = s.spent > 0 ? `, ${s.spent} more ended themselves` : '';
    const now = s.now !== undefined ? `, ${s.now} part${s.now === 1 ? '' : 's'} now counting those it made` : '';
    lines.push(`${k} ${s.name}: ${s.parts} of ${s.startParts} starting parts alive${spent} (${pct(s.share)} left)${now}, ${s.cores} of ${s.startCores} starting cores, ${s.robots} robot${s.robots === 1 ? '' : 's'} with a core now, ${s.copies} cop${s.copies === 1 ? 'y' : 'ies'} released`);
  }
  for (const d of r.added ?? []) {
    const when = d.at > 0 ? ` at t=${f(d.at)} s` : '';
    const what = d.spot ? `robot ${d.robot ?? 0}${when}, core at (${d.spot.x}, ${f(d.spot.y)}), ${d.alive ? 'core alive at the end' : 'core gone at the end'}` : d.refused !== undefined ? `not placed${when}: ${d.refused}` : `not placed: the match ended before t=${f(d.at)} s`;
    lines.push(`added for ${d.side} (team ${d.team}): ${d.name}, ${what}${d.scriptStops > 0 ? `, ${d.scriptStops} script stop${d.scriptStops === 1 ? '' : 's'}` : ''}`);
  }
  if (r.heat) lines.push(r.heat.a, r.heat.b);
  lines.push(...formatStops(r.scriptCrashes, { a: r.a.name, b: r.b.name }));
  lines.push(...formatPeaks(r.scriptPeaks));
  lines.push(`length: ${f(r.length)} s (${r.ticks} ticks)${r.length < r.seconds ? `, stopped ${GRACE_SECONDS} s after the first loss` : ''}`);
  const t = r.timing;
  lines.push(`time per tick on this machine: ${f(t.avgMs)} ms average, ${f(t.p95Ms)} ms 95th percentile, ${f(t.worstMs)} ms worst (scripts ${f(t.scriptMs)}, the rest ${f(t.restMs)}, ${t.callsPerTick.toFixed(1)} script calls per tick)`);
  if (r.terrain) lines.push(`terrain: ${r.terrain.recipe}, ${r.terrain.cellsLost} cells blown or dug away, ${r.terrain.cellsFilled} filled, ${r.terrain.remeshes} chunk remeshes`);
  for (const sn of (r.snaps ?? []).slice(0, 40)) lines.push(`t=${f(sn.t)} snap robot ${sn.robot} ${sn.a}|${sn.b} at ${Math.round(sn.load)} N of ${Math.round(sn.rating)} N`);
  if ((r.snaps?.length ?? 0) > 40) {
    lines.push(`and ${(r.snaps?.length ?? 0) - 40} more snaps`);
    const per = new Map<number, number>();
    for (const sn of r.snaps ?? []) per.set(Math.floor(sn.t), (per.get(Math.floor(sn.t)) ?? 0) + 1);
    lines.push(`snaps by second: ${[...per].map(([s, n]) => `${s}s ${n}`).join(', ')}`);
  }
  lines.push(`hash: ${r.finalHash}`);
  return lines.join('\n');
}
