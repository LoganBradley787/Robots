# NEXT: ion cannon, plus limping as a toggle

**2026-12-24: the surge shot is removed** (Logan). Everything about it below is history.

Branch `next/ion`, from main 88405283. Nothing merged, nothing pushed.

## How it works (plain words)

**Ion cannon** (new part `ioncannon`, builder Tools, legend `Io^ Iov Io< Io>`):
- It is a gun. Hold `fire` and it shoots a slow violet bolt (40 m/s, flies straight, no drop) once every 2.5 s. Each shot costs 400 J from the robot's pool. With no energy it does not fire.
- Where the bolt lands (a part, or the ground), every powered part of any robot within 6 m goes dead for 2 s. Your own parts too, so keep 12 m off.
- "Powered" is worked out from the part data: it draws power, stores energy, makes energy (reactor, solar) or is a gun. Frames, armor, warheads, decouplers, fins and flares are never touched.
- A dead part does nothing and is not hurt:
  - thrusters and propellers push nothing, wheels coast, rotators and pistons go slack, gyros stop;
  - sensors see nothing, lasers burn nothing, guns do not fire;
  - batteries are out of the pool (the charge waits inside them), reactors and solar make nothing.
- **A dead core** (my call): its scripts pause and its robot's controls rest, as if nobody held a key. Script state, inbox and marks wait; `setup()` does not run again. After 2 s it carries on from where it was, and held keys work again. I think this is the least surprising option. The other option, keeping the last outputs latched, would leave a "dead" drone flying perfectly.
- No immunity: a new hit restarts the 2 s.
- In the app: a violet ball with a halo, a violet ring that grows to 6 m where it lands (so you see the reach), and dead parts tinted dark violet until they come back.

**Limping** (world rule, OFF by default everywhere):
- Hurt parts get weaker from the first hit: thrusters and propellers push less and sputter below half health, wheels, gyros, rotators and pistons lose torque, guns spray, lasers burn weaker, sensors see less far, solar gives less, and hurt batteries leak.
- Hurt parts smoke, and sputtering parts throw sparks. There is no fire and no fire code.
- Where to find it: the world screen's **Sandbox** menu, first row under a new "World rules" header, with a one line hint under it. There is no menu called "World": the world rules have always lived in Sandbox. I think you may have meant that one. If you want a menu literally named World, say so.

## Design choices and what I rejected

- **The ion cannon is a gun with an `ion` block, not a new mechanism.** Shells already fly, hit, hash and draw. The only new gun data is `gun.energy` (J per shot) and `gun.gravity` (0 to 1). Any gun def can use them, and both default to the old behavior.
  - Rejected: a charge-up behavior like the EMP coil's. It needs more code, and Logan asked for a bolt, not a charge.
- **"Powered" comes from the def** (`isElectric`), with an optional `electric: true|false` override. There is no list of part types in the engine.
- **The status slot** (`damage/status.ts`, `PartInstance.status`): taken from build/weapons and polish/limping. It has three fields: `sputter` (limp), `ion`, `surge`. Each is an absolute tick, hashed only once set. When an ion mark ends and nothing else is in the slot, the slot is removed, so a part hashes as if it was never hit.
- **The burst works on cells, not part centers.** A big part (reactor, cannon) is caught if any of its cells is within 6 m. Same rule as blasts.
- **Surge** (the "everything to full power" sister): not a new part. It is a `surge` input on the same cannon, and the turret scripts take a `surge` param (0 or 1). Surged parts get every input at its max for 2 s.
- Rejected: an immunity window, a damage component, and EMP, nets, fire, gravity mine or flamer from build/weapons.

## What works

- **Ion drone drops a drone** (headless, `run ion-drone --x -100 --y 20 --drop enemy-gun-drone@0:-30,25:enemy:flip`):
  - first ion burst at 3.8 s (11 parts dead), second at 6.5 s (20 dead);
  - the enemy loses sight, falls, and crashes at 9.45 s, losing 16 parts.
  - The ion drone still loses the fight afterwards: it has only one gun, against two.
- **Ion tower vs titan-anvil**: one burst kills 24 parts of 3096, a patch, not the robot. Bursts at 2.6 s and 4.3 s. The titan's laser kills the tower at 8.3 s.
- **Faraday comparison**: done, numbers below. The armor-shields option is behind a Sandbox row and `--faraday on`.
- **Determinism**: `pnpm sim determinism ion-drone ... --limp on --faraday on` gives the same hash twice. A replay with the Faraday rule logged plays back to the same hash (test).
- **Tests**:
  - new `packages/sim-core/test/ion.test.ts` (5 tests): cut, surge, energy per shot, Faraday shielding, replay;
  - ported `limp.test.ts` (8 tests);
  - part list tests updated for the new part (lists only, no hashes);
  - **full suite: 219 files, 2162 tests pass** (vitest, 2 workers, 8.3 min).
