import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createQuickJsHost, createQuickJsSyntaxCheck, createV8HostWith, libmFrom, type Libm, type ScriptHost, type V8Host, type V8Realm } from '@robots/sim-core';

export { powProblem, quickJsOnly, withoutComments } from '@robots/sim-core';
export type { V8Host } from '@robots/sim-core';

/**
 * Robot scripts on Node's own engine (V8, `node:vm`) instead of QuickJS, for headless runs. The host itself, and what
 * makes a run end in the very state QuickJS's would, is sim-core's (`script/v8.ts`); this is Node's side of it: a
 * `node:vm` context per script, the libm from `libm/libm.wasm`, and QuickJS for the scripts V8 hands over.
 */

let libm: Libm | undefined;
function libmExports(): Libm {
  if (libm) return libm;
  const bytes = readFileSync(new URL('../libm/libm.wasm', import.meta.url));
  // Not in this package's types (no DOM lib); Node has it.
  const wasm = (globalThis as unknown as { WebAssembly: { Instance: new (m: unknown, i: object) => { exports: Record<string, unknown> }; Module: new (b: Uint8Array) => unknown } }).WebAssembly;
  libm = libmFrom(new wasm.Instance(new wasm.Module(bytes), {}).exports);
  return libm;
}

/** Text run in many contexts, compiled once (the prelude, the host's own setup, and each user script). */
const compiled = new Map<string, vm.Script>();

/** A fresh `node:vm` context: V8's own globals and nothing of Node's. */
export function nodeRealm(): V8Realm {
  const g = vm.createContext(vm.constants.DONT_CONTEXTIFY) as Record<string, unknown>;
  return {
    global: g,
    run(code: string, name: string, keep: boolean): unknown {
      if (!keep) return vm.runInContext(code, g);
      const key = `${name}\n${code}`;
      let s = compiled.get(key);
      if (!s) {
        s = new vm.Script(code, { filename: name });
        compiled.set(key, s);
      }
      return s.runInContext(g);
    },
  };
}

/**
 * QuickJS for the scripts the V8 host hands over, and its syntax check: one each per process, made when the first V8
 * host is, as the QuickJS host of a QuickJS run is (`scriptHost`). Every script has its own QuickJS runtime either way.
 */
let quickShared: Promise<{ quick: ScriptHost; syntax: (source: string, name: string) => string | undefined }> | undefined;
function quickJs(): NonNullable<typeof quickShared> {
  quickShared ??= Promise.all([createQuickJsHost(variant), createQuickJsSyntaxCheck(variant)]).then(([quick, syntax]) => ({ quick, syntax }));
  return quickShared;
}

/**
 * A V8 host, with QuickJS for the scripts it hands over (`V8Host`). One per run: `unsure` is the run's. `guard` counts
 * loops and calls as the browser's does (`script/guard.ts`), so a run here shows what the browser's fast scripts do.
 */
export async function createV8Host(opts: { guard?: boolean } = {}): Promise<V8Host> {
  const { quick, syntax } = await quickJs();
  return createV8HostWith({ realm: nodeRealm, libm: libmExports(), quick, syntax, ...(opts.guard ? { guard: true } : {}) });
}
