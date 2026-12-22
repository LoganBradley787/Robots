# Next build: air (wings, parachute, balloons)

Branch `next/air`, from main 88405283. No weather, no ramjet, turbine, windmill, flak or storm catcher.

## How it works

- **Wing: the fin is now the wing.** One part, still id `fin` (legend `L^ Lv L< L>`, so old blueprints and the tech missile load), named "Wing" in the palette. Each cell is a symmetric airfoil lying along its arrow:
  - Lift grows in a straight line with the angle the air meets it at, up to 14 degrees. Past that it stalls: the lift falls off over 8 degrees to a flat plate's. Drag is small at low angles and grows with lift. The force lands at the cell.
  - It is the same on both sides and both ways along it. A plane flies right side up going one way and upside down coming back just as well.
  - `deflect` (-1 to 1) turns the whole plate up to 20 degrees. A row of cells is a wing, a few behind the middle with `deflect` are the tail, and two on a missile steer it. There is no separate control surface part.
  - On screen the plate turns with `deflect`, so you can watch the tail work.
  - The old overshoot guard (docs/speed-cap-and-fin.md) is kept.
- **Parachute and balloon: a few points on lines.** Both are one engine module (`sim-core/src/world/canopy.ts`), and both parts are data (`canopy` in the def):
  - The part on the robot is the pack, and the lines tie to it. The canopy is 5 points in the air (the balloon's bag is 1). The world moves the points itself: gravity, air drag and gas lift on each one.
  - The lines only pull. A slack line does nothing. So the chute pulls the robot only from its own cell, along the lines, and the robot swings under it like a pendulum (the para-car swings 10 to 25 degrees).
  - Parachute: packed until `open`. Then it is thrown out of its arrow face at 14 m/s, the lines pay out (a streamer, 6% of the drag), and it fills over the next 10 m of air through it. Neighbor points spread apart as it fills. It drags most face on to the air and less edge on, so it trails the wind of its fall: above the robot falling straight, behind it when moving sideways.
  - Balloon: out from the start, a 2.6 m bag on a 4 m line. It floats: lift is (air density minus gas density) times volume times g. The air thins with height (half at 300 m), so a robot rises to where its balloons meet its weight and stays there, no script needed. Bags push apart, so a row of them fans out.
  - Shooting: shells and laser beams that cross a panel tear it (20 health a panel) and fly on, because cloth is no armor. A torn panel drags nothing and is drawn as rags. A bag has 3 health: one shell pops it.
  - `cut` lets the canopy go. So does losing the part: shoot the pack off and the chute is gone. A loose canopy drifts on for 20 s, then it is cleared.
  - Outputs `out` and `full` for scripts.

## Design choices and what I rejected

- **Fin folded into the wing, not a new part.** Logan: one fewer part is better. The old fin was a flat plate with no lift curve and no stall: the most force came broadside, which is probably why it "acts kind of weird". The new one is a real airfoil with an all-moving plate, so wing, tail and missile fin are all the same part.
  - Rejected: polish/aero's separate `wing` and `elevon` (two parts doing one job), its cambered wing (lift side fixed by its arrow), and the airbrake and nosecone.
  - I kept the id `fin` so blueprints still load. Renaming the id to `wing` would need an alias in the registry (see Next steps).
- **"Both directions": a loop, a flip, or a wing that is the same both ways.** In 2D there is no roll. Any turn back is a pitch, so after a half loop a plane is upside down, and nothing it can do fixes that except another half loop back the way it came. So the question is how the wing handles being upside down. I flew all three with the same pilot and the same plane: 100 s against an armored car, 6 passes each (3 each way). Camber was simulated by turning the main wing's plates 6 degrees with `deflect`, and the pilot was told about it.

  | wing | passes right / left | shells hit going right | going left | hits / fired |
  |---|---|---|---|---|
  | same both ways (symmetric) | 3 / 3 | 43 | 63 | 106 / 106 |
  | loop (fixed camber, upside down on the way back) | 3 / 3 | 0 | 6 to 13 | 6 to 13 / 15 to 47 |
  | flip (camber flips when upside down) | 3 / 3 | 0 | 0 | 0 / 0 |

  - **Picked: the same both ways.** It flies identically in both directions. A fixed gun points the same way off the path whichever way it flies, and the pilot needs no idea of upright. Real aerobatic planes use symmetric wings for the same reason.
  - Honest caveat: the camber rows are mostly a statement about my pilot. A cambered wing shifts the plane's trim, so the nose sits a different angle off the path each way, and flipping the camber at the top of every loop kicks the pitch. A pilot tuned for camber would do better than 0. It would still have to fly two different planes.
- **Canopy as my own points, not Rapier bodies.**
  - Rapier bodies for the points would collide with robots, would be light bodies on stiff springs (the fin overshoot again), and would cost more.
  - Points moved by sim-core in 4 small steps a tick, with the robot's tie as a moving end of the lines, are stable. What the lines did to the robot is applied as one force at the tie for the physics step, and the drag on each point is implicit, so a light canopy never overshoots. It is deterministic and pure TS.
  - Ground: points stop at y 0 (boxes are ignored).
- **Cloth stops no shells.** A chute above a robot would otherwise be an umbrella against anything shooting down.
- **Balloon: no `vent`.** It floats at its own height. To go down, cut a bag. Propellers or thrusters do the rest. Rejected: a reversible vent (a hidden rule in a "real floating thing"), and a hot air burner on energy (more to explain for little).
- **Air density only for buoyancy.** Wings and drag still use 1.2 at every height, so nothing that flies today changes.
- **No `exp` or `cbrt`.** The air density curve is `1.2 / (1 + h / 300)`, not an exponential: `Math.exp` is not guaranteed the same on every engine, and the repo's fdlibm has no exp. A bag's size is its `width`.

## What works

- **para-car** (`blueprints/para-car.json`): a car with a parachute on its roof. Its script falls free to 80 m (44 m/s), opens, and comes down at about 4 m/s, swinging 10 to 25 degrees, then cuts the chute on landing (hardest impact 7 m/s). Keys: `o` opens, `k` cuts.
- **strafer** (`blueprints/strafer.json`, 12 kg, one thruster, 4 wing cells and a 3 cell tail, a gun, a radar), flown by `strafer.pilot.js`:
  - It flies by its flight path: it works out the pull it needs, the angle of attack that pull needs at this speed, and holds the nose there with the tail (plus a trim term).
  - Attack: a dive of at most 42 degrees at where the target will be (leading, allowing for shell drop), aiming the nose, not the path. Then it pulls out over a floor planned from its turn radius, extends 220 m, and turns back over the top with a half loop (its direction latched so it does not hunt at the top).
  - 120 s against an armored car: 6 passes, alternating right and left, 106 of 106 shells hit, all passes connect. The battery runs dry at 106 s and it glides.
- **strafer-eject**: the strafer with its core in a pod on a decoupler, a parachute on top. Script `eject`: when a wing, tail cell or the gun is lost, under 80% of its parts, or low and diving fast (or key `j`), it fires the decoupler, falls clear 0.35 s, and opens the chute. The wreck flies on with its last inputs.
  - Against an enemy gun drone: the drone shoots off the gun at 5.8 s, the pod ejects at 68 m, the chute opens. The drone then shoots off the chute pack (10.2 s) and the falling core dies. Paid in parts.
  - By key at 12 s with no enemy: the pod lands at about 2 m/s at 30 s, 375 m on.
- **balloon-platform**: a deck under 4 balloons with a gun turret (the stock turret script). It rises by itself and settles at about 104 m (`show` says so). Keys `k` and `l` cut the end bags.
  - Against an enemy gun drone it loses: the drone shoots the balloon mounts off one by one (each bag floats away), and the deck sinks and crashes. Shooting the bags themselves pops them, but the drone aims at the deck.
- **Tools**:
  - `pnpm sim parts` describes the wing, parachute and balloon.
  - `pnpm sim show` gives a balloon robot's float height ("floats at about 104 m", or "too heavy to float: add N") and a parachute robot's descent speed.
  - Run reports name canopy events ("canopy out", "let go", "panel torn by B", "balloon popped by B").
- **App**: canopies are drawn between ticks, with lines, two colored panels bowed away from the tie, holes in hurt panels and rags for torn ones. Bags are red balloons on strings. There are sprites for the parachute pack and the balloon mount.
  - Loaded in a headless browser (my own vite on 5233): `?duel=para-car,balloon-platform` and `?duel=strafer,armored-car` ran with no console errors, the canopies were in `liveCanopies()`, and the tail deflect read 0.83 in a climb. I saw none of it as a picture.

## What is weak or broken

- **Nobody has looked at it.** The drawing (canopy shape, colors, line widths, balloon size, the wing plate turning) is untested by eye. Expect a tuning pass.
- **The strafer is tuned by hand on one target** (a still armored car). Against a gun drone that shoots back it does damage on its first pass and then loses its gun. It is not tuned against a moving or flying target, and has not been tried as team b or flipped.
- **The strafer's battery lasts about 100 s** (one thruster at nearly full power the whole time).
- **The eject pod hangs under a big chute.** It comes down at about 2 m/s from where it got out, so anything with a gun finishes it. One parachute size fits all. A smaller chute would be a second part for the same job, which is against the rule, so I left it.
- **Balloon platform**: no way up or down but cutting bags, and its own gun's recoil shoves it sideways (physical, but it wanders). Its turret loses to a gun drone. Balloons do not react to explosions (blasts do not touch canopies), only to shells and beams.
- **Canopy points do not collide** with robots, boxes or each other (bags push apart, chute panels do not). The ground is y 0 only, so a chute lands through a box.
- **Tech missile**: its two fins are now wings, so its flight changed. It is passive (it steers by its swivel thruster and gyro), and `run.test.ts` with a missile passes, but I did not fly the tech-fab-drone fights to compare.
- **The wing comparison** used one pilot. It is fair to the symmetric wing and not to camber (see the caveat above).
- **Line ends lag by up to a tick** at speed in the drawing, if the robot's own interpolation and the tie disagree. Not looked at.

## Cost (tick time before and after)

- Robots without air parts: the only new work is one walk over the robots each tick looking for canopy parts (cached part lists). `pnpm sim bench`, main against this branch, paired runs on this laptop:
  - battle: 3.85 / 3.86 against 3.83 / 3.94 ms
  - big: 0.42 / 0.42 against 0.42 / 0.47 ms
  - debris (500 robots): 1.55, 1.52, 1.54 against 1.58, 1.50, 1.55 ms
  - Same within noise. Same hashes.
- Canopies themselves: about 1 microsecond per balloon per tick. 25 platforms with 100 balloons: 0.161 ms a tick against 0.096 with frames instead. One parachute is 5 points, a few microseconds.
- Demo runs (`time per tick`, 30 s): para-car 0.17 ms, strafer against the car 0.30 ms, balloon-platform 0.18 ms (scripts are most of it).
- Wing: the same cost as the old fin plus one atan2 a cell.

## Hashes

- **Unchanged for every robot without a wing, parachute or balloon.** `packages/cli/test/golden.test.ts` and `hashes.test.ts` (33 tests, 31 golden scenes) pass unchanged. `packages/sim-core/test/determinism.test.ts` passes. The bench hashes match main (battle ca94edbf, big c7ad3193, debris a9b642aa).
- **Changed on purpose: anything with a fin** (only the tech missile and the two tech-fab drones that build it), because the fin is now the wing. No golden has a fin.
- Full suites at the end (`--maxWorkers=2`): sim-core 154 files, 1485 tests; cli 18 files, 235 tests; app 46 files, 437 tests. All pass. tsc is clean in sim-core, cli and app.
- Lists (not hashes) updated: partDefs palette and health map, validate's known-parts message, cli parts rows and texts.
- New tests:
  - `sim-core/test/fin.test.ts`, rewritten for the wing: the lift curve, stall, symmetric both ways, the force formula, spin, deflect, the guard, plus the old world tests (all pass).
  - `sim-core/test/canopy.test.ts`, 8 tests: packed, opened streams, fills and holds about 5 m/s above its tie, cut, torn falls faster, the part shot off lets go, balloons float at the predicted height, popped, deterministic.

## How to try it

Dev server from this worktree: `pnpm --filter @robots/app dev --host` (port 5180), then open http://100.91.244.73:5180/ plus the paths below. Duel URLs start paused: press Space.

- **Parachute drop**: `/?duel=para-car,balloon-platform&ya=200&yb=5&xa=-30&xb=30`.
  - The car falls from 200 m. At 80 m (5.1 s) the chute is thrown out of its roof, streams for a moment, fills, and the car swings under it. The balloon platform beside it shoots the car (CLI, same layout: 29 hits from 7.5 s, both wheels and the chute pack shot off at 11.5 s, so the chute floats away and the car drops the rest of the way).
  - For a clean drop with nothing shooting, use the CLI (`pnpm sim run para-car --y 200 --seconds 30`) or click the car in any duel and press `o` and `k` yourself.
  - Click the car to fly it yourself instead: `o` opens, `k` cuts.
- **Plane**: `/?duel=strafer,armored-car&ya=80&yb=1&xa=-150&xb=0` (CLI, same layout: passes at 5.4, 23.7 and 42.5 s, right, left, right; 52 of 56 shells hit).
  - It dives at the car from the left (about 3 s), fires as the nose comes on, pulls out over 18 m, climbs away right, half loops back over the top at about 15 to 20 s, and comes back upside down from the right. Then it does it again: a pass about every 18 s.
  - Watch the tail plates turn.
- **Eject**: `/?duel=strafer-eject,enemy-gun-drone&ya=80&yb=40&xa=-200&xb=0`.
  - Within about 6 s the drone shoots the gun off, the pod pops off the top of the plane on its decoupler (68 m up), and its chute opens. The wreck flies on alone. The drone then kills the hanging pod (CLI: core lost at 9.8 s). Or click the plane and press `j` to eject by hand.
- **Balloon platform**: `/?duel=balloon-platform,armored-car&ya=5&yb=1&xa=0&xb=60`.
  - It rises on its 4 bags (52 m at 20 s, 98 m at 60 s) while its turret pours shells into the car below (569 of 571 hit in 60 s in the CLI). The gun's recoil pushes the floating deck sideways: it drifts about 58 m in a minute.
  - Click it and press `k` or `l` to cut an end bag: the bag floats away and the deck tilts and sinks.
  - Against something that shoots back: `/?duel=balloon-platform,enemy-gun-drone&ya=5&yb=90&xa=0&xb=120`. The drone shoots two balloon mounts off in 4 s (the bags float away), and the platform is dead at 10 s, before it gets high.
- These URL layouts were checked with the CLI (`run` with `--drop ...:enemy:flip` at the same spots), not in a browser by eye. The CLI `duel` has no `--xa`, so a `pnpm sim duel` of these pairs starts them 800 m apart.
- CLI: `pnpm sim run para-car --y 200 --seconds 30`, `pnpm sim run strafer --y 80 --seconds 90 --drop armored-car@0:150,1:enemy`, `pnpm sim show balloon-platform`.
- The wing comparison: the strafer pilot takes `camber` (0 to 1, the main wing's plates turned that far) and `flip` (1 turns them the other way upside down) params.

## Next steps

- Look at it, and tune the drawing.
- Rename the part id `fin` to `wing`, with an alias so old blueprints load (a small registry map). Builder palette name is already "Wing".
- Strafer: tune against a flying target and one that shoots back, and make a two-thruster version for a longer sortie.
- Let blasts tear canopies (a point in a blast takes damage like a part), and let boxes stop canopy points.
- A titan with wings only after the small plane is liked (Logan: small first).
- Maybe: a chute that opens partly (reefed) through `open` between 0 and 1, if a script ever wants a slower landing.
- Merge note: this touches the part lists (`registry.ts`, `legend.ts`, `partLists.ts`, `parsePartDef.ts`, `types.ts`), `World.ts` (one pass before the physics step, the shell and beam loops, outputs, hash), `gen-placeholders.ts` and `parts.png`, and the list tests. Other next/* branches that add parts will conflict in those lists: regenerate the sprite sheet after merging.
