import { GroundScale } from '../render/GroundScale';
import { positionSky } from '../render/Sky';
import { clockText } from '../app/Hud';
import { Graphics, type Ticker } from 'pixi.js';
import { World, activeControls, keysScriptsRead, orientRaw, partWorldPose, rotateCell, sampleRobot, type PartRegistry, type Robot, type ScriptSpec, type WorldFile } from '@robots/sim-core';
import type { Renderer } from '../render/Renderer';
import { drawDebug } from '../render/DebugDraw';
import { drawSensors, type SensorOverlay } from '../render/SensorDraw';
import { StressView, seamText, xrayLegend } from '../render/StressView';
import { Text } from 'pixi.js';
import { interpolateState } from '../render/interpolate';
import { burnRing } from '../render/burnRing';
import { RobotView } from '../render/RobotView';
import { SoundScene } from '../audio/SoundScene';
import { Effects } from '../render/Effects';
import { ShellsView } from '../render/ShellsView';
import { BeamsView } from '../render/BeamsView';
import { RepairSparks } from '../render/RepairSparks';
import { BoltsView } from '../render/BoltsView';
import { SmokeView } from '../render/SmokeView';
import { SmokeTrails } from '../render/SmokeTrails';
import { RopesView } from '../render/RopesView';
import { DockView } from '../render/DockView';
import { CanopiesView } from '../render/CanopiesView';
import { buildTerrainView } from '../render/TerrainView';
import { GridTerrainView } from '../render/GridTerrainView';
import { MATERIALS } from '@robots/sim-core';
import { buildGridView } from '../render/GridView';
import { TERRAIN } from '../render/assetKeys';
import type { GameTextures } from '../render/assets';
import { createCamera, followTarget, panByPixels, screenToWorld, setFollow, zoomBy, type CameraState } from '../render/camera';
import { SpawnGhost } from './SpawnGhost';
import { outsideArenaNotice, placePress, placingLine } from './placing';
import { snapDrop } from '../builder/deployFlow';
import { applyCamera } from '../render/cameraView';
import { PIXELS_PER_METER, toScreen } from '../render/units';
import { FixedStepper } from '../app/FixedStepper';
import { runWithin, SIM_BUDGET_MS } from '../app/tickBudget';
import { TimeControls } from '../app/TimeControls';
import type { KeyActions } from '../app/keys';
import { KeyboardSource } from '../control/KeyboardSource';
import { canPossess, isClick, nextRobot } from '../control/possession';
import { PerfMeter } from '../app/perfMeter';
import type { ScriptClock } from '../app/timedHost';
import { msText, ScriptCosts } from '../app/scriptCosts';
import { FramePace, frameSimBudget, loadSmooth, saveSmooth, ScriptScheduler, scriptBudget, ticksPerWindow } from '../app/scriptScheduler';
import { placeGrid, surfaceAt, type StressGrid } from './stress';
import { flipped, loadDeploySettings, nextTeam, saveDeploySettings, teamName, turned, type DeploySettings, type SettingsStore } from './deploySettings';
import { AUTO_KEYS, buildReplay, inArena, type Arena, type ReplayFile, type RobotInput, type ScriptHost } from '@robots/sim-core';
import { buildReadout, type ReadoutView } from './readout';
import { buildInspect, type InspectView } from './inspect';
import { JuiceTotals, juiceBarView, type JuiceBarView } from './juiceBar';
import { breakNotice } from './breakNotice';
import { eventNotice, noticeName } from './notices';
import { farIds, loadFarDistance, outlineEdges, saveFarDistance, teamCounts, teamIds, type Edge, type RobotSpot } from './removal';
import { partAtPoint, pointsAlong, stripCells, type CellMap } from './strip';

