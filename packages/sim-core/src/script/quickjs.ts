import { DefaultIntrinsics, newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle, type QuickJSRuntime, type QuickJSSyncVariant } from 'quickjs-emscripten-core';
import { Prng } from '../rng/Prng';
import type { ScriptFrame } from './frame';
import { PRELUDE } from './prelude';
import { readScanOptions, type ScanOptions } from './scanOptions';
import { DEFAULT_LIMITS, type CompileOptions, type CompileResult, type ParamSpec, type ScriptError, type ScriptHost, type ScriptInstance, type ScriptLimits, type ScriptMark, type ScriptResult, type ScriptServices, type ScriptWrite, SLEEP_MAX } from './types';

/** Global code (the user's top level, and `param()` calls) gets a few ticks' worth of budget. */
const COMPILE_BUDGET_TICKS = 4;

/**
 * The QuickJS backend (`08`, `docs/research/script-sandbox.md`). The caller passes the variant, so sim-core never
 * picks a browser or Node build: the app passes the single-file browser build, Node the wasm-file build; both are
 * the same engine. One runtime per script: its own memory limit, interrupt counter, and crash blast radius.
 */
export async function createQuickJsHost(variant: QuickJSSyncVariant): Promise<ScriptHost> {
  const module = await newQuickJSWASMModuleFromVariant(variant);
  const stack = new StackBase(() => module.newRuntime());
  return {
    compile(source: string, opts: CompileOptions): CompileResult {
      const limits = opts.limits ?? DEFAULT_LIMITS;
      const runtime = module.newRuntime();
      const handles: QuickJSHandle[] = [];
      let ctx: QuickJSContext | undefined;
      let wire: Wire | undefined;
      const fail = (error: ScriptError): CompileResult => {
        let freed = true;
        if (wire) freed = safely(() => wire?.dispose()) && freed;
        for (const h of handles) freed = safely(() => h.dispose()) && freed;
        if (ctx) freed = safely(() => ctx?.dispose()) && freed;
        freed = safely(() => runtime.dispose()) && freed;
        // A failed free aborts inside the engine and leaves the wasm stack pointer lower (`StackBase`).
        if (!freed) safely(() => stack.moved());
        return { ok: false, error };
      };
      try {
        runtime.setMemoryLimit(limits.memoryBytes);
        const meter = new Meter(runtime, new StackGuard(runtime, stack, limits.stackBytes));
        // No Date at all: sim time comes in through `time`.
        ctx = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false } });
        const c = ctx;
        const seed = new Prng(opts.seed >>> 0).state();
        // Host calls (M8): the prelude takes them and deletes the global, so only its capped wrappers reach them. Those
        // always pass what each expects (scan a number and a text, send and repair two texts), so the arguments are
        // read without asking their type: ctx.typeof decodes a C string, a good part of a host call's fixed cost.
        const services: { current?: ScriptServices } = {};
        // What each host call answers, from its arguments read as a number or texts: the same for the direct path below
        // (`Wire.hostCalls`) and quickjs-emscripten's own.
        // The prelude hands options as JSON text ('' for none); a line starting with '!' says what is wrong with them.
        const scanText = (id: number, optsText: () => string): string => {
          const now = services.current;
          if (!now || !Number.isInteger(id)) return 'null';
          const text = optsText();
          const opts = text === '' ? {} : readScanText(text);
          if (typeof opts === 'string') return `!${opts}`;
          return now.scanJson ? now.scanJson(id, opts) : JSON.stringify(now.scan(id, opts) ?? null);
        };
        // Once the script has gone past its stack nothing more of it reaches the world, even if it caught the error.
        const sendText = (to: () => string, json: () => string): string => {
          if (meter.guard.touched()) return 'false';
          const now = services.current;
          return now !== undefined && now.send(to(), json()) ? 'true' : 'false';
        };
        // Past its stack nothing more of it reaches the world, as for `send`.
        const repairText = (op: () => string, json: () => string): string => {
          if (meter.guard.touched()) return 'null';
          const fn = services.current?.repair;
          return fn === undefined ? 'null' : fn(op(), json());
        };
        const scanFn = (idHandle: QuickJSHandle, optsHandle: QuickJSHandle | undefined): QuickJSHandle => c.newString(scanText(c.getNumber(idHandle), () => (optsHandle !== undefined ? c.getString(optsHandle) : '')));
        const sendFn = (toHandle: QuickJSHandle, jsonHandle: QuickJSHandle): QuickJSHandle => c.newString(sendText(() => c.getString(toHandle), () => c.getString(jsonHandle)));
        const repairFn = (opHandle: QuickJSHandle, jsonHandle: QuickJSHandle): QuickJSHandle => c.newString(repairText(() => c.getString(opHandle), () => c.getString(jsonHandle)));
        const scan = c.newFunction('scan', scanFn);
        c.setProp(c.global, '__scan', scan);
        scan.dispose();
        const send = c.newFunction('send', sendFn);
        c.setProp(c.global, '__send', send);
        send.dispose();
        const repair = c.newFunction('repair', repairFn);
        c.setProp(c.global, '__repair', repair);
        repair.dispose();
        // The prelude always calls them with two arguments: read straight off the call, without a handle each.
        wire = new Wire(c);
        const w = wire;
        w.hostCalls(
          new Map<unknown, (a: number, b: number) => string>([
            [scanFn, (a, b) => scanText(w.number(a), () => w.text(b))],
            [sendFn, (a, b) => sendText(() => w.text(a), () => w.text(b))],
            [repairFn, (a, b) => repairText(() => w.text(a), () => w.text(b))],
          ]),
        );
        const setup = `var __seed = ${JSON.stringify([...seed])}; var __params = ${JSON.stringify(opts.params ?? {})}; var __inspect = ${opts.inspect === true}; var __arena = ${opts.arena ? JSON.stringify({ x: opts.arena.x, y: opts.arena.y }) : 'null'}; var __ground = ${opts.ground ? JSON.stringify({ x: opts.ground.x, y: opts.ground.y }) : 'null'}; var __lazyPoses = true; var __binWrites = true; var __plainSlice = false; var __sharedGetters = false;\n${PRELUDE}`;
        meter.arm(limits.budgetPerTick * COMPILE_BUDGET_TICKS);
        meter.guard.arm();
        const pre = c.evalCode(setup, 'prelude.js');
        if (pre.error) {
          const err = dumpError(c, pre.error);
          pre.error.dispose();
          return fail(classify(err, meter, false));
        }
        const entry = pre.value;
        handles.push(entry);
        const fn = (name: string): QuickJSHandle => {
          const h = c.getProp(entry, name);
          handles.push(h);
          return h;
        };
        const entries = { entry, layout: fn('layout'), patch: fn('patch'), partSpecs: fn('partSpecs'), setup: fn('setup'), tick: fn('tick'), specs: fn('specs'), hasTick: fn('hasTick'), inspect: fn('inspect'), useOut: fn('useOut') };
        meter.arm(limits.budgetPerTick * COMPILE_BUDGET_TICKS);
        const user = run(c, meter, () => c.evalCode(source, opts.name), 'user');
        if (!user.ok) return fail(user.error);
        meter.arm(limits.budgetPerTick);
        const hasTick = run(c, meter, () => c.callFunction(entries.hasTick, c.undefined));
        if (!hasTick.ok) return fail(hasTick.error);
        if (hasTick.text !== 'true') return fail({ kind: 'compile', message: `${opts.name} does not define function tick()` });
        meter.arm(limits.budgetPerTick);
        const specs = run(c, meter, () => c.callFunction(entries.specs, c.undefined));
        if (!specs.ok) return fail(specs.error);
        // The writes buffer, made by the host so it reads the writes where they are (`Wire`). Room for every write one
        // call may hand back (`MAX_WRITES`), each a pair number and a value.
        w.out = w.buffer(MAX_WRITES * 16);
        meter.arm(limits.budgetPerTick);
        const used = runWired(c, meter, w, entries.useOut, w.out.value, 0, 0, 1);
        if (!used.ok) return fail(used.error);
        return { ok: true, instance: new QuickJsInstance(runtime, c, meter, limits, readSpecs(specs.text), entries, handles, services, w) };
      } catch (e) {
        // Anything the engine throws at the host (not a script error) must not escape into the world. It also left the
        // wasm stack pointer lower.
        safely(() => stack.moved());
        return fail({ kind: 'throw', message: e instanceof Error ? e.message : String(e) });
      }
    },
  };
}

