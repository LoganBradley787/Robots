# Robots: 2D robot sandbox

Browser, TypeScript, Rapier 2D (WASM, deterministic), PixiJS, Vite. See `docs/design/` for the design.

The working notes (`docs/START-HERE.md`, `docs/status.md`, `docs/ideas.md`, `docs/plans/`, `docs/critique/`, `docs/research/`) are kept on Logan's machine and are not in the repository. When they are present in the checkout, every session starts by reading `docs/START-HERE.md`, then `docs/status.md`, except a request to build a robot (next paragraph). A fresh worktree does not have them: read them from the main checkout.

**Asked to build a robot** ("build me a drone with missiles")? Read `docs/claude-robot-playbook.md` and follow its loop: write the blueprint in `blueprints/`, check it with `pnpm sim validate`, `show`, and `run`, and hand it over when it works. That work skips `START-HERE.md`, `status.md`, and the milestone plan.

## Working with Logan (read this first)

- Logan is a CS student and software engineer. This is a personal side project pushed far with AI while Logan spends little time. Fun sandbox, not a product.
- Before any large piece of work, ask clarifying questions. Logan prefers being asked a lot over you assuming.
- Push back when you think Logan is wrong. Phrase it as "I think you may be mistaken," never "you're wrong."
- Proactively flag things Logan did not ask about.
- Bullet points over padded prose.
- NEVER use em dashes anywhere: not in docs, code comments, commit messages, or replies. Use commas, colons, or periods.
- Give recommendations with each question so Logan can answer "agree with all except #N."
- Commit often, push rarely: push only at a milestone's gate or when Logan asks (every push spends GitHub Actions minutes on the free plan).

## Project rules

- Planning before code. Do not write game code for a milestone until its open questions are answered and its plan is approved.
- `packages/sim-core/` is pure TypeScript: no DOM, no PixiJS, no browser globals. It is compiled without DOM types on purpose and must run unchanged in Node for the headless runner. Rendering and UI live in `packages/app/`, the headless runner in `packages/cli/`.
- Determinism is a feature. Fixed timestep, seeded RNG, stable iteration order, inputs sampled once per tick. Never read wall-clock time inside `sim-core`.
- Parts are data. Adding a part means adding a definition (and at most a small behavior module). Never special-case a part type in engine code.
- Mechanics attach to parts and sensors, never to kinds of robots (Logan, 2026-09-26). A decoy fools sensors; whatever steers by them is fooled as a consequence. Never design an option like "drone bombs are fooled too": robots are just blueprints.
- Every part has health from day one. Every resource (energy now, fuel later) goes through the generic resource system.
- Keep the AI-facing hooks alive: blueprint validator with actionable errors, ASCII grid layout, headless runner. If a change breaks them, fix them in the same change.

## Running jobs on hopper

- Many duels (a matrix, a judging run, a before and after) go through hopper, Logan's job runner (since 2026-12-15; robots-fleet is retired, never restart it). Setup guide: ~/Documents/hopper/docs/setup-a-project.md. Live page: http://100.91.244.73:8740/. Ask Logan before a run of hundreds of duels.
- One job: one duel, `scripts/hopper-duel.mjs` (see `hopper.toml`). Arguments: `a`, `b` (blueprint names), `seed`, `seconds` (1800 for judging), and optional `extra`, a list of more duel flags (`["--ya", "50", "--yb", "50"]`). Example: `hopper submit --job "a=titan-anvil-rw b=titan-anvil-r seed=1 seconds=1800" --label <label>`
- Engine: QuickJS unless `extra` holds `"--engine", "v8"` (every baseline so far is QuickJS). V8 is faster and fits the same `ram_gb = 1` (Node sizes its heap to the job's cgroup: 1800 s titan duels peaked at 300 to 400 MB under the cap, 1.3 GB uncapped). Give a V8 run its own `--label`.
- Batches: `hopper submit --jobs <file>.jsonl --label <label>`, one JSON object per line: `{"a": "titan-anvil-rw", "b": "titan-anvil-r", "seed": 1, "seconds": 1800, "extra": ["--ya", "50", "--yb", "50"]}`.
- Submit from a clean worktree at a commit (`git worktree add --detach <dir> <commit>`): the bundle is the files on disk, untracked ones included, and the main checkout holds Logan's untracked blueprints and other sessions' work in progress.
- Results: one file per duel in {out}, `<a>__<b>__s<seed>.txt`, the full duel report (same format robots-fleet wrote); complete when it has its `hash:` line. Copy with `hopper results <run> --to results/<label>` (gitignored).
- Long jobs: no checkpoints; a duel runs up to about 30 minutes.
- Runs on: any Linux machine (`requires = ["linux"]`). Robots brings its own Node and pnpm: `install` and `run` go through `scripts/hopper-env.sh`, which fetches a pinned Node and the `packageManager` pnpm once per machine into hopper's cache. Never install node or pnpm on the machines. squad-ubuntu, squad-mint and squad-xps all give the same duel hashes; the desktop and Mac are not in hopper yet.
- One duel, a test run, or anything else heavy run directly on the laptop: prefix it with `robots-heavy` (shared first come, first served CPU slots; in `~/.local/bin` on the Ubuntu laptop only).

## Conventions

- Package manager: pnpm workspace. Tests: Vitest, focused on `sim-core`. TypeScript 7 (strict by default, `types` must be listed explicitly).
- Coordinates in `sim-core` are physics coordinates: meters, x right, y up. Grid cells are integers in the same frame. Rendering flips y.
- Rotations are 0, 90, 180, 270 degrees counterclockwise.
- Design docs live in `docs/design/` (numbered). Research (`docs/research/`) and milestone plans (`docs/plans/`) are working notes, kept locally.
