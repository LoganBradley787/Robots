# Overnight build: Stress (robots that creak, crack, and snap)

Branch `build/stress`. Proposal: `docs/claude-local/proposals/stress.html`. Started 05:32 (2026-12-18), two hour box.

## Forks taken

- Fork 1, world rule or always on: **A**. `structure` is a world rule, off by default: Sandbox toolbar row, `--structure` on `pnpm sim run`, `duel`, `flash`, `&structure` on the app's page address, a world file field (`"structure": true`, see `worlds/structure.json`), logged as a world change in replays (`world.structure`, like `noSmokeOrJam`).
- Fork 2, fatigue or plain breaking point: **A**. Fatigue grows `dt * 0.05 * (load / rating)^4` (written as `r2 * r2`, no Math.pow), never heals by itself, snaps at 1; a seam past 250% of its rating snaps at once. At most 8 snaps per robot per tick, worst first.
- Fork 3, how good the bending is: **B plus the lever term**, as the proposal allows. Parts are the nodes (not cells); seams between two parts are the edges; the per-part imbalance flows through a Laplacian (resistor grid) solved by conjugate gradients, x and y apart, warm started, at most 32 iterations. Bridges (Tarjan, iterative: 1-wide necks and arms) get their load exactly from the subtree beyond them plus the lever term (moment of everything outboard over half a cell), so long thin arms fail at the root end. No diagonal springs in 2 by 2 blocks, so a wide section does not bend.
- Fork 4, repair mends cracks: **A**. A heal that gains a share of a part's health takes the same off the fatigue of every seam that part is on (`mendSeams`, called from `repair.ts`). Cracks cost no health, so a heal order on a whole part with a crack over 1% is now accepted under the rule: it mends at the heal's rate, paid from the tank like health, until the cracks are gone (`repair.ts`, only reachable with the rule on: no strain, no change). A snapped seam is not rebuilt (no new part, no new seam). Shown by `overburn-mend`; not tried on a nanotech titan.

## Deviations from the proposal (say if you disagree)

- **X-ray key is `/`, not X.** I think the proposal may be mistaken there: every letter is a robot key (Gate 2 rule, enforced by a test), and X is the rotator's auto key, so X would turn every turret. `/` is now a world key (sim-core `WORLD_KEY_CODES`, so the validator refuses it as a binding; no shipped blueprint binds it). The toolbar has a row for it, and `&xray` on the page address turns it on.
- **Loads are averaged over 0.25 s** (`LOAD_SMOOTH`, an exponential average) for fatigue, instant snaps and the X-ray. The proposal averaged only fatigue over 3 ticks and snapped on the raw peak. With raw peaks a cannon's own recoil (800 N s in one tick is a 48 kN force) shattered the cannon tower's frame column on its first shot, and a spawn drop cracked its base. Averaged, an impulse J reads as about J / 0.25 s: a sustained load (thrust) is unchanged, a hit still tires seams and snaps weak ones.
- **Acceleration comes from the recorded forces**, not from the velocity change: the group's acceleration (linear, angular, centripetal) is what the recorded forces would give it, so every group's imbalance sums to zero exactly and no joint residual is needed. Cost: forces nobody records (joint forces, Rapier damping, ropes) are ignored. A walker's leg pushing its body puts no load on the body's seams.
- **Nodes are parts, not cells.** A 2x4 cannon is one node; its seams to each neighbor part are one bond with the faces summed. On a snap, the smaller part's faces on that seam are cut (exactly one seam for a 1x1 part; for two multi-cell parts it can cut more of that side).
- **Compression barely counts.** A seam's load is its tension and shear in full, its compression at 5% (`COMPRESSION`), plus the bending (lever) term on bridges. Two parts pushed together hold almost anything; crushing stays crash damage's job. Without it a robot resting on the ground loads its bottom seams with its whole weight. The demos read the same (their failing seams are in tension or shear).
- **Seams settle for 1 s** (`SETTLE`) after a robot appears (deployed, built, or broken off): loads are solved and drawn, nothing tires or snaps. A spawn drop gives a few ticks of contact spikes. A broken-off piece gets the same second, which also damps chain snaps.
- Rule off: no structure code runs (no force recorder set, no graphs, nothing hashed).

