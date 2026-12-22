# NEXT: dock, one universal docking port

Branch `next/dock`, built on `build/combine` (ee138f73), which sits straight on main 88405283. Not merged, not pushed.

## How it works (plain words)

- There is one new part, the **dock port** (`dockport`): a flat 1x1 block with a blue magnetic face on one side. It replaces the four combine parts (socket, plug, heavy socket, heavy plug). Any port docks with any other port, like Kerbal's.
- A script (or a key) sets `latch` on a port. When two latched ports on different robots get within 4 m, their magnets pull them together and turn the faces against each other. Close, square and slow enough: CLANK, the two robots are one robot.
- **Who hosts: the heavier robot.** Equal mass: the older robot (lower id). The host's scripts drive the combined robot; the lighter robot's core goes to sleep, and its parts answer to the host port's tag (`bay1.lift`). That is the only rule, and it reads as "the big one carries the small one".
- While docked it is one robot in every way: one energy pool (a docked drone's battery fills from the carrier's reactor), one repair tank (the carrier's script can heal the drone's parts), one body.
- **Letting go:** `release` on either port, or shoot a port off. The robot splits at the seam and the sleeping core wakes as the robot it was (its own name, team, tags and scripts, which start fresh). Both ports then rest 2 s (pull nothing), so a released robot gets clear even if both ports stay latched.
- Two ports built face to face in one blueprint count as docked from the start, the same as after a snap. A blueprint can also start with guests docked from its recipes (`"docked": [{ "port": "bay1", "recipe": "tender-drone" }]`).
- A port is also a sensor: `open`, `range`, `bearing`, `facing` say where the nearest open port is that faces this one, so a pilot can fly home to it.

## Design choices and what I rejected

