import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { createQuickJsHost, createQuickJsSyntaxCheck, PRELUDE, Prng, readScanText, readScriptResult, readScriptSpecs, type CompileOptions, type CompileResult, type ScriptError, type ScriptFrame, type ScriptHost, type ScriptInstance, type ScriptResult } from '@robots/sim-core';

/** `readScriptResult`'s second argument: how a call's result is read with `__binWrites` (sim-core's `BinResult`). */
type BinResult = NonNullable<Parameters<typeof readScriptResult>[1]>;

/**
 * Robot scripts on Node's own engine (V8, `node:vm`) instead of QuickJS, for headless runs only (the browser and every
 * default stay on QuickJS). Experimental: see `docs` in the branch report. The same prelude and scripts run, and a run
 * is meant to end in the very state QuickJS's would. What makes that hold:
 *
 * - Math: every function QuickJS takes from its libm comes from `libm/libm.wasm`, the same musl sources built by the
 *   same emscripten at the same -Oz (V8's own Math differs in 17 functions). Exact ones (`sqrt`, `floor`, `round`,
 *   `min`, ...) are V8's: the spec leaves them no choice.
 * - `**` is V8's own operator, so a script may use it only as `** 2`, where both engines compute `x * x` by
 *   construction (fdlibm and musl's pow_small both return x*x for y = 2). Any other `**` sends the script to QuickJS.
 * - Globals V8 has and QuickJS does not (`Date`, `Intl`, `WebAssembly`, `console`, ...) are deleted.
 * - A script QuickJS cannot compile runs on QuickJS (it fails there as it always did).
 * - Anything V8 cannot decide the same way (a script that throws, overflows its stack, or hangs) sets `unsure`: the
 *   caller must throw the run away and run it again on QuickJS. Budget, memory and stack limits are not enforced
 *   here, so a script that would have gone past one under QuickJS but not here is NOT caught (the branch report).
 */
export interface V8Host extends ScriptHost {
  /** Why this run cannot be trusted to match QuickJS, once something has happened that V8 cannot decide the same way. */
  readonly unsure: string | undefined;
  /** Scripts compiled on V8, and on QuickJS because they could not be (by reason). */
  readonly counts: { v8: number; quickjs: Record<string, number> };
}

const LIBM_NAMES = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'expm1', 'log1p', 'log2', 'log10', 'cbrt', 'atan2', 'pow', 'hypot'] as const;

let libm: Record<string, (...a: number[]) => number> | undefined;
function libmExports(): Record<string, (...a: number[]) => number> {
  if (libm) return libm;
  const bytes = readFileSync(new URL('../libm/libm.wasm', import.meta.url));
  // Not in this package's types (no DOM lib); Node has it.
  const wasm = (globalThis as unknown as { WebAssembly: { Instance: new (m: unknown, i: object) => { exports: Record<string, unknown> }; Module: new (b: Uint8Array) => unknown } }).WebAssembly;
  const exports = new wasm.Instance(new wasm.Module(bytes), {}).exports;
  (exports._initialize as (() => void) | undefined)?.();
  const out: Record<string, (...a: number[]) => number> = {};
  for (const n of LIBM_NAMES) out[n] = exports[`m_${n}`] as (...a: number[]) => number;
  libm = out;
  return out;
}

/**
 * Run first in every context: QuickJS's globals and nothing more, and its Math. Each function is a function of the
 * context (not the wasm export itself), named and sized as QuickJS's, converting its arguments with ToNumber in order.
 * `pow` and `hypot` do what QuickJS's own js_pow and js_math_hypot do around libm.
 */
