# NEXT2: jog (a two-legged robot that jogs both ways)

Branch `next2/jog`, from `next/all` (`7a185130`), built 2026-12-23 inside a 2 hour box. Not merged, not pushed. No new parts, no leg part, no gait code in the engine. One small engine fix, in the servo.

**In one line:** it jogs at 3.2 to 3.4 m/s both ways (servo-walker: 2.3), with nothing touching the ground about half the time, and gets through a whole minute of start, jog, stop, turn, jog back in 38 of 40 differently timed runs. It falls when shoved forward by 2 m/s or more in mid run, and it often sticks or falls at a step in the ground.

## How it works

### The robot: `jogger` (47.5 kg, 18 parts)
- Two legs, 2 m apart under a flat hull. Each leg: heavy rotator (hip), one frame, heavy rotator (knee), one frame (the foot). 28 of the 47.5 kg is legs.
- The hull holds a core, four batteries, a radar (only needed for hunting) and a heavy gyro.
- The left knee points left and the right knee points right, like a frog. Both directions are then the same gait mirrored, so it never has to turn round: hold the other key and it brakes and goes back.

### The script: `jogger.jog.js`
One foot pushes while the other swings, and between pushes both feet are up. Three rules keep it upright:
1. **Where the next foot lands sets the speed** (Raibert's rule, from his hopping robots). Further ahead slows it, further back speeds it up.
2. **The push follows a pendulum balanced on the foot.** The hull is steered along the path a weight on a stick would take, so the push goes through the middle of the weight and does not turn the hull over. If the hull tilts, that path bends a little to push it back.
3. **The gyro takes out the tilt that is left.**

Then:
- **Stopping:** it slows down, and once it is under about 2 m/s it plants both feet and holds still like a statue. Standing takes a much bigger shove than stepping on the spot does.
- **Losing a leg:** the script looks for its legs again and hops on the one left.
- **W and S** set the pace, 40% to 100%.
- **`hunt` = 1:** with no key held, it jogs back and forth 30 to 70 m from the closest enemy its radar sees.

It is not a textbook human jog. The feet stay about 1 m either side of the middle, so the front foot catches and lifts and the back foot gives a short kick: closer to a two-legged gallop.

### Why the walker slid backwards when idle (fixed)
- The cause was in the servo, not the walker's script. Any robot holding constant angles crept at 0.12 to 0.18 m/s. With mirrored angles it crept the other way.
- The servo's damping was sized for the whole limb. A knee sits between two light pieces, so that was several times too strong: the torque flipped sign every tick, the leg buzzed at 30 Hz, and the buzz walked the feet along.
- Now the damping is at most what would stop the joint within one tick (`looseInertia` in `behaviors/rotator.ts`). The walker's idle creep measures 0.0000 m/s.
- Side effect: `servo-walker` walks steadier. Over 12 timings its mean worst tilt went from 24 to 9 degrees (I also halved its script's leveling, `level` 1 to 0.5). Speed right 2.46 to 2.34 m/s, left 1.90 to 2.41.

## How much is the gyro doing?

It helps, but the legs do most of the balancing. Same minute, 24 timings (40 at full strength):

| gyro | whole minute without a fall | speed |
| --- | --- | --- |
| full | 38 of 40 | 3.2 m/s |
| half | 20 of 24 | 3.35 m/s |
| off | 12 of 24 | 3.4 m/s |

With the gyro off it still jogs, and half the runs last the minute. The rest fall somewhere between 11 and 60 s. So it does not only work because of the gyro, but the gyro is what makes it dependable.

## Design choices and what I rejected

- **Short legs with heavy knees.** The first body had longer shins and light knees (600 N m): in a crouch they folded.
- **Both knees forward, like a person: faster but not dependable.** 4.4 to 5.4 m/s one way. Running backward on it only reaches 0.5 to 0.9 m/s, so it has to swing its knees round in a hop to reverse. I built that. It worked in 1 of 3 short trials and never finished a whole minute (0 of 6), so it is out of the script. It is the way to a faster jogger.
- **The numbers came from a search.** About 25 numbers in the script were tuned by trying thousands of short runs, scored on whole trips with different timings, shoves and a weak gyro. They are not from theory, and another body may want its own.
- **Reliability over speed.** One set of numbers ran 3.7 m/s but finished 18 of 24 minutes. The shipped set is slower and finishes 38 of 40.
- **Not used:** a tail, a wheel in the foot, springy legs, any engine balance help.

## What works

All headless. "Fell" means tilted past 60 degrees or the hull on the ground.

| test | result |
| --- | --- |
| Speed | 3.2 to 3.4 m/s both ways; W and S give 1.5 to 3.4 |
| Feet off the ground | about 50% of the time while jogging |
| Tilt while jogging | usually under 20 degrees, worst seen in a finished run 29 |
| Stopping from full speed | 4.4 to 7 s, 3 to 7 m (10 tries) |
| Standing still | creeps 2 to 4 mm/s after a stop |
| Shoved while standing | 3 m/s: 6 of 6. 4 m/s: 0 of 6 |
| Shoved against its run | 1 to 4 m/s: 24 of 24 |
| Shoved along its run | 1 m/s: 6 of 6. 2 m/s: 3 of 6. 3 m/s: 2 of 6. 4 m/s: 0 of 6 |
| A parked 12 kg car in its way | 4 of 4: kicks it 25 to 37 m and jogs on |
| Loses a leg or a shin mid run | 20 of 24 stay up, then hop at 0.6 to 1 m/s |

- **`jogger-gunner`** (54.5 kg): the same script with a gun turret on its back and nothing tuned again. It kills a parked car in 27 s and a strafer in 7 s without losing a part.
- In the app (headless browser, my own dev server, text only): jogger went right 26 m with D and back with A, and the gunner fought a gun drone for 40 s. No console errors.

## What is weak or broken

- **Steps in the ground.** Jogging at a 0.1 or 0.2 m step it stayed up 12 of 12 times but was often stuck bouncing at the edge. Up 0.3 m: fell 3 of 6. Down 0.2 m: fell 2 of 6. Down 0.5 m: fell 5 of 6. It knows only the height of the last foothold and does not lift its feet higher after a stub.
- **A shove from behind.** It has little speed in hand: it already runs near the fastest it can place its feet.
- **It does not get up.** Once down it stays down. In the app the gunner fell about 30 s into the gun drone fight and lay there.
- **A bomb nearby** (blueprint `bomb`, dropped 9 m above and 5 m ahead) took 3 parts and felled it 4 of 4 times.
- **About 1 minute in 20 ends in a fall** with nothing touching it, mostly while stopping or changing direction.
- **The gunner is a weak fighter.** It loses to every armed drone I tried except the strafer, usually within 20 s: the core is bare. It is also a bit less steady (11 of 12 minutes).

## Cost (tick time)

Paired runs, before (`next/all`'s servo) and after, with other work running on the laptop:
- `pnpm sim bench battle`: 4.03 ms before, 3.23 and 3.68 after. `bench big`: 0.45 before, 0.39 and 0.45 after. No servos in either scene, so this is noise: no change.
- One robot jogging or walking (V8 scripts): `jogger` 0.15 ms a tick, `jogger-gunner` 0.14, `servo-walker` 0.156 before and 0.154 after. The servo fix costs nothing I can measure.

## Hashes

- **No existing hash changed for a robot that does not use a servo.** `golden`, `hashes` and `determinism` tests pass untouched, and `bench battle` (2c7fe5f6) and `bench big` (0b1ebe32) give the same hash before and after. The mole (digging) and `tumbler-gunner` do too.
- **Changed, on purpose: `servo-walker` and `servo-flipper`**, the only two shipped robots with servos. Old replays of those two will not match.
- `jogger` is deterministic: `pnpm sim determinism jogger --seconds 20 --keys "d:2-8,a:10-16"` agrees.
- Full suite: 234 files, 2300 tests, all pass. Typecheck clean.
- New test file: `packages/sim-core/test/joggerDoneWhen.test.ts` (stands without creeping, the whole minute both ways with flight, hops on one leg).

## How to try it

Start the dev server from this branch (`pnpm dev`), open a link, press `Space` to play.

| demo | what to look for and when | keys |
| --- | --- | --- |
| `/?duel=jogger,car&xa=-100&xb=-300&ya=5.3` | **Jogger, empty ground.** Hold D: full speed in about 3 s, both feet off the ground between steps. Let go: it plants both feet within about 5 s. Hold A: the same gait the other way. Swap D for A on the run too. Then strip a leg off (STRIP in the toolbar) while it jogs: it hops on. | D, A jog; W faster, S slower |
| `/?duel=jogger,car&xa=-100&xb=-70&ya=5.3` | **Jogger meets a car.** Hold D from 2 s: at about 12 s it runs into the parked car, kicks it away and jogs on. | D, A; W, S |
| `/?duel=jogger-gunner,car&xa=-50&xb=50&ya=5.4` | **Jogger with a gun.** Touch nothing: it jogs at the car while the turret shoots, and the car's core is gone at about 28 s. | none, or D, A to steer |
| `/?duel=jogger-gunner,enemy-gun-drone&xa=-50&xb=50&ya=5.4` | **A fight it can lose.** It shoots at a circling gun drone while jogging. It may fall over or lose its core. | none, or D, A to steer |

To see the gyro's share: open the script's settings in the builder and set `gyro` to 0.5 or 0.

## Next steps

1. **Steps in the ground:** lift the feet higher for a second after a stub, and read the ground ahead (a laser or a gun's sight can).
2. **Getting up** after a fall: heavy rotators are strong enough to try.
3. **Room to go faster than it means to**, so a shove from behind does not end it: longer reach forward, or a jogging speed further under its limit.
4. **The faster gait** (both knees forward, 4.4 to 5.4 m/s) with a dependable turn round.
5. Armor over the gunner's core, and a search of its own for its numbers.
