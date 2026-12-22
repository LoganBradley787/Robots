# Next build: rope (the grapple becomes a real rope)

Branch `next/rope`, built 2026-12-21 night. Topic: `docs/claude-local/next-builds/rope.txt`.

## How it works (plain words)

- Still one part, the `grapple`, with the same inputs (`fire`, `reel`, `release`) and outputs (`hooked`, `length`), plus a new output `ready`. Old blueprints load unchanged.
- `fire` throws a sticky end out of the barrel at 70 m/s. It flies and falls like anything thrown, paying out rope behind it (60 m at most). It takes time to arrive and it can miss.
- The end sticks to the first thing it touches that is not its own robot: a robot's part, debris, a loose block, the ground. No hook is drawn, just a small green blob at the end.
- Once stuck, the rope is tied as long as it was. A tied rope pulls when its ends are farther apart than its length (the same capped spring as before), at most 30 kN.
- You can see the rope: 14 points that sag under gravity, swing, and lie on the ground. It glows orange under load and gets thinner when burnt.
- The rope can be cut: shells, laser beams and blasts that cross it burn its 30 health (six gun shells, or three ticks of a laser, or one blast). At 0 it is cut where it was hit.
- The rope can snap: pulled harder than 30 kN, the ends keep separating, and once it is stretched 1 m past its length it breaks.
- Let go (`release`), cut, snapped, the far part destroyed, or a throw that touched nothing for 4 s: the end is pulled home at 30 m/s, then the grapple is ready again (`ready` = 1). Holding `fire` throws again as soon as it is home.
- `reel` works as before: positive pulls in at up to 5 m/s, negative pays out.

## Design choices and what I rejected

- **One part, no new parts.** No harpoon, claw, hitch, winch or iron ball (build/tether had six). The grapple's def gained fields (`speed`, `strength`, `rope`, `snap`) and lost `reach` (it was the same job as `maxLength`).
- **The rope you see is not Rapier bodies.** build/tether used a chain of bead bodies. I rejected that: bead chains between a 14 kg drone and a 40 t titan are where jitter and force explosions come from, every bead is a Rapier body, and the load had to go through a separate force rope anyway. Here the load is the old capped spring (proven stable, works on wheels and rotators), and the visible rope is 14 plain points in sim-core (Verlet: fall, keep speed, pull neighbors together, push out of terrain boxes). It is simulation state and hashed, because it is where shots cut it.
- **Shots pass through the rope.** A shell or beam that crosses it burns it and goes on to what it was going to hit. A rope is thin; stopping bullets would make it a shield.
- **Snap by stretch, not by force.** The spring's force jumps with damping, so "snap above X N" would break ropes on a single jerk. "Pulls at most 30 kN; stretched 1 m past its length, it snaps" only breaks when something really out-pulls it.
- **`fire` is a level, not an edge.** The old grapple needed a fresh press. Now `fire` held throws whenever the rope is home. Simpler rule, and the titan scripts that hold `fire` while unhooked rethrow after a snap.
- **The end falls.** Logan wanted it to "take time to arrive" and "can miss". 45 m/s made the grapple-drone's level side throws drop 2 m at 30 m and miss; 70 m/s drops 0.7 m at 25 m.
- **Never sticks to its own robot.** The end passes through its own parts. A rope between two parts of one robot only happens after a split (it already did); I did not add a way to tie one on purpose.
- **Kept from the old code:** the spring rope, the rebuild handling (ropes remember part instances and re-make the spring each tick), reeling that takes up slack first and never runs ahead of the pull.

## What works (checked headless, and the four demo URLs loaded in a headless browser with no console errors)

