export type Face = 'N' | 'E' | 'S' | 'W';
export type Rotation = 0 | 90 | 180 | 270;

export interface FootprintCell {
  x: number;
  y: number;
  /** Faces that accept attachment at rotation 0. */
  faces: Face[];
  /**
   * M12: faces that hold whatever touches them only while the part is holding (`PartInstance.holding`): a fabricator
   * bay's inner faces grip what it built, and let go of it all at once. Not also listed in `faces`.
   */
  grips?: Face[];
}

export interface ChannelDef {
  name: string;
  min: number;
  max: number;
  /** NaN for an input with no value until something writes it (`"default": null` in the def): a rotator's `target`. */
  default: number;
  /**
   * A script's write stays until a script writes it again, instead of lasting one tick. For a setting (a reactor's
   * `push`), so a pilot sets it once and nothing has to send it every tick. Keys work as on any input; a key that lets
   * go hands it back to what a script last set.
   */
  holds?: boolean;
}

/**
 * A part that is its own rigid body, joined to the part across its mount face. Parts attached through its other
 * faces ride on its body (a rotator's turret). The motor settings belong to the joint; the behavior maps channels to
 * motor targets.
 */
export interface JointSpec {
  /** Batch: `prismatic` slides along the axis from its mount face across the cell (a piston), with a force cap. */
  kind: 'revolute' | 'prismatic';
  mountFace: Face;
  /**
   * `velocity` (wheel): spins at a target speed; a velocity joint part attaches only through its mount face.
   * `position` (rotator, M6): holds a target angle, gains set by its behavior each tick.
   */
  motor: 'velocity' | 'position';
  /** Torque cap in N m. The motor is force based, so heavy robots need stronger motors. 0 for a prismatic joint. */
  maxTorque: number;
  /** Batch: force cap in N of a prismatic joint's motor. Absent on revolute joints. */
  maxForce?: number;
  /** Velocity gain: torque per rad/s of error, before the cap. Velocity motors only (0 for position motors). */
  motorFactor: number;
}

/** Default is a box filling the footprint. */
export interface ColliderSpec {
  shape: 'box' | 'ball';
  radius?: number;
  friction?: number;
}

/**
 * M15: what a part sounds like. Read only by the app (like `sprite`); the sim carries it untouched and never hashes it.
 * The names are voices in the app's sound table.
 */
export interface SoundSpec {
  /** The looping voice the part makes while it works (`propeller`, `thruster`, `wheel`, `laser`, `charge.heavy`). */
  run?: string;
  /** What it sounds like struck or broken (`metal` when absent, `armor`, `soft`). */
  hit?: string;
  /** What it sounds like firing, for a gun that fires rarely enough to log each shot (`cannon`, `lance`). */
  fire?: string;
}

export interface SpriteSpec {
  /** Frame in the parts sheet, drawn at rotation 0 and rotated with the part. */
  frame: string;
  /** For joint parts: drawn on the parent body at the joint, so it does not spin with the part. */
  mountFrame?: string;
  /** Looping animation in the fx sheet (propeller spin). */
  animation?: string;
  /** Overlay animation in the fx sheet shown while the part acts (thruster flame). */
  overlay?: string;
  /** M10: drawn instead of `frame` while the part is armed (a part with `arming`). */
  armedFrame?: string;
  /** M11: drawn instead of `frame` while the part burns (a part with `decoy`). */
  litFrame?: string;
  /**
   * M12: a stretchy cup is drawn cell by cell from these one-cell frames (left side; the right side is them flipped):
   * `floor` under the hollow, `corner` below a wall, `wall`, `mouth` (a wall's top cell), `back` behind the hollow.
   * `frame` stays its palette icon.
   */
  tiles?: { floor: string; corner: string; wall: string; mouth: string; back: string };
}

export interface ResourceSpec {
  kind: string;
  capacity: number;
}

/**
 * A blast (`03`, Explosions): `damage` at the center falling linearly to 0 at `radius` (meters), halved by every part
 * or terrain box in the way; and a push of `push` N s per cell at the center falling to 0 at `pushRadius`, directed
 * away from a point `lift` meters below the center (up and out).
 */
export interface ExplodeSpec {
  radius: number;
  damage: number;
  pushRadius: number;
  push: number;
  lift: number;
  /**
   * Terrain: the blast fills air with this material out to `radius` m instead of carving (a dirt bomb), never over a
   * robot. The cells stay where they are put, as all terrain does.
   */
  fill?: { material: string; radius: number };
}

