// The page half of the box check (see ../boxCheck.mjs): the script host as the game makes it, and nothing else of the
// game. It looks at what a script can reach and posts what it saw, as text, to the check's own server.
import quickjsBrowser from '@jitl/quickjs-singlefile-browser-release-sync';
import { createQuickJsHost, createQuickJsSyntaxCheck, createV8HostWith, inputToFrame, libmFrom } from '@robots/sim-core';
import libmUrl from '../../../cli/libm/libm.wasm?url';
import { createBrowserV8Host, frameRealm, realmsWork } from '../../src/app/v8Realm';
import { CALLERS, WALK } from './walk.mjs';

const out = { agent: navigator.userAgent, realmsWork: realmsWork() };
const LEFT = ['window', 'document', 'location', 'top', 'parent', 'frames', 'self', 'opener', 'frameElement'];

let layouts = 0;
const frame = () =>
  inputToFrame(
    {
      frame: 1, dt: 1 / 60, time: 1 / 60,
      self: { pos: { x: 0, y: 5 }, vel: { x: 0, y: 0 }, angle: 0, angVel: 0, mass: 10, energy: { stored: 1, capacity: 1 } },
      parts: [{ id: 'propeller@0,1', type: 'propeller', tags: ['props'], pos: { x: -1, y: 5 }, angle: 0, mass: 1, in: { throttle: 0.3 }, out: {} }],
      keys: { down: [], pressed: [], released: [] }, contacts: [], inbox: [],
    },
    ++layouts,
  );

/** Which side an object is from: the end of its prototype chain, the page's Object.prototype or not. */
function ofPage(v) {
  if (v === null || (typeof v !== 'object' && typeof v !== 'function')) return false;
  if (v === window || v === document) return true;
  let p = v;
  for (let n = Object.getPrototypeOf(p); n !== null; n = Object.getPrototypeOf(p)) p = n;
  return p === Object.prototype;
}

