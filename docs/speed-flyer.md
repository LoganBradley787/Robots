# Speed flyer

A flyer built for nothing but top speed: `blueprints/speed-flyer.json` with its pilot `speed-flyer.pilot.js`.
346.8 m/s (about 1250 km/h) either way, 3.5 times the fastest drone we had. Written 2026-11-26.

## What limits speed

- **Air drag is per cell, and that is the whole story.** `PhysicsWorld.ts`: every body takes `-0.0025 * cells * |v| * v`
  at its center of mass. It counts cells, not frontal area, shape, or orientation. So:
  - top speed is `sqrt(push along the way it goes / (0.0025 * cells))`, set by **push per cell**;
  - a long thin dart drags exactly as much as a square block of the same cell count; streamlining does nothing;
  - mass does not change top speed at all. It only sets acceleration and braking;
  - drag acts at the center of mass, so there is no weathervane torque: attitude is only what the pilot does.
- **No speed cap.** Rapier has none set, and nothing in `sim-core` clamps velocity. Fins are the only other air force,
  and they also cost a cell each.
- **Push per cell:** booster and swivel thruster 400 N (60 J/s), thruster 160 N (20 J/s), propeller 120 N (10 J/s).
  A cell that is all booster would top out at `sqrt(400 / 0.0025)` = 400 m/s. Every cell that does not push (core,
  power, gyro, frame) pulls that down: with a share `f` of booster cells, the top is about `400 * sqrt(f)`.
- **Power:** a booster at full draws 60 J/s. The small reactor (`rc`, 1 cell, 20 kg, 240 J/s) feeds exactly 4
  boosters forever, and per cell it beats the big reactor (9 cells for 1200 J/s) and any battery. So the best mix is
  4 boosters per small reactor plus one core: `f` tends to 0.8 and the top to about 357 m/s.
- **Lift is nearly free.** Holding the weight takes 16 percent of the push; tilting the push about 9.4 degrees up
  loses only 1.3 percent of it sideways. Fins for lift could win that 1.3 percent back but cost 2.4 percent per fin
  cell in drag, so they lose.
- **Height and the world:** it needs about 2.3 km to reach 95 percent of its top, so it flies at 40 m (a hit at this
  speed is a wreck) and the demo turns around at 1200 m either side of where it was deployed. The flat world's ground
  is 4 km wide; past its ends there is just air.

## The design

```
e e rc e e      e  = booster pushing up (tag main, off auto controls)
e e rc e e      rc = small reactor
. . C  . .      C  = core
e e rc e e
e e rc e e
```

- 16 boosters, 4 small reactors, the core: 21 cells, 106 kg, 6400 N, 960 J/s of reactor against 960 J/s at full.
- Every booster points the same way. It hovers standing on them, and sprints by leaning them over to about 80
  degrees (the push left pointing up holds its height). To turn around it swings over **through upright** (never
  through pointing down) and the boosters brake on the way: no reverse engines, so no dead cells, and full speed both
  ways.
- The pilot turns it by throttling one side of the block harder than the other (up to 4000 N m, against 200 for a
  heavy gyro, so no gyro). It works everything out from `parts` each tick: center of mass, inertia, each booster's
  lever and direction, so taking boosters off or adding a row needs no retuning.

## Numbers (headless, `--x -1900 --y 40`, keys held)

| | speed-flyer | fastest before (reactor-cannon-drone) |
|---|---|---|
| top speed, right / left | 346.8 / 346.7 m/s | 99.6 m/s (60 s of D, `--unlimited`) |
| 0 to 100 / 200 / 300 m/s | 2.4 / 4.5 / 8.3 s | |
| 90 / 95 / 99 percent of top | 9.3 s (1.7 km) / 11.3 s (2.4 km) / 16 s | |
| brake from top to 0 sideways | 5.2 s, 885 m (swing over 1.2 s of it) | |
| brake from top to hovering still | 6.3 s | |
| from full right to 90 percent of full left | 13.7 s | |
| height while sprinting / turning | 40.0 to 41.3 m / 37.9 to 42.8 m (target 40) | |

Other fliers at 60 s of D: hunter-drone 87, gun-drone 87, missile-drone-10prop 89, turret-drone-v2 77, big-drone 56,
flying-silo 55, drone 43 m/s. Missiles: the tech missile's ceiling is about 141 m/s (1 swivel thruster, 8 cells), the
plain missile about 80.

**Long run:** 600 s of the demo from a standing start on the ground: 28 sprints at 340 m/s (the demo's 2.5 km legs
stop just short of the full 347), no part lost, reactors at exactly their rating the whole time (peak load 1.00,
heat 0), energy 584 of 600 J at the end. `pnpm sim determinism` passes for the demo and for a keyed run.

## What made it faster, what did not (all measured the same way)