/**
 * Whether QuickJS can compile `source` as a script, without running it: the error text when it cannot. For another
 * engine that must refuse exactly what QuickJS refuses (the CLI's V8 host hands such a script to QuickJS).
 */
export async function createQuickJsSyntaxCheck(variant: QuickJSSyncVariant): Promise<(source: string, name: string) => string | undefined> {
  const module = await newQuickJSWASMModuleFromVariant(variant);
  const runtime = module.newRuntime();
  runtime.setMemoryLimit(DEFAULT_LIMITS.memoryBytes);
  const ctx = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false } });
  return (source, name) => {
    const r = ctx.evalCode(source, name, { compileOnly: true });
    if (!r.error) {
      r.value.dispose();
      return undefined;
    }
    const err = dumpError(ctx, r.error);
    r.error.dispose();
    return `${err.name}: ${err.message}`;
  };
}

/** `scan()` options as the prelude sends them: JSON text, at most 4 KB. */
export function readScanText(text: string): ScanOptions | string {
  if (text.length > 4096) return 'scan(): the options are too long (4 KB at most)';
  try {
    return readScanOptions(JSON.parse(text));
  } catch {
    return 'scan(): the options could not be read';
  }
}

/**
 * Disposal can itself fail (QuickJS asserts on objects a native stack overflow left behind); never let it escape.
 * Returns whether `fn` ran without throwing.
 */
function safely(fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch {
    // The runtime is abandoned either way; a leak beats a crashed world.
    return false;
  }
}

/** Param specs as the script declared them, keeping only well-formed numbers. */
export function readSpecs(text: string): Record<string, ParamSpec> {
  const out: Record<string, ParamSpec> = {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return out;
  }
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [name, v] of Object.entries(raw as Record<string, unknown>).slice(0, 50)) {
    const o = v as { default?: unknown; min?: unknown; max?: unknown } | null;
    if (!o || typeof o.default !== 'number' || !Number.isFinite(o.default)) continue;
    const spec: ParamSpec = { default: o.default };
    if (typeof o.min === 'number' && Number.isFinite(o.min)) spec.min = o.min;
    if (typeof o.max === 'number' && Number.isFinite(o.max)) spec.max = o.max;
    out[name.slice(0, 60)] = spec;
  }
  return out;
}

/**
 * Counts interrupt-handler calls and stops the script past its budget. Counting, never wall clock. It also stops a
 * script that has overflowed its stack and caught the error: the interrupt cannot be caught.
 */
class Meter {
  private calls = 0;
  private budget = 0;
  tripped = false;
  readonly guard: StackGuard;

  constructor(runtime: QuickJSRuntime, guard: StackGuard) {
    this.guard = guard;
    runtime.setInterruptHandler(() => {
      this.calls++;
      if (guard.touched()) return true;
      if (this.calls > this.budget) {
        this.tripped = true;
        return true;
      }
      return false;
    });
  }

  /** Budget units used since the last `arm`. */
  get used(): number {
    return this.calls;
  }

  arm(budget: number): void {
    this.calls = 0;
    this.budget = budget;
    this.tripped = false;
  }
}