/**
 * A sensor (M8): it sees robots whose reference point (a live core, else the center of mass) is within `range` meters
 * and inside a `cone` of that many degrees around the part's `acts` face (360: all around), with no terrain between.
 */
export interface SensorSpec {
  cone: number;
  range: number;
}

/**
 * Batch: how a part takes a crash (a hard hit, see `world/crash.ts`). A felt speed past `safe` (default 12 m/s, a body
 * stopped dead against the ground feels the speed it hit at) costs health * ((felt - safe) / range)^2 at the hit, `range`
 * default 8 m/s, falling off with distance. A tougher part (a frame) raises `safe`; a harder one (`hardness`) takes less
 * of a hit it shares with what it touched. Give at least one; the others keep their defaults.
 */
export interface CrashSpec {
  safe?: number;
  range?: number;
  /**
   * How hard the part is to crush (default 1; frame 2, heavy armor 6; from 0.001 to 1000). Two touching parts share the
   * energy their contact takes out of a hit, each `other / (own + other)` of it, so the softer one takes more, and only
   * the part that touched counts, not what backs it. Terrain is infinitely hard.
   */
  hardness?: number;
}

/** A part that breaks when a hit stops its body by more than `speed` m/s within one step (a warhead's fuze). */
export interface ImpactSpec {
  speed: number;
}

/**
 * How a part joins auto controls (`11`): `axis` parts get `keys[0]` at the channel max and `keys[1]` at its min on
 * `channel` (wheels: D and A, whatever their rotation; gyro: E and Q); `push` parts get the key for the direction they
 * push after rotation (up W, down S, right D, left A).
 */
export interface AutoControlSpec {
  channel: string;
  kind: 'axis' | 'push';
  /** Axis keys, positive then negative. Default D, A. */
  keys?: [string, string];
  /** How the builder describes the two axis directions. Default forward, reverse. */
  labels?: [string, string];
}

/**
 * A radio (Batch): while switched on and powered it shares what its robot's own sensors see with every other robot of
 * its team that has a working radio within `range` meters (of both radios' ranges). Shared contacts join `contacts`
 * with `by` listing "radio"; no relaying, and `scan(id)` still needs the robot's own sensors.
 */
export interface RadioSpec {
  range: number;
}

/**
 * A decoy (M11, a flare): once its `ignite` input goes above 0.5 it burns for `burn` seconds, then is gone. While it
 * burns, every sensor that sees it takes it for the robot it was part of when it was lit (`03`, `04`: contacts).
 */
export interface DecoySpec {
  burn: number;
}

/**
 * A jammer pod (Batch): once its `ignite` input goes above 0.5 it jams for `seconds`, then is gone (quietly, like a
 * flare burning out). While it jams, a bubble of `radius` meters around it blinds sensors both ways: a sensor inside
 * sees nothing, and a sensor outside sees no robot whose reference point is inside. Gun sights are not sensors.
 * Titans (Logan): up close it does nothing. A sensor within `near` meters of what it looks at sees it through the
 * bubble, whichever of the two is inside (absent: never).
 */
export interface JammerSpec {
  radius: number;
  seconds: number;
  near?: number;
}

/**
 * A gun (M13): while its `fire` input is above 0.5 it fires `rate` shells a second out of its `acts` face at `speed`
 * m/s (plus its own motion), each pushing it back `recoil` N s. A shell falls under gravity, takes `damage` off the
 * first part it hits (anyone's) and pushes it `recoil` N s, stops on terrain, and is gone after `life` seconds. Its
 * sight looks `range` meters straight out of the barrel (the barrel's line, not a shell's: see `spread`): what it would hit first (the `sight`, `sightSide`, `sightId`
 * outputs), and `aim`, the barrel's world angle.
 */
export interface GunSpec {
  speed: number;
  damage: number;
  rate: number;
  life: number;
  recoil: number;
  range: number;
  /**
   * Degrees: each shell leaves up to this far off the barrel's line (center weighted, the same every replay: worked
   * out from the world's seed, the tick, and the gun, not drawn from a random stream). 0 when absent.
   */
  spread: number;
  /** Joules each shot takes from its chunk's pool; a shot the pool cannot pay is not fired. 0 when absent (shells are free). */
  energy?: number;
  /** How much gravity pulls its shells, 0 to 1 (0: they fly straight, a bolt of energy). 1 when absent. */
  gravity?: number;
}

