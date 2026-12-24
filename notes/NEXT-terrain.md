# Next build: terrain (flat dirt you dig, drills worth using)

## Changed 2026-12-23, after Logan played it (read this first)

Anything below about a 4 m wide bore, a 2 m reach, or the mole and leech timings is the older drill.

- **The bite matches the part.** A drill cuts 2 m wide and 1 m deep: what its tip touches (it was 4 wide, 2 deep). `terrainDps` doubled to 480 so tunnelling is not hopeless. A robot part still takes 0.25 s.
- **You see what is being ground** (`DrillsView.ts`): the bit turns, the dirt cells under it darken and throw grit, and the part being ground heats, cracks and shakes.
- **Hard landings dent dirt** (`Terrain.dent`): only above 8 m/s into the ground, 4000 J a cell, at most 5 deep. A 12 kg car only cracks it; Bastion dropped from 25 m digs 401 cells and loses no parts.
- **Leech and mole carry two drills** (side by side, stacked) so they fit in their own holes.
- **The mole is weaker.** Against the burrow it wins at x 100 (89 s) and draws at x 60 and x 200; the old one won at all 13 distances. The leech still wins at x 10, 40, 60 and 100 against the armored car, and draws at x 20.

Branch `next/terrain`, from `main` at 88405283. Started from `build/terrain` and cut it down to what Logan kept.

## How it works

