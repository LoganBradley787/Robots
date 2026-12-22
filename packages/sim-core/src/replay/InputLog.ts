import type { RobotInput } from '../control/types';

/** World settings changed on a tick (sandbox switches). Part of the simulation, so they are logged. */
export interface WorldChange {
  unlimitedEnergy?: boolean;
  /** Clear debris (M6): every robot nobody can control is removed at the start of the tick. */
  clearDebris?: true;
  /** Robots removed by hand (M16), by id, at the start of the tick before anything else. Only ones that were there. */
  remove?: number[];
  /**
   * Smooth (the app's setting): robots whose scripts sit out this tick, by id, sorted. The app decides from how long
   * scripts take on its machine; the world only takes the list, so a replay skips the same ones. Absent: all run.
   */
  skip?: number[];
  /** The sandbox rule that turns off what smoke clouds and jammers do to sensors (and clouds to beams). */
  noSmokeOrJam?: boolean;
  /** Ion, Faraday rule (an experiment): armor plates shield what is behind them from an ion burst. Absent: off. */
  faraday?: boolean;
  /** World rule: hurt parts work worse (`damage/limp.ts`). Absent in every replay made before it: off. */
  limp?: boolean;
  /** World rule Heat turned on or off (`world/heat.ts`). */
  heat?: boolean;
  /** Stress (prototype): the `structure` rule turned on or off. */
  structure?: boolean;
  /**
   * Robots picked up and put down by hand (the sandbox's Move), in the order it was done, before this tick: each one's
   * reference body (its core's, else its first) put at (x, y) turned to `angle`, standing still (`World.moveRobot`).
   */
  move?: RobotMove[];
  /**
   * Parts taken off robots by hand (`World.stripParts`): each goes quietly, as a sold part does (no blast, no juice),
   * and is lost to its robot, so its repair may make it again. A scene that starts a robot damaged.
   */
  strip?: RobotStrip[];
  /** Terrain: cells painted by hand (the sandbox's Dig and Fill brushes), in the order done (`World.editTerrain`). */
  terrain?: TerrainEdit[];
}

/** One stroke of the terrain brush: cells within `r` of (x, y) made `mat`, a material's char, or ' ' to dig. */
export interface TerrainEdit {
  x: number;
  y: number;
  r: number;
  mat: string;
}

/** Parts taken off one robot by hand (`WorldChange.strip`), by part id. */
export interface RobotStrip {
  robot: number;
  parts: string[];
}

/** One robot put down by hand (`WorldChange.move`). */
export interface RobotMove {
  robot: number;
  x: number;
  y: number;
  angle: number;
}

function cloneChange(w: WorldChange): WorldChange {
  return { ...w, ...(w.remove ? { remove: [...w.remove] } : {}), ...(w.skip ? { skip: [...w.skip] } : {}), ...(w.move ? { move: w.move.map((m) => ({ ...m })) } : {}), ...(w.strip ? { strip: w.strip.map((s) => ({ robot: s.robot, parts: [...s.parts] })) } : {}), ...(w.terrain ? { terrain: w.terrain.map((t) => ({ ...t })) } : {}) };
}

export interface LoggedTick {
  tick: number;
  inputs: RobotInput[];
  world?: WorldChange;
}

function cloneInput(i: RobotInput): RobotInput {
  return { robot: i.robot, pressed: [...i.pressed], released: [...i.released] };
}

/**
 * Sparse per-tick log of every key edge the world consumed, addressed by robot, and every world setting change.
 * Replay = world file + spawns + this. Only edges are stored: held keys and toggles live in each robot's controller.
 */
export class InputLog {
  private readonly entries: LoggedTick[] = [];
  private readonly byTick = new Map<number, LoggedTick>();

  /** Ticks must strictly increase: the log is written once per tick, in order. */
  append(tick: number, inputs: readonly RobotInput[], world?: WorldChange): void {
    const kept = inputs.filter((i) => i.pressed.length > 0 || i.released.length > 0);
    if (kept.length === 0 && world === undefined) return;
    const last = this.entries[this.entries.length - 1];
    if (last && tick <= last.tick) throw new Error(`input log tick ${tick} is not after ${last.tick}`);
    const entry: LoggedTick = { tick, inputs: kept.map(cloneInput) };
    if (world !== undefined) entry.world = cloneChange(world);
    this.entries.push(entry);
    this.byTick.set(tick, entry);
  }

  inputsAt(tick: number): RobotInput[] {
    const entry = this.byTick.get(tick);
    return entry ? entry.inputs.map(cloneInput) : [];
  }

  worldAt(tick: number): WorldChange | undefined {
    const w = this.byTick.get(tick)?.world;
    return w ? cloneChange(w) : undefined;
  }

  get length(): number {
    return this.entries.length;
  }

  toJSON(): LoggedTick[] {
    return this.entries.map((e) => ({ tick: e.tick, inputs: e.inputs.map(cloneInput), ...(e.world ? { world: cloneChange(e.world) } : {}) }));
  }

  static fromJSON(entries: LoggedTick[]): InputLog {
    const log = new InputLog();
    for (const e of entries) log.append(e.tick, e.inputs, e.world);
    return log;
  }
}
