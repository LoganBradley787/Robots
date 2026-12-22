import { availableParallelism } from 'node:os';
import { basename } from 'node:path';
import { Worker } from 'node:worker_threads';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createQuickJsHost, parseWorldFile, withTerrain, type ScriptHost } from '@robots/sim-core';
import { createV8Host } from './v8Host';
import { loadBlueprintFile, readJson, resolveUserPath } from './blueprintFiles';
import { DEFAULT_BOUNDS, defaultDuelWorld, duel, parseAdd, type DuelEntry } from './commands/duel';
import type { MatchOptions, MatchResult, MatchRunner, MatchSpec } from './commands/tournament';

/** What a duel reads besides its two robots: the same as `childDuel` passes on the command line (and `trace`). */
export type { MatchOptions };

/** Workers when `--workers` is not given: a few, never every core (the laptop is shared, and 6 at once gave only about 2x). */
export function defaultWorkers(cores: number = availableParallelism()): number {
  return Math.max(1, Math.min(4, cores - 1));
}

/**
 * One duel in this thread, read exactly as `pnpm sim duel a b --seed --seconds --world --bounds --add --ya --yb`
 * reads it (`childDuel` runs that command), so a worker's result is the command's. Every duel gets a QuickJS module
 * of its own, as a process of its own would: nothing a script did in one duel (the wasm stack it used up) reaches the
 * next. `host` replaces it (tests). With `engine: 'v8'` the scripts run on V8 (`v8Host.ts`), and a duel V8 cannot be
 * sure of is run again on QuickJS. `beat` is called every tick (the pool's heartbeat). With `trace` the result has the
 * state hash after every tick (`tickHashes`, for the spot check).
 */
