import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { inputToFrame, type ScriptInput, type ScriptResult } from '@robots/sim-core';
import { GOLDEN_SCENES, runScene } from '../src/scenes';
import { createV8Host, type V8Host } from '../src/v8Host';

/**
 * Fast scripts (the browser's V8 host, `app/src/app/v8Realm.ts`) run here with Node's realm: the same host and the
 * same loop guard, so what the browser does with a script is what these show.
 */
let guarded: V8Host;
beforeAll(async () => {
  guarded = await createV8Host({ guard: true });
});

let layouts = 0;
const input = (): ScriptInput => ({
  frame: 1,
  dt: 1 / 60,
  time: 1 / 60,
  self: { pos: { x: 0, y: 5 }, vel: { x: 0, y: 0 }, angle: 0, angVel: 0, mass: 10, energy: { stored: 600, capacity: 600 } },
  parts: [{ id: 'propeller@0,1', type: 'propeller', tags: ['props'], pos: { x: -1, y: 5 }, angle: 0, mass: 1, in: { throttle: 0.3 }, out: {} }],
  keys: { down: [], pressed: [], released: [] },
  contacts: [],
  inbox: [],
});

function ticks(host: V8Host, src: string, n = 1): ScriptResult[] {
  const r = host.compile(src, { name: 'test.js', seed: 3 });
  if (!r.ok) return [{ ok: false, error: r.error }];
  const out: ScriptResult[] = [];
  for (let i = 0; i < n; i++) out.push(r.instance.tick(inputToFrame(input(), ++layouts)));
  r.instance.dispose();
  return out;
}

describe('fast scripts: the loop guard', () => {
  it('stops an endless loop at its budget, every machine at the same point, as QuickJS does', async () => {
    const host = await createV8Host({ guard: true });
    const [r] = ticks(host, 'function tick() { while (true) {} }');
    expect(r).toEqual({ ok: false, error: { kind: 'budget', message: 'ran too long for one tick (an endless loop?)' } });
    expect(host.unsure).toMatch(/budget/);
  });

  it('stops endless work with no loop in it (calls that double)', async () => {
    const host = await createV8Host({ guard: true });
    const [r] = ticks(host, 'function f(n) { return n <= 0 ? 0 : f(n - 1) + f(n - 1); }\nfunction tick() { f(60); }');
    expect(r?.ok === false && r.error.kind).toBe('budget');
  });

  it('stops endless top-level code', async () => {
    const host = await createV8Host({ guard: true });
    const r = host.compile('for (;;) {}\nfunction tick() {}', { name: 'top.js', seed: 1 });
    expect(r.ok === false && r.error.kind).toBe('budget');
  });

  it('keeps stopping once past the budget: a finally that swallows the stop cannot go on', async () => {
    const host = await createV8Host({ guard: true });
    const [r] = ticks(host, 'function spin() { try { for (;;) {} } finally { return 1; } }\nfunction tick() { for (;;) spin(); }');
    expect(r?.ok === false && r.error.kind).toBe('budget');
  });

  it('a busy but finite call goes through and counts its work', async () => {
    const host = await createV8Host({ guard: true });
    const [r] = ticks(host, 'function tick() { var s = 0; for (var i = 0; i < 100000; i++) s += i; set("propeller@0,1", "throttle", s > 0 ? 0.5 : 0); }');
    expect(r?.ok).toBe(true);
    expect(host.unsure).toBeUndefined();
  });

  it('code made while running is cut off (it would not be counted)', () => {
    expect(guarded.counts.quickjs).toEqual({});
    ticks(guarded, 'function tick() { eval("1"); }');
    expect(Object.keys(guarded.counts.quickjs).some((k) => /eval/.test(k))).toBe(true);
  });
});

// Every golden scene on fast scripts ends in the state recorded for QuickJS.
describe('fast scripts: golden hashes', () => {
  const recorded = JSON.parse(readFileSync(fileURLToPath(new URL('./golden-hashes.json', import.meta.url)), 'utf8')) as Record<string, string>;
  for (const scene of GOLDEN_SCENES) {
    it(`${scene.name} ends in the recorded state`, async () => {
      const host = await createV8Host({ guard: true });
      const r = await runScene(scene, { scripts: host });
      expect(r.finalHash).toBe(recorded[scene.name]);
      expect(host.unsure).toBeUndefined();
    }, 120_000);
  }
});
