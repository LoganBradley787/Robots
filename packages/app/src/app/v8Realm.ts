import { createQuickJsHost, createQuickJsSyntaxCheck, createV8HostWith, libmFrom, type V8Host, type V8Realm } from '@robots/sim-core';
import quickjsBrowser from '@jitl/quickjs-singlefile-browser-release-sync';
import libmUrl from '../../../cli/libm/libm.wasm?url';

/**
 * Fast scripts: robot scripts on the browser's own engine instead of QuickJS (sim-core `script/v8.ts`, the same host
 * the CLI runs on Node). Each script gets a realm of its own: a hidden frame made for it, stripped to the language's
 * own globals, and taken out of the page before any of the script's code runs.
 *
 * Why that is safe for scripts from someone else (blueprints get shared):
 * - Taken out of the page, the frame has no parent or top (both read null), its storage reads null, its cookie is
 *   empty, and nothing it asks for is fetched (a removed frame's document is not fully active, so loads never start).
 * - Before that, everything of the page's kind on the frame's global (fetch, XMLHttpRequest, WebSocket, storage,
 *   timers, every DOM interface) is deleted, and its document's methods with it. What cannot be deleted (`window`,
 *   `document`, `location`, `top`) is left with nothing to do.
 * - Nothing of the page's own reaches the script: the host's functions (scan, send, repair, libm) live only in the
 *   prelude's closures, and every value the host hands over is a string, a number, or the realm's own buffer.
 * - Code made while running (`eval`, `Function` and its kin) is cut off, so nothing escapes the loop counter, which
 *   stops a runaway script at its budget (`script/guard.ts`) the same way on every machine.
 */

/** The globals a script's realm keeps: V8's own (`node:vm` lists them), less what the V8 host deletes anyway. */
const KEEP = new Set([
  'Object', 'Function', 'Array', 'Number', 'parseFloat', 'parseInt', 'Infinity', 'NaN', 'undefined', 'Boolean', 'String', 'Symbol', 'Promise', 'RegExp', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'globalThis', 'JSON', 'Math', 'ArrayBuffer', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'BigUint64Array', 'BigInt64Array', 'Uint8ClampedArray', 'Float32Array', 'Float64Array', 'DataView', 'Map', 'BigInt', 'Set', 'Iterator', 'WeakMap', 'WeakSet', 'Proxy', 'Reflect', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'isFinite', 'isNaN', 'Float16Array',
  // The prelude's (defined after it ran): kept, they are the script's.
]);

/**
 * Run in the realm after the prelude: code made while running is cut off (the prelude has its own `Function`
 * already, for the shapes it builds), and V8's stack trace hook cannot be set.
 */
const SEAL = String.raw`(function () {
  var define = Object.defineProperty, proto = Object.getPrototypeOf;
  var no = function () { throw new TypeError('code made while running is not available to fast scripts'); };
  no.prototype = Function.prototype;
  var kinds = [Function.prototype, proto(function* () {}), proto(async function () {}), proto(async function* () {})];
  for (var i = 0; i < kinds.length; i++) define(kinds[i], 'constructor', { value: no, writable: true, enumerable: false, configurable: true });
  define(globalThis, 'Function', { value: no, writable: true, enumerable: false, configurable: true });
  define(Error, 'prepareStackTrace', { value: undefined, writable: false, enumerable: false, configurable: false });
})`;

/** Every own key of `o` deleted but those `keep` allows; what would not go is ignored (it is left harmless). */
function strip(o: object, keep: (k: string | symbol) => boolean): void {
  for (const k of Reflect.ownKeys(o)) {
    if (keep(k)) continue;
    try {
      Reflect.deleteProperty(o, k);
    } catch {
      // An unforgeable one: stays.
    }
  }
}

/** A realm for one script (see the top of this file). */
export function frameRealm(): V8Realm {
  const frame = document.createElement('iframe');
  frame.style.display = 'none';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.appendChild(frame);
  const w = frame.contentWindow as unknown as Record<string, unknown>;
  // Indirect eval of the frame's: global code of that realm, and it still runs once the frame is gone.
  const run = w.eval as (code: string) => unknown;
  // What the realm's global object holds at first, taken before any script runs (the prelude's globals stay).
  const first = new Set<string | symbol>(Reflect.ownKeys(w));
  return {
    global: w,
    run: (code: string) => run(code),
    close() {
      (run(SEAL) as () => void)();
      const objectProto = (w.Object as ObjectConstructor).prototype;
      const doc = w.document as object;
      strip(w, (k) => !first.has(k) || (typeof k === 'string' && KEEP.has(k)));
      for (let p = Object.getPrototypeOf(w) as object | null; p && p !== objectProto; p = Object.getPrototypeOf(p) as object | null) strip(p, () => false);
      for (let p: object | null = doc; p && p !== objectProto; p = Object.getPrototypeOf(p) as object | null) strip(p, () => false);
      frame.remove();
    },
  };
}

/**
 * Whether this browser runs a realm's code once its frame is gone (Chromium does; one that drops a removed frame's
 * code, as Firefox may, cannot have fast scripts).
 */
export function realmsWork(): boolean {
  try {
    const realm = frameRealm();
    const add = realm.run('(function (a, b) { var s = 0; for (var i = 0; i < 3; i++) s += a * b; return s; })', 'probe.js', true) as (a: number, b: number) => number;
    realm.close?.();
    const later = realm.run('(function () { return 7; })', 'probe.js', true) as () => number;
    return add(2, 3) === 18 && later() === 7 && (realm.global as { top?: unknown }).top === null;
  } catch {
    return false;
  }
}

/**
 * The browser's V8 host: frames for realms, libm from its wasm, QuickJS for the scripts V8 hands over, the guard on.
 * Undefined in a browser where removed frames do not keep running (`realmsWork`): scripts stay on QuickJS there.
 */
export async function createBrowserV8Host(): Promise<V8Host | undefined> {
  if (!realmsWork()) return undefined;
  const [quick, syntax, bytes] = await Promise.all([createQuickJsHost(quickjsBrowser), createQuickJsSyntaxCheck(quickjsBrowser), fetch(libmUrl).then((r) => r.arrayBuffer())]);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const libm = libmFrom(instance.exports as Record<string, unknown>);
  return createV8HostWith({ realm: frameRealm, libm, quick, syntax, guard: true });
}
