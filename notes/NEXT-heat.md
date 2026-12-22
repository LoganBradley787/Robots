# Heat: heat that just works, with radiators

Branch `next/heat`, from main 88405283. Built 2026-12-22, about 00:17 to 01:05.

## How it works (plain words)

- World rule **Heat**, off by default. World menu row "Heat", `?heat=1` in the URL, `--heat` on `run`, `duel`, `flash`.
- Lasers and guns warm as they work: a laser by its beam, a gun by each shot. Heat reads 0 to 1.
- Up to half hot, a weapon works at full strength. From half to full it slows evenly: a laser's beam thins (and draws less energy), a gun fires slower. At full it would stop, but it never gets there while anything cools it: it settles where heat in equals heat out.
- Nothing breaks from heat. No damage, no cook-off, no surprise cutoff.
- A weapon cools itself a little. A laser with nothing else burns full for about 2 s, then settles near a quarter strength. A gun fires full for about 6 s, then settles near half its rate. Let go and they cool back to full in several seconds.
- **One new part: the radiator** (`Hr^ Hrv Hr< Hr>`, arrow = the way its fins face). It cools every hot laser and gun on its robot, turrets included, at any distance. No pipes, no routing.
- The only placement rule: the cell its fins face must not be one of its own robot's parts. `validate` warns `RADIATOR_BLOCKED` otherwise.
- Three radiators keep one laser at about 94 percent for as long as you hold it. One keeps a gun at full.
- Radiators are fragile (30 health, 0.5 kg). Lose them and your lasers go back to short bursts.
- You see it: a warm weapon glows dull red, orange at half (where it starts to slow), yellow to white toward full, and flickers once it is slowing. Radiators glow at the heat they are working at. A slowed laser's beam is visibly thinner (the beam already drew by power).
- Scripts read it: lasers and guns have a `heat` output (0 to 1).

## Design choices and what I rejected

- **One heat value per weapon, not per robot.** Each laser glows by its own heat, heat travels with the part when a robot splits, and a turret laser can be hotter than a fixed one. A single robot pool was simpler but every laser would glow the same and splits would need a rule.
- **Radiators share by how hot each weapon is** (they run at the heat-weighted heat of the hot weapons and shed their rating times that). One hot laser gets all of them; two equally hot lasers get half each. It conserves heat and needs no tuning per robot.
- **No distance.** Rejected a max range: it brings back the placement puzzle that pipes were, and on a titan it would mean radiators sprinkled next to every gun cluster (housekeeping). The one rule is "fins face open air". Radiators go by energy chunk, like the energy pool: a piece that breaks off keeps the radiators it holds.
- **Slow, not damage.** Logan asked for "slow down or stop, seen coming, no hard surprise cutoffs". The old build cooked parts after 30 to 45 s with no warning. Damage stays paid in parts, by weapons.
- **Only weapons warm.** Thrusters, boosters, batteries, reactors do not. The reactor already has its own overload heat (untouched). Cannon and lance are not included: they are already limited by charge time and energy.
- **Guns warm gently** (first try settled at a third of their rate; now about half): with heat on, gun titans would otherwise need dozens of radiators to keep firing, which is the "covered in housekeeping parts" Logan does not want. Heat is mainly a laser mechanic.
- **The heat numbers live in the part files** (`heat` block on laser and gun, `radiator` block on the radiator), so another part can warm by adding a block. `world/heat.ts` never names a part type.
- **Left out, as asked: coolant tank, heat sink, heat seeker.** My view:
  - Heat sink: no. It would only stretch the first burst; a radiator does the job that matters.
  - Coolant tank: no. A consumable burst cooler is a second resource to babysit.
  - Heat seeker: the only one that might earn a place later, as a sensor that sees only hot robots (lasers firing glow; a robot that holds fire hides). It is a sensor mechanic, not a cooling part, so it would not add housekeeping. Not now.

## What works

- Measured: `heat-car` (turret laser, three radiators on its back, armored front, mast and roof) against `heat-car-bare` (the same without radiators), duels up to 90 s, both sides:
  - heat off: the bare car wins both sides (46.3 s and 47.0 s).
  - **heat on: heat-car wins both sides** (46.5 s and 42.6 s). The burn lasts about 10 s; heat-car's laser runs at 98 to 99 percent strength, the bare one at 47 to 60 percent on average, peaking at 87 to 89 percent heat.
  - Seed does not change these duels (seeds 1 and 2 give the same results). The earlier, lighter version of the cars (no armor on the mast) went 8 of 8 for heat-car with heat on and 8 of 8 for bare with heat off over seeds 1 to 4, but its fight was decided in about 1 s.
- `heat-car-roof` (the same radiators on the roof) loses all three to the enemy's beam as the enemy turret sweeps down onto it, then loses to both the bare car (52.6 s) and heat-car (44.8 s): "where you put radiators matters".
- Turret lasers are cooled by body radiators (test).
- Anvil (`titan-anvil-rw` vs `titan-anvil-r`, 60 s, seed 1): heat off 84.3 / 90.1 percent left, draw; heat on 85.7 / 89.2 percent, draw. Its guns fire in bursts and stay at 98 to 100 percent of their rate; its 4 lasers never fired in that minute. Sensible.
- Shatter pair (60 lasers each), 60 s: the same winner at the same second with heat on; its lasers fire in short bursts and never pass 48 percent heat.
- Determinism and replays: the rule is logged in the input log, a replay through JSON matches, turning it off clears all heat. Tests in `packages/sim-core/test/heat.test.ts` (12) and `packages/app/test/heatGlow.test.ts`.
- Headless browser (my own dev server, no screenshots): `?duel=heat-car,heat-car-bare&heat=1` loads, the world has the rule on, temps rise as the fight starts, no console errors or warnings. The Radiator shows in the builder's Energy drawer.

