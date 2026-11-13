import { describe, expect, it } from 'vitest';
import { verdict, type DuelReport, type SideReport } from '../src/commands/duel';
import { formatResults, runTournament, type MatchOptions, type MatchResult, type MatchRunner, type MatchSpec } from '../src/commands/tournament';
import { DuelPool } from '../src/duelPool';
import { firstParted, mismatchLines, spotCheckSummary, spotChecked } from '../src/spotCheck';
import { sim } from './cli';

/** A duel's report with the given final hash and length in ticks; side a wins when `aWins`. */
function report(hash: string, ticks: number, aWins = false): DuelReport {
  const side = (team: number, lost: boolean): SideReport => ({ name: 'x', team, at: { x: 0, y: 0 }, startCores: 1, startParts: 10, cores: 1, parts: 10, share: 1, robots: 1, spent: 0, copies: 0, ...(lost ? { lostAt: ticks / 60, lostBy: 'core' as const } : {}) });
  const [ra, rb] = [side(0, false), side(1, aWins)];
  return { world: 'arena', a: ra, b: rb, seed: 1, seconds: 240, length: ticks / 60, ticks, ...verdict(ra, rb), samples: [], bounds: { x: 1000, y: 250 }, scriptCrashes: [], timing: { avgMs: 1, p95Ms: 1, worstMs: 1, scriptMs: 0, restMs: 1, callsPerTick: 1 }, finalHash: hash };
}

const spec = (a: string, b: string, seed: number): MatchSpec => ({ kind: 'match', a: { name: a }, b: { name: b }, seed });
const ticks = (n: number, from = 'h'): string[] => Array.from({ length: n }, (_, i) => `${from}${i + 1}`);

/** A fake engine: V8 and QuickJS give the same duel, except `quickjs` changes QuickJS's for the seeds it names. */
function fakeRunner(quickjs: Record<number, (r: MatchResult) => MatchResult> = {}): { run: MatchRunner; calls: { seed: number; opts: MatchOptions }[] } {
  const calls: { seed: number; opts: MatchOptions }[] = [];
  const run: MatchRunner = async (m, opts) => {
    calls.push({ seed: m.seed, opts });
    const r: MatchResult = { kind: m.kind, a: m.a.name, b: m.b.name, seed: m.seed, wallSeconds: 1, report: report(`end${m.seed}`, 10), ...(opts.engine === 'v8' ? { engine: 'v8' } : {}), ...(opts.trace ? { tickHashes: ticks(10) } : {}) };
    const change = opts.engine !== 'v8' ? quickjs[m.seed] : undefined;
    return change ? change(r) : r;
  };
  return { run, calls };
}

describe('firstParted', () => {
  it('names the first tick the hashes differ, or the tick after the shorter list ends', () => {
    expect(firstParted(ticks(5), ticks(5))).toBeUndefined();
    expect(firstParted(ticks(5), [...ticks(3), 'x', 'y'])).toBe(4);
    expect(firstParted(ticks(5), ticks(3))).toBe(4);
    expect(firstParted(['a'], ['b'])).toBe(1);
  });
});