| variant | cells | top m/s | 90 percent at | note |
|---|---|---|---|---|
| 4 boosters, 1 reactor | 6 | 324 | 8.9 s | the core is a bigger share |
| 8 boosters, 2 reactors | 11 | 339 | 9.0 s | stops in 5.1 s, 844 m |
| **16 boosters, 4 reactors (this one)** | 21 | 347 | 9.3 s | |
| 24 boosters, 6 reactors | 31 | 350 | 9.4 s | stops in 5.4 s, 962 m |
| 32 boosters, 8 reactors | 41 | 351 | 9.7 s | stops in 5.7 s, 1029 m |
| 16 boosters, 4 dense batteries | 21 | 349 | **3.5 s** | 38 kg: 17 g. Flat after about 25 s, then it fell |
| 24 thrusters, 2 reactors | 27 | 237 | 6.7 s | 160 N a cell is too little |

- **Bigger is barely faster** (the core's share shrinks) and brakes slower (more to turn). 16 is the sweet spot.
- **Reactors versus batteries:** the same top speed, since both are one cell. Batteries make it 2.7 times quicker off
  the line (a reactor is 20 kg), but a dense battery feeds 4 boosters for only 25 s. Reactors win for "goes forever".
- **More than 4 boosters per reactor** runs the reactor past its rating. With no battery to burn first, the boosters
  themselves cook. Not worth it.
- **Swivel thrusters** are the booster's numbers plus a swivel the pilot does not need: no gain. **A heavy gyro** is a
  dead cell (minus 2 percent) giving 5 percent of the turning the throttles already have.
- **Pilot tuning that mattered:** swinging faster (6 rad/s, with up to half push to turn with) cut the brake from 5.7 s
  to 5.2 s. Capping the push mid-swing so it cannot mostly lift took the height overshoot on every sprint start from
  9 to 13 m down to about 1 m.

## Flying it

- **Keys:** D sprints right, A sprints left, neither brakes to a stop and hovers. W and S move the height (15 m/s).
  G starts the demo again from where it is; any of W A S D takes it back.
- **Deployed, it flies the demo on its own:** sprint right 1200 m, brake, hover 1 s, sprint left to 1200 m past the
  start, and so on. Its log says each sprint's top speed and each brake's time and distance.
- **Params** (the Behaviors card): `height` 40, `demo` 1, `span` 1200, `pause` 1, `climb` 15, `turnRate` 6,
  `brake` 4.
- **Preview:** http://100.91.244.73:5194/?replay=speed-flyer opens the world with it already deployed at x 0 (press
  play). `replays/speed-flyer.json` is a one-tick replay kept only on this machine (replays are not in git); after it
  the world runs live and the keys are yours. Or open `speed-flyer` from the builder's dropdown and deploy it anywhere.
  The camera follows it, so the flat ground can make it look still: zoom out, or watch the boxes near x 0 flash past.

## Engine changes that would unlock more (not made)

- **Halving `AIR_DRAG`** would make it 1.41 times faster (about 490 m/s), but it changes every robot that moves and
  every golden hash. Not recommended.
- **A stronger engine part** (data only, parts are data): a 1 cell "jet" with 1000 N would lift the ceiling to about
  `632 * sqrt(f)`, so roughly 550 m/s on this layout, if a power part could feed it. This is the clean path if you want
  more, but I do not think the sandbox needs it: 347 m/s already outruns everything.
- **Drag by frontal area** instead of by cell would make shape matter (a flat dart flying edge on would be several
  times faster). A real design change, not a tweak; only worth it if you want streamlining to be a thing.

## Things you did not ask about

- **It outruns everything.** Gun shells leave at 300 m/s (a shell does carry its gun's speed, so a gun on this flyer
  would fire forward at about 650 m/s), the cannon's bolt at 300, and no missile flies over 141. No robot of ours can
  catch it, and a homing missile on its tail just falls behind.
- **`validate` warns `REACTOR_NO_FUSE`** (no battery to burn first if a reactor runs past its rating). It never does
  here: the boosters at full draw exactly the rating. A cell as a fuse would cost about 2 percent of top speed.
- **At this speed the ground is the danger.** A 5 m dip at 340 m/s is 0.015 s. The pilot holds height within about 3 m,
  and never points its push down, but W/S to a low height while sprinting is on you.

## Open questions (with what I recommend)

1. Keep 16 boosters (347 m/s), or go to 24 (350 m/s, brakes 77 m longer)? I recommend 16.
2. Want a "dragster" twin on dense batteries (0 to 300 m/s in about 3 s, but about 25 s of flat out per charge)? I
   recommend it only if quick starts matter to you more than flying forever.
3. Should air drag care about shape? I recommend not now: per cell drag is simple and the flyer is already fast.