/** A script that makes repair orders: `scrap`, `build` or `heal` called anywhere in it, read once per script. */
const REPAIR_ORDER = /\b(?:scrap|build|heal)\s*\(/;
const ordersRepair = new WeakMap<object, boolean>();
const makesRepairs = (sc: ScriptSpec): boolean => {
  let v = ordersRepair.get(sc);
  if (v === undefined) {
    v = typeof sc.source === 'string' && REPAIR_ORDER.test(sc.source);
    ordersRepair.set(sc, v);
  }
  return v;
};

/** The terrain brush's radius it starts at, m (the bar's Brush menu picks others). */
const BRUSH_RADIUS = 1.6;

const HELP = 'wheel zoom   drag pan   click a robot to control it (yours) or watch it (any)   (time controls in the panel above, the rest on the bar below)';

/** One key of the controlled robot, for the keys bar. */
export interface KeyView {
  key: string;
  held: boolean;
  /** Whether a toggle binding on this key is on. */
  on: boolean;
  toggle: boolean;
}

/** What the world toolbar shows. */
export interface WorldView {
  paused: boolean;
  timeScale: number;
  /** M16, the time panel: who you control or watch, in a few words ("controlling Car", "watching enemy Drone"). */
  who: string;
  debug: boolean;
  grid: boolean;
  scenery: boolean;
  follow: boolean;
  robots: number;
  /** Which side the next deploy joins (M8). */
  deployTeam: number;
  /** M15: the sound controls. `awake` is false until a first click or key press lets the browser start audio. */
  sound: { muted: boolean; volume: number; delay: boolean; awake: boolean };
  /** The robot under your control and its keys, or undefined. */
  controlled?: {
    name: string;
    keys: KeyView[];
    /** Keys its running scripts read (M7): no binding, but they do something. */
    scriptKeys: { key: string; held: boolean }[];
  };
  /**
   * The energy of the robot the camera follows, driven or only watched (an enemy's too), in whole percent so the view
   * changes a hundred times over a full store at most. Absent when no robot is followed or it has no store.
   */
  energy?: { name: string; percent: number; capacity: number; driving: boolean; heat?: number };
  /** The followed robot's juice bar, beside its energy (`juiceBar.ts`). */
  juice?: JuiceBarView;
  /**
   * The robot the camera follows, any robot: where it is, how fast, its energy, team and parts, for the left panel.
   * Made with the readout, a few times a second.
   */
  inspect?: InspectView;
  unlimitedEnergy: boolean;
  /** Smooth: slow scripts may sit out ticks so the frame rate holds (`app/scriptScheduler.ts`). */
  smooth: boolean;
  /** The Sandbox rule: smoke clouds and jammers blind, hide and weaken nothing. */
  noSmokeOrJam: boolean;
  /** The world rule Limping: hurt parts work worse, smoke and sputter. */
  limp: boolean;
  /** Ion experiment: armor plates shield from ion bursts. */
  faraday: boolean;
  /** World rule Heat (`world/heat.ts` in sim-core). */
  heat: boolean;
  /** Stress (prototype): the structure rule and the X-ray view. */
  structure: boolean;
  xray: boolean;
  /** M16: whether a click removes the robot under it (the bar's Remove button). */
  removing: boolean;
  /** Whether a click picks a robot up, or puts the one held down (the bar's Move button). */
  moving: boolean;
  /** Whether a click or a drag takes the parts under it off a robot (the bar's Strip button). */
  stripping: boolean;
  /** Terrain: the brush armed (' ' digs, a material's char fills), null when none; undefined with no terrain grid. */
  brush?: string | null;
  /** The brush's radius, m. */
  brushRadius: number;
  /** M16: robots per team, for the Sandbox menu's Remove all rows; teams with none are left out. */
  teams: { team: number; count: number }[];
  /** M16: Remove far away's distance (meters from the camera's center), and how many robots are past it now. */
  far: { distance: number; count: number };
  /**
   * M16, the live readout of the robot you control or watch: its scripts and, while the readout is open, what they
   * set and who drives each input. Absent when no robot is followed.
   */
  readout?: ReadoutView;
  readoutOpen: boolean;
}

const READOUT_KEY = 'robots.readout';
const BACKGROUND_KEY = 'robots.worldBackground';

/** Interpolated world position of the robot's core (or root part), for the camera. */
function anchorPosition(world: World, robot: Robot, alpha: number): { x: number; y: number } {
  const part = robot.parts.get(robot.primaryCoreId ?? robot.rootId);
  const group = part ? robot.groups[part.group] : undefined;
  if (!part || !group) return { x: robot.spawnX, y: robot.spawnY };
  const s = interpolateState(world.physics.prevState(group.bodyId), world.physics.state(group.bodyId), alpha);
  const c = Math.cos(s.angle);
  const n = Math.sin(s.angle);
  return { x: s.x + c * part.localX - n * part.localY, y: s.y + n * part.localX + c * part.localY };
}

/** The world screen: the simulation, its views, camera, time controls, and HUD. */
export class WorldScreen {
  world: World;
  readonly time = new TimeControls();
  cam: CameraState;
  /** One view per robot, by robot id. Rebuilt when the robot is (damage, a split), dropped when it is gone. */
  private views = new Map<number, RobotView>();
  private readonly effects = new Effects();
  private readonly gridTerrain = new GridTerrainView();
  /** Stress (prototype): seams, cracks and the X-ray. */
  private readonly stressView = new StressView();
  /** The X-ray's color key, on the screen (not the world), bottom left. */
  private readonly xrayKey = xrayLegend();
  private readonly seamLabel = new Text({ text: '', style: { fontFamily: 'monospace', fontSize: 12, fill: 0xffffff, stroke: { color: 0x000000, width: 3 } } });
  /** M15: the world's sound. It only listens. */
  readonly sound: SoundScene;
  private readonly shells = new ShellsView();
  private readonly beams = new BeamsView();
  private readonly repairs = new RepairSparks();
  /** Each robot's juice when first seen: its juice bar's full length. */
  private readonly juiceTotals = new JuiceTotals();
  private readonly bolts = new BoltsView();
  /** M14: screen pixels the camera shakes by, dying away (a laser blowing up on screen). */
  private shake = 0;
  private readonly smoke = new SmokeView();
  /** Limping: smoke from hurt parts (behind the robots) and sputter sparks (in front). */
  private readonly trails = new SmokeTrails();
  private readonly ropes = new RopesView();
  private readonly docks = new DockView();
  private dockClock = 0;
  private readonly canopies = new CanopiesView();
  private readonly stepper: FixedStepper;
  private readonly grid: Graphics;
  private readonly scale = new GroundScale();
  private debugVisible = false;
  private lastHash: string;
  /** Key edges for the robot under control. */
  readonly keys = new KeyboardSource();
  /** The robot the camera follows (and controls, when it can be controlled). */
  private focusId: number | undefined;
  private dragging: { id: number; x: number; y: number; startX: number; startY: number } | null = null;
  /** Called when anything the toolbar shows changes. */
  onView?: (v: WorldView) => void;
  /** The time panel's clock ("1:15.0"), called only when the text changes, so only the panel redraws ten times a second. */
  onClock?: (text: string) => void;
  private lastClock = '';
  /** Called with a short message when something worth telling happens (a robot runs out of energy). */
  onNotice?: (message: string) => void;
  /** Called after every simulated tick (the duel view judges the match here). */
  afterStep?: () => void;
  /**
   * `?replay=`: called before every tick while a replay plays, to do what was done before it; its key edges step the
   * world instead of yours, and Smooth sits out (the replay says which scripts sat out).
   */
  beforeStep?: () => RobotInput[] | undefined;
  /** How many world events have been shown. */
  private eventCursor = 0;
  private lastView = '';
  /** M16: whether the live readout is open. Only then does the world keep a trace. Kept in the browser. */
  private readoutOpen = false;
  /** The readout as last worked out, and for which tick of which robot: it is made a few times a second, not every frame. */
  private readoutAt: { robot: number; tick: number; open: boolean; held: string; view: ReadoutView; inspect: InspectView } | undefined;
  /** Keys each script source reads, cached by source (it only changes when the robot is redeployed). */
  private readonly readCache = new Map<string, Set<string>>();
  /** A blueprint waiting to be dropped, following the cursor. */
  private placing?: { ghost: SpawnGhost; source: unknown; registry: PartRegistry; at?: { x: number; y: number }; ok: boolean; reason?: string };
  /** Team, flip, and turn for the next deploy (M8). They stick, saved in the browser. */
  private deploy: DeploySettings;
  private readonly settingsStore: SettingsStore | undefined;
  /** M16: the remove cursor is armed, the robot under it (outlined in orange), and Remove far away's distance. */
  private removeArmed = false;
  private hoverId: number | undefined;
  /**
   * Move: the cursor is armed, and the robot picked up, if one is: where on it it was taken (in its anchor body's frame,
   * `World.moveAnchor`), the angle it goes down at, whether the world was paused before, and where it would go now.
   */
  private moveArmed = false;
  private held: { id: number; ox: number; oy: number; angle: number; wasPaused: boolean; key: string; at?: { x: number; y: number }; plan?: { bodies: { x: number; y: number; angle: number }[]; fits: boolean } } | undefined;
  /** Where the pointer last was over the world (screen pixels), so the remove cursor's robot is found again every frame. */
  private pointer: { sx: number; sy: number } | undefined;
  private farDistance: number;
  /**
   * Strip: the cursor is armed; the part under it; a drag under way (the robot it took its first part off, which it
   * stays on, and where the pointer last was in the world); and the parts asked off that the world takes on the next
   * tick (outlined until then, and not asked twice).
   */
  private stripArmed = false;
  /** Terrain: the brush (Dig, or Fill with a material's char), while armed; and the drag painting now. */
  private brush: string | undefined;
  private brushRadius = BRUSH_RADIUS;
  private brushDrag: { pointerId: number; last: { x: number; y: number } } | undefined;
  private stripHover: { robot: number; part: string } | undefined;
  private stripDrag: { pointerId: number; robot?: number; last: { x: number; y: number } } | undefined;
  private readonly stripAsked = new Map<number, Set<string>>();
  private stripMap: { id: number; version: number; parts: number; map: CellMap } | undefined;
  /** The orange outline over the robot a click would remove, with its edges per body, made again when the robot is. */
  private readonly outline = new Graphics();
  private outlineOf: { id: number; version: number; bodies: Edge[][] } | undefined;

  private readonly renderer: Renderer;
  private readonly textures: GameTextures;
  private readonly file: WorldFile;
  private readonly hud: { set(lines: string[], debug?: boolean): void };

  private scriptKeysOf(scripts: readonly ScriptSpec[]): Set<string> {
    const out = new Set<string>();
    for (const sc of scripts) {
      if (typeof sc.source !== 'string') continue;
      let keys = this.readCache.get(sc.source);
      if (!keys) {
        keys = keysScriptsRead([sc.source]).keys;
        this.readCache.set(sc.source, keys);
      }
      for (const k of keys) out.add(k);
    }
    return out;
  }

  private constructor(renderer: Renderer, textures: GameTextures, file: WorldFile, world: World, hud: { set(lines: string[], debug?: boolean): void }) {
    this.renderer = renderer;
    this.textures = textures;
    this.file = file;
    this.hud = hud;
    this.world = world;
    this.settingsStore = browserStorage();
    this.deploy = loadDeploySettings(this.settingsStore);
    this.farDistance = loadFarDistance(this.settingsStore);
    this.smooth = loadSmooth(this.settingsStore);
    this.sound = new SoundScene(this.settingsStore);
    try {
      this.readoutOpen = this.settingsStore?.getItem(READOUT_KEY) === 'open';
      renderer.sky.renderable = this.settingsStore?.getItem(BACKGROUND_KEY) !== 'plain';
    } catch {
      // Keep the defaults if the browser denies storage access.
    }
    this.cam = createCamera(file.spawn.x, file.spawn.y - 3);
    this.stepper = new FixedStepper(1000 * world.dt);
    world.watchScripts(this.watch);
    this.lastHash = world.hash();
    this.grid = buildGridView({ minX: -60, maxX: 60, minY: -2, maxY: 30 });
    renderer.world.addChildAt(this.effects.root, renderer.world.getChildIndex(renderer.bodies) + 1);
    renderer.world.addChildAt(this.stressView.root, renderer.world.getChildIndex(renderer.bodies) + 1);
    this.stressView.root.addChild(this.seamLabel);
    this.xrayKey.visible = false;
    renderer.worldHud.addChild(this.xrayKey);
    renderer.world.addChildAt(this.shells.root, renderer.world.getChildIndex(this.effects.root) + 1);
    renderer.world.addChildAt(this.smoke.root, renderer.world.getChildIndex(this.shells.root) + 1);
    renderer.world.addChildAt(this.ropes.root, renderer.world.getChildIndex(this.shells.root) + 1);
    renderer.world.addChildAt(this.docks.root, renderer.world.getChildIndex(this.ropes.root) + 1);
    renderer.world.addChildAt(this.canopies.root, renderer.world.getChildIndex(this.ropes.root) + 1);
    // Beams glow over smoke and ropes.
    renderer.world.addChildAt(this.beams.root, renderer.world.getChildIndex(this.smoke.root) + 1);
    renderer.world.addChildAt(this.bolts.root, renderer.world.getChildIndex(this.beams.root) + 1);
    renderer.world.addChildAt(this.repairs.root, renderer.world.getChildIndex(this.bolts.root) + 1);
    renderer.world.addChildAt(this.trails.back, renderer.world.getChildIndex(renderer.bodies));
    renderer.world.addChildAt(this.trails.front, renderer.world.getChildIndex(this.repairs.root) + 1);
    renderer.world.addChildAt(this.outline, renderer.world.getChildIndex(this.bolts.root) + 1);
    renderer.backdrop.addChild(
      this.grid,
      buildTerrainView(
        file,
        {
          ground: textures.alias(TERRAIN.ground),
          groundTop: textures.alias(TERRAIN.groundTop),
          block: textures.alias(TERRAIN.block),
        },
        world.terra ? { x0: world.terra.grid.x0, x1: world.terra.grid.x1 } : undefined,
      ),
      this.gridTerrain.root,
      this.scale,
    );
    this.gridTerrain.bind(world.terra);
  }

  /**
   * `arena` is the match's edge scripts read (the global `arena`): the `?duel=` page gives the CLI duel's, a plain
   * sandbox none. Reset world keeps it, as it keeps the world file.
   */
  static async create(renderer: Renderer, textures: GameTextures, file: WorldFile, hud: { set(lines: string[], debug?: boolean): void }, scripts: ScriptHost, clock?: ScriptClock, arena: Arena | null = null, seed = 1): Promise<WorldScreen> {
    const screen = new WorldScreen(renderer, textures, file, await World.create({ seed, scripts, arena }, file), hud);
    screen.arena = arena;
    screen.scriptHost = scripts;
    screen.clock = clock;
    return screen;
  }

  /** The match's edge the world was made with (`create`), for Reset world. */
  private arena: Arena | null = null;
  /** Time spent in scripts (M9: the script host is wrapped in a timer), and the readout it feeds. */
  private clock: ScriptClock | undefined;
  private readonly perf = new PerfMeter();
  /** Each robot's scripts, timed on this machine's clock (`World.watchScripts`), for the readout. */
  private readonly costs = new ScriptCosts();
  private readonly watch = (robot: number, run: () => void): void => {
    const t = performance.now();
    run();
    const ms = performance.now() - t;
    this.costs.add(robot, ms);
    this.stepScriptMs += ms;
  };
  /** Script time in the tick being stepped, so the rest of the tick can be told apart. */
  private stepScriptMs = 0;
  /**
   * Smooth (the Sandbox menu): off by default, kept across Reset world and across reloads (`loadSmooth`). While it is
   * on the scheduler picks, before each tick, which robots' scripts sit out; the budget comes from these smoothed times.
   */
  private smooth: boolean;
  private readonly scheduler = new ScriptScheduler();
  private readonly smoothed = { frameMs: 1000 / 60, viewMs: 0, restMs: 0 };

  private frameStart = 0;
  private frameSimMs = 0;
  /** The last frame's whole work (sim, views, draw), and the browser's frame pace worked out from it. */
  private frameWorkMs = 0;
  private readonly pace = new FramePace();
  /** The last frame's Smooth budgets, for the debug overlay. */
  private lastBudget = { frameSim: 0, scripts: 0 };

  /**
   * Called after Pixi has drawn the frame (a ticker callback after its render): the frame's work outside the sim, for
   * Smooth's budget. Includes the draw calls `frame` cannot see.
   */
  frameDrawn(): void {
    this.frameWorkMs = performance.now() - this.frameStart;
    const drawMs = Math.max(0, this.frameWorkMs - this.frameSimMs);
    this.smoothed.viewMs += (drawMs - this.smoothed.viewMs) * 0.1;
  }

  toggleSmooth(): void {
    this.smooth = !this.smooth;
    saveSmooth(this.settingsStore, this.smooth);
    this.scheduler.clear();
  }

  /**
   * Stress test (M9): drops copies of `raw` in rows around `centerX` (the middle of the screen by default), skipping
   * spots that are taken or have no ground under them. Robots are placed like any deploy, so they are in the replay
   * and Clear robots removes them. Returns how many were placed.
   */
  stress(raw: unknown, team: number, grid: StressGrid, offsetX = 0): number {
    const placed = placeGrid({ x: this.cam.x + offsetX }, grid, (x) => this.world.terra?.grid.surfaceAt(x) ?? surfaceAt(this.file, x), (at) => {
      if (!this.world.canPlace(raw, at).ok) return false;
      this.world.spawnBlueprint(raw, at, { team });
      return true;
    });
    this.syncViews();
    this.cam = setFollow(this.cam, false);
    return placed.length;
  }

  /** Terrain only, no robots. Keeps the camera and time settings. */
  async reset(): Promise<void> {
    const next = await World.create({ seed: 1, arena: this.arena, ...(this.scriptHost ? { scripts: this.scriptHost } : {}) }, this.file);
    this.world.dispose();
    this.world = next;
    this.gridTerrain.bind(next.terra);
    next.watchScripts(this.watch);
    this.costs.clear();
    this.scheduler.clear();
    for (const v of this.views.values()) v.root.destroy({ children: true });
    this.views.clear();
    this.effects.clear();
    this.beams.clear();
    this.repairs.clear();
    this.trails.clear();
    this.juiceTotals.clear();
    this.bolts.clear();
    this.sound.clear();
    this.keys.clear();
    this.focusId = undefined;
    this.hoverId = undefined;
    this.held = undefined;
    this.moveArmed = false;
    this.stopStripping();
    this.stopBrush();
    this.outlineOf = undefined;
    this.eventCursor = 0;
    next.setUnlimitedEnergy(this.unlimitedWanted);
    next.setNoSmokeOrJam(this.noSmokeJamWanted);
    next.setLimp(this.limpWanted);
    next.setFaraday(this.faradayWanted);
    next.setHeat(this.heatWanted);
    next.setStructure(this.structureWanted);
    this.home();
    this.lastHash = next.hash();
    this.stepper.reset();
  }

  spawn(raw: unknown, at: { x: number; y: number }, team = 0): Robot {
    const robot = this.world.spawnBlueprint(raw, at, { team });
    this.syncViews();
    // Deploying an enemy while you drive one of yours keeps you on yours (M8 review): switching would let go of it with
    // its keys still held.
    if (this.possessable(robot.id) || this.keys.robot === undefined) this.focus(robot.id);
    return robot;
  }

  /** Clears debris (M6): every robot nobody can control goes on the next tick. */
  clearDebris(): void {
    this.world.clearDebris();
  }

  /**
   * M16: removes robots by id on the next tick (the world logs it for replays). Their views hide at once, so a removal
   * while paused shows; one you control lets go of your keys now. Returns how many were not already going.
   */
  removeRobots(ids: readonly number[]): number {
    const fresh = ids.filter((id) => this.world.robotById(id) !== undefined && !this.world.removing(id));
    if (fresh.length === 0) return 0;
    this.world.removeRobots(fresh);
    const gone = new Set(fresh);
    if (this.keys.robot !== undefined && gone.has(this.keys.robot)) this.keys.setControlled(undefined);
    if (this.focusId !== undefined && gone.has(this.focusId)) {
      this.focusId = undefined;
      this.cam = setFollow(this.cam, false);
    }
    for (const id of fresh) {
      const v = this.views.get(id);
      if (v) v.root.visible = false;
    }
    return fresh.length;
  }

  /** Robots still in the world: not waiting to be removed. */
  private present(): Robot[] {
    return this.world.robots.filter((r) => !this.world.removing(r.id));
  }

  /** Where a robot is for Remove far away: its core, or the middle of a piece with none. */
  private spot(robot: Robot): RobotSpot {
    const s = sampleRobot(this.world, robot);
    return robot.primaryCoreId !== undefined ? { id: robot.id, x: s.coreX, y: s.coreY } : { id: robot.id, x: s.comX, y: s.comY };
  }

  /**
   * How many robots are past Remove far away's distance, for its row: worked out again every quarter second (or when
   * the camera has moved 50 m), not every frame.
   */
  private farCount(present: readonly Robot[], stepped: boolean): number {
    const had = this.farAt;
    const tick = this.world.tick;
    const moved = had ? Math.hypot(this.cam.x - had.camX, this.cam.y - had.camY) : 0;
    if (had && had.distance === this.farDistance && had.robots === present.length && moved < 50 && (!stepped || tick - had.tick < 15)) return had.count;
    const count = farIds(present.map((r) => this.spot(r)), this.farDistance, this.cam).length;
    this.farAt = { tick, robots: present.length, distance: this.farDistance, count, camX: this.cam.x, camY: this.cam.y };
    return count;
  }

  private farAt: { tick: number; robots: number; distance: number; count: number; camX: number; camY: number } | undefined;

  /**
   * M16, the Sandbox menu: every robot farther than the chosen distance from the camera's center. The camera is not
   * part of the sim: the world (and so the replay) gets only the ids picked here.
   */
  removeFar(): number {
    return this.removeRobots(farIds(this.present().map((r) => this.spot(r)), this.farDistance, this.cam));
  }

  setFarDistance(distance: number): void {
    this.farDistance = distance;
    saveFarDistance(this.settingsStore, distance);
  }

  /** M16, the Sandbox menu: every robot of a team, the pieces that broke off them included. */
  removeTeam(team: number): number {
    return this.removeRobots(teamIds(this.present(), team));
  }

  get isRemoving(): boolean {
    return this.removeArmed;
  }

  /** M16: arms the remove cursor (the bar's Remove button), or disarms it. Arming it puts a held robot away. */
  toggleRemoving(): void {
    if (this.removeArmed) {
      this.stopRemoving();
      return;
    }
    this.cancelPlacing();
    this.stopMoving();
    this.stopStripping();
    this.stopBrush();
    this.removeArmed = true;
  }

  get isMoving(): boolean {
    return this.moveArmed;
  }

  /** Whether a robot is picked up (Move): Q and E turn it then. */
  get isHolding(): boolean {
    return this.held !== undefined;
  }

  /** Arms the Move cursor (the bar's Move button), or disarms it, putting a robot held back where it was. */
  toggleMoving(): void {
    if (this.moveArmed) {
      this.stopMoving();
      return;
    }
    this.cancelPlacing();
    this.stopRemoving();
    this.stopStripping();
    this.stopBrush();
    this.moveArmed = true;
  }

  stopMoving(): void {
    this.letGo();
    this.moveArmed = false;
    this.hoverId = undefined;
  }

  /** Picks a robot up where the world point (x, y) is on it: upright, and the world pauses while it is held. */
  private pickUp(robot: Robot, x: number, y: number): void {
    const a = this.world.moveAnchor(robot.id);
    if (!a) return;
    const c = Math.cos(a.angle);
    const n = Math.sin(a.angle);
    const dx = x - a.x;
    const dy = y - a.y;
    this.held = { id: robot.id, ox: c * dx + n * dy, oy: -n * dx + c * dy, angle: 0, wasPaused: this.time.paused, key: '' };
    this.hoverId = undefined;
    this.setPaused(true);
    const v = this.views.get(robot.id);
    if (v) v.root.alpha = 0.35;
  }

  /** Puts a robot held back where it was (nothing moved), and the world runs again if it was running. */
  private letGo(): void {
    const h = this.held;
    if (!h) return;
    this.held = undefined;
    const v = this.views.get(h.id);
    if (v) v.root.alpha = 1;
    this.setPaused(h.wasPaused);
  }

  /** Turns the robot held by `degrees`, counterclockwise. */
  turnHeld(degrees: number): void {
    if (this.held) this.held.angle += (degrees * Math.PI) / 180;
  }

  /** Where the robot held would go with the cursor at a screen point, worked out again only when something changed. */
  private aimHeld(sx: number, sy: number): void {
    const h = this.held;
    if (!h) return;
    const key = `${sx},${sy},${this.cam.x},${this.cam.y},${this.cam.zoom},${h.angle},${this.world.tick},${this.world.robotById(h.id)?.version}`;
    if (key === h.key) return;
    h.key = key;
    const p = screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight);
    const c = Math.cos(h.angle);
    const n = Math.sin(h.angle);
    const at = { x: p.x - (c * h.ox - n * h.oy), y: p.y - (n * h.ox + c * h.oy) };
    const plan = this.world.movePlan(h.id, at.x, at.y, h.angle);
    if (!plan) {
      this.letGo();
      return;
    }
    h.at = at;
    h.plan = plan;
  }

  /** Puts the robot held down where the cursor is, if it fits there; Move puts its cursor away after. */
  private putDown(): void {
    const h = this.held;
    if (!h?.at || !h.plan?.fits) return;
    const { id, at, angle } = h;
    this.letGo();
    this.world.moveRobot(id, at.x, at.y, angle);
    this.syncViews();
    this.stopMoving();
  }

  stopRemoving(): void {
    this.removeArmed = false;
    this.hoverId = undefined;
  }

  get isStripping(): boolean {
    return this.stripArmed;
  }

  /** Arms the Strip cursor (the bar's Strip button), or disarms it. */
  toggleStripping(): void {
    if (this.stripArmed) {
      this.stopStripping();
      return;
    }
    this.stopBrush();
    this.cancelPlacing();
    this.stopRemoving();
    this.stopMoving();
    this.stripArmed = true;
  }

  stopStripping(): void {
    this.stripArmed = false;
    this.stripHover = undefined;
    this.stripDrag = undefined;
    this.stripAsked.clear();
  }

  get brushMaterial(): string | undefined {
    return this.brush;
  }

  /** Arms the terrain brush with a material (' ' digs), or disarms it when that one is armed already. */
  toggleBrush(mat: string): void {
    if (this.brush === mat || !this.world.terra) {
      this.stopBrush();
      return;
    }
    this.cancelPlacing();
    this.stopRemoving();
    this.stopMoving();
    this.stopStripping();
    this.brush = mat;
  }

  /** The brush's radius from now on, m (between 0.5 and 10). */
  setBrushRadius(r: number): void {
    this.brushRadius = Math.max(0.5, Math.min(10, r));
  }

  stopBrush(): void {
    this.brush = undefined;
    this.brushDrag = undefined;
  }

  /** Paints the brush along a drag from its last point to a screen point, a stroke every half radius. */
  private paintTo(sx: number, sy: number): void {
    const d = this.brushDrag;
    if (!d || this.brush === undefined) return;
    const p = screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight);
    for (const q of pointsAlong(d.last, p, this.brushRadius / 2)) this.world.editTerrain(q.x, q.y, this.brushRadius, this.brush);
    d.last = p;
  }

  /** The part a strip would take at a world point on a robot, never its core; undefined over none. */
  private stripPartAt(robot: Robot, x: number, y: number): string | undefined {
    let m = this.stripMap;
    if (!m || m.id !== robot.id || m.version !== robot.version || m.parts !== robot.parts.size) {
      m = { id: robot.id, version: robot.version, parts: robot.parts.size, map: stripCells(robot.parts.values()) };
      this.stripMap = m;
    }
    return partAtPoint(m.map, robot.groups.map((g) => this.world.physics.state(g.bodyId)), x, y);
  }

  /** Takes the part under a world point off a robot on the next tick (logged for replays), once. */
  private stripAt(robot: Robot, x: number, y: number): void {
    const id = this.stripPartAt(robot, x, y);
    if (id === undefined) return;
    const asked = this.stripAsked.get(robot.id) ?? new Set<string>();
    if (asked.has(id)) return;
    asked.add(id);
    this.stripAsked.set(robot.id, asked);
    this.world.stripParts(robot.id, [id]);
  }

  /** The part under the Strip cursor now, found again as the robots and the camera move. */
  private aimStrip(): void {
    const pt = this.pointer;
    const drag = this.stripDrag;
    const robot = drag?.robot !== undefined ? this.world.robotById(drag.robot) : pt ? this.robotAt(pt.sx, pt.sy) : undefined;
    if (!robot || !pt) {
      this.stripHover = undefined;
      return;
    }
    const p = screenToWorld(this.cam, pt.sx, pt.sy, this.renderer.screenWidth, this.renderer.screenHeight);
    const part = this.stripPartAt(robot, p.x, p.y);
    this.stripHover = part !== undefined ? { robot: robot.id, part } : undefined;
  }

  /** A drag with the Strip cursor reached a screen point: every part it crossed on its robot goes. */
  private dragStrip(sx: number, sy: number): void {
    const d = this.stripDrag;
    if (!d) return;
    const p = screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight);
    // A drag that starts off any robot takes the first one it reaches, and stays on it.
    if (d.robot === undefined) d.robot = this.robotAt(sx, sy)?.id;
    const robot = d.robot !== undefined ? this.world.robotById(d.robot) : undefined;
    if (robot) for (const q of pointsAlong(d.last, p, 0.4)) this.stripAt(robot, q.x, q.y);
    d.last = p;
  }

  /** The robot whose body is under a screen point, if any. */
  private robotAt(sx: number, sy: number): Robot | undefined {
    const p = screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight);
    const body = this.world.physics.dynamicBodyAt(p.x, p.y);
    if (body === undefined) return undefined;
    return this.world.robots.find((r) => !this.world.removing(r.id) && r.groups.some((g) => g.bodyId === body));
  }

  /** The orange outline of the robot under the remove cursor: every body of it, edge by edge where no cell is beyond. */
  private drawOutline(alpha: number): void {
    const g = this.outline;
    g.clear();
    if (this.brush !== undefined && this.pointer) {
      const p = toScreen(screenToWorld(this.cam, this.pointer.sx, this.pointer.sy, this.renderer.screenWidth, this.renderer.screenHeight));
      const color = this.brush === ' ' ? 0xff9a3c : 0x9ad06a;
      g.circle(p.x, p.y, this.brushRadius * PIXELS_PER_METER).stroke({ color, width: 2 / this.cam.zoom, alpha: 0.9 });
      return;
    }
    if (this.stripArmed) {
      this.drawStripMarks(alpha);
      return;
    }
    const held = this.held;
    const robot = held ? this.world.robotById(held.id) : (this.removeArmed || this.moveArmed) && this.hoverId !== undefined && !this.world.removing(this.hoverId) ? this.world.robotById(this.hoverId) : undefined;
    if (!robot) return;
    let o = this.outlineOf;
    if (!o || o.id !== robot.id || o.version !== robot.version) {
      const cells: { x: number; y: number }[][] = robot.groups.map(() => []);
      for (const part of robot.parts.values()) {
        for (const fc of part.footprint ?? part.def.footprint) {
          const c = rotateCell(fc, part.rot);
          cells[part.group]?.push({ x: part.localX + c.x, y: part.localY + c.y });
        }
      }
      o = { id: robot.id, version: robot.version, bodies: cells.map(outlineEdges) };
      this.outlineOf = o;
    }
    const px = 1 / this.cam.zoom;
    robot.groups.forEach((group, i) => {
      const s = held ? held.plan?.bodies[i] : interpolateState(this.world.physics.prevState(group.bodyId), this.world.physics.state(group.bodyId), alpha);
      if (!s) return;
      const c = Math.cos(s.angle);
      const n = Math.sin(s.angle);
      const at = (x: number, y: number) => toScreen({ x: s.x + c * x - n * y, y: s.y + n * x + c * y });
      for (const e of o.bodies[i] ?? []) {
        const a = at(e.x1, e.y1);
        const b = at(e.x2, e.y2);
        g.moveTo(a.x, a.y).lineTo(b.x, b.y);
      }
    });
    // A wide soft band under a thin bright line, a few screen pixels at any zoom. Orange to remove, blue to pick up,
    // green or red for where the robot held would go.
    const [soft, line] = held ? (held.plan?.fits ? [0x3fae5a, 0x6ee08a] : [0xc0392b, 0xff6b5b]) : this.moveArmed ? [0x2e7fe0, 0x5aa8ff] : [0xe08a2e, 0xffa040];
    g.stroke({ color: soft, width: 7 * px, alpha: 0.35, cap: 'round' });
    g.stroke({ color: line, width: 2.5 * px, alpha: 1, cap: 'round' });
  }

  /**
   * Strip: the part under the cursor in orange, and the parts asked off that the world has not taken yet in red (while
   * paused they wait for the next tick).
   */
  private drawStripMarks(alpha: number): void {
    const g = this.outline;
    const px = 1 / this.cam.zoom;
    const marks = (robot: Robot, ids: Iterable<string>): void => {
      const states = robot.groups.map((group) => interpolateState(this.world.physics.prevState(group.bodyId), this.world.physics.state(group.bodyId), alpha));
      for (const id of ids) {
        const part = robot.parts.get(id);
        const s = part ? states[part.group] : undefined;
        if (!part || !s) continue;
        const cells = (part.footprint ?? part.def.footprint).map((fc) => {
          const c = rotateCell(fc, part.rot);
          return { x: part.localX + c.x, y: part.localY + c.y };
        });
        const c = Math.cos(s.angle);
        const n = Math.sin(s.angle);
        const at = (x: number, y: number) => toScreen({ x: s.x + c * x - n * y, y: s.y + n * x + c * y });
        for (const e of outlineEdges(cells)) {
          const a = at(e.x1, e.y1);
          const b = at(e.x2, e.y2);
          g.moveTo(a.x, a.y).lineTo(b.x, b.y);
        }
      }
    };
    let any = false;
    for (const [id, asked] of this.stripAsked) {
      const robot = this.world.robotById(id);
      if (!robot) continue;
      marks(robot, asked);
      any = true;
    }
    if (any) {
      g.stroke({ color: 0xc0392b, width: 7 * px, alpha: 0.35, cap: 'round' });
      g.stroke({ color: 0xff6b5b, width: 2.5 * px, alpha: 1, cap: 'round' });
    }
    const h = this.stripHover;
    const robot = h ? this.world.robotById(h.robot) : undefined;
    if (!h || !robot || this.stripAsked.get(h.robot)?.has(h.part)) return;
    marks(robot, [h.part]);
    g.stroke({ color: 0xe08a2e, width: 7 * px, alpha: 0.35, cap: 'round' });
    g.stroke({ color: 0xffa040, width: 2.5 * px, alpha: 1, cap: 'round' });
  }

  /** "Anvil (Enemy): armorplate@3,4", what a click would take. */
  private stripHoverText(name: (r: Robot) => string): string {
    const h = this.stripHover;
    const robot = h ? this.world.robotById(h.robot) : undefined;
    const part = h ? robot?.parts.get(h.part) : undefined;
    if (!robot || !part || !h) return 'point at a part';
    return `${name(robot)}: ${part.def.name.toLowerCase()} ${h.part}`;
  }

  /** Draws robots put in the world from outside a tick (`?replay=`'s first spawns) before the world steps. */
  showRobots(): void {
    this.syncViews();
  }

  /** Views follow the robots (M16: a rebuilt robot keeps the drawings of the parts it still has, `RobotView.syncAll`). */
  private syncViews(): void {
    const drawing = { frame: (f: string) => this.textures.part(f), animations: (name: string) => this.textures.fx.animations[name] ?? [], registry: this.world.registry, burn: burnRing };
    RobotView.syncAll(this.views, this.world.robots, drawing, this.renderer.bodies);
  }

  /**
   * Follows the robot and takes control of it when you can drive it (`11`). Either way the robot you were controlling
   * has its held keys released first, so it does not drive off on its own; watching one you cannot drive (an enemy, a
   * core-less robot) also lets go of control, so your keys never drive a robot you cannot see.
   */
  focus(robotId: number): void {
    this.focusId = robotId;
    this.cam = setFollow(this.cam, true);
    this.keys.follow(this.possessable(robotId) ? robotId : undefined);
  }

  /** Only your own robots with a live core (M8): an enemy can be watched, never driven. Nor one waiting to be removed (M16). */
  private possessable(robotId: number): boolean {
    const robot = this.world.robots.find((r) => r.id === robotId);
    return robot !== undefined && !this.world.removing(robotId) && canPossess({ team: robot.team, controllable: this.world.canControl(robotId) });
  }

  /** Back to where robots drop in, following nothing: for when you are lost (Gate 3). */
  home(): void {
    this.focusId = undefined;
    this.cam = { ...createCamera(this.file.spawn.x, this.file.spawn.y - 3), zoom: this.cam.zoom };
  }

  private scriptHost: ScriptHost | undefined;

  /** Survives Clear robots: the new world starts with the same switch. */
  private unlimitedWanted = false;

  toggleUnlimitedEnergy(): void {
    this.unlimitedWanted = !this.world.unlimitedEnergy;
    this.world.setUnlimitedEnergy(this.unlimitedWanted);
  }

  /** Survives Clear robots like the energy switch. */
  private noSmokeJamWanted = false;

  /**
   * The world rule Limping: off by default (`?limp=1` or the Sandbox menu turns it on), off in the CLI and in any
   * replay that does not name it. Survives Clear robots like the energy switch.
   */
  private limpWanted = false;

  /** Ion experiment: armor plates shield from ion bursts. Off by default; survives Clear robots. */
  private faradayWanted = false;

  toggleFaraday(): void {
    this.setFaraday(!this.world.faraday);
  }

  setFaraday(on: boolean): void {
    this.faradayWanted = on;
    this.world.setFaraday(on);
  }

  toggleLimp(): void {
    this.setLimp(!this.world.limpOn);
  }

  setLimp(on: boolean): void {
    this.limpWanted = on;
    this.world.setLimp(on);
  }
  /** World rule Heat. Survives Clear robots like the energy switch. */
  private heatWanted = false;

  toggleHeat(): void {
    this.heatWanted = !this.world.heat;
    this.world.setHeat(this.heatWanted);
  }


  toggleNoSmokeOrJam(): void {
    this.noSmokeJamWanted = !this.world.noSmokeOrJam;
    this.world.setNoSmokeOrJam(this.noSmokeJamWanted);
  }

  /** Stress (prototype): the structure rule, kept over Clear robots like the energy switch. */
  private structureWanted = false;

  toggleStructure(): void {
    this.structureWanted = !this.world.structure;
    this.world.setStructure(this.structureWanted);
  }

  setStructure(on: boolean): void {
    this.structureWanted = on;
    this.world.setStructure(on);
  }

  /** Stress: the X-ray view (key /): robots dim, every seam colored by its load. */
  toggleXray(): void {
    this.stressView.xray = !this.stressView.xray;
  }

  setXray(on: boolean): void {
    this.stressView.xray = on;
  }

  get xray(): boolean {
    return this.stressView.xray;
  }

  toggleBackground(): void {
    const sky = this.renderer.sky;
    sky.renderable = !sky.renderable;
    try {
      this.settingsStore?.setItem(BACKGROUND_KEY, sky.renderable ? 'industrial' : 'plain');
    } catch {
      // The choice still applies for this session.
    }
  }

  /** Opens or folds the live readout (M16). Folded, the world is asked for no trace. */
  setReadout(open: boolean): void {
    this.readoutOpen = open;
    this.readoutAt = undefined;
    try {
      this.settingsStore?.setItem(READOUT_KEY, open ? 'open' : 'folded');
    } catch {
      // not kept: nothing else to do
    }
  }

  /**
   * The readout of the followed robot. The trace is asked for only while the readout is open and only for that robot;
   * the text is made again every sixth tick (and at once on a step while paused), so it can be read.
   */
  private readout(focus: Robot | undefined, controlled: boolean, stepped: boolean): { view: ReadoutView; inspect: InspectView } | undefined {
    this.world.setTrace(this.readoutOpen && focus ? focus.id : undefined);
    if (!focus) {
      this.readoutAt = undefined;
      return undefined;
    }
    const tick = this.world.tick;
    const had = this.readoutAt;
    const scripts = this.world.scripts(focus.id);
    // Keys held that its running scripts read: a change shows at once, not on the sixth tick.
    const controller = controlled ? this.world.controller(focus.id) : undefined;
    const held = controller ? (key: string): boolean => controller.isHeld(key) || this.keys.isDown(key) : undefined;
    const heldNow = held ? [...new Set(scripts.flatMap((s) => (s.enabled ? (s.reads ?? []) : [])))].filter(held).join(',') : '';
    const due = !had || had.robot !== focus.id || had.open !== this.readoutOpen || had.held !== heldNow || (had.tick !== tick && (tick - had.tick >= 6 || (stepped && this.time.paused)));
    if (had && !due && had.inspect.driving === controlled) return had;
    const trace = this.readoutOpen ? this.world.trace(focus.id) : undefined;
    const registry = this.world.registry;
    const view = buildReadout({
      robot: focus.name,
      watching: !controlled,
      scripts,
      ...(held ? { held } : {}),
      // Its own last lines (`World.logsOf`), kept for every robot, so an enemy's show as well as yours.
      logs: this.readoutOpen ? this.world.logsOf(focus.id) : [],
      ...(trace ? { trace } : {}),
      ...(this.costs.cost(focus.id) !== undefined ? { cost: this.costs.cost(focus.id) as number } : {}),
      ...(this.smooth && this.scheduler.rate(focus.id) ? { rate: this.scheduler.rate(focus.id) as { ran: number; of: number } } : {}),
      typeOf: (id) => focus.parts.get(id)?.def.id,
      typeName: (type) => (registry.has(type) ? registry.get(type).name.toLowerCase() : type),
    });
    const s = sampleRobot(this.world, focus);
    const e = this.world.energy(focus.id);
    const rx = this.world.reactors(focus.id);
    // The juice line shows from the start on a robot with a running script that makes repair orders (Logan,
    // 2026-11-05): a whole repair robot read nothing until it was hurt. Others show it once something orders.
    const fixer = activeControls(focus).scripts.some((sc) => makesRepairs(sc) && scripts.some((r) => r.id === sc.id && r.enabled && !r.crashed));
    const juice0 = this.world.juice(focus.id);
    const juice = juice0 && fixer ? { ...juice0, repairing: true } : juice0;
    const at = focus.primaryCoreId !== undefined ? { x: s.coreX, y: s.coreY } : { x: s.comX, y: s.comY };
    const inspect = buildInspect({
      name: focus.name,
      team: focus.team,
      driving: controlled,
      x: at.x,
      y: at.y,
      speed: s.speed,
      ...(e ? { energy: { stored: e.stored, capacity: e.capacity } } : {}),
      ...(rx ? { reactor: rx } : {}),
      parts: s.parts,
      massKg: s.massKg,
      ...(juice ? { juice } : {}),
      seams: this.world.seams(focus.id),
    });
    const made = { robot: focus.id, tick, open: this.readoutOpen, held: heldNow, view, inspect };
    this.readoutAt = made;
    return made;
  }

  /** The debug overlay's slowest scripts, by robot: "slowest scripts: Anvil 3.1 ms, enemy drone (4) 0.40 ms". */
  private slowestLine(): string {
    const top = this.costs.slowest(3);
    const b = this.lastBudget;
    const smooth = this.smooth
      ? `\nsmooth: ${this.scheduler.lastSkipped} skipped last tick   scripts may take ${msText(b.scripts)} a tick, the sim ${msText(b.frameSim)} a frame   (frame ${msText(this.smoothed.frameMs)}, drawing ${msText(this.smoothed.viewMs)}, rest of a tick ${msText(this.smoothed.restMs)})`
      : '';
    if (top.length === 0) return `slowest scripts: none running${smooth}`;
    return `slowest scripts: ${top.map((t) => `${this.world.robotById(t.robot)?.name ?? 'gone'} (${t.robot}) ${msText(t.ms)}`).join(', ')}   a run each${smooth}`;
  }

  get controlledId(): number | undefined {
    return this.keys.robot;
  }

  /** The session since the last clear, as a replay file, and the robot you were controlling. */
  replay(): { replay: ReplayFile; robot?: string } {
    const robot = this.world.robots.find((r) => r.id === this.keys.robot)?.name;
    return { replay: buildReplay(this.world), ...(robot !== undefined ? { robot } : {}) };
  }

  get isPlacing(): boolean {
    return this.placing !== undefined;
  }

  /**
   * Shows a ghost of the blueprint on the cursor until a click drops it, or Esc or a right click cancels. Shift+click
   * drops one and keeps it on the cursor for the next.
   */
  startPlacing(raw: unknown, registry: PartRegistry): void {
    this.cancelPlacing();
    this.stopRemoving();
    this.stopMoving();
    this.stopStripping();
    this.stopBrush();
    this.placing = { ghost: this.makeGhost(raw, registry), source: raw, registry, ok: false };
    this.cam = setFollow(this.cam, false);
  }

  /** The ghost of `raw` as the deploy settings orient it; hidden until the cursor is over the world. */
  private makeGhost(raw: unknown, registry: PartRegistry): SpawnGhost {
    const ghost = new SpawnGhost(orientRaw(raw, { flip: this.deploy.flip, rot: this.deploy.rot }, registry), registry, (f) => this.textures.part(f));
    ghost.root.visible = false;
    this.renderer.bodies.addChild(ghost.root);
    return ghost;
  }

  /** Flips the held robot left to right (F while placing). Sticks for later deploys. */
  flipPlacing(): void {
    this.setDeploy(flipped(this.deploy));
  }

  /** Turns the held robot a quarter turn counterclockwise (R while placing). Sticks for later deploys. */
  turnPlacing(): void {
    this.setDeploy(turned(this.deploy));
  }

  /** Straight to one speed of `TIME_SCALES` (the time panel's arrows). */
  setSpeed(index: number): void {
    this.time.setScale(index);
  }

  /** Switches the side the next deploy joins. Sticks. */
  toggleDeployTeam(): void {
    this.setDeploy(nextTeam(this.deploy));
  }

  private setDeploy(next: DeploySettings): void {
    this.deploy = next;
    saveDeploySettings(this.settingsStore, next);
    const p = this.placing;
    if (!p) return;
    const shown = p.ghost.root.visible;
    p.ghost.destroy();
    this.placing = { ...p, ghost: this.makeGhost(p.source, p.registry) };
    if (shown) this.recheckGhost();
  }

  /** Checks the ghost again where it is, without the cursor moving: after a turn, or a drop that keeps placing. */
  private recheckGhost(): void {
    const p = this.placing;
    if (!p?.at) return;
    const check = this.world.canPlace(p.ghost.raw, p.at);
    this.placing = { ...p, ok: check.ok, ...(check.reason !== undefined ? { reason: check.reason } : {}) };
    p.ghost.root.visible = true;
    p.ghost.place(p.at, check.ok);
  }

  cancelPlacing(): void {
    this.placing?.ghost.destroy();
    this.placing = undefined;
  }

  private updateGhost(sx: number, sy: number): void {
    const p = this.placing;
    if (!p) return;
    const at = snapDrop(screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight));
    this.placing = { ...p, at };
    this.recheckGhost();
  }

  keyActions(): KeyActions {
    return {
      togglePause: () => {
        this.time.togglePause();
        if (!this.time.paused) this.stepper.resume();
      },
      step: () => this.time.requestStep(),
      faster: () => this.time.faster(),
      slower: () => this.time.slower(),
      toggleDebug: () => {
        this.debugVisible = !this.debugVisible;
      },
      toggleXray: () => this.toggleXray(),
      camera: () => {
        if (!this.cam.follow) {
          this.cam = setFollow(this.cam, true);
          return;
        }
        // Not one waiting to be removed (a removal while paused goes on the next tick).
        const next = nextRobot(
          this.present().map((r) => ({ id: r.id, controllable: this.possessable(r.id) })),
          this.focusId,
        );
        if (next !== undefined) this.focus(next);
        else this.home();
      },
      toggleGrid: () => {
        this.grid.visible = !this.grid.visible;
      },
      reset: () => void this.reset(),
      home: () => this.home(),
    };
  }

  setPaused(paused: boolean): void {
    if (this.time.paused === paused) return;
    this.time.paused = paused;
    // The frame is not drawn while the builder is open, so the sound hears of the pause here.
    this.sound.setPaused(paused);
    if (paused) this.stepper.reset();
    else this.stepper.resume();
  }

  onWheel(e: WheelEvent): void {
    this.cam = zoomBy(this.cam, Math.exp(-e.deltaY * 0.0015));
  }

  onPointerDown(e: PointerEvent, sx: number, sy: number): void {
    // M16: a right click puts the remove cursor away.
    if (this.removeArmed && e.button === 2) {
      this.stopRemoving();
      return;
    }
    // Strip: a right click puts the cursor away; a left press takes the part under it, and a drag every part it
    // crosses on that robot. The middle button still drags the view.
    if (this.stripArmed && e.button === 2) {
      this.stopStripping();
      return;
    }
    if (this.brush !== undefined && e.button === 2) {
      this.stopBrush();
      return;
    }
    if (this.brush !== undefined && e.button === 0) {
      const p = screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight);
      this.brushDrag = { pointerId: e.pointerId, last: p };
      this.world.editTerrain(p.x, p.y, this.brushRadius, this.brush);
      this.pointer = { sx, sy };
      return;
    }
    if (this.stripArmed && e.button === 0) {
      const p = screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight);
      const robot = this.robotAt(sx, sy);
      this.stripDrag = { pointerId: e.pointerId, ...(robot ? { robot: robot.id } : {}), last: p };
      if (robot) this.stripAt(robot, p.x, p.y);
      this.pointer = { sx, sy };
      this.aimStrip();
      return;
    }
    // Move: a right click puts a robot held back, or the cursor away.
    if (this.moveArmed && e.button === 2) {
      if (this.held) this.letGo();
      else this.stopMoving();
      return;
    }
    if (this.placing) {
      if (e.button === 0) this.updateGhost(sx, sy);
      const p = this.placing;
      const press = placePress(e.button, e.shiftKey, p.ok && p.at !== undefined);
      if (press === 'stop') {
        this.cancelPlacing();
        return;
      }
      if ((press === 'drop' || press === 'drop-and-keep') && p.at) {
        if (press === 'drop') this.cancelPlacing();
        this.spawn(p.ghost.raw, p.at, this.deploy.team);
        const outside = this.arena ? outsideArenaNotice(p.ghost.name, this.deploy.team, this.arena, p.at) : undefined;
        if (outside) this.onNotice?.(outside);
        if (press === 'drop-and-keep') {
          // Still placing: the camera stays where it is, so the next drop lands where the cursor points. The ghost
          // turns red now, on top of the robot just dropped.
          this.cam = setFollow(this.cam, false);
          this.recheckGhost();
        }
      }
      if (press !== 'pass') return;
    }
    this.dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY };
  }

  onPointerMove(e: PointerEvent, sx: number, sy: number): void {
    this.pointer = { sx, sy };
    if (this.placing) this.updateGhost(sx, sy);
    if (this.removeArmed || (this.moveArmed && !this.held)) this.hoverId = this.robotAt(sx, sy)?.id;
    if (this.held) this.aimHeld(sx, sy);
    if (this.stripDrag && e.pointerId === this.stripDrag.pointerId) this.dragStrip(sx, sy);
    if (this.brushDrag && e.pointerId === this.brushDrag.pointerId) this.paintTo(sx, sy);
    if (this.stripArmed) this.aimStrip();
    if (!this.dragging || e.pointerId !== this.dragging.id) return;
    this.cam = panByPixels(this.cam, e.clientX - this.dragging.x, e.clientY - this.dragging.y);
    this.dragging = { ...this.dragging, x: e.clientX, y: e.clientY };
  }

  /** The pointer left the world's canvas: the remove cursor points at nothing. */
  onPointerLeave(): void {
    this.pointer = undefined;
    this.hoverId = undefined;
    this.stripHover = undefined;
  }

  /** A click (not a drag) on a robot takes control of it, or with the remove cursor armed removes it (M16). */
  onPointerUp(e: PointerEvent, sx: number, sy: number): void {
    if (this.brushDrag && e.pointerId === this.brushDrag.pointerId) {
      this.brushDrag = undefined;
      return;
    }
    if (this.stripDrag && e.pointerId === this.stripDrag.pointerId) {
      this.stripDrag = undefined;
      return;
    }
    const d = this.dragging;
    if (!d || e.pointerId !== d.id) return;
    this.dragging = null;
    if (e.button !== 0 || !isClick({ x: d.startX, y: d.startY }, { x: e.clientX, y: e.clientY })) return;
    if (this.held) {
      this.aimHeld(sx, sy);
      this.putDown();
      return;
    }
    const robot = this.robotAt(sx, sy);
    if (robot && this.moveArmed) {
      const p = screenToWorld(this.cam, sx, sy, this.renderer.screenWidth, this.renderer.screenHeight);
      this.pickUp(robot, p.x, p.y);
      if (this.pointer) this.aimHeld(this.pointer.sx, this.pointer.sy);
      return;
    }
    if (robot && this.removeArmed) {
      // It stays armed for the next one.
      this.removeRobots([robot.id]);
      this.hoverId = undefined;
      return;
    }
    if (robot) {
      // A click drags the camera by a pixel or two; undo that so the robot does not jump.
      this.cam = panByPixels(this.cam, d.startX - e.clientX, d.startY - e.clientY);
      this.focus(robot.id);
    }
  }

  /** Whether a world point is on screen (with a little margin). */
  private onScreen(x: number, y: number): boolean {
    const half = (px: number): number => (px / 2 / (this.cam.zoom * PIXELS_PER_METER)) * 1.2;
    return Math.abs(x - this.cam.x) < half(this.renderer.screenWidth) && Math.abs(y - this.cam.y) < half(this.renderer.screenHeight);
  }

  /** What every robot's sensors see and its scripts marked, for the debug overlay (M8). */
  private sensorOverlays(): SensorOverlay[] {
    const out: SensorOverlay[] = [];
    for (const r of this.world.robots) {
      const view = this.world.sensorView(r.id);
      const marks = this.world.marks(r.id);
      const sights = [];
      for (const part of r.parts.values()) {
        if ((part.def.gun === undefined && part.def.laser === undefined && part.def.cannon === undefined) || !part.sight) continue;
        const aim = part.sight.aim;
        // M15: a charged gun's sight starts at the world's own barrel end (a cannon's is between its two cells).
        const end = part.def.cannon !== undefined ? this.world.barrelEnd(r.id, part.id) : undefined;
        if (end) {
          sights.push({ x: end.x, y: end.y, aim, distance: part.sight.distance, side: part.sight.side });
          continue;
        }
        const pose = partWorldPose(this.world, r, part.id);
        // From the barrel's end: half a cell past the base for a gun, a cell and a half for a laser (M14, 1 by 2). Both
        // are straight parts along their aim; a bent multi-cell sight part would need the world's own muzzle.
        const reach = (part.footprint ?? part.def.footprint).length - 0.5;
        sights.push({ x: pose.x + reach * Math.cos(aim), y: pose.y + reach * Math.sin(aim), aim, distance: part.sight.distance, side: part.sight.side });
      }
      const links = [];
      for (const id of this.world.drivenBy(r.id)) {
        const d = this.world.robots.find((x) => x.id === id);
        if (d) {
          const ds = sampleRobot(this.world, d);
          links.push({ x: ds.coreX, y: ds.coreY });
        }
      }
      if (view.sensors.length === 0 && marks.length === 0 && sights.length === 0 && links.length === 0) continue;
      const s = sampleRobot(this.world, r);
      out.push({ ...view, from: { x: s.coreX, y: s.coreY }, marks, sights, links });
    }
    return out;
  }

  frame(ticker: Ticker): void {
    const time = this.time;
    let ticks = time.takePendingSteps();
    this.frameStart = performance.now();
    const smooth = this.smooth;
    const sm = this.smoothed;
    this.pace.update(ticker.deltaMS, this.frameWorkMs);
    sm.frameMs = this.pace.ms;
    const budget = { ...sm, timeScale: time.timeScale };
    // Smooth catches up at most one tick a frame past the speed asked: after a hitch the world runs a little slower
    // instead of trying to step many ticks in one frame (which would mean many over-budget ticks, and a stutter).
    if (time.paused) this.stepper.reset();
    else ticks += this.stepper.advance(ticker.deltaMS, time.timeScale, smooth ? Math.ceil(ticksPerWindow(budget)) + 1 : undefined);
    let simMs = 0;
    const scriptMs = smooth ? scriptBudget(budget) : 0;
    // At most SIM_BUDGET_MS of sim per frame (with Smooth, what the frame has left after drawing): a scene too heavy
    // for the speed asked runs slower instead of dragging the frame rate down (Gate 10: 4x in a big battle fell to 10 fps).
    const frameSim = smooth ? frameSimBudget(budget) : SIM_BUDGET_MS;
    this.lastBudget = { frameSim, scripts: scriptMs };
    const ran = runWithin(ticks, frameSim, () => performance.now(), (i) => {
      // Smooth: the robots whose scripts do not fit this tick sit out (logged for the replay).
      const replayed = this.beforeStep?.();
      if (smooth && !replayed) {
        const skip = this.scheduler.plan(this.world.scriptedRobots(), (id) => this.costs.cost(id), scriptMs);
        if (skip.length > 0) this.world.skipScripts(skip);
      }
      // Keys are sampled once per tick: this frame's edges go into its first tick. While paused they wait. A replay's
      // ticks take its own edges, and yours are let go.
      this.stepScriptMs = 0;
      const t = performance.now();
      const keys = i === 0 ? this.keys.drain() : [];
      this.world.step(replayed ?? keys);
      const took = performance.now() - t;
      simMs += took;
      sm.restMs += (Math.max(0, took - this.stepScriptMs) - sm.restMs) * 0.1;
      this.afterStep?.();
      if (this.world.tick % 60 === 0) {
        this.lastHash = this.world.hash();
        this.costs.keep(this.world.robots.filter((r) => this.world.scripts(r.id).some((sc) => sc.enabled)).map((r) => r.id));
      }
      // Smooth: the next tick is expected to take the rest of a tick and at most its script budget (or, at the floor,
      // more: then it waits for the next frame).
    }, smooth ? () => sm.restMs + scriptMs : undefined);
    // Ticks it had no room for are dropped: the stepper already counted their time as spent.
    ticks = ran;
    const viewStart = performance.now();
    const scripts = this.clock?.take() ?? { ms: 0, calls: 0 };

    if (ticks > 0) this.syncViews();
    // The world took the parts asked off on the tick it just ran: none is waiting any more.
    if (ticks > 0) this.stripAsked.clear();
    // A robot whose core was destroyed cannot be driven any more: let go of it (the world would drop the keys anyway).
    if (this.keys.robot !== undefined && !this.world.canControl(this.keys.robot)) this.keys.setControlled(undefined);
    const alpha = time.paused ? 1 : this.stepper.alpha;
    for (const [id, v] of this.views) {
      if (this.world.removing(id)) {
        v.root.visible = false;
        continue;
      }
      // A part that needs energy only looks busy (flame, spinning blades) while its robot has some to give.
      const powered = this.world.unlimitedEnergy || this.world.powered(id);
      const robot = this.world.robotById(id);
      v.sync(this.world.physics, alpha, (partId, channel) =>
        !powered && (robot?.parts.get(partId)?.def.powerDraw ?? 0) > 0 ? 0 : this.world.channelValue(id, partId, channel),
      );
    }
    const simDt = time.paused ? 0 : (ticker.deltaMS / 1000) * time.timeScale;
    // Stress: the X-ray dims every robot so its seams show; cracked seams under load spit sparks.
    const xray = this.stressView.xray && this.world.structure;
    // A robot held by Move keeps its own dimming (0.35).
    for (const [id, v] of this.views) v.root.alpha = xray ? 0.3 : id === this.held?.id ? 0.35 : 1;
    this.xrayKey.visible = xray;
    if (xray) this.xrayKey.position.set(24, this.renderer.screenHeight - 120);
    const pointerAt = this.pointer ? screenToWorld(this.cam, this.pointer.sx, this.pointer.sy, this.renderer.screenWidth, this.renderer.screenHeight) : undefined;
    this.stressView.draw(this.world, alpha, simDt, pointerAt);
    for (const spot of this.stressView.sparkSpots(this.world)) if (Math.random() < simDt * 6) this.effects.creak(spot.x, spot.y);
    for (const spot of this.stressView.groanSpots(this.world)) this.sound.groan(spot.x, spot.y, spot.ratio, simDt);
    const seam = this.stressView.hovered;
    this.seamLabel.visible = seam !== undefined;
    if (seam && pointerAt) {
      this.seamLabel.text = seamText(seam);
      // The label lives in the world layer: kept the same size on screen whatever the zoom.
      const at = toScreen(pointerAt);
      const z = this.cam.zoom > 0 ? 1 / this.cam.zoom : 1;
      this.seamLabel.scale.set(z);
      this.seamLabel.position.set(at.x + 14 * z, at.y + 14 * z);
    }
    this.effects.update(simDt);
    this.shells.draw([...this.world.liveShells(), ...this.world.spentShells()], alpha);
    this.beams.draw(this.world, alpha, simDt, this.cam.zoom);
    // Terrain: chips fly where a drill grinds a part, a few a frame while the sim runs.
    if (simDt > 0) for (const [k, g] of this.world.liveGrinds().entries()) this.effects.grind(g.x, g.y, this.world.tick + k * 5);
    this.bolts.draw(this.world, alpha, simDt, this.cam.zoom);
    this.repairs.draw(this.world, alpha, simDt);
    this.trails.draw(this.world, alpha, simDt);
    this.smoke.draw(this.world.smokeClouds());
    this.ropes.draw(this.world.liveRopes(), alpha);
    this.dockClock += simDt;
    this.docks.draw(this.world.liveDocks(), this.world.tick, this.dockClock);
    this.ropes.draw(this.world.liveRopes());
    this.canopies.draw(this.world.liveCanopies(), alpha);
    const focus = this.world.robots.find((r) => r.id === this.focusId);
    if (focus) this.cam = followTarget(this.cam, anchorPosition(this.world, focus, alpha), ticker.deltaMS / 1000);
    this.scale.visible = this.grid.visible;
    if (this.scale.visible) this.scale.update(this.cam, this.renderer.screenWidth, this.file.ground.width);
    if (this.renderer.sky.renderable) positionSky(this.renderer.sky, this.cam, this.renderer.screenWidth, this.renderer.screenHeight);
    applyCamera(this.renderer.world, this.cam, this.renderer.screenWidth, this.renderer.screenHeight);
    this.gridTerrain.draw(this.cam, this.renderer.screenWidth, this.renderer.screenHeight, performance.now());
    // The robot under the remove cursor, found again now the robots and the camera have moved: the outline is always
    // the robot a click takes (a click finds it the same way, with this camera).
    if (this.removeArmed || (this.moveArmed && !this.held)) this.hoverId = this.pointer ? this.robotAt(this.pointer.sx, this.pointer.sy)?.id : undefined;
    if (this.held && this.pointer) this.aimHeld(this.pointer.sx, this.pointer.sy);
    if (this.stripArmed) this.aimStrip();
    this.drawOutline(alpha);
    if (this.shake > 0.3) {
      this.renderer.world.position.x += (Math.random() - 0.5) * 2 * this.shake;
      this.renderer.world.position.y += (Math.random() - 0.5) * 2 * this.shake;
      this.shake *= Math.exp(-(ticker.deltaMS / 1000) * 7);
    } else this.shake = 0;
    if (this.debugVisible) {
      drawDebug(this.renderer.debug, this.world.physics.debugRender(), true);
      drawSensors(this.renderer.debug, this.sensorOverlays());
    } else this.renderer.debug.clear();

    // Only the debug overlay's line uses it; the panel's numbers come with the readout.
    const s = focus && this.debugVisible ? sampleRobot(this.world, focus) : undefined;
    // Robots waiting to be removed (a removal while paused goes on the next tick) are not counted.
    const present = this.present();
    const controlled = this.keys.robot === undefined ? undefined : this.world.robots.find((r) => r.id === this.keys.robot);
    const robotLine =
      focus && s
        ? `${focus.id === controlled?.id ? 'controlling' : focus.team !== 0 ? `watching ${teamName(focus.team).toLowerCase()}` : 'watching'} ${focus.name} (${present.indexOf(focus) + 1}/${present.length})   ${s.speed.toFixed(1)} m/s   core (${s.coreX.toFixed(2)}, ${s.coreY.toFixed(2)})   tilt ${s.tiltDeg.toFixed(1)}   ${s.resting ? 'resting' : 'moving'}   ${s.massKg.toFixed(1)} kg`
        : present.length > 0
          ? 'following no robot: click one, or press , for the next'
          : 'no robots yet: build one and press Test';
    // M16: who the camera is on, for the time panel at the top left.
    const who =
      focus !== undefined
        ? `${focus.id === controlled?.id ? 'controlling' : focus.team !== 0 ? `watching ${teamName(focus.team).toLowerCase()}` : 'watching'} ${focus.name}`
        : present.length > 0
          ? 'following no robot: click one'
          : 'no robots yet';
    const p = this.placing;
    const hovered = (this.removeArmed || this.moveArmed) && this.hoverId !== undefined ? this.world.robotById(this.hoverId) : undefined;
    const heldRobot = this.held ? this.world.robotById(this.held.id) : undefined;
    const name = (r: Robot): string => `${r.name} (${teamName(r.team)}${r.brokeFrom !== undefined ? ', a piece' : ''})`;
    const placingLines = p
      ? [placingLine({ name: p.ghost.name, team: this.deploy.team, flip: this.deploy.flip, rot: this.deploy.rot, ok: p.ok, ...(p.reason !== undefined ? { reason: p.reason } : {}), ...(this.arena && p.at && !inArena(this.arena, p.at) ? { outside: true } : {}) })]
      : this.removeArmed
        ? [`REMOVING: click a robot to take it out of the world   Esc or right click stops   ${hovered ? name(hovered) : 'point at a robot'}`]
        : this.held && heldRobot
          ? [`MOVING ${name(heldRobot)}: click to put it down as it is   Q and E turn it 15 degrees, with Shift 90   Esc or right click puts it back   ${this.held.plan?.fits === false ? 'no room here: it would be in the ground or another robot' : 'fits here'}`]
          : this.moveArmed
            ? [`MOVE: click a robot to pick it up; it comes up upright and the world pauses   Esc or right click stops   ${hovered ? name(hovered) : 'point at a robot'}`]
            : this.brush !== undefined
              ? [`${this.brush === ' ' ? 'DIG' : `FILL (${MATERIALS.find((m) => m?.char === this.brush)?.id ?? this.brush})`}: click or drag on the ground to ${this.brush === ' ' ? 'dig it out (never bedrock; what is over it stays up)' : 'fill air with dirt (never over a robot; it stays where you put it)'}   middle drag moves the view   Esc or right click stops   logged in replays`]
            : this.stripArmed
              ? [`STRIP: click a part, or drag across a robot, to take parts off it (never its core)   middle drag moves the view   Esc or right click stops   ${this.stripHoverText(name)}`]
              : [];
    const view: WorldView = {
      paused: time.paused,
      timeScale: time.timeScale,
      who,
      debug: this.debugVisible,
      grid: this.grid.visible,
      scenery: this.renderer.sky.renderable,
      follow: this.cam.follow,
      robots: present.length,
      deployTeam: this.deploy.team,
      sound: { ...this.sound.settings, awake: this.sound.awake },
      unlimitedEnergy: this.world.unlimitedEnergy,
      smooth,
      noSmokeOrJam: this.world.noSmokeOrJam,
      limp: this.world.limpOn,
      faraday: this.world.faraday,
      heat: this.world.heat,
      structure: this.world.structure,
      xray: this.stressView.xray,
      removing: this.removeArmed,
      moving: this.moveArmed,
      stripping: this.stripArmed,
      brush: this.world.terra ? (this.brush ?? null) : undefined,
      brushRadius: this.brushRadius,
      teams: teamCounts(present),
      far: { distance: this.farDistance, count: this.farCount(present, ticks > 0) },
      readoutOpen: this.readoutOpen,
    };
    const readout = this.readout(focus, focus !== undefined && focus.id === controlled?.id, ticks > 0);
    if (readout) {
      view.readout = readout.view;
      view.inspect = readout.inspect;
    }
    // The followed robot's energy, an enemy's included. Whole percent only: the view is compared every frame, and a
    // finer number would re-render the UI every tick.
    const fe = focus ? this.world.energy(focus.id) : undefined;
    const fx = focus ? this.world.reactors(focus.id) : undefined;
    if (focus && fe) view.energy = { name: focus.name, percent: fe.capacity > 0 ? Math.ceil((100 * fe.stored) / fe.capacity) : 0, capacity: fe.capacity, driving: focus.id === controlled?.id, ...(fx ? { heat: Math.round(100 * fx.heat) } : {}) };
    // Every robot's starting juice is taken the first time it is seen, followed or not, so a robot followed late still
    // shows what it lost before. Reading it is a pass over its parts: cheap next to drawing them.
    for (const r of this.world.robots) {
      const j = this.world.juice(r.id);
      if (!j) continue;
      const total = this.juiceTotals.total(r.id, j);
      if (r.id === focus?.id) view.juice = juiceBarView(j, total);
    }
    for (; this.eventCursor < this.world.events.length; this.eventCursor++) {
      const ev = this.world.events[this.eventCursor];
      const who = this.world.robots.find((r) => r.id === ev?.robot);
      if (ev) this.sound.event(ev, this.world);
      const notice = ev && eventNotice(ev, who, this.focusId);
      if (notice) this.onNotice?.(notice);
      if (ev?.kind === 'explosion') {
        this.effects.explosion(ev.x, ev.y, ev.radius);
        this.gridTerrain.scorchAt(ev.x, ev.y, ev.radius);
      }
      if (ev?.kind === 'decoupled') this.effects.spark(ev.x, ev.y);
      // Combine: CLANK, and the camera moves from a guest that docked to the robot it is part of now.
      if (ev?.kind === 'docked') {
        this.effects.clank(ev.x, ev.y);
        if (this.onScreen(ev.x, ev.y)) this.shake = Math.max(this.shake, 7);
        // Following (or driving) the guest: follow the robot it is part of now, and drive that one if it is yours.
        if (this.focusId === ev.guest) this.focus(ev.robot);
      }
      if (ev?.kind === 'dockBlocked') this.effects.refused(ev.x, ev.y);
      if (ev?.kind === 'snap') {
        this.effects.snap(ev.x, ev.y, ev.nx, ev.ny);
        this.shake = Math.max(this.shake, 6);
      }
      if (ev?.kind === 'shellHit') this.effects.hit(ev.x, ev.y);
      if (ev?.kind === 'ionBurst') this.effects.ionBurst(ev.x, ev.y, ev.radius, ev.surge);
      // Terrain: cells that crumbled puff dust in their color (a few a frame at most).
      if (ev?.kind === 'terrain') {
        const step = Math.max(1, Math.floor(ev.carved.length / 3 / 12)) * 3;
        for (let k = 0; k + 2 < ev.carved.length; k += step) {
          const m = MATERIALS[ev.carved[k + 2] as number];
          this.effects.dirt(ev.carved[k] as number, ev.carved[k + 1] as number, m ? parseInt(m.color.slice(1), 16) : 0x8a6440);
        }
        // Cells filled (the brush, a dirt bomb): a puff where the earth lands.
        const fstep = Math.max(1, Math.floor(ev.filled.length / 3 / 10)) * 3;
        for (let k = 0; k + 2 < ev.filled.length; k += fstep) {
          const m = MATERIALS[ev.filled[k + 2] as number];
          this.effects.dirt(ev.filled[k] as number, ev.filled[k + 1] as number, m ? parseInt(m.color.slice(1), 16) : 0x8a6440);
        }
      }
      // M15: charged guns. A ring of light at the barrel on firing (and a jolt of the camera for the cannon), a
      // blue-white burst where a bolt takes a part, a grey-blue puff on a backfire.
      if (ev?.kind === 'cannonFire' || ev?.kind === 'cannonBackfire') {
        const spec = this.world.registry.has(ev.partType) ? this.world.registry.get(ev.partType).cannon : undefined;
        const big = (spec?.width ?? 0) > 0;
        if (ev.kind === 'cannonBackfire') this.effects.backfire(ev.x, ev.y, big ? 1.6 : 1);
        else {
          this.effects.boltFlash(ev.x, ev.y, big ? 2.2 : 1);
          if (big && this.onScreen(ev.x, ev.y)) this.shake = Math.max(this.shake, 9);
        }
      }
      if (ev?.kind === 'boltHit') this.effects.boltHit(ev.x, ev.y, ev.damage);
      // A part that explodes gets the blast instead of a puff (an unarmed warhead just breaks: M10).
      // A burnt-out flare (M11) just goes out.
      if (ev?.kind === 'partDestroyed' && !ev.exploded && ev.burntOut !== true) this.effects.breakPuff(ev.x, ev.y);
      // M14: a laser blowing up gets its own look on top of the blast, and shakes the camera when it is on screen.
      if (ev?.kind === 'partDestroyed' && ev.exploded && this.world.registry.has(ev.partType)) {
        const def = this.world.registry.get(ev.partType);
        if (def.laser !== undefined) {
          this.effects.laserBlast(ev.x, ev.y, def.onDestroyed?.explode?.radius ?? 2);
          if (this.onScreen(ev.x, ev.y)) this.shake = Math.max(this.shake, 16);
        }
        // M15: a charged gun going up is the same blast in light blue.
        if (def.cannon !== undefined) {
          this.effects.laserBlast(ev.x, ev.y, def.onDestroyed?.explode?.radius ?? 2, 0x4fc8ff, 0xc8f0ff);
          if (this.onScreen(ev.x, ev.y)) this.shake = Math.max(this.shake, 16);
        }
      }
      // Only pieces nobody drives count: a copy let go wakes and is on its way.
      if (ev?.kind === 'split' && who && who.team === 0 && who.primaryCoreId !== undefined) {
        const lost = ev.pieces.reduce((n, id) => n + (this.world.canControl(id) ? 0 : (this.world.robotById(id)?.parts.size ?? 0)), 0);
        const name = noticeName(who, who.id, this.focusId);
        const line = name === undefined ? undefined : breakNotice(name, who.parts.size, lost);
        if (line) this.onNotice?.(line);
      }
    }
    this.sound.frame(this.world, this.cam, this.renderer.screenWidth, time);
    const controller = controlled ? this.world.controller(controlled.id) : undefined;
    if (controlled && controller) {
      // A key bound to a script is a toggle too, lit while any of its scripts runs.
      const scripts = this.world.scripts(controlled.id);
      const scriptKeys = new Map<string, string[]>();
      // A core that woke in a broken-off piece runs its own controls (M7), not its blueprint's top-level ones.
      for (const b of activeControls(controlled).bindings) if (b.mode === 'script' && b.script !== undefined) scriptKeys.set(b.key, [...(scriptKeys.get(b.key) ?? []), b.script]);
      const toggles = new Set([...controller.toggleKeys, ...scriptKeys.keys()]);
      const scriptOn = (key: string): boolean => (scriptKeys.get(key) ?? []).some((id) => scripts.find((s) => s.id === id)?.enabled === true);
      // Auto control keys first (Q W E A S D), then custom keys in binding order.
      const rank = (k: string): number => (AUTO_KEYS.includes(k) ? AUTO_KEYS.indexOf(k) : AUTO_KEYS.length);
      const keys = controller.keys.map((key, i) => ({ key, i })).sort((a, b) => rank(a.key) - rank(b.key) || a.i - b.i);
      // Keys the running scripts read themselves (a hover's W and S): shown after the bound keys, marked as script keys.
      const running = activeControls(controlled).scripts.filter((sc) => scripts.some((r) => r.id === sc.id && r.enabled && !r.crashed));
      const read = [...this.scriptKeysOf(running)].filter((k) => !controller.keys.includes(k)).sort((a, b) => rank(a) - rank(b));
      view.controlled = {
        name: controlled.name,
        keys: keys.map(({ key }) => ({
          key,
          // Lit as soon as it is pressed, even while paused; the sim catches up on the next tick.
          held: controller.isHeld(key) || this.keys.isDown(key),
          on: controller.isToggledOn(key) || scriptOn(key),
          toggle: toggles.has(key),
        })),
        scriptKeys: read.map((key) => ({ key, held: this.keys.isDown(key) })),
      };
    }
    const key = JSON.stringify(view);
    if (key !== this.lastView) {
      this.lastView = key;
      this.onView?.(view);
    }
    if (this.debugVisible) {
      this.hud.set(
        [
          `tick ${this.world.tick}   t=${this.world.time.toFixed(2)}s   ${Math.round(ticker.FPS)} fps`,
          `${time.paused ? 'PAUSED' : 'running'}   x${time.timeScale}   zoom ${this.cam.zoom.toFixed(2)}   follow ${this.cam.follow ? 'on' : 'off'}`,
          robotLine,
          ...placingLines,
          ...this.perf.lines(this.world.robots.length),
          ...(this.clock?.engine ? [this.clock.engine()] : []),
          this.slowestLine(),
          this.sound.debugLine(),
          `hash ${this.lastHash}`,
          HELP,
        ],
        true,
      );
    } else {
      // M16: the clock, the speed and who you control or watch are in the time panel; the raw text is behind Debug.
      this.hud.set(placingLines);
    }
    const clock = clockText(this.world.time);
    if (clock !== this.lastClock) {
      this.lastClock = clock;
      this.onClock?.(clock);
    }
    this.frameSimMs = simMs;
    this.perf.add({ frameMs: ticker.deltaMS, ticks, simMs, scriptMs: scripts.ms, scriptCalls: scripts.calls, viewMs: performance.now() - viewStart });
  }
}

/** The browser's local storage, or undefined where it is blocked (a private window, a test without a DOM). */
function browserStorage(): SettingsStore | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
