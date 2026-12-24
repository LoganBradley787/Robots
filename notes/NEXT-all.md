# NEXT: all, one test build with every finished branch

Branch `next/all`, from main `88405283`. Not merged into main, not pushed. Try page: `/try.html` on a dev server from this worktree.

## What merged (in this order, each with `git merge --no-ff`)

| branch | head | what it brings |
| --- | --- | --- |
| next/scriptspeed | 0fb8ea11 | Fast scripts: V8 in the browser behind a loop guard, opt-in (`?scripts=v8`, Sandbox menu) |
| next/remote | 9118565d | radio `send()`, `"remote": true` cores, `remotes()`, `drive()`; wasp nest |
| next/servo | dc80a9dd | `target` input on both rotators, `limbsPass`; servo walker and flipper |
| next/rope | b82a1d44 | the grapple becomes a thrown sticky rope you can see and cut |
| next/ion | 165f1bab | ion cannon, Limping world rule (Faraday as an off option) |
| next/dock | 93ef8039 | one dock port; flying car, hermit, tender, mother and pup |
| next/terrain | 1577032c | flat dirt world, drill, dirt bomb, brush; mole, leech, mud bomber |
| next/heat | 45613269 | Heat world rule, radiator; heat cars |
| next/stress | 56a92256 | Structure world rule, X-ray (`/`); stress wings |
| next/air | 5f802c56 | fin becomes the wing, parachute, balloon; strafer, para car, balloon platform |

## How each conflict was settled (both sides kept every time)

- **Part lists** (registry, legend, behaviors registry, `parsePartDef` keys, partDefs, validate and CLI parts tests): appended in merge order: ioncannon, dockport, drill, dirtbomb, radiator, parachute, balloon. Two silent ones git did not flag: ion and dock made the same one-line edit to the CLI parts key row, so git kept one; I added the missing entries by hand.
- **A real clash the merge did not show:** terrain's `DRILL` and air's `CANOPY` both took bit 1024 in `partLists.ts`. A drill would have been listed as a canopy and the other way round. Canopy now has 2048.
- **Blueprint top keys** (`expand.ts`, `serialize.ts`, `types.ts`): `remote`, `limbsPass` and `docked` all kept.
- **CLI flags and usage text:** every command keeps every branch's flags (`--guard`, `--limp`, `--faraday`, `--terrain`, `--x`, `--heat`, `--structure`, `show --docked --stress`). The flag tests list them all.
- **World rules logged in replays** (`InputLog`, `replayFile`): faraday, limp, heat, structure all kept, each hashed only while on.
- **`World.ts`:** the big one each time. Ion's fields and passes, dock's absorb and views, terrain's grid in the constructor next to stress's `structure: true` world flag, heat and structure pending rules, and the hash lines (faraday, limp, heat, structure, then ropes) all kept. Two merges (stress, air) were redone with `git merge-file --diff-algorithm=histogram` because the default diff interleaved half methods.
- **`liveRopes()`:** dock (built on build/combine) still had the old Batch grapple's `segments()` version. The rope's `views()` replaced it, as the rope replaces the old grapple.
- **Laser behavior:** heat's fast path (not hot) had dropped ion's limp factor. Now a laser's beam is `grant * heat scale * limp factor` on both paths.
- **App:** `RobotView` re-tints for ion state and for team change (dock's fix) together. `WorldScreen` draws ropes (with interpolation), dock arcs and canopies; effects for CLANK, drill chips, ion rings, terrain dust and stress snaps all kept. Sound: CLANK and snap both kept.
- **Sandbox menu:** Limping, Heat and Structure (with the X-ray row) now sit together under the "World rules" heading, each with a one line note, then Ion test, energy and the rest.
- **Sprite sheet:** regenerated from `gen-placeholders.ts` at the end. Terrain had hand-edited the sheet, so I added `drawDrill` (2 by 2: geared housing and a spiral cone bit) and the dirt bomb (the warhead in earth brown) to the generator first. Every part def's frame is in the sheet (57 frames). The prototype's rangefinder, mason and sand bomb frames are gone with their parts.
- **Design doc 05:** ion and heat sections both kept.

## Changes so the features work together (new code on next/all)

- **Rope end in dirt** (`grapple.ts`, `Terrain.bodyOfCell`, `World.ropeGround`): an end that sticks in the terrain grid holds the cell it went into, not the chunk's body. Digging other cells of its 32 m chunk (which makes the chunk's body again) no longer lets go; digging its own cell does. Plain worlds are unchanged (the old body target stays there). Beams and blasts cut ropes in a dirt world through the same code as anywhere.
- **Ion against remote:** a robot whose core is ion-dead has no working radio, so its links drop (no orders in, none out, no messages). A dead radio already dropped out through its sensor behavior. Test both.
- **Ion against dock:** nothing to change: the weld is the merged robot's structure, not the ports' power. Test: both ports dead for 2 s, nothing splits.
- **Dock against remote and servo:** a docked guest wakes with its own `remote` and `limbsPass`, not the host's (`guestOf` keeps them, hashed only when set). Before this, a remote guest woke as a scripted robot with no scripts.
- **Air against terrain** (`canopy.ts`, `World.groundAt`): on a terrain grid, canopy points stop at dirt cells and fall into dug holes, not only at y 0.
- **Per-robot state through dock absorb and restore** (checked in code, tested where marked):
  - ion dead time: on the part's `status`, which moves with the part.
  - rope ends: ropes are keyed by part instance and find their robot each tick, so they follow the part.
  - remote flag, limbsPass: fixed above (test).
  - servo target: a script write that lasts one tick. While the guest sleeps nothing writes it, so its rotators hold their last aim (`part.aim` moves with the part) on the plain rotator motor. When it wakes, its scripts write targets again.
  - heat: per part `temp`, moves with the part; the joined robot's radiators cool the guest's weapons and the other way round (test).
  - packed parachute or balloon: canopies are keyed by part instance; a packed chute on a guest wakes packed and opens (test).