/**
 * Stack overflow is always fatal (review D2). Two things can stop deep recursion, and they used to end differently:
 * QuickJS's own check throws an InternalError the script can catch and carry on from; the host's own stack running
 * out throws through the engine and stops the script. Which comes first depended on how deep the host's stack
 * already was and how big it is, so one replay could end two ways.
 *
 * The script's stack (QuickJS's C stack, in the wasm memory) is the same on every host for the same calls: it does
 * not depend on the host's stack. So the host marks the stack's last part, the guard: `GUARD_BYTES` past
 * `stackBytes`, plus `BELOW_BYTES` past QuickJS's own limit (its error is built there). Before each call into the
 * script it fills the guard with a known word; after the call, at every interrupt, and in `send` it looks whether
 * any word changed. One changed word means the script went past `stackBytes`: the interrupt (which cannot be
 * caught) stops it, `send` does nothing, and the call's result is a stack crash whatever the script did with the
 * error. QuickJS's own limit (`stackBytes + GUARD_BYTES`) is a backstop that also writes the guard when it throws.
 * A function with more than about 1000 locals and temporaries could step over the guard; then QuickJS's error is
 * catchable, but the same on every host.
 *
 * `stackBytes` is small (`DEFAULT_LIMITS`), so QuickJS stops recursion through script functions long before the
 * host's own stack runs out, even from a deep host stack (`stackOverflow.test.ts`). Nesting that QuickJS walks in
 * C (deeply nested source for `eval`, `JSON.stringify` of an array nested thousands deep) uses far more host stack
 * per level and can still run it out first: that is the same stack crash, but how deep it gets can differ by host.
 */
const GUARD_BYTES = 8 * 1024;
const BELOW_BYTES = 4 * 1024;
const CANARY = 0x5ca1ab1e;
/** Two canary words read as one double (the same bytes on a little- or big-endian host): about 1.6e138. */
const CANARY_PAIR = new Float64Array(new Uint32Array([CANARY, CANARY]).buffer)[0] as number;
/** How far into QuickJS's runtime struct to look for its stack fields. */
const STRUCT_WORDS = 256;
/** How much wasm stack host stack overflows may use up before scripts stop running (see `StackBase`). */
const MAX_DRIFT_BYTES = 1024 * 1024;

/** What the guard reads from a runtime: QuickJS's own pointer to it and the wasm memory. Not public API. */
interface RuntimeInternals {
  rt: { value: number };
  module: { HEAPU8: Uint8Array };
}

function internals(runtime: QuickJSRuntime): RuntimeInternals {
  return runtime as unknown as RuntimeInternals;
}

/** The wasm memory as words. It can grow, which replaces its buffer, so a kept view is checked first. */
function wordsOf(runtime: QuickJSRuntime, kept?: Uint32Array): Uint32Array {
  const buffer = internals(runtime).module.HEAPU8.buffer;
  return kept?.buffer === buffer ? kept : new Uint32Array(buffer);
}

/**
 * Where the wasm stack starts for a call from the host, shared by every script of one host (they share one wasm
 * memory). QuickJS takes it once, when a runtime is made. But when the host's own stack runs out inside the engine,
 * the error unwinds past the code that would put the wasm stack pointer back, so every later call starts lower:
 * left alone, every script made before would lose that much of its stack, and on another host (where the host's
 * stack did not run out) it would not. So each call sets the runtime's stack fields from here, and after such an
 * error the host measures again with a new runtime. Each one uses up some wasm stack for good (at most
 * `stackBytes + GUARD_BYTES`); past `MAX_DRIFT_BYTES` scripts stop rather than run into the wasm memory below it.
 */
class StackBase {
  /** The byte offset of `stack_size` in QuickJS's runtime struct; `stack_top` and `stack_limit` follow it. */
  readonly field: number;
  top: number;
  private readonly first: number;
  private readonly newRuntime: () => QuickJSRuntime;

  constructor(newRuntime: () => QuickJSRuntime) {
    this.newRuntime = newRuntime;
    this.field = this.find();
    this.top = this.measure();
    this.first = this.top;
  }

  get usedUp(): boolean {
    return this.first - this.top > MAX_DRIFT_BYTES;
  }

  /**
   * After anything thrown through the engine: the host's stack running out, and also an abort while freeing a
   * runtime it ran out in (QuickJS's assertion leaves the pointer 16 bytes lower), or any other engine-level error.
   */
  moved(): void {
    this.top = this.measure();
  }

  private measure(): number {
    const runtime = this.newRuntime();
    try {
      runtime.setMaxStackSize(64 * 1024);
      return wordsOf(runtime)[((internals(runtime).rt.value + this.field) >>> 2) + 1] ?? 0;
    } finally {
      safely(() => runtime.dispose());
    }
  }

  /**
   * A word that equals the size just set, followed by two words (top and limit) that differ by it, is the place;
   * checked with a second size. Throws when it is not found (a quickjs-emscripten upgrade that moved it): scripts
   * must not run without the guard.
   */
  private find(): number {
    const runtime = this.newRuntime();
    try {
      const at = (size: number): number[] => {
        runtime.setMaxStackSize(size);
        const m = wordsOf(runtime);
        const base = internals(runtime).rt.value >>> 2;
        const found: number[] = [];
        for (let i = base; i < base + STRUCT_WORDS; i++) {
          if (m[i] === size && ((m[i + 1] ?? 0) - (m[i + 2] ?? 0)) >>> 0 === size) found.push((i - base) * 4);
        }
        return found;
      };
      const a = at(64 * 1024 + 16);
      const b = at(96 * 1024 + 32);
      const offset = a.find((o) => b.includes(o));
      if (offset === undefined) throw new Error('the script sandbox could not find QuickJS stack limit (did quickjs-emscripten change?)');
      return offset;
    } finally {
      safely(() => runtime.dispose());
    }
  }
}

/** The guard words past a script's stack limit. See the comment above `GUARD_BYTES`. */
class StackGuard {
  readonly base: StackBase;
  private readonly runtime: QuickJSRuntime;
  private readonly cap: number;
  private view: Uint32Array | undefined;
  private pairs: Float64Array | undefined;
  private lo = 0;
  private hi = 0;

  constructor(runtime: QuickJSRuntime, base: StackBase, stackBytes: number) {
    this.runtime = runtime;
    this.base = base;
    this.cap = stackBytes + GUARD_BYTES;
    runtime.setMaxStackSize(this.cap);
  }

