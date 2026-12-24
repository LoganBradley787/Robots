import { parser } from '@lezer/javascript';
import type { SyntaxNode } from '@lezer/common';

/**
 * The loop and call counter for scripts on the browser's own engine (`v8.ts` with `guard`). QuickJS stops a script
 * that runs too long by counting the bytecode it runs (its interrupt handler); V8 has nothing a page can count with,
 * so the script's own text gets a call to a counter at the top of every loop body and every function body. A call
 * that passes its budget throws, and every count after that throws again, so a script that catches the first one
 * cannot get far (and scripts that catch run on QuickJS anyway). The count is of the script's own steps, never of
 * time, so every machine stops a runaway script at the same point.
 *
 * QuickJS polls at every loop back edge, every taken branch, and every call; this counts loop passes and calls, a
 * part of those, so a script V8 stops would have been stopped by QuickJS too (near enough). The other way round is
 * possible (QuickJS stops it, V8 lets it go on), and the host says so when it happens (`unsure`).
 */

/** The counter as the host drives it: armed with a limit before each call, read after. */
export interface GuardControl {
  arm(limit: number): void;
  tripped(): boolean;
  used(): number;
}

/**
 * Run in the script's realm after the prelude and before the user's code, called with the counter's name: defines the
 * counter as a global the script cannot replace or delete, and hands the host its controls.
 */
export const GUARD_SRC = String.raw`(function (name) {
  var n = 0, limit = 0, over = false, RE = RangeError;
  function guard() {
    if (++n > limit) {
      over = true;
      throw new RE('ran too long for one tick');
    }
  }
  Object.defineProperty(globalThis, name, { value: guard, writable: false, enumerable: false, configurable: false });
  return {
    arm: function (l) { n = 0; limit = l; over = false; },
    tripped: function () { return over; },
    used: function () { return n; }
  };
})`;

/** A script with its counter calls in, and the counter's name; or why it must run on QuickJS. */
export type Guarded = { code: string; name: string } | string;

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunction', 'MethodDeclaration']);
const LOOPS = new Set(['ForStatement', 'WhileStatement', 'DoStatement']);
/** Names a script that runs on V8 here must not use: code made at run time (not counted), jobs that run after the call. */
const NAMES: Record<string, string> = {
  eval: 'it uses eval (code made while running is not counted)',
  Function: 'it uses Function (code made while running is not counted)',
  RegExp: 'it makes regular expressions from text (could run for ever on V8)',
  Promise: 'it uses promises (they run after the tick on V8)',
};

/** Properties whose values V8 and QuickJS make differently (and the counter calls would show in a stack's text). */
const PROPS: Record<string, string> = {
  stack: 'it reads an error stack (V8 writes them differently)',
  localeCompare: 'it compares text by locale (V8 and QuickJS order it differently)',
  toLocaleString: 'it prints by locale (V8 and QuickJS print differently)',
  toLocaleUpperCase: 'it changes case by locale (V8 and QuickJS may differ)',
  toLocaleLowerCase: 'it changes case by locale (V8 and QuickJS may differ)',
  Promise: NAMES.Promise ?? '',
  fromAsync: NAMES.Promise ?? '',
};

/**
 * Text the parser here and the engine may read as different code: what one takes for a comment, the other runs, so a
 * loop, a catch or an import could hide from the counter. Lines that end other than in a newline (the parser ends a
 * `//` comment only there), and the web's old `<!--` and `-->` comments (the parser does not know them). And a source
 * map's address, which developer tools fetch when they are open.
 */
const UNLIKE: readonly [RegExp, string][] = [
  [/\r(?!\n)|[\u2028\u2029]/, 'it has line ends other than newlines (the guard could misread it)'],
  [/<!--|-->/, 'it has an HTML comment mark (the guard could misread it)'],
  [/sourceMappingURL/, 'it names a source map (developer tools would fetch it)'],
];

