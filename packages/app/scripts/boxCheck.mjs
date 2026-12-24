// What can a robot script reach on the browser's own engine (src/app/v8Realm.ts)? Looks, and never touches: it lists
// the names a closed realm still has and where they lead, in a real headless browser with an empty temporary profile.
// The only things it reads or calls are dummies it made. It bundles just the script host into a small page and serves
// that from memory on 127.0.0.1, so it never goes near the game's dev server (which can write files).
//
// Run: node packages/app/scripts/boxCheck.mjs [browser binary] [--dump]
// The binary defaults to Playwright's headless Chromium in ~/.cache/ms-playwright (any Chromium or Firefox works).
// --dump prints everything the page saw. BOX_VERBOSE=1 shows the browser's own errors, BOX_WAIT=<ms> how long to wait
// for the page (90000). Not run in CI (it needs a browser).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'vite';
import { WALK } from './boxCheck/walk.mjs';

const args = process.argv.slice(2);
const dump = args.includes('--dump');
const binary = args.find((a) => !a.startsWith('--')) ?? playwrightShell();
if (!binary || !existsSync(binary)) {
  console.error('No browser found: give the path of a Chromium or Firefox binary.');
  process.exit(2);
}

function playwrightShell() {
  const dir = join(homedir(), '.cache/ms-playwright');
  const found = existsSync(dir) ? readdirSync(dir).filter((d) => d.startsWith('chromium_headless_shell-')).sort().at(-1) : undefined;
  return found && join(dir, found, 'chrome-headless-shell-linux64/chrome-headless-shell');
}

const built = await build({ configFile: false, logLevel: 'error', root: fileURLToPath(new URL('./boxCheck', import.meta.url)), build: { write: false, minify: false, target: 'esnext', modulePreload: false } });
const files = new Map(built.output.map((f) => [`/${f.fileName}`, f.type === 'chunk' ? f.code : f.source]));
const TYPES = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm' };

const asked = [];
let done;
const result = new Promise((resolve) => (done = resolve));
const server = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/result') {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      res.end();
      done(JSON.parse(body));
    });
    return;
  }
  const path = req.url === '/' ? '/index.html' : req.url;
  asked.push(path);
  const file = files.get(path);
  if (req.method !== 'GET' || file === undefined) return void res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.split('.').at(-1)] ?? 'application/octet-stream' }).end(file);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const profile = mkdtempSync(join(tmpdir(), 'robots-boxcheck-'));
