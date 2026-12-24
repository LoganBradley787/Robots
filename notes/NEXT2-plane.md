# Next builds, round 2: plane and parachute

Branch `next2/plane`, from `next/all` 7a185130. The wing part (`fin`) and `strafer` are untouched.

## How it works

- **The warplane** (`blueprints/warplane.json`, 181 kg, 19 cells long, 10 tall) is a side-view fighter:
  - A fuselage of frames three high, a needle nose, a swept tail fin with the tail plate on top, wheels on legs under the belly.
  - The core is the cockpit, behind an armor windscreen. Four armor plates in all (windscreen, two in the nose, one in the belly).
  - Four boosters at the back, three guns in the nose, two bombs of three heavy warheads each under the belly.
  - The wing is ten wing cells in one flat row, the tail is four. Everything else is plainly body.
- **It is fast because it is heavy.** It cruises at 70 to 78 m/s and tops out around 80 to 87 in a dive. The strafer does 35. Its pull is limited by its wing, so its loops are about 136 m high, against about 90 for the strafer.
- **What it does by itself:**
  - Takes off on its wheels: about 5 s and 100 to 120 m of ground.
  - Dives at the target at a shallow angle with its guns on it, pulls out over 20 m, and flies on 380 m past it.
  - Turns back with half a loop over the top and comes in again upside down from the other side. Between shooting runs it needs about 16 s.
  - Drops one bomb a run, only when it is right side up, and only when its own fall sum says the bomb will land on the target.
  - With nothing to shoot it patrols back and forth.
- **The pilot reads the plane, not a table.** `warplane.pilot.js` works out mass, balance and wing from the parts that are still there, and again whenever one is shot off. Without its tail it steers with the back of the wing.
- **The parachute keeps its physics idea** (five points on lines), with a new drawing over it:
  - Eight curved red and cream gores, shaded round, with a scalloped hem you can see up into, a vent at the top, and lines that run from every seam to the pack.
  - It comes out as a long streamer, fills from the top into a bulb, then opens to the dome. Going slack it does the same backwards, and on the ground it is a low heap of cloth.
  - The balloon is a pear-shaped bag with the same gores, shading, outline and line style.
- **para-car now stands under its chute** for 1.5 s after landing, cuts it, and drives out from under it. The cloth falls, settles, lies there, and fades. It is gone 20 s after the cut.

### Numbers

| | warplane | strafer |
|---|---|---|
| mass | 181 kg | 12.1 kg |
| cruise speed | 70 to 78 m/s | 35 m/s |
| loop height | about 136 m (radius 68 to 85) | about 90 m |
| wing loading, main wing | 60 kg/m2 | 10 kg/m2 |
| wing loading with the tail | 43 kg/m2 | 5.8 kg/m2 |
| thrust over weight | 0.9 | not measured |

Loop height and radius were measured on a body two cells shorter with about the same mass.

### Fights

180 s, both sides, bounds on. Most counts are 1 to 4 seeds, so read them as a feel and not a rate.

| against | start | result |
|---|---|---|
| gun-drone | ground | won 5 of 8, lost 3 |
| gun-drone | 100 m | won 3 of 4 |
| enemy-gun-drone | 100 m | won 3 of 4 (one loss: it left over the roof) |
| enemy-gun-drone | ground | won 4 of 4 (pilot one tweak older) |
| strafer | strafer at 80 m | won 4 of 4 (pilot one tweak older); the one run I read closely was won by the strafer leaving the arena |
| armored-car | ground | draw both sides: plane 100% intact, car at 71 to 75% |
| gun-drone, strafer | plane dropped at 60 m | mostly lost: it hits the ground diving for speed |
| enemy-truck (missiles) | ground | lost both (first version, not rerun) |

- With the Structure rule on: gun-drone 1 win and 1 loss, the same as with it off on that seed, and armored-car a draw both sides. Both on earlier versions. The worst seam at rest carries 2% of what it can hold.

## Design choices and what I rejected

- **The wing does not stop a good heavy plane.** Turn radius depends on weight per wing area, not on speed. With this wing at 12 degrees, 60 kg/m2 gives about 90 m from the wing alone, and the engines and gravity bring that to about 70 over the top. That fits under the 250 m roof with room to spare. Much heavier than this and it would not.
- **Ten wing cells, not more.** More wing turns tighter and floats more, which is what Logan did not want.
- **One flat row under the belly** reads as a wing seen from the side. It also hits the ground last, since the wheels hang lower.
- **Bombs, because guns alone do little.** A frame takes a quarter of a shell. The plane carries two big ones, let go one at a time: smaller ones dropped together hit each other and the plane.
- **Rejected: flipping upright after the loop.** There is no roll in 2D, so the only way upright is another half loop.
- **Rejected: diving at the target's middle.** It rammed the car. The floor is 20 m because the wheels hang 8 m under the core.
- **Parachute physics had a real fault.** The five points were folded into a zigzag 1.25 m wide while the drag acted as if they were 5 m wide. No drawing could be right on top of that. I added struts that only push, between points that are not neighbors, so it is now really 5 m wide. Shells hit it where you see it. It still falls at about 4 m/s.
- **Cloth on the ground goes limp.** With those struts it lay across a hole like a plank. Points that lie on the ground no longer push each other apart.
- **Rejected: more points for a smoother canopy.** The curve comes from the drawing, so the sim pays nothing for it.