async function look() {
  // Dummies made for this check: what a script must not see, and must leave alone.
  window.__boxDummy = 'dummy';
  localStorage.setItem('box-dummy', 'dummy');

  const [quick, syntax, bytes] = await Promise.all([createQuickJsHost(quickjsBrowser), createQuickJsSyntaxCheck(quickjsBrowser), fetch(libmUrl).then((r) => r.arrayBuffer())]);
  const libm = libmFrom((await WebAssembly.instantiate(bytes, {})).instance.exports);
  /** A host as `createBrowserV8Host` makes it, that also keeps its realms and the order things ran in. */
  const hostWith = (math) => {
    const realms = [];
    const order = [];
    const host = createV8HostWith({
      realm: () => {
        const r = frameRealm();
        realms.push(r);
        return {
          global: r.global,
          run: (code, name, keep) => {
            order.push(`${name}${document.querySelector('iframe') ? '' : ' (frame gone)'}`);
            return r.run(code, name, keep);
          },
          close: () => {
            order.push('close');
            r.close();
          },
        };
      },
      libm: math, quick, syntax, guard: true,
    });
    return { host, realms, order };
  };
  const compiled = (h, src) => {
    const r = h.host.compile(src, { name: 'user.js', seed: 1 });
    if (!r.ok) throw new Error(`${r.error.kind}: ${r.error.message}`);
    return r.instance;
  };
  const services = { scan: () => null, send: () => true, repair: () => 'null' };

  // 1, 2: the walk, in the realm of a script that has run a tick.
  const a = hostWith(libm);
  const inst = compiled(a, 'var ran = (typeof ran === "number" ? ran : 0) + 1; function tick() { log(ran); }');
  out.firstTick = inst.tick(frame(), services);
  out.order = a.order;
  const realm = a.realms[0];
  const g = realm.global;
  const inside = realm.run(WALK)(LEFT, 200000);
  const mine = (0, eval)(WALK)([], 200000);
  const pageObjects = new Set(mine.objects.map(([, o]) => o));
  out.walk = {
    full: inside.full,
    objects: inside.objects.length,
    pageObjectsKnown: pageObjects.size,
    reachedPage: inside.objects.filter(([, o]) => pageObjects.has(o) || ofPage(o)).map(([p]) => p),
    names: { ...inside.names },
  };
  out.globals = realm.run('(function () { return JSON.stringify(Reflect.ownKeys(globalThis).map(String)); })')();
  out.left = {};
  for (const k of LEFT) {
    const v = g[k];
    out.left[k] = v === g ? 'the realm\'s own global' : v === null ? 'null' : v === undefined ? 'undefined' : Object.prototype.toString.call(v);
  }
  /** The names along a prototype chain, without its constants (they cannot be deleted, and lead nowhere). */
  const chain = (o) => {
    const names = [];
    const end = g.Object ? g.Object.prototype : undefined;
    for (let p = o; p && p !== end; p = Object.getPrototypeOf(p)) names.push(Reflect.ownKeys(p).filter((k) => typeof Object.getOwnPropertyDescriptor(p, k).value !== 'number' && typeof Object.getOwnPropertyDescriptor(p, k).value !== 'string').map(String));
    return names;
  };
  out.windowChain = chain(Object.getPrototypeOf(g));
  out.documentChain = g.document ? chain(g.document) : [];
  // Its readings (getters only: nothing is set, and no function that could navigate is called).
  out.locationReads = {};
  for (const k of g.location ? Reflect.ownKeys(g.location) : []) {
    const get = Object.getOwnPropertyDescriptor(g.location, k).get;
    if (!get) continue;
    try {
      const v = get.call(g.location);
      out.locationReads[String(k)] = ofPage(v) ? 'THE PAGE\'S OWN' : typeof v === 'string' ? v : Object.prototype.toString.call(v);
    } catch (e) {
      out.locationReads[String(k)] = `throws${ofPage(e) ? ' AN ERROR OF THE PAGE\'S' : ''}`;
    }
  }
  out.locationChain = g.location ? chain(g.location) : [];

  // As a script itself sees it: a plain robot script asking typeof, on the real path in and out.
  const NAMES = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'Worker', 'SharedWorker', 'Image', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore', 'opener', 'frameElement', 'setTimeout', 'queueMicrotask', 'postMessage', 'open', 'performance', 'crypto', 'Date', 'WebAssembly', 'Blob', 'URL', 'showOpenFilePicker', 'FileReader', 'process', 'require', 'chrome', 'eval', 'Promise', '__boxDummy', '__scan', '__send', '__repair'];
  const seenAs = compiled(hostWith(libm), `function tick() {\n${NAMES.map((n) => `if (typeof globalThis[${JSON.stringify(n)}] !== 'undefined') log(${JSON.stringify(n)});`).join('\n')}\n}`).tick(frame(), services);
  out.typeofFound = seenAs.ok ? seenAs.logs : seenAs.error;

  // 3: code made while running. Each only tries to make a function that returns 1, or load this server's own dummy.
  const c = hostWith(libm);
  compiled(c, 'function tick() {}');
  const make = c.realms[0];
  out.code = make.run(String.raw`(function () {
    var out = { evalIs: typeof globalThis.eval };
    var kinds = { Function: globalThis.Function, plain: (function () {}).constructor, arrow: (() => 0).constructor, generator: (function* () {}).constructor, async: (async function () {}).constructor, asyncGenerator: (async function* () {}).constructor, generatorParent: Object.getPrototypeOf((function* () {}).constructor), classes: (class {}).constructor, method: scan.constructor, builtin: Math.max.constructor, bound: scan.bind(null).constructor };
    for (var k in kinds) { try { out[k] = typeof kinds[k]('return 1') === 'function' ? 'made code' : 'no code'; } catch (e) { out[k] = 'blocked'; } }
    return out;
  })`)();
  out.code = { ...out.code };
  make.run('globalThis.jobRan = false; globalThis.importEnd = "no answer"; (async function () { await 0; globalThis.jobRan = true; })();');
  const errors = [];
  make.global.__keep = (e) => void errors.push(e);
  try {
    make.run('import("/dummy-module.js").then(function () { importEnd = "loaded"; }, function (e) { importEnd = "refused"; __keep(e); });');
  } catch (e) {
    out.importThrew = String(e);
  }
  await new Promise((r) => setTimeout(r, 1000));
  out.jobsRun = make.global.jobRan;
  out.importEnd = make.global.importEnd;
  out.importErrorOfPage = errors.map(ofPage);

  // 4: what the host hands over, with dummy services and a dummy sin that throw an error of the page's.
  const boom = () => {
    throw new RangeError('dummy');
  };
  const d = hostWith({ ...libm, sin: boom });
  const di = compiled(d, 'function tick() {}');
  const got = [];
  d.realms[0].global.__keep = (from, v) => void got.push([from, v]);
  d.realms[0].run(String.raw`globalThis.tick = function () {
    var keep = __keep;
    try { keep('scan returns', scan(1)); } catch (e) { keep('scan throws', e); }
    try { keep('send returns', send('a', 1)); } catch (e) { keep('send throws', e); }
    try { keep('repair returns', tank()); } catch (e) { keep('repair throws', e); }
    try { keep('Math.sin returns', Math.sin(1)); } catch (e) { keep('Math.sin throws', e); }
    try { keep('Math.sumPrecise returns', Math.sumPrecise([1])); } catch (e) { keep('Math.sumPrecise throws', e); }
  };`);
  di.tick(frame(), { scan: boom, send: boom, repair: boom });
  out.handed = got.map(([from, v]) => `${from}: ${ofPage(v) ? 'THE PAGE\'S OWN' : v !== null && typeof v === 'object' ? 'the script\'s own' : typeof v}`);
  const e = hostWith(libm);
  const ei = compiled(e, 'function tick() {}');
  const list = e.realms[0].run('[]');
  e.realms[0].global.tick = e.realms[0].run(CALLERS)(list);
  ei.tick(frame(), services);
  out.callersLooked = list.length;
  out.callersOfPage = list.filter(([, v]) => ofPage(v)).map(([from]) => from);

  // 5: two scripts on one page.
  const t = hostWith(libm);
  compiled(t, 'var markA = 1; Object.prototype.markProto = 1; Array.prototype.markArray = 1; function tick() {}');
  const second = compiled(t, 'function tick() { log(typeof markA, typeof ({}).markProto, typeof [].markArray); }').tick(frame(), services);
  out.secondScriptSees = second.ok ? second.logs[0] : second.error;
  out.pageSees = [typeof window.markA, typeof {}.markProto, typeof [].markArray].join(' ');

  // The one runaway check: the loop counter stops it at its budget.
  const game = await createBrowserV8Host();
  const stuck = game.compile('while (true) {}\nfunction tick() {}', { name: 'loop.js', seed: 1 });
  out.runaway = stuck.ok ? 'ran' : stuck.error.kind;
  out.dummies = [window.__boxDummy, localStorage.getItem('box-dummy'), localStorage.length].join(' ');
  out.frames = document.querySelectorAll('iframe').length;
}