const firefox = /firefox/.test(binary);
if (firefox) {
  // No proxy for this machine, a dead one for everything else: the browser itself calls nowhere either.
  const prefs = { 'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': 9, 'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': 9, 'network.proxy.no_proxies_on': '127.0.0.1', 'network.proxy.allow_hijacking_localhost': false, 'browser.shell.checkDefaultBrowser': false, 'datareporting.policy.dataSubmissionEnabled': false, 'app.update.enabled': false };
  writeFileSync(join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
}
// --no-sandbox: Ubuntu blocks the sandbox of a Chromium that is not installed (Playwright starts it the same way). The
// only page it opens is this check's own, and no other host resolves.
const flags = firefox
  ? ['--headless', '--no-remote', '--profile', profile, url]
  : ['--headless', '--no-sandbox', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-pipe', url];
// Its own process group, so stopping it stops all of it and nothing else. Its home is the temporary folder too.
const browser = spawn(binary, flags, { detached: true, stdio: ['ignore', 'ignore', process.env.BOX_VERBOSE ? 'inherit' : 'ignore', 'pipe', 'pipe'], cwd: profile, env: { PATH: process.env.PATH, HOME: profile, TMPDIR: '.', XDG_RUNTIME_DIR: profile } });
const timer = setTimeout(() => done(undefined), Number(process.env.BOX_WAIT ?? 90_000));
const r = await Promise.race([result, new Promise((_, reject) => browser.on('error', reject))]);
clearTimeout(timer);
const gone = new Promise((resolve) => browser.on('exit', resolve));
try {
  process.kill(-browser.pid, 'SIGKILL');
  await gone;
} catch {
  // Already gone.
}
server.close();
server.closeAllConnections();
rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

if (!r) {
  console.error(`The page never answered (BOX_VERBOSE=1 shows why). It asked for: ${asked.join(' ') || 'nothing'}`);
  process.exit(2);
}
if (dump) console.log(JSON.stringify(r, null, 1));
console.log(r.agent);
if (!r.realmsWork) {
  console.log(`Fast scripts turn themselves off in this browser: every script runs on QuickJS. ${r.failed ?? JSON.stringify(r.whyNot)}`);
  process.exit(0);
}
if (r.failed) {
  console.error(r.failed);
  process.exit(1);
}

/** What the language itself has: the same walk in an empty context of Node's V8 (it holds nothing of Node's). */
const plain = vm.runInContext(WALK, vm.createContext(vm.constants.DONT_CONTEXTIFY))([], 200000).names;
/** The robot API (sim-core's script/prelude.ts), and the names it makes inside what it hands out. */
const API = ['random', 'state', 'frame', 'dt', 'time', 'self', 'parts', 'contacts', 'inbox', 'arena', 'ground', 'send', 'mark', 'scan', 'scrap', 'build', 'heal', 'stopJob', 'tank', 'job', 'jobs', 'lost', 'own', 'spare', 'make', 'canMake', 'forget', 'module', 'param', 'set', 'drive', 'remotes', 'get', 'sleep', 'keys', 'log', 'clamp', 'lerp', 'sign', 'InternalError', '__guard'];
const INIT = ['__seed', '__params', '__inspect', '__arena', '__ground', '__lazyPoses', '__binWrites', '__plainSlice', '__sharedGetters'];
const LEFT = ['window', 'document', 'location', 'top'];
const extraNames = Object.entries(r.walk.names).filter(([n]) => !Object.hasOwn(plain, n));
const extraGlobals = JSON.parse(r.globals).filter((n) => !Object.hasOwn(plain, n) && !API.includes(n) && !INIT.includes(n));

const bad = [];
const check = (what, ok, saw) => {
  console.log(`${ok ? 'ok  ' : 'GAP '} ${what}${ok && saw === undefined ? '' : `: ${typeof saw === 'string' ? saw : JSON.stringify(saw)}`}`);
  if (!ok) bad.push(what);
};
check('the walk saw everything', r.walk.full, `${r.walk.objects} objects`);
check('nothing it saw is the page\'s', r.walk.reachedPage.length === 0, r.walk.reachedPage.slice(0, 20));
check('global names that are not the language or the robot API are the known leftovers', extraGlobals.every((n) => [...LEFT, 'ran', 'tick'].includes(n)), extraGlobals.join(' '));
check('leftovers lead nowhere', r.left.window !== '[object Window]' && ['top', 'parent', 'opener', 'frameElement'].every((k) => r.left[k] === 'null' || r.left[k] === 'undefined'), r.left);
check('the window\'s prototypes are bare', r.windowChain.flat().length === 0, r.windowChain);
check('the document is bare', r.documentChain.flat().every((n) => n === 'location'), r.documentChain);
console.log(`     location keeps: ${JSON.stringify(r.locationChain)}`);
check('location reads nothing of the page', !Object.values(r.locationReads).some((v) => /PAGE|127\.0\.0\.1/.test(v)), r.locationReads);
console.log(`     names not in plain V8: ${extraNames.filter(([n, p]) => !API.includes(n) && !INIT.includes(n) && !/^global\.(self|parts)\b/.test(p)).map(([, p]) => p).join('  ')}`);
check('typeof, asked by a plain robot script, finds none of the page\'s names', Array.isArray(r.typeofFound) && r.typeofFound.length === 0, r.typeofFound);
check('no way to make code from text', r.code.evalIs === 'undefined' && Object.entries(r.code).every(([k, v]) => k === 'evalIs' || v !== 'made code'), r.code);
check('import() asks the server for nothing', !asked.includes('/dummy-module.js') && r.importEnd !== 'loaded', `${r.importThrew ?? r.importEnd}, its error ${r.importErrorOfPage.some(Boolean) ? 'IS THE PAGE\'S' : 'is not the page\'s'}`);
check('import()\'s error is not the page\'s', !r.importErrorOfPage.some(Boolean));
console.log(`     promise jobs run in a removed frame: ${r.jobsRun}`);
check('nothing the host hands over is the page\'s', !r.handed.some((h) => /PAGE/.test(h)), r.handed);
check('no caller or caller\'s argument is the page\'s', r.callersLooked > 0 && r.callersOfPage.length === 0, `${r.callersLooked} looked at ${r.callersOfPage.join(', ')}`);
check('a second script sees nothing of the first', r.secondScriptSees === 'undefined undefined undefined', r.secondScriptSees);
check('nor does the page', r.pageSees === 'undefined undefined undefined', r.pageSees);
check('the script\'s code runs last, after the strip, with the frame gone', r.order.indexOf('user.js (frame gone)') === r.order.length - 1 && r.order.at(-2) === 'close', r.order);
check('it ran once', r.firstTick.ok && r.firstTick.logs[0] === '1', r.firstTick.logs);
check('while (true) stops at its budget', r.runaway === 'budget', r.runaway);
check('the dummies are as they were', r.dummies === 'dummy dummy 1', r.dummies);
check('no frame is left in the page', r.frames === 0, String(r.frames));
console.log(`     the page asked its server for: ${asked.join(' ')}`);
console.log(bad.length === 0 ? '\nOK: no way out found.' : `\n${bad.length} GAP(S).`);
process.exit(bad.length === 0 ? 0 : 1);
