import { describe, expect, it } from 'vitest';
import { engineLine, loadScriptEngine, saveScriptEngine } from '../src/app/scriptEngine';

const memory = (): { getItem(k: string): string | null; setItem(k: string, v: string): void } => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

describe('Fast scripts setting', () => {
  const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
  const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:161.0) Gecko/20100101 Firefox/161.0';
  const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

  it('is the browser engine on Chromium and QuickJS elsewhere, unless saved, and the address wins', () => {
    const load = (q: string, store: Parameters<typeof loadScriptEngine>[1], ua = CHROME): string => loadScriptEngine(new URLSearchParams(q), store, ua);
    expect(load('', memory())).toBe('v8');
    expect(load('', undefined)).toBe('v8');
    expect(load('', memory(), FIREFOX)).toBe('quickjs');
    expect(load('', memory(), SAFARI)).toBe('quickjs');
    const off = memory();
    saveScriptEngine(off, 'quickjs');
    expect(load('', off)).toBe('quickjs');
    expect(load('scripts=v8', off)).toBe('v8');
    const on = memory();
    saveScriptEngine(on, 'v8');
    expect(load('', on, FIREFOX)).toBe('v8');
    expect(load('scripts=quickjs', on)).toBe('quickjs');
    expect(load('scripts=other', undefined)).toBe('v8');
    const blocked = { getItem: (): string | null => { throw new Error('blocked'); }, setItem: (): void => { throw new Error('blocked'); } };
    expect(load('', blocked)).toBe('v8');
    expect(load('', blocked, FIREFOX)).toBe('quickjs');
    expect(() => saveScriptEngine(blocked, 'v8')).not.toThrow();
  });

  it('says which engine runs the scripts, how many went to QuickJS and why, and when a run may part from QuickJS', () => {
    expect(engineLine('quickjs')).toMatch(/^scripts on QuickJS/);
    expect(engineLine('v8')).toMatch(/cannot run fast scripts/);
    expect(engineLine('v8', { unsure: undefined, counts: { v8: 12, quickjs: { 'it catches errors': 2, 'it uses eval': 1 } } })).toBe('fast scripts: 12 on V8   3 on QuickJS (it catches errors)');
    expect(engineLine('v8', { unsure: 'a script threw', counts: { v8: 1, quickjs: {} } })).toBe('fast scripts: 1 on V8   MAY DIFFER FROM QUICKJS: a script threw');
  });
});
