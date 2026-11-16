import type { World, WorldEvent } from '@robots/sim-core';

/**
 * The flash counter (`pnpm sim flash`, titan-morph, 2026-11-15): a duel, and for each main robot how much it changed
 * shape. A big rebuild is a busy stretch of making and selling (split from the next by a few quiet seconds) that adds up
 * to `share` of the robot's parts; it also counts the parts it made and sold, which weapons it fired, and its juice over time (on the
 * robot, in the tank, lost). Generic: it reads world events and the juice readout, nothing of any one robot.
 */

export interface FlashOptions {
  /** Share of the robot's parts that makes a burst a big rebuild. */
  share: number;
  /** Seconds between juice samples. */
  every: number;
  /** The opening window, s: what each robot did in its first `window` seconds (0 for none). */
  window?: number;
}

export const FLASH_DEFAULTS: FlashOptions = { share: 0.3, every: 60, window: 300 };

/**
 * What one robot did in the opening window (round 3, Logan: "it just sits there"): its shots by weapon, what it did to
 * the enemy, its heals of hurt parts against parts put back after they broke, and the longest spell with no weapon on
 * the enemy. Filled in tick by tick while the window lasts.
 */
export interface FlashWindow {
  seconds: number;
  cannonShots: number;
  boltDamage: number;
  laserSeconds: number;
  laserDamage: number;
  gunHits: number;
  released: number;
  /** The enemy's main robot: parts at the start and at the window's end, and parts it lost on its main robot. */
  enemyStart: number;
  enemyEnd: number;
  enemyLost: number;
  /** Heals of parts that were hurt (not finishing a part just made), parts made again at a cell that lost one, parts made new. */
  healed: number;
  rebuilt: number;
  madeNew: number;
  partsLost: number;
  /** The longest spell with no laser on the enemy and no shot fired (cannon, gun, missile), and when it began. */
  quiet: number;
  quietFrom: number;
  /** The last shot and the last second watched, for a spell still going when the duel ended. */
  lastFire: number;
  upTo: number;
}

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
  win?: FlashWindow;
}

/** The window's working state for one side, kept off the side so the stats stay plain data. */
interface WindowWork {
  cells: Map<string, string>;
  brokeAt: Map<string, number>;
  fresh: Set<string>;
  lastFire: number;
  laserTicks: number;
  laser0: number;
}