- **Browser**: I loaded my own dev server in a headless shell, read text only, no screenshots. The ion duel, the titan duel, the limp duel with `?limp=1&faraday=1`, and the builder (Ion cannon is in the palette) all ran 12 s with 0 console errors or warnings.

### Faraday (armor blocks ion): numbers

A sweep fires 36 bursts around each robot, one every 10 degrees, each landing on its outermost part. Count is parts dead per burst.

| robot | parts (electric) | Faraday off: mean / bursts with 0 | Faraday on: mean / bursts with 0 |
|---|---|---|---|
| enemy-gun-drone | 52 (25) | 17.8 / 0 of 36 | 17.8 / 0 |
| enemy-walker | 87 (20) | 6.6 / 0 | 2.2 / 24 |
| enemy-popout-gun-drone | 104 (49) | 19.4 / 0 | 18.6 / 2 |
| nano-drone | 40 (27) | 22.5 / 0 | 21.2 / 4 |
| titan-anvil | 3096 (2239) | 19.7 / 1 | 4.8 / 24 |
| titan-bastion | 2268 (293) | 5.1 / 13 | 0.4 / 32 |
| titan-juggernaut | 5177 (988) | 6.4 / 13 | 3.5 / 22 |
| titan-palisade | 1466 (747) | 14.5 / 0 | 13.7 / 1 |
| titan-woodpecker | 1233 (416) | 6.7 / 9 | 3.2 / 24 |
| titan-hive | 1222 (571) | 13.3 / 5 | 13.0 / 5 |

- In real fights (ion-tower vs titan-anvil): Faraday off gave 24 and 10 parts per burst, Faraday on gave 0 and 0. Against titan-bastion: off 2 and 2, on 0 and 0.
- **Recommendation: Faraday OFF (no shielding).**
  - Armor already protects without the rule: thick armor keeps the powered parts more than 6 m from where bolts land. Bastion loses only 5 parts per burst, and 13 of 36 hits catch nothing.
  - With the rule on, armored titans become nearly immune (Bastion 0.4, Anvil 4.8 with 2 bursts in 3 catching nothing). Armored walkers lose nothing on 2 hits in 3. That is your "then it might just become useless".
  - Off is also one rule less to explain.
  - If you agree, I would delete `ionShield`, the rule and its Sandbox row.

### Surge experiment: verdict

- Surge with the same ion drone against enemy-gun-drone, 40 s: 5 surge bursts (17 to 22 parts held at full each).
- The enemy shot back harder: 239 shells fired against 135 in the cut run, because its guns were held on fire. It was thrown upward to 130 to 150 m and took no damage. The surge drone lost.
- **Verdict: not good as a weapon.** It hands the target free full power and sprays its guns. It mostly makes drones rocket up, and they recover.
  - It might be fun against cars (wheels to full) or against a robot near a wall or the ground, but I did not test that.
  - It was nearly free to build: one input, one status field, a channel override.
  - Keep it as a toy at most. Cut is the weapon.

## What is weak or broken

- **Nobody has seen it.** No screenshots were allowed, so the bolt, the ring, the violet tint, the limp smoke and sparks, and the new Sandbox rows have never been looked at. Expect tuning of sizes and colors.
- **The demos are lopsided.**
  - The ion drone drops the enemy, then loses the gunfight: one gun against two.
  - The ion tower dies to the Anvil's lasers in about 8 s, so you see two bursts.
  - The ion drone's turret only covers the right side (it is a copy of enemy-gun-drone with the right gun swapped).
- **Aim**: a 40 m/s bolt is easy to dodge on purpose. The turret script leads targets, but drones that jink make it miss often. In the drone run, 4 of about 6 shots burst near the target.
- **Self hits happen**: the drone stunned itself once (now kept 12 m off by the `margin` param, default 6 m past the radius).
- **Not checked**:
  - fabricator bays, missiles still attached (scoped cores), placed robots with several cores: only the primary core's death pauses scripts;
  - limping and ion together beyond one determinism run;
  - replays saved from the app.
- **Limp port**:
  - `limp-census` was not ported (it was mostly fire counting).
  - The branch's laser afterglow was not taken.
  - Scripts now see `spec.limp` numbers even with the rule off (harmless, no hash change).
- `pnpm sim parts` lists the ion cannon, but its text line does not mention the ion burst yet.

## Cost (tick time)