/**
 * An ion shell's burst (`weapons/ion.ts`): where it lands (a part, or the ground), every electric part (`PartDef.electric`)
 * of any robot whose cells reach within `radius` meters goes dead for `seconds`: it makes, holds, gives and uses no
 * energy, and a dead core's scripts sit out and its robot's controls go to rest. Nothing is hurt. A new hit sets the
 * time again (no immunity). With the gun's `surge` input above 0.5 the shot is a surge instead: the same parts are held
 * at full (every input at its max) for `seconds`.
 */
export interface IonSpec {
  radius: number;
  seconds: number;
}

/**
 * A laser (M14): while its `fire` input is above 0.5 and its robot has a core in charge, it asks its chunk's pool for
 * its `powerDraw` and burns a beam straight out of its `acts` face, `range` meters long: the first part on the line
 * (anyone's) loses `dps` health a second, times the share of energy granted (a brownout weakens it) and halved by every
 * smoke cloud the beam crosses, times the part's `beamDamage` (not `shellDamage`). Terrain stops it; no push. Its sight
 * outputs are a gun's (`GUN_OUTPUTS`), looking `range` meters.
 */
export interface LaserSpec {
  dps: number;
  range: number;
}

/**
 * Heat (world rule, off by default): a part that warms as it works. `hold` is the joules it holds when full; heat is
 * read as a share of that (0 cold, 1 full). It warms by `make` watts at full output (a laser's beam) or `shot` joules a
 * shot (a gun), and sheds `shed` watts itself when full (less as it cools). Past half full it works slower, down to
 * nothing at full: a laser's beam weakens, a gun fires slower (`heatScale`). Radiators on its robot shed more.
 */
export interface HeatSpec {
  hold: number;
  make: number;
  shot: number;
  shed: number;
}

/**
 * Heat: the part is a radiator. While its `acts` face is open (no part of its robot in the cell in front of it), it
 * sheds `shed` watts at full heat from the hot parts of its robot, shared by how hot each is. No pipes, no range.
 */
export interface RadiatorSpec {
  shed: number;
}

/**
 * A charged gun (M15: the cannon and the lance). While `fire` is held it charges for `charge` seconds, drawing the
 * part's `powerDraw`; let go early and it drains back at the same rate, giving the energy back. Full, letting go fires
 * a bolt out of its `acts` face at `speed` m/s (plus its own motion) that falls under gravity and flies `life` seconds;
 * held full past `hold` seconds it backfires instead (pushed back `backfire` N s, nothing fired). After either it is
 * dead for `dead` seconds. The bolt carries `damage`: each part it meets loses what health it has, up to what the bolt
 * has left, with no `shellDamage` (nothing softens it), and the bolt carries on with the rest. `width` meters across
 * (0: a line), it takes every part its width touches. Firing pushes the part back `recoil` N s; the parts hit share the
 * same push. Its sight outputs are a gun's (`GUN_OUTPUTS`), looking `range` meters, plus `charged` (0 to 1).
 */
export interface CannonSpec {
  charge: number;
  hold: number;
  dead: number;
  damage: number;
  speed: number;
  width: number;
  life: number;
  range: number;
  recoil: number;
  backfire: number;
}

/**
 * A solar panel (Batch): while its `acts` face points up it adds `power` J/s to its chunk's energy pool, scaled by the
 * cosine of the angle between that face and straight up (0 when it points level or down). It fills the chunk's energy
 * containers up to capacity; a panel with nothing to fill makes nothing.
 */
export interface SolarSpec {
  power: number;
}

/**
 * A reactor: each tick it adds `power` J/s to its chunk's energy pool, filling the containers up to capacity, core or
 * no core; with nothing to fill it makes nothing. Past that it makes what the pool cannot pay, up to `cap` times its
 * rating: overdrive. Its `push` input sets that by hand and holds until changed: 0 is automatic (the default), a value
 * from 1 to `cap` runs it at that many times its rating even with charge left, and one under 1 keeps it to its rating.
 * Over its rating `heat` climbs toward the square of how far it is from rating to `cap`, with time constant `tau`
 * seconds, and each tick over rating costs its chunk `burn * heat` health a second: parts with `fuse`, then whatever
 * draws the most (`05`). Needs a `push` input up to `cap`, and `heat` and `load` outputs.
 *
 * `blast` is what heat adds to the blast when it is destroyed: at heat 1 every number here on top of its
 * `onDestroyed.explode`, at heat 0.5 half of them, cold nothing (`hotBlast`).
 */