const CLEAN = new vm.Script(
  String.raw`(function (w, unsure) {
  var extra = ['Date', 'Intl', 'Atomics', 'FinalizationRegistry', 'WeakRef', 'console', 'SuppressedError', 'DisposableStack', 'AsyncDisposableStack', 'WebAssembly'];
  for (var i = 0; i < extra.length; i++) delete globalThis[extra[i]];
  delete JSON.rawJSON; delete JSON.isRawJSON; delete Error.captureStackTrace;
  var abs = Math.abs, finite = isFinite, define = Object.defineProperty;
  // What QuickJS has and V8 does not, and what the two engines print differently: the run cannot be trusted (it is
  // run again on QuickJS), whatever the script then does with the result or the error.
  function missing(name) { return function () { unsure(name + ' (QuickJS has it, V8 does not)'); throw new TypeError(name + ' is not a function'); }; }
  define(Math, 'sumPrecise', { value: missing('Math.sumPrecise'), writable: true, enumerable: false, configurable: true });
  define(Map.prototype, 'getOrInsert', { value: missing('Map getOrInsert'), writable: true, enumerable: false, configurable: true });
  define(Map.prototype, 'getOrInsertComputed', { value: missing('Map getOrInsertComputed'), writable: true, enumerable: false, configurable: true });
  define(globalThis, 'InternalError', { value: missing('InternalError'), writable: true, enumerable: false, configurable: true });
  var numberToString = Number.prototype.toString;
  define(Number.prototype, 'toString', { value: function toString(radix) {
    if (radix !== undefined && +radix !== 10) unsure('a number printed in base ' + radix + ' (V8 and QuickJS print some differently)');
    return numberToString.call(this, radix);
  }, writable: true, enumerable: false, configurable: true });
  function put(f) { define(Math, f.name, { value: f, writable: true, enumerable: false, configurable: true }); }
  var sin_ = w.sin, cos_ = w.cos, tan_ = w.tan, asin_ = w.asin, acos_ = w.acos, atan_ = w.atan, exp_ = w.exp, log_ = w.log, sinh_ = w.sinh, cosh_ = w.cosh, tanh_ = w.tanh, asinh_ = w.asinh, acosh_ = w.acosh, atanh_ = w.atanh, expm1_ = w.expm1, log1p_ = w.log1p, log2_ = w.log2, log10_ = w.log10, cbrt_ = w.cbrt, atan2_ = w.atan2, pow_ = w.pow, hypot_ = w.hypot;
  put(function sin(x) { return sin_(+x); });
  put(function cos(x) { return cos_(+x); });
  put(function tan(x) { return tan_(+x); });
  put(function asin(x) { return asin_(+x); });
  put(function acos(x) { return acos_(+x); });
  put(function atan(x) { return atan_(+x); });
  put(function exp(x) { return exp_(+x); });
  put(function log(x) { return log_(+x); });
  put(function sinh(x) { return sinh_(+x); });
  put(function cosh(x) { return cosh_(+x); });
  put(function tanh(x) { return tanh_(+x); });
  put(function asinh(x) { return asinh_(+x); });
  put(function acosh(x) { return acosh_(+x); });
  put(function atanh(x) { return atanh_(+x); });
  put(function expm1(x) { return expm1_(+x); });
  put(function log1p(x) { return log1p_(+x); });
  put(function log2(x) { return log2_(+x); });
  put(function log10(x) { return log10_(+x); });
  put(function cbrt(x) { return cbrt_(+x); });
  put(function atan2(y, x) { y = +y; x = +x; return atan2_(y, x); });
  put(function pow(x, y) { x = +x; y = +y; return !finite(y) && abs(x) === 1 ? NaN : pow_(x, y); });
  put(function hypot(a, b) {
    var n = arguments.length, r = 0;
    // Two arguments (nearly every call): what the loop below does for them, without reading arguments.
    if (n === 2) return hypot_(+a, +b);
    if (n > 0) {
      r = +arguments[0];
      if (n === 1) r = abs(r);
      else for (var i = 1; i < n; i++) r = hypot_(r, +arguments[i]);
    }
    return r;
  });
})`,
  { filename: 'v8-clean.js' },
);

/**
 * QuickJS's `Array.prototype.sort` and `toSorted`, ported (quickjs.c js_array_sort, js_array_cmp_generic,
 * js_array_toSorted; cutils.c rqsort, heapsortx, med3): the same comparator calls in the same order, so the same
 * result even for a comparator that is not consistent (one that can return NaN, or random), where V8's TimSort and
 * QuickJS's quicksort part ways. One thing cannot be copied: QuickJS skips the call for two values with the same
 * bits, which it can see and JS cannot (a number stored as an integer or a double); here that is the same object, or
 * numbers, booleans or null that are the same (`Object.is`). It differs only for a comparator with side effects or one
 * that does not return 0 for a value against itself.
 */
