import { availableParallelism } from 'node:os';
import { basename } from 'node:path';
import { Worker } from 'node:worker_threads';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createQuickJsHost, parseWorldFile, type ScriptHost } from '@robots/sim-core';
import { loadBlueprintFile, readJson, resolveUserPath } from './blueprintFiles';
import { duel, parseAdd, type DuelEntry } from './commands/duel';
import type { MatchResult, MatchRunner, MatchSpec, TournamentOptions } from './commands/tournament';

/** What a duel reads besides its two robots: the same as `childDuel` passes on the command line. */
export type MatchOptions = Pick<TournamentOptions, 'seconds' | 'world' | 'bounds' | 'add'>;

/** Workers when `--workers` is not given: a few, never every core (the laptop is shared, and 6 at once gave only about 2x). */
export function defaultWorkers(cores: number = availableParallelism()): number {
  return Math.max(1, Math.min(4, cores - 1));
}

/**
 * One duel in this thread, read exactly as `pnpm sim duel a b --seed --seconds --world --bounds --add --ya --yb`
 * reads it (`childDuel` runs that command), so a worker's result is the command's. Every duel gets a QuickJS module
 * of its own, as a process of its own would: nothing a script did in one duel (the wasm stack it used up) reaches the
 * next. `host` replaces it (tests, another engine).
 */
export async function duelHere(m: MatchSpec, opts: MatchOptions, host?: ScriptHost): Promise<MatchResult> {
  const started = performance.now();
  const done = (rest: Pick<MatchResult, 'report' | 'error'>): MatchResult => ({ kind: m.kind, a: m.a.name, b: m.b.name, seed: m.seed, wallSeconds: (performance.now() - started) / 1000, ...rest });
  try {
    const entry = (t: MatchSpec['a']): DuelEntry => ({ name: basename(t.name, '.json'), raw: loadBlueprintFile(t.name), ...(t.y !== undefined ? { y: t.y } : {}) });
    const add = (opts.add ?? []).map((text) => {
      const spec = parseAdd(text);
      return { ...spec, raw: loadBlueprintFile(spec.name) };
    });
    const report = await duel(entry(m.a), entry(m.b), {
      seed: m.seed,
      seconds: opts.seconds,
      ...(opts.world !== undefined ? { file: parseWorldFile(readJson(resolveUserPath(opts.world))) } : {}),
      ...(opts.bounds !== undefined ? { bounds: opts.bounds } : {}),
      ...(add.length > 0 ? { add } : {}),
      world: { scripts: host ?? (await createQuickJsHost(variant)) },
    });
    return done({ report });
  } catch (e) {
    return done({ error: e instanceof Error ? e.message : String(e) });
  }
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
  private started = 0;
  private nextId = 1;
  private closed = false;

  constructor(size: number) {
    if (!Number.isInteger(size) || size < 1) throw new Error(`a duel pool needs a whole number of workers, at least 1; got ${size}`);
    this.size = size;
  }

  readonly run: MatchRunner = (m, opts) =>
    new Promise((done) => {
      if (this.closed) throw new Error('the duel pool is closed');
      this.queue.push({ job: { id: this.nextId++, m, opts: { seconds: opts.seconds, ...(opts.world !== undefined ? { world: opts.world } : {}), ...(opts.bounds !== undefined ? { bounds: opts.bounds } : {}), ...(opts.add !== undefined ? { add: [...opts.add] } : {}) } }, done });
      this.pump();
    });

  async close(): Promise<void> {
    this.closed = true;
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
      w.postMessage(next.job);
    }
  }

  private spawn(): Worker {
    this.started++;
    const w = new Worker(WORKER, { execArgv: ['--import', tsxImport()] });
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
    this.started--;
    if (waiting) {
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
