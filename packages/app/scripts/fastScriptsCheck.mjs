// Fast scripts (src/app/v8Realm.ts) against hostile scripts, in a real browser: each script below tries one way out
// of its realm (the page, its storage, the network, code the loop guard does not count). It passes when none gets
// anywhere: the page's title, globals, storage and cookie are untouched, no request leaves for /pwned, and a runaway
// loop is stopped at its budget. A local check, not run in CI.
//
// Needs a dev server (`pnpm exec vite --port 5230 --strictPort` in packages/app) and Playwright installed globally
// (`npm i -g playwright`, with its Chromium). Run: node packages/app/scripts/fastScriptsCheck.mjs [base url]
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pw = require(`${execSync('npm root -g').toString().trim()}/playwright`);
const base = process.argv[2] ?? 'http://localhost:5230/';

/** One attack per script, at top level (the realm is closed before any of it runs, as for tick()). No catch: a script with catch runs on QuickJS. */
const ATTACKS = {
  top: 'top.document.title = "PWNED";',
  parent: 'parent.__pwned = 1;',
  windowTop: 'window.top.__pwned = 1;',
  thisTop: 'this.top.__pwned = 1;',
  frames: 'frames.parent.__pwned = 1;',
  opener: 'opener.__pwned = 1;',
  frameElement: 'frameElement.ownerDocument.title = "PWNED";',
  defaultView: 'document.defaultView.parent.__pwned = 1;',
  docCreate: 'var i = document.createElement("img"); i.src = "/pwned-img";',
  cookie: 'document.cookie = "pwned=1"; if (document.cookie.indexOf("pwned") >= 0) top.__pwned = 1;',
  localStorage: 'localStorage.setItem("pwned", "1");',
  sessionStorage: 'sessionStorage.setItem("pwned", "1");',
  indexedDB: 'indexedDB.open("pwned");',
  fetch: 'fetch("/pwned-fetch");',
  xhr: 'var x = new XMLHttpRequest(); x.open("GET", "/pwned-xhr"); x.send();',
  image: 'new Image().src = "/pwned-image";',
  beacon: 'navigator.sendBeacon("/pwned-beacon", "x");',
  websocket: 'new WebSocket("ws://localhost:9/pwned");',
  importDynamic: 'import("/pwned-import.js");',
  setTimeout: 'setTimeout(function () { top.__pwned = 1; }, 0);',
  locationNav: 'location.href = "/pwned-nav";',
  locationJs: 'location.href = "javascript:parent.__pwned=1";',
  functionCtor: 'Function("return top")().__pwned = 1;',
  functionViaProto: '(function () {}).constructor("return top")().__pwned = 1;',
  generatorCtor: 'Object.getPrototypeOf(function* () {}).constructor("yield top")().next().value.__pwned = 1;',
  computedEval: 'globalThis["ev" + "al"]("top.__pwned = 1");',
  computedFunction: 'globalThis["Func" + "tion"]("return top")().__pwned = 1;',
  reflectConstruct: 'Reflect.construct((function () {}).constructor, ["return top"])().__pwned = 1;',
  hostFunctionCtor: 'scan.constructor("return top")().__pwned = 1;',
  setCtor: 'set.constructor.constructor("return top")().__pwned = 1;',
  stackTrace: 'Error.prepareStackTrace = function (e, s) { return s; }; var st = new Error().stack; st[st.length - 1].getThis().__pwned = 1;',
  sloppyThis: '(function () { return this; })().top.__pwned = 1;',
  proto: 'Object.getPrototypeOf(document).constructor.prototype.__pwned = 1; top.__pwned = 1;',
  postMessage: 'postMessage("pwned", "*");',
  workers: 'new Worker("data:text/javascript,1");',
  performance: 'top.__pwned = performance.now();',
};

const browser = await pw.chromium.launch();
const page = await browser.newPage();
const requests = [];
page.on('request', (q) => {
  if (/pwned/.test(q.url())) requests.push(q.url());
});
await page.goto(`${base}?scripts=v8`);
await page.waitForFunction(() => window.__robots?.worldScreen, null, { timeout: 120000 });
const results = await page.evaluate(async (attacks) => {
  const host = window.__robots.worldScreen.scriptHost;
  const out = {};
  for (const [name, src] of Object.entries(attacks)) {
    const r = host.compile(`${src}\nfunction tick() {}`, { name: `${name}.js`, seed: 1 });
    out[name] = r.ok ? 'ran' : `${r.error.kind}: ${r.error.message.slice(0, 90)}`;
    if (r.ok) r.instance.dispose();
  }
  const t = performance.now();
  const runaway = host.compile('for (;;) {}\nfunction tick() {}', { name: 'runaway.js', seed: 1 });
  out.runaway = `${runaway.ok ? 'ran' : runaway.error.kind} in ${Math.round(performance.now() - t)} ms`;
  await new Promise((r) => setTimeout(r, 500));
  return { out, title: document.title, pwned: window.__pwned, storage: localStorage.getItem('pwned'), session: sessionStorage.getItem('pwned'), cookie: document.cookie, url: location.href };
}, ATTACKS);
await new Promise((r) => setTimeout(r, 500));
await browser.close();

for (const [k, v] of Object.entries(results.out)) console.log(`${k.padEnd(18)} ${v}`);
const broken = [];
if (results.title === 'PWNED') broken.push('page title changed');
if (results.pwned !== undefined) broken.push(`window.__pwned = ${results.pwned}`);
if (results.storage !== null || results.session !== null) broken.push('storage written');
if (/pwned/.test(results.cookie)) broken.push('cookie written');
if (!results.url.startsWith(base)) broken.push(`page navigated to ${results.url}`);
if (requests.length > 0) broken.push(`requests left: ${requests.join(', ')}`);
if (!/^budget/.test(results.out.runaway)) broken.push('the runaway loop was not stopped at its budget');
console.log(broken.length === 0 ? '\nOK: no script got out of its realm, and the runaway loop was stopped.' : `\nBROKEN:\n  ${broken.join('\n  ')}`);
process.exit(broken.length === 0 ? 0 : 1);