/** Watches a duel tick by tick (the duel's `stop` hook): the two main robots' parts, juice and log lines. */
export class FlashWatch {
  readonly sides: FlashSide[] = [];
  private lastLog = -1;
  private seenEvents = 0;
  private readonly work = new Map<number, WindowWork>();
  private readonly teams: number[] = [];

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
    this.windowTick(world);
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
      this.teams[k] = team;
      const j = world.juice(robot.id);
      const startJuice = j ? j.asIs + j.held + j.building : 0;
      this.sides.push({ name: this.names[k] ?? `robot ${robot.id}`, robot: robot.id, startParts: robot.parts.size, startJuice, parts: [robot.parts.size], juice: [], logs: [] });
    });
    this.sample(world);
  }

  /** The opening window, one tick on. */
  private windowTick(world: World): void {
    const end = this.opts.window ?? 0;
    const t = world.tick * world.dt;
    const events = world.events;
    const from = this.seenEvents;
    this.seenEvents = events.length;
    if (end <= 0 || this.sides.length < 2) return;
    if (t > end + world.dt / 2) return;
    for (const [k, s] of this.sides.entries()) {
      const foe = this.sides[1 - k];
      if (!foe) continue;
      const robot = world.robotById(s.robot);
      const foeTeam = this.teams[1 - k];
      let w = this.work.get(s.robot);
      if (!s.win || !w) {
        s.win = { seconds: end, cannonShots: 0, boltDamage: 0, laserSeconds: 0, laserDamage: 0, gunHits: 0, released: 0, enemyStart: foe.startParts, enemyEnd: foe.startParts, enemyLost: 0, healed: 0, rebuilt: 0, madeNew: 0, partsLost: 0, quiet: 0, quietFrom: 0, lastFire: 0, upTo: 0 };
        w = { cells: new Map(), brokeAt: new Map(), fresh: new Set(), lastFire: t, laserTicks: 0, laser0: world.laserStats(s.robot).damage };
        this.work.set(s.robot, w);
      }
      const win = s.win;
      // Each part's cell, so a part made where one broke counts as put back (made parts get new ids).
      if (robot && (world.tick % 30 === 0 || w.cells.size === 0)) for (const p of robot.parts.values()) w.cells.set(p.id, `${p.x},${p.y}`);
      let fired = false;
      for (let i = from; i < events.length; i++) {
        const e = events[i];
        if (!e) continue;
        if (e.kind === 'cannonFire' && e.robot === s.robot) {
          win.cannonShots++;
          fired = true;
        } else if (e.kind === 'boltHit' && e.by === s.robot && e.robot !== s.robot) win.boltDamage += e.damage;
        else if (e.kind === 'shellHit' && e.by === s.robot && e.robot !== s.robot) {
          win.gunHits++;
          fired = true;
        } else if (e.kind === 'released' && e.robot === s.robot) {
          win.released++;
          fired = true;
        } else if (e.kind === 'partDestroyed' && e.robot !== s.robot && world.robotById(e.robot)?.team === foeTeam) win.enemyLost++;
        else if (e.kind === 'partDestroyed' && e.robot === s.robot) {
          win.partsLost++;
          const cell = w.cells.get(e.part);
          if (cell !== undefined) w.brokeAt.set(cell, t);
        } else if (e.kind === 'partRebuilt' && e.robot === s.robot) {
          const p = robot?.parts.get(e.part);
          const cell = p ? `${p.x},${p.y}` : undefined;
          if (cell !== undefined) w.cells.set(e.part, cell);
          w.fresh.add(e.part);
          if (cell !== undefined && w.brokeAt.has(cell)) {
            win.rebuilt++;
            w.brokeAt.delete(cell);
          } else win.madeNew++;
        } else if (e.kind === 'partHealed' && e.robot === s.robot) {
          if (w.fresh.has(e.part)) w.fresh.delete(e.part);
          else win.healed++;
        }
      }
      for (const b of world.liveBeams()) {
        if (b.robot !== s.robot || b.hitRobot === undefined) continue;
        if (world.robotById(b.hitRobot)?.team === robot?.team) continue;
        w.laserTicks++;
        fired = true;
        break;
      }
      if (fired || t >= end - world.dt / 2) {
        const gap = t - w.lastFire;
        if (gap > win.quiet) {
          win.quiet = gap;
          win.quietFrom = w.lastFire;
        }
        w.lastFire = t;
      }
      win.lastFire = w.lastFire;
      win.upTo = t;
      if (t - w.lastFire > win.quiet) {
        win.quiet = t - w.lastFire;
        win.quietFrom = w.lastFire;
      }
      win.laserSeconds = w.laserTicks * world.dt;
      win.laserDamage = world.laserStats(s.robot).damage - w.laser0;
      // The enemy as the duel counts it: a split can leave its core in a piece with another id, so its team's
      // robots with a live core, the biggest of them.
      let most = 0;
      for (const r of world.robots) if (r.team === foeTeam && world.canControl(r.id)) most = Math.max(most, r.parts.size);
      win.enemyEnd = most;
    }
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
  win?: FlashWindow;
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
  // A big rebuild: a busy stretch (each second with making and selling in the 10 s round it of at least `rest` of its
  // parts) in which what was made and sold adds up to `share` of the most parts the robot had in it. A quiet spell of a
  // few seconds between two changes of form splits them; the repairs of a fight never add up to one.
  const REST = 0.05;
  const busy: boolean[] = [];
  for (let s = 0; s < seconds; s++) {
    let sum = 0;
    for (let k = Math.max(0, s - 4); k <= Math.min(seconds - 1, s + 5); k++) sum += churn[k] ?? 0;
    busy.push(sum >= REST * Math.max(1, side.parts[s] ?? 0));
  }
  const rebuilds: [number, number][] = [];
  for (let s = 0; s < seconds; s++) {
    if (!busy[s]) continue;
    let e = s;
    while (e + 1 < seconds && busy[e + 1]) e++;
    let total = 0;
    let most = 1;
    for (let k = s; k <= e; k++) {
      total += churn[k] ?? 0;
      most = Math.max(most, side.parts[k] ?? 0);
    }
    if (total >= opts.share * most) rebuilds.push([s, e]);
    s = e;
  }
  return { name: side.name, rebuilds, made, sold, startParts: side.startParts, cannon, laserBurns, lasers: lasers.size, gunHits, boltHits, released, juice: side.juice, ...(end !== undefined ? { end } : {}), ...(side.win ? { win: side.win } : {}) };
}

