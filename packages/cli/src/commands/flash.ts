import type { World, WorldEvent } from '@robots/sim-core';

/**
 * The flash counter (`pnpm sim flash`, titan-morph, 2026-11-15): a duel, and for each main robot how much it changed
 * shape. A big rebuild is a stretch of time in which more than `share` of the robot's parts were made or sold within
 * `window` seconds; it also counts the parts it made and sold, which weapons it fired, and its juice over time (on the
 * robot, in the tank, lost). Generic: it reads world events and the juice readout, nothing of any one robot.
 */

export interface FlashOptions {
  /** Seconds a burst of making and selling is counted over. */
  window: number;
  /** Share of the robot's parts that makes a burst a big rebuild. */
  share: number;
  /** Seconds between juice samples. */
  every: number;
}

export const FLASH_DEFAULTS: FlashOptions = { window: 30, share: 0.3, every: 60 };

export interface JuiceSample {
  t: number;
  onRobot: number;
  tank: number;
  lost: number;
}

/** One main robot as the watch follows it: its id, the parts it has each second, its juice now and then, its log. */
export interface FlashSide {
  name: string;
  robot: number;
  startParts: number;
  startJuice: number;
  /** Parts on the robot at each whole second, from 0. */
  parts: number[];
  juice: JuiceSample[];
  logs: { t: number; script: string; text: string }[];
}

/** Watches a duel tick by tick (the duel's `stop` hook): the two main robots' parts, juice and log lines. */
export class FlashWatch {
  readonly sides: FlashSide[] = [];
  private lastLog = -1;

  private readonly names: readonly [string, string];
  private readonly opts: FlashOptions;

  constructor(names: readonly [string, string], opts: FlashOptions) {
    this.names = names;
    this.opts = opts;
  }

  tick(world: World): void {
    if (this.sides.length === 0) this.start(world);
    const perSecond = Math.max(1, Math.round(1 / world.dt));
    if (world.tick % perSecond === 0) {
      for (const s of this.sides) s.parts.push(world.robotById(s.robot)?.parts.size ?? 0);
    }
    if (world.tick % Math.max(1, Math.round(this.opts.every / world.dt)) === 0) this.sample(world);
    // Log lines are kept in one rolling list: take the new ones of the main robots.
    const logs = world.scriptLogs;
    let i = logs.length;
    while (i > 0 && (logs[i - 1]?.tick ?? -1) > this.lastLog) i--;
    for (; i < logs.length; i++) {
      const l = logs[i];
      if (!l) continue;
      const side = this.sides.find((s) => s.robot === l.robot);
      if (side) side.logs.push({ t: l.tick * world.dt, script: l.script, text: l.text });
      this.lastLog = Math.max(this.lastLog, l.tick);
    }
  }

  /** The two main robots: on each team, the one with the most parts when the duel starts. */
  private start(world: World): void {
    [0, 1].forEach((team, k) => {
      const robot = world.robots.filter((r) => r.team === team).sort((a, b) => b.parts.size - a.parts.size)[0];
      if (!robot) return;
      const j = world.juice(robot.id);
      const startJuice = j ? j.asIs + j.held + j.building : 0;
      this.sides.push({ name: this.names[k] ?? `robot ${robot.id}`, robot: robot.id, startParts: robot.parts.size, startJuice, parts: [robot.parts.size], juice: [], logs: [] });
    });
    this.sample(world);
  }

  private sample(world: World): void {
    for (const s of this.sides) {
      const j = world.robotById(s.robot) ? world.juice(s.robot) : undefined;
      const onRobot = j ? j.asIs : 0;
      const tank = j ? j.held + j.building : 0;
      s.juice.push({ t: world.tick * world.dt, onRobot, tank, lost: Math.max(0, s.startJuice - onRobot - tank) });
    }
  }
}

export interface FlashStats {
  name: string;
  /** Big rebuilds: [start, end] seconds of each. */
  rebuilds: [number, number][];
  made: number;
  sold: number;
  startParts: number;
  /** Weapons it used: cannon shots, laser burns started and the lasers that burnt, gun hits, bolts that hit, copies its bays let go. */
  cannon: number;
  laserBurns: number;
  lasers: number;
  gunHits: number;
  boltHits: number;
  released: number;
  juice: JuiceSample[];
  /** How its main core ended, if it did: destroyed (and when), or the robot fell off the world. */
  end?: string;
}

