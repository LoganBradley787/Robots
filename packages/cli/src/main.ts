import { parseKeyTimeline, parseRecipe, parseWorldFile, TimelineError, withTerrain, type KeyPress, type World, type WorldFile } from '@robots/sim-core';
import { terrainCommand } from './commands/terrain';
import { gitBuild } from './gitBuild';
import { BLUEPRINT_DIR, DEFAULT_WORLD, loadBlueprintFile, readBlueprint, readJson, REPO_ROOT, resolveBlueprint, resolveReplay, resolveUserPath } from './blueprintFiles';
import { formatReport, InvalidBlueprint, runSim } from './commands/run';
import { checkDeterminism } from './commands/determinism';
import { validateWithScripts } from './commands/validate';
import { showStress } from './commands/showStress';
import { showBlueprint, showDocked } from './commands/show';
import { tune } from './commands/tune';
import { formatBuilds, formatReplay, replayCommand, savedBuild } from './commands/replay';
import { placeCommand } from './commands/place';
import { mirrorCommand } from './commands/mirror';
import { formatParts, partRows } from './commands/parts';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { defaultRegistry, isRotation, orientRaw, parseReplay, type ReplayFile, type Rotation } from '@robots/sim-core';
import { parseTeam } from './spawnSpec';
import { parseDrop } from './drops';
import { flagProblem } from './flags';
import { bench, BENCH_SCENES, formatBench, type BenchScene } from './commands/bench';
import { DEFAULT_BOUNDS, defaultDuelWorld, duel, DuelStopped, formatDuel, parseAdd, SpawnRefused, type Bounds, type DuelAdd, type DuelEntry, type DuelReport } from './commands/duel';
import { createV8Host } from './v8Host';
import { FLASH_DEFAULTS, FlashWatch, flashStats, formatFlash, type FlashOptions } from './commands/flash';
import { cachedDuels } from './commands/duelCache';
import { defaultWorkers, DuelPool } from './duelPool';
import { DEFAULT_CHECK_EVERY, spotCheckCount, spotCheckSummary, spotChecked } from './spotCheck';
import { formatResults, parseRoster, rankingTable, runTournament, speedTable, type Engine } from './commands/tournament';
import { compareTickHashes, formatTickHashes, HASH_SCENES, readTickHashes, sceneReplay, tickHashes, type HashScene, type TickHashes } from './commands/hashes';

