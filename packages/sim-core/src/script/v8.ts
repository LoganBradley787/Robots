import { PRELUDE } from './prelude';
import { readResult as readScriptResult, readScanText, readSpecs as readScriptSpecs } from './quickjs';
import { Prng } from '../rng/Prng';
import { guardScript, GUARD_SRC, type GuardControl } from './guard';
import type { CompileOptions, CompileResult, ScriptError, ScriptHost, ScriptInstance, ScriptResult } from './types';
import { DEFAULT_LIMITS } from './types';
import type { ScriptFrame } from './frame';

/** `readScriptResult`'s second argument: how a call's result is read with `__binWrites` (`BinResult`). */
type BinResult = NonNullable<Parameters<typeof readScriptResult>[1]>;

/**
 * Robot scripts on the JavaScript engine the host runs on (V8) instead of QuickJS: Node's `node:vm` in the CLI
 * (`cli/src/v8Host.ts`), a detached frame in the browser (`app/src/app/v8Realm.ts`). The same prelude and scripts run,
 * and a run is meant to end in the very state QuickJS's would. What makes that hold:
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

export const LIBM_NAMES = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'expm1', 'log1p', 'log2', 'log10', 'cbrt', 'atan2', 'pow', 'hypot'] as const;

/** The libm functions by name (`LIBM_NAMES`), from `libm.wasm` (the host loads it: a file in Node, a fetch in the browser). */
export type Libm = Record<string, (...a: number[]) => number>;

/** The libm functions out of an instance of `libm.wasm`'s exports. */
export function libmFrom(exports: Record<string, unknown>): Libm {
  (exports._initialize as (() => void) | undefined)?.();
  const out: Libm = {};
  for (const n of LIBM_NAMES) out[n] = exports[`m_${n}`] as (...a: number[]) => number;
  return out;
}

/**
 * Run first in every context: QuickJS's globals and nothing more, and its Math. Each function is a function of the
 * context (not the wasm export itself), named and sized as QuickJS's, converting its arguments with ToNumber in order.
 * `pow` and `hypot` do what QuickJS's own js_pow and js_math_hypot do around libm.
 */
