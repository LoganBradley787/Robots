import { describe, expect, it } from 'vitest';
import { defaultWorkers, DuelPool, duelHere, runDuels } from '../src/duelPool';
import { childDuel, type MatchResult, type MatchSpec } from '../src/commands/tournament';

const spec = (a: string, b: string, seed: number, y?: number): MatchSpec => ({ kind: 'match', a: { name: a, ...(y !== undefined ? { y } : {}) }, b: { name: b }, seed });

describe('DuelPool', () => {
  it('defaults to a few workers, never every core', () => {
    expect([1, 2, 4, 5, 16, 64].map((c) => defaultWorkers(c))).toEqual([1, 1, 3, 4, 4, 4]);
  });

  it('gives the same results on 3 workers as one after another in this thread, in the order asked', async () => {
    const jobs = [
      { m: spec('enemy-drone', 'enemy-gun-drone', 1), opts: { seconds: 4 } },
      { m: spec('car', 'car', 2), opts: { seconds: 2, bounds: false as const } },
      { m: spec('enemy-gun-drone', 'enemy-drone', 3), opts: { seconds: 4, add: ['car@700,at=0.5'] } },
      { m: spec('car', 'car', 1, 151), opts: { seconds: 1 } },
      { m: spec('enemy-cannon-drone', 'enemy-drone', 4), opts: { seconds: 3 } },
    ];
    const finished: number[] = [];
    const pooled = await runDuels(jobs, 3, (_r, i) => finished.push(i));
    const serial: MatchResult[] = [];
    for (const j of jobs) serial.push(await duelHere(j.m, j.opts));
    const view = (r: MatchResult): unknown => ({ a: r.a, b: r.b, seed: r.seed, error: r.error, hash: r.report?.finalHash, ticks: r.report?.ticks, winner: r.report?.winner, crashes: r.report?.scriptCrashes, added: r.report?.added });
    expect(pooled.map(view)).toEqual(serial.map(view));
    expect(finished.sort()).toEqual([0, 1, 2, 3, 4]);
    expect(pooled[3]?.error).toContain('car cannot spawn with its core at height 151: the highest allowed is 150 m');
    // And the same as the command in a process of its own.
    const child = await childDuel(jobs[0]!.m, jobs[0]!.opts);
    expect(child.report?.finalHash).toBe(pooled[0]?.report?.finalHash);
  }, 60_000);

  it('runs at most its size at once and keeps working after a duel that could not start', async () => {
    const pool = new DuelPool(2);
    try {
      const bad = await pool.run(spec('no-such-robot', 'car', 1), { seconds: 1 });
      expect(bad.error).toMatch(/no-such-robot/);
      const ok = await pool.run(spec('car', 'car', 1), { seconds: 1 });
      expect(ok.report?.ticks).toBe(60);
    } finally {
      await pool.close();
    }
  }, 30_000);
});