- **Tests added:** `sim-core/test/combined.test.ts` (10 tests: the above, a hot laser through a split, canopies on dirt) and `cli/test/remoteEngines.test.ts` (radio `send()` to all, an id and a tag, `remotes()` and `drive()` give the same logs and hashes on guarded V8 as on QuickJS).

## What behaves differently together than alone

- **Titans with grapples change** (the rope, as rope's notes said): `titan-anvil-rw` vs `titan-bastion-rw` 30 s is `6d87848e` on main and `20f58706` here; with a third titan `3eb4311e` against `9219efc5`. Hover drones (`6e8f8646`) and Anvil against Anvil are unchanged.
- **Tech missile changes** (the fin is now the wing, as air's notes said). `enemy-tech-fab-drone` still wins 90 s duels: against `enemy-gun-drone` at 49.9 s (main 42.4 s), against `enemy-armored-gun-drone` at 47.2 s (main 46.5 s).
- **Woodpecker under Structure now has the rope:** stress measured its titans with the old grapple. In the browser, 40 rope anchors tie on and 25 seams snap in its first 4 s.
- **Wing, balloon and parachute loads reach Structure:** all three push through `addForceAt`, which Structure records, so they load the cell they act on. Rope pulls load their grapple's cell the same way. Docked seams: Structure honours cut faces, and docking cuts every guest face against the host but the port's, so load crosses at the ports only. Joints pass no load (stress's rule).
- **`/` is the parts search only** (Logan, 2026-12-24). The X-ray is a row in the world's View menu and a button over the builder's board.
- **Rope against canopy:** a thrown rope end passes through a parachute or balloon (canopies are not physics bodies), as does a shell. Fine by design.
- **Dock against a missing script file:** a `docked` guest whose script file did not load gets "Move the port or change the guest." on the end of its error, which is the wrong advice. Only seen when I loaded blueprints in the page by hand; the CLI and the app's own loading resolve the files.
- **limbsPass after an undock** takes effect at the woken guest's next rebuild: its first bodies were made with the host's flag.

## Checks

- **Typecheck:** clean in sim-core, cli and app after every merge.
- **Focused tests** after every merge (that branch's own tests plus the list tests). One failure on the way (the CLI parts key row), fixed.
- **Full suite** with all ten merged: 232 files, 2294 tests, all pass (`vitest run --maxWorkers=2`). With nine merged it was 230 files, 2282 tests.
- **Golden, hashes and determinism tests untouched** (`git diff main` on them is empty) and passing.
- **Titan duel with no feature in use:** `titan-anvil-rw` vs `titan-anvil-r` gives `c74d3164` at 30 s and `d4e3d51c` at 40 s, on main and on next/all.
- **Browser** (headless Chromium shell 1248 on my own vite at 127.0.0.1:5241, page clock frozen, the sim stepped from the page with frames drawn in between, text only, no pictures): 37 demos, each on QuickJS and on Fast scripts. All 74 runs loaded with no console error or warning, and every demo gave the same world hash on both engines. What each showed (as text: events, robots, positions):
  - Remote: 12 wasps released; jam post lights and goes out.
  - Servo: the walker moves under D then A (keys fed as inputs); the flipper throws the car.
  - Rope: hooked, reeled, cut by the laser at 3 s, anchor holds then lets go, lifter carries the car up 10 m; in dirt the rope holds while a cell 5 m off is dug and lets go when its own cell is.
  - Ion: the enemy drone loses 16 parts and falls (as in ion's notes); two bursts on the Anvil; Faraday blocks the burst.
  - Dock (never loaded in a browser before): flying car docks twice, hermit releases its drones, the tender's drone comes home and docks, mother and pup dock and redock. No errors from the dock views, arcs, seams or notices. The builder loads `tender` and `hermit` with their docked ghosts with no errors.
  - Terrain: the mole kills the burrow by 50 s at x 100, the leech kills the car's core by 30 s, the mud bomber fills cells, titans crater the dirt.
  - Heat: with heat, heat-car wins; without, the bare car wins; radiators on the roof get shot and it loses.
  - Stress: the thin wing snaps twice at the root, the braced one holds; titans and Woodpecker snap seams.
  - Air: the para car opens its chute, lands and cuts it; the strafer hits the car 53 times in 45 s; the eject pod comes out under a chute and is shot; the balloon platform is at 61 m after 25 s with 4 bags; the drone pops two bags.
- **Dock and air in the builder:** `tender`, `hermit`, `stress-wing` (with the X-ray), `servo-walker`, `heat-car`, `ion-drone`, `leech`, `rope-drone` and `wasp-nest` load into the builder with no console errors.

## Tick cost

Shared laptop (i5-1240P: 4 fast cores, 8 slow ones). Unpinned runs land on either kind, so the same command swings by up to 40% from run to run: my first final pass showed next/all 40% slower on Anvil and hover drones in every round, and pinning both sides to one fast core made the gap vanish. The pinned numbers are the fair ones. CLI, 30 s duels (V8, the CLI's default), `bench hover --n 100` (QuickJS), three rounds interleaved main, next/all, main, ...; ms per tick, average.

| scene | main (pinned) | next/all (pinned) | main (unpinned, quiet runs) | next/all (unpinned, quiet runs) |
| --- | --- | --- | --- | --- |
| 100 hovering drones | 11.96, 15.23, 12.02 | 12.06, 12.06, 12.23 | 12.01, 11.93, 12.02 | 12.00 |
| titan duel, Anvil RW vs Anvil R (same hash on both) | 3.66, 3.86, 3.87 | 3.79, 3.76, 4.75 | 2.40, 2.39, 2.73 | 2.42, 2.45, 2.75 |
| titan duel, Anvil RW vs Bastion RW (fight differs: rope) | 5.99, 6.13, 6.02 | 6.03, 6.28, 8.96 | 3.68, 4.15 | 4.27 |
| 3 titans (+ Juggernaut RW) | 12.59, 12.95, 12.35 | 13.13, 15.46, 13.90 | 9.81, 9.92, 9.89 | 10.04, 10.37, 10.14 |

- Robots that use none of the features: no measurable change (hover drones and Anvil against Anvil, both with identical hashes).
- Bastion and three titans: a few percent more, inside the noise, and their fights differ (Bastion's anchors are ropes now).
- Structure rule on, Anvil against Anvil: its own pass is 0.78 to 1.12 ms CPU a tick (22% of the step, `ROBOTS_STRESS_TIME=1`), and the whole tick goes from 2.4 ms (off) to 3.75 to 4.25 ms (on) unpinned; pinned 3.8 ms off against 5.9 to 8.6 on (noisier). So under 1 ms for the pass itself on an Anvil duel, but the tick grows by about 1.4 ms: recording forces and contacts costs on top of the pass. With Bastion it was 1.1 to 2.1 ms (18% of the step).
- Browser: not timed here (scriptspeed's notes have the browser table: Fast scripts make 100 drones 11.4 to 5.6 ms and 3 titans 24.7 to 15.1 ms).

## What I did not check

- Nothing by eye: no screenshots, so no drawing (rope, arcs, ion tint, heat glow, X-ray, canopies, the new drill and dirt bomb placeholder sprites) has been looked at.
- Real key presses in the app: the browser runs fed keys as inputs to the world, not through the page's keyboard handling, and only for the servo demos.
- Firefox, Safari, Logan's real Chrome.
- Structure numbers on docked pairs, ropes and wings: reasoned from the code (forces go through `addForceAt`, cut faces are honoured), not measured with a test.
- Ion against heat (a dead laser cools, it makes no beam) and ion against stress: read in the code, not tested.
- hopper machines, tournaments, replays saved in the app with these features.
- Anything with next/air and next/stress on titans beyond the demos.

## How to try it

1. From this worktree: `cd packages/app && pnpm exec vite --port <free port> --host` (5180 is yours; 5190, 5191, 5210 were taken).
2. Open `http://100.91.244.73:<port>/try.html`. Pick the script engine at the top (your saved setting, QuickJS, or Fast scripts); every link then carries it.
3. Duel pages open paused: Space plays, `\` is the debug overlay, `.` steps. The stress X-ray is in the View menu. Each row says what to look for and when, and its keys.

## After Logan played it (2026-12-23)

- **Stress solver bug fixed.** A part's own cells were joined only through the faces its def offers to other parts, so a fab bay, cannon, reactor, laser, lance or drill counted as loose cells, and their weight bent the rest of the robot. `buildGroup` now always joins a part's own cells.
- **The ground carries what is above it** (`shareGround`, `World.groundLoads`). The engine pushes evenly along a flat hull whatever its weight does, which bends a 180 m hull on its own. Total push and balance point are the engine's.
- Woodpecker on the ground: worst seam 5% (was over 200%), no snaps in 20 s, 73% of parts left with the rule on or off. Either fix alone still snaps it. The thin wing demo still snapped at 3.6 s (5.9 s after the retune).
- The titan table and the seam strength in `NEXT-stress.md` were measured with the bug. Measured again after the fix: strength is now 2000 N per point of health, new table there.
- **X-ray:** sprites for the seams at 65% load or more only, recolored when the sim solves (10 a second) or the robot is rebuilt, in place of strokes drawn anew every frame. Robots no longer dim and there is no color key (Logan, 2026-12-24). It used to go blank for up to 0.1 s after every rebuild (about 11% of the time on a mending titan): `World.bondView` now follows a robot's seams into its new bodies.
- **Ropes** were drawn twice a frame (a merge slip), the second time without smoothing.
- **Faraday rule removed** (Logan: the regular ion cannon is plenty).
- Demo page wording corrected where it misled.