export interface ReactorSpec {
  power: number;
  cap: number;
  tau: number;
  burn: number;
  blast?: ExplodeSpec;
}

/**
 * A distance charge (Batch): once armed it goes off (its `onDestroyed.explode` blast, then it is gone) when any part of
 * a robot of another team comes within `radius` meters of it, or on a `detonate` pulse. Destroyed any other way (shot,
 * caught in a blast) it breaks without a blast. Needs `arming`, `onDestroyed.explode`, and a `detonate` input.
 * With `crash`, an armed charge also goes off when its body takes a hit over `crash` m/s (Logan: a tech missile that
 * rammed its target broke its charge as a dud, "they just bonk"); a shell never knocks a body that hard.
 */
export interface ChargeSpec {
  radius: number;
  crash?: number;
}

/**
 * A smoke pod (Batch): once its `on` input goes above 0.5 it releases a cloud of `radius` meters at its position and
 * is used up. The cloud stays put (sinking slowly) for `seconds` and blocks sensors' line of sight like terrain.
 */
export interface SmokeSpec {
  radius: number;
  seconds: number;
}

/**
 * Air (`world/canopy.ts`): a parachute or a balloon, a few linked points on lines tied to the part's cell. The part is
 * the pack and the tie: shoot it off and the canopy is loose. `nodes` points across the canopy (1: a round bag), each
 * on a line `line` meters long, spread `width` meters edge to edge once filled, `mass` kg in all, `health` each panel
 * (or the bag). It drags `0.5 * 1.2 * cd * area` times the square of its speed through the air, in proportion to how
 * full it is; a bag of `volume` cubic meters of gas `gas` kg per cubic meter floats on air that thins with height.
 * `packed`: it waits in the part until `open` goes above 0.5, streams out at `eject` m/s, and fills after `fill` meters
 * of air through it. `cut` above 0.5 lets it go.
 */
export interface CanopySpec {
  nodes: number;
  line: number;
  width: number;
  mass: number;
  health: number;
  area: number;
  cd: number;
  volume: number;
  gas: number;
  packed: boolean;
  eject: number;
  fill: number;
}

/**
 * A grapple: a rope with a sticky end. While `fire` is above 0.5 and no rope is out, the end flies out of the `acts` face
 * at `speed` m/s (plus the grapple's own speed), falls as anything thrown does, and pays out rope behind it up to
 * `maxLength` meters. It sticks to the first thing it touches that is not its own robot (a part, debris, the ground):
 * the rope is then tied there, as long as it is (`minLength` at least). A tied rope pulls when its ends are farther apart
 * than its length, with at most `strength` N; past `snap` meters of stretch it snaps. The rope has `rope` health: shells,
 * beams and blasts that cross it burn it, and at 0 it is cut. `reel` (-1 to 1, positive pulls in) changes a tied rope's
 * length at up to `reelSpeed` m/s; `release` above 0.5 lets go. A rope let go, cut, snapped, or thrown at nothing comes
 * home at `reelSpeed` times 6 before the next throw.
 */
export interface GrappleSpec {
  speed: number;
  reelSpeed: number;
  strength: number;
  rope: number;
  snap: number;
  minLength: number;
  maxLength: number;
}

/**
 * A fabricator (M12): it builds copies of a blueprint (the part's `makes`) inside its hollow, out of its robot's
 * energy: `joulesPerKg` of the copy's mass plus what its containers hold, over `secondsPerKg` of its mass. Its grips
 * hold the finished copy until its `release` input lets it go, pushed out along `acts` with `separation` N s.
 * `clearAfter` (seconds, optional): a copy with a live core still in the hollow that long after it was let go is given
 * up on, and from then on the bay pushes it out like a piece with no core. Without it such a copy blocks the bay.
 */
export interface FabricateSpec {
  joulesPerKg: number;
  secondsPerKg: number;
  separation: number;
  clearAfter?: number;
}