export const V8_CLEAN = String.raw`(function (w, unsure) {
  var extra = ['Date', 'Intl', 'Atomics', 'FinalizationRegistry', 'WeakRef', 'console', 'SuppressedError', 'DisposableStack', 'AsyncDisposableStack', 'WebAssembly'];
  for (var i = 0; i < extra.length; i++) delete globalThis[extra[i]];
  delete JSON.rawJSON; delete JSON.isRawJSON; delete Error.captureStackTrace;
  var abs = Math.abs, finite = isFinite, define = Object.defineProperty, RE = RangeError;
  // An error thrown inside a host function (a stack that runs out there, a bug of ours) is an object of the host's own
  // realm, whose constructor leads to the host's globals. Each call into the host is wrapped, so that a script only
  // ever meets an error of its own realm (V8_WRAP does the same for scan, send and repair).
  function mine(e) { var m = e.message; return new RE(typeof m === 'string' ? m : 'the host stopped this call'); }
  function tell(why) { try { unsure(why); } catch (e) { throw mine(e); } }
  // What QuickJS has and V8 does not, and what the two engines print differently: the run cannot be trusted (it is
  // run again on QuickJS), whatever the script then does with the result or the error.
  function missing(name) { return function () { tell(name + ' (QuickJS has it, V8 does not)'); throw new TypeError(name + ' is not a function'); }; }
  define(Math, 'sumPrecise', { value: missing('Math.sumPrecise'), writable: true, enumerable: false, configurable: true });
  define(Map.prototype, 'getOrInsert', { value: missing('Map getOrInsert'), writable: true, enumerable: false, configurable: true });
  define(Map.prototype, 'getOrInsertComputed', { value: missing('Map getOrInsertComputed'), writable: true, enumerable: false, configurable: true });
  define(globalThis, 'InternalError', { value: missing('InternalError'), writable: true, enumerable: false, configurable: true });
  var numberToString = Number.prototype.toString;
  define(Number.prototype, 'toString', { value: function toString(radix) {
    if (radix !== undefined && +radix !== 10) tell('a number printed in base ' + radix + ' (V8 and QuickJS print some differently)');
    return numberToString.call(this, radix);
  }, writable: true, enumerable: false, configurable: true });
  function put(f) { define(Math, f.name, { value: f, writable: true, enumerable: false, configurable: true }); }
  var sin_ = w.sin, cos_ = w.cos, tan_ = w.tan, asin_ = w.asin, acos_ = w.acos, atan_ = w.atan, exp_ = w.exp, log_ = w.log, sinh_ = w.sinh, cosh_ = w.cosh, tanh_ = w.tanh, asinh_ = w.asinh, acosh_ = w.acosh, atanh_ = w.atanh, expm1_ = w.expm1, log1p_ = w.log1p, log2_ = w.log2, log10_ = w.log10, cbrt_ = w.cbrt, atan2_ = w.atan2, pow_ = w.pow, hypot_ = w.hypot;
  put(function sin(x) { x = +x; try { return sin_(x); } catch (e) { throw mine(e); } });
  put(function cos(x) { x = +x; try { return cos_(x); } catch (e) { throw mine(e); } });
  put(function tan(x) { x = +x; try { return tan_(x); } catch (e) { throw mine(e); } });
  put(function asin(x) { x = +x; try { return asin_(x); } catch (e) { throw mine(e); } });
  put(function acos(x) { x = +x; try { return acos_(x); } catch (e) { throw mine(e); } });
  put(function atan(x) { x = +x; try { return atan_(x); } catch (e) { throw mine(e); } });
  put(function exp(x) { x = +x; try { return exp_(x); } catch (e) { throw mine(e); } });
  put(function log(x) { x = +x; try { return log_(x); } catch (e) { throw mine(e); } });
  put(function sinh(x) { x = +x; try { return sinh_(x); } catch (e) { throw mine(e); } });
  put(function cosh(x) { x = +x; try { return cosh_(x); } catch (e) { throw mine(e); } });
  put(function tanh(x) { x = +x; try { return tanh_(x); } catch (e) { throw mine(e); } });
  put(function asinh(x) { x = +x; try { return asinh_(x); } catch (e) { throw mine(e); } });
  put(function acosh(x) { x = +x; try { return acosh_(x); } catch (e) { throw mine(e); } });
  put(function atanh(x) { x = +x; try { return atanh_(x); } catch (e) { throw mine(e); } });
  put(function expm1(x) { x = +x; try { return expm1_(x); } catch (e) { throw mine(e); } });
  put(function log1p(x) { x = +x; try { return log1p_(x); } catch (e) { throw mine(e); } });
  put(function log2(x) { x = +x; try { return log2_(x); } catch (e) { throw mine(e); } });
  put(function log10(x) { x = +x; try { return log10_(x); } catch (e) { throw mine(e); } });
  put(function cbrt(x) { x = +x; try { return cbrt_(x); } catch (e) { throw mine(e); } });
  put(function atan2(y, x) { y = +y; x = +x; try { return atan2_(y, x); } catch (e) { throw mine(e); } });
  put(function pow(x, y) { x = +x; y = +y; if (!finite(y) && abs(x) === 1) return NaN; try { return pow_(x, y); } catch (e) { throw mine(e); } });
  function hyp(a, b) { try { return hypot_(a, b); } catch (e) { throw mine(e); } }
  put(function hypot(a, b) {
    var n = arguments.length, r = 0;
    // Two arguments (nearly every call): what the loop below does for them, without reading arguments.
    if (n === 2) return hyp(+a, +b);
    if (n > 0) {
      r = +arguments[0];
      if (n === 1) r = abs(r);
      else for (var i = 1; i < n; i++) r = hyp(r, +arguments[i]);
    }
    return r;
  });
})`;