/** The script with a counter call at the top of every loop body and function body, or why it cannot have one. */
export function guardScript(source: string): Guarded {
  for (const [mark, why] of UNLIKE) if (mark.test(source)) return why;
  const tree = parser.parse(source);
  let name = '__guard';
  for (let i = 0; source.includes(name); i++) name = `__guard${i}`;
  const call = `${name}();`;
  const edits: { at: number; text: string }[] = [];
  let why: string | undefined;
  const cursor = tree.cursor();
  do {
    const node = cursor.node;
    const type = node.type.name;
    if (node.type.isError) why ??= 'the guard could not read it';
    else if (type === 'async' || type === 'await') why ??= 'it uses async functions (they run after the tick on V8)';
    else if (type === 'CatchClause') why ??= 'it catches errors (V8 words them differently)';
    else if (type === 'DynamicImport' || type === 'ImportMeta') why ??= 'it imports code';
    else if (type === 'VariableName') {
      const n = source.slice(node.from, node.to);
      if (Object.hasOwn(NAMES, n)) why ??= NAMES[n];
    } else if (type === 'RegExp') {
      const bad = regexRisk(source.slice(node.from, node.to));
      if (bad) why ??= bad;
    } else if (type === 'MemberExpression') {
      const prop = node.lastChild;
      const p = prop ? source.slice(prop.from, prop.to) : '';
      if (Object.hasOwn(PROPS, p)) why ??= PROPS[p];
      if ((p === 'match' || p === 'matchAll' || p === 'search') && node.parent?.type.name === 'CallExpression') {
        const first = node.parent.getChild('ArgList')?.firstChild?.nextSibling;
        if (!first || first.type.name !== 'RegExp') why ??= `it calls ${p}() with text (made into a regular expression while running)`;
      }
    } else if (FUNCTIONS.has(type) || (type === 'Property' && node.getChild('ParamList'))) {
      const body = node.lastChild;
      if (!body) why ??= 'the guard could not read it';
      else if (body.type.name === 'Block') edits.push({ at: afterDirectives(body), text: call });
      else if (type === 'ArrowFunction') {
        edits.push({ at: body.from, text: `(${call.slice(0, -1)}, ` });
        edits.push({ at: body.to, text: ')' });
      } else why ??= 'the guard could not read it';
    } else if (LOOPS.has(type)) {
      const body = loopBody(node);
      if (!body) why ??= 'the guard could not read it';
      else if (body.type.name === 'Block') edits.push({ at: body.from + 1, text: call });
      else {
        edits.push({ at: body.from, text: `{${call}` });
        edits.push({ at: body.to, text: '}' });
      }
    }
  } while (cursor.next());
  if (why !== undefined) return why;
  // Later spots first, so earlier positions stay right. Text put in at one spot goes in front of what went in there
  // before, so at one spot: openings first (outer last, so it ends up in front), then closings (outer first, so it
  // ends up behind), the closings in front of the openings.
  const close = (t: string): boolean => t === ')' || t === '}';
  const order = edits
    .map((e, i) => ({ ...e, i }))
    .sort((a, b) => b.at - a.at || Number(close(a.text)) - Number(close(b.text)) || (close(a.text) ? a.i - b.i : b.i - a.i));
  let code = source;
  for (const e of order) code = code.slice(0, e.at) + e.text + code.slice(e.at);
  return { code, name };
}

/** A loop's body: its statement child (a do loop's is the one after `do`, the others' the last). */
function loopBody(loop: SyntaxNode): SyntaxNode | null {
  if (loop.type.name === 'DoStatement') return loop.firstChild?.nextSibling ?? null;
  return loop.lastChild;
}

/** Where code may go in a function body without turning a 'use strict' (or any directive) into a plain statement. */
function afterDirectives(block: SyntaxNode): number {
  let at = block.from + 1;
  for (let c = block.firstChild?.nextSibling; c && c.type.name === 'ExpressionStatement'; c = c.nextSibling) {
    const only = c.firstChild;
    if (!only || only.type.name !== 'String' || (only.nextSibling && only.nextSibling.type.name !== ';')) break;
    at = c.to;
  }
  return at;
}

/**
 * Why a regular expression could run for a very long time on V8 (whose regexes backtrack and cannot be stopped), or
 * undefined. Kept simple: a back reference, or a repeated group that itself repeats or has alternatives (`(a+)+`,
 * `(a|aa)*`), the shapes that backtrack without end.
 */
export function regexRisk(literal: string): string | undefined {
  const end = literal.lastIndexOf('/');
  const body = literal.slice(1, end);
  const stack: boolean[] = [];
  let inClass = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '\\') {
      const next = body[i + 1] ?? '';
      if (!inClass && (/[1-9]/.test(next) || next === 'k')) return 'it has a regular expression with a back reference (could run for ever on V8)';
      i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === '(') stack.push(false);
    else if (ch === ')') {
      const risky = stack.pop() ?? false;
      const q = body[i + 1];
      if (risky && (q === '*' || q === '+' || q === '{')) return 'it has a regular expression that repeats a repeating group (could run for ever on V8)';
      if (risky && stack.length > 0) stack[stack.length - 1] = true;
    } else if ((ch === '*' || ch === '+' || ch === '{' || ch === '|') && stack.length > 0) stack[stack.length - 1] = true;
  }
  return undefined;
}