describe('spotChecked', () => {
  it('checks the 1st V8 duel and every Nth after it, on QuickJS, and drops the tick hashes', async () => {
    const { run, calls } = fakeRunner();
    const checked = spotChecked(run, 3);
    const out: MatchResult[] = [];
    for (let seed = 1; seed <= 7; seed++) out.push(await checked(spec('ant', 'bee', seed), { seconds: 4, engine: 'v8' }));
    expect(out.map((r) => (r.spotCheck ? r.seed : 0)).filter((s) => s > 0)).toEqual([1, 4, 7]);
    expect(out[0]?.spotCheck).toEqual({ same: true, v8: 'end1', quickjs: 'end1' });
    expect(out.every((r) => r.engine === 'v8' && r.tickHashes === undefined)).toBe(true);
    // Each checked duel once on V8 with its hashes, then once on QuickJS with them; the others once, as asked.
    expect(calls.map((c) => `${c.seed}${c.opts.engine === 'v8' ? 'v' : 'q'}${c.opts.trace ? 't' : ''}`)).toEqual(['1vt', '1qt', '2v', '3v', '4vt', '4qt', '5v', '6v', '7vt', '7qt']);
  });

  it('leaves QuickJS duels alone, checks none with 0, and does not check a duel V8 already gave up on', async () => {
    const { run, calls } = fakeRunner();
    expect((await spotChecked(run, 1)(spec('a', 'b', 1), { seconds: 1 })).spotCheck).toBeUndefined();
    expect((await spotChecked(run, 0)(spec('a', 'b', 2), { seconds: 1, engine: 'v8' })).spotCheck).toBeUndefined();
    const gaveUp: MatchRunner = async (m, o) => ({ ...(await run(m, o)), engine: 'quickjs (V8 gave up: a script threw)' });
    const r = await spotChecked(gaveUp, 1)(spec('a', 'b', 3), { seconds: 1, engine: 'v8' });
    expect(r.spotCheck).toBeUndefined();
    expect(r.tickHashes).toBeUndefined();
    expect(calls).toHaveLength(3);
  });

  it('a duel that ends differently on QuickJS keeps the QuickJS result and says loudly where they parted', async () => {
    const { run } = fakeRunner({ 2: (r) => ({ ...r, report: report('other', 600, true), tickHashes: [...ticks(6), ...ticks(594, 'q')] }) });
    const r = await spotChecked(run, 1)(spec('ant', 'bee', 2), { seconds: 10, engine: 'v8' });
    expect(r.report?.finalHash).toBe('other');
    expect(r.report?.winner).toBe('a');
    expect(r.engine).toBe('quickjs (V8 parted from QuickJS at tick 7: the spot check keeps QuickJS)');
    expect(r.spotCheck).toEqual({ same: false, v8: 'end2', quickjs: 'other', partedAtTick: 7, v8Ended: expect.stringMatching(/^draw at 0.2 s \(time ran out/) });
    expect(r.tickHashes).toBeUndefined();
    const lines = mismatchLines(r).join('\n');
    expect(lines).toContain('SPOT CHECK FAILED: a ant against b bee, seed 2 ended differently on V8 and on QuickJS');
    expect(lines).toContain('V8 hash end2, draw');
    expect(lines).toContain('QuickJS hash other, ant wins at 10.0 s');
    expect(lines).toContain('their states part after tick 7 (0.12 s); the QuickJS result is the one kept');
    expect(spotCheckSummary([r], 1).join('\n')).toMatch(/^V8 SPOT CHECK FAILED: 1 of 1 checked duel ended differently on QuickJS:[\s\S]*V8 end2, QuickJS other, parted after tick 7[\s\S]*NOT trusted: run the batch again with --engine quickjs\.$/);
  });

  it('a final hash that differs with no tick hashes (a duel in its own process) is still caught', async () => {
    const { run } = fakeRunner({ 1: (r) => ({ ...r, report: report('other', 10) }) });
    const noTrace: MatchRunner = async (m, o) => {
      const { tickHashes: _, ...r } = await run(m, o);
      return r;
    };
    const r = await spotChecked(noTrace, 1)(spec('a', 'b', 1), { seconds: 1, engine: 'v8' });
    expect(r.spotCheck).toEqual({ same: false, v8: 'end1', quickjs: 'other', v8Ended: expect.any(String) });
    expect(mismatchLines(r).join('\n')).toContain('the tick they part at is not known');
  });

  it('in a tournament: the mismatch is logged as it happens and written to results.md', async () => {
    const { run } = fakeRunner({ 1: (r) => (r.kind === 'match' ? { ...r, report: report('other', 10) } : r) });
    const log: string[] = [];
    const titans = [{ name: 'ant' }, { name: 'bee' }];
    const result = await runTournament(titans, { seeds: [1, 2], seconds: 10, jobs: 1, engine: 'v8', checkEvery: 2 }, spotChecked(run, 2), (l) => log.push(l));
    // Asked for in order: 2 speed checks, then ant-bee 1, bee-ant 1, ant-bee 2, bee-ant 2; the 1st and 3rd of each two are checked.
    expect([...result.speed, ...result.matches].map((r) => r.spotCheck?.same)).toEqual([true, undefined, false, undefined, true, undefined]);
    expect(log.join('\n')).toMatch(/match 1\/4 {2}a ant against b bee, seed 1: .* {2}V8 PARTED FROM QUICKJS[\s\S]*SPOT CHECK FAILED: a ant against b bee, seed 1/);
    expect(log.join('\n')).toMatch(/speed 1\/2 .* {2}checked on QuickJS: same/);
    const md = formatResults(result);
    expect(md).toContain('## V8 spot check');
    expect(md).toContain('V8 SPOT CHECK FAILED: 1 of 3 checked duels ended differently on QuickJS:\n- a ant against b bee, seed 1: V8 end1, QuickJS other');
  });
});

describe('the spot check on real duels', () => {
  it('a V8 duel checked on QuickJS in the pool ends the same, tick by tick', async () => {
    const pool = new DuelPool(2);
    try {
      const r = await spotChecked(pool.run, 1)(spec('enemy-drone', 'enemy-gun-drone', 3), { seconds: 3, engine: 'v8' });
      expect(r.engine).toBe('v8');
      expect(r.spotCheck).toEqual({ same: true, v8: r.report?.finalHash, quickjs: r.report?.finalHash });
      // The traced run is the same duel as one that is not.
      const plain = await pool.run(spec('enemy-drone', 'enemy-gun-drone', 3), { seconds: 3 });
      expect(plain.report?.finalHash).toBe(r.report?.finalHash);
      expect(plain.tickHashes).toBeUndefined();
      const traced = await pool.run(spec('enemy-drone', 'enemy-gun-drone', 3), { seconds: 3, trace: true });
      expect(traced.tickHashes).toHaveLength(180);
      expect(traced.tickHashes?.at(-1)).toBe(r.report?.finalHash);
    } finally {
      await pool.close();
    }
  }, 60_000);

  it('pnpm sim tournament refuses --check-every with --engine quickjs, or one that is not a whole number', () => {
    const quick = sim('tournament', '../../tournaments/titans.json', '--engine', 'quickjs', '--check-every', '5');
    expect(quick.code).toBe(2);
    expect(quick.stderr).toContain('--check-every checks V8 against QuickJS: it does nothing with --engine quickjs');
    const bad = sim('tournament', '../../tournaments/titans.json', '--engine', 'v8', '--check-every', '-1');
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('--check-every must be a whole number, 0 for no check');
  }, 30_000);
});