const USAGE = `robots sim <command> <blueprint> [flags]

<blueprint> is a name in blueprints/ (car) or a path to a .json file.

commands
  run <bp>           spawn the blueprint and simulate. Prints robot A (the blueprint) once per second, then
                     what happened in order (keys, decouplers, pieces breaking off and waking, parts lost,
                     explosions, script log() lines and crashes), every piece's final state by letter, and a
                     side view of every piece's path over the ground and boxes
  show <bp>          print the grid, legend, mass, center of mass, body structure, and every core's controls
  parts              print every part: builder key, legend tokens, mass, health, faces, power, what it does
  validate <bp>      print validator issues; exit 1 on errors. A script file that is not next to the
                     blueprint is an error here and for show, run, determinism, duel and tournament. Also
                     warns about a script that would stop at t=0 (it does not compile, has no tick()) and
                     about set() and get() on a tag or channel written as a plain string that reaches nothing
  determinism <bp>   run twice and compare final hashes (exit 1 on mismatch)
  replay <file>      rerun a replay saved from the app (a path, or a name in replays/) and check it; says
                     which commit made it, and warns when this checkout is not that build
                     ends in the same state (exit 1 on mismatch)
  hashes <arena|battle|replay> [--seconds <n>] [--save <file>] [--against <file>] [--engine quickjs|v8 [--guard]]
                     the state hash after every tick (M16), to prove another engine reaches the same bits:
                     arena (a laser tower and a truck against a many-gun drone and a drone, 21 s), battle
                     (the Sandbox menu's 6 against 6, 20 s), or a replay file. Prints the tick count, the
                     last hash, and one digest of them all. --save writes the replay with every hash, for a
                     browser to run (docs/design/01-architecture.md, Determinism); --against reruns a file
                     saved that way (no scene needed) and names the first tick that differs (exit 1)
  tune               measure the driving targets on test robots
  place <target> <source> --at x,y [--rot 90] [--mirror] [--save <name>] [--force]
                     place a copy of <source> on <target> with its root part at cell (x, y) of <target>'s
                     grid (x right, y up, the bottom row is y 0), as the builder's Blueprints palette does.
                     Prints the result's json (notes go to stderr, so > file.json is clean). --save <name>
                     writes blueprints/<name>.json and its scripts as files; --save <path>.json writes them
                     there instead (a drafts folder). --force replaces an existing file. A result that does not
                     validate is not saved (exit 1)
  bench [scene] [--n <count>] [--seconds <n>] [--engine quickjs|v8 [--guard]] [--json]
                     time ticks on this machine (M9): hover (missile-drone-10prop hovering, 1 to 100 of
                     them, the default), big (one flying-silo), battle (enemy drones, team 1 against team 2,
                     --n per side), debris (500 loose parts, no scripts), remote (30, 60, 100 remote wasps
                     flown by one relay's script) and solo (as many wasps each flying itself). Prints ms per tick split into
                     scripts and the rest, and each run's final hash
  mirror <bp> [--axis <half cells>] [--save <name>] [--force]
                     print the blueprint flipped left to right (x becomes axis - x; the default axis keeps it
                     in place). --save works as for place
  terrain show <recipe>   print an ASCII thumbnail of a terrain (1 character per 8 by 4 m) and its
                     materials. A recipe is flat[:w<width m>][:d<depth m>] (default flat = flat:w2000:d40):
                     flat dirt you can dig, its top at y 0, bedrock under it. Cells never fall.
                     terrain save <recipe> --save <name> writes worlds/<name>.json with the grid baked in.
                     run, determinism, duel, flash and tournament take --terrain <recipe> (the world with
                     that dirt band in place of the plain ground there)
  duel <a> <b> [--ya <m>] [--yb <m>] [--x <m>] [--seed <n>] [--seconds <n>] [--world <path>] [--bounds <x>,<y>] [--no-smoke-jam] [--heat]
                     [--add <bp>@<x>[,<y>][,team=<a|b|0|1>][,at=<s>][,flip=<0|1>]] [--engine quickjs|v8 [--guard]] [--json]
                     a match between two robots that run themselves (the rules: tournaments/README.md), in
                     worlds/arena.json: <a> with its main core at x -400 on team 0, <b> at x 400 on team 1 and
                     flipped, every script on, no keys (--x 150: at -150 and 150 instead). --ya and --yb are the main cores' heights (default: on
                     the ground; at most 150; one too low for the robot, like 0, puts it on the ground). A side
                     loses when its main core is destroyed, or goes out of bounds: past x -1000 or 1000 or above
                     y 250 (--bounds 800,200 for others, --bounds off for none: then, without --world, the
                     arena's ground is 80 km wide, not 4, so no one falls off its end). Other cores, and copies
                     its fabricator bays make, do not count. Runs --seconds (default 240) or until 2 s after a
                     loss; both lost by then is a draw, and so is time running out. Prints a row every 10 s
                     (starting cores alive, starting parts left, robots with a core per team), who won and why,
                     every script that stopped (which, on which robot, when, why), and ms per tick as bench
                     does; exit 1 when a spawn spot is refused.
                     Scripts read the bounds as the global arena ({ x, y }; null with --bounds off), and
                     where the ground ends as the global ground ({ x, y }: its top at y, from -x to x).
                     --add places another robot for side a (team 0) or b (team 1, the default) with its core
                     at x (and height y; on the ground without it), at seconds into the match (default 0),
                     facing the middle unless flip= says (1 faces left). One at 0 is placed before the two
                     main robots, so they are not robots 1 and 2. Repeat it for more. Added robots never
                     decide the match and are left out of the sides' counts; the report lists each:
                     --add enemy-gun-drone@-700,30,team=b,at=60
                     --engine v8 (the default, also for tournament) runs the scripts on Node's V8 with
                     QuickJS's own libm, about 1.6x faster on titans; a duel where a script throws or hangs is
                     run again on QuickJS. --engine quickjs runs them as the browser does. Not proven to match
                     QuickJS: a script near its budget, memory or stack limit can end differently
                     (packages/cli/src/v8Host.ts). V8 counts no budget; a QuickJS duel prints each script's
                     busiest call and warns past half its budget. --guard (with --engine v8) runs the browser's
                     Fast scripts host: a loop counter stops runaway scripts (its units are about a third of QuickJS's)
  flash <a> <b> [the duel's flags] [--share <0..1>] [--every <s>] [--window <s>] [--logs]
                     the flash counter (titan-morph): runs the duel exactly as duel does and prints it, then for
                     each main robot how much it changed shape: big rebuilds (busy stretches of making and selling,
                     split by a few quiet seconds, that add up to --share (0.3) of its parts), parts made and sold, which weapons
                     it fired, and its juice every --every (60) s: on the robot, in the tank (builds under way
                     included), and lost. For the first --window (300) s (0 for none): shots by weapon, the
                     enemy's parts lost, heals of hurt parts against parts put back after breaking, and the
                     longest spell with no weapon on the enemy. --logs also prints both robots' script log lines
  tournament <roster.json> [--seeds 1,2,3] [--seconds 240] [--workers <n>] [--out <dir>] [--only <name>]
                     [--world <path>] [--bounds <x>,<y>] [--speed-seconds <n>] [--add <as for duel>] [--fresh]
                     [--engine quickjs|v8] [--check-every <n>]
                     every pair of the roster's titans ({ "titans": [{ "name": "titan-x", "y": 40 }] }, y
                     optional) duels on each seed, both ways round, --workers at once on worker threads
                     (default: cores minus 1, at most 4; --jobs is its old name). Results are the same for any
                     --workers.
                     First each titan meets a copy of itself, one at a time, as its speed check (average at
                     most 16 ms per tick; a 95th percentile over 33 is a warning). Writes results.json and
                     results.md (ranking with 1 point a win and a half a draw, pair by pair, speed, what beat
                     each titan, scripts that stopped) to --out (default tournaments/out). --only <name> runs
                     just that titan's pairings. --add (repeatable) is passed to every duel, speed checks too.
                     A duel already run with the same code, robots, scripts and settings is not run again: its
                     result is kept in ~/.cache/robots-sim/duels (shared by worktrees). --fresh runs them all.
                     --engine v8 (the default) runs the scripts on V8 (as for duel) with a spot check: 1 duel in --check-every
                     (default 20, 0 for none) of those run fresh is run again on QuickJS and compared tick by
                     tick. One that ends differently is printed (SPOT CHECK FAILED: both hashes, the tick they
                     part), keeps the QuickJS result, and the run exits 1: the unchecked V8 results are not
                     trusted

flags (for run and determinism unless a command lists its own; a flag a command does not read is refused, exit 2)
  --world <path>     world json (default: worlds/flat.json; for duel and tournament, worlds/arena.json, its
                     ground 80 km wide with --bounds off)
  --seconds <n>      simulated seconds (default: 5)
  --seed <n>         world seed (default: 1)
  --x <n> --y <n>    where the core lands (default: the world spawn point)
  --keys <timeline>  keys to press, in seconds from the start: "d:0-3, a:3.5-4, w:5" (w:5 is a tap),
                     or a .json file like [{ "key": "d", "down": 0, "up": 3 }]
  --unlimited        unlimited energy from the start
  --heat             the world rule Heat from the start: lasers and guns warm as they work and slow past half
                     full (a laser's beam weakens, a gun fires slower), down to nothing when full; radiators on
                     the robot cool them (also for duel and flash). run prints its weapons' heat every second
  --structure        the structure rule (stress, prototype): seams carry loads, crack and snap
  --no-smoke-jam     the Sandbox rule "Smoke and jammers do nothing" from the start: smoke clouds and jammers
                     still go off, but blind, hide and weaken nothing (also for duel)
  --limp on|off      the world rule Limping (off by default): hurt parts push, turn, aim and see worse, hurt
                     thrusters sputter, hurt batteries leak (also for duel and flash)
  --faraday on|off   ion experiment (off by default): armor plates shield what is behind them from an ion burst,
                     as seen from where it landed (also for duel and flash)
  --team <team>      the robot's team: yours (0, the default), enemy (1), or a number
  --flip             deploy the robot flipped left to right (around its core)
  --rot <deg>        deploy it turned 90, 180, or 270 degrees counterclockwise (after --flip)
  --drop <bp>@<t>:<x>,<y>[:enemy][:flip][:rot90]
                     also spawn blueprint <bp> at t seconds with its root at (x, y), e.g. a bomb on the robot:
                     --drop bomb@2:3,6 (repeat for more). Suffixes set its team (enemy, yours, team2) and
                     facing: --drop enemy-drone@0:80,20:enemy:flip
  --json             print the run report as json`;

