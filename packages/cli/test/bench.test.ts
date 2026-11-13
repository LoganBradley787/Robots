import { describe, expect, it } from 'vitest';
import type { ScriptHost, ScriptInstance, ScriptResult } from '@robots/sim-core';
import { bench, formatBench } from '../src/commands/bench';
import { timedHost } from '../src/timedHost';

describe('timedHost', () => {
  it('sums the time and calls spent in setup and tick, and take() resets them', () => {
    const ok: ScriptResult = { ok: true, writes: [], logs: [], marks: [] };
    const inner: ScriptHost = {
      compile: () => ({ ok: true, instance: { params: {}, setup: () => ok, tick: () => ok, dispose: () => undefined } }),
    };
    let t = 0;
    const { host, clock } = timedHost(inner, () => (t += 2));
    const r = host.compile('', { name: 'x', seed: 1 });
    if (!r.ok) throw new Error('compile failed');
    const frame = {} as Parameters<typeof r.instance.tick>[0];
    r.instance.setup(frame);
    r.instance.tick(frame);
    r.instance.tick(frame);
    expect(clock.take()).toEqual({ ms: 6, calls: 3 });
    expect(clock.take()).toEqual({ ms: 0, calls: 0 });
  });

  it('keeps each script file\'s busiest call: units from the backend, time from the clock, copies together', () => {
    const ok: ScriptResult = { ok: true, writes: [], logs: [], marks: [] };
    let units = 0;
    const inner: ScriptHost = {
      compile: () => {
        let peak = 0;
        return { ok: true, instance: { params: {}, setup: () => ok, tick: () => ((peak = Math.max(peak, ++units)), ok), dispose: () => undefined, peakBudget: () => peak } };
      },
    };
    let t = 0;
    const { host, clock } = timedHost(inner, () => (t += 1), (source) => (source === 'p' ? 'robot.pilot.js' : 'dart.js'));
    const frame = {} as Parameters<ScriptInstance['tick']>[0];
    const one = (src: string): ScriptInstance => {
      const r = host.compile(src, { name: 'pilot.js', seed: 1 });
      if (!r.ok) throw new Error('compile failed');
      return r.instance;
    };
    const pilot = one('p');
    const dart1 = one('d');
    const dart2 = one('d');
    pilot.tick(frame);
    dart1.tick(frame);
    dart2.tick(frame);
    dart1.dispose();
    expect(clock.peaks()).toEqual([
      { name: 'dart.js', units: 3, ms: 1 },
      { name: 'robot.pilot.js', units: 1, ms: 1 },
    ]);
  });

  it('passes compile errors through untouched', () => {
    const inner: ScriptHost = { compile: () => ({ ok: false, error: { kind: 'compile', message: 'no tick' } }) };
    expect(timedHost(inner).host.compile('', { name: 'x', seed: 1 })).toEqual({ ok: false, error: { kind: 'compile', message: 'no tick' } });
  });
});

describe('bench', () => {
  it('times one hovering drone and reports scripts, the rest, calls, and a hash', async () => {
    const [row] = await bench({ scene: 'hover', n: 1, seconds: 0.2 });
    expect(row?.ticks).toBe(12);
    expect(row?.callsPerTick).toBe(2);
    expect(row?.scriptMs).toBeGreaterThan(0);
    expect(row?.avgMs).toBeGreaterThanOrEqual(row?.scriptMs ?? Infinity);
    expect(row?.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(formatBench(row ? [row] : [])).toContain('hover      1');
  });

  it('gives the same hash twice (a bench run doubles as a determinism check)', async () => {
    const [a] = await bench({ scene: 'battle', n: 1, seconds: 0.5 });
    const [b] = await bench({ scene: 'battle', n: 1, seconds: 0.5 });
    expect(a?.hash).toBe(b?.hash);
    expect(a?.callsPerTick).toBeGreaterThan(0);
  });
});