- **A separate world option.** Plain worlds are untouched. `--terrain flat` (CLI) or `?terrain=flat` (app) puts a band of dirt where the plain ground was: 2 km wide (x -1000 to 1000), 40 m deep, its top at y 0 like the plain ground, 2 rows of bedrock under it. `flat:w1200:d30` changes the size.
- **Square 1 m tiles, no physics on them.** A cell stands until something destroys it. Nothing falls, slides or collapses, whatever is under it. Dig under something and it floats (the world is implicitly 3D: a tunnel is a slice of one).
- **What digs:**
  - Drills grind the cells in front of their tip: a dirt cell in a quarter second, a 4 m wide bore.
  - Blasts carve craters (their own damage and radius, times dirt's 1.5).
  - Shells chip the cell they stop on.
  - Lasers barely scratch it (a cell a second, for 2400 J/s).
  - Bedrock takes nothing.
- **What dirt does:** it blocks sight (sensors cannot see through it) and covers from blasts, as the old terrain boxes did. Wheels drive on it; a hole is a hole, a car drives into it.
- **Dirt bombs fill.** The mud bomber's bombs fill a 3.5 m ball of air with dirt where they burst, never over a robot. The dirt stays there as tiles, in the air too.
- **The look:** dirt tiles, lit on edges that face air, cracked when worn. Hot chips fly where a drill grinds a part. Behind every cell that was ever dirt (dug, blown out, or a dirt bomb's lump shot away) you see the dark dirt it was cut from. Air that never held dirt shows the sky.
- **Drill damage is time, not damage.** A drill grinds through any part of another robot in 0.25 s at full power, armor included: it takes the part's full health over that time (`partSeconds` in `drill.json`). It grinds one part at a time: the nearest part on its lines out of the tip, one line per meter of its width (4 for the drill), 2 m reach. Staying on is what counts.
- **Sandbox brush:** on a dirt world the world bar gets Dig, Fill (dirt) and Brush (size). Logged in replays. The Sandbox menu has a Ground block (plain or dirt) and Save ground.

## Design choices and what I rejected

- **Kept from build/terrain:** the grid (1 m cells in 32 by 32 chunks), greedy meshing into a few fixed boxes per chunk, remeshing changed chunks once a tick in index order, the grid ray for sight and blast cover, the drill part and behavior, the dirt bomb (`fill` on an explode spec), the brush, burrow, mole, mud bomber.
- **Removed:** sand, hills and every generator but flat, ramps, rubble, collapse and the arch rule, hard landings chipping the ground, quakes, the mason and its `pour` behavior, the sand bomb and sandbomber, the rangefinder and the hugger, rock, concrete, girder, topsoil and skystone, the `terrainFactor` and `terrainRadius` blast fields, the grapple rebinding to a remeshed chunk. Code changed under `packages/`: about 2300 lines against the prototype's 4100; `sim-core/src/terrain/` is 700 lines against about 1600.
- **Materials:** dirt and bedrock only. Still a data table (`materials.json`), so another material is a row.
- **Drill, per part, not per cell (Logan's words).** I considered "a fixed time per cell of the part" (a 3 by 3 reactor taking 9 times as long). Per part is simpler and what Logan said; the catch is that big parts (reactor, cannon, fab bay) die as fast as a frame. Flag if that feels wrong.
- **0.25 s per part.** The laser is 600 a second now (the topic's 150 is from before Logan's 4 times). At full power a laser kills a frame in 0.1 s and an armor plate in 1.7 s, at 2400 J/s, from 300 m. The drill: any part in 0.25 s, at 200 J/s, from 2 m. So:
  - on armor, staying on is about 7 times the laser;
  - on bare frames the laser is faster (10 a second against 4), but costs 12 times the energy;
  - brushing past for 0.1 s takes 40% of one part.
  So the drill is the best damage in the game on anything armored, and nothing on a robot it cannot stay on.
- **One part at a time.** One ray per meter of the bit's width, the nearest part wins. Otherwise a drill touching two parts would grind twice as fast, and "a part every 0.25 s" would not be true. (The prototype's two rays, and my first three, left a 1 m column under the bit's middle that was never ground; the leech sat on it.)
- **Dark dirt behind every cell that was ever dirt.** Logan said "dark dirt background behind anything dug with earth above or beside it; open sky where nothing is above." In a flat world every dug cell has earth above or beside it, so "was ever dirt" gives that, with one rule and nothing to compute about columns. A crater open to the sky shows dark dirt behind it (the far side of the bowl, in 3D), not sky. The one odd case: a dirt bomb's lump in the air, shot away, leaves a dark patch in the sky where it was. I think that is right for "implicitly 3D", but say if you want sky there.
- **Lasers barely dig (beam factor 0.1).** At 0.3 a laser dug a cell in 0.33 s, faster than the drill. Now a laser takes a second a cell: a burrow can be dug out, slowly.
- **Mole kept its script**, with two changes and no engine change for it: a new param `bore` (its push underground, now 5 m/s; it was a fixed 2), and it blows its charge when held up only within 4 m of the enemy (it was 12 m: held up 10 m short, the charge killed only the mole).
- **The demo drill robot is a drone (leech), not a car.** A car can only reach what is on the ground beside it and gets pushed off; a drone can sit on anything, and its weight presses the drill in. It is 4 m wide so it fits in its own 4 m bore and sinks into the hole it makes.

## What works

- **Hashes:** plain worlds give the same hashes as main (golden, hashes, determinism tests pass; a titan duel gives de9e4f14 on both). Terrain worlds are deterministic (`determinism` on the mole, the leech, and a replay test that carves and paints).
- **Mole against burrow, flat dirt:** the mole wins at every distance from x 60 to x 400 (cores 120 to 800 m apart): 13 of 13 distances tried (60, 70, 85, 95, 100, 110, 125, 150, 175, 200, 250, 300, 400), and 9 of 9 again after the drill fix below. Seeds change nothing (neither robot uses randomness), so the distance is the only thing varied. It dives under smoke, tunnels at 7 m, and kills the burrow from below (its drill grinds up into it; at some distances its charge finishes it). Times: x 100 in 42 s, x 250 in 98 s.
- **Burrow** digs its foxhole in about 3 s, as before.
- **Leech** (new, `blueprints/leech.json`): a 27 kg drill drone. It flies over the nearest enemy its radar sees, waits until it is nearly still over it, comes down drill first, and once the drill bites it holds on with part of its weight. It grinds straight down through an armored car's roof, a part every 0.25 s, to the core. Duels against the armored car: it kills the core at every distance tried, x 10, 20, 40, 60, 100, in 22 to 41 s (most of that is flying there).
- **Mud bomber** fills 144 cells in 60 s against a car; the dirt stays where it lands.
- **Wheels** cross chunk seams at 17 m/s without catching; a car driven into a 6 m wide, 4 m deep pit drops in nose first and stays there.
- **Titans on dirt** (Anvil RW against Mirage RW, 60 s): 126 cells blown away, no errors.
- **App:** loaded headless (no screenshots) on my own server: mole against burrow (92 s at 4x), titans, mud bomber, and the Dig and Fill brushes, with no exceptions or console errors.
- **Tests:** `sim-core/test/terrain.test.ts`, 14 tests: the recipe, round trips, no grid on a plain world, craters in the hash, dirt bomb mounds, a cell dug under the ground leaves what is over it standing, a robot in a tunnel is not "fell", spawning on top, replays with carving and the brush, sight, lasers boring, and the drill through an armor plate in about `partSeconds`.

## What is weak or broken

- **The leech dies to anything that shoots.** It is a 27 kg drone with no armor: the truck, the gun drone and the laser tower kill it in 1 to 8 s. It shows the mechanic; it is not a fighter. Against a moving target it has only met the tumbler (which spins end over end on thrusters, no guns): it took 20 of 39 parts in 60 s, got shaken off once at 23.7 s, came back at 51.7 s, but did not kill it.
- **Mole under x 60 is unreliable:** 4 of 6 (x 30, 40, 45, 50 win; 35 and 55 lose). Close up it is still diving when it arrives, and its tunnel breaks into the burrow's foxhole from the side, so the burrow sees down it and lasers it. Deeper tunnels (12, 16 m) and a deeper aim under the target (5, 6 m) were worse.
- **A drill grinds a big part as fast as a small one** (see design choices).
- **Grapple hooks in the dirt let go when their chunk is remeshed** (any cell in that 32 by 32 chunk dug). The prototype rebound them; I dropped that, since the grapple is being replaced by the rope.
- **Not checked:** a terrain hash across hopper machines; a long titan tournament on dirt; how titan pilots cope (they assume flat ground at y 0, which this is, so it should be fine); the Save ground button (kept from the prototype, not tried).
- **One headless run hung once** while I drove the brush over the DevTools protocol, the first time after loading the builder page. I could not make it happen again in three tries (Dig, Fill, Dig then Fill). Worth a look if you see the page freeze when painting.
- The parts sprite sheet comes from the prototype as it was: every frame main has, unmoved, plus drill, dirt bomb and the removed parts' frames (rangefinder, mason, sand bomb). The prototype edited the sheet by hand, so `packages/app/scripts/gen-placeholders.ts` has no drill or dirt bomb: regenerating the sheet drops them.
- No design doc changed (`docs/design/`): the drill, dirt bomb and terrain are not in `02-parts-and-blueprints.md` yet.

## Cost (tick time)

- **Plain worlds:** the same code paths as main, gated on a grid existing.
- **Titan duel, 60 s, three runs each** (Anvil RW against Mirage RW, `--bounds off`): main 8.9, 8.6, 6.3 ms a tick; this branch on plain ground 5.0, 7.3, 7.3 ms; on dirt 5.5, 8.8, 4.4 ms. The laptop was loaded (load average 6.5), so these say "no visible difference" and nothing finer.
- **The terrain's own costs, measured directly:**
  - an empty dirt world steps at 0.040 ms a tick against 0.029 ms for an empty plain world;
  - remeshing one changed chunk takes 0.06 ms (a drill digging changes about one chunk a tick);
  - a blast crater plus its remesh takes 0.1 ms;
  - building the world (generating and meshing 2 km of dirt) takes 140 ms, once;
  - a 300 m sight ray through the grid takes 9 µs, and a line wholly above the highest dirt skips the walk.
- **Small duels on dirt:** mole against burrow runs at 0.14 to 0.21 ms a tick, mud bomber against car 0.30 ms.

## Hashes

- **No existing hash changed.** `determinism.test.ts`, `golden.test.ts` and `hashes.test.ts` pass untouched. A plain titan duel gives de9e4f14 on main and on this branch.
- Test files I changed: part lists in `partDefs.test.ts`, `parts.test.ts` and `validate.test.ts` now include drill and dirt bomb. These are part lists, not hashes.
- Full suite (`vitest run --maxWorkers=2`, at c6b1026d): 218 files, 2163 tests, all pass. After the last drill change (f3be3222) I reran the terrain, determinism, golden and hashes tests (54 pass), not the whole suite.

## How to try it

Start a dev server from this worktree (5180 is your own; 5190, 5191 and 5210 were taken):

```
cd /home/logan/.t3/worktrees/Robots/t3-04423cf6-0448d27356b4418b
systemd-run --user --unit=terrain-try --working-directory=$PWD/packages/app --setenv=PATH="$PATH" pnpm exec vite --port 5234 --strictPort --host 0.0.0.0
```

Stop it with `systemctl --user stop terrain-try`. Then (press Space to play; duel pages start paused):

1. **Mole against burrow:** http://100.91.244.73:5234/?duel=mole,burrow&terrain=flat&xa=-100&xb=100
   - 0 to 3 s: the burrow drills its foxhole straight down.
   - 0 to 7 s: the mole dives under its smoke. Follow it (it is "yours"): the tunnel opens behind it, dark dirt behind the bore, sky above the ground.
   - About 35 to 42 s: it reaches the burrow and grinds up into it from below. The burrow never sees it.
2. **Leech (the drill drone):** http://100.91.244.73:5234/?duel=leech,armored-car&xa=-60&xb=-40
   - It climbs, flies over the car, and comes down drill first.
   - Watch the car's armor go a part every quarter second, straight down through the roof, chips flying at the bit. Its core goes at about 22 s.
   - Or in a sandbox: deploy `leech` in the air, then an `armored-car` on the enemy team nearby.
3. **Mud bomber:** http://100.91.244.73:5234/?duel=mudbomber,car&terrain=flat&xa=-100&xb=100
   - From about 10 s, each pass leaves lumps of dirt where the bombs burst, some hanging in the air.
4. **Digging by hand:** http://100.91.244.73:5234/?duel=car,car&terrain=flat&xa=-20&xb=20
   - Click Dig in the world bar and drag through the ground under a car: it stays up until there is nothing under its wheels. Then dig a tunnel under the surface: the roof floats.
   - Fill puts dirt anywhere, in the air too. Brush sets the size. Esc stops.
   - Or in the sandbox: Sandbox menu, Ground: dirt (the page reloads).
5. **Titans on dirt:** http://100.91.244.73:5234/?duel=titan-anvil-rw,titan-mirage-rw&terrain=flat
   - Craters where shells and missiles land, from about 30 s.

CLI:

- `pnpm sim duel mole burrow --terrain flat --x 100`
- `pnpm sim flash mole burrow --terrain flat --x 250 --logs`
- `pnpm sim run leech --x -80 --y 8 --seconds 30 --drop armored-car@0:-60,2:enemy`
- `pnpm sim duel mudbomber car --terrain flat --x 100 --seconds 60`
- `pnpm sim terrain show flat:w600:d20`

## Next steps

- **Your call on drill time per part** against per cell of the part, and on 0.25 s.
- **An armored leech**, or a leech carried by something that can take fire: today it only works on targets that cannot shoot it.
- **The leech against a moving target**, and against a target that fights back.
- **Mole up close (x 30 to 55):** dive steeper when the enemy is near, so it is at depth before it arrives.
- **Titans with drills:** only after the small robots feel right (your rule).
- Put the drill, the dirt bomb and the terrain option in `docs/design/02-parts-and-blueprints.md` once you keep it.
