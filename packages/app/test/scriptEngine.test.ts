import { describe, expect, it } from 'vitest';
import { engineLine, loadScriptEngine, saveScriptEngine } from '../src/app/scriptEngine';

const memory = (): { getItem(k: string): string | null; setItem(k: string, v: string): void } => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

describe('Fast scripts setting', () => {
  it('is QuickJS unless saved or asked for in the address, and the address wins', () => {
    const store = memory();
    expect(loadScriptEngine(new URLSearchParams(''), store)).toBe('quickjs');
    saveScriptEngine(store, 'v8');
    expect(loadScriptEngine(new URLSearchParams(''), store)).toBe('v8');
    expect(loadScriptEngine(new URLSearchParams('scripts=quickjs'), store)).toBe('quickjs');
    expect(loadScriptEngine(new URLSearchParams('scripts=v8'), undefined)).toBe('v8');
    expect(loadScriptEngine(new URLSearchParams('scripts=other'), undefined)).toBe('quickjs');
    const blocked = { getItem: (): string | null => { throw new Error('blocked'); }, setItem: (): void => { throw new Error('blocked'); } };
    expect(loadScriptEngine(new URLSearchParams(''), blocked)).toBe('quickjs');
    expect(() => saveScriptEngine(blocked, 'v8')).not.toThrow();
  });

  it('says which engine runs the scripts, how many went to QuickJS and why, and when a run may part from QuickJS', () => {
    expect(engineLine('quickjs')).toMatch(/^scripts on QuickJS/);
    expect(engineLine('v8')).toMatch(/cannot run fast scripts/);
    expect(engineLine('v8', { unsure: undefined, counts: { v8: 12, quickjs: { 'it catches errors': 2, 'it uses eval': 1 } } })).toBe('fast scripts: 12 on V8   3 on QuickJS (it catches errors)');
    expect(engineLine('v8', { unsure: 'a script threw', counts: { v8: 1, quickjs: {} } })).toBe('fast scripts: 1 on V8   MAY DIFFER FROM QUICKJS: a script threw');
  });
});
