# NEXT: servo (rotators strong and fast enough to walk on)

Branch `next/servo`, built 2026-12-21, about 50 minutes of a 2.5 hour box. No new parts, no leg parts, no gait code in the engine.

## How it works

- **Both rotators got a second input, `target`.** `turn` still says "turn this fast". `target` says "go to this angle" (-1 to 1 of the range, the same scale as the `angle` output). While a script (or a held key binding) writes `target`, the rotator is a **servo**: it swings there as fast as its torque allows, brakes, stops on the angle, and holds it hard enough to stand on.
- **Nothing writes `target`: nothing changed.** The input has no value until something sets it, and the rotator then runs exactly the old code. Every existing robot steps bit for bit as before (hashes below).
- **Why legs failed before:** the rotator sized its motor's stiffness on its own body only. A hip carrying a knee and a shin "saw" only the thigh, so it was about 20 times too soft to hold a hull up (stride found the same). The servo sizes on the whole limb it swings (its body and every body jointed below it) and runs 2.5 times stiffer (30 rad/s against 12). The torque caps did not change (600 N m, heavy 4000 N m): they were never the problem.
- **Fast:** up to 10 rad/s (heavy rotator 6), limited by torque. A 4 m arm on the light rotator swings 90 degrees in 0.7 s and stops within 1 degree.
- **Costs:** mass (rotator 1.5 kg, heavy 6 kg), the reaction torque on the hull (a light car with a heavy rotator flipper flips itself over), and energy by the torque it asks for (cheap, see "weak").
- **`"limbsPass": true`** (a blueprint option, not a part): the robot's limbs pass each other, as if side by side in depth. Every tree of bodies hanging by a joint off the hull is a limb. Limbs do not touch each other; each still hits the hull, the ground and other robots. Off by default.
- **Feet are plain frames.** No foot part and no friction change: frames (0.3 against the ground's 0.5) grip fine once the gait is slow enough.

### Demo 1: `servo-walker` (42 kg, 35 parts)
- Four legs. Each leg: hip rotator hanging under the hull, two frames, knee rotator, two frames (the bottom one is the foot). Core and battery in the hull. `limbsPass` on.
- One script (`servo-walker.gait.js`, about 140 lines): finds the legs by itself (a knee's `on` is its hip), measures them, does two-link IK, walks them in two alternating pairs, writes both `target`s each tick. D walks right, A walks left, W stands taller, S crouches.
- It walks toward where its knees point (much better that way, see below), so to turn round it stops and swings its knees through straight, two legs at a time with those feet lifted. That takes about 3 s.
- Shoot a leg off: the script finds the legs again and walks the rest in two groups.

### Demo 2: `servo-flipper` (80 kg)
- A wheeled car with a heavy rotator on its nose carrying a 4 m arm of frames, 60 kg of armor at the back as ballast. Script is 5 lines: F held, arm to 75 degrees; let go, back to -12. A 12 kg car parked on the arm is thrown about 6 m up.

## Design choices and what I rejected

- **An input over a new part.** Logan asked for no extra parts, and the rotator is already the hinge: it just could not hold. One input on both rotators.
- **"Unset" is a real state, not a magic number.** A def input may now have `"default": null`: no value until written (NaN inside, `null` to scripts). Rejected: a separate on/off input (two inputs to set for one thing), a legend setting per part (a script could not switch modes, more blueprint plumbing), and "servo when target is not 0" (writing 0 to mean "go straight" would not work).
- **No integral term in servo mode.** It wound up during a fast swing and carried the arm 8 degrees past. At this stiffness a 200 N m load sags about half a degree, so it is not needed.
- **The aim runs its own profile** (speed up at half the torque, cruise, brake). Two simpler versions failed: no ramp (the aim jumped ahead, overshoot), and coupling the aim's speed to the joint's (positive feedback, worse overshoot). New state `aimRate`, hashed only once a servo has run.
- **limbsPass on the blueprint, not on a part.** Stride put `joint.limb` on its hip part. Here no part is a leg part, so the option is the robot's. Rejected: switching self-contact off for every robot (would change existing robots that touch themselves, and costs a JS callback per contact on every jointed robot). The physics hook is stride's, unchanged in spirit: it is set only on the marked robot's colliders, so other worlds step exactly as before.
- **No foot part, no wheel brake.** A braked wheel as a foot was the fallback (friction 1.5), but frame feet already work at a slow cadence, so nothing was added.
- **Knee direction is the script's business, not the engine's.** I found the walker only walks well toward where its knees point (bird knees walking backward slip and drift: walking left with knees pointing right moved the robot right). The fix is choreography: flip the knees to turn round.
- **Rejected a wave gait for 3 legs** (one foot up at a time). It fell over more: lifting an end leg left the two others not straddling the weight. Two alternating groups stay.

## What works

- `servo-walker`: about 26 m right and 26 m left in 11 s of walking (2.3 m/s), tilt under 9 degrees walking, under 13 turning round mid-walk. Energy about 14 J/s.
- Loses a leg (10 s after, headless): middle leg gone, 3.3 m right and 7.1 m left; end leg gone, 19.6 m right and 7.8 m left; a knee gone, keeps walking (test: over 4 m in 6 s, tilt under 25 degrees).
- `servo-flipper`: throws a car about 6 m up, stays on its wheels.
- `limbsPass`: two arms swung into each other pass with it and block each other without (test). The compact walker without it: 37 self-impacts in 12 s and 18.5 m; with it: 23 and 20.9 m.
- The same gait script walks a 151 kg version on heavy rotators with armor in the hull: 33 m right, 19 m left in 13 s (not shipped, tilts a lot).
- In the app (headless browser, my own dev server, no screenshots): `?duel=servo-walker,car` loads with no console errors; D walked it 17 m, A brought it back 15 m. `?duel=servo-flipper,car&xb=-393&yb=3`: F threw the car from 1.9 m to 6.1 m, flipper upright.
- `pnpm sim validate`, `show` (says "limbs pass each other"), `run`, `determinism` all work on both. `pnpm sim parts` lists `target ... (off until something sets it)` and the servo numbers with units. The builder's input words say "off until something sets it".

## What is weak or broken

- **Servos are cheap.** The walker spends about 14 J/s. A behavior cannot ask for more than its part's `powerDraw`, and raising `powerDraw` changes every turret's energy (and hashes). Your notes say energy is secondary, so I left it. Question below.
- **"The hull must take the torque"** only as physics: the reaction torque tips a light hull. There is no structural stress (a hull does not break from torque). The `stress` topic may cover that.
- **Losing both legs at one end** tips it onto the stumps (66 to 91 degrees). Physical, but it then crawls badly.
- **Heavy walkers tilt** 31 to 41 degrees: the script's leveling is a simple height bias.
- **Turning round takes 3 s** and the hull rises about 0.8 m while the knees go through straight.
- A servo is not "busy" for repair while it moves (adding `target` to `busy` would make every unset rotator look busy, since NaN is not 0).
- The builder has no checkbox for `limbsPass` and no place to set servo key bindings by angle; it is JSON for now (bindings on `target` do work: hold a key to go to an angle).
- Not checked: replays recorded in the app with the walker, tournaments, the builder editing these blueprints and saving them (serialize keeps `limbsPass`, but I did not click through the builder), mirrored or placed copies of a `limbsPass` robot.

## Cost (tick time)

- `pnpm sim bench`, base and branch run paired twice on a loaded laptop: battle 10.79 / 6.79 ms (branch) against 12.02 / 6.75 (base); big 0.77 / 0.69 against 0.75 / 0.71. Same within noise, same bench hashes.
- `servo-walker` walking: about 0.55 ms a tick (1.05 on one loaded run); main's piston `walker`: 1.4 to 2.8 ms on the same runs.
- A servo walks every body group of its robot once a tick (mass readings are cached per tick), so a titan with many servos would pay per servo times groups. Not measured on a titan.

## Hashes

- **No existing hash changed.** `golden.test.ts`, `hashes.test.ts`, `determinism.test.ts`: 40 of 40 pass with goldens untouched. Duels base against branch: `titan-anvil-rw vs titan-anvil-r` 40 s `d4e3d51c` both; `enemy-walker vs walker` 40 s `c8bb8341` both. Bench hashes identical.
- One hash detail I had to fix: wrecks hash their latched inputs, and the new unset input appeared there. Unset values are skipped in that loop.
- Three tests changed on purpose because they list a rotator's inputs or a part's spec: `app/test/scriptView.test.ts` (two lists now include `target`) and `sim-core/test/partSpec.test.ts` (an unset default is `null` in the spec scripts receive).
- Full suite (once, at the end): 2154 passed, 3 failed (the three above), then fixed and rerun: 31 of 31 pass in those files. Typecheck clean in all packages.

## How to try it

Start the app from this branch (your preview server on `next/servo`), then:

1. **Walker:** `http://100.91.244.73:<port>/?duel=servo-walker,car&xb=-300`
   - Space to unpause. Hold **D**: it walks right (pairs of legs taking turns). After 5 s or so let go and hold **A**: it stops, swings its knees round two legs at a time (about 3 s), then walks left. **W** / **S** raise and lower it.
   - **Shoot a leg off:** STRIP in the world toolbar, click a knee (the rotator halfway down a leg) or a hip (just under the hull) while walking. It walks on with the legs it has left. Strip both legs at one end and it tips onto the stumps.
   - Try taking `"limbsPass": true` out of `blueprints/servo-walker.json`: the legs start clacking into each other.
2. **Flipper:** `http://100.91.244.73:<port>/?duel=servo-flipper,car&xb=-393&yb=3`
   - Space to unpause; the car drops onto the arm. Tap or hold **F**: the arm snaps up and the car flies about 6 m. D / A drive.
3. **Headless:** `pnpm sim run servo-walker --x -100 --y 7 --seconds 18 --keys "d:1-7, a:7-18"`, and `pnpm sim run servo-flipper --x -100 --y 1 --seconds 6 --keys "f:2-3.5" --drop car@0:-93,2`.

## Next steps

- **Question: should servos cost real power?** Recommendation: leave it (energy is secondary for you). If yes: a servo draw by mechanical power (torque times speed), which needs the behavior API to allow a draw past `powerDraw`, or a `powerDraw` raise accepted as a hash change for every rotator.
- Put the gait on the shelf (`behaviors/walk.js` with slots for hips and knees) so any legged robot gets it from the builder.
- Builder: a "limbs pass each other" checkbox, and a servo binding helper ("hold J: go to 45 degrees").
- Better leveling for heavy walkers (hip heights from the hull's tilt and its rate), then a titan walker on heavy rotators.
- Find out why a leg walking against its knee slips (foot box tipping on a corner is my guess).