/**
 * M12 (Logan: a bay's size is set where it is placed): the part stretches. `cup` is a U open on its `acts` face (N at
 * rotation 0): a floor one cell thick, walls one cell thick, a hollow `size` wide and tall, the floor cells under the
 * hollow and the walls' inner faces are grips. Its footprint in the def is its default size; `min` and `max` bound
 * the hollow; its mass is `massPerCell` times its cells.
 */
export interface StretchSpec {
  shape: 'cup';
  min: [number, number];
  max: [number, number];
  massPerCell: number;
}

/**
 * Limping (world rule `limp`): a part with this block works worse as it is hurt. Its output factor is
 * `k = floor + (1 - floor) * min(1, health / (start * maxHealth))`, so at full health it is 1 and at 0 health `floor`.
 * Its behavior multiplies what it does (push, torque, speed, damage, range, power) by `k`; it still asks for the same
 * energy. Below `sputter` of its max health a thruster cuts out now and then for a few ticks. A gun's shells spread
 * toward `spreadAt0` degrees as it is hurt. A container with `leak` loses that share of its capacity a second at 0
 * health, scaled by how hurt it is. Parts without it are unchanged.
 */
export interface LimpSpec {
  floor: number;
  /** Share of max health where the limp starts (1: from the first point of damage). Default 1. */
  start?: number;
  /** Share of max health under which the part sputters (cuts out for 2 to 6 ticks now and then). Absent: never. */
  sputter?: number;
  /** A gun: spread in degrees at 0 health. Absent: the gun's own spread. */
  spreadAt0?: number;
  /** A container: share of its capacity it leaks per second at 0 health (scaled by damage). Absent: none. */
  leak?: number;
}