const SORT = new vm.Script(
  String.raw`(function () {
  'use strict';
  var is = Object.is, define = Object.defineProperty;
  function same(a, b) {
    var t = typeof a;
    if (t !== typeof b) return false;
    if (t === 'object' || t === 'function') return a === b;
    if (t === 'number' || t === 'boolean') return is(a, b);
    return false;
  }
  // The slots as three lists side by side, each slot's value, its text (null until the default order needs it) and
  // the index it came from, moved together: no object made per slot.
  function sortSlots(vals, strs, poss, method) {
    var failed = false, error;
    function cmp(i, j) {
      if (failed) return 0;
      var c;
      if (method !== undefined) {
        var a = vals[i], b = vals[j];
        if (!same(a, b)) {
          try {
            var r = +method(a, b);
          } catch (e) {
            failed = true;
            error = e;
            return 0;
          }
          c = r > 0 ? 1 : r < 0 ? -1 : 0;
          if (c !== 0) return c;
        }
      } else {
        var sa, sb;
        try {
          if (strs[i] === null) strs[i] = ${'`'}${'$'}{vals[i]}${'`'};
          if (strs[j] === null) strs[j] = ${'`'}${'$'}{vals[j]}${'`'};
        } catch (e) {
          failed = true;
          error = e;
          return 0;
        }
        sa = strs[i];
        sb = strs[j];
        c = sa < sb ? -1 : sa > sb ? 1 : 0;
        if (c !== 0) return c;
      }
      return poss[i] > poss[j] ? 1 : poss[i] < poss[j] ? -1 : 0;
    }
    function swap(i, j) {
      var t = vals[i]; vals[i] = vals[j]; vals[j] = t;
      t = poss[i]; poss[i] = poss[j]; poss[j] = t;
      if (strs !== null) { t = strs[i]; strs[i] = strs[j]; strs[j] = t; }
    }
    function block(i, j, n) { for (var k = 0; k < n; k++) swap(i + k, j + k); }
    function heap(base, n) {
      var i, c, r;
      if (n <= 1) return;
      for (i = n >> 1; i > 0; ) {
        i--;
        for (r = i; (c = r * 2 + 1) < n; r = c) {
          if (c < n - 1 && cmp(base + c, base + c + 1) <= 0) c++;
          if (cmp(base + r, base + c) > 0) break;
          swap(base + r, base + c);
        }
      }
      for (i = n - 1; i > 0; i--) {
        swap(base, base + i);
        for (r = 0; (c = r * 2 + 1) < i; r = c) {
          if (c < i - 1 && cmp(base + c, base + c + 1) <= 0) c++;
          if (cmp(base + r, base + c) > 0) break;
          swap(base + r, base + c);
        }
      }
    }
    function med3(a, b, c) {
      return cmp(a, b) < 0 ? (cmp(b, c) < 0 ? b : cmp(a, c) < 0 ? c : a) : cmp(b, c) > 0 ? b : cmp(a, c) < 0 ? a : c;
    }
    var n0 = vals.length;
    if (n0 >= 2) {
      var stack = [0, n0, 0];
      while (stack.length > 0) {
        var depth = stack.pop(), nmemb = stack.pop(), ptr = stack.pop(), pi, pj, top;
        while (nmemb > 6) {
          if (++depth > 50) {
            heap(ptr, nmemb);
            nmemb = 0;
            break;
          }
          var m4 = nmemb >> 2;
          swap(ptr, med3(ptr + m4, ptr + 2 * m4, ptr + 3 * m4));
          var i = 1, lt = 1, plt = ptr + 1, gt = nmemb, pgt, c;
          pi = ptr + 1;
          pj = pgt = top = ptr + nmemb;
          for (;;) {
            while (pi < pj && (c = cmp(ptr, pi)) >= 0) {
              if (c === 0) {
                swap(plt, pi);
                lt++;
                plt++;
              }
              i++;
              pi++;
            }
            while (pi < --pj && (c = cmp(ptr, pj)) <= 0) {
              if (c === 0) {
                gt--;
                pgt--;
                swap(pgt, pj);
              }
            }
            if (pi >= pj) break;
            swap(pi, pj);
            i++;
            pi++;
          }
          var span = plt - ptr, span2 = pi - plt;
          lt = i - lt;
          if (span > span2) span = span2;
          block(ptr, pi - span, span);
          span = top - pgt;
          span2 = pgt - pi;
          pgt = top - span2;
          gt = nmemb - (gt - i);
          if (span > span2) span = span2;
          block(pi, top - span, span);
          if (lt > nmemb - gt) {
            stack.push(ptr, lt, depth);
            ptr = pgt;
            nmemb -= gt;
          } else {
            stack.push(pgt, nmemb - gt, depth);
            nmemb = lt;
          }
        }
        for (pi = ptr + 1, top = ptr + nmemb; pi < top; pi++) for (pj = pi; pj > ptr && cmp(pj - 1, pj) > 0; pj--) swap(pj, pj - 1);
      }
    }
    if (failed) throw error;
  }
  function toLength(x) {
    x = +x;
    if (!(x > 0)) return 0;
    x = Math.floor(x);
    return x > 9007199254740991 ? 9007199254740991 : x;
  }
  function sort(comparefn) {
    if (comparefn !== undefined && typeof comparefn !== 'function') throw new TypeError('not a function');
    if (this === undefined || this === null) throw new TypeError('cannot convert to object');
    var obj = Object(this), len = toLength(obj.length), vals = [], strs = null, poss = [], count = 0, undef = 0, i, x;
    for (i = 0; i < len; i++) {
      if (!(i in obj)) continue;
      x = obj[i];
      if (x === undefined) {
        undef++;
        continue;
      }
      vals[count] = x;
      poss[count] = i;
      count++;
    }
    if (comparefn === undefined) {
      strs = [];
      for (i = 0; i < count; i++) strs[i] = null;
    }
    sortSlots(vals, strs, poss, comparefn);
    var n = 0;
    for (; n < count; n++) if (poss[n] !== n) obj[n] = vals[n];
    for (i = n; undef-- > 0; i++) obj[i] = undefined;
    for (; i < len; i++) delete obj[i];
    return obj;
  }
  function toSorted(comparefn) {
    if (comparefn !== undefined && typeof comparefn !== 'function') throw new TypeError('not a function');
    if (this === undefined || this === null) throw new TypeError('cannot convert to object');
    var obj = Object(this), len = toLength(obj.length), arr = new Array(len);
    for (var i = 0; i < len; i++) arr[i] = obj[i];
    return sort.call(arr, comparefn);
  }
  define(Array.prototype, 'sort', { value: sort, writable: true, enumerable: false, configurable: true });
  define(Array.prototype, 'toSorted', { value: toSorted, writable: true, enumerable: false, configurable: true });
})`,
  { filename: 'v8-sort.js' },
);

