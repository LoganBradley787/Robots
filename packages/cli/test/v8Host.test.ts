import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createQuickJsHost, inputToFrame, parseWorldFile, World, type ScriptHost, type ScriptInput, type ScriptInstance, type ScriptResult } from '@robots/sim-core';
import { GOLDEN_SCENES, runScene } from '../src/scenes';
import { createV8Host, powProblem, quickJsOnly, type V8Host } from '../src/v8Host';
import { runDuels, DuelPool } from '../src/duelPool';
import { draftFolder } from './cli';

let quick: ScriptHost;
let v8: V8Host;
beforeAll(async () => {
  quick = await createQuickJsHost(variant);
  v8 = await createV8Host();
});

let layouts = 0;
const input = (): ScriptInput => ({
  frame: 1,
  dt: 1 / 60,
  time: 1 / 60,
  self: { pos: { x: 0, y: 5 }, vel: { x: 0, y: -1 }, angle: 0, angVel: 0, mass: 10, energy: { stored: 600, capacity: 600 } },
  parts: [{ id: 'propeller@0,1', type: 'propeller', tags: ['props'], pos: { x: -1, y: 5 }, angle: 0, mass: 1, in: { throttle: 0.3 }, out: {} }],
  keys: { down: [], pressed: [], released: [] },
  contacts: [],
  inbox: [],
});

/** One tick of `src` on a host, with the same seed and frame. */
function tickOn(host: ScriptHost, src: string): ScriptResult {
  const r = host.compile(src, { name: 'test.js', seed: 11 });
  if (!r.ok) throw new Error(`${r.error.kind}: ${r.error.message}`);
  const out = r.instance.tick(inputToFrame(input(), ++layouts));
  r.instance.dispose();
  return out;
}

/** Both engines' writes, value for value, bit for bit (`Object.is`, so -0 is not 0). */
function sameOnBoth(src: string): number {
  const a = tickOn(quick, src);
  const b = tickOn(v8, src);
  if (!a.ok || !b.ok) throw new Error(`a tick failed: ${JSON.stringify([a, b])}`);
  expect(b.writes.map((w) => w.channel)).toEqual(a.writes.map((w) => w.channel));
  const differ = a.writes.filter((w, i) => !Object.is(w.value, b.writes[i]?.value)).map((w, i) => `${w.channel}: ${w.value} vs ${b.writes[i]?.value}`);
  expect(differ).toEqual([]);
  expect(v8.unsure).toBeUndefined();
  return a.writes.length;
}

