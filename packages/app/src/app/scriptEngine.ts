import type { SettingsStore } from '../world/deploySettings';

/**
 * Which engine runs robot scripts in this page (the Sandbox menu's "Fast scripts"): the browser's own (`v8Realm.ts`)
 * or QuickJS (the WASM build the CLI checks against). Both end a run in the same state; V8 is several times faster.
 * Chosen when the page loads: `?scripts=v8` or `?scripts=quickjs` in the address wins, else what was saved, else the
 * browser's own on V8 (Chrome and its kin, since 2026-12-24) and QuickJS anywhere else: nobody has checked that
 * another engine ends a fight in the same state. Switching saves the choice and reloads the page (compiled scripts
 * cannot move).
 */
export type ScriptEngine = 'quickjs' | 'v8';

const ENGINE_KEY = 'robots.scripts';

/** Whether the browser is built on Chromium, so its engine is V8. By its name: `userAgentData` is missing on plain http. */
export function onV8(userAgent: string): boolean {
  return /\b(Headless)?Chrom(e|ium)\//.test(userAgent);
}

export function loadScriptEngine(query: URLSearchParams, store: SettingsStore | undefined, userAgent: string): ScriptEngine {
  const asked = query.get('scripts');
  if (asked === 'v8' || asked === 'quickjs') return asked;
  try {
    const saved = store?.getItem(ENGINE_KEY);
    if (saved === 'v8' || saved === 'quickjs') return saved;
  } catch {
    // Blocked storage: nothing saved.
  }
  return onV8(userAgent) ? 'v8' : 'quickjs';
}

export function saveScriptEngine(store: SettingsStore | undefined, engine: ScriptEngine): void {
  try {
    store?.setItem(ENGINE_KEY, engine);
  } catch {
    // Blocked storage: the address (?scripts=v8 or quickjs) still works.
  }
}

/** The perf readout's line about the engine: which one, how many scripts it runs, and when V8 may part from QuickJS. */
export function engineLine(engine: ScriptEngine, v8?: { unsure: string | undefined; counts: { v8: number; quickjs: Record<string, number> } }): string {
  if (engine === 'quickjs') return 'scripts on QuickJS (Sandbox > Fast scripts for the browser engine)';
  if (!v8) return "scripts on QuickJS: this browser cannot run fast scripts (a removed frame's code does not run, or it keeps names we do not know)";
  const handed = Object.values(v8.counts.quickjs).reduce((a, b) => a + b, 0);
  const why = Object.entries(v8.counts.quickjs).sort((a, b) => b[1] - a[1])[0];
  const parts = [`fast scripts: ${v8.counts.v8} on V8`];
  if (handed > 0) parts.push(`${handed} on QuickJS (${why ? why[0] : ''})`);
  if (v8.unsure !== undefined) parts.push(`MAY DIFFER FROM QUICKJS: ${v8.unsure}`);
  return parts.join('   ');
}
