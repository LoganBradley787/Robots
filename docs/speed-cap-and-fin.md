# The 400 m/s speed cap and the unstable fin (2026-11-27)

Two oddities another agent saw: nothing goes past exactly 400 m/s, and a lone fin at high speed flips its velocity every tick, pinned at 400 m/s. Both are real. The cap is Rapier's. The flip is the fin's explicit force overshooting, and the cap is what stops it running away.

## 1. The cap is Rapier's, not sim-core's

- **Where:** Rapier (Rust) `IntegrationParameters::normalized_max_linear_velocity`, default `400.0`, scaled by `length_unit` (`src/dynamics/integration_parameters.rs`: "Maximum linear velocity a body may have after each solver substep (default: `400.0` m/s) ... set to `Real::MAX` to disable"). The Rapier changelog (v0.35.0-beta.0, 2 August 2026): "Body velocities are now capped each substep: linear speed at `IntegrationParameters::max_linear_velocity()` (default 400 units/s) and rotation at ~45 degrees per step (`RigidBody::set_allow_fast_rotation` bypasses the angular cap)."
- **Our build:** `@dimforge/rapier2d-deterministic-compat` 0.20.0 has it compiled in. Its JS API exposes neither `normalizedMaxLinearVelocity` nor `setAllowFastRotation` (only `lengthUnit`, which scales the cap along with the contact and sleep tolerances). sim-core has no clamp of its own (`grep` for a max speed finds only the wheel's motor target and the metrics).
- **Measured on raw Rapier** (no sim-core, scratch script):
  - A 0.25 kg box pushed by 100 N: 400.00 m/s after 1 s and every second after. `setLinvel(1000, 0)` reads 400 after one step. Diagonal `(1000, 1000)` reads `(282.8, 282.8)`: the cap is on the speed, not each axis.
  - The same at dt 1/30, 1/60, 1/120, with 1 or 8 solver iterations, with CCD on, with a 2 m box, with no collider: always 400. `lengthUnit = 2` makes it 800.
  - **Spin:** `setAngvel(1000)` reads 47.12 rad/s at dt 1/60, 94.25 at 1/120, 23.56 at 1/30: always pi/4 rad (45 degrees) per step, whatever the solver iterations.
  - **Not on joints:** a body on a multibody joint is not capped at all. A hull with a wheel on a revolute joint, pushed by 200 N for 20 s, reached 862 m/s; a wheel driven by 20 N m on its joint reached 199 rad/s while a free ball given the same torque stopped at 47.12. In our sim that means a robot with wheels, rotators, pistons, or a turned root (`keepRootAngle`) has no cap, and every other body has both.
- **Does it bite today?** Hardly:
  - Air drag is `0.0025 * cells * v^2`, so a body tops out at `400 * sqrt(boosters / cells)` m/s (400 N a booster or swivel thruster). Only a body that is all booster cells reaches 400, and only in the limit: a lone burning booster chunk (debris keeps its throttle) heads for exactly 400 m/s from drag alone. The speed flyer's 347 m/s is drag too.
  - All 31 golden scenes, instrumented: the fastest body is 320 m/s (cannon-drone-vs-hunter), 0 body-ticks at 400. Nothing but jointed wheels passes 45 rad/s (they are not capped; longcar-bomb's wheels reach 47.8).
  - The spin cap could bite a plain body spun by a gyro: spin drag alone would let a 5-cell body under 200 N m reach about 140 rad/s, Rapier stops it at 47 (7.5 turns a second).
- **Fix:** none needed now. Treat 400 m/s and 45 degrees a tick as a rule of the world (worth a line in `docs/design/03`). Raising or removing it is not possible through our Rapier JS API except by `lengthUnit`, which changes every contact tolerance and every golden hash. If it ever matters (a railgun, a spinner weapon), the options are a Rapier JS build that exposes the parameter, or `lengthUnit` with a full rebaseline. The inconsistency (jointed bodies uncapped) is the more surprising part; a sim-core cap on them would only change runs where something passes 400 m/s, but I see no need yet.

## 2. The lone fin is an explicit force that overshoots

- **The force** (`packages/sim-core/src/behaviors/fin.ts`): `F = -k (v . n) |v| n` at the fin's cell, `k = 0.5 * 1.2 * area = 0.36`, applied for the whole tick (Rapier integrates a constant force over the step's 8 substeps, so the change in velocity is `F dt / m`). In the motion across the plate this is linear damping with coefficient `c = k |v|` (N per m/s), where `|v|` is the whole speed, mostly along the plate.
- **Explicit Euler on damping:** each tick the speed across the plate is multiplied by `1 - c dt / m_eff`, where `1 / m_eff = 1 / m + arm^2 / I` for a fin at lever `arm` about the center of mass. Call `s = c dt / m_eff`:
  - `s < 1`: it shrinks, as it should.
  - `1 < s < 2`: it overshoots and flips sign every tick but still shrinks.
  - `s > 2`: it flips and grows every tick. The fin pumps energy in: the across speed grows until the plate is broadside, the speed grows until Rapier's cap holds it at 400 m/s, and from then on the velocity flips sign every tick, pinned at 400. That is exactly what was reported.
- **For a lone fin** (0.3 kg, arm 0): `s = 0.36 * v / 60 / 0.3 = v / 50`. Overshoot from 50 m/s, runaway from 100 m/s, whatever the angle of attack (it is the speed along the plate that sets `c`).
- **Reproduced headless** (the real `fin` behavior on a lone 0.3 kg body in a `PhysicsWorld`, no gravity, 120 ticks, 0.6 degrees off the plate):

  | start speed | sign flips of the across speed | largest across speed | speed after 2 s |
  |---|---|---|---|
  | 40 m/s | 0 | 0.08 | 40.0 |
  | 60 m/s | 64 | 0.12 | 60.0 |
  | 99 m/s | 120 | 0.97 | 99.0 |
  | 101 m/s | 120 | 15.9 | 102.2 |
  | 120 m/s | 120 | 400 | 400 |
  | 300 m/s | 120 | 400 | 400 |

  At 120 m/s and 1 degree it reaches 400 m/s in 12 ticks (0.2 s) from nothing. With 1 kg the thresholds move to 167 and 333 m/s; with 3 kg to 500 and 1000 (out of reach). The numbers match `m / (k dt)` and `2 m / (k dt)` to the m/s.
- **Arms matter:** a fin far behind the center of mass also damps the spin, and `arm^2 / I` can be several times `1 / m` (a uniform rod with a fin at its tip: 3 times). So a light missile with tail fins can overshoot in its turn well before its sideways speed does.
- **Plain air drag on light parts does not have this problem** below the cap. It takes `0.0025 * cells * v * dt / m` of the speed a tick, so it reverses the motion only past `m / (0.0025 dt)` per cell: 4800 m/s for the lightest cell (a 0.2 kg flare), 7200 m/s for a 0.3 kg one. Small wobbles around the path start to ring at half that (the drag is quadratic along the motion): 2400 and 3600 m/s. Spin drag on a 0.3 kg cell overshoots past 1500 rad/s. Rapier's cap (400 m/s, 47 rad/s) keeps every free body far from those.
- **Does it affect anything real?** Only the tech missile carries fins (2, `blueprints/tech-missile.json`; built by `tech-fab-drone` and `enemy-tech-fab-drone`). No golden scene and no titan has a fin. The tech missile is 8.4 kg with its fins 0.85 m behind the center of mass. Instrumented 40 s fights (`enemy-tech-fab-drone` against two cars, `tech-fab-drone` holding F against a car, a hunter drone and an enemy drone): its fins' damping peaked at 0.195 a tick (at 99.5 m/s), 0.098 in the other. It would need about 500 m/s to reach 1, past Rapier's cap and far past its own top speed from drag (about 140 m/s on its own power). So no robot today is in the unstable range; only a fin knocked off on a light piece of debris at over 100 m/s could be.

## The fix (implemented on this branch)

- **Rule:** fins tell their body how much of its motion they take away this tick, and when that is more than all of it, every fin on that body is scaled so the total is exactly all of it. Below that line the force is bit for bit the old formula.
- **How:**
  - `PhysicsWorld.addDamping(id, rate)` and `damping(id)`: a per-body sum for the tick, cleared by `step()`. Generic: any damping force (fin now, maybe a parachute later) can use it; no part is named.
  - Each fin's `plan()` adds `dt * k * |v| * (1 / m + arm^2 / I)` (its share of the trace of `M^-1 C`, which bounds the largest eigenvalue of the damping, so it covers sideways speed, spin, and both together, for any number of fins on the body).
  - Each fin's `run()` (all plans of a robot come before any run, `World.runBehaviors`) reads the body's total `D`. If `D <= 1` it applies the old force unchanged. If `D > 1` it applies `F / D`: the stiffest motion stops in one tick, nothing flips, nothing grows. `F / D` meets `F` at `D = 1`, so there is no jump.
- **Measured after:** the lone fin at 300 m/s keeps 300 m/s along its plate and loses its sideways speed in one tick (largest across speed after the first tick: 0.00, against 400 before). The new world test throws a 4.4 kg dart with 8 fins at 300 m/s, 1% off the plates: unscaled the fins take away 3.3 times its sideways speed a tick and it runs away to 400; now its sideways speed never grows and is under 0.01 m/s within a second.
- **What it costs:** a slightly conservative limit. A body on joints (a turret) has more mass behind it than its own, and the trace is above the true largest rate, so in rare cases the scaling starts a little before it must. It only ever weakens a fin that was already stopping the motion in one tick, so a missile cannot steer worse than "as hard as physically sensible".
- **Hashes:** unchanged. No golden scene has a fin (all 31 hashes match with the change in), and where a fin is below the line the force is computed with the same operations in the same order (`-k * across * speed` with `k = 0.5 * 1.2 * area` is the old `-0.5 * 1.2 * area * across * speed`: negation is exact). Robots it changes: only fins past the line, which no robot reaches today (the tech missile peaks at 0.195); a fin blown off on light debris at speed is the realistic case.
- **Tests:** `packages/sim-core/test/fin.test.ts`: the scaling against a fake body (under the line exact, over it divided, other fins on the body share the limit) and the fast dart in a world. The fake body's inertia went from 1 to 12 (a 3 kg body with a fin 2 m out cannot have 1).

## Not done
- The Rapier cap stays. Documenting it as a world rule is the recommendation.
- No sim-core cap for jointed bodies (they are uncapped today). Flagged, not needed.