/** The numbers for one side, from the world's events and what the watch saw. */
export function flashStats(events: readonly WorldEvent[], side: FlashSide, dt: number, opts: FlashOptions): FlashStats {
  const id = side.robot;
  const seconds = side.parts.length;
  const churn = new Array<number>(seconds + 1).fill(0);
  let made = 0;
  let sold = 0;
  let cannon = 0;
  let laserBurns = 0;
  const lasers = new Set<string>();
  let gunHits = 0;
  let boltHits = 0;
  let released = 0;
  let end: string | undefined;
  for (const e of events) {
    if (e.kind === 'fell' && e.robot === id && e.core) end = `fell off the end of the world at t=${(e.tick * dt).toFixed(2)} s`;
    if (e.kind === 'partDestroyed' && e.robot === id && e.partType === 'core' && end === undefined) end = `core destroyed at t=${(e.tick * dt).toFixed(2)} s, at (${e.x.toFixed(0)}, ${e.y.toFixed(0)})`;
    const at = Math.min(seconds, Math.floor(e.tick * dt));
    if (e.kind === 'partRebuilt' && e.robot === id) {
      made++;
      churn[at] = (churn[at] ?? 0) + 1;
    } else if (e.kind === 'partScrapped' && e.robot === id) {
      sold++;
      churn[at] = (churn[at] ?? 0) + 1;
    } else if (e.kind === 'cannonFire' && e.robot === id) cannon++;
    else if (e.kind === 'laserBurn' && e.by === id) {
      laserBurns++;
      lasers.add(e.laser);
    } else if (e.kind === 'shellHit' && e.by === id) gunHits++;
    else if (e.kind === 'boltHit' && e.by === id) boltHits++;
    else if (e.kind === 'released' && e.robot === id) released++;
  }
  // Each second: what was made and sold in the window up to it, over the most parts the robot had in that window.
  const w = Math.max(1, Math.round(opts.window));
  const big: boolean[] = [];
  let sum = 0;
  for (let s = 0; s < seconds; s++) {
    sum += churn[s] ?? 0;
    if (s - w >= 0) sum -= churn[s - w] ?? 0;
    let most = 1;
    for (let k = Math.max(0, s - w); k <= s; k++) most = Math.max(most, side.parts[k] ?? 0);
    big.push(sum / most >= opts.share);
  }
  // Runs of such seconds are one rebuild each; two runs closer than half a window are one.
  const rebuilds: [number, number][] = [];
  for (let s = 0; s < big.length; s++) {
    if (!big[s]) continue;
    let e = s;
    while (e + 1 < big.length && big[e + 1]) e++;
    const last = rebuilds[rebuilds.length - 1];
    // A run is credited from the start of its window, when the making began.
    const from = Math.max(0, s - w);
    if (last && from - last[1] < w / 2) last[1] = e;
    else rebuilds.push([from, e]);
    s = e;
  }
  return { name: side.name, rebuilds, made, sold, startParts: side.startParts, cannon, laserBurns, lasers: lasers.size, gunHits, boltHits, released, juice: side.juice, ...(end !== undefined ? { end } : {}) };
}

const r0 = (n: number): string => String(Math.round(n));

export function formatFlash(stats: FlashStats, opts: FlashOptions): string {
  const lines: string[] = [];
  lines.push(`flash: ${stats.name}`);
  const spans = stats.rebuilds.map(([a, b]) => `${a}-${b} s`).join(', ');
  lines.push(`  big rebuilds (over ${Math.round(opts.share * 100)}% of its parts made or sold within ${opts.window} s): ${stats.rebuilds.length}${spans ? ` (${spans})` : ''}`);
  const share = stats.startParts > 0 ? (stats.made / stats.startParts).toFixed(2) : '0';
  lines.push(`  parts made ${stats.made} (${share} times its ${stats.startParts} starting parts), sold ${stats.sold}`);
  const used: string[] = [];
  if (stats.cannon > 0) used.push(`cannon ${stats.cannon} shots (${stats.boltHits} bolt hits)`);
  if (stats.laserBurns > 0) used.push(`laser ${stats.laserBurns} burns from ${stats.lasers} lasers`);
  if (stats.gunHits > 0) used.push(`gun ${stats.gunHits} shell hits`);
  if (stats.released > 0) used.push(`missiles ${stats.released} let go from its bays`);
  lines.push(`  weapons fired: ${used.length > 0 ? used.join(', ') : 'none'}`);
  if (stats.end !== undefined) lines.push(`  its main core: ${stats.end}`);
  lines.push('  juice:     t   on robot      tank      lost');
  for (const j of stats.juice) lines.push(`        ${r0(j.t).padStart(6)} ${r0(j.onRobot).padStart(10)} ${r0(j.tank).padStart(9)} ${r0(j.lost).padStart(9)}`);
  return lines.join('\n');
}