export async function duelHere(m: MatchSpec, opts: MatchOptions, host?: ScriptHost, beat?: () => void): Promise<MatchResult> {
  const started = performance.now();
  let trace: string[] | undefined;
  const done = (rest: Pick<MatchResult, 'report' | 'error' | 'engine'>): MatchResult => ({ kind: m.kind, a: m.a.name, b: m.b.name, seed: m.seed, wallSeconds: (performance.now() - started) / 1000, ...rest, ...(trace ? { tickHashes: trace } : {}) });
  const once = async (scripts: ScriptHost, check: () => string | undefined): Promise<Pick<MatchResult, 'report' | 'error'>> => {
    const hashes: string[] | undefined = opts.trace === true ? [] : undefined;
    trace = hashes;
    const stop = (world: { hash(): string }): string | undefined => (hashes?.push(world.hash()), check());
    try {
      const entry = (t: MatchSpec['a']): DuelEntry => ({ name: basename(t.name, '.json'), raw: loadBlueprintFile(t.name), ...(t.y !== undefined ? { y: t.y } : {}) });
      const add = (opts.add ?? []).map((text) => {
        const spec = parseAdd(text);
        return { ...spec, raw: loadBlueprintFile(spec.name) };
      });
      const report = await duel(entry(m.a), entry(m.b), {
        seed: m.seed,
        seconds: opts.seconds,
        ...(opts.world !== undefined || opts.terrain !== undefined ? { file: matchWorld(opts) } : {}),
        ...(opts.bounds !== undefined ? { bounds: opts.bounds } : {}),
        ...(add.length > 0 ? { add } : {}),
        stop,
        world: { scripts },
      });
      return { report };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  };
  const quick = async (): Promise<Pick<MatchResult, 'report' | 'error'>> => once(host ?? (await createQuickJsHost(variant)), () => (beat?.(), undefined));
  if (opts.engine !== 'v8' || host) return done(await quick());
  const v8 = await createV8Host();
  const r = await once(v8, () => (beat?.(), v8.unsure));
  if (v8.unsure === undefined) return done({ ...r, engine: 'v8' });
  return done({ ...(await quick()), engine: `quickjs (V8 gave up: ${v8.unsure})` });
}

/** A job sent to a worker, and what it sends back. */
export interface PoolJob {
  id: number;
  m: MatchSpec;
  opts: MatchOptions;
}
export interface PoolReply {
  id: number;
  result: MatchResult;
}

const WORKER = new URL('./duelWorker.ts', import.meta.url);

/** The TypeScript loader for the workers: they run .ts files, inside `pnpm sim` and inside the tests alike. */
function tsxImport(): string {
  return import.meta.resolve('tsx');
}

interface Waiting {
  job: PoolJob;
  done: (r: MatchResult) => void;
}

/** A V8 duel whose ticks stop for this long has a script that does not return (QuickJS would have cut it off at its budget). */
export const HANG_MS = 60_000;

/** A worker's heartbeat: a tick counter it bumps (shared memory), and when the pool last saw it move. */
interface Beat {
  count: Int32Array;
  seen: number;
  at: number;
}

/**
 * Duels on worker threads, at most `size` at once. Each worker stays up between duels (Rapier and the code load
 * once), and every duel still starts from nothing (`duelHere`). `run` is a `MatchRunner`: results come back per
 * call, so whoever calls it keeps its own order. `close()` when done, or the process stays up.
 */
export class DuelPool {
  readonly size: number;
  private readonly idle: Worker[] = [];
  private readonly busy = new Map<Worker, Waiting>();
  private readonly queue: Waiting[] = [];
  private readonly beats = new Map<Worker, Beat>();
  private readonly hung = new Set<Worker>();
  private watch: ReturnType<typeof setInterval> | undefined;
  private started = 0;
  private nextId = 1;
  private closed = false;
  private readonly hangMs: number;

  constructor(size: number, opts: { hangMs?: number } = {}) {
    if (!Number.isInteger(size) || size < 1) throw new Error(`a duel pool needs a whole number of workers, at least 1; got ${size}`);
    this.size = size;
    this.hangMs = opts.hangMs ?? HANG_MS;
  }

  readonly run: MatchRunner = (m, opts) =>
    new Promise((done) => {
      if (this.closed) throw new Error('the duel pool is closed');
      this.queue.push({ job: { id: this.nextId++, m, opts: { seconds: opts.seconds, ...(opts.world !== undefined ? { world: opts.world } : {}), ...(opts.terrain !== undefined ? { terrain: opts.terrain } : {}), ...(opts.bounds !== undefined ? { bounds: opts.bounds } : {}), ...(opts.add !== undefined ? { add: [...opts.add] } : {}), ...(opts.engine !== undefined ? { engine: opts.engine } : {}), ...(opts.trace === true ? { trace: true } : {}) } }, done });
      this.pump();
    });

  async close(): Promise<void> {
    this.closed = true;
    if (this.watch) clearInterval(this.watch);
    const all = [...this.idle, ...this.busy.keys()];
    this.idle.length = 0;
    await Promise.all(all.map((w) => w.terminate()));
  }

  private pump(): void {
    while (this.queue.length > 0) {
      let w = this.idle.pop();
      if (!w && this.started < this.size) w = this.spawn();
      if (!w) return;
      const next = this.queue.shift() as Waiting;
      this.busy.set(w, next);
      const beat = this.beats.get(w);
      if (beat) {
        beat.seen = Atomics.load(beat.count, 0);
        beat.at = performance.now();
      }
      w.postMessage(next.job);
    }
  }

  /** Stops a worker whose V8 duel has not ticked for `hangMs`; its duel then runs again on QuickJS (`lost`). */
  private check(): void {
    const now = performance.now();
    for (const [w, waiting] of this.busy) {
      const beat = this.beats.get(w);
      if (!beat || waiting.job.opts.engine !== 'v8') continue;
      const n = Atomics.load(beat.count, 0);
      if (n !== beat.seen) {
        beat.seen = n;
        beat.at = now;
      } else if (now - beat.at > this.hangMs && !this.hung.has(w)) {
        this.hung.add(w);
        void w.terminate();
      }
    }
  }

  private spawn(): Worker {
    this.started++;
    const count = new Int32Array(new SharedArrayBuffer(4));
    const w = new Worker(WORKER, { execArgv: ['--import', tsxImport()], workerData: { beat: count } });
    this.beats.set(w, { count, seen: 0, at: performance.now() });
    if (!this.watch) {
      this.watch = setInterval(() => this.check(), Math.min(5000, this.hangMs / 2));
      this.watch.unref();
    }
    w.on('message', (reply: PoolReply) => {
      const waiting = this.busy.get(w);
      this.busy.delete(w);
      if (!this.closed) this.idle.push(w);
      if (waiting && waiting.job.id === reply.id) waiting.done(reply.result);
      this.pump();
    });
    // A worker that dies (out of memory, a crash in the engine) fails its duel and is replaced on the next job.
    w.on('error', (e) => this.lost(w, e.message));
    w.on('exit', (code) => this.lost(w, `the worker stopped with code ${code}`));
    return w;
  }

  private lost(w: Worker, why: string): void {
    const waiting = this.busy.get(w);
    const wasIdle = this.idle.indexOf(w);
    if (wasIdle >= 0) this.idle.splice(wasIdle, 1);
    if (!waiting && wasIdle < 0) return;
    this.busy.delete(w);
    this.beats.delete(w);
    this.started--;
    if (waiting && this.hung.delete(w) && !this.closed) {
      // The duel again from the start, on QuickJS, first in line.
      const job = { ...waiting.job, opts: { ...waiting.job.opts, engine: 'quickjs' as const } };
      const note = `quickjs (V8 gave up: a script did not return for ${Math.round(this.hangMs / 1000)} s)`;
      this.queue.unshift({ job, done: (r) => waiting.done({ ...r, engine: note }) });
    } else if (waiting) {
      const { m } = waiting.job;
      waiting.done({ kind: m.kind, a: m.a.name, b: m.b.name, seed: m.seed, wallSeconds: 0, error: why });
    }
    if (!this.closed) this.pump();
  }
}

/** Runs every duel on `workers` threads and hands the results back in the order given, however they finished. */
export async function runDuels(jobs: readonly { m: MatchSpec; opts: MatchOptions }[], workers: number, onDone?: (r: MatchResult, index: number) => void): Promise<MatchResult[]> {
  const pool = new DuelPool(Math.max(1, Math.min(workers, jobs.length)));
  try {
    return await Promise.all(
      jobs.map(async (j, i) => {
        const r = await pool.run(j.m, j.opts);
        onDone?.(r, i);
        return r;
      }),
    );
  } finally {
    await pool.close();
  }
}

/** The world a match is on: its world file or the duel's arena, with its terrain recipe when one is given (`--terrain`). */
function matchWorld(opts: MatchOptions) {
  const file = parseWorldFile(opts.world !== undefined ? readJson(resolveUserPath(opts.world)) : defaultDuelWorld(opts.bounds ?? DEFAULT_BOUNDS));
  return opts.terrain !== undefined ? withTerrain(file, opts.terrain) : file;
}