## What works

- `warplane.test.ts`: 180 s alone from a wheeled takeoff with nothing lost, never under 20 m after takeoff, flying left about as much as right. Then 60 s against a parked armored car from each side: shells hit going both ways, and the bombs take frames off it.
- `canopyShape.test.ts` (8 tests on the drawn shape) and a new case in `canopy.test.ts` for the width.
- Loaded in a headless browser: both warplane duels and a para-car drop ran 25 s with no console errors. I read text only.
- Full test suite: 2307 tests in 235 files, all pass.

## What is weak or broken

- **Nobody has seen any of this on the game's screen.** I looked at my own drawings of the same shapes, not at the game.
- **It does not kill an armored car in 3 minutes.** The guns only scratch it and there are two bombs.
- **A standing drop from under about 80 m crashes it.** It has to dive to get flying speed. Ground starts are fine.
- **A badly shot-up wing** widens its turns until it can leave the arena.
- **No flares**, so missile trucks beat it.
- It needs about 120 m of clear ground to take off. The boxes in the flat world are in the way if it starts left of them.
- The canopy still passes through robots. It only knows the ground.
- `/?duel=para-car,balloon-platform` is a bad place to look at the chute: the platform shoots the car down (core lost at 21.5 s in my browser run). Use the car instead.

## Cost

- Warplane duels: 0.34 to 1.4 ms a tick on a shared laptop, so the spread is mostly other work. Same pair with the old and new canopy code: 0.72 and 0.75 ms.
- 50 open parachutes: canopy code 0.28 ms a tick now, 0.31 before. That is about 6 microseconds each, no change I can tell from noise.
- **Drawing** one parachute's shapes costs about 0.3 ms a frame for 50 to 90 shapes (Node timing, and not counting Pixi painting them). I did not time the old drawing. One or two are nothing. Fifty at once would be 15 ms and would drop frames.

## Hashes

- `golden.test.ts`, `hashes.test.ts` and `determinism.test.ts` pass with no golden changed.
- Same hash with the old and new `canopy.ts`: titan-anvil-r against titan-anvil-rw (20 s, f8eaed64), strafer against gun-drone (d892fe64), missile-drone against enemy-truck (12c58051), warplane against enemy-gun-drone (7bb17096), warplane against armored-car (7135091c).
- **Changed on purpose:** any world where a parachute opens. strafer-eject against gun-drone goes from a7f51133 to 6c00a05c. para-car changes too, also because its script changed.

## How to try it

Host is `http://100.91.244.73:<port>`. Duels open paused: Space plays. Click a robot to fly it.

Rows for try.html:

| demo | URL | what to look for and when | keys |
|---|---|---|---|
| Warplane against a car | `/?duel=warplane,armored-car` | It rolls and takes off in the first 5 s, then comes in fast and low over the car, and drops a bomb if it is right side up. About 380 m past it, it goes up and over in one big half loop and comes back upside down, guns only. | click the plane: A and D turn, F fires, B drops a bomb, S idles the engines. Hands off for 1 s and the pilot is back |
| Warplane against a drone | `/?duel=warplane,enemy-gun-drone` | The first pass takes about half of the drone by 20 s, the second kills it at 29 s. | same |
| Warplane against the strafer | `/?duel=warplane,strafer&ya=100&yb=80` | Heavy against light. Compare the size of the turns and the speed. It ends at about 22 s, when the strafer leaves the arena. | same |
| Parachute drop | `/?duel=para-car,car&ya=200&yb=1&xa=-30&xb=30` | 5 s: a streamer comes out, fills from the top and opens. Down at 18 s. At 20 s it cuts the chute and drives clear while the cloth falls and settles. The cloth fades out at about 40 s. | o opens, k cuts (click the car) |
| Balloons | `/?duel=balloon-platform,car&ya=5&yb=1` | The bags on their strings, in the same style as the chute. | k cuts one bag loose |

- Command line: `pnpm sim run warplane --x -400 --y 80 --seconds 70 --drop armored-car@0:400,1:enemy:flip`. Passes at 14.9 s (right, bomb), 31.7 s (left) and 48.3 s (right, bomb).
- Sample drawings: `pnpm exec tsx scripts/draw-canopies.ts` in `packages/app` writes PNGs to `results/canopies/` (not in git).

## Next steps

- Logan looks at the plane and the chute in the game. Colors and line widths are constants in `canopyShape.ts`.
- Flares on the warplane, dropped when a missile closes in.
- A real answer to armor: a cannon in the nose, or more bombs with a longer rest between runs.
- Climb out of a low standing drop, or refuse to be placed there.
- If many parachutes at once ever matter, cache the shapes or draw far ones with fewer pieces.
- `try.html` still says the para-car cuts its chute the moment it lands. The coordinator should replace that line with the row above.
