import type { MatchResult, MatchRunner } from './commands/tournament';

/**
 * The V8 spot check: V8 cannot enforce QuickJS's script budget, memory limit or stack depth (`v8Host.ts`), so a script
 * near them could end a duel differently on V8 without anything saying so. A batch on V8 therefore runs 1 duel in
 * `every` again on QuickJS and compares the two, tick by tick. A duel that parts keeps the QuickJS result.
 */
export const DEFAULT_CHECK_EVERY = 20;

/** One V8 duel checked against QuickJS: each one's final hash, and the first tick their states differ when they do. */
export interface SpotCheck {
  same: boolean;
  v8: string;
  quickjs: string;
  /** The first tick after which the two states differ (1 is the first tick); absent when they did not, or unknown. */
  partedAtTick?: number;
  /** How V8 had ended it, when it was not how QuickJS did (the kept report is QuickJS's). */
  v8Ended?: string;
}

/** The first tick after which the two hash lists differ (a list that stops early differs on the next one). */
export function firstParted(a: readonly string[], b: readonly string[]): number | undefined {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i + 1;
  return a.length === b.length ? undefined : n + 1;
}

const ended = (r: MatchResult): string => {
  if (!r.report) return `did not run (${(r.error ?? '').split('\n')[0] ?? ''})`;
  const w = r.report.winner;
  return `${w === 'draw' ? 'draw' : `${w === 'a' ? r.a : r.b} wins`} at ${r.report.length.toFixed(1)} s (${r.report.why})`;
};

const drop = (r: MatchResult): MatchResult => {
  const { tickHashes: _, ...rest } = r;
  return rest;
};

/**
 * `run` with the spot check: of the V8 duels it is asked for, the 1st, the (every+1)th, and so on are run on V8 and then
 * on QuickJS, both on `run` (the pool), one after the other. Which are checked depends only on the order duels are
 * asked for, which a tournament keeps (schedule order); kept results (`cachedDuels`, outside this) never reach it, so
 * a rerun checks 1 in `every` of the duels it runs fresh. A duel V8 gave up on already ran on QuickJS and is not
 * checked again. `every` 0 checks none.
 */
export function spotChecked(run: MatchRunner, every: number = DEFAULT_CHECK_EVERY): MatchRunner {
  let asked = 0;
  return async (m, opts) => {
    if (opts.engine !== 'v8' || every <= 0 || asked++ % every !== 0) return run(m, opts);
    const v8 = await run(m, { ...opts, trace: true });
    if (v8.engine !== 'v8' || !v8.report) return drop(v8);
    const quick = await run(m, { ...opts, engine: 'quickjs', trace: true });
    const parted = v8.tickHashes && quick.tickHashes ? firstParted(v8.tickHashes, quick.tickHashes) : undefined;
    const qHash = quick.report?.finalHash ?? 'none (it did not run)';
    if (quick.report && qHash === v8.report.finalHash && parted === undefined) return { ...drop(v8), spotCheck: { same: true, v8: v8.report.finalHash, quickjs: qHash } };
    const at = parted ?? (quick.report && quick.report.ticks !== v8.report.ticks ? Math.min(quick.report.ticks, v8.report.ticks) + 1 : undefined);
    return {
      ...drop(quick),
      engine: `quickjs (V8 parted from QuickJS${at !== undefined ? ` at tick ${at}` : ''}: the spot check keeps QuickJS)`,
      spotCheck: { same: false, v8: v8.report.finalHash, quickjs: qHash, ...(at !== undefined ? { partedAtTick: at } : {}), v8Ended: ended(v8) },
    };
  };
}

const which = (r: MatchResult): string => (r.kind === 'speed' ? `speed check of ${r.a}` : `a ${r.a} against b ${r.b}, seed ${r.seed}`);

/** For a progress line: what the spot check found, when the duel was checked. */
export function checkNote(r: MatchResult): string {
  if (!r.spotCheck) return '';
  return r.spotCheck.same ? '  checked on QuickJS: same' : '  V8 PARTED FROM QUICKJS';
}

/** The loud lines for a duel V8 and QuickJS ended differently; none for any other. */
export function mismatchLines(r: MatchResult): string[] {
  const c = r.spotCheck;
  if (!c || c.same) return [];
  const t = c.partedAtTick !== undefined && r.report && r.report.ticks > 0 ? ` (${((c.partedAtTick * r.report.length) / r.report.ticks).toFixed(2)} s)` : '';
  return [
    `  SPOT CHECK FAILED: ${which(r)} ended differently on V8 and on QuickJS`,
    `    V8 hash ${c.v8}, ${c.v8Ended ?? ''}`,
    `    QuickJS hash ${c.quickjs}, ${ended(r)}`,
    `    ${c.partedAtTick !== undefined ? `their states part after tick ${c.partedAtTick}${t}` : 'the tick they part at is not known'}; the QuickJS result is the one kept`,
  ];
}

/** Every checked duel of a batch (kept results included: a check is kept with its result), and those that parted. */
export function spotCheckCount(results: readonly MatchResult[]): { checked: number; parted: MatchResult[] } {
  const checked = results.filter((r) => r.spotCheck !== undefined);
  return { checked: checked.length, parted: checked.filter((r) => r.spotCheck?.same === false) };
}

/** The end of a V8 batch: how many duels were checked, and when any parted, that the V8 results are not trusted. */
export function spotCheckSummary(results: readonly MatchResult[], every: number): string[] {
  const { checked, parted } = spotCheckCount(results);
  if (every <= 0 && checked === 0) return ['V8 spot check off (--check-every 0): no duel was run again on QuickJS.'];
  if (parted.length === 0) return [`V8 spot check: ${checked} duel${checked === 1 ? '' : 's'} run again on QuickJS (1 in ${every} of those run fresh), all ended the same.`];
  return [
    `V8 SPOT CHECK FAILED: ${parted.length} of ${checked} checked duel${checked === 1 ? '' : 's'} ended differently on QuickJS:`,
    ...parted.map((r) => `  ${which(r)}: V8 ${r.spotCheck?.v8 ?? ''}, QuickJS ${r.spotCheck?.quickjs ?? ''}${r.spotCheck?.partedAtTick !== undefined ? `, parted after tick ${r.spotCheck.partedAtTick}` : ''}`),
    'Those duels keep the QuickJS result. The V8 results that were not checked are NOT trusted: run the batch again with --engine quickjs.',
  ];
}