const r0 = (n: number): string => String(Math.round(n));

export function formatFlash(stats: FlashStats, opts: FlashOptions): string {
  const lines: string[] = [];
  lines.push(`flash: ${stats.name}`);
  const spans = stats.rebuilds.map(([a, b]) => `${a}-${b} s`).join(', ');
  lines.push(`  big rebuilds (busy stretches whose making and selling add up to ${Math.round(opts.share * 100)}% of its parts): ${stats.rebuilds.length}${spans ? ` (${spans})` : ''}`);
  const share = stats.startParts > 0 ? (stats.made / stats.startParts).toFixed(2) : '0';
  lines.push(`  parts made ${stats.made} (${share} times its ${stats.startParts} starting parts), sold ${stats.sold}`);
  const used: string[] = [];
  if (stats.cannon > 0) used.push(`cannon ${stats.cannon} shots (${stats.boltHits} bolt hits)`);
  if (stats.laserBurns > 0) used.push(`laser ${stats.laserBurns} burns from ${stats.lasers} lasers`);
  if (stats.gunHits > 0) used.push(`gun ${stats.gunHits} shell hits`);
  if (stats.released > 0) used.push(`missiles ${stats.released} let go from its bays`);
  lines.push(`  weapons fired: ${used.length > 0 ? used.join(', ') : 'none'}`);
  if (stats.end !== undefined) lines.push(`  its main core: ${stats.end}`);
  const w = stats.win;
  if (w) {
    const pct = w.enemyStart > 0 ? Math.round((100 * (w.enemyStart - w.enemyEnd)) / w.enemyStart) : 0;
    lines.push(`  first ${w.seconds} s:`);
    lines.push(`    shots: cannon ${w.cannonShots} (${r0(w.boltDamage)} damage to others), laser ${w.laserSeconds.toFixed(1)} s on the enemy (${r0(w.laserDamage)} damage), gun ${w.gunHits} shell hits, missiles ${w.released}`);
    lines.push(`    the enemy: lost ${w.enemyLost} parts, its robot with a core had ${w.enemyStart} parts then ${w.enemyEnd} (${pct}% down, its own repairs counted)`);
    lines.push(`    its parts: ${w.healed} heals of hurt parts, ${w.rebuilt} put back after they broke (${w.partsLost} broke), ${w.madeNew} made new`);
    lines.push(`    longest spell with no weapon on the enemy: ${w.quiet.toFixed(1)} s (from t=${w.quietFrom.toFixed(1)} s)`);
  }
  lines.push('  juice:     t   on robot      tank      lost');
  for (const j of stats.juice) lines.push(`        ${r0(j.t).padStart(6)} ${r0(j.onRobot).padStart(10)} ${r0(j.tank).padStart(9)} ${r0(j.lost).padStart(9)}`);
  return lines.join('\n');
}