export interface PartDef {
  id: string;
  name: string;
  /**
   * M16: the drawer section the builder lists the part under (see `PART_CATEGORIES`). Read only by the builder, like
   * `sprite`; the sim never looks at it. Absent or unknown: "Other" (`categoryOf`).
   */
  category?: string;
  /** M16: one line in plain words about what the part does, for the builder's hover card and inspector. */
  about?: string;
  footprint: FootprintCell[];
  mass: number;
  health: number;
  symmetry: 1 | 2 | 4;
  inputs: ChannelDef[];
  outputs: ChannelDef[];
  powerDraw: number;
  /** `core`: a control brain. Bindings and scripts attach to cores, and the primary core roots a robot. */
  role?: 'core';
  behavior?: string;
  behaviorConfig?: Record<string, number>;
  /** The direction the part acts (thrust, lift) at rotation 0, as a face. Rotates with the part. */
  acts?: Face;
  autoControl?: AutoControlSpec;
  joint?: JointSpec;
  collider?: ColliderSpec;
  resource?: ResourceSpec;
  onDestroyed?: { explode?: ExplodeSpec };
  impact?: ImpactSpec;
  /** Batch: crash damage for every part (default `safe` 12 m/s); a def can be tougher or softer. */
  crash?: CrashSpec;
  /**
   * Share of a shell's damage the part takes (Logan, after Gate 12: a gun should not cut through a metal frame fast;
   * blasts are unchanged). 1 when absent. Frames are 0.25.
   */
  shellDamage?: number;
  /**
   * Stress: what a face to this part holds, N, under the `structure` world rule, at full health (less as it is
   * damaged). A face holds the smaller of its two parts' values. Absent: 500 N per point of health
   * (`structure/structure.ts`). Unread when the rule is off.
   */
  bond?: number;
  /**
   * Share of a laser beam's damage the part takes (Logan, 2026-10-24: lasers burnt through titans' armor in full, so
   * two laser titans tunnelled to cores and armor stopped mattering). 1 when absent. Armor plates are 0.25.
   */
  beamDamage?: number;
  /**
   * Ion (`weapons/ion.ts`): whether an ion burst cuts this part's power. When absent it is worked out from the def:
   * a part that draws power, holds energy, makes it (a reactor, a solar panel), or fires (a gun) is electric.
   */
  electric?: boolean;
  /**
   * Ion, Faraday rule (an experiment, off unless the world turns it on): the part shields what is behind it from an ion
   * burst, as seen from where the burst landed. Armor plates.
   */
  ionShield?: boolean;
  /** An ion gun (needs a `gun` block): its shells do no damage but cut power where they land (`IonSpec`, `weapons/ion.ts`). */
  ion?: IonSpec;
  /**
   * M10: the part is safe until armed. It needs an `arm` input (above 0.5 arms it for good) and an `armed` output.
   * Unarmed, `onDestroyed.explode` and `impact` do not apply, and its behavior may ignore its triggers (a warhead's
   * `detonate`). A blueprint can start it armed (`armed: true`).
   */
  arming?: boolean;
  sensor?: SensorSpec;
  /** Batch: the part is a radio (team contact sharing). It uses the sensor behavior and needs an `on` input. */
  radio?: RadioSpec;
  /** M11: the part is a decoy (a flare). It needs an `ignite` input and a `burning` output. */
  decoy?: DecoySpec;
  /** Batch: the part is a jammer pod. It needs an `ignite` input and a `jamming` output. */
  jammer?: JammerSpec;
  /** M13: the part is a gun. It needs `acts`, a `fire` input, and `sight`, `sightSide`, `sightId`, and `aim` outputs. */
  gun?: GunSpec;
  /** M14: the part is a laser. It needs `acts`, the `laser` behavior, a `fire` input, and the gun's sight outputs. */
  laser?: LaserSpec;
  /** Heat: the part warms as it works and slows when hot (`HeatSpec`). */
  heat?: HeatSpec;
  /** Heat: the part is a radiator. It needs `acts` (its open side). */
  radiator?: RadiatorSpec;
  /** M15: the part is a charged gun. It needs `acts`, the `cannon` behavior, a `fire` input, the gun's sight outputs, and `charged`. */
  cannon?: CannonSpec;
  /**
   * Terrain: the part is a drill. It needs `acts`, the `drill` behavior and an `on` input. While on it grinds the
   * terrain cells within `reach` m of its tip's face (`width` m across) at `terrainDps` (times each material's `drill`),
   * and the nearest part of another robot in front of its tip through in `partSeconds` at full power, whatever the
   * part (armor included): it takes the part's full health over that time.
   */
  drill?: { terrainDps: number; partSeconds: number; reach: number; width: number };
  /** Batch: the part is a solar panel. It needs `acts`. */
  solar?: SolarSpec;
  /** The part is a reactor. It needs a `push` input and `heat` and `load` outputs. */
  reactor?: ReactorSpec;
  /** What a reactor's heat goes to first (batteries): it burns out, holding no charge, and stays on as structure. Heat takes no health off it. */
  fuse?: boolean;
  /** Batch: the part is a distance charge. */
  charge?: ChargeSpec;
  /** Batch: the part is a smoke pod. It needs an `on` input. */
  smoke?: SmokeSpec;
  /** Batch: the part is a grapple. It needs `acts`, `fire`, `reel`, and `release` inputs, and `hooked` and `length` outputs. */
  grapple?: GrappleSpec;
  /** Air: the part holds a parachute or a balloon on lines (`world/canopy.ts`). It needs a `cut` input, and an `open` one when packed. */
  canopy?: CanopySpec;
  /** M12: the part's size is set per placement (`size` on the placed part). */
  stretch?: StretchSpec;
  /** M12: the part builds things (a fabricator bay). It needs grips, `acts`, a `release` input, and `ready`, `progress`, and `built` outputs. */
  fabricate?: FabricateSpec;
  /**
   * Batch: seconds a fabricator spends building one of this part (advanced parts are slow, basic ones quick). A part
   * without it takes the bay's `secondsPerKg` times its mass. A recipe's build time is the sum over its parts.
   */
  build?: number;
  /** What the part is worth to repair (`repair/numbers.ts`). Without it, its mass in kg. */
  juice?: number;
  /**
   * The channels (its inputs and outputs, by name) that say the part is in use (Logan, 2026-11-22): on a tick any of
   * them is not 0, the part is busy, and it cannot be healed until 1 s after its last busy tick (`repair/repair.ts`,
   * `BUSY_SECONDS`), so a gun cannot be kept whole while it fires. A part without it (armor, a frame, the core) can be
   * healed at any time.
   */
  busy?: string[];
  /** Limping (world rule `limp`): how the part works worse as it is hurt. */
  limp?: LimpSpec;
  sprite: SpriteSpec;
  /** M15: the part's sounds, for the app. */
  sound?: SoundSpec;
  defaultTags?: string[];
}