/**
 * The globals the prelude reads (QuickJS's host defines them the same way, as `var`s, in the text before its prelude),
 * set from their JSON by a function compiled once instead of a new script per context. Run after `CLEAN`, before any
 * script of the context: its JSON is the engine's own. `__lazyPoses`, `__binWrites`, `__plainSlice` and
 * `__sharedGetters`: prelude.ts.
 */
const INIT = new vm.Script(
  String.raw`var __seed, __params, __inspect, __arena, __ground, __lazyPoses, __binWrites, __plainSlice, __sharedGetters;
(function (seed, params, inspect, arena, ground) {
  var parse = JSON.parse;
  __seed = parse(seed);
  __params = parse(params);
  __inspect = inspect;
  __arena = parse(arena);
  __ground = parse(ground);
  __lazyPoses = true;
  __binWrites = true;
  __plainSlice = true;
  __sharedGetters = true;
})`,
  { filename: 'v8-init.js' },
);

const PRELUDE_SCRIPT = new vm.Script(PRELUDE, { filename: 'prelude.js' });

/**
 * The source with its comments blanked out (strings, templates and regexes kept, so a `**` in them only sends the
 * script to QuickJS for nothing). Not a parser: a `/` after `)`, `]`, `}`, a name or a number is taken for a division.
 */