/**
 * A host function as the script's realm sees it: a function of the realm, whose errors are the realm's too (see `mine`
 * in V8_CLEAN). Run before any script of the context.
 */
export const V8_WRAP = String.raw`(function (f) {
  var RE = RangeError;
  return function (a, b) {
    try { return f(a, b); } catch (e) { var m = e.message; throw new RE(typeof m === 'string' ? m : 'the host stopped this call'); }
  };
})`;

/**
 * QuickJS's `Array.prototype.sort` and `toSorted`, ported (quickjs.c js_array_sort, js_array_cmp_generic,
 * js_array_toSorted; cutils.c rqsort, heapsortx, med3): the same comparator calls in the same order, so the same
 * result even for a comparator that is not consistent (one that can return NaN, or random), where V8's TimSort and
 * QuickJS's quicksort part ways. One thing cannot be copied: QuickJS skips the call for two values with the same
 * bits, which it can see and JS cannot (a number stored as an integer or a double); here that is the same object, or
 * numbers, booleans or null that are the same (`Object.is`). It differs only for a comparator with side effects or one
 * that does not return 0 for a value against itself.
 */
export const V8_SORT = String.raw`(function () {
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
})`;

/**
 * The globals the prelude reads (QuickJS's host defines them the same way, as `var`s, in the text before its prelude),
 * set from their JSON by a function compiled once instead of a new script per context. Run after `CLEAN`, before any
 * script of the context: its JSON is the engine's own. `__lazyPoses`, `__binWrites`, `__plainSlice` and
 * `__sharedGetters`: prelude.ts.
 */
export const V8_INIT = String.raw`var __seed, __params, __inspect, __arena, __ground, __lazyPoses, __binWrites, __plainSlice, __sharedGetters;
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
})`;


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
 * One script's realm: a fresh global object of the engine the host runs on, with nothing of the host's in it.
 * `run` evaluates text as global code there and gives its value (`keep`: the same text runs in many realms, so the
 * host may keep it compiled). `close`, when there is one, is called after the prelude and before any of the user's
 * code: the browser strips the realm and cuts it off from the page there (`app/src/app/v8Realm.ts`).
 */
export interface V8Realm {
  readonly global: Record<string, unknown>;
  run(code: string, name: string, keep: boolean): unknown;
  close?(): void;
}

/** What a V8 host needs from where it runs. */
export interface V8Env {
  realm(): V8Realm;
  libm: Libm;
  /** QuickJS, for the scripts V8 hands over, and its syntax check (a script QuickJS cannot compile runs there). */
  quick: ScriptHost;
  syntax(source: string, name: string): string | undefined;
  /**
   * The browser: every loop pass and function call of a user script is counted (`guard.ts`) and a call past the
   * script's budget is stopped, as QuickJS stops one; scripts the guard cannot vouch for run on QuickJS. Off in the
   * CLI, where a run V8 is unsure of runs again on QuickJS instead.
   */
  guard?: boolean;
}

/** QuickJS counts its budget in interrupt-handler calls, one every 10,000 poll points (`script-sandbox.md`). */
const POLLS_PER_UNIT = 10_000;
/** The share of its budget (in the guard's counts) past which a call may have been stopped on QuickJS. */
const NEAR_SHARE = 1 / 8;
/** Global code gets a few ticks' worth of budget (quickjs.ts, `COMPILE_BUDGET_TICKS`). */
const COMPILE_BUDGET_TICKS = 4;

