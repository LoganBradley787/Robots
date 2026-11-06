# 07 Open questions and decisions

Status: all decided (Q22 sensors decided 2026-09-25 for M8). Logan answered Q1, Q2, Q11, Q16, Q17 directly and delegated the rest ("you're the expert"). Delegated decisions are marked "Claude's call" with the reason, and Logan can overturn any of them at a critique gate. New questions go to `docs/questions-pending.md`.

## Answered by Logan

### Q1. Multi-core: no takeover
- Decision: when the active core dies, the chunk goes headless and latches, even if dormant cores (missile brains) remain in it. A dormant core wakes only when it becomes the sole core in its own chunk, which happens when its sub-assembly splits off.
- Logan's reasoning: with four missiles attached, picking one to take over is arbitrary, and a missile brain is not "activated" just because the pilot died. Shoot the pilot of a fighter jet and it does not start flying by its missiles.
- Consequence: no redundant-core designs in v1. An opt-in `backupCore` flag could be added later as data.

### Q2. Sensors: core built-ins plus sensor parts
- Decision: every core provides position, velocity, acceleration, angle, spin (angular velocity), and energy (stored and capacity). Nobody should have to place an accelerometer or a battery monitor.
- Exotic sensing is a physical part with mass and power draw. Logan's concrete ideas: a scanner that reports what is in front of it, and a finder with a cone that reports the nearest enemy core. M8 built the finder idea as the `seeker` and `radar` parts (`02`, Q22); the scanner is still an idea.
- Motivating use: a power-saving script that shuts engines at 5 percent energy and runs an auto-landing sequence.

### Q11 and Q17. Damage: warheads only
- Decision: the only v1 damage source is the warhead explosion. Batteries do not explode. No impact damage.
- Logan's reasoning: moving robots matters more than damage right now, but destruction has to be testable, so a warhead is worth having.
- Acceptance test for M6, in Logan's words: build a long robot with two wheels and the core on one end, drive it forward, spawn a bomb above it, let it drop and explode, and make sure the robot properly breaks in half.
- M6 (Logan, 2026-09-23): real health per part and damage that falls off with distance (frames are armor, batteries fragile); bombs and missiles only, a cannon after Gate 5; punchy blasts. Built: see `03`, Destruction as built. The warhead's impact fuze is the one impact rule (a hit that changes its body's speed by more than 5 m/s); ordinary parts take no impact damage.

### Q16. Repo
- Decision: private GitHub repository `Robots` under `LoganBradley787`, pushed by Claude. Logan manages `gh auth switch` between accounts as needed; there is no default state to restore.

## Claude's call (Logan delegated)

### Q3. Controls UI: both
- Keyboard binds plus an on-screen panel listing the possessed core's binds as clickable buttons that act as the same virtual keys. The panel doubles as the binding editor. Judged at Gate 2 and Gate 3.
- Revised by Logan before M3 (`11`): the world panel (keys bar) shows only the keys, no descriptions, lit while held and with a dot for toggles; its buttons press and hold like the keyboard. Editing controls stays in the builder.

### Q4. Multi-tile parts: supported in data, all v1 parts 1x1
- `footprint` is a list of cells from day one, the grid uses `=` for continuation cells, the validator checks coverage. The editor gains multi-cell placement only when the first multi-cell part arrives. Reason: near-zero cost now, four-module refactor later.