  /** Sets QuickJS's limit from where the wasm stack starts now and fills the guard. Before each call into the script. */
  arm(): void {
    const m = this.words();
    const at = (internals(this.runtime).rt.value + this.base.field) >>> 2;
    const limit = this.base.top - this.cap;
    m[at + 1] = this.base.top;
    m[at + 2] = limit;
    this.lo = (limit - BELOW_BYTES) >>> 2;
    this.hi = (limit + GUARD_BYTES) >>> 2;
    if ((this.lo & 1) === 0 && (this.hi & 1) === 0) this.doubles().fill(CANARY_PAIR, this.lo >>> 1, this.hi >>> 1);
    else m.fill(CANARY, this.lo, this.hi);
  }

  /**
   * Whether the script's stack has reached the guard since `arm()`. Read two words at a time when the guard is 8-byte
   * aligned (it always is, the stack being 16-byte aligned): a pair of words equals two canaries exactly when the
   * double they make equals CANARY_PAIR, a finite number that is not 0, so no other bits compare equal to it.
   */
  touched(): boolean {
    if ((this.lo & 1) === 0 && (this.hi & 1) === 0) {
      const d = this.doubles();
      const hi = this.hi >>> 1;
      for (let i = this.lo >>> 1; i < hi; i++) if (d[i] !== CANARY_PAIR) return true;
      return false;
    }
    const m = this.words();
    for (let i = this.lo; i < this.hi; i++) if (m[i] !== CANARY) return true;
    return false;
  }

  private words(): Uint32Array {
    this.view = wordsOf(this.runtime, this.view);
    return this.view;
  }

  private doubles(): Float64Array {
    const buffer = internals(this.runtime).module.HEAPU8.buffer;
    if (this.pairs?.buffer !== buffer) this.pairs = new Float64Array(buffer);
    return this.pairs;
  }
}

class QuickJsInstance implements ScriptInstance {
  readonly params: Readonly<Record<string, ParamSpec>>;
  private readonly runtime: QuickJSRuntime;
  private readonly ctx: QuickJSContext;
  private readonly meter: Meter;
  private readonly limits: ScriptLimits;
  private readonly entries: Entries;
  private readonly handles: QuickJSHandle[];
  private readonly services: { current?: ScriptServices };
  private disposed = false;
  /** The layout this script last read (M9); a frame with another id sends its layout first, as a patch on this one when it has one. */
  private layoutId: number | undefined;
  /** The part specs this script was last sent (M16, `ScriptLayout.specs`): the world's is one text, so this is sent once. */
  private specsSeen: string | undefined;
  /** The most budget units one `setup` or `tick` call has used (reports only; never read by the sim). */
  private peak = 0;
  /** The extras text the prelude was handed last, after a call that went through; undefined to send it again. */
  private sentExtras: string | undefined;
  /** How to read a call's result (`__binWrites`): the pairs the prelude has numbered, and where its writes are. */
  private readonly bin: BinResult = { code: 0, nums: new Float64Array(0), at: 0, pairs: [] };
  /** The buffers a call's numbers, contacts and writes cross in, and the raw call (`Wire`). */
  private readonly wire: Wire;

  constructor(
    runtime: QuickJSRuntime,
    ctx: QuickJSContext,
    meter: Meter,
    limits: ScriptLimits,
    params: Record<string, ParamSpec>,
    entries: Entries,
    handles: QuickJSHandle[],
    services: { current?: ScriptServices },
    wire: Wire,
  ) {
    this.wire = wire;
    this.services = services;
    this.runtime = runtime;
    this.ctx = ctx;
    this.meter = meter;
    this.limits = limits;
    this.params = params;
    this.entries = entries;
    this.handles = handles;
  }

  setup(frame: ScriptFrame, services?: ScriptServices): ScriptResult {
    return this.call(this.entries.setup, frame, services);
  }

  tick(frame: ScriptFrame, services?: ScriptServices): ScriptResult {
    return this.call(this.entries.tick, frame, services);
  }

  peakBudget(): number {
    return this.peak;
  }

  /** What the script saw on its last call, as JSON in the order `ScriptInput` has (the parity test). */
  inspect(): string {
    if (this.disposed) return '';
    this.meter.arm(this.limits.budgetPerTick);
    const r = run(this.ctx, this.meter, () => this.ctx.callFunction(this.entries.inspect, this.ctx.undefined));
    return r.ok ? r.text : '';
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    let freed = safely(() => this.wire.dispose());
    for (const h of this.handles) freed = safely(() => h.dispose()) && freed;
    freed = safely(() => this.ctx.dispose()) && freed;
    freed = safely(() => this.runtime.dispose()) && freed;
    // A failed free aborts inside the engine and leaves the wasm stack pointer lower (`StackBase`).
    if (!freed) safely(() => this.meter.guard.base.moved());
  }

  /**
   * A call's result as the prelude hands it with `__binWrites` (`readResult` with a `BinResult`): the entry's text is
   * read only when the code says the call handed back JSON (-1); the writes are read from the entry's `out` buffer.
   */
  private readOut(code: number): ScriptResult {
    let text = '';
    if (code === -1) {
      const handle = this.ctx.getProp(this.entries.entry, 'text');
      text = this.ctx.getString(handle);
      handle.dispose();
    }
    // Read where the prelude wrote them: the buffer the host made (`useOut`), which holds every write a call may make.
    const bin = this.bin;
    bin.code = code;
    bin.nums = this.wire.doubles();
    bin.at = (this.wire.out as WireBuffer).ptr >>> 3;
    return readResult(text, bin);
  }