/** Flags that never take a value, so `--json run` does not swallow the command. */
const BOOLEAN_FLAGS = new Set(['json', 'unlimited', 'no-smoke-jam', 'heat', 'structure', 'stress', 'mirror', 'force', 'help', 'flip', 'logs']);

function parseArgs(argv: string[]): { positional: string[]; flags: Map<string, string>; drops: string[]; adds: string[] } {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  const drops: string[] = [];
  const adds: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? '';
    if (a.startsWith('--')) {
      const next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(a.slice(2)) && next !== undefined && !next.startsWith('--')) {
        if (a === '--drop') drops.push(next);
        else if (a === '--add') adds.push(next);
        else flags.set(a.slice(2), next);
        i++;
      } else if (a === '--drop') {
        throw new Error('--drop needs a value like bomb@2:3,6 (blueprint@seconds:x,y)');
      } else if (a === '--add') {
        throw new Error('--add needs a value like car@-600,team=b,at=60 (blueprint@x[,y][,team=a|b][,at=seconds][,flip=0|1])');
      } else {
        flags.set(a.slice(2), 'true');
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags, drops, adds };
}

function numberFlag(flags: Map<string, string>, key: string, fallback: number): number {
  const raw = flags.get(key);
  if (raw === undefined) return fallback;
  const v = raw.trim() === '' ? Number.NaN : Number(raw);
  if (!Number.isFinite(v)) throw new Error(`--${key} must be a number, got ${raw}`);
  return v;
}

function seedFlag(flags: Map<string, string>): number {
  const v = numberFlag(flags, 'seed', 1);
  if (!Number.isInteger(v) || v < 0 || v > 0xffffffff) throw new Error(`--seed must be an integer from 0 to 4294967295, got ${v}`);
  return v;
}

function keysFlag(flags: Map<string, string>): KeyPress[] | undefined {
  const raw = flags.get('keys');
  if (raw === undefined) return undefined;
  return parseKeyTimeline(raw.trim().endsWith('.json') ? readJson(resolveUserPath(raw.trim())) : raw);
}

function loadWorld(flags: Map<string, string>, base?: () => WorldFile): WorldFile {
  const p = flags.get('world');
  const file = p === undefined && base ? base() : parseWorldFile(readJson(p === undefined ? DEFAULT_WORLD : resolveUserPath(p)));
  // Terrain: `--terrain flat` generates a terrain band into the world and bakes it in.
  const t = flags.get('terrain');
  return t === undefined ? file : withTerrain(file, t);
}

