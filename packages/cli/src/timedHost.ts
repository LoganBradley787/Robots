import type { ScriptHost, ScriptInstance } from '@robots/sim-core';

/** Time spent inside scripts, summed since the last `take()`. */
export interface ScriptClock {
  ms: number;
  calls: number;
  take(): { ms: number; calls: number };
  /**
   * Per script file (all its copies together), the most one `setup` or `tick` call took: in budget units when the
   * backend counts them (QuickJS), and in this machine's milliseconds always. Busiest first by units, then by time.
   */
  peaks(): ScriptPeak[];
}

export interface ScriptPeak {
  name: string;
  /** Budget units, exact. Absent on a backend that does not count them (V8). */
  units?: number;
  /** The slowest call on this machine, in ms. Not deterministic. */
  ms: number;
}

/**
 * Wraps a script host so every `setup` and `tick` call is timed with the machine's clock (M9, for `bench` and
 * reports only). `label` names a script in `peaks()` from its source (a robot's scripts all reach the host as
 * `<id>.js`). Lives outside sim-core on purpose: the sim never reads a clock, and nothing here feeds back into it.
 */
export function timedHost(host: ScriptHost, now: () => number = () => performance.now(), label?: (source: string, name: string) => string): { host: ScriptHost; clock: ScriptClock } {
  /** Peaks of scripts already disposed, by name; live ones are read when asked. */
  const done = new Map<string, ScriptPeak>();
  /** ROBOTS_SCRIPT_TOTALS=1: total time and calls per script file, printed to stderr at exit (profiling only). */
  const totals = process.env.ROBOTS_SCRIPT_TOTALS ? new Map<string, { ms: number; calls: number }>() : undefined;
  /** ROBOTS_SLOW_CALL=<ms>: every call that took at least that long, printed to stderr as it happens (profiling only). */
  const slowCall = process.env.ROBOTS_SLOW_CALL ? Number(process.env.ROBOTS_SLOW_CALL) : undefined;
  if (totals) process.on('exit', () => {
    for (const [k, v] of [...totals].sort((p, q) => q[1].ms - p[1].ms)) process.stderr.write(`script total ${v.ms.toFixed(0).padStart(7)} ms ${String(v.calls).padStart(7)} calls  ${(v.ms / v.calls).toFixed(3)} ms/call  ${k}\n`);
  });
  const live = new Set<{ name: string; inner: ScriptInstance; ms: number }>();
  const fold = (name: string, units: number | undefined, ms: number): void => {
    const p = done.get(name) ?? { name, ms: 0 };
    if (units !== undefined) p.units = Math.max(p.units ?? 0, units);
    p.ms = Math.max(p.ms, ms);
    done.set(name, p);
  };
  const clock: ScriptClock = {
    ms: 0,
    calls: 0,
    take() {
      const out = { ms: this.ms, calls: this.calls };
      this.ms = 0;
      this.calls = 0;
      return out;
    },
    peaks() {
      for (const l of live) fold(l.name, l.inner.peakBudget?.(), l.ms);
      return [...done.values()].sort((a, b) => (b.units ?? -1) - (a.units ?? -1) || b.ms - a.ms || (a.name < b.name ? -1 : 1)).map((p) => ({ ...p }));
    },
  };
  return {
    clock,
    host: {
      compile(source, opts) {
        const r = host.compile(source, opts);
        if (!r.ok) return r;
        const inner = r.instance;
        const entry = { name: label ? label(source, opts.name) : opts.name, inner, ms: 0 };
        live.add(entry);
        const timed = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A): R => {
          const t = now();
          try {
            return fn(...args);
          } finally {
            const ms = now() - t;
            clock.ms += ms;
            clock.calls++;
            if (slowCall !== undefined && ms >= slowCall) process.stderr.write(`slow call ${ms.toFixed(1)} ms ${entry.name}\n`);
            if (totals) {
              const k = entry.name;
              const tt = totals.get(k) ?? { ms: 0, calls: 0 };
              tt.ms += ms;
              tt.calls++;
              totals.set(k, tt);
            }
            if (ms > entry.ms) entry.ms = ms;
          }
        };
        const instance: ScriptInstance = {
          params: inner.params,
          setup: timed(inner.setup.bind(inner)),
          tick: timed(inner.tick.bind(inner)),
          dispose: () => {
            if (live.delete(entry)) fold(entry.name, inner.peakBudget?.(), entry.ms);
            inner.dispose();
          },
        };
        return { ok: true, instance };
      },
    },
  };
}