- Sticks to an enemy and reels itself in: `rope-hooker` stuck to a truck 10.6 m away at 0.75 s and reeled to 3 m by 2.5 s; on a 1423 kg block it reeled itself in at 29 to 52 N of pull, smooth.
- Anchored to the ground: `rope-anchor` sticks to the ground under it, tries to fly off at 5 s and is held at about 4 m off center with 230 to 330 N of pull, lets go at 14 s and flies off.
- Lifting a car: `rope-lifter` sticks to a 12 kg car under it, reels to 3 m, climbs 10 m with it hanging (pull steady at 106 to 140 N, the car's weight is 118 N).
- A laser cutting a rope: `laser-sweeper` sweeps its beam across `rope-anchor`'s rope, cut at 3.03 s; the drone then flies free.
- Heavy on light and light on heavy: a 1423 kg block reels a 12 kg car to 1 m (50 to 80 N), a 15 kg drone reels itself to the block. A 1423 kg block reeling itself along the ground toward a ground anchor pulls a steady 5.7 to 5.9 kN. No jitter in any of them.
- Titans: `titan-woodpecker` ties all 20 floor anchors at 0.72 s and holds. `titan-bastion` ties its anchors at 0.5 s while still settling; 11 of them snap between 0.77 and 0.90 s as the 40 t hull rocks, then it throws again and ends with 35 hooks made and holding.
- `grapple-drone` and `enemy-grapple-drone`: all their done-when tests pass (the AI one hooks a drone, carries it 40 m up and lets go).
- Tests: `grapple.test.ts` rewritten for the rope (15 tests: flight time, falling throws landing short, 60 m limit, ground anchors, own robot skipped, rethrow after home, reel, release, destroyed ends, rebuilds, swinging from a block, a beam cutting the rope, determinism, no hash change without ropes, the def).
- The run report prints every rope out each second: `rope grapple@2,0 (robot 1) tied 4.9 m, pull 300 N, end (-100.0, 0.0), lowest y 0.00, health 100%`, plus `had its rope cut`, `had its rope snap`, `rope was cut at (x, y)` events. `pnpm sim parts` describes the new rope.

## What is weak or broken

- **The rope does not wrap physically.** The pull is the straight line between the ends. The drawn rope lies on terrain and can drape over a ledge, but it does not catch on terrain corners and passes through robots. Next step below.
- **No loose tail after a cut.** The far side of a cut rope just vanishes; the grapple's side flies home from the cut point.
- **A rope pulls about where it is tied.** A drone pulled from a grapple 1.5 m under its center tips over: with the plain gyro (40 N m) the anchor demo flipped into the ground, so the demo drones carry a heavy gyro. Honest physics, but robot builders need to know (it is in the playbook already).
- **Scripts that aim along the barrel will miss far level targets.** `grapple-drone.grapples.js` checks parts on the straight barrel line; past about 30 m the falling end drops under them. Its down hook is fine. I did not rewrite its aiming.
- **`titan-morph`** only throws its anchors in its round 5 fight phase; a 12 s run did not reach it, so I did not see its anchors under the new rope.
- Not checked: the rope in the builder test drive, the rope sound (none), replays saved by older builds that used a grapple (they will not replay the same: their hashes changed, as agreed).
- I never looked at the drawing: no screenshots allowed. The headless browser loaded each demo URL, played 8 to 10 s with no errors, and the readouts matched the headless runs. How it looks (thickness, the green blob, the orange strain glow) is unchecked.

## Cost

- Rope scene, no scripts, robots hanging from a block (`scratchpad/bench-ropes.mts`, 1200 ticks): 10 ropes 0.075 ms per tick before (old grapple) and 0.095 after; 30 ropes 0.194 before and 0.240 after. About 2 microseconds per rope per tick.
- `titan-woodpecker` vs `titan-anvil`, 60 s, 20 anchors tied: 2.17 ms per tick before, 2.11 after (noise). A first version without a box test checked every shell against every rope: 2.72 ms. That is fixed.
- `enemy-grapple-drone` vs `enemy-truck`, 60 s: 0.26 before, 0.26 after.
- Worlds with no rope out: nothing runs (one `active` check per shell, beam and blast).

## Hashes

- No existing golden or determinism hash changed: `golden.test.ts`, `hashes.test.ts`, `determinism.test.ts` pass unchanged (40 tests); none of them has a grapple.
- Robots that use a grapple change, as agreed: `grapple-drone`, `enemy-grapple-drone`, `titan-bastion`, `titan-bastion-r`, `titan-bastion-rw`, `titan-woodpecker`, `titan-woodpecker-r`, `titan-woodpecker-rw`, `titan-morph`. Examples: `titan-woodpecker` vs `titan-anvil` 60 s went from a7df2c8b to e6755313 (same rows every 10 s, same draw); `enemy-grapple-drone` vs `enemy-truck` 60 s went from 1ab4618d (a wins at 58.6 s) to 10a04a68 (draw, truck at 1 of 5 cores).
- None needed fixing: the titans' anchor scripts and the grapple drones' scripts still work (see above). Two grapple-drone tests now wait a few ticks for the end to fly.

## How to try it

`pnpm dev` on this branch (port 5180). Each duel page opens paused: press Space.

1. **Stick and reel in:** `http://localhost:5180/?duel=rope-hooker,enemy-truck&xa=-100&ya=2.5&xb=-82`
   - 0.5 s: the green blob flies right with the rope trailing and sagging. 0.75 s: it sticks to the truck. 0.8 to 2.5 s: the drone reels itself in to 3 m. The truck drives off and drags the drone along by its rope.
2. **Anchored to the ground:** `http://localhost:5180/?duel=rope-anchor,laser-sweeper&xa=-100&ya=6&xb=-82`
   - 0.6 s: the down rope sticks in the ground; reeled to 5 m, the slack lies on the ground. At 3 s the laser starts sweeping and cuts the rope at about 3.03 s (the rope vanishes below the cut and the top part flies home). At 5 s the drone tries to fly off and, cut loose, goes.
   - To see the anchor hold instead, use another opponent: `http://localhost:5180/?duel=rope-anchor,car&xa=-100&ya=6&xb=-60`: at 5 s it leans right and the rope holds it (pull glows), at 14 s it lets go and flies away.
3. **Lift a car:** `http://localhost:5180/?duel=rope-lifter,car&xa=-100&ya=8&xb=-100.5`
   - 0.6 s: sticks to the car under it, reels to 3 m, then climbs 10 m with the car hanging. Watch the rope turn orange-ish under the car's weight.
4. **By hand:** `http://localhost:5180/?duel=rope-drone,enemy-truck&xa=-100&ya=6&xb=-70`
   - W S A D fly, F throws the side rope (right), V the down rope, R reels in, T pays out, X lets go. Try: V into the ground, then fly sideways and swing round the anchor; F at the truck from level, then R.
5. **Titan anchors:** `http://localhost:5180/?duel=titan-woodpecker,titan-anvil&xa=-60&xb=60` (heavy): 20 short ropes under the woodpecker's floor once it lands.

## Next steps

- Physical wrapping: when the straight line between the ends passes through terrain, add a pivot at the corner (the classic grappling hook way); the pull then goes round it. Robots as pivots later, if ever.
- A loose tail on the far side after a cut, that falls and fades.
- Let scripts aim a throw: an output or a helper for the drop (or a `speed` people can feel), and teach `grapple-drone.grapples.js` to lead its side throws.
- Check `titan-morph`'s round 5 anchors under the rope.
- Look at it in the browser: thickness, the blob, the strain color. Maybe a small "thwip" sound on throw and a snap sound.