/**
 * ROBOTS_STRESS_TIME=1: times the structure rule's own pass (`World.runStructure`) and the whole world step in CPU
 * time (`process.threadCpuUsage`, so other work on a shared machine does not count) and prints both per tick at the end, to
 * stderr. With the rule off only the step is timed.
 */
async function timeStructure(): Promise<void> {
  if (!process.env.ROBOTS_STRESS_TIME) return;
  const { World: W } = await import('@robots/sim-core');
  const proto = W.prototype as unknown as { runStructure: () => void; step: (...a: unknown[]) => unknown };
  const run = proto.runStructure;
  const step = proto.step;
  // This thread's CPU time (V8's compiler and GC threads left out), where Node has it.
  const thread = (process as unknown as { threadCpuUsage?: () => NodeJS.CpuUsage }).threadCpuUsage;
  const cpu = (): number => {
    const u = thread ? thread.call(process) : process.cpuUsage();
    return (u.user + u.system) / 1000;
  };
  let ms = 0;
  let calls = 0;
  let stepMs = 0;
  let steps = 0;
  proto.runStructure = function (this: unknown): void {
    const t0 = cpu();
    run.call(this);
    ms += cpu() - t0;
    calls += 1;
  };
  proto.step = function (this: unknown, ...a: unknown[]): unknown {
    const t0 = cpu();
    const out = step.apply(this, a);
    stepMs += cpu() - t0;
    steps += 1;
    return out;
  };
  process.on('exit', () => process.stderr.write(`cpu per tick: step ${(stepMs / Math.max(1, steps)).toFixed(3)} ms over ${steps} ticks; structure pass ${(ms / Math.max(1, calls)).toFixed(3)} ms (${calls} ticks, ${stepMs > 0 ? ((100 * ms) / stepMs).toFixed(1) : '0'}% of the step)\n`));
}

async function main(): Promise<number> {
  await timeStructure();
  const { positional, flags, drops: dropArgs, adds } = parseArgs(process.argv.slice(2));
  const [command = '', bpArg] = positional;
  if (command === '' || command === 'help' || flags.has('help')) {
    console.log(USAGE);
    return 0;
  }
  // A flag the command does not read is refused, never ignored (review T3).
  const problem = flagProblem(command, [...flags.keys(), ...(dropArgs.length > 0 ? ['drop'] : []), ...(adds.length > 0 ? ['add'] : [])]);
  if (problem !== undefined) {
    console.error(`${problem}\npnpm sim help lists every command and flag`);
    return 2;
  }
  if (command === 'replay') {
    if (bpArg === undefined) {
      console.error('replay needs a replay file, like replays/2026-09-23-1512-car.json');
      return 2;
    }
    const raw = readJson(resolveReplay(bpArg));
    const here = gitBuild(REPO_ROOT);
    // Before the rerun: a long one on the wrong build is what this is here to save.
    if (!flags.has('json')) console.log(formatBuilds(savedBuild(parseReplay(raw)), here).join('\n'));
    const r = await replayCommand(raw, here);
    console.log(flags.has('json') ? JSON.stringify(r, null, 2) : formatReplay(r));
    return r.matches ? 0 : 1;
  }
  if (command === 'tune') {
    console.log(await tune());
    return 0;
  }
  if (command === 'place') return place(positional, flags);
  if (command === 'parts') {
    const rows = partRows(defaultRegistry());
    console.log(flags.has('json') ? JSON.stringify(rows, null, 2) : formatParts(rows));
    return 0;
  }
  if (command === 'mirror') return mirror(positional, flags);
  if (command === 'bench') return benchCommand(positional, flags);
  if (command === 'hashes') return hashesCommand(positional, flags);
  if (command === 'duel') return duelCommand(positional, flags, adds);
  if (command === 'flash') return duelCommand(positional, flags, adds, true);
  if (command === 'tournament') return tournamentCommand(positional, flags, adds);
  if (command === 'terrain') return terrainCommand(positional.slice(1), flags);
  if (!['run', 'show', 'validate', 'determinism'].includes(command)) {
    console.log(USAGE);
    return 2;
  }
  if (bpArg === undefined) {
    console.error(`${command} needs a blueprint name or path\n`);
    console.log(USAGE);
    return 2;
  }
  const raw = loadBlueprintFile(bpArg);
  // show and validate read the file as written and take no flags; run and determinism deploy it flipped or turned (M8).
  if (command === 'show') {
    // Combine: `--docked` shows the robot with the guests it starts with docked in, as it spawns.
    const s = flags.has('docked') ? showDocked(raw) : showBlueprint(raw);
    console.log(s.text);
    if (s.ok && flags.has('stress')) console.log(await showStress(raw));
    return s.ok ? 0 : 1;
  }
  if (command === 'validate') {
    const v = await validateWithScripts(raw);
    console.log(v.text);
    return v.ok ? 0 : 1;
  }

  const rot = flags.has('rot') ? numberFlag(flags, 'rot', 0) : 0;
  if (!isRotation(rot)) {
    console.error(`--rot must be 0, 90, 180, or 270, got ${rot}`);
    return 2;
  }
  const blueprint = orientRaw(raw, { flip: flags.has('flip'), rot }, defaultRegistry());
  const team = flags.has('team') ? parseTeam(flags.get('team') ?? '') : 0;

  const seconds = numberFlag(flags, 'seconds', 5);
  const seed = seedFlag(flags);
  const file = loadWorld(flags);
  const at = flags.has('x') || flags.has('y') ? { x: numberFlag(flags, 'x', file.spawn.x), y: numberFlag(flags, 'y', file.spawn.y) } : undefined;
  let keys: KeyPress[] | undefined;
  try {
    keys = keysFlag(flags);
  } catch (e) {
    if (e instanceof TimelineError) {
      console.error(`--keys: ${e.message}`);
      return 2;
    }
    throw e;
  }
  const drops = dropArgs.map(parseDrop);
  for (const d of drops) {
    if (d.t < 0) throw new Error(`--drop ${d.name}: the time must not be negative`);
    if (d.t >= seconds) console.error(`warning: --drop ${d.name} at ${d.t} s is after the run ends (${seconds} s), so it never lands`);
  }
  const opts = { seconds, seed, ...(team !== 0 ? { team } : {}), ...(at ? { at } : {}), ...(keys ? { keys } : {}), ...(flags.has('unlimited') ? { unlimited: true } : {}), ...(flags.has('no-smoke-jam') ? { noSmokeOrJam: true } : {}), ...limpFlag(flags), ...onFlag(flags, 'faraday'), ...(flags.has('heat') ? { heat: true } : {}), ...(flags.has('structure') ? { structure: true } : {}), ...(drops.length > 0 ? { drops } : {}) };

  try {
    if (command === 'run') {
      const report = await runSim(file, blueprint, opts);
      console.log(flags.has('json') ? JSON.stringify(report, null, 2) : formatReport(report));
      return 0;
    }
    const d = await checkDeterminism(file, blueprint, opts);
    console.log(`run A: ${d.hashA}`);
    console.log(`run B: ${d.hashB}`);
    console.log(d.equal ? `DETERMINISTIC over ${d.ticks} ticks` : 'MISMATCH: the simulation is not deterministic');
    return d.equal ? 0 : 1;
  } catch (e) {
    if (e instanceof InvalidBlueprint) {
      console.log(e.message);
      return 1;
    }
    throw e;
  }
}