  private call(entry: QuickJSHandle, frame: ScriptFrame, services?: ScriptServices): ScriptResult {
    if (this.disposed) return { ok: false, error: { kind: 'throw', message: 'script was stopped' } };
    const ctx = this.ctx;
    if (services) this.services.current = services;
    else delete this.services.current;
    try {
      this.meter.arm(this.limits.budgetPerTick);
      if (frame.layout.id !== this.layoutId) {
        // The part types' static numbers first (M16), when they are not the ones this script holds: the layout's parts take their `spec` from them.
        const specs = frame.layout.specs;
        if (specs !== undefined && specs !== this.specsSeen) {
          const text = ctx.newString(specs);
          const r = run(ctx, this.meter, () => ctx.callFunction(this.entries.partSpecs, ctx.undefined, text));
          text.dispose();
          if (!r.ok) return r;
          this.specsSeen = specs;
        }
        // A patch on the layout this script holds when there is one, else the whole layout.
        const patch = frame.layout.patch !== undefined && frame.layout.patch.from === this.layoutId ? frame.layout.patch.json : this.layoutId === undefined ? undefined : frame.layout.patchFrom?.(this.layoutId);
        const text = ctx.newString(patch ?? frame.layout.json);
        const r = run(ctx, this.meter, () => ctx.callFunction(patch === undefined ? this.entries.layout : this.entries.patch, ctx.undefined, text));
        text.dispose();
        if (!r.ok) return r;
        this.layoutId = frame.layout.id;
      }
      // Copied into the sandbox's own memory, into buffers kept from call to call (`Wire`): after the layout, since a
      // part the layout dropped keeps what it read in the last call's numbers.
      const wire = this.wire;
      const buf = wire.put('numbers', frame.numbers);
      // The extras text this script was sent last call, again: none is sent (the prelude keeps the last).
      const extras = frame.extras === this.sentExtras ? 0 : wire.newString(frame.extras);
      this.sentExtras = undefined;
      const c = frame.contacts;
      let r: RunResult;
      try {
        const contacts = c === undefined ? 0 : wire.put('contacts', c);
        r = runWired(ctx, this.meter, wire, entry, buf, extras, contacts, 0);
      } finally {
        if (extras !== 0) wire.free(extras);
      }
      if (this.meter.used > this.peak) this.peak = this.meter.used;
      if (!r.ok) return r;
      this.sentExtras = frame.extras;
      return this.readOut(r.code);
    } catch (e) {
      // An engine-level error outside `run` (copying the inputs in) moves the wasm stack pointer the same way.
      safely(() => this.meter.guard.base.moved());
      return { ok: false, error: { kind: 'throw', message: e instanceof Error ? e.message : String(e) } };
    }
  }
}

const badOutput = (): ScriptResult => ({ ok: false, error: { kind: 'throw', message: 'the script broke its own output (did it replace JSON or a built-in?)' } });

/** What the wire reads off quickjs-emscripten's context: its FFI, the context pointer and the wasm module. Not public API. */
interface ContextInternals {
  ffi: {
    QTS_NewArrayBuffer(ctx: number, buffer: number, length: number): number;
    QTS_Call(ctx: number, fn: number, thisVal: number, argc: number, argv: number): number;
    QTS_ResolveException(ctx: number, value: number): number;
    QTS_GetFloat64(ctx: number, value: number): number;
    QTS_FreeValuePointer(ctx: number, value: number): void;
    QTS_GetUndefined(): number;
    QTS_GetString(ctx: number, value: number): number;
    QTS_FreeCString(ctx: number, str: number): void;
    QTS_NewString(ctx: number, str: number): number;
    QTS_Throw(ctx: number, error: number): number;
    QTS_ArgvGetJSValueConstPointer(argv: number, index: number): number;
  };
  ctx: { value: number };
  module: { HEAPU8: Uint8Array; _malloc(bytes: number): number; _free(ptr: number): void; UTF8ToString(ptr: number): string; lengthBytesUTF8(text: string): number; stringToUTF8(text: string, ptr: number, max: number): void };
  memory: { heapValueHandle(ptr: number): QuickJSHandle };
  /** The context's C to JS callbacks, as the module calls them (quickjs-emscripten's `cToHostCallbacks`). */
  cToHostCallbacks?: { callFunction?: HostCallFn };
  getFunction?(id: number): unknown;
  errorToHandle?(error: unknown): QuickJSHandle;
}

/**
 * The standard text encoder where there is one (Node and browsers both have it; not part of the ES library this
 * package is typed against, so looked up). Only for well formed texts: a lone surrogate the two encoders write
 * differently, so those go the module's way.
 */
const UTF8 = (globalThis as unknown as { TextEncoder?: new () => { encodeInto(text: string, into: Uint8Array): { written: number } } }).TextEncoder;
const UTF8_ENCODER = UTF8 === undefined ? undefined : new UTF8();
const wellFormed: (text: string) => boolean = (() => {
  const fn = (String.prototype as unknown as { isWellFormed?: (this: string) => boolean }).isWellFormed;
  return typeof fn === 'function' ? (text: string) => fn.call(text) : () => false;
})();

/** quickjs-emscripten's call of a host function: the context, this, the argument count and words, the function's id. */
type HostCallFn = (ctx: number, thisVal: number, argc: number, argv: number, fnId: number) => number;

/** An ArrayBuffer in the sandbox whose bytes the host made, at `ptr` in the wasm memory, and its value pointer. */
interface WireBuffer {
  ptr: number;
  bytes: number;
  value: number;
}

/**
 * The host's side of a call, without quickjs-emscripten's handles: each of those is an object, and a call made a dozen
 * (its arguments, its result, a property read, a copy of the writes), about a third of a small script's call. The
 * numbers and contacts are written into ArrayBuffers kept from call to call (QuickJS takes a buffer the host made
 * as it is, `QTS_NewArrayBuffer`), the writes are read where the prelude put them, and the entry is called through
 * the FFI. A buffer is made again only when a call needs more room than it has; the prelude reads only as far as the
 * numbers it was sent go, so what lies past them is never seen.
 */
class Wire {
  out: WireBuffer | undefined;
  private readonly c: ContextInternals;
  private readonly argv: number;
  private readonly undef: number;
  private readonly kept = new Map<'numbers' | 'contacts', WireBuffer>();
  private f64: Float64Array | undefined;
  private u8: Uint8Array | undefined;
  private words: Int32Array | undefined;