export function withoutComments(src: string): string {
  let out = '';
  let i = 0;
  const KEYWORD = /(?:^|[^\w$])(return|typeof|case|in|of|do|else|void|delete|throw|new|instanceof|yield|await)$/;
  const regexHere = (): boolean => {
    let k = out.length - 1;
    while (k >= 0 && /\s/.test(out[k] ?? '')) k--;
    const last = out[k];
    if (last === undefined) return true;
    if (/[)\]}'"`]/.test(last)) return false;
    if (/[\w$]/.test(last)) return KEYWORD.test(out.slice(Math.max(0, k - 11), k + 1));
    return true;
  };
  const string = (q: string): void => {
    const start = i;
    for (i++; i < src.length && src[i] !== q; i++) if (src[i] === '\\') i++;
    i++;
    out += src.slice(start, i);
  };
  const template = (): void => {
    out += '`';
    for (i++; i < src.length && src[i] !== '`'; ) {
      if (src[i] === '\\') {
        out += src.slice(i, i + 2);
        i += 2;
      } else if (src[i] === '$' && src[i + 1] === '{') {
        out += '${';
        i += 2;
        code(true);
      } else {
        out += src[i];
        i++;
      }
    }
    out += '`';
    i++;
  };
  /** Code up to the end, or (inside a template's ${ }) up to and past the brace that closes it. */
  const code = (inTemplate: boolean): void => {
    let depth = 0;
    while (i < src.length) {
      const ch = src[i] ?? '';
      const next = src[i + 1];
      if (ch === '/' && next === '/') {
        while (i < src.length && src[i] !== '\n') {
          out += ' ';
          i++;
        }
      } else if (ch === '/' && next === '*') {
        const end = src.indexOf('*/', i + 2);
        const stop = end < 0 ? src.length : end + 2;
        for (; i < stop; i++) out += src[i] === '\n' ? '\n' : ' ';
      } else if (ch === "'" || ch === '"') {
        string(ch);
      } else if (ch === '`') {
        template();
      } else if (ch === '/' && regexHere()) {
        const start = i;
        let inClass = false;
        for (i++; i < src.length && src[i] !== '\n' && (inClass || src[i] !== '/'); i++) {
          if (src[i] === '\\') i++;
          else if (src[i] === '[') inClass = true;
          else if (src[i] === ']') inClass = false;
        }
        i++;
        out += src.slice(start, i);
      } else {
        if (inTemplate && ch === '{') depth++;
        if (inTemplate && ch === '}' && depth-- === 0) {
          out += '}';
          i++;
          return;
        }
        out += ch;
        i++;
      }
    }
  };
  code(false);
  return out;
}

/**
 * Why a script must run on QuickJS, or undefined. Its `**`: every one outside comments must be `** 2` (the literal).
 * And `catch`: an error V8 throws reads differently from QuickJS's (message, stack), and a script that catches one could
 * act on that; one that does not catch it stops, which V8 hands back to QuickJS anyway.
 */
export function quickJsOnly(source: string): string | undefined {
  const code = withoutComments(source);
  if (/(?<![\w$])catch(?![\w$])/.test(code)) return 'it catches errors (V8 words them differently)';
  return powIn(code);
}

/** As `quickJsOnly`, for `**` alone. */
export function powProblem(source: string): string | undefined {
  return powIn(withoutComments(source));
}

function powIn(code: string): string | undefined {
  for (const m of code.matchAll(/\*\*/g)) {
    const rest = code.slice((m.index ?? 0) + 2);
    if (!/^\s*2(?![\w$.])/.test(rest) || /^\s*2\s*\*\*/.test(rest)) return `** with an exponent other than a plain 2 (${code.slice(m.index ?? 0, (m.index ?? 0) + 12).trim()})`;
  }
  return undefined;
}

type Services = Parameters<ScriptInstance['tick']>[1];
type Entry = Record<'layout' | 'patch' | 'partSpecs' | 'setup' | 'tick' | 'specs' | 'hasTick' | 'inspect' | 'useOut', (...a: unknown[]) => unknown> & { text?: unknown };

/** A buffer of the script's own realm kept from call to call, and the host's view of it as doubles. */
interface Kept {
  buf: ArrayBuffer;
  view: Float64Array;
}

/** Room for every write one call may hand back, each a pair number and a value (quickjs.ts, `MAX_WRITES`). */
const OUT_BYTES = 1000 * 16;

/**
 * QuickJS for the scripts the V8 host hands over, and its syntax check: one each per process, made when the first V8
 * host is, as the QuickJS host of a QuickJS run is (`scriptHost`). Every script has its own QuickJS runtime either way.
 */
let quickShared: Promise<{ quick: ScriptHost; syntax: (source: string, name: string) => string | undefined }> | undefined;
function quickJs(): NonNullable<typeof quickShared> {
  quickShared ??= Promise.all([createQuickJsHost(variant), createQuickJsSyntaxCheck(variant)]).then(([quick, syntax]) => ({ quick, syntax }));
  return quickShared;
}