## Hash changes

- **None.** With the rule off nothing new runs and nothing is added to the hash. Checked:
  - `determinism.test.ts` (with its stored snapshot), `StateHasher.test.ts`, `World.test.ts`: pass.
  - A titan duel before and after: `pnpm sim duel titan-anvil-rw titan-anvil-r --seconds 30` gives `hash: c74d3164` on main (88405283) and on this branch (checked again at the end, after the repair change).
  - New defs only add parts; the `bond` field added to 8 existing defs (armorplate, frame, core, cannon, heavyrotator, booster, propeller, battery) is read only by the rule.
- Full suite: see "Test status" below.

## What works

- **Sim** (`sim-core/src/structure/structure.ts`, `World.runStructure`): bond graph per rigid group (rebuilt when the robot is), loads from gravity, every `addForceAt` (thrust, blast and bolt pushes, recoil) recorded only while the rule is on, contact impulses through `contactImpulses`; fatigue, instant snaps, snaps cut faces through the same cut list a decoupler uses and the damage phase splits the robot. Parts lose no health. `snap` world event (robot, both parts, where, normal, load, rating). Fatigue is hashed while the rule is on.
- **New parts** (data, one tiny reader):
  - `girder` (0.8 kg, 45 health, bond 12 kN, takes 0.35 of shell damage): lattice sprite.
  - `shearpin` (0.5 kg, 30 health, bond 800 N): the fuse seam, hazard-striped waist sprite.
  - `straingauge` (0.3 kg, 10 health): outputs `load` (worst load ratio within 3 cells, 0 to 3) and `fatigue` (worst within 3 cells). Data field `strainGauge: { reach }`, read in `World.outputOf` and `outputReader`. Reads 0 with the rule off.
  - `springleg` (2.5 kg, 50 health): a piston def, soft (frequency 3, stroke 0.8, max force 1500, no power, no auto keys). Being a joint it caps what crosses it. Not tested in a landing.
  - `bond` on 8 existing defs as the proposal lists; category defaults for the rest (Structure 3000, Movement 1500, Energy 1500, Tools 2000, Joints 4000, Sensing 1000, Making 2000).
- **App** (what Logan watches):
  - `render/StressView.ts`: X-ray (robots dim to 30%, each seam a bar across its joint colored by load: blue, cyan, yellow at 65%, white-hot at 100%, red past 150%, pulsing when over, a glow under hot seams), interpolated with the bodies.
  - Cracks drawn always (rule on): a jagged hairline past 25% fatigue, a wide crack past 60% that glows orange and flickers while loaded past its rating, and spits sparks (a few a second).
  - Snap: white flash along the seam, 18 hot sparks thrown out both ways, dust, a camera shake, and a low crack sound (decouple pitched down plus a rattle).
  - Hover a seam (X-ray or not): a label with its two parts, load of rating, fatigue, and seconds to snap at this load.
  - Toolbar rows "Structure: seams crack and snap" and "Stress X-ray [/]". `&structure` and `&xray` on the page address.
  - Sprites for the four new parts (`gen-placeholders.ts`, sheet regenerated; fx sheet unchanged).
  - **Builder X-ray**: `/` in the builder (or the toolbar row, or `&xray`) dims the parts and draws every seam at full throttle on the bench (`staticStress`, a pure sim-core solve of the blueprint, no World), redrawn on every edit. Seams over their rating blink twice a second, before you ever fly.