  constructor(ctx: QuickJSContext) {
    this.c = ctx as unknown as ContextInternals;
    this.argv = this.c.module._malloc(16);
    this.undef = this.c.ffi.QTS_GetUndefined();
  }

  /** A new buffer of `bytes` (at least 8), zeroed. */
  buffer(bytes: number): WireBuffer {
    const size = Math.max(8, bytes);
    const ptr = this.c.module._malloc(size);
    if (!ptr) throw new Error('out of memory');
    // Read as doubles in place, so on an 8-byte boundary (malloc's always are).
    if ((ptr & 7) !== 0) throw new Error('the script sandbox got a buffer it cannot read as numbers');
    this.bytes().fill(0, ptr, ptr + size);
    // QuickJS frees the bytes with the buffer.
    const value = this.c.ffi.QTS_NewArrayBuffer(this.c.ctx.value, ptr, size);
    return { ptr, bytes: size, value };
  }

  /** Copies `nums` into the kept buffer of that name (a new one when it has too little room); its value pointer. */
  put(name: 'numbers' | 'contacts', nums: Float64Array): number {
    let b = this.kept.get(name);
    if (!b || b.bytes < nums.byteLength) {
      if (b) this.c.ffi.QTS_FreeValuePointer(this.c.ctx.value, b.value);
      b = this.buffer(nums.byteLength);
      this.kept.set(name, b);
    }
    // b.ptr is on an 8-byte boundary (`buffer`), so the doubles go in as doubles: the same bytes, no view made.
    this.doubles().set(nums, b.ptr >>> 3);
    return b.value;
  }

  /** The wasm memory as doubles (its buffer is replaced when it grows). */
  doubles(): Float64Array {
    const buffer = this.c.module.HEAPU8.buffer;
    if (this.f64?.buffer !== buffer) this.f64 = new Float64Array(buffer);
    return this.f64;
  }

  /** Calls `fn` with up to three arguments (0 for undefined); the result's value pointer, never 0. */
  call(fn: QuickJSHandle, a: number, b: number, c: number): number {
    const buffer = this.c.module.HEAPU8.buffer;
    let words = this.words;
    if (words?.buffer !== buffer) {
      words = new Int32Array(buffer, this.argv, 3);
      this.words = words;
    }
    words[0] = a === 0 ? this.undef : a;
    words[1] = b === 0 ? this.undef : b;
    words[2] = c === 0 ? this.undef : c;
    return this.c.ffi.QTS_Call(this.c.ctx.value, fn.value as unknown as number, this.undef, 3, this.argv);
  }

  /** The thrown value's pointer when `result` is an exception (then the caller frees `result`), else 0. */
  error(result: number): number {
    return this.c.ffi.QTS_ResolveException(this.c.ctx.value, result);
  }

  number(value: number): number {
    return this.c.ffi.QTS_GetFloat64(this.c.ctx.value, value);
  }

  free(value: number): void {
    this.c.ffi.QTS_FreeValuePointer(this.c.ctx.value, value);
  }

  /** A value's text (`getString`): the value as a C string, decoded and freed. */
  text(value: number): string {
    const ptr = this.c.ffi.QTS_GetString(this.c.ctx.value, value);
    const text = this.c.module.UTF8ToString(ptr);
    this.c.ffi.QTS_FreeCString(this.c.ctx.value, ptr);
    return text;
  }

  /** A new string value (`newString`); the caller owns the pointer. */
  newString(text: string): number {
    const m = this.c.module;
    let ptr: number;
    if (UTF8_ENCODER !== undefined && text.length > 64 && wellFormed(text)) {
      // The same bytes as the module's own encoder (UTF-8 has one encoding of a well formed text), about 20 times as
      // fast: a repair answer of 50 KB took 0.2 ms to copy in, a quarter of the time reading it as JSON takes. Room for
      // 3 bytes per unit (a pair of units is 4) and the closing 0.
      const room = 3 * text.length + 1;
      ptr = m._malloc(room);
      const heap = m.HEAPU8;
      heap[ptr + UTF8_ENCODER.encodeInto(text, heap.subarray(ptr, ptr + room - 1)).written] = 0;
    } else {
      const bytes = m.lengthBytesUTF8(text) + 1;
      ptr = m._malloc(bytes);
      m.stringToUTF8(text, ptr, bytes);
    }
    try {
      return this.c.ffi.QTS_NewString(this.c.ctx.value, ptr);
    } finally {
      m._free(ptr);
    }
  }

  /**
   * Host functions answered without quickjs-emscripten's handles: a call of one of `fast` (by the function given to
   * `newFunction`) with two arguments is answered straight from its argument words, its text made into the string the
   * script gets, and a throw becomes the script's error as quickjs-emscripten makes it. Every other call, and every
   * call when the context is not as expected, goes the usual way. A host call was about 12 us, half of it the handles,
   * generators and scopes around each one.
   */
  hostCalls(fast: ReadonlyMap<unknown, (a: number, b: number) => string>): void {
    const c = this.c;
    const callbacks = c.cToHostCallbacks;
    const slow = callbacks?.callFunction;
    const errorToHandle = c.errorToHandle;
    if (!callbacks || typeof slow !== 'function' || typeof c.getFunction !== 'function' || typeof errorToHandle !== 'function') return;
    const ctxPtr = c.ctx.value;
    const ffi = c.ffi;
    callbacks.callFunction = (ctx, thisVal, argc, argv, fnId) => {
      const impl = ctx === ctxPtr && argc === 2 ? fast.get(c.getFunction?.(fnId)) : undefined;
      if (impl === undefined) return slow(ctx, thisVal, argc, argv, fnId);
      try {
        return this.newString(impl(ffi.QTS_ArgvGetJSValueConstPointer(argv, 0), ffi.QTS_ArgvGetJSValueConstPointer(argv, 1)));
      } catch (error) {
        const handle = errorToHandle.call(c, error);
        try {
          return ffi.QTS_Throw(ctxPtr, handle.value as unknown as number);
        } finally {
          handle.dispose();
        }
      }
    };
  }

  /** A handle owning `value`, for reading an error the usual way. */
  handle(value: number): QuickJSHandle {
    return this.c.memory.heapValueHandle(value);
  }