- **Heavier hosts.** Rejected: "first to latch hosts" (depends on script timing, surprising), "a lead input on the port" (one more thing every script must set right), "the robot with more cores" (no meaning to a viewer). Mass is physical, visible and needs no setup. Downside: two robots of near equal mass are decided by a few kg, so a script that must be the host should be clearly heavier.
- **Both must latch** (consent), any team. Kept from combine. A port never grabs a robot that did not open its own port.
- **No key, no heavy version.** Strength is the ports' health (80 hp each); a heavy robot hangs on the same seam. One part does every job.
- **Each port pulls half**, scaled by its own power grant: a port on a dead battery is still iron, the other side pulls it in at half force.
- **Rest after undocking (2 s)** instead of a release cooldown on scripts: fixes "a released robot does not fly clear" in the engine, whatever the scripts do.
- **The sensor sees only ports that face it.** Without this a drone flying home saw the other drone's open port first and the two flew into each other. With it the rule is still physical: a port facing away could not dock from where you are.
- **Port power 50 W while pulling** (combine's socket was 400 W): 300 W drained a small drone dry in the 7 s it took to pull in.
- **Kept from combine:** the magnet pass, the weld (`World.absorb`: guest parts placed into the host's blueprint with `placeBlueprint`, their instances moved so health and charge are kept), restore on wake, `docked` field, CLANK, arcs, seam stripes, the readout lines, `show --docked`, the `dock-to` shelf behavior.
- **Dropped:** Trinity (choreography on a timer, its guns could not aim). The hermit and the tender replace it as demos that fight.
- `World.absorb` stays about the same size (it only got renamed fields). I did not make it smaller; see weak points.

## Fixed known faults

- **Wrong team color after release:** a part view kept its tint until its health or heat changed, so parts that moved to a robot of another team (docking, or waking as the guest) kept the old team's color. `RobotView` now also re-tints when the robot's team changes. Not seen on screen (no browser here).
- **"A core woke up in a piece that broke off" on planned releases:** `coreWoke` now carries `undocked: true` when the piece came off at a dock seam; the notice says `dock-pup undocked`, the CLI trace says `undocked as dock-pup, woke: ...`.
- **Released robot does not fly clear:** ports rest 2 s after coming undocked. The pup pilots also now fly down and aside when they wake (they used to aim up, into the mother).

## What works (checked headless)

- One port, any pair: dock-mother + dock-pup dock, release, redock in a loop (CLANK at 13.1, 27.4, 41.7 s); dock-car + dock-jet flying car (CLANK 10.7 s, flies 10 s, lands, lets the jet go, drives, CLANK again 32.0 s).
- **hermit** (gun car with a gun drone docked on its roof): the shell drives at the enemy and every turret fires, the drone's included. When the shell loses a gun or a fifth of its parts it releases the drone, which wakes and fights from 14 m up while the shell drives and shoots on. `duel hermit hermit`: both shells release their drones around 40 to 50 s and the four robots fight on (one side's drone or shell dies by 60 s).
- **tender** (carrier with two gun drones docked under it, a small reactor and two "stock" armor plates to sell for repair juice): drones launch, fight, fly home when low or hurt, dock (CLANK), the tender heals their hurt parts (scrapping a stock plate when the tank runs dry) and recharges them from its reactor, then lets them go: against `enemy-artillery` a drone came home at 83 s and went back out at 94 s charged to 95%. Mending was seen in an earlier run (healed battery, frame, core, rotator, port of a docked drone, plate scrapped for juice).
- Determinism: `pnpm sim determinism` passes for the tender, hermit and flying car scenes. Tests: `dock.test.ts` 10 tests (heavier hosts, release marked undocked, ports rest and the two get apart, ports built face to face, guests with joints, seam cuts, `docked` field, `BAD_DOCKED` messages).
- Test status: sim-core full suite 1489/1489 once; CLI `parts`, `golden`, `hashes`, `flags` green; app `notices` (new test for undocked), `shelf`, `RobotView`, `robotViewSync`, `inspect`, `readout`, `teamTint` green; `tsc` clean for sim-core, cli, app and app scripts.

## What is weak or broken

- **Nothing looked at in a browser.** No headless browser on this machine, so the port sprite, arcs, seam stripes, the team tint fix and the new notice are typechecked and unit tested only.
- **The fight payoff is thin.** The tender's drones are fragile: against `enemy-gun-drone` or a `hermit` they and the tender get shot down before the loop shows; against `enemy-artillery` the loop works but one drone died to a missile. I did not show "tender beats an enemy that its drones alone lose to". The hermit is strong against stock robots (it beat the armored gun drone without losing a part), so its split only happens in hermit against hermit.
- **A carrier cannot rebuild parts a drone lost while it was away**, only heal what is left: a guest brings only its live parts into the host's layout. Making `lost()` see them needs the dead parts placed too, and they may overlap the host.
- **Ids grow:** every dock gives the guest new ids in the host (`core@2,-2#2`), and the host's blueprint keeps growing by the guest's parts on every dock. Fine for minutes, not for an hour-long loop. Same as combine.
- **Release fires both ports** when a script sets `release` on a tag that reaches both (a scope tag like `pup` reaches the guest's port too): two decoupled events, twice the separation push. Harmless, a little noisy.
- Mass decides the host. Near-equal pairs flip on a battery's worth of difference; scripts written for "I am the host" break if they end up the guest.
- `hermit` and `tender` scripts are mine and tuned on a handful of runs; the tender lists its bays by name (`bay1`, `bay2`) in the script.

## Cost

- Existing robots: the dock pass is one cached lookup per robot per tick. Micro-measured: 20 robots without ports, 1.95 us per tick for the whole pass. Titan duel (`titan-anvil-rw` vs `titan-anvil-r`, 40 s): main 7.20 and 9.55 ms per tick, this branch 7.58 and 7.28 (two runs each, shared laptop: inside the noise). `bench battle`: main 21.9 ms, branch 15.8 ms (noise, same hash).
- With ports: 20 robots all with latched ports in sensor range of each other: 151 us per tick for the dock pass (sensor is pairs of ports, with a jammer and smoke check for the nearest candidates). A normal scene with 3 to 5 port robots is a few us. The tender against artillery runs at 2.9 ms per tick in the CLI, mostly scripts (three turret scripts).

## Hashes

- No existing hash changed. Determinism goldens and the CLI `golden` and `hashes` tests pass untouched. `titan-anvil-rw` vs `titan-anvil-r` 40 s gives `d4e3d51c` on main and on this branch (the same hash combine reported). `bench big` `c7ad3193` and `bench battle` `ca94edbf` on both.
- Robots that use ports: their hashes changed against `build/combine` (port state now hashes `rest`), which has no shipped robots to keep.

## How to try it

Start the app: `pnpm --filter @robots/app dev`, then open `http://localhost:5180/` with these. Each starts paused: press play. B is the enemy team and flipped (that is how `?duel=` places robots); docking does not care about teams.

1. **Flying car:** `http://localhost:5180/?duel=dock-car,dock-jet&xa=-10&xb=10&yb=6`
   - The car drives 4 s and stops with its roof port open. The jet comes down onto it: blue magnet arcs, CLANK (about 11 s). The car is heavier, so it hosts: it flies on the jet's propellers for 10 s, lands, lets the jet go (notice "dock-jet undocked", not the broke-off banner), drives on, and picks it up again around 32 s.
   - Look for: the jet's color matching its team after it leaves (the old bug).
2. **Hermit, the shell lets its core go:** `http://localhost:5180/?duel=hermit,hermit&xa=-60&xb=60`
   - Two gun cars, each with a gun drone docked on its roof, drive at each other and shoot. Around 40 to 50 s each shell, once it has lost a gun or a fifth of its parts, releases its drone: the drone climbs to 14 m and fights from above while the shell keeps driving and shooting. Click a hermit to see `port hatch hermit-core NN%` in the readout.
3. **Tender, drones come home to recharge and be mended:** `http://localhost:5180/?duel=tender,enemy-artillery&xa=-230&xb=-30&ya=30&yb=3`
   - The tender hovers far back and lets its two drones go at once. They fly out and fight. When one is low (40%) or hurt, it flies home, comes up under an open belly port, CLANK. The tender's log says "drone home, mending and charging", heals its parts (sparks), and lets it go again once full and whole ("drone away (95% charge, 11 s docked)"). In my headless run the first return was at 83 s.
4. **Mother and pup (the simple loop):** `http://localhost:5180/?duel=dock-mother,dock-pup&xa=-8&xb=8&ya=4&yb=2`. Click the mother: L opens or shuts her port, R releases.
5. **Builder:** open `tender` or `hermit`: docked guests show as pale blue ghosts. Headless: `pnpm sim show tender --docked`.

Headless versions: `pnpm sim run dock-car --x -100 --y 1.5 --drop dock-jet@0:-106,6 --seconds 60`, `pnpm sim duel hermit hermit --seconds 120`, `pnpm sim run tender --x -230 --y 30 --drop enemy-artillery@0:-30,3:enemy:flip --seconds 120`.

## Next steps

- Watch the three demos in the browser and fix what looks off (sprite, arcs, the zz, tint).
- A tender fight that wins only because of docking: sturdier drones (armor on the far side), the tender out of range, and an A/B duel with and without the tender's ports latched.
- Let a docked guest bring its lost parts into the host's layout where they fit, so a carrier can rebuild a missing propeller, not just heal.
- Stop the host blueprint and ids from growing on every redock (reuse the guest's old ids when it comes back).
- One `release` per seam: a port does not fire when the port it meets is firing the same tick.
- Try docking on a titan: a titan that sheds its outer shell, or a titan carrier.
