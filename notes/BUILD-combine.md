# Overnight build: Combine (dock, merge, burst)

Branch `build/combine`, from `main` at 88405283. Proposal: `docs/claude-local/proposals/combine.html`. Every fork took
its RECOMMENDED option (1A host scripts drive, guests sleep; 2A weld into the grid; 3A magnets then a small snap
move; 4A consent only, any team). Duel judging is unchanged: only a destroyed main core ends a duel.

## What works

- **Four new parts** (data, `packages/sim-core/src/parts/defs/`): `docksocket` (1x1, 3 kg, 90 hp, 400 W while
  pulling, reach 4 m, pull 600 N), `heavydocksocket` (2x1, key 2, reach 6 m, 3000 N, 1200 W), `dockplug` (1x1,
  1.5 kg, 60 hp), `heavydockplug` (2x1, key 2, 160 hp). They sit at the end of the palette, each with its own
  sprite (the heavy ones are drawn two cells wide). All numbers are `behaviorConfig` (key, reach, pull, align,
  snapMeters, snapDegrees, snapSpeed, separation, seek). Which half a part is comes from its `behavior`
  (`dockSocket` / `dockPlug`); no engine code names a part id. "Heavy" is only a different key number.
- **Magnet pass** (`world/dock.ts`, once a tick after behaviors, before the physics step): each latching socket, in
  robot id then part order, pulls the nearest latching plug of the same key on another robot (force falls off to 0 at
  reach, plus damping of the closing speed), and an align torque turns the plug's face against the socket's. The
  socket pays 400 W while pulling through the normal energy plan; a brownout scales the pull by the grant.
- **Snap and weld** (`World.absorb`, helpers in `assembly/absorb.ts`): within 0.3 m, 10 degrees and 3 m/s the guest's
  live parts are placed into the host's blueprint with `placeBlueprint` (the fab-copy path), scoped by the socket's
  tag (`pup.gun`, `left.lift`). The guest's own `PartInstance` objects move into the host (identity, health,
  stores, cooldowns, inbox all kept). Faces that touch the hull other than the plug are cut (the seam is one face).
  The guest core becomes a dormant core of the host with `guestOf` (name, scope, team). Momentum of the two bodies is
  summed into the merged one. The guest robot ends (`removed` event) and a `docked` event fires.
- **Coming apart, all three ways**: `release` on the socket (cuts its clamp face through the decoupler's `detach`,
  6 N s each way), the socket or plug shot off, or the guest's core piece shot loose. In every case the normal rebuild
  splits it off and its core wakes; `restoreGuest` then gives the piece back its own name, team, unscoped tags and its
  core's controls on top, so its scripts start fresh as the guest they were.
- **Plug sensor**: outputs `open`, `range`, `bearing` (world angle) to the nearest latching socket of its key on
  another robot. Blinded by jammer bubbles and smoke clouds like other sensors (the magnets are physics and still
  pull).
- **`docked` blueprint field**: `"docked": [{ "socket": "left", "recipe": "trinity-wing-l" }]`, guests carried in
  `recipes`. Spawning places them exactly as a snap would (`dockAll`). Validator: `BAD_DOCKED` with what is wrong
  (unknown socket with the tags that exist, unknown recipe, no plug or two plugs, wrong key, overlap with the cell).
- **App**: magnet arcs (`render/DockView.ts`: three bezier arcs that tighten and brighten as the gap closes, flicker
  by tick), CLANK (white flash, a blue ring closing, sparks, camera shake), red ring on a refused snap, hazard stripe
  on every seam (turns red under 35 percent), floating "zz" over sleeping guest cores, sprites for socket and plug,
  clank sound (deep latch plus thud), a notice "CLANK: dock-pup docked into dock-mother", seams in the Readout
  ("seam left trinity-wing-l 72%"), the camera (and your keys) follow a guest into its host, the builder draws docked
  guests as pale blue ghosts where they snap.
- **CLI**: `pnpm sim show trinity --docked` prints the combined grid (guests lower case); `pnpm sim run` prints
  `CLANK: dock-pup (B) docked into docksocket@2,0 as pup` and `refused a snap: <why>` lines.