  /** Before the context is freed: the kept buffers' values (QuickJS frees their bytes) and the argument words. */
  dispose(): void {
    for (const b of this.kept.values()) this.free(b.value);
    this.kept.clear();
    if (this.out) this.free(this.out.value);
    this.out = undefined;
    this.c.module._free(this.argv);
  }

  private bytes(): Uint8Array {
    const buffer = this.c.module.HEAPU8.buffer;
    if (this.u8?.buffer !== buffer) this.u8 = new Uint8Array(buffer);
    return this.u8;
  }
}

/**
 * `run` for a prelude entry called through the wire (`Wire.call`): the same checks in the same order, with a result
 * read as a number (`read` 0: setup and tick) or not at all (1).
 */
function runWired(ctx: QuickJSContext, meter: Meter, wire: Wire, fn: QuickJSHandle, a: number, b: number, c: number, read: 0 | 1): RunResult {
  const guard = meter.guard;
  if (guard.base.usedUp) return { ok: false, error: { kind: 'stack', message: 'too many scripts ran the stack out in this session: reload to run scripts again' } };
  guard.arm();
  let result: number;
  let thrown: number;
  try {
    result = wire.call(fn, a, b, c);
    thrown = wire.error(result);
    if (thrown) wire.free(result);
  } catch (e) {
    // As in `run`: only an engine-level failure reaches here, and it moved the wasm stack pointer.
    const message = e instanceof Error ? e.message : String(e);
    const stack = /call stack/i.test(message);
    safely(() => guard.base.moved());
    return { ok: false, error: stack || guard.touched() ? stackError() : { kind: 'memory', message } };
  }
  if (guard.touched()) {
    safely(() => wire.free(thrown || result));
    return { ok: false, error: stackError() };
  }
  if (thrown) {
    const handle = wire.handle(thrown);
    const err = dumpError(ctx, handle);
    handle.dispose();
    return { ok: false, error: classify(err, meter, false) };
  }
  const code = read === 0 ? wire.number(result) : 0;
  wire.free(result);
  return { ok: true, text: '', code };
}

interface Entries {
  /** The prelude's entry object: its `out` is the buffer of the last call's writes (`__binWrites`). */
  entry: QuickJSHandle;
  layout: QuickJSHandle;
  patch: QuickJSHandle;
  partSpecs: QuickJSHandle;
  setup: QuickJSHandle;
  tick: QuickJSHandle;
  inspect: QuickJSHandle;
}

/** Limits on what one tick may hand back, whatever the script did to its own globals. */
const MAX_WRITES = 1000;
const MAX_LOGS = 5;
const MAX_LOG_CHARS = 300;
const MAX_MARKS = 4;

/**
 * A call's result as the prelude hands it with `__binWrites` (the QuickJS host's and the CLI's V8 host's): `code` is
 * what the call handed back, `nums` holds its writes from `at` on (pair number and value, `useOut`), and `pairs` is
 * each target and channel pair the prelude has numbered, by its number, added to as results bring new ones.
 */
export interface BinResult {
  code: number;
  nums: Float64Array;
  at: number;
  pairs: { target: string; channel: string }[];
}

/** What a `__binWrites` code holds besides the count of the writes: the ticks to sleep, times this (prelude.ts, resultCode). */
const SLEEP_UNIT = 1024;

/**
 * Checks the shape of a tick's output. Anything malformed is the script's error, never the host's. With `bin`, the
 * output of a call with `__binWrites`: the count of its writes alone, or with the ticks to sleep (`SLEEP_UNIT`), or
 * -1 and `text`, JSON with the count, the pairs it numbered in this call, and its logs, marks, keys and sleep. The
 * writes themselves are read from `bin.nums`. The same result as the JSON a call used to hand back: a value -0 comes
 * as 0, as it did through JSON, and the target and channel are cut to 100 characters.
 */
export function readResult(text: string, bin?: BinResult): ScriptResult {
  if (bin !== undefined) return readBin(text, bin);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return badOutput();
  }
  return readOutput(raw);
}

function readBin(text: string, bin: BinResult): ScriptResult {
  const code = bin.code;
  let n = code;
  let sleep = 0;
  let rest: Extract<ScriptResult, { ok: true }> | undefined;
  if (code === -1) {
    if (text.charCodeAt(0) !== 123) return badOutput();
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return badOutput();
    }
    const o = raw as { n?: unknown; pairs?: unknown; writes?: unknown } | null;
    // The JSON result as it was before `__binWrites` (a script put a toJSON where JSON.stringify looks for one).
    if (o && Array.isArray(o.writes)) return readOutput(raw);
    if (!o || typeof o.n !== 'number' || !Array.isArray(o.pairs)) return badOutput();
    for (const p of o.pairs) {
      if (!Array.isArray(p) || typeof p[0] !== 'string' || typeof p[1] !== 'string') return badOutput();
      bin.pairs.push({ target: p[0].slice(0, 100), channel: p[1].slice(0, 100) });
    }
    n = o.n;
    const read = readOutput({ ...(raw as object), writes: [] });
    if (!read.ok) return read;
    rest = read;
  } else if (code >= SLEEP_UNIT) {
    // Only writes on pairs the host has, and a sleep (`sleep(n)`, 1 to SLEEP_MAX).
    n = code % SLEEP_UNIT;
    sleep = (code - n) / SLEEP_UNIT;
    if (!Number.isInteger(sleep) || sleep > SLEEP_MAX) return badOutput();
  }
  if (!Number.isInteger(n) || n < 0 || n > MAX_WRITES) return badOutput();
  const writes: ScriptWrite[] = [];
  if (n > 0) {
    const nums = bin.nums;
    const at = bin.at;
    const pairs = bin.pairs;
    for (let i = 0; i < n; i++) {
      const pair = pairs[nums[at + 2 * i] as number];
      const value = nums[at + 2 * i + 1] as number;
      if (pair === undefined) return badOutput();
      if (Number.isFinite(value)) writes.push({ target: pair.target, channel: pair.channel, value: value === 0 ? 0 : value });
    }
  }
  if (rest !== undefined) return { ...rest, writes };
  if (sleep > 0) return { ok: true, writes, logs: [], marks: [], sleep };
  return { ok: true, writes, logs: [], marks: [] };
}