- **The laptop is shared, so timings swing about 2x between runs.** Two runs each, base (88405283) vs branch, ms per tick:
  - `bench battle` (6 against 6): base 11.38 and 7.38; branch 7.54 and 13.33;
  - `bench big`: base 0.85 and 1.28; branch 0.71 and 2.10;
  - enemy-gun-drone vs enemy-walker, 90 s: base 0.75 and 1.87; branch 0.82 and 0.87;
  - titan-anvil-rw vs titan-anvil-r, 30 s: base 4.16; branch 4.37.
  - No measurable change. The bench hashes match too.
- **With nothing hit, the added work per tick is two `ionized.length > 0` checks, plus one `part.status?.ion` check per behavior and per gun.**
- **One burst** costs 0.32 to 0.64 ms on a titan (0.8 ms with Faraday) and 0.01 ms on a drone. This happens once per hit (every 2.5 s per cannon at most). The pools are rebuilt when a cut starts or ends.
- While a core is dead or a part is surged, that robot's channel map is copied each tick. On a titan that means re-reading its behavior inputs for those 2 s. Not measured separately: ion-tower vs titan-anvil ran at 5.1 ms per tick average with bursts in it.

## Hashes

- **No existing hash changed.**
  - `test/determinism.test.ts`, `packages/cli/test/golden.test.ts` and `hashes.test.ts` all pass, with no golden touched.
  - Base vs branch duels: titan-anvil-rw vs titan-anvil-r, 30 s, bounds off, `4b27a14f` both. enemy-gun-drone vs enemy-walker, 90 s, `61d4f524` both.
  - Bench hashes: battle `ca94edbf` both, big `c7ad3193` both.
- Lists that changed because there is a new part (not hashes): partDefs palette and health lists, validate's known parts message, the CLI parts table keys, and the CLI flag lists (`--limp`, `--faraday`).
- New: limp on in gun-drone vs enemy-gun-drone, 120 s: `b08aee1b` (off: `9b2fdf40`).

## How to try it

Start the dev server (`pnpm dev`, port 5180), then:

1. **Ion drone drops a drone**: `http://100.91.244.73:5180/?duel=ion-drone,enemy-gun-drone&xa=-100&xb=-30&ya=20&yb=25`
   - From about 4 s, violet bolts leave the ion drone's right turret. Watch for the violet ring (6 m) where one lands, and the enemy turning dark violet.
   - Its propellers stop and it falls; the first big crash is at about 9.5 s.
   - Press Space if it starts paused.
2. **A patch of a titan goes dark**: `http://100.91.244.73:5180/?duel=ion-tower,titan-anvil&xa=-80&xb=40`
   - At about 2.6 s and 4.3 s a 6 m patch of the Anvil (about 24 parts) goes dark violet for 2 s while the rest keeps fighting. The tower dies at about 8 s.
   - In the sandbox you can place an ion-tower next to any titan and watch it longer.
3. **Armor shields (the rejected option)**: the same URL plus `&faraday=1`, or Sandbox menu, "Ion test: armor shields". The Anvil's armored top then stops it: nothing goes dark.
4. **Limping gunfight**: `http://100.91.244.73:5180/?duel=gun-drone,enemy-gun-drone&xa=-120&xb=120&limp=1`
   - Turn it on or off from the Sandbox menu, first row ("Limping").
   - Watch for wisps of smoke from hurt parts, sparks from sputtering propellers, and drones tilting as one side limps.
   - With limp on, the fight at 800 m starts near 55 s; I did not check how soon it starts from xa/xb 120.
5. **Build your own**: the builder's Tools drawer has "Ion cannon". Give it a `fire` key binding (or tag it `<name>.gun` on a rotator tagged `<name>.rot` and copy `blueprints/ion-drone.turrets.js`). Hold the key: 400 J a shot.
6. **Surge toy**: in the ion drone's turrets script set the param `surge` to 1 (builder Scripts tab). Bolts and rings turn gold, and the target is held at full power.

Headless: `pnpm sim run ion-drone --x -100 --y 20 --seconds 20 --drop enemy-gun-drone@0:-30,25:enemy:flip` prints `ion burst at (x, y), N parts dead on B` events. `--faraday on` and `--limp on` work on run, determinism, duel and flash.

## Next steps

- **Decide Faraday**: I recommend off. If you agree, I delete `ionShield`, the world rule, the Sandbox row and `--faraday`.
- **Decide surge**: I recommend dropping it, or keeping it as a toy without a menu.
- **Look at it in the browser** and tune the bolt size, the ring and the tint. Maybe add a crackle on dead parts while they are dead.
- **Better demos**:
  - an ion drone with turrets on both sides;
  - an ion plus gun "hunter" pairing that shoots the dropped target;
  - a tower with armor so it survives longer against a titan.
- `pnpm sim parts` text for the ion block. A builder inspector line ("cuts power within 6 m for 2 s").
- Check scoped cores (missiles on a rack) and fabricator bays under ion.
- Limping: a census without fire, and a look at the smoke and sparks in the browser.