- **Shelf**: `behaviors/dock-to.js`, a small-drone pilot that flies home by its plug's range, bearing and facing.
- **Tests**: `packages/sim-core/test/dock.test.ts` (dock, release round trip with the guest's name, tags and
  bindings back, a wide guest's seam cuts, same hash twice, spawning docked, `BAD_DOCKED` messages). Part lists in
  `partDefs`, `validate`, the CLI `parts` test and the app `shelf` test now include the new parts and `dock-to`.
- **Test status at the end**: sim-core full suite run once (1481 pass after fixing the part lists and one `hostMath`
  catch: dock code now uses fdlibm `hypot`, `cos`, `sin`), focused reruns green; app suite 437/437; CLI `golden`,
  `flags`, `parts` green; `tsc` clean for sim-core (src and tests), app (src and scripts), cli.

## Hashes

- No existing hash changed. Determinism goldens pass untouched. A 40 s `titan-anvil-rw` vs `titan-anvil-r` duel gives
  `d4e3d51c` on both the base commit and this branch.
- How it stays off: the dock pass loops over a cached per-robot list of dock parts (empty for every existing robot);
  `dock` and `guestOf` on a part are hashed only once set; `docked` spawning only runs for a blueprint with the field.

## Demo blueprints (in `blueprints/`)

- `dock-mother` + `dock-pup`: the headline. Mother hovers with her belly socket open; the pup roams 4 s, flies up
  under her, latches, magnets pull, CLANK. She carries it up and over for 8 s, releases it, it wakes as `dock-pup` and
  roams, she reopens after 6 s, it docks again. Loops forever. Last headless check: CLANK 11.50 s, release 19.55 s,
  CLANK 25.60 s, release 33.65 s, CLANK 39.70 s.
- `trinity` (+ `trinity-wing-l`, `trinity-wing-r`, `trinity-belly`, each also a standalone robot): a hull that starts
  with three drones docked (46 parts, 69.5 kg, 4 cores, 1 awake, 14 propellers). Combined it hovers level on all 14
  props and fires every gun whose sight sees an enemy. Bursts every 15 s for the show (or when the hull has lost 30
  percent of its parts), the drones fly 7 m out the way they face and fight alone, after 12 s the sockets reopen and
  they fly home along their plug faces: three CLANKs.
- `dock-car` + `dock-jet`: the proposal's "transforming for free". The car drives, stops, opens its roof socket; the
  jet lands on it, CLANK, and the car flies on the jet's propellers for 10 s, lands, lets the jet go and drives on.

## DEMO RECIPE (for recording)

Open the app (`pnpm --filter @robots/app dev`), then use these addresses. Each starts paused in the world: press play.
B is on the enemy team and flipped (that is how `?duel=` places robots); docking does not care (fork 4).

1. **Headline: mother and pup.** `/?duel=dock-mother,dock-pup&xa=-8&xb=8&ya=4&yb=2`
   - The camera follows the mother. 0 to 4 s: both lift off, the pup wanders. About 7 to 9 s: blue magnet arcs
     between the mother's belly and the pup's back, then CLANK (flash, ring, shake, sound), a "zz" over the pup.
   - About 9 to 17 s: the mother carries it up and right. About 17 s: release (spark, the pup drops away and flies
     off as itself). About 23 to 26 s: second CLANK. Loops every ~14 s.
   - Keys: click the mother, L shuts or opens her socket by hand, R releases now.
2. **Trinity burst and regroup.** `/?duel=trinity,car&xa=-20&xb=300&ya=14`
   - 0 to 15 s: the combined gunship hovers level (seam stripes yellow, three "zz"). 15 s: BURST, three drones thrown
     off and fly out 7 m. 27 s: the sockets open, magnet arcs reach out, three separate CLANKs at about 29.9, 30.9,
     31.6 s. Repeats every ~31 s. Open the Readout to see `seam left/right/belly` lines.
   - Fight version: `/?duel=trinity,enemy-armored-gun-drone&xa=-30&xb=30&ya=14&yb=14`: the hull is shot up and bursts
     at about 5 s; a wing's plug can be shot off and that wing wakes on its own.
3. **Flying car.** `/?duel=dock-car,dock-jet&xa=-10&xb=10&yb=6`
   - The car drives 4 s and stops. The jet comes in from above, CLANK around 11 s, the car lifts off on the jet's
     propellers (about 11 to 21 s), lands about 24 s and lets the jet go, then drives on; again around 35 s.
4. **Builder ghosts.** Open `trinity` in the builder: the wings and belly show as pale blue ghosts at their sockets.
   Move a socket so a guest would overlap and the Problems list shows `BAD_DOCKED`.

Headless versions of the same (what I checked): `pnpm sim run dock-mother --x -100 --y 4 --drop dock-pup@0:-112,2
--seconds 45`, `pnpm sim run trinity --x -100 --y 14 --seconds 60`, `pnpm sim run dock-car --x -100 --y 1.5 --drop
dock-jet@0:-106,6 --seconds 60`.

## Broken or unfinished

- Browser demos were not opened tonight (no dev servers allowed): everything app-side typechecks but nobody has
  looked at the arcs, stripes and "zz" on screen yet. The timings above come from the headless runs; the browser duel
  places robots a little differently (arena world, B flipped), so expect a few seconds of difference.
- Guests with joints (rotators, pistons, wheels) are refused with `dockBlocked: guest has joints` (one body only).
- A 2x1 heavy plug and socket pair by their origin cells; a guest turned 180 degrees onto a heavy socket would land
  one cell off and be refused. 1x1 parts are fine in every turn.
- Ids: a guest gets new host-frame ids on every dock (`core@2,-2`, then `core@2,-2#2`), and keeps them when it wakes.
  Name, tags and scripts come back; ids do not. The host's blueprint grows by the guest's parts on every dock
  (dead ids are kept, as for fab copies): fine for minutes, would grow over an hour-long loop.
- A woken guest's script starts fresh (as proposed). Its radio inbox is kept.
- Trinity loses to an armored gun drone: its side guns only line up with an enemy at the same height. Balance was
  not tried.
- No "rising hum while pulling" sound loop; only the clank.
- Scripts cannot read part health, so Trinity's damage burst counts lost hull parts instead.

## Shared snap code with salvage (build/salvage)

This branch does its own snap: `assembly/absorb.ts` (`dockTurn`, `guestAnchor`, `seamCuts`, `movePart`,
`ownBlueprint`/`unscoped`, `dockAll`) plus `World.absorb`. Salvage snaps coreless wrecks into a grid. The shareable
part is "place these live parts into that robot's blueprint at this cell and turn, move their instances, cut the
extra faces, rebuild, sum momentum": `World.absorb` minus the socket and `guestOf` bits. A merge would lift that into
one `weld(host, pieceParts, at, turn, scope)` helper both call; salvage's wrecks have no core, so `placeBlueprint`
takes them unscoped (it already handles a core-less source).

## Next steps

- Watch the three demos in the browser and tune what looks off (arc thickness, stripe, zz size, clank strength).
- Let a guest with joints dock (place its arms at their current pose, not the blueprint's rest pose).
- A pulling hum loop; a red "seam about to go" flash.
- A Trinity whose guns aim (rotators on the hull, not on the guests) so the combined form is worth its seams.
- Kamikaze boarding (fork 4): a plug drone carrying a charge that docks into an enemy's open socket.

## Review fixes (2026-12-18 morning)

- Guests with joints dock: removed the `guest has joints` refusal in `World.absorb`. The guest's parts go into the host's blueprint as before and the host's rebuild works its bodies and joints out again; arms come back at their rest pose. A release gives the guest back with its joints.
- Test in `dock.test.ts`: a guest with a gun on a rotator docks (host gets 2 bodies, 11 parts) and wakes with 2 bodies on release. Golden hashes unchanged.
- New demo blueprint `dock-pup-turret` (+ pilot, same as dock-pup): docks under `dock-mother` at about 9.5 s in `/?duel=dock-mother,dock-pup-turret&xa=-8&xb=8&ya=4&yb=2`.
- Commits on build/combine: 67f293f9 (engine and test), 75efd179 (demo).
- Not done: current pose on docking, the tender fight payoff, team color after release, release banner.
- Filmed: turret (new shot).
