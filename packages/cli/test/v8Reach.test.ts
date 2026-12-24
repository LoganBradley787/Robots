import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createQuickJsHost, createQuickJsSyntaxCheck, createV8HostWith, inputToFrame, LIBM_NAMES, type Libm, type V8Host } from '@robots/sim-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { nodeRealm } from '../src/v8Host';

/**
 * What a script on the V8 host can reach, looked at and never used (names and prototypes only). The realm here is
 * Node's; the browser's is looked at in a real browser by `app/scripts/boxCheck.mjs`. `node:vm` is no wall against
 * hostile code (Node's docs say so): these hold the host's own part, which both share.
 */
const boom = (): never => {
  throw new RangeError('dummy');
};
/** Dummy math that throws an error of the host's realm, as a function that runs out of stack would. */
const throwing = Object.fromEntries(LIBM_NAMES.map((n) => [n, boom])) as Libm;
let make: (libm: Libm) => { host: V8Host; realms: ReturnType<typeof nodeRealm>[] };
beforeAll(async () => {
  const [quick, syntax] = await Promise.all([createQuickJsHost(variant), createQuickJsSyntaxCheck(variant)]);
  make = (libm) => {
    const realms: ReturnType<typeof nodeRealm>[] = [];
    const realm = (): ReturnType<typeof nodeRealm> => {
      const r = nodeRealm();
      realms.push(r);
      return r;
    };
    return { host: createV8HostWith({ realm, libm, quick, syntax, guard: true }), realms };
  };
});

const frame = () =>
  inputToFrame({ frame: 1, dt: 1 / 60, time: 1 / 60, self: { pos: { x: 0, y: 0 }, vel: { x: 0, y: 0 }, angle: 0, angVel: 0, mass: 1, energy: { stored: 1, capacity: 1 } }, parts: [], keys: { down: [], pressed: [], released: [] }, contacts: [], inbox: [] }, 1);

describe('what a script on V8 can reach', () => {
  it('sees none of the host by name, nor the host functions the prelude took', () => {
    const { host } = make(throwing);
    const names = ['process', 'require', 'Buffer', 'fetch', 'setTimeout', 'queueMicrotask', 'console', 'WebAssembly', 'Date', 'structuredClone', '__scan', '__send', '__repair'];
    const r = host.compile(`function tick() { ${names.map((n) => `if (typeof globalThis.${n} !== 'undefined') log('${n}');`).join(' ')} }`, { name: 'look.js', seed: 1 });
    if (!r.ok) throw new Error(r.error.message);
    expect(host.counts.v8).toBe(1);
    expect(r.instance.tick(frame())).toMatchObject({ ok: true, logs: [] });
  });

  it('gets errors of its own realm from every host function, never the host\'s own object', () => {
    const { host, realms } = make(throwing);
    const r = host.compile('function tick() {}', { name: 'look.js', seed: 1 });
    const realm = realms[0];
    if (!r.ok || !realm) throw new Error('did not compile');
    // Put in from outside: the guard sends a script that catches to QuickJS.
    const calls = ['scan(1)', 'send("a", 1)', 'tank()', ...LIBM_NAMES.map((n) => `Math.${n}(2, 3)`)];
    realm.run(`globalThis.caught = []; globalThis.tick = function () { ${calls.map((c) => `try { ${c}; } catch (e) { caught.push(e); }`).join(' ')} };`, 'look2.js', false);
    const services = { scan: boom, send: boom, repair: boom };
    r.instance.tick(frame(), services);
    const caught = [...(realm.global.caught as unknown[])];
    const own = (realm.global.RangeError as { prototype: object }).prototype;
    expect(caught).toHaveLength(calls.length);
    expect(caught.filter((e) => e instanceof Error)).toEqual([]);
    expect(caught.every((e) => Object.getPrototypeOf(e) === own)).toBe(true);
    expect((caught[0] as { message: string }).message).toBe('dummy');
  });

  it('a thrown proxy or function does not throw out of the host', () => {
    const { host } = make(throwing);
    for (const what of ['new Proxy({}, { getOwnPropertyDescriptor: function () { throw 1; } })', 'function () {}', 'null']) {
      const r = host.compile(`function tick() {}\nthrow ${what};`, { name: 'thrown.js', seed: 1 });
      expect(r.ok === false && r.error.kind).toBe('throw');
    }
  });
});
