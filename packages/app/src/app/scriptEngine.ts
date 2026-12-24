import type { SettingsStore } from '../world/deploySettings';

/**
 * Which engine runs robot scripts in this page (the Sandbox menu's "Fast scripts"): QuickJS (the default, the same
 * WASM build the CLI checks against) or the browser's own (`v8Realm.ts`). Both end a run in the same state; V8 is
 * several times faster. Chosen when the page loads: `?scripts=v8` or `?scripts=quickjs` in the address wins, else
 * what was saved, else QuickJS. Switching saves the choice and reloads the page (compiled scripts cannot move).
 */
export type ScriptEngine = 'quickjs' | 'v8';

const ENGINE_KEY = 'robots.scripts';

export function loadScriptEngine(query: URLSearchParams, store: SettingsStore | undefined): ScriptEngine {
  const asked = query.get('scripts');
  if (asked === 'v8' || asked === 'quickjs') return asked;
  try {
    return store?.getItem(ENGINE_KEY) === 'v8' ? 'v8' : 'quickjs';
  } catch {
    return 'quickjs';
  }
}

export function saveScriptEngine(store: SettingsStore | undefined, engine: ScriptEngine): void {
  try {
    store?.setItem(ENGINE_KEY, engine);
  } catch {
    // Blocked storage: the address (?scripts=v8) still works.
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