/** A V8 host on `env` (`V8Host`). One per run: `unsure` is the run's. */
export function createV8HostWith(env: V8Env): V8Host {
  const { quick, syntax, libm: w } = env;
  const verdicts = new Map<string, { why: string | undefined; code: string; name: string }>();
  const counts = { v8: 0, quickjs: {} as Record<string, number> };
  let unsure: string | undefined;
  const doubt = (why: string): ScriptError => {
    unsure ??= why;
    return { kind: 'throw', message: `V8 cannot match QuickJS here: ${why}` };
  };
  /** Where a script runs, and its code with the guard in: worked out once per source (it parses the script twice). */
  const judge = (source: string, scriptName: string): { why: string | undefined; code: string; name: string } => {
    let verdict = verdicts.get(source);
    if (!verdict) {
      const bad = syntax(source, scriptName);
      let why = bad !== undefined ? 'QuickJS cannot compile it' : quickJsOnly(source);
      let code = source;
      let name = '';
      if (why === undefined && env.guard) {
        const g = guardScript(source);
        if (typeof g === 'string') why = g;
        else ({ code, name } = g);
      }
      verdict = { why, code, name };
      verdicts.set(source, verdict);
    }
    return verdict;
  };
  const host: V8Host = {
    get unsure() {
      return unsure;
    },
    counts,
    prepare(source: string, name: string): void {
      judge(source, name);
    },
    compile(source: string, opts: CompileOptions): CompileResult {
      const verdict = judge(source, opts.name);
      const why = verdict.why;
      if (why !== undefined) {
        counts.quickjs[why] = (counts.quickjs[why] ?? 0) + 1;
        return quick.compile(source, opts);
      }
      counts.v8++;
      const realm = env.realm();
      const g = realm.global;
      const budget = (opts.limits ?? DEFAULT_LIMITS).budgetPerTick * POLLS_PER_UNIT;
      let guard: GuardControl | undefined;
      try {
        (realm.run(V8_CLEAN, 'v8-clean.js', true) as (w: unknown, unsure: (why: string) => void) => void)(w, (why) => void doubt(why));
        (realm.run(V8_SORT, 'v8-sort.js', true) as () => void)();
        // The context's own ArrayBuffer, taken before any script of it runs (one could replace the global).
        const AB = g.ArrayBuffer as ArrayBufferConstructor;
        const seed = new Prng(opts.seed >>> 0).state();
        const services: { current?: Services } = {};
        const wrap = realm.run(V8_WRAP, 'v8-wrap.js', true) as (f: (a: unknown, b: unknown) => string) => unknown;
        g.__scan = wrap((id, optsText) => {
          const now = services.current;
          if (!now || typeof id !== 'number' || !Number.isInteger(id)) return 'null';
          const text = typeof optsText === 'string' ? optsText : '';
          const o = text === '' ? {} : readScanText(text);
          if (typeof o === 'string') return `!${o}`;
          return now.scanJson ? now.scanJson(id, o) : JSON.stringify(now.scan(id, o) ?? null);
        });
        g.__send = wrap((to, json) => (typeof to === 'string' && typeof json === 'string' && (services.current?.send(to, json) ?? false) ? 'true' : 'false'));
        g.__repair = wrap((op, json) => (typeof op === 'string' && typeof json === 'string' ? (services.current?.repair?.(op, json) ?? 'null') : 'null'));
        const params = JSON.stringify(opts.params ?? {});
        const arena = opts.arena ? JSON.stringify({ x: opts.arena.x, y: opts.arena.y }) : 'null';
        const ground = opts.ground ? JSON.stringify({ x: opts.ground.x, y: opts.ground.y }) : 'null';
        // A param named __proto__ is a key in JSON and the prototype in an object literal (QuickJS's): as text, then.
        if (params.includes('"__proto__"')) realm.run(`var __seed = ${JSON.stringify([...seed])}; var __params = ${params}; var __inspect = ${opts.inspect === true}; var __arena = ${arena}; var __ground = ${ground}; var __lazyPoses = true; var __binWrites = true; var __plainSlice = true; var __sharedGetters = true;`, 'v8-init.js', false);
        else (realm.run(V8_INIT, 'v8-init.js', true) as (seed: string, params: string, inspect: boolean, arena: string, ground: string) => void)(JSON.stringify([...seed]), params, opts.inspect === true, arena, ground);
        const entry = realm.run(PRELUDE, 'prelude.js', true) as Entry;
        if (env.guard) {
          guard = (realm.run(GUARD_SRC, 'v8-guard.js', true) as (name: string) => GuardControl)(verdict.name);
        }
        realm.close?.();
        guard?.arm(budget * COMPILE_BUDGET_TICKS);
        realm.run(verdict.code, opts.name, true);
        if (guard?.tripped()) return { ok: false, error: budgetError(doubt) };
        if (entry.hasTick() !== 'true') return { ok: false, error: { kind: 'compile', message: `${opts.name} does not define function tick()` } };
        const specs = entry.specs();
        // The writes buffer, made here so the writes are read where the prelude puts them (as the QuickJS host does).
        const out = new AB(OUT_BYTES);
        entry.useOut(out);
        return { ok: true, instance: new V8Instance(g, entry, readScriptSpecs(typeof specs === 'string' ? specs : ''), services, doubt, AB, out, guard, budget) };
      } catch (e) {
        if (guard?.tripped()) return { ok: false, error: budgetError(doubt) };
        return { ok: false, error: doubt(`${opts.name} threw while compiling: ${env.guard ? errorText(e) : e instanceof Error ? e.message : String(e)}`) };
      }
    },
  };
  return host;
}