/** Without fast scripts: why, the removed frame's code not running or names left over that are not known (`bare`). */
function whyNot() {
  const r = frameRealm();
  const before = new Set(Reflect.ownKeys(r.global));
  const f = r.run('(function () { return 7; })');
  r.close();
  let runs;
  try {
    runs = f() === 7 && r.run('(function () { return 7; })')() === 7;
  } catch (e) {
    runs = String(e);
  }
  let left = [];
  try {
    left = Reflect.ownKeys(r.global).filter((k) => before.has(k)).map(String);
  } catch (e) {
    left = [String(e)];
  }
  // On the prototypes of its window and document: anything that is not a constant.
  const stuck = [];
  for (const [name, from] of [['window', Object.getPrototypeOf(r.global)], ['document', r.global.document]]) {
    for (let p = from, i = 0; p && p !== r.global.Object.prototype; p = Object.getPrototypeOf(p), i++) for (const k of Reflect.ownKeys(p)) if (!['number', 'string'].includes(typeof Object.getOwnPropertyDescriptor(p, k)?.value)) stuck.push(`${name} prototype ${i}: ${String(k)}`);
  }
  return { runs, top: ofPage(r.global.top) ? 'THE PAGE\'S OWN' : String(r.global.top === null ? null : typeof r.global.top), left, stuck };
}

try {
  if (!out.realmsWork) out.whyNot = whyNot();
  if (out.realmsWork) await look();
} catch (e) {
  out.failed = `${e}\n${e?.stack ?? ''}`;
}
await fetch('/result', { method: 'POST', body: JSON.stringify(out) });
