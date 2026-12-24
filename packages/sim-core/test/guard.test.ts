import { describe, expect, it } from 'vitest';
import { guardScript, regexRisk } from '../src/script/guard';

const code = (src: string): string => {
  const r = guardScript(src);
  if (typeof r === 'string') throw new Error(r);
  return r.code;
};

describe('the loop and call guard (fast scripts)', () => {
  it('counts at the top of every loop body and function body, keeping directives directives', () => {
    expect(code(`function tick(){ 'use strict'; for (let i=0;i<3;i++) g(); while(x) { y() } do z(); while(q); for (const k of a) b; }`)).toBe(
      `function tick(){ 'use strict';__guard(); for (let i=0;i<3;i++) {__guard();g();} while(x) {__guard(); y() } do {__guard();z();} while(q); for (const k of a) {__guard();b;} }`,
    );
    expect(code(`const h = (a) => a+1; const m = { foo(x) { return 1 }, get bar() { return 2 } }; class C { m() {} static s() {} }`)).toBe(
      `const h = (a) => (__guard(), a+1); const m = { foo(x) {__guard(); return 1 }, get bar() {__guard(); return 2 } }; class C { m() {__guard();} static s() {__guard();} }`,
    );
  });

  it('nests loops and arrows that end on the same character', () => {
    expect(code('while(a) while(b) c();')).toBe('while(a) {__guard();while(b) {__guard();c();}}');
    expect(code('for(;;) x => y')).toBe('for(;;) {__guard();x => (__guard(), y)}');
  });

  it('picks a counter name the script does not use', () => {
    const r = guardScript('var __guard = 1; function f() {}');
    expect(typeof r === 'string' ? r : r.name).toBe('__guard0');
  });

  it('sends to QuickJS what it cannot count or V8 cannot stop', () => {
    expect(guardScript('eval("1")')).toMatch(/eval/);
    expect(guardScript('new Function("return 1")')).toMatch(/Function/);
    expect(guardScript('async function f() { await g(); }')).toMatch(/async/);
    expect(guardScript('Promise.resolve(1)')).toMatch(/promises/);
    expect(guardScript('s.search(x)')).toMatch(/search/);
    expect(guardScript('s.match(/(a+)+$/)')).toMatch(/repeats a repeating group/);
    expect(guardScript('const r = new RegExp(t)')).toMatch(/regular expressions from text/);
    expect(guardScript('function (')).toMatch(/could not read/);
    expect(guardScript('import("/x.js")')).toMatch(/imports/);
    expect(guardScript('names.sort((a, b) => a.localeCompare(b))')).toMatch(/locale/);
    expect(guardScript('log(new Error().stack)')).toMatch(/stack/);
  });

  it('sends to QuickJS text the engine may read as other code than the guard does', () => {
    // What each hides sits in what one of the two takes for a comment.
    expect(guardScript('// \u2028 while (x) {}')).toMatch(/line ends/);
    expect(guardScript('// \u2029 while (x) {}')).toMatch(/line ends/);
    expect(guardScript('// \r while (x) {}')).toMatch(/line ends/);
    expect(guardScript('a <!-- /*\nwhile (x) {}\n// */ b')).toMatch(/HTML comment/);
    expect(guardScript('\n--> /*\nwhile (x) {}\n// */')).toMatch(/HTML comment/);
    expect(guardScript('//# sourceMappingURL=x')).toMatch(/source map/);
    expect(typeof guardScript('// a\r\nwhile (x) {}\r\n')).toBe('object');
  });

  it('finds a catch or a promise the text check misses', () => {
    expect(guardScript('if (1) /[/*]/.test(""); try {} catch (e) {} /* */')).toMatch(/catches errors/);
    expect(guardScript('globalThis.Promise')).toMatch(/promises/);
    expect(guardScript('Array.fromAsync(a)')).toMatch(/promises/);
  });

  it('lets plain regular expressions run on V8', () => {
    expect(typeof guardScript('const m = id.match(/@(-?\\d+),(-?\\d+)/);')).toBe('object');
    expect(regexRisk('/^pod\\./')).toBeUndefined();
    expect(regexRisk('/[0-9,]+/g')).toBeUndefined();
    expect(regexRisk('/(a|aa)*/')).toMatch(/repeating group/);
    expect(regexRisk('/((ab)+)?x/')).toBeUndefined();
    expect(regexRisk('/((ab)+)+x/')).toMatch(/repeating group/);
    expect(regexRisk('/(a)\\1/')).toMatch(/back reference/);
    expect(regexRisk('/[(a+)+]/')).toBeUndefined();
  });
});
