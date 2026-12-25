import { createQuickJsHost, createQuickJsSyntaxCheck, createV8HostWith, libmFrom, type V8Host, type V8Realm } from '@robots/sim-core';
import quickjsBrowser from '@jitl/quickjs-singlefile-browser-release-sync';
import libmUrl from '../../../cli/libm/libm.wasm?url';

/**
 * Fast scripts: robot scripts on the browser's own engine instead of QuickJS (sim-core `script/v8.ts`, the same host
 * the CLI runs on Node). Each script gets a realm of its own: a hidden frame, stripped to the language's own globals
 * and taken out of the page before any code but the page's own runs in it. A few are made ahead (`realmPool`).
 *
 * Why that is safe for scripts from someone else (blueprints get shared):
 * - Taken out of the page, the frame has no parent or top (both read null), its storage reads null, its cookie is
 *   empty, and nothing it asks for is fetched (a removed frame's document is not fully active, so loads never start).
 * - Before that, everything of the page's kind on the frame's global (fetch, XMLHttpRequest, WebSocket, storage,
 *   timers, every DOM interface) is deleted, and its document's methods with it. What cannot be deleted (`window`,
 *   `document`, `location`, `top`) is left with nothing to do.
 * - Nothing of the page's own reaches the script: the host's functions (scan, send, repair, libm) live only in the
 *   prelude's closures, every value the host hands over is a string, a number, or the realm's own buffer, and an error
 *   thrown inside one of them is made again as an error of the realm (`V8_WRAP`): any object of the page's would do as
 *   a way out, since its constructor's constructor is the page's own `Function`.
 * - A browser whose realms keep more than expected does not get fast scripts at all (`bare`).
 * `scripts/boxCheck.mjs` lists what a script can still reach, in a real browser.
 * - Code made while running (`eval`, `Function` and its kin) is cut off, so nothing escapes the loop counter, which
 *   stops a runaway script at its budget (`script/guard.ts`) the same way on every machine.
 */

/**
 * The globals a script's realm keeps: V8's own (`node:vm` lists them), less what the V8 host deletes anyway, and less
 * Promise: its jobs would run after the tick, and it hands a script the errors it may not catch (`script/guard.ts`).
 */
const KEEP = new Set([
  'Object', 'Function', 'Array', 'Number', 'parseFloat', 'parseInt', 'Infinity', 'NaN', 'undefined', 'Boolean', 'String', 'Symbol', 'RegExp', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'globalThis', 'JSON', 'Math', 'ArrayBuffer', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'BigUint64Array', 'BigInt64Array', 'Uint8ClampedArray', 'Float32Array', 'Float64Array', 'DataView', 'Map', 'BigInt', 'Set', 'Iterator', 'WeakMap', 'WeakSet', 'Proxy', 'Reflect', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'isFinite', 'isNaN', 'Float16Array',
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
  delete Array.fromAsync;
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

/**
 * A realm for one script (see the top of this file): cut off from the page as soon as it is made, before even the
 * host's own setup runs in it. `close` then cuts off code made while running, which the prelude still needs.
 */
export function frameRealm(): V8Realm {
  const frame = document.createElement('iframe');
  frame.style.display = 'none';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  document.body.appendChild(frame);
  const w = frame.contentWindow as unknown as Record<string, unknown>;
  // Indirect eval of the frame's: global code of that realm, and it still runs once the frame is gone.
  const run = w.eval as (code: string) => unknown;
  const objectProto = (w.Object as ObjectConstructor).prototype;
  const doc = w.document as object;
  const place = Object.getPrototypeOf(w.location) as object;
  strip(w, (k) => typeof k === 'string' && KEEP.has(k));
  for (let p = Object.getPrototypeOf(w) as object | null; p && p !== objectProto; p = Object.getPrototypeOf(p) as object | null) strip(p, () => false);
  for (let p: object | null = doc; p && p !== objectProto; p = Object.getPrototypeOf(p) as object | null) strip(p, () => false);
  strip(place, () => false);
  frame.remove();
  return {
    global: w,
    run: (code: string) => run(code),
    close: () => (run(SEAL) as () => void)(),
  };
}

/** Realms kept ready: a titan can launch a few dozen small robots at once, each with a script of its own. */
const READY = 32;

/**
 * Realms made ahead, one per idle moment of the page: making one takes a millisecond or two (a whole frame of the
 * page's), and a launch of many small robots needs them all in one tick. An empty pool makes one on the spot.
 */
export function realmPool(make: () => V8Realm = frameRealm, idle: (f: () => void) => void = whenIdle): () => V8Realm {
  const ready: V8Realm[] = [];
  let waiting = false;
  const fill = (): void => {
    waiting = false;
    if (ready.length < READY) ready.push(make());
    refill();
  };
  const refill = (): void => {
    if (waiting || ready.length >= READY) return;
    waiting = true;
    idle(fill);
  };
  refill();
  return () => {
    const realm = ready.pop() ?? make();
    refill();
    return realm;
  };
}

/** `f` when the page has nothing to do, or within a fifth of a second (a page that is never idle still gets its realms). */
function whenIdle(f: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => f(), { timeout: 200 });
  else setTimeout(f, 50);
}

/** What a closed realm's global still has besides the language: they cannot be deleted. */
const STUCK = new Set(['window', 'document', 'location', 'top']);

/**
 * Whether a closed realm (no script's code in it yet) kept only what is known to be harmless: the language, the
 * prelude's and host's own names, the four that cannot be deleted, and on the prototypes of its window and document
 * nothing but constants (numbers and text). A browser, or an extension of it, that leaves anything else has no fast scripts.
 */
function bare(global: object, before: ReadonlySet<string | symbol>): boolean {
  if (Reflect.ownKeys(global).some((k) => before.has(k) && !(typeof k === 'string' && (KEEP.has(k) || STUCK.has(k))))) return false;
  const doc = (global as { document?: object | null }).document;
  const root = (global as { Object: ObjectConstructor }).Object.prototype;
  for (const from of [Object.getPrototypeOf(global) as object | null, doc ?? null]) {
    for (let p = from; p && p !== root; p = Object.getPrototypeOf(p) as object | null) {
      for (const k of Reflect.ownKeys(p)) {
        const d = Object.getOwnPropertyDescriptor(p, k);
        if (!(p === doc && k === 'location') && typeof d?.value !== 'number' && typeof d?.value !== 'string') return false;
      }
    }
  }
  return true;
}

/**
 * Whether this browser runs a realm's code once its frame is gone (Chromium does; one that drops a removed frame's
 * code, as Firefox may, cannot have fast scripts).
 */
export function realmsWork(): boolean {
  try {
    const realm = frameRealm();
    const before = new Set(Reflect.ownKeys(realm.global));
    const add = realm.run('(function (a, b) { var s = 0; for (var i = 0; i < 3; i++) s += a * b; return s; })', 'probe.js', true) as (a: number, b: number) => number;
    realm.close?.();
    const later = realm.run('(function () { return 7; })', 'probe.js', true) as () => number;
    return add(2, 3) === 18 && later() === 7 && (realm.global as { top?: unknown }).top === null && bare(realm.global, before);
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
  return createV8HostWith({ realm: realmPool(), libm, quick, syntax, guard: true });
}