/** A V8 host, with QuickJS for the scripts it hands over (`V8Host`). One per run: `unsure` is the run's. */
export async function createV8Host(): Promise<V8Host> {
  const { quick, syntax } = await quickJs();
  const w = libmExports();
  const verdicts = new Map<string, string | undefined>();
  const scripts = new Map<string, vm.Script>();
  const counts = { v8: 0, quickjs: {} as Record<string, number> };
  let unsure: string | undefined;
  const doubt = (why: string): ScriptError => {
    unsure ??= why;
    return { kind: 'throw', message: `V8 cannot match QuickJS here: ${why}` };
  };
  const host: V8Host = {
    get unsure() {
      return unsure;
    },
    counts,
    compile(source: string, opts: CompileOptions): CompileResult {
      let why = verdicts.get(source);
      if (!verdicts.has(source)) {
        const bad = syntax(source, opts.name);
        why = bad !== undefined ? 'QuickJS cannot compile it' : quickJsOnly(source);
        verdicts.set(source, why);
      }
      if (why !== undefined) {
        counts.quickjs[why] = (counts.quickjs[why] ?? 0) + 1;
        return quick.compile(source, opts);
      }
      counts.v8++;
      const g = vm.createContext(vm.constants.DONT_CONTEXTIFY) as Record<string, unknown>;
      try {
        (CLEAN.runInContext(g) as (w: unknown, unsure: (why: string) => void) => void)(w, (why) => void doubt(why));
        (SORT.runInContext(g) as () => void)();
        // The context's own ArrayBuffer, taken before any script of it runs (one could replace the global).
        const AB = g.ArrayBuffer as ArrayBufferConstructor;
        const seed = new Prng(opts.seed >>> 0).state();
        const services: { current?: Services } = {};
        g.__scan = (id: unknown, optsText: unknown): string => {
          const now = services.current;
          if (!now || typeof id !== 'number' || !Number.isInteger(id)) return 'null';
          const text = typeof optsText === 'string' ? optsText : '';
          const o = text === '' ? {} : readScanText(text);
          if (typeof o === 'string') return `!${o}`;
          return now.scanJson ? now.scanJson(id, o) : JSON.stringify(now.scan(id, o) ?? null);
        };
        g.__send = (to: unknown, json: unknown): string => (typeof to === 'string' && typeof json === 'string' && (services.current?.send(to, json) ?? false) ? 'true' : 'false');
        g.__repair = (op: unknown, json: unknown): string => (typeof op === 'string' && typeof json === 'string' ? (services.current?.repair?.(op, json) ?? 'null') : 'null');
        const params = JSON.stringify(opts.params ?? {});
        const arena = opts.arena ? JSON.stringify({ x: opts.arena.x, y: opts.arena.y }) : 'null';
        const ground = opts.ground ? JSON.stringify({ x: opts.ground.x, y: opts.ground.y }) : 'null';
        // A param named __proto__ is a key in JSON and the prototype in an object literal (QuickJS's): as text, then.
        if (params.includes('"__proto__"')) vm.runInContext(`var __seed = ${JSON.stringify([...seed])}; var __params = ${params}; var __inspect = ${opts.inspect === true}; var __arena = ${arena}; var __ground = ${ground}; var __lazyPoses = true; var __binWrites = true; var __plainSlice = true; var __sharedGetters = true;`, g);
        else (INIT.runInContext(g) as (seed: string, params: string, inspect: boolean, arena: string, ground: string) => void)(JSON.stringify([...seed]), params, opts.inspect === true, arena, ground);
        const entry = PRELUDE_SCRIPT.runInContext(g) as Entry;
        const key = `${opts.name}\n${source}`;
        let user = scripts.get(key);
        if (!user) {
          user = new vm.Script(source, { filename: opts.name });
          scripts.set(key, user);
        }
        user.runInContext(g);
        if (entry.hasTick() !== 'true') return { ok: false, error: { kind: 'compile', message: `${opts.name} does not define function tick()` } };
        const specs = entry.specs();
        // The writes buffer, made here so the writes are read where the prelude puts them (as the QuickJS host does).
        const out = new AB(OUT_BYTES);
        entry.useOut(out);
        return { ok: true, instance: new V8Instance(g, entry, readScriptSpecs(typeof specs === 'string' ? specs : ''), services, doubt, AB, out) };
      } catch (e) {
        return { ok: false, error: doubt(`${opts.name} threw while compiling: ${e instanceof Error ? e.message : String(e)}`) };
      }
    },
  };
  return host;
}

