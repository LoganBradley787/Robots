import { InputLog, type LoggedTick, type RobotMove, type RobotStrip, type TerrainEdit } from './InputLog';
import type { RobotInput } from '../control/types';
import { parseWorldFile, type WorldFile } from '../world/WorldFile';
import { World, type SpawnRecord } from '../world/World';
import type { ScriptHost } from '../script/types';
import type { Arena } from '../world/arena';

/**
 * Everything needed to rerun a session exactly (`11`, Replays): the world, the seed, every spawn, every key edge,
 * and the tick and hash it ended on, so a rerun can prove it matched.
 */
export interface ReplayFile {
  format: 1;
  world: WorldFile;
  seed: number;
  /** The match's edge scripts read (`WorldOptions.arena`); absent when the world had none. */
  arena?: Arena;
  spawns: SpawnRecord[];
  inputs: LoggedTick[];
  endTick: number;
  endHash: string;
  /** The git commit that made it, when the host knew (the sim never asks git). Never part of a hash. */
  commit?: string;
  /** That commit had uncommitted changes on top. */
  dirty?: boolean;
}

export class ReplayError extends Error {}

/** Captures the world as it is now. Robots cleared by a reset are not in it: a reset makes a new World. */
export function buildReplay(world: World): ReplayFile {
  return {
    format: 1,
    world: world.file,
    seed: world.seed,
    ...(world.arena ? { arena: { ...world.arena } } : {}),
    spawns: world.spawnLog.map((s) => ({ tick: s.tick, name: s.name, at: { ...s.at }, blueprint: s.blueprint, ...(s.team ? { team: s.team } : {}) })),
    inputs: world.inputLog.toJSON(),
    endTick: world.tick,
    endHash: world.hash(),
  };
}

function obj(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ReplayError(`${path} must be an object`);
  return v as Record<string, unknown>;
}

function int(v: unknown, path: string): number {
  if (!Number.isInteger(v) || (v as number) < 0) throw new ReplayError(`${path} must be a whole number, 0 or more`);
  return v as number;
}

function moveList(v: unknown, path: string): RobotMove[] {
  if (!Array.isArray(v)) throw new ReplayError(`${path} must be a list of moves`);
  return v.map((m, j) => {
    const o = obj(m, `${path}[${j}]`);
    const robot = int(o.robot, `${path}[${j}].robot`);
    if (robot < 1) throw new ReplayError(`${path}[${j}].robot must be 1 or more`);
    for (const k of ['x', 'y', 'angle'] as const) if (typeof o[k] !== 'number' || !Number.isFinite(o[k])) throw new ReplayError(`${path}[${j}].${k} must be a number`);
    return { robot, x: o.x as number, y: o.y as number, angle: o.angle as number };
  });
}

function stripList(v: unknown, path: string): RobotStrip[] {
  if (!Array.isArray(v)) throw new ReplayError(`${path} must be a list of strips`);
  return v.map((m, j) => {
    const o = obj(m, `${path}[${j}]`);
    const robot = int(o.robot, `${path}[${j}].robot`);
    if (robot < 1) throw new ReplayError(`${path}[${j}].robot must be 1 or more`);
    if (!Array.isArray(o.parts) || !o.parts.every((s) => typeof s === 'string')) throw new ReplayError(`${path}[${j}].parts must be a list of part ids`);
    return { robot, parts: [...(o.parts as string[])] };
  });
}

function terrainEdits(v: unknown, path: string): TerrainEdit[] {
  if (!Array.isArray(v)) throw new ReplayError(`${path} must be a list of terrain edits`);
  return v.map((m, j) => {
    const o = obj(m, `${path}[${j}]`);
    for (const k of ['x', 'y', 'r'] as const) if (typeof o[k] !== 'number' || !Number.isFinite(o[k])) throw new ReplayError(`${path}[${j}].${k} must be a number`);
    if (typeof o.mat !== 'string' || o.mat.length !== 1) throw new ReplayError(`${path}[${j}].mat must be one character (a material's, or a space to dig)`);
    return { x: o.x as number, y: o.y as number, r: o.r as number, mat: o.mat };
  });
}

function strings(v: unknown, path: string): string[] {
  if (!Array.isArray(v) || !v.every((s) => typeof s === 'string')) throw new ReplayError(`${path} must be a list of key names`);
  return v as string[];
}

