# NEXT: remote (robots that command other robots)

Branch `next/remote`, from main `88405283`. Design doc: `docs/design/04-control-and-scripting.md`, section "Remote control and radio messages".

## How it works

- **Radios now carry messages and orders**, under the same rule radio contacts already used: two teammates are "linked" when both have a working radio (on, powered, on the core's piece, not inside a lit jammer's bubble) within 1500 m of each other. Terrain does not block it. No relaying.
- **Messages:** `send(to, data)` works as before for cores on your own robot. When no attached core has that name, it goes over radio to teammates in reach that run scripts:
  - `send('*', data)`: everyone in reach.
  - `send(String(id), data)`: one robot (ids come from `contacts` or `remotes()`).
  - `send('wing', data)`: every core that carries that tag or scope (`drone3`), so a mothership can talk to its drones after it let them go.
  - The `inbox` entry gets `robot` (the sender's robot id) so the receiver can answer. Enemies never hear it. A jammed sender or receiver gets nothing.
- **Remote cores:** put `"remote": true` on a blueprint (or on a `cores` entry, so a placed drone turns remote when it is let go). That core runs no script of its own. A teammate's script drives it:
  - `remotes()`: one call, every remote teammate in radio reach: `{ id, name, pos, vel, angle, angVel, mass, energy, parts, age }`.
  - `drive(id, target, channel, value)`: `set()` on that robot, this tick.
  - `scan(id)`: works on a linked remote teammate even when nothing sees it (it reports its own parts).
  - Its sensors: a remote robot with a radar already shares what it sees into the commander's `contacts`.
- **When the link drops, the robot keeps doing what it was last told.** Same rule as broken-off pieces. A hovering drone keeps its last throttle and gyro spin, so it drifts, tips and falls. When the link comes back it takes new orders.
- **Debug overlay (`\`):** a violet line from the commander to each robot it drove last tick. A drone whose line vanished has lost its link.
- **The demo:** `wasp-nest`, a ground station with a radar on a mast, a radio, and 12 `wasp` drones docked on decouplers. Its one script releases them, then flies all 12: a ring over the nest (0 to 20 s), a wall that sweeps side to side (20 to 40 s), then an attack on the nearest enemy (a half ring closing in, one wasp every 1.5 s, warheads armed under 25 m, set off under 3 m). The formations are all in `wasp-nest.command.js`, none in the engine.

## Design choices and what I rejected

- **Hold the last orders on link loss.** Rejected "coast" (inputs to 0: the drone just drops, less readable, and it is a different rule from broken-off pieces) and "a fallback script on the drone" (a timer to decide the link is gone, and Logan asked for a core that "doesn't actually run a script of its own"). Hold is one rule, no hidden timer, and it matches "dead chunks keep throttle".
- **Remote is a property of the core in the blueprint** (`remote: true`), not a part. Rejected a new "receiver" part: the radio already is the receiver, and a part that only exists to make a robot remote is a housekeeping part. Rejected a core input channel (`remote` 0/1) as too clever for now.
- **No eavesdropping.** Enemies never hear messages or orders. Jamming is the counter. Kept simple; a later "intercept" could be a property of some part, never a rule about robots.
- **`drive()` rides `set()`:** in the prelude it is `set('@<id>/<target>', ...)`, so it uses the existing binary write path, and the world peels those writes off. `remotes()` goes through the host's existing generic `repair(op, json)` call. Result: the QuickJS host and the V8 host are untouched, and the prelude edit is 14 lines (SCRIPTSPEED is changing those files).
- **One JSON text of numbers for all drones**, not one object per drone. Writes: up to 64 per remote robot per tick, from all commanders together, in script order (two commanders: the later one wins a channel). `set()`'s 1000 writes a call is the real ceiling: 100 drones at 2 to 4 writes fit.
- **Anyone on the team can drive any remote teammate in reach.** Rejected binding a drone to one owner: more state, and "whoever is in reach" reads well. Two commanders fighting over one drone is possible; the later script wins.
- **A remote core with scripts is a validator error (`REMOTE_SCRIPTS`)**, and no radio on its piece is a warning (`REMOTE_NO_RADIO`). The world also starts no script on a remote core.
- Took nothing from build/flock (its swarm brain lived in the engine and ignored sensors, which Logan rejected).

## What works

- 12 wasps released, ring, wall, attack, all from one script, headless (`pnpm sim run wasp-nest --seconds 60 --drop "armored-car@1:70,1:enemy"`): no wasp lost in the ring or the wall; in the attack they arm and blow up on the car one after another.
- Jam: `--drop "jam-post@10:15,1:enemy"` lights a jammer next to the nest at 13 s: "0 in reach" for the pod's 5 s, the wasps hold their orders and drift, then link again and recover. None lost. With the post at x 28 (lit at 15 s) the same, but one wasp hit another as the jam ended right when the wall began.
- X (the nest's radio toggle): tapped at 10 s and 12 s headless, "0 in reach" then "12 in reach" again.
- Shoot the commander: `--drop "bomb@25:1.2,30"` blows the nest's radio off: every wasp keeps its last orders and they fly off or crash. Turning the nest's radio off with X does the same.
- Full suite: 218 files, 2158 tests pass (`vitest --maxWorkers=2`).
- Tests: `packages/sim-core/test/remote.test.ts` (9 tests: reach and range, hold and resume, jam, enemy cannot drive, scan, validator, determinism, messages to all, to an id, to a tag, enemy and out of range and radio-less hear nothing, jammed sender). The wasp nest gives the same hash on QuickJS and V8 (duel against armored-car, 60 s: `c87f6470` both).
- App: the `?duel=wasp-nest,armored-car` page loads and runs in a headless browser with no console errors (35 s of sim, text only, no screenshots).

## What is weak or broken

- **Attack is crude.** Wasps close in at 6 m/s and set off under 3 m from the target's core position. Against the armored car most of them blow up on the armor and the car lives. It is a demo of control, not a good weapon.
- **The nest's radar sits on a 5 m mast** because a ground radar loses a car on flat ground (terrain blocks sight at grazing angles). With no enemy seen, the timeline stays in the wall.
- **Not tried by hand in the app.** I could not see it (no screenshots by the rules); only the headless load. Keys 1 to 4 and 0 and X are untested in the browser.
- **Formation changes are not collision-proof**: places are matched along one axis only. In my runs nothing collided after that fix, but a crowded change could still bump wasps.
- **No relay, no eavesdropping, no per-message range limit beyond the radio's.** Big messages still cap at 1 KB.
- **The wasp script's flight law is hand-tuned for a 12 kg 3-wide wasp** (gains in `fly()`); it reads the propeller count from `scan()` but not their strength or the gyro's.
- The bench machine was loaded (load average 6 to 7, other sessions), so all timings are noisy.

## Cost (ms per tick, QuickJS, this laptop, noisy)

`pnpm sim bench remote` (n wasps holding position, flown by one relay's script) against `pnpm sim bench solo` (the same wasp flying itself with the same flight law). Interleaved runs, load average about 7:

| drones | remote | solo |
| --- | --- | --- |
| 30 | 1.00 to 1.17 | 1.08 to 1.34 |
| 60 | 1.26 to 1.54 | 1.96 to 2.60 |
| 100 | 2.05 to 2.23 | 3.06 to 5.07 |

A quieter first run: remote 0.57 / 0.75 / 1.15, solo 0.55 / 0.83 / 2.22. So remote costs about the same at 30 and about half at 100. The commander's own script is about 13 microseconds per drone per tick (remotes() parse, formation math, 2 to 3 drive calls).

Existing scenes, my branch against main `88405283` (same machine, interleaved):
- `bench hover --n 50`: main 8.01 / 8.18 / 7.98, branch 8.71 / 8.26 / 8.18 ms (within noise, at most about 4%).
- `bench battle`: main 5.94 / 6.07, branch 6.60 / 5.78 ms (noise).
- The only new per-tick work for robots that do not use the feature: one `charCodeAt` per script write and two map size checks.

## Hashes

- No existing hash changed. `determinism.test.ts`, `golden.test.ts` and `hashes.test.ts` pass, and `bench hover` and `bench battle` hashes are identical to main's.
- Woodpecker and Mirage have radios on their fabricated copies, so a `send()` to a copy after release would now reach it over radio. Their sends all happen before the release, and a paired 60 s duel `titan-woodpecker` vs `titan-mirage` (`--ya 50 --yb 50`) gives `2368deb2` on both main and my branch.
- New things hashed only when used: a radio message's `robot` field, and the last orders of every remote robot that was ever driven.

## How to try it

- In the worktree: `pnpm dev` (port 5180), then open `http://100.91.244.73:5180/?duel=wasp-nest,armored-car&xa=0&xb=120`. Press Space to start. Press `\` for the debug overlay (violet lines are the radio orders).
  - 0 to 0.2 s: the 12 wasps are let go. 0 to 20 s: ring over the nest. 20 to 40 s: a wall sweeping 40 m either way. From 40 s: they attack the car.
  - Keys (the nest is the robot you control): 1 ring, 2 wall, 3 attack, 4 hold, 0 back to the timeline. **X switches the nest's radio off**: every violet line goes, and the wasps drift on their last orders and fall. X again and they come back (if they have not crashed).
- Jamming: `?duel=wasp-nest,jam-post&xa=0&xb=28`. The post lights its jammer at 15 s, in the ring: the lines vanish for 5 s, the wasps wobble off and are caught again (headless, the same setup lost one wasp, which hit another as the jam ended just when the wall began).
- Or in the sandbox: deploy `wasp-nest` from the library, then drop an enemy (`armored-car`, `jam-post`) nearby.
- Headless: `pnpm sim run wasp-nest --seconds 60 --drop "armored-car@1:70,1:enemy"`, add `--keys "x:30"` to cut the radio at 30 s; `pnpm sim bench remote` and `pnpm sim bench solo`.

## Next steps

- Logan to try it in the app and say whether hold-last reads well, or whether a simple fallback (coast, or "hover in place") should be an option on the core.
- A mothership that flies (not a ground station), and wasps with guns instead of warheads, so the attack is something Logan wants to watch twice.
- Maybe eavesdropping as a property of a part (an "intercept" mode on the radio itself), if the counterplay to remote swarms needs more than jamming and shooting the commander.
- `drive()` for a group in one call (`driveAll(ids, target, channel, values)`) if 100+ drone scripts get heavy; today they are fine.
- Titans later: a titan that carries remote drones instead of self-scripted ones (cheaper at scale, and they die with its radio).