## What is weak or broken

- **Nobody has looked at it.** I could not take screenshots, so the glow's size, color and flicker are untested by eye. The World menu row "Heat" was not seen either (it follows the "Smoke and jammers" row exactly).
- **Heat rarely matters in today's stock fights.** Stock laser robots fire short bursts (lasers kill or get killed in a second or two, and batteries run dry). Heat bites in sustained burns through armor, which is what heat-car does. The enemy laser drone mirror and the Shatter pair play out the same.
- Laser against laser at equal height is a coin toss: in a run started 300 m apart (inside reach) the turrets cut each other's masts in the first sweep. The demo duels start 800 m apart and drive in, which is reliable.
- Stock turret scripts do not go for radiators: their `WORTH` tables (50 copies across blueprints) do not list them, so a radiator is worth 1 like an unknown part. A script can find them with `scan(c.id, { of: 'radiator' })`. I did not touch those scripts.
- With heat off, heat-car-bare beats heat-car. I did not dig into why (one more column, 1.5 kg at the back).
- Not checked: a robot splitting while hot (the code keeps heat on the part, untested), repair making a new radiator (should just work: it is a plain part), titans with radiators, `flash --heat` output (it uses the duel code).

## Cost (tick time)

- Heat step alone, two Anvils with every gun and laser warm (208 warming parts): **0.012 ms a tick** (a whole tick is about 2 to 5 ms here). Measured by timing 2000 calls of the step on a live world.
- Whole duels on the shared laptop (load average 6 to 7) are too noisy to show it: Anvil pair 60 s, main 5.45 ms, branch heat off 5.24 ms, branch heat on 4.22 ms (and 9.10 ms on a later, busier run). Shatter pair: heat on 11.40 then 7.73 ms, heat off 6.59 then 11.24 ms. The step itself is a hundredth of a millisecond.
- Robots with no warming parts and no radiators cost one cached lookup a tick. The lists are rebuilt only when the robot changes.

## Hashes

- **No existing hash changed.** `determinism.test.ts`, `golden.test.ts`, `hashes.test.ts` pass unchanged. Full suite: 2162 tests, all pass after updating the one list test below (`scriptView.test.ts`). Anvil 60 s on main and on this branch with heat off: both `009aef81`.
- Lists (not hashes) updated for the new part and flag: part order and health in `partDefs.test.ts`, the known-parts message in `validate.test.ts`, the builder key row in `cli/test/parts.test.ts`, flag lists in `cli/test/flags.test.ts`, script completion offering `output heat` for a gun in `app/test/scriptView.test.ts`.
- Lasers and guns have a new `heat` output; scripts see one more key in `out`. No golden moved.

## How to try it

Start the dev server (`pnpm dev`, port 5180). The duel starts paused: press play.

1. **The headline:** `http://localhost:5180/?duel=heat-car,heat-car-bare&heat=1`
   - Both cars drive in for about 30 s. From about 34 s they burn each other's front armor.
   - Watch the **right car's (bare) laser**: red within a second, orange and flickering about 2 s into the burn, then near white, its beam thin. The **left car's laser** stays dull red to orange and its beam stays fat; its three radiators on its back glow with it.
   - The bare car's core goes at about 46 s. Best window: 33 to 47 s.
2. **Same fight, heat off:** `http://localhost:5180/?duel=heat-car,heat-car-bare` (the bare car wins, at about 46 s).
3. **Radiators are targets:** `http://localhost:5180/?duel=heat-car-roof,heat-car-bare&heat=1`
   - When the fight starts (about 34 s), the bare car's turret sweeps down across the left car's roof and its radiators pop; from then the left car's laser goes orange to white like the bare one's, and it loses at about 53 s.
4. **Sandbox:** World menu, Heat on, then build a laser with radiators (Energy drawer, Radiator) and hold fire. Turn one radiator to face into the robot and watch `validate` (Test) warn.
- Headless: `pnpm sim run heat-car --heat --x -400 --y 2.5 --seconds 50 --world worlds/arena.json --drop heat-car-bare@0:400,2.5:enemy:flip` prints each weapon's heat every second; `pnpm sim duel heat-car heat-car-bare --heat --seconds 60` gives the heat lines per side.

## Next steps

- Look at it in the browser and tune the glow (alpha, the outer rim, flicker speed).
- Give the stock turret scripts a `radiator` worth (about 6) so AI goes for them, or put that in the shelf's aim-and-fire as a choice.
- A titan with radiators and heat on (Shatter with a radiator band) once Logan decides whether heat should ever be on in judging.
- Maybe a small heat readout per weapon in the robot readout (Debug panel), next to energy.
- If heat should matter in stock laser fights, the lever is the laser's `make` and `hold`, not new parts.