/** Checks a replay file's shape. Blueprints are validated when they are spawned. */
export function parseReplay(raw: unknown): ReplayFile {
  const r = obj(raw, 'replay');
  if (r.format !== 1) throw new ReplayError(`replay format must be 1, got ${JSON.stringify(r.format)}`);
  let world: WorldFile;
  try {
    world = parseWorldFile(r.world);
  } catch (e) {
    throw new ReplayError(`replay world: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!Array.isArray(r.spawns)) throw new ReplayError('replay spawns must be a list');
  if (!Array.isArray(r.inputs)) throw new ReplayError('replay inputs must be a list');
  const spawns: SpawnRecord[] = r.spawns.map((s, i) => {
    const o = obj(s, `spawns[${i}]`);
    const at = obj(o.at, `spawns[${i}].at`);
    if (typeof at.x !== 'number' || typeof at.y !== 'number') throw new ReplayError(`spawns[${i}].at needs numbers x and y`);
    const team = o.team === undefined ? 0 : int(o.team, `spawns[${i}].team`);
    return { tick: int(o.tick, `spawns[${i}].tick`), name: String(o.name ?? ''), at: { x: at.x, y: at.y }, blueprint: o.blueprint, ...(team !== 0 ? { team } : {}) };
  });
  const inputs: LoggedTick[] = r.inputs.map((t, i) => {
    const o = obj(t, `inputs[${i}]`);
    if (!Array.isArray(o.inputs)) throw new ReplayError(`inputs[${i}].inputs must be a list`);
    const world = o.world === undefined ? undefined : obj(o.world, `inputs[${i}].world`);
    if (world && world.unlimitedEnergy !== undefined && typeof world.unlimitedEnergy !== 'boolean') throw new ReplayError(`inputs[${i}].world.unlimitedEnergy must be true or false`);
    if (world && world.structure !== undefined && typeof world.structure !== 'boolean') throw new ReplayError(`inputs[${i}].world.structure must be true or false`);
    if (world && world.noSmokeOrJam !== undefined && typeof world.noSmokeOrJam !== 'boolean') throw new ReplayError(`inputs[${i}].world.noSmokeOrJam must be true or false`);
    if (world && world.faraday !== undefined && typeof world.faraday !== 'boolean') throw new ReplayError(`inputs[${i}].world.faraday must be true or false`);
    if (world && world.limp !== undefined && typeof world.limp !== 'boolean') throw new ReplayError(`inputs[${i}].world.limp must be true or false`);
    if (world && world.heat !== undefined && typeof world.heat !== 'boolean') throw new ReplayError(`inputs[${i}].world.heat must be true or false`);
    if (world && world.clearDebris !== undefined && world.clearDebris !== true) throw new ReplayError(`inputs[${i}].world.clearDebris must be true when present`);
    if (world && world.remove !== undefined && (!Array.isArray(world.remove) || !world.remove.every((id) => Number.isInteger(id) && (id as number) >= 1))) {
      throw new ReplayError(`inputs[${i}].world.remove must be a list of robot ids (whole numbers, 1 or more)`);
    }
    if (world && world.skip !== undefined && (!Array.isArray(world.skip) || !world.skip.every((id) => Number.isInteger(id) && (id as number) >= 1))) {
      throw new ReplayError(`inputs[${i}].world.skip must be a list of robot ids (whole numbers, 1 or more)`);
    }
    const moves = world?.move === undefined ? undefined : moveList(world.move, `inputs[${i}].world.move`);
    const strips = world?.strip === undefined ? undefined : stripList(world.strip, `inputs[${i}].world.strip`);
    const edits = world?.terrain === undefined ? undefined : terrainEdits(world.terrain, `inputs[${i}].world.terrain`);
    return {
      ...(world
        ? {
            world: {
              ...(world.unlimitedEnergy === undefined ? {} : { unlimitedEnergy: world.unlimitedEnergy as boolean }),
              ...(world.clearDebris === true ? { clearDebris: true as const } : {}),
              ...(Array.isArray(world.remove) ? { remove: [...(world.remove as number[])] } : {}),
              ...(Array.isArray(world.skip) ? { skip: [...(world.skip as number[])] } : {}),
              ...(world.noSmokeOrJam === undefined ? {} : { noSmokeOrJam: world.noSmokeOrJam as boolean }),
              ...(world.faraday === undefined ? {} : { faraday: world.faraday as boolean }),
              ...(world.limp === undefined ? {} : { limp: world.limp as boolean }),
              ...(world.heat === undefined ? {} : { heat: world.heat as boolean }),
              ...(world.structure === undefined ? {} : { structure: world.structure as boolean }),
              ...(moves ? { move: moves } : {}),
              ...(strips ? { strip: strips } : {}),
              ...(edits ? { terrain: edits } : {}),
            },
          }
        : {}),
      tick: int(o.tick, `inputs[${i}].tick`),
      inputs: o.inputs.map((x, j) => {
        const e = obj(x, `inputs[${i}].inputs[${j}]`);
        return { robot: int(e.robot, `inputs[${i}].inputs[${j}].robot`), pressed: strings(e.pressed, `inputs[${i}].inputs[${j}].pressed`), released: strings(e.released, `inputs[${i}].inputs[${j}].released`) };
      }),
    };
  });
  if (typeof r.endHash !== 'string') throw new ReplayError('replay endHash must be a string');
  const seed = int(r.seed, 'seed');
  let arena: Arena | undefined;
  if (r.arena !== undefined && r.arena !== null) {
    const a = obj(r.arena, 'arena');
    if (typeof a.x !== 'number' || typeof a.y !== 'number' || !Number.isFinite(a.x) || !Number.isFinite(a.y) || a.x <= 0) throw new ReplayError('replay arena needs numbers x (above 0) and y');
    arena = { x: a.x, y: a.y };
  }
  // Only a label: a bad one reads as unknown, and the replay still runs.
  const commit = typeof r.commit === 'string' && r.commit !== '' ? { commit: r.commit, ...(r.dirty === true ? { dirty: true } : {}) } : {};
  return { format: 1, world, seed, ...(arena ? { arena } : {}), spawns, inputs, endTick: int(r.endTick, 'endTick'), endHash: r.endHash, ...commit };
}

/**
 * Reruns a replay in a fresh world: spawns land before the tick they were made on, inputs go into their tick.
 * `onTick` sees the world after every step (metrics). Robots with scripts need the same kind of `scripts` host the
 * session had. The caller disposes the returned world.
 */
/**
 * Plays a replay into a world made from it (its file, seed and arena), one tick at a time: what was done between ticks
 * (spawns, then the sandbox's changes) goes in before each tick, and the tick's key edges come back to step it with.
 * `runReplay` and the app's `?replay=` both play through this, so the two do the same in the same order. A move and
 * a spawn done in the same pause are put back spawn first: in that order only, they make the bodies they made.
 */
export class ReplayPlayer {
  private readonly log: InputLog;
  private readonly spawns: SpawnRecord[];
  private next = 0;
  readonly replay: ReplayFile;

  constructor(replay: ReplayFile) {
    this.replay = replay;
    this.log = InputLog.fromJSON(replay.inputs);
    this.spawns = [...replay.spawns];
  }

  /** Whether the world has reached the replay's last tick. */
  done(world: World): boolean {
    return world.tick >= this.replay.endTick;
  }

  /** What was done before the world's next tick, done to it; returns that tick's key edges, to step it with. */
  before(world: World): RobotInput[] {
    this.spawnUpTo(world, world.tick);
    const change = this.log.worldAt(world.tick);
    if (change?.unlimitedEnergy !== undefined) world.setUnlimitedEnergy(change.unlimitedEnergy);
    if (change?.noSmokeOrJam !== undefined) world.setNoSmokeOrJam(change.noSmokeOrJam);
    if (change?.faraday !== undefined) world.setFaraday(change.faraday);
    if (change?.limp !== undefined) world.setLimp(change.limp);
    if (change?.heat !== undefined) world.setHeat(change.heat);
    if (change?.structure !== undefined) world.setStructure(change.structure);
    if (change?.clearDebris) world.clearDebris();
    // Before the removals: a robot moved and then removed by hand was moved first.
    for (const m of change?.move ?? []) world.moveRobot(m.robot, m.x, m.y, m.angle);
    for (const s of change?.strip ?? []) world.stripParts(s.robot, s.parts);
    for (const t of change?.terrain ?? []) world.editTerrain(t.x, t.y, t.r, t.mat);
    if (change?.remove) world.removeRobots(change.remove);
    if (change?.skip) world.skipScripts(change.skip);
    return this.log.inputsAt(world.tick);
  }

  /** Spawns made after the last tick (dropped while paused at the end) still belong to the end state. */
  finish(world: World): void {
    this.spawnUpTo(world, Infinity);
  }

  /** The spawns due before the world's next tick, now (a viewer shows the robots before it starts). */
  spawnsNow(world: World): void {
    this.spawnUpTo(world, world.tick);
  }

  private spawnUpTo(world: World, tick: number): void {
    while (this.next < this.spawns.length && (this.spawns[this.next]?.tick ?? Infinity) <= tick) {
      const s = this.spawns[this.next++];
      if (s) world.spawnBlueprint(s.blueprint, s.at, { team: s.team ?? 0 });
    }
  }
}

export async function runReplay(
  replay: ReplayFile,
  onTick?: (world: World) => void,
  scripts?: ScriptHost,
): Promise<{ world: World; hash: string; matches: boolean }> {
  const world = await World.create({ seed: replay.seed, ...(replay.arena ? { arena: replay.arena } : {}), ...(scripts ? { scripts } : {}) }, replay.world);
  const player = new ReplayPlayer(replay);
  while (!player.done(world)) {
    world.step(player.before(world));
    onTick?.(world);
  }
  player.finish(world);
  const hash = world.hash();
  return { world, hash, matches: hash === replay.endHash };
}

/**
 * The state hash after every tick of a replay, first to last (M16). The same replay must give the same list in Node
 * and in every browser: `pnpm sim hashes` saves Node's, and a browser's is compared with it (`01`, Determinism).
 */
export async function replayHashes(replay: ReplayFile, scripts?: ScriptHost): Promise<string[]> {
  const hashes: string[] = [];
  const r = await runReplay(replay, (world) => hashes.push(world.hash()), scripts);
  r.world.dispose();
  return hashes;
}