- **CLI**: `--structure` on run, duel, flash; `snap` lines in the run report's events and in the duel report (`t=4.12 snap robot 1 frame@8,3|frame@8,2 at 5236 N of 3000 N`); `pnpm sim show <bp> --stress`: a free-flight solve at full throttle, a digit grid (0 to 9 is 0 to 90% of rating, `!` over), warnings with time to snap. Its numbers match the sim (overburn: shows 175%, snaps in ~2.2 s; the sim snapped after 2.6 s of burn, drag eats some of the load).
- **Ordinary robots are fine under the rule**: `gun-drone` vs `enemy-gun-drone` (a real fight, 94% and 96% of parts left), `armored-car` vs `big-drone`, `hunter-drone` vs `enemy-walker`, 60 s each with `--structure`: zero snaps. Only robots built to fail (the demos) and titans snap.
- **Sound**: a snap is a low crack; a seam over its rating groans now and then (a low rattle, more often the further over).
- **Tests**: `sim-core/test/structure.test.ts`, 11 tests: cantilever root carries more than mid-arm; 1-wide arms are bridges and filled sections are not; seam load (tension and shear in full, compression at 5%); fatigue curve; overburn tears its nose off, same twice, girder twin holds; rule off: no snaps, no structure in the hash; the gauge reads; bench solve; mending; a heal order on a whole cracked part mends it from the tank (and a whole uncracked one is refused); replay round trip.

## Demo blueprints

- `overburn` (+ `overburn.burn.js`): a cap of 17 frames with 16 boosters hanging under it, a one-frame neck, a 9-armor tail (231 kg, 6.4 kN). The burn script waits 1.5 s, then full throttle for good (W lights it early; B toggles the script). The neck runs at ~175% and snaps 2.6 s into the burn; the nose rockets off still burning, the tail falls.
- `overburn-girder`: the same with a girder neck and girder cap middle. Holds.
- `overburn-mend` (+ `.mend.js`): the same frame neck at full throttle, plus five spare armor plates on the nose and the gauge. It scraps the spares into its tank while it waits (25 in the tank), then heals whichever neck frame the gauge shows cracked. It mends both neck frames every 0.15 to 0.3 s and never snaps: climbs to 1.4 km and runs out of energy at 14.6 s whole (plain `overburn` snaps at 4.1 s). Past ~11 s it is near top speed, drag holds the nose back, the tail is no longer being accelerated and the neck relaxes to under its rating.
- `overburn-gauge` (+ `.gentle.js`): the same frame neck as `overburn`, plus a strain gauge on a leaf cell beside the neck and a pilot that reads it: opens up 0.5 a second while the neck reads under 85% of its rating (less the more tired it is), closes 2 a second past it. Same seams, no snaps: it climbs slower and leaves the arena whole at ~15.7 s. (A gauge placed in the load path, between the neck and the tail, carries load itself and its weak seam snaps first: put gauges on leaf cells.)
- `wing-ripper` (+ `.rip.js`): 13-wide 1-wide frame wing, three boosters hanging under each tip, armor belly (92 kg). Two props hold it, then at 2 s the tip boosters light. Both wings tear off mid-span at the same tick (~4.9 s, 166%), and fly off burning.
- `wing-ripper-girder`: girder wings. Holds (creaks near the root).
- `pinwheel` (+ `.spin.js`): a 13-wide bar, girders inboard, shear pins then frames at the tips, one tip booster pushing up and the other down. Lights at 1 s, opening up over 4 s, and spins itself up; the spin loads every seam outward (mass, spin squared, radius). Both shear pins snap at the same tick (~3.2 s) and the tips fly off spinning and burning; the girders hold. Spawn it high: it falls while it spins.
- `stress-kite` (+ `.hover.js`): the proposal's kite: girder roots, shear pins before the outer wings, a strain gauge the hover script reads (eases the props off past 90%), spring legs. It hovers. Against `enemy-gun-drone` a bullet snaps the left shear pin and the outer wing falls off there (demo 4). Against `enemy-cannon-tower` the bolt rakes through everything it crosses, so damage, not stress, does the work.
- `stress-kite-gun`: the kite plus a gun turret on top of the gyro (rotator and gun tagged `gun-turret1`, running the gun drones' own `enemy-gun-drone.turrets.js`) and a radar under the gauge. Against `enemy-gun-drone` (same setup as demo 4) it sheds its right outer wing at the shear pin at 5.65 s (the tip prop tears off with it), flies on lopsided and lasts to 24.6 s (the unarmed kite: 14.5 s). Whether its shots hurt the drone is not checked (the duel report does not count added robots' parts).