### Q5. Rotator: M6
- Same revolute joint as the wheel in position mode, one part def, input channel `angle` in [-1, 1] mapped to a configured range. Cheap once wheels exist, and it makes aimed missiles possible in the destruction milestone.
- Gate 5 (Logan): a turret passing through its own robot's base is intended; no clearance needed (`03`).
- Built in M6 (Logan agreed): a rate input instead, `turn` in [-1, 1] swings the aim at 2 rad/s within +-90 degrees and holds it (Z and X, like the gyro's own keys), with an `angle` output for scripts. Mounts below at rotation 0 so a roof turret is the default, and carries what it touches on its other faces.

### Q6. World: flat ground, boxes, a ramp
- JSON world file with a flat static ground and a short list of static boxes and a ramp. Targets are core-less blueprints (a wall of frame blocks) so destruction works on them for free. Hills and a terrain editor stay deferred behind the same file.

### Q7. Scale: 1 tile = 1 m
- Gravity 9.81, 32 px per meter at zoom 1, starting masses and forces per the table in `02`. Reason: blueprint coordinates, metrics, and explosion radii are all in the same integer units, which keeps Claude-authored blueprints and test reports readable. One constant, tunable via the headless runner, judged at Gate 1 and Gate 3.

### Q8. Camera and time
- Follow the possessed core with smoothing, wheel zoom, drag to pan (pauses follow until a re-follow key), pause, single step, 0.25x to 4x. Time scale is ticks per frame so determinism holds. Judged at Gate 1.

### Q9. Persistence: files in the repo, explicit save (revised by Logan, 2026-09-23)
- Originally IndexedDB autosave plus export and import. Logan chose instead: blueprints are files in `blueprints/`, written through the dev server, with explicit Save and Save As (autosave would wreck a design you are experimenting on). Claude and Logan share one set of blueprints. Details in `10-builder.md`.

### Q10. Script API
- The draft in `04` stands, including `world.robots()` with perfect information for later targeting. Revisited at Gate 4 with a real hover script in hand.
- M5 built it (see `04`, As built): the tick number is `frame`, `world.robots()` and `self.acc` wait for M6. Logan (before M5): scripts are separate `.js` files, edited in the builder, and each says whether it starts on deploy.

### Q12. Script sandbox: QuickJS in WASM
- `quickjs-emscripten`, one runtime per script, instruction-count budget. A spike confirmed the interrupt is bytecode based, deterministic, and uncatchable. Details in `04`, `08`, and `docs/research/script-sandbox.md`.

### Q13. Blueprint text format: JSON with an ASCII grid
- `grid` rows plus `legend` inside the JSON, scripts as separate `.js` files on disk, inlined in memory. One parser, still readable by Claude and humans. A fully custom text format was rejected as a second surface to keep in sync.
- M7 (Logan): blueprints are placed on each other as copies, never linked by file ("things could get MAD FUNKY" when a linked missile changes under a robot you never touched). Controls belong to cores (`cores` in the file, `02`).

### Q14. Milestone order and gates
- Look, builder, robot feel, power and scripts, destruction, Claude loop, with a critique gate at each boundary. Reason for putting visuals first: the backend is protected by tests and the headless runner, which do not need Logan's eyes; visuals and UX can only be judged by Logan, so the gates sit where Logan's attention adds the most information. Logan called the order an example and delegated it.

### Q15. UI: Preact, textarea then CodeMirror
- Preact with the Vite preset for panels, plain textarea for scripts in M5, CodeMirror 6 after Gate 4 if the textarea is the complaint.

### Q18. Decoupler: directional
- Built in M6 as below, plus: it acts before other parts on the tick it fires, so the pieces exist before anything pushes (a missile lit that tick pushes itself, not its launcher).
- A release face set by rotation. Firing severs only that face and applies a small separation impulse. The decoupler stays as an inert part on the parent side.

### Q19. Binding conflicts: sum and clamp
- Multiple held bindings on one channel sum and clamp, so A plus D gives 0. A toggle that is on counts as manual and overrides scripts on that channel until toggled off. Scripts read keys freely to blend.

### Q20. Spawn: click to place, from the builder
- Ghost preview, primary core (or the single part for core-less blueprints like a bomb) lands on the cursor, works in mid-air. Overlap is refused. Revised with Logan 2026-09-23: spawning starts only from the builder's Deploy button (one drop per deploy); a quick-spawn menu and a respawn shortcut in the world are not planned for now. Revised 2026-10-19: Shift+click drops one and keeps placing the same robot, so one deploy can drop several (`10`, Deploy).

### Q21. Terrain: immune
- Terrain takes no damage in v1. Destructible terrain later means terrain made of cells, a separate feature.

### Q23. Reactors (decided by Logan, 2026-10-31)
- Overdrive on its own only when the pool cannot pay, plus `push` by hand. Two sizes, burn 40 per reactor and not per kg, because that is what makes a cannon blow up in time. No fuel. A reactor needs no core. Split pieces do not share. A small cold blast now, hot blast after play. Batteries fry first, full or empty. Output full until destroyed. Stock titans stay, `-r` versions beside them. Reactor cannon drones keep every battery. Dense battery stacks: nothing now. Model in `05`.
- Hot blast (built 2026-11-01, on trial): one blast, cold plus heat times `reactor.blast`, linear, whatever destroyed the reactor. Claude's picks, for Logan to tune: every number scales, the radius too; chains stay allowed. The numbers are in the part json.

### Q24. Sealed bays (decided by Logan, 2026-10-31)
- A copy a bay holds keeps its resources out of its carrier's pool, both ways, and launches exactly as full as it was built. Logan: "I don't think you should be able to cannibalize off the thing you're creating," and missiles must not need charging. Claude's call on the rest: a held copy cannot spend its own charge either (a seeker or a radio draws while idle, so it would not stay full), and its joints hold for nothing (off, a turret swings about). The rule attaches to a copy held by a bay, so it is read off the bays and never names a kind of robot. Racked missiles on decouplers still share the pool. See `05`, Sealed bays.

### Q25. A fried battery stays as a shell (decided by Logan, 2026-10-31)
- Frying used to kill batteries, and batteries are often structure: cooked batteries cut `titan-mirage-r` in two, leaving the core in its ring of plates and the hull flying on frozen throttles. Logan: "Maybe they stay as a dead shell. The sprite gets replaced outside in with brown, and once it gets all the way inside and the entire battery is just brown, it no longer holds any charge." So a fuse burns out and stays: charge whole until then, lost then, same mass, still structure (`05`, A fuse burns out). Claude's call: burn and health are separate meters. Logan kept P a toggle at 3x, racked missiles on the pool, and a wreck's bays as they are.

### Q26. Nanotech (decided by Logan, 2026-11-05)
- Decision: repair may make any part type at any cell and turn, as long as the tank pays and it attaches to the living robot (`make()`). It is the repair mechanic with its one limit (a lost part of the blueprint, at its cell) taken out, not a new system: no mount points, no extra price for changing shape (scrap stays at full value), built part by part through the same jobs. Logan: "you can just repair anything that is anywhere, as long as it's connected to your robot."
- Modules are a convenience for writing robots: ASCII layouts in the blueprint the validator checks, handed to scripts by `module()`. Scripts may also work out any shape themselves with plain `make()` calls (Logan's hole filler: make something exactly the shape of a hole).
- The robot remembers every part it ever had, made or spawned, shot off or scrapped; a script may `forget()` parts it will not want back (Logan: why forget a laser you may want again; but a 2000-tile snake is not worth remembering).
- A second core may be made; it never takes charge (takeover is later, Q1 stands).
- Claude's calls: made parts are named `n1`, `n2`, ...; a made fab bay may make one of the blueprint's own recipes; the only size limit is juice, which only goes down.

## Open

### Q22. Sensors and targeting (decided 2026-09-25, M8)
- Homing missiles are deferred until sensors are planned. What a sensor senses (cores, but also batteries and other parts), and who is who.
- Logan's thinking, not decided: a default sensor finds "heat signatures". It sees cores plus who controls each one (the player, a friendly AI, an enemy AI, nobody), and the script decides what to chase. For testing, a missile would lock onto any core that is not its own robot and not controlled by the player.
- Teams: single player with two sides. The player switches only into their own cores (a released missile included), never into enemy robots; AI robots do not switch cores. Details in `docs/ideas.md`.
- Decision (Logan, 2026-09-25): sensing is parts, and strong ones ("sensors are able to do a lot, so you can do a lot with your scripts"): a seeker (cone) and a radar (all around, further). Scripts get a contact per seen robot every tick and `scan(id)` for its parts on demand. Terrain blocks sight, robots do not. Teams are numbers picked at deploy (sticky), so more can come later. A launcher hands its missile a point at launch (`send`, `inbox`); the missile's own seeker takes over, and it flies to the last known point if it loses track. The launcher picks the nearest enemy; clicking a target is later (Logan: a click is something an AI robot cannot do). Built in M8: `02` Sensor parts, `04` As built (M8).