async function hashesCommand(positional: string[], flags: Map<string, string>): Promise<number> {
  const arg = positional[1];
  const againstPath = flags.get('against');
  const against = againstPath === undefined ? undefined : readTickHashes(resolveUserPath(againstPath));
  let replay: ReplayFile;
  if (arg === undefined) {
    if (!against) {
      console.error(`hashes needs ${HASH_SCENES.join(', ')}, or a replay file (or --against <file> to rerun a saved one)`);
      return 2;
    }
    replay = against.replay;
  } else if ((HASH_SCENES as readonly string[]).includes(arg)) {
    const seconds = flags.has('seconds') ? numberFlag(flags, 'seconds', 1) : undefined;
    if (seconds !== undefined && seconds <= 0) {
      console.error(`--seconds must be more than 0, got ${seconds}`);
      return 2;
    }
    replay = await sceneReplay(arg as HashScene, seconds);
  } else replay = parseReplay(readJson(resolveReplay(arg)));
  const engine = engineFlag(flags);
  if (engine === null) return 2;
  const v8 = engine === 'v8' ? await createV8Host({ guard: flags.has('guard') }) : undefined;
  const here: TickHashes = await tickHashes(replay, v8, v8 ? 'V8 scripts' : undefined);
  console.log(formatTickHashes(here));
  if (v8?.unsure !== undefined) console.log(`V8 is unsure of this run: ${v8.unsure}`);
  const save = flags.get('save');
  if (save !== undefined) {
    writeFileSync(resolveUserPath(save), `${JSON.stringify(here)}\n`);
    console.log(`saved ${save}`);
  }
  if (!against) return 0;
  const c = compareTickHashes(here, against);
  console.log(c.text);
  return c.same ? 0 : 1;
}

async function benchCommand(positional: string[], flags: Map<string, string>): Promise<number> {
  const scene = positional[1] ?? 'hover';
  if (!(BENCH_SCENES as readonly string[]).includes(scene)) {
    console.error(`bench scene must be one of ${BENCH_SCENES.join(', ')}, got ${scene}`);
    return 2;
  }
  const n = flags.has('n') ? numberFlag(flags, 'n', 1) : undefined;
  if (n !== undefined && (!Number.isInteger(n) || n < 1)) {
    console.error(`--n must be a whole number of at least 1, got ${n}`);
    return 2;
  }
  const engine = engineFlag(flags, 'quickjs');
  if (engine === null) return 2;
  const rows = await bench({ scene: scene as BenchScene, ...(n !== undefined ? { n } : {}), ...(flags.has('seconds') ? { seconds: numberFlag(flags, 'seconds', 5) } : {}), ...(engine === 'v8' ? { host: () => createV8Host({ guard: flags.has('guard') }) } : {}) });
  console.log(flags.has('json') ? rows.map((r) => JSON.stringify(r)).join('\n') : formatBench(rows));
  return 0;
}