## Demo recipe

Start the dev server from this branch (the usual preview address, e.g. `http://100.91.244.73:<port>/`). Duels open paused: press Space to play. The camera follows the left robot (robot 1).

1. **Overburn, headline**: `/?duel=overburn,overburn-girder&xa=-15&xb=15&structure&xray`
   - 0 to 1.5 s: both sit on their tails, X-ray mostly blue.
   - 1.5 s: boosters light. The neck seams go white-hot then red and pulse; the cap seams near the middle go yellow.
   - ~2.5 to 4 s: the neck crack appears (hairline, then wide and glowing orange, sparks).
   - From ~1.6 s, with sound on: the neck groans (a low rattle now and then, more often the further over its rating a seam is; any robot's worst seam over 100% does it, X-ray or not).
   - **~4.1 s: snap** (flash, sparks, shake, crack sound). The nose rockets up, the tail with the core falls. The girder twin (right) keeps climbing whole.
   - Without the X-ray (press `/`), the glowing crack on the neck shows best from 3 to 4.1 s.
   - Hover the neck while paused (Space, then `.` to step) for the readout.
2. **Wing tears off at the root**: `/?duel=wing-ripper,wing-ripper-girder&xa=-25&xb=25&structure&xray`
   - 2 s: tip boosters light, the wing seams near the tips glow.
   - **~4.9 s: both wings snap at once**, mid-span, and fly off burning; the body drops. The girder twin creaks and keeps going.
3. **Pinwheel, centrifugal**: `/?duel=pinwheel,pinwheel&xa=-25&xb=25&ya=100&yb=100&structure&xray`
   - 1 s: tip boosters light and open up over 4 s; both bars spin up (the right one, flipped, spins the other way).
   - 2 to 3 s: the X-ray goes from blue to yellow to white along the arms; the shear pins pulse red.
   - **~3.2 s: both shear pins on each bar snap at once**; the tips fly off tangentially, still burning. They hit the ground near 4.5 s.
4. **Kite sheds a wing at its shear pin**: `/?duel=stress-kite,enemy-gun-drone&xa=-30&xb=30&ya=20&yb=20&structure&xray`
   - The kite hovers with its seams mostly blue; the gun drone closes and fires.
   - A bullet on the left wing snaps the left shear pin (both of its seams at once, 3.3 kN on 800 N): the outer wing falls off there, prop and all, and the kite banks over on its remaining props. It has no gun, so it loses later.
   - Checked headless only, with this setup: `pnpm sim duel stress-kite enemy-gun-drone --structure --seconds 30 --ya 20 --add enemy-gun-drone@-340,20,team=b` (pin snaps at 7.92 s, kite's core dies at 14.5 s). The URL above spaces them differently, so the time will differ; not checked in the browser.
   - The armed twin, `stress-kite-gun` in place of `stress-kite`, sheds its right wing at 5.65 s and fights on lopsided to 24.6 s (headless, same setup).
   - Against `enemy-cannon-tower` the bolt does the work (damage, not stress), and against `enemy-lance-drone` the lance kills it at 6 s before any seam goes.
5. **Builder X-ray**: open `overburn` in the builder (library), press `/`: the neck and the cap middle blink red (175%). Open `overburn-girder`: the neck is blue, the cap seams by the middle yellow. Change the neck to a frame by hand and watch it start blinking.
6. **The smart twin**: `/?duel=overburn,overburn-gauge&xa=-15&xb=15&structure&xray`. Both light at 1.5 s; the left one runs its neck red and loses its nose at ~4.1 s; the right one's neck sits yellow (85%) the whole climb, throttle hunting just under the line. Headless: `pnpm sim duel overburn overburn-gauge --structure --seconds 20` (a: two snaps at 4.12 and 4.22 s; b: none).
7. **Mending under load**: `/?duel=overburn,overburn-mend&xa=-15&xb=15&structure&xray`. The right one eats its nose armor (five scraps in the first 0.2 s), lights at 1.5 s; its neck is as red in the X-ray as the left one's (same load) but never shows a crack, since each heal lands first; it keeps climbing while the left one tears in two at 4.1 s. Headless: `pnpm sim run overburn-mend --structure --seconds 16 --x -100 --y 3` lists the heals.
8. **Sandbox**: build or load any robot, Tab to the world, toolbar: "Structure: seams crack and snap" on, "Stress X-ray [/]" on (or press `/`). `pnpm sim show <bp> --stress` first tells which seams will go.

Headless: `pnpm sim duel overburn overburn-girder --structure --seconds 12`, `pnpm sim run wing-ripper --structure --seconds 8 --x -100 --y 3`, `pnpm sim run pinwheel --structure --seconds 8 --x -100 --y 80` print the snaps. `pnpm sim run overburn --world worlds/structure.json --seconds 6 --x -100 --y 3` turns the rule on from the world file. `pnpm sim show overburn --stress` prints the bench solve.

## What is broken or unfinished

- **Titans fall apart under the rule** (they were never tuned for it): titan-anvil-rw against titan-anvil-r with `--structure` sheds 40 seams the moment the settle second ends and is down to under 10% of its parts by 10 s. Not spawn spikes and not ground weight (both handled now): `pnpm sim show titan-anvil-r --stress` shows most of the hull over its rating at full thrust, because 472 kN of boosters pull through frame, dense battery and booster seams rated 1.5 to 3 kN. Titans need their own bonds (a titan frame, or armor everywhere a booster pulls) before the rule is fair to them. `titan-anvil-st` (the thinned-waist demo) not built for this reason.
- **Cost**: on that titan duel the rule adds about 20 ms a tick (11.6 ms off, ~31 ms on over 10 s), most of it while they tear apart (rebuild storms) plus the solve and `contactImpulses` on every body. Not profiled. Small robots: under 1 ms.
- Joint forces are not loads (see Deviations): a robot hanging from a rotator or a walker's legs loads no seams through the joint. Groups are solved alone.
- The averaged load is not hashed (fatigue is); it is carried over a rebuild for the robot that keeps its id, but a piece that broke off starts its averages at 0.
- Multi-cell part seams: cutting the smaller part's faces can cut that part's other seams on the same side.
- The armed kite (`stress-kite-gun`) keeps flying after it sheds a wing, but its hover script only eases off by the gauge; it does not trim for the lost wing, so it flies lopsided.
- Spring leg untested in a landing; no blueprint lands hard on one.
- The builder X-ray and `show --stress` are a free-flight solve at full throttle: no gravity load on the ground, no contact loads, no spin. A robot that only fails when it lands or turns reads clean on the bench.
- The X-ray dims robots by setting each robot view's alpha every frame; anything else that sets that alpha would fight it.

## Shared load model with the water branch (later)

The water branch's hull stress and this rule compute the same thing two ways. Water: per-column bending moment along a floating body from each cell's lift minus weight, with the body's acceleration taken out, compared to a strength from the linked rows, damaging the weaker part. Here: per-part imbalance (outside forces minus mass times the group's acceleration), flowed through the seam graph, compared to each seam's rating, tiring and cutting the seam. They could share one model:
- Water lift per cell becomes one more recorded outside force (call the same recorder, or add it in `runStructure` from `wet`), so a floating hull loads its seams like thrust does.
- The water branch's column cut check becomes the seam solve (bridges and the Laplacian, plus the lever term; diagonals would give it real bending in wide hulls).
- Keep two responses on one load: under `structure` a seam tires and snaps; in water without `structure`, the existing "damage the weaker part" stays as the hull rule.
- Its `HULL_STRENGTH * n^2` is the girder-like strength a wide section should get; adding fork 3 A's diagonals would give that from the solver instead of a formula.

## Next steps

- Fork 3 A: diagonal springs in filled 2 by 2 blocks so wide sections bend; joint loads on mount cells.
- Profile the titan case; solve big groups every other tick with 2 dt if needed (still deterministic).
- Retune titans (armor bonds are 25 kN, frames 3 kN: titans hang boosters and batteries off frames) if Logan wants it always on.
- A nanotech titan that heals a creaking waist before it goes (the mend path works on `overburn-mend`).
- Snap kill-feed line once Arena modes lands.

## Test status

- Full suite once (`vitest run --maxWorkers=2`, 218 files): 2151 passed, 7 failed. Six were lists that name every part or every flag (they now include the four new parts and `--structure`): `cli/test/parts.test.ts` (builder key rows), `cli/test/flags.test.ts` (two flag lists), `sim-core/test/partDefs.test.ts` (palette order, health table), `sim-core/test/validate.test.ts` (UNKNOWN_PART message). These are part lists, not hashes or goldens. The seventh, the structure bench test, was written while the suite ran (it read a half-saved file); it passes.
- Rerun of those five files after the fix: 68 of 68 pass.
- Full suite again at the end (after the compression, settle, mending and sound changes): **218 files, 2159 tests, all pass.**
- Typecheck clean in sim-core (with tests), cli, app. `vite build` of the app succeeds.
- `pnpm sim parts` now prints each part's seam strength and the strain gauge's outputs.

## Review fixes (2026-12-18 morning)

- Safe line: no fatigue at or under a seam's rating (fatigueStep returns 0 for ratio <= 1).
- Rated as built: the first time a part is seen under the rule, each of its seams gets a floor of BUILT_MARGIN (3) times its load on the robot as built, worst of: full thrust plus every gun's recoil, only one side's thrusters (left, right, low, high: steering), and standing on its lowest row through a 3 g landing. Kept on the part (`bondFloor`), so broken pieces keep theirs. Parts with the new `bondFuse` flag (the shear pin) keep their own rating.
- Robot against robot contacts (rams) no longer load seams (CONTACT_LOADS false): a titan ram put 1 to 2 MN through the facing columns and set off a cascade of hundreds of snaps at 13 to 14 s. Shots, debris and the ground still load seams (with all contacts off, bullets stopped snapping the kite's pin).
- Result: `pnpm sim duel titan-anvil-rw titan-anvil-r --seconds 20 --structure`: 98.9% and 100% of parts at 10 s, 65.3% and 97.3% at 20 s (before: under 10% by 10 s; rule off: 88.8% and 92.9%). Snaps still trickle from 7 s on at the top booster rows. `stress-kite-gun` against two gun drones still sheds its wing at the shear pin at 5.65 s, but leaving out contacts with non-robot bodies removes that snap: the pin goes when the tumbling wing strikes the ground or debris, not from the bullets. In the browser titan-anvil-rw still breaks apart at about 18 s (a hit on an edge booster column at 15.4 s, then a ground slam putting 220 kN through the bottom armor row).
- The self-burn demos no longer snap (overburn, pinwheel and the others are built for their own thrust now). Tests keep the old material-only case by clearing `bondFloor`.
- Duel report: a "snaps by second" line when there are more than 40 snaps.
- Commits on build/stress: 20d0a649 (floors, safe line), e47d9af2 and 104d51d9 (rams out of seam loads).
- Not done: Anvil still breaks apart at about 18 s (edge hit plus ground slam), the remaining snaps from 7 s, a bullet hit snapping a seam on camera, new damage-driven demos beyond the kite, the kite fighting on after the wing goes, show --stress and the builder X-ray still use material ratings, tick cost profile.
- Refilmed: titan (Anvil whole at 7.8 s), kitegun (wing off at the pin from gunfire), meet (12.3 to 18.3 s: rw breaks apart at 17.8 s).
