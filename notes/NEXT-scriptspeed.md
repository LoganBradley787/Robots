# Next build: scriptspeed (fast scripts in the browser)

**2026-12-24: Fast scripts are the default on Chromium browsers** (Logan), after the reach check in `NEXT2-boxcheck.md`. QuickJS elsewhere, or with the menu switch or `?scripts=quickjs`. Lines below that say QuickJS is the default are from before.

Branch `next/scriptspeed`, from `main` at `88405283`. Not merged, not pushed.

## How it works
- The browser can now run robot scripts on its own JavaScript engine (V8 in Chrome) instead of QuickJS. Turn it on with Sandbox > "Fast scripts: the browser's own engine" (asks, then reloads the page), or `?scripts=v8` in the address. QuickJS stays the default and `?scripts=quickjs` forces it.
- It is the same V8 host the CLI already uses for duels (QuickJS's libm and sort handed to V8, so the bits match). That host moved from `cli/src/v8Host.ts` into `sim-core/src/script/v8.ts`; the CLI and the browser each hand it a "realm" (a fresh global object): `node:vm` on Node, a hidden frame in the browser.
- Each script gets its own frame. Before any of the script's own code runs, the frame is stripped to the plain language globals (no fetch, storage, timers, DOM), `eval` and the `Function` constructors are cut off, and the frame is taken out of the page. A removed frame has no parent or top, no storage, an empty cookie, and the browser starts no loads for it, but its code keeps running.
- Runaway scripts: V8 cannot be interrupted from the page, so the script's text gets a counter call at the top of every loop body and every function body (`sim-core/src/script/guard.ts`, using the Lezer JS parser CodeMirror already ships). A call past its budget stops with QuickJS's own budget error. It counts steps, never time, so every machine stops it at the same point.
- Scripts the guard cannot vouch for quietly run on QuickJS instead (per script, the rest stay fast): ones that catch errors, use `eval`/`Function`/promises/async/`import`, build a regular expression from text or use one that repeats a repeating group (V8 regexes cannot be stopped), or read error stacks or locale text.
- The debug overlay's perf readout has a new line: which engine, how many scripts on V8 and on QuickJS (and the top reason), and "MAY DIFFER FROM QUICKJS: why" once something happened that V8 may not have decided as QuickJS would.

## Design choices and what I rejected
- Chosen: one detached same-origin frame per script. Synchronous calls (the sim stays a plain loop), real global-script semantics (the prelude talks to the script through `globalThis`, exactly as on QuickJS and `node:vm`), and the CLI's proven V8 parity code runs unchanged.
- Rejected: a Web Worker (async: the tick loop would have to wait on it, the research doc's reason). A sandboxed cross-origin frame (same problem: only postMessage). One shared realm with `with`/Proxy scopes or SES (scripts and prelude would change meaning: a script's top-level `var`s stop being globals, strict mode breaks sloppy scripts, and every global read goes through a slow scope). A frame left in the page (its `top` cannot be deleted and leads straight to the page).
- Rejected: routing every script with a regular expression to QuickJS. The titans' repair scripts use `id.match(/@(-?\d+),(-?\d+)/)`, so that would have kept the heaviest scripts slow. Instead only risky shapes (nested repeats, back references, text made into a regex) go to QuickJS.
- The guard counts loop passes and calls, a subset of QuickJS's poll points (QuickJS also counts taken branches). Measured on the titans' busiest repair call: QuickJS 40 units, the guard 12. So V8 never stops a script QuickJS would let run; the other way round is flagged (a call past 1/8 of its budget marks the run "may differ").
- Default stays QuickJS. I think Fast scripts should become the default once you have played with it, but the security story is new (one evening's work plus a hostile-script check), so it is your call.
- `pnpm sim bench` got `--engine v8`, and `bench`, `duel`, `hashes` got `--guard` (the browser's guarded host on Node), to measure and to check parity without a browser.

## What works
- Same results: every golden scene (31) ends in its recorded hash on the guarded V8 host (`cli/test/v8Guard.test.ts`). In headless Chromium, QuickJS and Fast scripts gave the same world hash for 100 hovering drones, a 30 s titan duel and 30 s of 3 titans; the duel's hash at 30 s (`6d87848e`) is also the CLI's, on QuickJS and on guarded V8.
- Speed: scripts are 3 to 5 times cheaper in the browser (numbers below). 100 hovering drones go from 11.4 to 5.6 ms a tick, 3 titans from 24.7 to 15.1.
- Safety: `packages/app/scripts/fastScriptsCheck.mjs` runs 36 hostile scripts in a real browser (top, parent, opener, document, cookie, storage, IndexedDB, fetch, XHR, images, beacons, WebSocket, dynamic import, timers, navigation, `javascript:` URLs, Function/eval by name and by `.constructor`, generator constructors, Reflect.construct, V8's stack trace hook, sloppy `this`, workers, `performance`). None got out; nothing reached the network; a top-level endless loop stopped at its budget in 22 ms.
- Runaway loops, doubling recursion, endless top-level code, and a `finally` that swallows the stop all end in a budget error (tests).
- A browser where removed frames stop running code (Firefox may be one) should fall back to QuickJS on its own (a probe at page load), and the readout says so. Untested: no such browser here.
- Every existing hash is unchanged; the CLI's V8 host behaves as before (its 19 tests pass, same duel hashes).

## What is weak or broken
- No memory limit on V8: QuickJS stops a script at 16 MB, V8 does not. A script that keeps growing an array every tick grows the tab until Chrome kills it ("Aw, snap"), where QuickJS would have stopped only that script. Single huge allocations throw as usual. I found no deterministic way to cap a realm's memory from a page.
- Only checked in headless Chromium (Playwright's build). Not in Firefox or Safari (not installed here), not in your real Chrome, and not with real rendering (headless draws in software, so frame rates mean nothing; I timed `world.step()` directly).
- The guard shows in `fn.toString()` (a script printing its own functions sees counter calls). A script that throws on V8 is marked "may differ" even when QuickJS would throw at the same point (only the error text differs).
- One frame per script: about 0.3 MB of JS heap each (200 frames made in about 0.4 s, 65 MB). With 3 titans the page's memory was about the same as on QuickJS (renderer 326 MB against 360), but a script being created costs about 2 ms more.
- For titans the scripts are no longer the problem: after Fast scripts, 3 titans spend about 12 ms of a 15 ms tick outside the scripts (physics, damage and rebuilds, building what scripts see, sensors). They still stutter.
- `__robots.actions` and `__robots.addRobot` were added to the dev-server-only debug object, for measuring.

## Cost (ms per tick, average; scripts in brackets)
Laptop under other sessions' load (load average 6 to 9), so single runs are noisy, the rest more than the scripts.

| scene | browser QuickJS | browser Fast | CLI QuickJS | CLI V8 | CLI V8 + guard |
|---|---|---|---|---|---|
| 100 hovering drones, 5 s (`missile-drone-10prop`) | 11.35 (10.11) | 5.57 (3.26) | 12.07 (10.17) | 4.32 (2.49) | 4.53 (2.66) |
| titan duel anvil-rw vs bastion-rw, 30 s | 10.04 (5.21) | 8.27 (1.67) | 19.85 (8.85) | | 8.01 (1.82) |
| 3 titans (+ juggernaut-rw), browser 30 s, CLI 60 s | 24.74 (12.01) | 15.06 (2.56) | 16.91 (7.77) | 13.48 (2.56) | 10.41 (2.00) |

- Browser: headless Chromium on the dev server, `world.step()` timed in the page with nothing drawn, 60 ticks of warm-up. CLI: `pnpm sim bench hover --n 100 [--engine v8 [--guard]]` and `pnpm sim duel ... [--add titan-juggernaut-rw@0,team=b] --engine quickjs|v8 [--guard]`. The browser and CLI 3-titan setups differ (where the third titan lands), so their hashes differ.
- The 25.7 ms for 100 drones in the topic file was not this laptop: here QuickJS gives about 12 ms.
- The guard costs about 5% of script time on Node (2.49 to 2.66 ms for 100 drones).
- Profile of 3 titans on guarded V8 (Node, esbuild bundle): scripts' own calls 17% of the tick, building what scripts see 12.5% (`buildFeed`, `fillFeed`, `contactsFor`), Rapier's step 22.5%, damage and rebuilds 16%, behaviors 7%.

## Hashes
- No existing hash changed. Checked: `sim-core/test/determinism.test.ts`, `cli/test/golden.test.ts`, `cli/test/hashes.test.ts`, `cli/test/v8Host.test.ts`, and the full suite (2193 tests pass: sim-core 1482, app 439, cli 272; two tests changed on purpose: `hostMath` skips the V8 realm text as it skips the prelude, and `flags` lists `--guard`). `pnpm -r typecheck` is clean and `vite build` works (libm ships as an asset). With Fast scripts off the browser runs exactly the code it did.
- New: every golden scene on the guarded V8 host matches the recorded QuickJS hash; arena 30 s tick by tick on guarded V8 matches QuickJS (`pnpm sim hashes arena --seconds 30 --engine v8 --guard --against <quickjs save>`: SAME on all 1800 ticks).

## How to try it
1. In the worktree: `pnpm dev` (port 5180), open http://localhost:5180/.
2. World, Debug on (`\`), Sandbox > Unlimited energy on, Sandbox > Stress test > Hovering drones 100. Read the perf lines: `sim X ms/tick = scripts Y + rest Z` and the new line `scripts on QuickJS`.
3. Sandbox > "Fast scripts: the browser's own engine" > Reload. Stress 100 again: scripts should drop to about a third, and the line reads `fast scripts: 200 on V8`. Compare the frame rate and how smooth it feels.
4. A titan duel both ways: http://localhost:5180/?duel=titan-anvil-rw,titan-bastion-rw&scripts=quickjs and the same with `&scripts=v8` (the address wins over the saved setting). Press play and watch the perf lines: scripts should drop from about 5 to under 2 ms a tick. The fight should go the same way on both (the headless check found the same hash at tick 1800; matching ticks by hand in the live app is hard).
5. Look for `MAY DIFFER FROM QUICKJS` on the engine line: it should not appear with the stock robots.
6. Optional, the hostile-script check: `cd packages/app && pnpm exec vite --port 5230 --strictPort`, then `node packages/app/scripts/fastScriptsCheck.mjs` (needs Playwright installed globally, as on this laptop).

## Next steps
- Your call: make Fast scripts the default (I would, after you play with it), and whether the missing memory limit is acceptable. A middle way: on by default, with the readout naming the script when the tab's heap passes some size.
- Try it in your real Chrome and in Firefox/Safari if you use them.
- Titans now lag outside the scripts. Biggest next levers measured: building what scripts see each tick (`buildFeed`/`fillFeed` rebuild on every part loss), damage and rebuilds, Rapier's step. Not touched here (World code, and the radio/sensor side belongs to the REMOTE build).
- The CLI's V8 host has two holes the browser's guard now closes: locale text (`localeCompare`, `toLocaleString`) and error stacks run on V8 there and may part from QuickJS. No stock script uses them; moving those two checks into `quickJsOnly` would fix it.
- `duel --guard` reports budget "units" in the guard's counts, which are about a third of QuickJS's; fine for a dev flag, worth a word in its help if it stays.
