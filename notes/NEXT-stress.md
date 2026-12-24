# Stress, next build: robots that break where they are badly built

Branch `next/stress`, from main 88405283. Started from the `build/stress` prototype (squashed in as the first commit) and reworked: new solver, new strength rule, rams counted, four prototype parts dropped. Off by default, as before.

## Retune, 2026-12-23 (read this first)

Everything below this section with a number in it was measured with a solver bug (a part's own cells counted as loose pieces; see `NEXT-all.md`) and at 1500 N per point of health. With the bug fixed I measured again at 1500, 2000 and 2500 and picked **2000**.

| Titan (30 s, rw vs r, seed 1) | Bench, full throttle, 1500 / 2000 | Snaps at 2000 | Parts left, rule on | Rule off | What breaks |
| --- | --- | --- | --- | --- | --- |
| Anvil | 115% / 86% | 45 and 5, first at 14.3 s | 86% and 88% | 95% and 92% | Outer booster rows in the first ram |
| Juggernaut | 32% / 24% | 69 and 220, first at 22.3 s | 88% and 89% | 100% and 100% | Front armor column in the ram |
| Mirage | 154% / 116% | 25 and 25, first at 3.9 s | 100% and 100% | 100% and 100% | Propeller to propeller seams at the wing tips |
| Palisade | 426% / 320% | 9 and 5, first at 22.7 s | 13% and 13% | 13% and 13% | A few propellers late (it has mostly come apart by then, rule or not). Its spine is over 100% only on the bench |
| Woodpecker | 106% / 79% | none | 73% and 73% | 73% and 73% | Nothing |
| Hive | 47% / 35% | none | 108% and 105% | 108% and 105% | Nothing |
| Shatter | 32% / 24% | none | 14% and 16% | 14% and 16% | Nothing |
| Bastion | 0% | none | 100% and 100% | 100% and 100% | Nothing |

- Why 2000: at full throttle no titan but Mirage and Palisade has a seam over 100%, and the thin demo wing still snaps (5.9 s, was 3.6 s) while the braced one holds (53%).
- Why not 2500: Anvil kept the same parts in the fight (86% and 88%), and the thin wing took 10.5 s to go.
- What is left is rams: Anvil's and Juggernaut's fronts tear when they hit. That is `CONTACT_SPREAD`, not strength.
- **A hurt part keeps at least a quarter of its strength** (`HURT_HOLDS`, 2026-12-24). Logan saw Anvil rebuild its wall and lose it again at once. Repair makes a part at 1 percent health, and strength followed health all the way down, so new wall held 1 percent. Anvil rw against r, 90 s, snaps on parts just rebuilt / all snaps: seed 1 53/133 before, 7/27 after; seed 2 77/156 before, 17/40 after. Parts left at the end are about the same. The table above is from before this.
- Juggernaut's front does not change with it: its snaps are all on original parts in the ram.
- Not fixed: about 29 percent of rebuilt parts land touching only one neighbor. The repair scripts could fill holes with two or more neighbors first.
- One seed and 30 s each: enough to pick a scale, not a verdict on who wins.

## How it works (plain words)

- Turn on the world rule `structure`. Every seam between two parts now carries a load: thrust, weight, recoil, hits, landings, and rams by other robots.
- How the load is worked out, in one picture: cut the robot along any straight grid line. Whatever is on one side of the cut hangs on the faces in that cut, so those faces carry everything on that side: its push and its twist. That part is exact (plain statics). How the faces in one cut share the twist is the one guess, and it is the beam one: like a plank, the far edges pull hardest, so a cut twice as wide holds about four times the bending.
- What a seam holds comes from its two parts, never from the robot: each face holds what the weaker of its two parts holds, which is that part's health times 2000 N (a frame 120 kN, an armor plate 500 kN, a booster 50 kN, a propeller 30 kN). A damaged part holds less, down to a quarter of that (a frame at half health holds 75 kN). A part def can set its own `bond` (N per face) to override; none does.
- Under what it holds: nothing happens, ever (no hidden clock in 30 minute duels). Over it: the seam tires as (load ratio)^4 and cracks show (150%: snaps in about 4 s, 200%: about 1.3 s). Past 250%: it snaps at once. A snap cuts that seam and the robot splits there, like a decoupler, and the piece flies off still burning. Parts lose no health from stress.
- What you see: the X-ray (View menu) marks only the seams at 65% of what they hold or more, over the robots as they are (yellow at 65%, orange at 100%, red from 150%); cracks show on the hull with it on or off; a snap flashes, sparks, shakes and cracks (sound). The builder has the same X-ray (a button over the board) on a bench solve at full throttle, and `pnpm sim show <bp> --stress` prints the same thing as a digit grid with warnings.
- What it means for building: put engines near the mass they push, keep long arms short or make them wider, do not hang big engines off thin necks, and do not put fragile parts (sensors, propellers, energy cells) in the middle of a load path.

## Design choices and what I rejected

### How other games and tools do it (the 20 minute survey)

| | How it works | Fit for welded cells at 60 Hz |
| --- | --- | --- |
| Kerbal Space Program | Every part is its own rigid body; neighbors are joined by physics joints (PhysX) with a break force and break torque set by the attach node size. The engine solves the joints every step, so the load is free, but rockets wobble ("noodle rockets") and big ships cost a lot (one body and joint per part). Autostruts were added to stop the wobble. | No. Our robots are one Rapier body per rigid group on purpose (titans have 3000 parts; 3000 bodies and joints would be far too slow and wobbly), so there are no joint forces to read. |
| Besiege | Same family as KSP: Unity joints between blocks with a break force; braces add extra joints. | No, for the same reason. |
| Poly Bridge | A truss: each beam is a spring, solved for its axial force; stress is force over strength, red at 100%, breaks over it. | Partly. A pin-jointed truss needs diagonals to hold bending, and our 1-wide arms have none (they would fold for free). |
| Structural engineering software | The direct stiffness method: frame elements with axial, shear and bending stiffness, a big sparse solve (K u = f). The rigid body spring model (Kawai) is the version for blocks glued along faces, which is exactly our grid. | Correct but expensive: about 9000 unknowns on a titan, poorly conditioned (long thin parts), needs many conjugate gradient iterations or a factorization that has to be redone after every split. I estimated 10 to 20 ms a solve on Anvil. |
| Hand method: method of sections plus beam bending (Ritter, Navier) | Cut along a line; the free body on one side gives the exact total force and moment the cut carries; the beam rule (plane sections stay plane) shares it over the cut. | Yes. On a grid every cut is a grid line, every piece's totals are exact, and one union-find sweep per direction gives every piece of every line in about the number of cells and faces. Chosen. |

- The old prototype used a resistor grid (Laplacian) plus an exact rule only for 1-wide bridges. Its flaw: wide parts never bent (a wide waist could not fail by bending and its moment went nowhere), and it needed 32 conjugate gradient iterations a tick (part of its 20 ms on titans). The method of sections handles 1-wide and wide the same way and has no iterations.
- What the sections method gets wrong: how load spreads inside one cut is the beam guess, so a short deep part with a point load reads smoother than it is. Two pieces joined in a ring read as one beam section (a frame with a hole bends like an I-beam: right in spirit). Joints (rotators, pistons, wheels) pass no load to the body: each rigid group is solved alone (unchanged from the prototype).

### Strength

- Strength from health, not a new number per part (a reviewer's worry was "a second balance number on every part"). Tougher parts hold more, fragile ones less, and damage weakens seams on its own, so a shot-up root is weaker. The prototype's "rated as built" floor (every seam at 3x its own robot's loads) is gone, as asked: it made any design safe.
- The scale, 1500 N per point of health, is the one knob. I tried 500 first: every titan broke (Anvil shed half its parts in 30 s, mostly in its first ram; Palisade, Mirage, Hive, Woodpecker failed on the bench). At 1500 Anvil fights as it does with the rule off (30 s: 88.4% and 90.3% of parts left against 87.9% and 92.2%), and only titans with a real weak spot change (see the titan table). Every non-titan blueprint sits at 40% or less on the bench.
- Tension and shear count, compression does not (crushing stays crash damage's job, and a robot standing on the ground would otherwise load its bottom row with its whole weight).

### Rams and hits

- Robot against robot contacts count now (the prototype left them out). But Rapier meets bodies as perfectly rigid, so a ram is all delivered in one tick: at first a titan ram read 250 kN on one armor seam and both titans came apart. Now every contact is spread over 0.5 s (`CONTACT_SPREAD`) before it loads seams: an impulse J reads as a push of J / 0.5 s fading over about that long; standing on the ground reads in full. Loads are also averaged over 0.25 s as before (recoil does not tear a gun's own tower off).
- Titan rams still tear the front edge off a titan (Anvil at 14 s, Juggernaut at 22 s: 100 kN to 1.9 MN on the front column, a few hundred snaps on Juggernaut, but its parts stay alive as pieces). That is the "a ram can break a wing off" case at titan scale.

### Parts

- No new parts. Dropped the prototype's girder (a strong light frame: frame vs armor already gives light and weak vs heavy and strong), shear pin (a weak seam: a decoupler already drops a piece on command), strain gauge (a sensor of stress; see next steps for a generic output instead), and spring leg (untested). Nothing to add to a robot to keep it whole: no housekeeping parts.

### Cost

- Union-find sweeps are planned once per shape and replayed per solve (only sums, no finds), each robot solves 10 times a second (`STRIDE` 6, staggered by robot id) on the forces of those ticks averaged, destroyed parts are masked out without a rebuild, the graph is rebuilt at most on a robot's own solve tick, and contacts are read only from parts on the outside of a group (a titan's inside is most of its colliders).

## What works

- `stress-wing`: a 1-wide, 31 m wing on a stand (a small battery and armor body), eight boosters on top of each tip pushing down, so the push presses the stand into the ground and it stays put. It lights its tips at 2 s; on the ground the roots read 208%, crack, and both wings snap at the root at the same tick, at 3.58 s, and fall off burning. `stress-wing-braced` (the same wing with a second row of frames between the tips and the body) holds. Headless: `pnpm sim run stress-wing --structure --seconds 8 --x -100 --y 3` lists the two snaps; `pnpm sim duel stress-wing stress-wing-braced --structure --seconds 20` shows only the thin one snapping.
- The bench solve answers before you build it: `pnpm sim show stress-wing --stress` says 155% at the roots (free flight: the bench has no ground, so the robot's own inertia takes some of the push; on the stand it is 208%), the braced twin 71%. The builder X-ray shows the same (seams over 100% blink).
- Anvil's weak spot is found and it is real: its top booster blocks are six 6-high stalks of side-firing boosters (`p` and `q`, booster backs do not attach) each held by one face on the frame row below. At full side thrust they read 115% (at 500 N/health they snapped the moment they fired).
- Woodpecker, a 150 m long hull three cells high, cracks in two places in its first two seconds (dense battery to small reactor seams at 113 kN of 45 kN). That is Logan's "crack down the middle", on a stock titan.
- Ordinary robots never notice it: gun-drone vs enemy-gun-drone, armored-car vs big-drone, hunter-drone vs enemy-walker, enemy-armored-gun-drone vs gun-drone, 60 s each with `--structure`: zero snaps, real fights (94% to 100% of parts left).
- Damage and stress work together: a frame at a quarter health holds a quarter (test), and in titan fights shot-up parts at a few percent health drop off under small loads instead of hanging on.
- Rule off: no structure code runs, no hash changes (see Hashes).
- Tests (`sim-core/test/structure.test.ts`, 11): exact cantilever root (the root face of a 1-wide arm holds exactly 6 M plus its shear), wider is stronger (two rows: twice the weight at half the ratio), strength from health and damage, fatigue curve, stress-wing snaps at the root twice the same way and the braced twin holds, rule off, bench solve, a damaged root gives way, mending (kept from the prototype), replay round trip.

## What is weak or broken

- No small-robot fight breaks a wing. At 1500 N/health, a gun drone's shots kill the boosters (25 health, full shell damage) long before they wear down the frames at the root (60 health, a quarter of shell damage), so losing engines lowers the load instead. `stress-hawk` (a wing that hovers on its tip boosters, roots at about 70% at hover) lost its boosters and fell, twice; no snap. So at this strength, combat stress is a titan thing (rams) and a damaged-part thing; for small robots it is a builder constraint.
- Rams between titans are still the roughest part: a titan pushing another at full thrust presses hundreds of kN into a few front cells for seconds, and the front column tears (Juggernaut 288 snaps at 22 to 24 s). Whether that should be softer is a call for Logan (longer `CONTACT_SPREAD`, or count only the part of a contact over what crash damage already takes).
- Woodpecker loses most of its parts under the rule (23% left at 60 s against 62% to 69% without). Fair by the physics (a very long, thin hull), but it changes that titan a lot.
- Anvil-rw went out of bounds at 47 s in the 60 s run (the rule-off run is a draw at 84% and 90%). It took 20 snaps in its first ram at 14 s and fewer after; I did not look at why it then flew off the map.
- Joints pass no load: a turret's recoil, a walker's legs, a hanging arm on a rotator load nothing in the body (from the prototype).
- The bench solve (builder X-ray, `show --stress`) is every thruster at full at once, whole, no gravity, no contacts: pessimistic for robots with opposing thrusters (Anvil's left and right side blocks cancel as a robot but each stalk still bends), blind to landings, rams and spin.
- The browser: I could only check that the app loads a structure duel with the X-ray on with no console errors, and that the seams list fills in. The headless browser would not advance the app's own frame loop at all (it stays at tick 1 even on a stock gun-drone duel, so it is the headless setup, not this rule), so the X-ray, cracks and snap effects were not watched moving in this build. They are the prototype's code, unchanged except the hover text.
- The contact spread state and the averaged loads are not hashed (fatigue is). A replay from the start reproduces them; a mid-run snapshot restore would not.
- A snap cuts the smaller part's faces on that seam; for two multi-cell parts that can cut more than the one seam (from the prototype).
- The 60 s titan table was measured at commit eeab94b5 (solving 20 times a second, contacts from every collider). The later commits change when solves happen and which colliders are read, so exact snap times differ now; Anvil, Bastion and Juggernaut at 30 s were rerun on the final code (cost table).

## Titans under the rule (60 s, rw vs r, seed 1, at eeab94b5)

| Titan | Bench at full thrust | Rule on (parts left, a and b) | Rule off | Where it breaks and why | Fair? |
| --- | --- | --- | --- | --- | --- |
| Anvil | 115% | a out of bounds at 47 s | draw, 84.3% / 90.1% | Front edges in the first ram at 14 s (booster rows at 100 to 127 kN); damaged boosters dropping off after. The 6-high side-thrust stalks at the top are at 115% at full side thrust. | Mostly. Recommendation below. |
| Bastion | 0% (no thrust) | 99.8% / 99.8%, no snaps | | Nothing. | Yes |
| Hive | 80% | 99.4% / 95.5% | 99.4% / 97.5% | A few prop rows late in the fight (propeller to propeller seams). | Yes |
| Juggernaut | 42% | 99.7% / 99.7% | | Its ram at 22 s: the front armor column at up to 1.9 MN (288 snaps, pieces stay alive). | Debatable (see rams) |
| Mirage | 148% | 95.6% / 98.0% | 99.1% / 97.7% | Rows of propellers hanging off the fab bays shed at 2 to 8 s (44 kN on 22.5 kN propeller faces). | Yes: rows of fragile props carrying a whole wing's lift |
| Palisade | 426% | 48.3% / 55.4% | 57.8% / 34.7% | A 200 m tall spine one cell wide (frames, thrusters and decouplers, ten pods stacked). | Yes, it is the textbook thin tower |
| Shatter | 95% (a decoupler to radio seam) | b's core destroyed at 45.8 s | | A few gun mounts. | Not checked against rule off |
| Woodpecker | 97% | 23.1% / 23.3% | 62.3% / 69.4% | Cracks in its 150 m long, 3-high hull at 1.3 s, then keeps breaking for 10 s. | Physically yes; big change |

### What Anvil would need (not done, as asked)

- Tie the top of its two upper side-thrust booster blocks (`p` at x 8 to 14 and `q` on the right, rows 28 to 33) to something above them: a frame row at row 34 in place of the `l` boosters there, or turn row 33 of each block into frames. Then each 6-high stalk is held at both ends like the blocks below it (rows 22 to 26 sit between two frame rows and read low), and its root moment drops by about four.
- Its front columns take the ram: armor plates on the outer column hold 375 kN a face, boosters 37.5 kN. A column of armor in front of the outer booster rows would take the first hit.
- Check with `pnpm sim show titan-anvil-r --stress` (the stalks are the `!` cells at the top left and right).

### Could stress take over from crash damage (World.contactCrash)?

- Partly, and I would not do it yet. Crash damage spends a hit's energy as health on the parts that touched; stress turns the same contact into seam loads that can tear pieces off. They answer different questions (is the part crushed, does the robot hold together), and stress ignores compression on purpose, which is exactly what a head-on crash is.
- What could move: the "a wing hits the ground and comes off" and "a ram tears the front off" cases, which stress now does physically. What should stay: crushing (compression), and damage to the part that was hit.
- The hard part is the one above: rigid bodies deliver a hit in one tick, so stress needs a contact spread and crash damage needs its springs in series (`crashLoad`); one shared model of how hard a hit is (from `contactWork`) could feed both. That is the step before any takeover.

## Cost

- The rule's own time per tick (`ROBOTS_STRESS_TIME=1`, CPU time of `World.runStructure`, see below), and the duel's whole time per tick with and without it. The machine was shared and loaded (load average 6 to 12) the whole session, so wall-clock times swing up to 4x between identical runs; CPU time is the fairer number.
- Old prototype (from its notes): about 20 ms a tick extra on the Anvil duel (11.6 ms off, about 31 ms on).
- This build, 30 s duels, rule's share of the world step (thread CPU time, `ROBOTS_STRESS_TIME=1`):

| Duel | Rule's share of the step | Parts left on / off at 30 s |
| --- | --- | --- |
| titan-anvil-rw vs titan-anvil-r | 23.7% | 88.4% and 90.3% / 87.9% and 92.2% |
| titan-bastion-rw vs titan-bastion-r | 21.0% | 99.9% and 100% / same |
| titan-juggernaut-rw vs titan-juggernaut-r | 16.1% | 99.7% and 100% / same |
| gun-drone vs enemy-gun-drone (60 s) | 12.0% (0.11 ms a tick; step 0.90 ms on, 0.77 off) | |

- Absolute numbers: on the quietest Anvil run of the session the rule-off duel took 2.35 ms a tick, which would put the rule at about 0.7 ms a tick (its share is about 31% of the rule-off step). The machine's load average was 6 to 12 the whole time and even thread CPU time swung (the same rule-off Bastion duel read 11 ms and 17 ms), so I did not get a clean absolute figure. The target was under 1 ms on a titan duel: probably met on a quiet machine, not proven.
- Where the time goes now (profile, Bastion): rebuilding the graph after the robot is rebuilt (Bastion keeps making drones), the solve's per-seam bookkeeping, replaying the sweeps, and reading contacts, in about equal parts. The section math itself is not the cost.
- What brought it down: plans made once per shape (the sweeps cost 1.7 ms a solve on Anvil before, 0.55 after), solving 10 times a second, no rebuild for a destroyed part, rebuilds only on the robot's solve tick, contacts from outer parts only, and per-part strengths in typed arrays.

## Hashes

- Rule off: nothing changes. `determinism.test.ts`, `golden.test.ts` and `hashes.test.ts` pass unchanged. `pnpm sim duel titan-anvil-rw titan-anvil-r --seconds 30` gives `hash: c74d3164` on main and on this branch (checked again on the final code).
- Rule on: hashes are new (the rule hashes its seams' fatigue), and differ from the old prototype's.
- Full suite once at the end (`vitest run --maxWorkers=2`): 218 files, 2160 tests, all pass. Typecheck clean in sim-core, cli and app.

## How to try it

Start the dev server from this branch's worktree (`/home/logan/.t3/worktrees/Robots/t3-d8e99c9a-c86366f66df52ff1`): `cd packages/app && pnpm dev --port <port> --host`, then open `http://100.91.244.73:<port>/` plus the address below. Duels open paused: Space plays, `.` steps, `/` toggles the X-ray.

1. Thin wing vs braced wing: `/?duel=stress-wing,stress-wing-braced&xa=-30&xb=30&structure&xray`
   - Both stands sit on the ground; the camera follows the left one (the thin wing).
   - 0 to 2 s: seams blue (only their own weight).
   - 2 s: the tip boosters on top of the wings light, pushing down. On the left stand the wing roots (where the wing leaves the body, the seams 2 to 3 m out from the middle) go white-hot then red; the braced twin goes yellow at its body.
   - 2 to 3.5 s: cracks at the left roots (hairline, then wide and glowing), groaning sound.
   - About 3.6 s: both left wings snap at the root at once and fall off still burning. The braced twin stands.
   - Not watched in a browser this session (see weak points): times are from the headless runs.
2. Titans ram: `/?duel=titan-anvil-rw,titan-anvil-r&structure&xray`. Around 14 s they meet: the front edges light up red and the outer booster rows tear off. Compare without `&structure`.
3. Woodpecker cracking down the middle: `/?duel=titan-woodpecker-rw,titan-woodpecker-r&structure&xray`, first 2 s: two cracks in each long hull, then pieces drop for 10 s.
4. Builder: open `stress-wing` from the library, press X-ray over the board: the roots blink red (155%). Open `stress-wing-braced`: no blinking. Delete the bracing frames by hand and watch it start blinking. Open `titan-anvil-r`: the stalks at the top blink.
5. Sandbox: toolbar, Sandbox menu: "Structure: seams crack and snap" and, in the View menu, "Stress X-ray". Hover a seam for its numbers.

Headless:
- `pnpm sim show <bp> --stress`: the bench grid and warnings.
- `pnpm sim run stress-wing --structure --seconds 8 --x -100 --y 3`: the snaps.
- `pnpm sim duel titan-anvil-rw titan-anvil-r --seconds 30 --structure`: snaps by second at the end of the report.
- `ROBOTS_STRESS_TIME=1` before any `pnpm sim` command prints the rule's own time per tick.

## Next steps

- Decide with Logan (strength is retuned, see the top): how soft rams are (`CONTACT_SPREAD` 0.5 s). Both are single constants in `structure/structure.ts`.
- Watch it in a real browser (the X-ray and snap effects on the new solver, and the stress-wing timing).
- Joint loads: put each joint's force on its mount cell (from the joint's anchor and the child group's acceleration), so turrets, legs and hanging arms load the body.
- A generic `stress` output on every part (its worst seam's load ratio) in place of the dropped strain gauge, so a pilot script can throttle by it with no extra part.
- Anvil retune as above, then the RW vs R twin bar under the rule.
- One shared "how hard was this hit" model for crash damage and stress (see above) before any talk of stress replacing crash damage.
- A titan-scale cost profile on an idle machine.