/** Every `--add`, read and its blueprint loaded (a bad one stops the command before any duel). */
function addFlags(adds: readonly string[]): DuelAdd[] {
  return adds.map((raw) => {
    const spec = parseAdd(raw);
    return { ...spec, raw: loadBlueprintFile(spec.name) };
  });
}

async function duelCommand(positional: string[], flags: Map<string, string>, adds: readonly string[], flash = false): Promise<number> {
  const [, aArg, bArg] = positional;
  if (aArg === undefined || bArg === undefined) {
    console.error('duel needs two blueprints: pnpm sim duel enemy-gun-drone enemy-walker');
    return 2;
  }
  const seconds = numberFlag(flags, 'seconds', 240);
  if (seconds <= 0) {
    console.error(`--seconds must be more than 0, got ${seconds}`);
    return 2;
  }
  const entry = (arg: string, height: string): DuelEntry => {
    return { name: basename(arg, '.json'), raw: loadBlueprintFile(arg), ...(flags.has(height) ? { y: numberFlag(flags, height, 0) } : {}) };
  };
  const bounds = boundsFlag(flags);
  if (bounds === null) return 2;
  const add = addFlags(adds);
  const engine = engineFlag(flags, 'v8');
  if (engine === null) return 2;
  try {
    const opts = { seed: seedFlag(flags), seconds, ...(flags.has('world') || flags.has('terrain') ? { file: loadWorld(flags, () => parseWorldFile(defaultDuelWorld(bounds ?? DEFAULT_BOUNDS))) } : {}), ...(bounds !== undefined ? { bounds } : {}), ...(flags.has('no-smoke-jam') ? { noSmokeOrJam: true } : {}), ...limpFlag(flags), ...onFlag(flags, 'faraday'), ...(flags.has('heat') ? { heat: true } : {}), ...(flags.has('structure') ? { structure: true } : {}), ...(add.length > 0 ? { add } : {}), ...(flags.has('x') ? { x: numberFlag(flags, 'x', 400) } : {}) };
    const a = entry(aArg, 'ya');
    const b = entry(bArg, 'yb');
    const fo: FlashOptions = { share: numberFlag(flags, 'share', FLASH_DEFAULTS.share), every: numberFlag(flags, 'every', FLASH_DEFAULTS.every), window: numberFlag(flags, 'window', FLASH_DEFAULTS.window ?? 300) };
    // The flash counter watches the same duel tick by tick; a fresh watch for each run (V8 may hand over to QuickJS).
    let watch = new FlashWatch([a.name, b.name], fo);
    let seen: World | undefined;
    const look = (w: World): void => {
      if (!flash) return;
      if (seen !== w) {
        seen = w;
        watch = new FlashWatch([a.name, b.name], fo);
      }
      watch.tick(w);
    };
    let r: DuelReport | undefined;
    if (engine === 'v8') {
      const v8 = await createV8Host({ guard: flags.has('guard') });
      try {
        r = await duel(a, b, { ...opts, stop: (w) => (look(w), v8.unsure), world: { scripts: v8 } });
      } catch (e) {
        if (!(e instanceof DuelStopped)) throw e;
      }
      if (v8.unsure !== undefined) {
        console.error(`V8 gave up (${v8.unsure}): running the duel again on QuickJS`);
        r = undefined;
      }
    }
    r ??= await duel(a, b, { ...opts, stop: (w) => (look(w), undefined) });
    console.log(flags.has('json') ? JSON.stringify(r) : formatDuel(r));
    if (flash && seen) {
      for (const side of watch.sides) {
        console.log(formatFlash(flashStats(seen.events, side, seen.dt, fo), fo));
        if (flags.has('logs')) for (const l of side.logs) console.log(`    t=${l.t.toFixed(2).padStart(8)} ${l.script}: ${l.text}`);
      }
    }
    return 0;
  } catch (e) {
    if (e instanceof InvalidBlueprint || e instanceof SpawnRefused) {
      console.error(e.message);
      return 1;
    }
    throw e;
  }
}

/**
 * `--engine quickjs|v8`: `fallback` when absent (duel and tournament: V8 since 2026-11-13, measured 1.61x over five
 * long titan duels with every hash the same; others QuickJS), null (after saying why) when it is neither.
 */
function engineFlag(flags: Map<string, string>, fallback?: Engine): Engine | undefined | null {
  const raw = flags.get('engine');
  if (raw === undefined) return fallback;
  if (raw === 'quickjs' || raw === 'v8') return raw;
  console.error(`--engine must be quickjs or v8, got ${raw}`);
  return null;
}

/** `--limp on|off`: the world rule Limping, off unless given (`damage/limp.ts`). */
function limpFlag(flags: Map<string, string>): { limp?: true } {
  const raw = flags.get('limp');
  if (raw === undefined) return {};
  const v = raw.trim();
  if (v !== 'on' && v !== 'off') throw new Error(`--limp must be on or off (--limp on), got ${raw}`);
  return v === 'on' ? { limp: true } : {};
}