/** QuickJS's budget error, word for word (quickjs.ts); V8 may stop at another point than QuickJS would, so unsure too. */
function budgetError(doubt: (why: string) => ScriptError): ScriptError {
  doubt('a script ran past its budget (V8 counts it differently)');
  return { kind: 'budget', message: 'ran too long for one tick (an endless loop?)' };
}

/** An error's text without running the script's code (a realm's Error is not ours, and a thrown proxy's traps are its own). */
function errorText(e: unknown): string {
  if (e === null || (typeof e !== 'object' && typeof e !== 'function')) return String(e);
  try {
    const d = Object.getOwnPropertyDescriptor(e, 'message');
    if (d && 'value' in d && typeof d.value === 'string' && d.value !== '') return d.value;
  } catch {
    // A proxy that throws.
  }
  return 'an error';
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

  /** The browser's loop and call counter (`guard.ts`), armed with `budget` before every call. */
  private readonly guard: GuardControl | undefined;
  private readonly budget: number;
  /** The most counts one call has used (with the guard). */
  private peak = 0;
  peakBudget?: () => number;

  constructor(g: Record<string, unknown>, entry: Entry, params: ScriptInstance['params'], services: { current?: Services }, doubt: (why: string) => ScriptError, AB: ArrayBufferConstructor, out: ArrayBuffer, guard: GuardControl | undefined, budget: number) {
    this.guard = guard;
    this.budget = budget;
    // The guard's count, in QuickJS's units (reports only): it counts fewer points than QuickJS polls (`guard.ts`).
    if (guard) this.peakBudget = () => Math.ceil(this.peak / POLLS_PER_UNIT);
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
      const guard = this.guard;
      guard?.arm(this.budget);
      const code = fn(numbers.buf, extras, contacts);
      if (guard) {
        if (guard.tripped()) return { ok: false, error: budgetError(this.doubt) };
        const used = guard.used();
        if (used > this.peak) this.peak = used;
        // QuickJS polls more often than the guard counts (taken branches too: about 3 to 1 on the titans' repair
        // scripts), so a call this busy might have been stopped there. Nothing changes here; the run says so.
        if (used > this.budget * NEAR_SHARE) this.doubt('a script came near its budget (QuickJS might have stopped it)');
      }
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
      if (this.guard) {
        if (this.guard.tripped()) return { ok: false, error: budgetError(this.doubt) };
        return { ok: false, error: this.doubt(`a script threw: ${errorText(e)}`) };
      }
      return { ok: false, error: this.doubt(`a script threw: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`) };
    }
  }
}