/** `readResult` of the parsed JSON. */
function readOutput(raw: unknown): ScriptResult {
  const bad = badOutput();
  const o = raw as { writes?: unknown; logs?: unknown; marks?: unknown; keys?: unknown; sleep?: unknown } | null;
  if (!o || !Array.isArray(o.writes) || !Array.isArray(o.logs) || !Array.isArray(o.marks)) return bad;
  const writes: ScriptWrite[] = [];
  for (const w of o.writes.slice(0, MAX_WRITES)) {
    if (!Array.isArray(w) || typeof w[0] !== 'string' || typeof w[1] !== 'string' || typeof w[2] !== 'number') return bad;
    if (Number.isFinite(w[2])) writes.push({ target: w[0].slice(0, 100), channel: w[1].slice(0, 100), value: w[2] });
  }
  const logs: string[] = [];
  for (const l of o.logs.slice(0, MAX_LOGS)) {
    if (typeof l !== 'string') return bad;
    logs.push(l.slice(0, MAX_LOG_CHARS));
  }
  const marks: ScriptMark[] = [];
  for (const m of o.marks.slice(0, MAX_MARKS)) {
    if (!Array.isArray(m) || typeof m[0] !== 'number' || typeof m[1] !== 'number') return bad;
    if (!Number.isFinite(m[0]) || !Number.isFinite(m[1])) continue;
    marks.push({ x: m[0], y: m[1], ...(typeof m[2] === 'string' && m[2] !== '' ? { label: m[2].slice(0, 40) } : {}) });
  }
  // Keys it asked about (M16): plain strings only, kept short; anything else is left out, not an error.
  const keys = Array.isArray(o.keys) ? o.keys.slice(0, 16).filter((k): k is string => typeof k === 'string').map((k) => k.slice(0, 20)) : [];
  // Ticks it asked to sleep (`sleep(n)`): a whole number from 1 to SLEEP_MAX, anything else none.
  const sleep = typeof o.sleep === 'number' && Number.isInteger(o.sleep) && o.sleep > 0 ? Math.min(SLEEP_MAX, o.sleep) : 0;
  return { ok: true, writes, logs, marks, ...(keys.length > 0 ? { keys } : {}), ...(sleep > 0 ? { sleep } : {}) };
}

type RunResult = { ok: true; text: string; code: number } | { ok: false; error: ScriptError };

const stackError = (): ScriptError => ({ kind: 'stack', message: 'recursed too deep (stack overflow)' });

/** Runs an eval or call, turning QuickJS results into plain data and every failure into a ScriptError. */
/** `read`: what the call hands back, 'text' (a prelude entry's), 'number' (setup and tick, `__binWrites`), or 'user' (nothing is read). */
function run(ctx: QuickJSContext, meter: Meter, go: () => ReturnType<QuickJSContext['evalCode']>, read: 'text' | 'number' | 'user' = 'text'): RunResult {
  const isUserCode = read === 'user';
  const guard = meter.guard;
  if (guard.base.usedUp) return { ok: false, error: { kind: 'stack', message: 'too many scripts ran the stack out in this session: reload to run scripts again' } };
  guard.arm();
  let result: ReturnType<QuickJSContext['evalCode']>;
  try {
    result = go();
  } catch (e) {
    // Only an engine-level failure reaches here (the host's own stack or memory); the instance is disposed after.
    // Any error thrown through the engine skips the code that puts the wasm stack pointer back, so measure again.
    const message = e instanceof Error ? e.message : String(e);
    const stack = /call stack/i.test(message);
    safely(() => guard.base.moved());
    return { ok: false, error: stack || guard.touched() ? stackError() : { kind: 'memory', message } };
  }
  // Past its stack is a crash even when the script caught the error and carried on (review D2).
  if (guard.touched()) {
    safely(() => (result.error ?? result.value).dispose());
    return { ok: false, error: stackError() };
  }
  if (result.error) {
    const err = dumpError(ctx, result.error);
    result.error.dispose();
    return { ok: false, error: classify(err, meter, isUserCode) };
  }
  const value = result.value;
  // The user's own top level is run only to see that it runs: what its last statement made is never read. An entry of
  // the prelude always hands back text (a JSON.stringify a script broke hands back undefined, read as 'undefined',
  // which fails every reader as '' did), so it is read without asking its type, which costs a C string decoded.
  const text = read === 'text' ? ctx.getString(value) : '';
  const code = read === 'number' ? ctx.getNumber(value) : 0;
  value.dispose();
  return { ok: true, text, code };
}

function dumpError(ctx: QuickJSContext, handle: QuickJSHandle): { name: string; message: string; stack: string } {
  const d = ctx.dump(handle) as unknown;
  if (d && typeof d === 'object') {
    const o = d as { name?: unknown; message?: unknown; stack?: unknown };
    return { name: String(o.name ?? 'Error'), message: String(o.message ?? ''), stack: String(o.stack ?? '') };
  }
  return { name: 'Error', message: String(d), stack: '' };
}

function classify(err: { name: string; message: string; stack: string }, meter: Meter, isUserCode: boolean): ScriptError {
  if (meter.tripped || err.message === 'interrupted') return { kind: 'budget', message: 'ran too long for one tick (an endless loop?)' };
  if (err.message.includes('out of memory')) return { kind: 'memory', message: 'used too much memory' };
  if (err.message.includes('stack overflow')) return stackError();
  const where = /:(\d+)(?::(\d+))?/.exec(err.stack);
  const line = where ? ` (line ${where[1]})` : '';
  if (isUserCode && err.name === 'SyntaxError') return { kind: 'compile', message: `${err.name}: ${err.message}${line}` };
  return { kind: 'throw', message: `${err.name}: ${err.message}${line}` };
}