/** `--<name> on|off` for a world rule that is off unless given. */
function onFlag<K extends string>(flags: Map<string, string>, name: K): { [k in K]?: true } {
  const raw = flags.get(name);
  if (raw === undefined) return {};
  const v = raw.trim();
  if (v !== 'on' && v !== 'off') throw new Error(`--${name} must be on or off (--${name} on), got ${raw}`);
  return (v === 'on' ? { [name]: true } : {}) as { [k in K]?: true };
}

/** `--bounds 1000,250` (how far to either side, how high), or `--bounds off`. Undefined without the flag, null when it cannot be read. */
function boundsFlag(flags: Map<string, string>): Bounds | false | undefined | null {
  const raw = flags.get('bounds');
  if (raw === undefined) return undefined;
  if (raw.trim() === 'off') return false;
  const [x, y, ...rest] = raw.split(',').map((v) => (v.trim() === '' ? Number.NaN : Number(v)));
  if (x === undefined || y === undefined || rest.length > 0 || !(x > 0) || !(y > 0)) {
    console.error(`--bounds must be two numbers above 0 like 1000,250 (how far to either side, how high), or off; got ${raw}`);
    return null;
  }
  return { x, y };
}

async function tournamentCommand(positional: string[], flags: Map<string, string>, adds: readonly string[]): Promise<number> {
  const [, rosterArg] = positional;
  if (rosterArg === undefined) {
    console.error('tournament needs a roster file: pnpm sim tournament tournaments/titans.json');
    return 2;
  }
  const titans = parseRoster(readJson(resolveUserPath(rosterArg)));
  // A missing blueprint or script file stops the run here, before any duel.
  for (const t of titans) loadBlueprintFile(t.name);
  const seeds = (flags.get('seeds') ?? '1,2,3').split(',').map((s) => (s.trim() === '' ? Number.NaN : Number(s)));
  if (seeds.length === 0 || seeds.some((s) => !Number.isInteger(s) || s < 0 || s > 0xffffffff)) {
    console.error(`--seeds must be whole numbers with commas between, like 1,2,3; got ${flags.get('seeds') ?? ''}`);
    return 2;
  }
  const seconds = numberFlag(flags, 'seconds', 240);
  if (flags.has('workers') && flags.has('jobs')) {
    console.error('--jobs is the old name of --workers: give one of them');
    return 2;
  }
  const jobs = numberFlag(flags, flags.has('jobs') ? 'jobs' : 'workers', defaultWorkers());
  if (seconds <= 0 || !Number.isInteger(jobs) || jobs < 1) {
    console.error('--seconds must be more than 0 and --workers a whole number of at least 1');
    return 2;
  }
  const speedSeconds = flags.has('speed-seconds') ? numberFlag(flags, 'speed-seconds', seconds) : undefined;
  if (speedSeconds !== undefined && speedSeconds <= 0) {
    console.error('--speed-seconds must be more than 0');
    return 2;
  }
  const only = flags.get('only');
  // Read here so a bad world file stops the run before any duel; the duels get its full path.
  const world = flags.has('world') ? resolveUserPath(flags.get('world') ?? '') : undefined;
  if (world !== undefined) loadWorld(flags);
  const terrain = flags.get('terrain');
  if (terrain !== undefined) {
    try {
      parseRecipe(terrain);
    } catch (e) {
      console.error(`--terrain ${terrain}: ${e instanceof Error ? e.message : String(e)}`);
      return 2;
    }
  }
  const bounds = boundsFlag(flags);
  if (bounds === null) return 2;
  // Checked here so a bad one stops the run before any duel; every duel gets the same text.
  addFlags(adds);
  const out = flags.has('out') ? resolveUserPath(flags.get('out') ?? '') : resolve(REPO_ROOT, 'tournaments/out');
  const engine = engineFlag(flags, 'v8');
  if (engine === null) return 2;
  if (flags.has('check-every') && engine !== 'v8') {
    console.error('--check-every checks V8 against QuickJS: it does nothing with --engine quickjs');
    return 2;
  }
  const checkEvery = numberFlag(flags, 'check-every', DEFAULT_CHECK_EVERY);
  if (!Number.isInteger(checkEvery) || checkEvery < 0) {
    console.error(`--check-every must be a whole number, 0 for no check; got ${flags.get('check-every') ?? ''}`);
    return 2;
  }
  const opts = { seeds, seconds, jobs, ...(engine !== undefined ? { engine } : {}), ...(engine === 'v8' ? { checkEvery } : {}), ...(speedSeconds !== undefined ? { speedSeconds } : {}), ...(only !== undefined ? { only } : {}), ...(world !== undefined ? { world } : {}), ...(terrain !== undefined ? { terrain } : {}), ...(bounds !== undefined ? { bounds } : {}), ...(adds.length > 0 ? { add: [...adds] } : {}) };
  const pool = new DuelPool(jobs);
  let result;
  try {
    result = await runTournament(titans, opts, cachedDuels(spotChecked(pool.run, checkEvery), { fresh: flags.has('fresh') }));
  } finally {
    await pool.close();
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, 'results.json'), `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(resolve(out, 'results.md'), formatResults(result));
  console.log(['', ...rankingTable(result), '', ...speedTable(result), '', `${result.matches.length} matches in ${result.wallSeconds.toFixed(0)} s. Wrote ${resolve(out, 'results.md')} and results.json`].join('\n'));
  if (engine !== 'v8') return 0;
  // Last, so it is what is on screen when the batch ends; exit 1 when V8 and QuickJS parted on any checked duel.
  const all = [...result.speed, ...result.matches];
  const parted = spotCheckCount(all).parted.length > 0;
  (parted ? console.error : console.log)(['', ...spotCheckSummary(all, checkEvery)].join('\n'));
  return parted ? 1 : 0;
}

function place(positional: string[], flags: Map<string, string>): number {
  const [, targetArg, sourceArg] = positional;
  const atRaw = flags.get('at');
  const at = atRaw === undefined ? null : /^(-?\d+),(-?\d+)$/.exec(atRaw.trim());
  if (targetArg === undefined || sourceArg === undefined || !at) {
    console.error('place needs a target, a source, and a cell: pnpm sim place car missile --at 2,3');
    return 2;
  }
  const rot = flags.has('rot') ? numberFlag(flags, 'rot', 0) : undefined;
  if (rot !== undefined && !isRotation(rot)) {
    console.error(`--rot must be 0, 90, 180, or 270, got ${rot}`);
    return 2;
  }
  const save = saveTarget(flags);
  if (save === null) return 2;
  const target = readBlueprint(resolveBlueprint(targetArg));
  const source = readBlueprint(resolveBlueprint(sourceArg));
  for (const f of [...target.missing, ...source.missing]) console.error(`warning: script file ${f} not found`);
  const out = placeCommand(target.raw, source.raw, {
    at: { x: Number(at[1]), y: Number(at[2]) },
    ...(rot !== undefined ? { rot: rot as Rotation } : {}),
    ...(flags.has('mirror') ? { mirror: true } : {}),
    ...(save ? { saveAs: save.name } : {}),
  });
  if (!writeSaved(save, out.files, flags)) return 1;
  return printOutput(out);
}

/** Where `--save` writes: a name in blueprints/ (`missile-car`) or a path to a .json file anywhere (a draft folder). */
interface SaveTarget {
  name: string;
  dir: string;
}

function saveTarget(flags: Map<string, string>): SaveTarget | undefined | null {
  const raw = flags.get('save');
  if (raw === undefined) return undefined;
  if (raw.endsWith('.json') || raw.includes('/')) {
    const path = resolveUserPath(raw.endsWith('.json') ? raw : `${raw}.json`);
    const name = basename(path, '.json');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
      console.error(`--save: the file name must be lowercase letters, digits, and dashes, like drafts/missile-car.json; got ${name}.json`);
      return null;
    }
    return { name, dir: dirname(path) };
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(raw)) {
    console.error(`--save takes a blueprint name of lowercase letters, digits, and dashes (like missile-car) or a path to a .json file; got ${raw}`);
    return null;
  }
  return { name: raw, dir: BLUEPRINT_DIR };
}

/** Writes saved files atomically; refuses to replace an existing <name>.json without --force. */
function writeSaved(target: SaveTarget | undefined, files: readonly { file: string; text: string }[], flags: Map<string, string>): boolean {
  if (target === undefined || files.length === 0) return true;
  const json = resolve(target.dir, `${target.name}.json`);
  if (existsSync(json) && !flags.has('force')) {
    console.error(`${json} exists; add --force to replace it`);
    return false;
  }
  for (const f of files) {
    const p = resolve(target.dir, f.file);
    writeFileSync(`${p}.tmp`, f.text);
    renameSync(`${p}.tmp`, p);
  }
  return true;
}

/** The json (or what was saved) on stdout, notes on stderr, so `> file.json` captures a clean blueprint. */
function printOutput(out: { ok: boolean; text: string; notes: string[] }): number {
  if (out.text !== '') console.log(out.text);
  for (const n of out.notes) console.error(n);
  return out.ok ? 0 : 1;
}

function mirror(positional: string[], flags: Map<string, string>): number {
  const [, bpArg] = positional;
  if (bpArg === undefined) {
    console.error('mirror needs a blueprint: pnpm sim mirror car');
    return 2;
  }
  const axis = flags.has('axis') ? numberFlag(flags, 'axis', 0) : undefined;
  if (axis !== undefined && !Number.isInteger(axis)) {
    console.error(`--axis is in half cells and must be a whole number (4 mirrors across column 2, 5 across the line between columns 2 and 3), got ${axis}`);
    return 2;
  }
  const save = saveTarget(flags);
  if (save === null) return 2;
  const loaded = readBlueprint(resolveBlueprint(bpArg));
  for (const f of loaded.missing) console.error(`warning: script file ${f} not found`);
  const out = mirrorCommand(loaded.raw, { ...(axis !== undefined ? { axis } : {}), ...(save ? { saveAs: save.name } : {}) });
  if (!writeSaved(save, out.files, flags)) return 1;
  return printOutput(out);
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  },
);