class V8Instance implements ScriptInstance {
  readonly params: ScriptInstance['params'];
  private g: Record<string, unknown> | undefined;
  private readonly entry: Entry;
  private readonly services: { current?: Services };
  private readonly doubt: (why: string) => ScriptError;
  private layoutId: number | undefined;
  private specsSeen: string | undefined;
  /** The context's ArrayBuffer, and the buffers the numbers and contacts cross in (as `Wire.put`'s in quickjs.ts). */
  private readonly AB: ArrayBufferConstructor;
  private numbers: Kept | undefined;
  private contacts: Kept | undefined;
  /** The extras text the prelude was handed last, after a call that went through; undefined to send it again. */
  private sentExtras: string | undefined;
  /** How a call's result is read: the pairs the prelude has numbered, and its writes in the buffer `useOut` was given. */
  private readonly bin: BinResult;

  constructor(g: Record<string, unknown>, entry: Entry, params: ScriptInstance['params'], services: { current?: Services }, doubt: (why: string) => ScriptError, AB: ArrayBufferConstructor, out: ArrayBuffer) {
    this.g = g;
    this.entry = entry;
    this.params = params;
    this.services = services;
    this.doubt = doubt;
    this.AB = AB;
    this.bin = { code: 0, nums: new Float64Array(out), at: 0, pairs: [] };
  }

  setup(frame: ScriptFrame, services?: Services): ScriptResult {
    return this.call(this.entry.setup, frame, services);
  }

  tick(frame: ScriptFrame, services?: Services): ScriptResult {
    return this.call(this.entry.tick, frame, services);
  }

  inspect(): string {
    if (!this.g) return '';
    const r = this.entry.inspect();
    return typeof r === 'string' ? r : '';
  }

  dispose(): void {
    this.g = undefined;
  }

  /**
   * `nums` copied into a buffer of the script's own realm kept from call to call (a new one when it has too little
   * room), as QuickJS copies them into its memory (`Wire.put`): the prelude reads only as far as the numbers go.
   */
  private put(kept: Kept | undefined, nums: Float64Array): Kept {
    if (kept === undefined || kept.buf.byteLength < nums.byteLength) {
      const buf = new this.AB(Math.max(8, nums.byteLength));
      kept = { buf, view: new Float64Array(buf) };
    }
    kept.view.set(nums);
    return kept;
  }

  /** As `QuickJsInstance.call`, step for step: part specs, then layout or patch, then the call. */
  private call(fn: (...a: unknown[]) => unknown, frame: ScriptFrame, services?: Services): ScriptResult {
    if (!this.g) return { ok: false, error: { kind: 'throw', message: 'script was stopped' } };
    if (services) this.services.current = services;
    else delete this.services.current;
    try {
      if (frame.layout.id !== this.layoutId) {
        const specs = frame.layout.specs;
        if (specs !== undefined && specs !== this.specsSeen) {
          this.entry.partSpecs(specs);
          this.specsSeen = specs;
        }
        const patch = frame.layout.patch !== undefined && frame.layout.patch.from === this.layoutId ? frame.layout.patch.json : this.layoutId === undefined ? undefined : frame.layout.patchFrom?.(this.layoutId);
        if (patch === undefined) this.entry.layout(frame.layout.json);
        else this.entry.patch(patch);
        this.layoutId = frame.layout.id;
      }
      const numbers = this.put(this.numbers, frame.numbers);
      this.numbers = numbers;
      const c = frame.contacts;
      let contacts: ArrayBuffer | undefined;
      if (c !== undefined) {
        this.contacts = this.put(this.contacts, c);
        contacts = this.contacts.buf;
      }
      // The extras text this script was sent last call, again: none is sent (the prelude keeps the last).
      const extras = frame.extras === this.sentExtras ? undefined : frame.extras;
      this.sentExtras = undefined;
      const code = fn(numbers.buf, extras, contacts);
      this.sentExtras = frame.extras;
      const bin = this.bin;
      bin.code = typeof code === 'number' ? code : Number.NaN;
      let text = '';
      if (code === -1) {
        const t = this.entry.text;
        text = typeof t === 'string' ? t : '';
      }
      return readScriptResult(text, bin);
    } catch (e) {
      return { ok: false, error: this.doubt(`a script threw: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`) };
    }
  }
}