describe('V8 script host', () => {
  it('parts read the same on both engines over calls: a held part follows its body, a write lasts one call, a dropped part keeps its last place, a number that is not finite reads null', () => {
    const part = (id: string, x: number, y: number, angle: number) => ({ id, type: 'frame', tags: [id], pos: { x, y }, angle, mass: 1, in: {}, out: {} });
    const frames: [number, ScriptInput][] = [
      [1, { ...input(), frame: 1, parts: [part('a', 1, 2, 0.5), part('b', 3, 4, 0.25)] }],
      [1, { ...input(), frame: 2, parts: [part('a', 5, 6, 0.75), part('b', 7, 8, 0.125)] }],
      [2, { ...input(), frame: 3, parts: [part('b', 9, 10, 1)] }],
      [2, { ...input(), frame: 4, parts: [part('b', Number.NaN, 12, 2)] }],
      [2, { ...input(), frame: 5, parts: [part('b', 13, 14, 3)] }],
    ];
    const src = `var held, heldPos, heldB;
      function n(v) { return v === null ? -1 : v; }
      function tick() {
        if (frame === 1) { held = parts[0]; heldPos = parts[0].pos; heldB = parts[1]; }
        var last = parts[parts.length - 1];
        set('t', 'hx' + frame, n(held.pos.x)); set('t', 'hpx' + frame, n(heldPos.x)); set('t', 'ha' + frame, n(held.angle));
        set('t', 'bx' + frame, n(heldB.pos.x)); set('t', 'y' + frame, n(last.pos.y)); set('t', 'lx' + frame, n(last.pos.x));
        last.pos.y = 99; last.angle = 7;
        set('t', 'w' + frame, n(last.pos.y)); set('t', 'wa' + frame, n(last.angle));
        set('t', 'json' + frame, JSON.stringify(parts).length); set('t', 'keys' + frame, Object.keys(last.pos).length * 10 + Object.keys(last).indexOf('angle'));
      }`;
    const run = (host: ScriptHost): Record<string, number> => {
      const r = host.compile(src, { name: 'held.js', seed: 1 });
      if (!r.ok) throw new Error(r.error.message);
      const out: Record<string, number> = {};
      for (const [id, inp] of frames) {
        const res = r.instance.tick(inputToFrame(inp, layouts + id));
        if (!res.ok) throw new Error(res.error.message);
        for (const w of res.writes) out[w.channel] = w.value;
      }
      r.instance.dispose();
      return out;
    };
    const a = run(quick);
    layouts += 10;
    expect(run(v8)).toEqual(a);
    layouts += 10;
    expect(a).toMatchObject({ hx1: 1, hx2: 5, hpx2: 5, ha2: 0.75, hx3: 5, hpx3: 5, ha3: 0.75, bx2: 7, bx3: 7, y2: 8, w2: 99, wa2: 7, y3: 10, lx4: -1, y4: 12, lx5: 13 });
  });

  it('parts stays a plain array after a script changes Array[Symbol.species], as on QuickJS', () => {
    const src = `class X extends Array {}; var n = 0; function tick() { if (++n === 2) Object.defineProperty(Array, Symbol.species, { get: function () { return X; } }); set('a', 'x' + n, parts instanceof X ? 1 : Array.isArray(parts) ? 2 : 3); }`;
    for (const host of [quick, v8]) {
      const r = host.compile(src, { name: 'species.js', seed: 1 });
      if (!r.ok) throw new Error(r.error.message);
      const values = [1, 2, 3].map(() => {
        const out = r.instance.tick(inputToFrame(input(), ++layouts));
        return out.ok ? out.writes[0]?.value : undefined;
      });
      r.instance.dispose();
      expect(values).toEqual([2, 2, 2]);
    }
  });

  it('every Math function gives QuickJS bits, where V8 alone would not', () => {
    const fns = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'expm1', 'log1p', 'log2', 'log10', 'cbrt', 'sqrt', 'round', 'floor', 'ceil', 'trunc', 'sign', 'fround'];
    // Inputs known to part V8 from QuickJS (sin, cos, exp, log, pow, hypot, log10 differ there), and some spread.
    const xs = [-0.735641360282898, 0.7866279981099069, 3, 0.1, -0.5, 2.5216926569981437, 10.370987066999078, 1e-7, 700.5, -12.3456789, 0.9999999999999999, 5e-324];
    const src = `var fns = ${JSON.stringify(fns)}, xs = ${JSON.stringify(xs)};
      function tick() {
        var k = 0;
        for (var i = 0; i < fns.length; i++) for (var j = 0; j < xs.length; j++) set('m', fns[i] + j, Math[fns[i]](xs[j]));
        for (var j = 0; j < xs.length; j++) {
          set('m', 'pow' + j, Math.pow(xs[j], 1.37)); set('m', 'sq' + j, xs[j] ** 2); set('m', 'atan2' + j, Math.atan2(xs[j], 0.3));
          set('m', 'h2' + j, Math.hypot(xs[j], 1.1)); set('m', 'h3' + j, Math.hypot(xs[j], 1.1, -2.2)); set('m', 'h1' + j, Math.hypot(-xs[j]));
        }
        set('m', 'p1', Math.pow(1, Infinity)); set('m', 'p2', Math.pow(2, -0.5)); set('m', 'p3', Math.pow(-8, 1 / 3));
      }`;
    expect(sameOnBoth(src)).toBeGreaterThan(300);
  });

  it('sorts as QuickJS does, comparator calls and all, even with a comparator that is not consistent', () => {
    const src = `
      function run(tag, list, cmp) {
        var calls = 0, a = list.slice();
        a.sort(function (x, y) { calls++; return cmp(x, y); });
        for (var i = 0; i < a.length; i++) set(tag, 'v' + i, typeof a[i] === 'number' ? a[i] : a[i].k);
        set(tag, 'calls', calls);
      }
      function tick() {
        var nums = [], objs = [];
        for (var i = 0; i < 60; i++) { nums.push(Math.floor(random() * 20)); objs.push({ k: random() < 0.2 ? NaN : random() * 10 }); }
        run('consistent', nums, function (a, b) { return a - b; });
        run('nan', objs, function (a, b) { return a.k - b.k; });
        run('random', nums, function () { return random() - 0.5; });
        run('flip', nums, function (a, b) { return (a + b) % 3 - 1; });
        var d = [5, 1, 4, 1, 5, 9, 2, 6, 5, 3, undefined, 'x', 10].sort();
        for (var i = 0; i < d.length; i++) set('default', 'v' + i, typeof d[i] === 'number' ? d[i] : d[i] === undefined ? -1 : -2);
        var t = nums.toSorted(function (a, b) { return b - a; });
        for (var i = 0; i < t.length; i++) set('toSorted', 'v' + i, t[i]);
      }`;
    expect(sameOnBoth(src)).toBeGreaterThan(300);
  });

  it('has the globals QuickJS has and no more', () => {
    const names = ['Date', 'Intl', 'Atomics', 'WeakRef', 'FinalizationRegistry', 'console', 'WebAssembly', 'SharedArrayBuffer', 'Proxy', 'Reflect', 'BigInt', 'Symbol', 'Map', 'JSON', 'eval', 'globalThis'];
    const src = `var names = ${JSON.stringify(names)}; function tick() { for (var i = 0; i < names.length; i++) set('g', names[i], typeof globalThis[names[i]] === 'undefined' ? 0 : 1); set('g', 'raw', typeof JSON.rawJSON === 'undefined' ? 0 : 1); set('g', 'cst', typeof Error.captureStackTrace === 'undefined' ? 0 : 1); set('g', 'name', Math.sin.name === 'sin' && Math.hypot.length === 2 ? 1 : 0); }`;
    sameOnBoth(src);
  });

  it('only takes ** as ** 2: any other exponent sends the script to QuickJS', () => {
    expect(powProblem('/** a doc ** comment */ var d = (x - y) ** 2 + z ** 2; // w ** 3')).toBeUndefined();
    expect(powProblem('var c = x ** 3;')).toMatch(/other than a plain 2/);
    expect(powProblem('var c = `${x ** 0.5}`;')).toMatch(/other than a plain 2/);
    expect(powProblem('x **= 2;')).toMatch(/other than a plain 2/);
    const total = (): number => Object.values(v8.counts.quickjs).reduce((a, b) => a + b, 0);
    const before = total();
    // On QuickJS, so its own pow: the same bits as QuickJS by construction.
    sameOnBoth(`function tick() { set('p', 'c', Math.PI ** 3); set('p', 'd', Math.atan2(1 ** 3, 2)); }`);
    expect(total()).toBe(before + 1);
  });

  it('a call hands back the same writes, logs and sleep on both engines, whether or not it has more to say than a sleep', () => {
    const src = `var n = 0;
      function tick() {
        n++;
        set('a', 'x', n); set('a', 'y', -0); set('b', 'z', 1 / 3);
        if (n % 2 === 0) sleep(n === 2 ? 30 : 7);
        if (n === 3) log('three');
        if (n === 4) sleep(99);
      }`;
    const run = (host: ScriptHost): ScriptResult[] => {
      const r = host.compile(src, { name: 'sleepy.js', seed: 1 });
      if (!r.ok) throw new Error(r.error.message);
      const frame = inputToFrame(input(), ++layouts);
      const out = [1, 2, 3, 4, 5].map(() => r.instance.tick(frame));
      r.instance.dispose();
      return out;
    };
    const q = run(quick);
    expect(run(v8)).toEqual(q);
    expect(q.map((o) => (o.ok ? o.sleep : 'failed'))).toEqual([undefined, 30, undefined, 30, undefined]);
    expect(q[2]).toMatchObject({ ok: true, logs: ['three'] });
    expect(q.map((o) => (o.ok ? Object.is(o.writes[1]?.value, 0) : false))).toEqual([true, true, true, true, true]);
  });

  it('a param named __proto__ reads as on QuickJS (an object literal there, not JSON)', () => {
    const params = JSON.parse('{"__proto__": 5, "speed": 2}') as Record<string, number>;
    const src = `var a = param('__proto__', 3), b = param('speed', 1); function tick() { set('p', 'a', a); set('p', 'b', b); }`;
    const on = (host: ScriptHost): number[] => {
      const r = host.compile(src, { name: 'proto.js', seed: 1, params });
      if (!r.ok) throw new Error(r.error.message);
      const out = r.instance.tick(inputToFrame(input(), ++layouts));
      r.instance.dispose();
      return out.ok ? out.writes.map((w) => w.value) : [];
    };
    expect(on(v8)).toEqual(on(quick));
    expect(on(quick)).toEqual([3, 2]);
  });

  // As parity.test.ts on QuickJS: on every call, what a script holds is what the old JSON input gave it, key order and
  // all (V8 reads parts through getters shared by every part, lazyPoses). A few scenes, with parts lost and layouts patched.
  for (const name of ['drone-bombed', 'battle-2v2', 'fab-drone', 'hunter-flares']) {
    it(`scripts on V8 see what QuickJS's see: ${name}`, async () => {
      const scene = GOLDEN_SCENES.find((s) => s.name === name);
      if (!scene) throw new Error(`no scene ${name}`);
      const inner = await createV8Host();
      let expected = '';
      let calls = 0;
      const mismatches: string[] = [];
      const check = (instance: ScriptInstance, when: string): void => {
        calls++;
        const raw = instance.inspect?.() ?? '';
        const seen = raw === '' ? raw : JSON.stringify(JSON.parse(raw));
        if (seen !== expected && mismatches.length < 3) mismatches.push(`${when}\n  saw:      ${seen.slice(0, 600)}\n  expected: ${expected.slice(0, 600)}`);
      };
      const host: ScriptHost = {
        compile(source, opts) {
          const r = inner.compile(source, { ...opts, inspect: true });
          if (!r.ok) return r;
          const i = r.instance;
          return {
            ok: true,
            instance: {
              params: i.params,
              setup: (frame, services) => {
                const out = i.setup(frame, services);
                if (out.ok) check(i, `${opts.name} setup`);
                return out;
              },
              tick: (frame, services) => {
                const out = i.tick(frame, services);
                if (out.ok) check(i, `${opts.name} tick`);
                return out;
              },
              dispose: () => i.dispose(),
              inspect: () => i.inspect?.() ?? '',
            },
          };
        },
      };
      await runScene(scene, { scripts: host, scriptProbe: (_robot, reference) => void (expected = JSON.stringify(reference())) });
      expect(mismatches).toEqual([]);
      expect(calls).toBeGreaterThan(100);
      expect(inner.unsure).toBeUndefined();
    }, 60_000);
  }

  it('a script that catches errors runs on QuickJS (V8 words its errors differently)', async () => {
    const h = await createV8Host();
    const src = `function tick() { try { null.x; } catch (e) { log(e.message); } }`;
    const r = h.compile(src, { name: 'c.js', seed: 1 });
    expect(h.counts.quickjs).toEqual({ 'it catches errors (V8 words them differently)': 1 });
    if (!r.ok) throw new Error('did not compile');
    expect(r.instance.tick(inputToFrame(input(), ++layouts))).toMatchObject({ ok: true, logs: ["cannot read property 'x' of null"] });
    // In a comment it is nothing (in a string it still counts: that only costs speed).
    expect(quickJsOnly('// catch\n/* catch */ function tick() {}')).toBeUndefined();
  });

  it('what QuickJS has and V8 lacks, or prints differently, leaves the run unsure', async () => {
    for (const [src, why] of [
      ['function tick() { log((5.5).toString(2)); }', /printed in base 2/],
      ['function tick() { Math.sumPrecise([1, 2]); }', /Math.sumPrecise/],
      ['function tick() { log((255).toString()); log((255).toString(10)); }', undefined],
    ] as const) {
      const h = await createV8Host();
      const r = h.compile(src, { name: 'u.js', seed: 1 });
      if (!r.ok) throw new Error('did not compile');
      r.instance.tick(inputToFrame(input(), ++layouts));
      if (why === undefined) expect(h.unsure).toBeUndefined();
      else expect(h.unsure).toMatch(why);
    }
  });

  it('a script QuickJS cannot compile runs on QuickJS, and fails as it always did', async () => {
    const h = await createV8Host();
    const src = 'function tick( { set(';
    const r = h.compile(src, { name: 'bad.js', seed: 1 });
    expect(r).toEqual(quick.compile(src, { name: 'bad.js', seed: 1 }));
    expect(h.counts.quickjs).toEqual({ 'QuickJS cannot compile it': 1 });
    expect(h.unsure).toBeUndefined();
  });

  it('a script that throws leaves the run unsure (it must be run again on QuickJS)', async () => {
    const h = await createV8Host();
    const r = h.compile(`function tick() { null.x; }`, { name: 'boom.js', seed: 1 });
    if (!r.ok) throw new Error('did not compile');
    expect(r.instance.tick(inputToFrame(input(), ++layouts))).toMatchObject({ ok: false, error: { kind: 'throw' } });
    expect(h.unsure).toMatch(/a script threw: TypeError/);
  });

  it('a duel on V8 in the pool ends as on QuickJS; one with a script that throws is run again on QuickJS', async () => {
    const dir = draftFolder({
      'thrower.json': { format: 1, name: 'thrower', grid: ['F  C  F'], scripts: [{ id: 'boom', source: { file: 'thrower.boom.js' } }] },
      'thrower.boom.js': 'function tick() { if (frame > 30) undefinedThing(); }',
    });
    const jobs = [
      { m: { kind: 'match' as const, a: { name: 'enemy-drone' }, b: { name: 'enemy-gun-drone' }, seed: 3 }, opts: { seconds: 3 } },
      { m: { kind: 'match' as const, a: { name: `${dir}/thrower.json` }, b: { name: 'car' }, seed: 1 }, opts: { seconds: 2 } },
    ];
    const [q, v] = await Promise.all([runDuels(jobs, 2), runDuels(jobs.map((j) => ({ ...j, opts: { ...j.opts, engine: 'v8' as const } })), 2)]);
    expect(v.map((r) => r.report?.finalHash)).toEqual(q.map((r) => r.report?.finalHash));
    expect(v[0]?.engine).toBe('v8');
    expect(v[1]?.engine).toMatch(/^quickjs \(V8 gave up: a script threw: ReferenceError/);
    expect(v[1]?.report?.scriptCrashes.map((c) => c.message)).toEqual(q[1]?.report?.scriptCrashes.map((c) => c.message));
  }, 60_000);

  it('own() reads busy on V8 as on QuickJS: a gyro on its defaults is in use and cannot be healed', async () => {
    const open = parseWorldFile({ name: 'open', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });
    const source = "function tick() { if (frame === 10 || frame === 80) log(JSON.stringify([own({ of: 'gyro@0,0' })[0].busy, heal('gyro@0,0')])); if (frame >= 20) set('gyro@0,0', 'damp', 0); }";
    const logs = async (h: ScriptHost): Promise<string[]> => {
      const w = await World.create({ seed: 1, scripts: h }, open);
      const r = w.spawnBlueprint({ format: 1, name: 'bot', grid: ['G  C'], scripts: [{ id: 'p', source }] }, { x: 0, y: 0.6 });
      r.repair = { tank: 10, jobs: [] };
      (r.parts.get('gyro@0,0') as { health: number }).health = 10;
      for (let i = 0; i < 82; i++) w.step();
      const out = w.scriptLogs.map((l) => l.text);
      w.dispose();
      return out;
    };
    const h = await createV8Host();
    const [q, v] = [await logs(quick), await logs(h)];
    expect(q).toEqual(['[1,{"ok":false,"why":"in use"}]', expect.stringMatching(/^\[0,\{"ok":true/)]);
    expect(v).toEqual(q);
    expect(h.unsure).toBeUndefined();
  });

  it('a V8 duel whose script never returns is stopped and run again on QuickJS', async () => {
    const dir = draftFolder({
      'looper.json': { format: 1, name: 'looper', grid: ['F  C  F'], scripts: [{ id: 'spin', source: { file: 'looper.spin.js' } }] },
      'looper.spin.js': 'function tick() { if (frame > 10) while (true) {} }',
    });
    const pool = new DuelPool(1, { hangMs: 1500 });
    try {
      const r = await pool.run({ kind: 'match', a: { name: `${dir}/looper.json` }, b: { name: 'car' }, seed: 1 }, { seconds: 1, engine: 'v8' });
      expect(r.engine).toMatch(/^quickjs \(V8 gave up: a script did not return/);
      expect(r.report?.scriptCrashes.map((c) => c.kind)).toEqual(['budget']);
    } finally {
      await pool.close();
    }
  }, 60_000);
});
