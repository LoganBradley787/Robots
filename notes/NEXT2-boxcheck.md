# Next build: boxcheck (can a fast script reach anything outside the game?)

Branch `next2/boxcheck`, from `next/all`. Not merged, not pushed. The default is still QuickJS.

## Verdict
- For reach, the thing you asked about: **ready to be the default**, with the fixes on this branch. After them I found no way for a robot script to reach the page, saved data, the network or files.
- Without them, no: there was one real gap (below). Do not flip the default on `next/all` before merging this.
- Two things outside this check to know first are under "Before you flip it".

## How it was checked
- `packages/app/scripts/boxCheck.mjs` bundles only the script host into a small page, serves it from memory on 127.0.0.1, opens it in a headless browser with an empty temporary profile, prints text, and deletes the profile.
- It looks and does not touch: it lists names and follows properties, prototypes, constructors and accessors. The only things it reads, calls or loads are dummies made for it (a localStorage key, a page variable, `/dummy-module.js`, host functions that throw a dummy error), plus the address of the script's own removed frame.
- Run it: `node packages/app/scripts/boxCheck.mjs [browser binary]`. No argument means Playwright's headless Chromium in `~/.cache/ms-playwright`. Not in CI, it needs a browser. It starts Chromium with `--no-sandbox` (Ubuntu refuses the sandbox for a browser that is not installed), which is fine for a page that is only ours.
- In the normal tests: `packages/cli/test/v8Reach.test.ts` (names, and whose errors a script gets) and new cases in `packages/sim-core/test/guard.test.ts`.

| browser (all headless, Linux) | result |
|---|---|
| Chromium 156, headless shell | no way out found |
| Chromium 156, full build | no way out found |
| Firefox 161 | no way out found |
| Safari, your own Chrome with its extensions | not checked |

## What a script can still see
- The language (Math, Array, Map, ...) and the robot API. The walk followed about 725 objects and none belongs to the page.
- `window`: its own bare global. `top`: null. `document`: an empty shell with only `location`. No `parent`, `frames`, `opener`. `self` is the robot's own.
- `location`: reads `about:blank` (blank text in Firefox), not the game's address. Its `assign`, `replace` and `reload` cannot be deleted. By the HTML standard they do nothing in a removed frame; I did not call them.
- Some number constants (`ELEMENT_NODE`, ...).
- The text of an error's stack, which can hold the address of the game's own files. Text only, and it has nowhere to send it.
- `import()` goes to QuickJS. Run in the closed frame anyway, it was refused and the server saw no request.
- Making code from text (`Function`, and the generator and async kinds, by every constructor) is blocked. `eval` is gone.
- Two scripts on one page cannot see each other's globals or changes to `Object.prototype`.
- Order: our setup, the strip, the frame's removal, then the script's code, once.

## Gaps found, all fixed here
1. **Errors from the host's functions were the page's own objects** (`v8.ts`). If `scan`, `send`, a repair call or a `Math` function threw inside the host, the script got an error object made by the page. Any page object is a way out: its constructor's constructor is the page's own `Function`, which makes code that runs in the page. It could happen for real when a script is nearly out of stack as it calls one (reasoned, not tried; the check uses host functions that throw a dummy). Now every such error is made again inside the script's realm. I stopped at seeing whose object it was.
2. **A script could catch those errors although "catch" goes to QuickJS** (`guard.ts`). The guard reads the text, and some text reads differently to it than to the engine: odd line ends (`\r`, U+2028), old HTML comments (`<!--`), a regular expression the comment remover mistook for a comment. A `catch`, a loop or an `import()` could hide there, uncounted. Those texts now go to QuickJS, and `catch` is also looked for in the parsed code.
3. **Promises were reachable as `globalThis.Promise` or `Array.fromAsync`** (`guard.ts`, `v8Realm.ts`). They hand over errors without a `catch`, and their jobs do run in a removed frame, after the tick. Both are now removed, and async functions already went to QuickJS.
4. **A source map comment** (`sourceMappingURL`) in a script would make developer tools, when open, fetch that address (known browser behavior, not tried). Such a script goes to QuickJS.
5. Small: a script that threw a strange object (a proxy) could make the host itself throw. Now it is an ordinary script error.
- New safety net: at page load the game looks at an empty closed realm, and if it holds any name we do not expect (another browser, an extension that adds things to every frame), fast scripts turn off and QuickJS runs everything.

Gaps 1 and 2 together were the real hole. The wall is the realm (1 and 3); the guard's text reading (2) is a second layer and should not be trusted alone.

## Cost and hashes
- No hash changed. The full suite passes with the fixes: sim-core 1589, app 451, cli 278 tests (golden, hashes, determinism and script engine among them), and `pnpm -r typecheck` is clean.
- Of the 538 scripts in `blueprints/`, `behaviors/` and `worlds/`, none changed engine.
- Speed: 100 hovering drones on guarded V8, three runs each, taking turns: scripts 3.58 to 3.81 ms a tick before, 3.48 to 3.67 after, same hash.

## Before you flip it
- **Firefox does run fast scripts.** `NEXT-scriptspeed.md` guessed it would fall back to QuickJS; it does not. The wall holds there, but nobody has checked that Firefox's engine gives the same world hashes, and the host was built to match V8. I would keep the default to Chromium browsers until the golden scenes match in Firefox.
- No memory limit: a bad script can still use up the tab's memory or, with one huge built-in call, hang it. It hurts only that tab, and QuickJS does not have this problem.
- A wall like this is as good as the browser's own bugs. QuickJS in WASM is still the stronger box, and `?scripts=quickjs` stays there.

## The CLI
- Not part of this decision. `node:vm` gives a script no `process`, `require` or `fetch` by name (tested), and gap 1 is fixed there too, but Node's docs say it is not a security boundary. For a blueprint from someone you do not trust, use `--engine quickjs`.

## Not checked
- Safari, your real Chrome, and extensions.
- Setting `location` or calling its functions (that would be navigating), and running out of stack for real.
- Browser bugs. This shows there is no door left open, not that the wall cannot be broken.
