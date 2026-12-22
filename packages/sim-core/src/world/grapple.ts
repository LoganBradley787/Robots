import type { BodyId, PhysicsWorld, RopeId, TerrainBox } from '../physics/PhysicsWorld';
import type { StateHasher } from '../replay/StateHasher';
import type { GrappleSpec } from '../parts/types';
import { faceDir, rotateFace } from '../parts/faces';
import { partLists } from './partLists';
import type { PartInstance, Robot } from './Robot';
import type { WorldEvent } from './World';
import { cos, sin } from '../math/fdlibm';

/**
 * Grapples: a rope with a sticky end. `fire` throws the end out of the grapple's barrel. It flies and falls like
 * anything thrown, paying out rope behind it, and sticks to the first thing it touches that is not its own robot: a
 * part, debris, the ground. Then the rope is tied, as long as it was when it stuck.
 *
 * A tied rope pulls its two ends together once they are farther apart than its length: a capped spring
 * (`PhysicsWorld.createRope`, made again whenever either end's robot is rebuilt, since a rebuild replaces every body).
 * The cap is the rope's `strength`: something that pulls harder stretches it, and past `snap` meters of stretch it
 * snaps. The rope you see is a chain of points that sags under gravity and lies on terrain (`Line.px`); it carries no
 * load, but it is where the rope is: shells, beams and blasts that cross it burn its `rope` health, and at 0 it is cut
 * there. A rope that is let go, cut, snapped, loses its far end, or flies `FLY_SECONDS` without touching anything comes
 * home (its end is pulled back to the barrel, touching nothing) before the grapple can throw again.
 *
 * Nothing here runs, makes a body or adds to the hash in a world where no rope is out.
 */

/**
 * The far end of a tied rope: one of a robot's parts (survives its robot being rebuilt), a cell of a terrain grid (holds
 * until that very cell is dug, whatever happens to the cells around it), or a body that is nobody's.
 */
type Target = { part: PartInstance } | { cell: number } | { body: BodyId };

/** Points in every drawn rope, ends included. */
export const ROPE_POINTS = 14;
/** Constraint passes over the drawn rope each tick. */
const PASSES = 6;
/** Of a drawn rope point's speed, what it keeps each tick (air drag on the rope). */
const KEEP = 0.985;
/** Meters a shot, beam or blast must pass within to touch the rope. */
const THICK = 0.15;
/** Seconds a thrown end may fly without touching anything before the rope comes home. */
const FLY_SECONDS = 4;
/** A rope comes home at this many times its grapple's `reelSpeed`. */
const HOME = 6;
/** Rope paid out while the end flies, for the length it has gone: a little slack, so it sags behind the end. */
const PAY_SLACK = 1.04;
/** Meters a reeling rope may be shorter than the distance it holds: past this the winch waits for the pull to catch up. */
const MAX_STRETCH = 0.25;

export type LineMode = 'fly' | 'tied' | 'home';

export interface Line {
  grapple: PartInstance;
  /** The robot the grapple was on last time anyone looked, for events. */
  robot: number;
  mode: LineMode;
  /** The tied end (`tied`): what it is stuck to and where, in that body's frame (from the part's cell center for a part). */
  target?: Target;
  ox: number;
  oy: number;
  /** The free end (`fly`, `home`): where it is and how fast it goes. */
  ex: number;
  ey: number;
  evx: number;
  evy: number;
  /** Meters of rope out: while tied, the farthest apart its ends can get before it pulls. */
  length: number;
  /** The rope's own health: shots, beams and blasts that cross it take it, and at 0 the rope is cut. */
  health: number;
  /** Ticks since it was thrown. */
  age: number;
  /** The drawn rope's points, now and a tick ago, from the grapple (index 0) to the end. */
  px: number[];
  py: number[];
  qx: number[];
  qy: number[];
  /** Pull (N) and stretch (m) in the last step while tied. Not hashed: read from the physics each tick. */
  pull: number;
  /** The Rapier rope and what it was made from. Derived, not hashed. */
  joint?: { id: RopeId; a: BodyId; b: BodyId; ax: number; ay: number; bx: number; by: number; length: number; max: number };
}

/** Something this tick that can burn a rope: a shell's path or a laser beam, from (x1, y1) to (x2, y2). */
export interface RopeHazard {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  damage: number;
}

/** What the grapple logic needs of the world. */
export interface GrappleHost {
  physics: PhysicsWorld;
  dt: number;
  gravityY: number;
  tick: number;
  readonly robots: readonly Robot[];
  readonly events: WorldEvent[];
  /** Whether a core is in charge of the robot (a wreck throws nothing). */
  controlled(robot: Robot): boolean;
  /** A part's input this tick. */
  input(robot: Robot, part: PartInstance, name: string): number;
  /** Where the part's barrel ends and which way it points (a unit vector). */
  muzzle(robot: Robot, part: PartInstance): { x: number; y: number; dx: number; dy: number; vx: number; vy: number } | undefined;
  /** Shell paths and beams of this tick (only gathered while a rope is out). */
  hazards(): readonly RopeHazard[];
  /** The world's terrain grid, when it has one (`terrain/Terrain.ts`). Absent: every ground is a plain body. */
  readonly terrain?: RopeGround;
}

/**
 * A terrain grid as a rope end sees it. Its chunks are fixed bodies at the grid's origin that are made again whenever a
 * cell in them changes, so a rope stuck in dirt holds the cell, not the body: it lets go only when that cell is dug.
 */
export interface RopeGround {
  /** Whether the body is one of the grid's chunks. */
  isChunk(body: BodyId): boolean;
  /** The solid cell an end touching the grid at (`x`, `y`), moving along (`dx`, `dy`), is stuck in, if any. */
  cellAt(x: number, y: number, dx: number, dy: number): number | undefined;
  /** Whether the cell still stands. */
  solid(cell: number): boolean;
  /** The chunk body that holds the cell now (it changes when the chunk is meshed again). */
  bodyOf(cell: number): BodyId | undefined;
}

/** Which robot a part is on (`Grapples.owners`). */
interface Owners {
  get(part: PartInstance): Robot | undefined;
  has(part: PartInstance): boolean;
}

/** The end of a rope in world terms: which body, the anchor in its frame, and where that is. */
interface End {
  body: BodyId;
  lx: number;
  ly: number;
  x: number;
  y: number;
}

/** The drawn rope as the app gets it. */
export interface RopeView {
  /** The grapple's robot and part. */
  robot: number;
  part: string;
  /** Meters of rope out. */
  length: number;
  /** Pull in the last step, N. */
  pull: number;
  /** Points from the grapple to the end, x and y in turn. */
  pts: number[];
  /** The same points a tick ago, for drawing between ticks. */
  prev: number[];
  mode: LineMode;
  /** Pull over strength, 0 to 1. */
  strain: number;
  /** Rope health over full, 0 to 1. */
  health: number;
}

export class Grapples {
  readonly lines: Line[] = [];

  /** Whether any rope is out: while none is, nothing here runs, and the world gathers no hazards. */
  get active(): boolean {
    return this.lines.length > 0;
  }

  /**
   * Every live part's robot, looked up as asked: the robot whose parts hold that very part (a part is in one robot's
   * at most), remembered for the rest of the call. A map of every part of every robot cost a titan fight about a
   * millisecond a tick, three times over, for the few parts that hold ropes.
   */
  private owners(host: GrappleHost): Owners {
    const found = new Map<PartInstance, Robot | undefined>();
    const get = (part: PartInstance): Robot | undefined => {
      if (found.has(part)) return found.get(part);
      let owner: Robot | undefined;
      for (const robot of host.robots) {
        if (robot.parts.get(part.id) !== part) continue;
        owner = robot;
        break;
      }
      found.set(part, owner);
      return owner;
    };
    return { get, has: (part) => get(part) !== undefined };
  }

  /** The grapple end of a rope: the muzzle of its part, or undefined when the part or its body is gone. */
  private near(host: GrappleHost, owner: Owners, line: Line): End | undefined {
    const robot = owner.get(line.grapple);
    const group = robot?.groups[line.grapple.group];
    const acts = line.grapple.def.acts;
    if (!robot || !group || acts === undefined) return undefined;
    const f = faceDir(rotateFace(acts, line.grapple.rot));
    return this.end(host, group.bodyId, line.grapple.localX + 0.5 * f.x, line.grapple.localY + 0.5 * f.y);
  }

  /** The tied end, or undefined when it is not tied or what it was tied to is gone. */
  private far(host: GrappleHost, owner: Owners, line: Line): End | undefined {
    const t = line.target;
    if (!t) return undefined;
    if ('body' in t) return host.physics.hasBody(t.body) ? this.end(host, t.body, line.ox, line.oy) : undefined;
    if ('cell' in t) {
      const body = host.terrain?.solid(t.cell) ? host.terrain.bodyOf(t.cell) : undefined;
      return body === undefined ? undefined : this.end(host, body, line.ox, line.oy);
    }
    const robot = owner.get(t.part);
    const group = robot?.groups[t.part.group];
    if (!robot || !group) return undefined;
    return this.end(host, group.bodyId, t.part.localX + line.ox, t.part.localY + line.oy);
  }

  private end(host: GrappleHost, body: BodyId, lx: number, ly: number): End {
    const s = host.physics.state(body);
    const c = cos(s.angle);
    const n = sin(s.angle);
    return { body, lx, ly, x: s.x + c * lx - n * ly, y: s.y + n * lx + c * ly };
  }

  /** The rope stops holding: its end comes free where it is now (`x`, `y`) and is pulled home. */
  private goHome(host: GrappleHost, line: Line, x: number, y: number, why?: 'released' | 'lost' | 'cut' | 'snapped'): void {
    if (line.mode === 'tied' && why) host.events.push({ tick: host.tick, robot: line.robot, kind: 'unhooked', part: line.grapple.id, why });
    if (line.joint) host.physics.removeRope(line.joint.id);
    line.joint = undefined;
    line.mode = 'home';
    line.target = undefined;
    line.ox = 0;
    line.oy = 0;
    line.ex = x;
    line.ey = y;
    line.evx = 0;
    line.evy = 0;
    line.pull = 0;
  }

  private remove(host: GrappleHost, line: Line): void {
    if (line.joint) host.physics.removeRope(line.joint.id);
    const i = this.lines.indexOf(line);
    if (i >= 0) this.lines.splice(i, 1);
  }

  /**
   * Drops every rope whose grapple is gone or destroyed (it goes with its grapple), and sends home every tied rope
   * whose far end is gone or destroyed. Notes each grapple's robot.
   */
  private prune(host: GrappleHost, owner: Owners): void {
    for (const line of [...this.lines]) {
      const robot = owner.get(line.grapple);
      if (!robot || line.grapple.health <= 0) {
        if (line.mode === 'tied') host.events.push({ tick: host.tick, robot: line.robot, kind: 'unhooked', part: line.grapple.id, why: 'lost' });
        this.remove(host, line);
        continue;
      }
      line.robot = robot.id;
      if (line.mode !== 'tied' || !line.target) continue;
      const t = line.target;
      const gone = 'part' in t ? !owner.has(t.part) || t.part.health <= 0 : 'cell' in t ? !host.terrain?.solid(t.cell) : !host.physics.hasBody(t.body);
      if (!gone) continue;
      const last = ROPE_POINTS - 1;
      this.goHome(host, line, line.px[last] as number, line.py[last] as number, 'lost');
    }
  }

  /**
   * Just before the physics step: every tied rope has a joint between the bodies that hold its ends right now. A rope
   * whose robot was rebuilt since (its old bodies are gone, and its joint with them) gets a new one; one whose length
   * was changed by reeling gets a joint of that length.
   */
  sync(host: GrappleHost): void {
    if (this.lines.length === 0) return;
    const owner = this.owners(host);
    this.prune(host, owner);
    for (const line of this.lines) {
      if (line.mode !== 'tied') continue;
      const a = this.near(host, owner, line);
      const b = this.far(host, owner, line);
      const spec = line.grapple.def.grapple;
      if (!a || !b || !spec) continue;
      const j = line.joint;
      if (a.body === b.body) {
        // Both ends on one body (a piece broke off with the rope's far end): nothing to hold.
        if (j) host.physics.removeRope(j.id);
        line.joint = undefined;
        continue;
      }
      if (j && host.physics.ropeAlive(j.id) && j.a === a.body && j.b === b.body && j.ax === a.lx && j.ay === a.ly && j.bx === b.lx && j.by === b.ly && j.length === line.length && j.max === spec.strength) continue;
      if (j) host.physics.removeRope(j.id);
      const id = host.physics.createRope(a.body, b.body, { x: a.lx, y: a.ly }, { x: b.lx, y: b.ly }, line.length, spec.strength);
      line.joint = { id, a: a.body, b: b.body, ax: a.lx, ay: a.ly, bx: b.lx, by: b.ly, length: line.length, max: spec.strength };
    }
  }

  /**
   * Right after the physics step and the weapons (the query index is fresh, and this tick's shells and beams are
   * known): tied ropes read their load and snap when stretched past `snap`; each grapple reads its inputs; ends fly,
   * stick or come home; the drawn ropes move; and shells and beams that crossed a rope burn it.
   *
   * Inputs: `release` above 0.5 lets go (a flying end comes home too). `fire` above 0.5 throws when no rope is out.
   * `reel` (positive pulls in) shortens a tied rope at up to `reelSpeed` m/s, first taking up any slack; negative pays it
   * out. `release` and `fire` on one tick release.
   */
  run(host: GrappleHost): void {
    let grapples: { robot: Robot; part: PartInstance }[] | undefined;
    for (const robot of host.robots) for (const part of partLists(robot).grapples) (grapples ??= []).push({ robot, part });
    if (!grapples && this.lines.length === 0) return;
    const owner = this.owners(host);
    this.prune(host, owner);
    // Load: a tied rope stretched past its snap length breaks.
    for (const line of [...this.lines]) {
      if (line.mode !== 'tied') continue;
      const spec = line.grapple.def.grapple as GrappleSpec;
      const load = line.joint ? host.physics.ropeLoad(line.joint.id) : { pull: 0, stretch: 0 };
      line.pull = load.pull;
      if (load.stretch <= spec.snap) continue;
      const k = (ROPE_POINTS / 2) | 0;
      this.goHome(host, line, line.px[k] as number, line.py[k] as number, 'snapped');
    }
    let bodies: Map<BodyId, Robot> | undefined;
    const bodyOwners = (): Map<BodyId, Robot> => {
      if (bodies) return bodies;
      bodies = new Map();
      for (const robot of host.robots) for (const g of robot.groups) bodies.set(g.bodyId, robot);
      return bodies;
    };
    for (const { robot, part } of grapples ?? []) {
      const spec = part.def.grapple;
      if (!spec) continue;
      const line = this.lines.find((r) => r.grapple === part);
      if (line && host.input(robot, part, 'release') > 0.5) {
        if (line.mode !== 'home') {
          const last = ROPE_POINTS - 1;
          this.goHome(host, line, line.mode === 'fly' ? line.ex : (line.px[last] as number), line.mode === 'fly' ? line.ey : (line.py[last] as number), 'released');
        }
        continue;
      }
      if (!line) {
        if (host.input(robot, part, 'fire') > 0.5 && part.health > 0 && host.controlled(robot)) this.throw(host, robot, part, spec);
      } else if (line.mode === 'tied') this.reel(host, owner, line, host.input(robot, part, 'reel'));
    }
    if (this.lines.length === 0) return;
    for (const line of [...this.lines]) {
      const spec = line.grapple.def.grapple as GrappleSpec;
      const a = this.near(host, owner, line);
      if (!a) continue;
      line.age++;
      if (line.mode === 'fly') this.fly(host, owner, line, spec, a, bodyOwners);
      if (line.mode === 'home') {
        const dx = a.x - line.ex;
        const dy = a.y - line.ey;
        const d = Math.sqrt(dx * dx + dy * dy);
        const step = spec.reelSpeed * HOME * host.dt;
        if (d <= step) {
          this.remove(host, line);
          continue;
        }
        line.ex += (dx / d) * step;
        line.ey += (dy / d) * step;
        line.length = Math.max(0, Math.min(line.length, d - step));
      }
      let bx: number;
      let by: number;
      if (line.mode === 'tied') {
        const b = this.far(host, owner, line);
        if (!b) continue;
        bx = b.x;
        by = b.y;
      } else {
        bx = line.ex;
        by = line.ey;
      }
      this.drape(host, line, a.x, a.y, bx, by);
    }
    const hazards = host.hazards();
    if (hazards.length > 0) for (const line of [...this.lines]) this.burnAll(host, line, hazards);
  }

  /** Throws the sticky end out of the barrel at `speed`, plus the grapple's own speed. */
  private throw(host: GrappleHost, robot: Robot, part: PartInstance, spec: GrappleSpec): void {
    const m = host.muzzle(robot, part);
    if (!m) return;
    const px = new Array<number>(ROPE_POINTS).fill(m.x);
    const py = new Array<number>(ROPE_POINTS).fill(m.y);
    this.lines.push({
      grapple: part,
      robot: robot.id,
      mode: 'fly',
      ox: 0,
      oy: 0,
      ex: m.x,
      ey: m.y,
      evx: m.vx + m.dx * spec.speed,
      evy: m.vy + m.dy * spec.speed,
      length: 0,
      health: spec.rope,
      age: 0,
      px,
      py,
      qx: [...px],
      qy: [...py],
      pull: 0,
    });
  }

  /** A flying end moves one tick, falling; it sticks to the first thing on its way that is not its own robot. */
  private fly(host: GrappleHost, owner: Owners, line: Line, spec: GrappleSpec, a: End, bodyOwners: () => Map<BodyId, Robot>): void {
    line.evy += host.gravityY * host.dt;
    let mx = line.evx * host.dt;
    let my = line.evy * host.dt;
    // Out of rope: the end cannot go farther than `maxLength` from the barrel. Its speed away is lost and it hangs on.
    const nx = line.ex + mx - a.x;
    const ny = line.ey + my - a.y;
    const nd = Math.sqrt(nx * nx + ny * ny);
    if (nd > spec.maxLength) {
      const ux = nx / nd;
      const uy = ny / nd;
      const tx = a.x + ux * spec.maxLength;
      const ty = a.y + uy * spec.maxLength;
      mx = tx - line.ex;
      my = ty - line.ey;
      const out = line.evx * ux + line.evy * uy;
      if (out > 0) {
        line.evx -= out * ux;
        line.evy -= out * uy;
      }
    }
    const len = Math.sqrt(mx * mx + my * my);
    if (len > 0) {
      const robot = owner.get(line.grapple);
      const map = bodyOwners();
      const hit = host.physics.castRay(line.ex, line.ey, mx / len, my / len, len, (b) => map.get(b) === robot);
      if (hit) {
        this.stick(host, line, spec, a, line.ex + (mx / len) * hit.distance, line.ey + (my / len) * hit.distance, hit.body, hit.owner, map, mx / len, my / len);
        return;
      }
    }
    line.ex += mx;
    line.ey += my;
    const dx = line.ex - a.x;
    const dy = line.ey - a.y;
    line.length = Math.min(spec.maxLength, Math.max(line.length, Math.sqrt(dx * dx + dy * dy) * PAY_SLACK));
    if (line.age >= FLY_SECONDS / host.dt) this.goHome(host, line, line.ex, line.ey);
  }

  /** The end touched something at (`x`, `y`): the rope is tied there, as long as it has gone. */
  private stick(host: GrappleHost, line: Line, spec: GrappleSpec, a: End, x: number, y: number, body: BodyId, partId: string | undefined, map: Map<BodyId, Robot>, dx0: number, dy0: number): void {
    const hitRobot = map.get(body);
    const hitPart = partId === undefined ? undefined : hitRobot?.parts.get(partId);
    const s = host.physics.state(body);
    const px = x - s.x;
    const py = y - s.y;
    const c = cos(s.angle);
    const n = sin(s.angle);
    // The hit point in the body's frame.
    const lx = c * px + n * py;
    const ly = -n * px + c * py;
    const live = hitPart !== undefined && hitPart.health > 0;
    const dx = x - a.x;
    const dy = y - a.y;
    const length = Math.min(spec.maxLength, Math.max(spec.minLength, Math.sqrt(dx * dx + dy * dy)));
    line.mode = 'tied';
    // Dirt: the end holds the cell it went into (chunk bodies are all at the grid's origin, so the offset stays good).
    const cell = !live && host.terrain?.isChunk(body) ? host.terrain.cellAt(x, y, dx0, dy0) : undefined;
    line.target = live ? { part: hitPart } : cell !== undefined ? { cell } : { body };
    line.ox = live ? lx - hitPart.localX : lx;
    line.oy = live ? ly - hitPart.localY : ly;
    line.ex = x;
    line.ey = y;
    line.evx = 0;
    line.evy = 0;
    line.length = length;
    host.events.push({ tick: host.tick, robot: line.robot, kind: 'hooked', part: line.grapple.id, to: live ? (hitRobot?.id ?? 0) : 0, length });
  }

  private reel(host: GrappleHost, owner: Owners, line: Line, reel: number): void {
    const spec = line.grapple.def.grapple;
    if (!spec || reel === 0) return;
    const step = Math.max(-1, Math.min(1, reel)) * spec.reelSpeed * host.dt;
    let length = line.length - step;
    if (reel > 0) {
      // A winch takes up slack first: the rope pulls the moment it is reeled in. And it never runs ahead of the pull:
      // a rope can close only so fast on something heavy, and a rope reeled tighter than that only stretches.
      const a = this.near(host, owner, line);
      const b = this.far(host, owner, line);
      if (a && b) {
        const d = Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
        length = Math.min(line.length, Math.max(Math.min(line.length, d) - step, d - MAX_STRETCH));
      }
    }
    line.length = Math.min(spec.maxLength, Math.max(spec.minLength, length));
  }

  /**
   * Moves the drawn rope one tick: its ends are pinned to the barrel and the far end, the points between fall and keep
   * most of their speed, then passes pull neighbors no farther apart than the rope allows and push points out of
   * terrain. A rope pulled straight (its ends as far apart as it is long, or farther) lies straight.
   */
  private drape(host: GrappleHost, line: Line, ax: number, ay: number, bx: number, by: number): void {
    const n = ROPE_POINTS;
    const last = n - 1;
    const { px, py, qx, qy } = line;
    const g = host.gravityY * host.dt * host.dt;
    for (let i = 1; i < last; i++) {
      const x = px[i] as number;
      const y = py[i] as number;
      px[i] = x + (x - (qx[i] as number)) * KEEP;
      py[i] = y + (y - (qy[i] as number)) * KEEP + g;
      qx[i] = x;
      qy[i] = y;
    }
    qx[0] = px[0] as number;
    qy[0] = py[0] as number;
    qx[last] = px[last] as number;
    qy[last] = py[last] as number;
    px[0] = ax;
    py[0] = ay;
    px[last] = bx;
    py[last] = by;
    const seg = line.length / last;
    const boxes = this.nearBoxes(host, line);
    for (let pass = 0; pass < PASSES; pass++) {
      for (let i = 0; i < last; i++) {
        const x1 = px[i] as number;
        const y1 = py[i] as number;
        const x2 = px[i + 1] as number;
        const y2 = py[i + 1] as number;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d <= seg || d === 0) continue;
        // A rope only pulls: two points closer than a link are left alone (it folds).
        const fix = (d - seg) / d;
        const pinA = i === 0;
        const pinB = i + 1 === last;
        if (pinA && pinB) continue;
        const wa = pinA ? 0 : pinB ? 1 : 0.5;
        const wb = pinB ? 0 : pinA ? 1 : 0.5;
        px[i] = x1 + dx * fix * wa;
        py[i] = y1 + dy * fix * wa;
        px[i + 1] = x2 - dx * fix * wb;
        py[i + 1] = y2 - dy * fix * wb;
      }
      if (boxes) for (let i = 1; i < last; i++) this.pushOut(line, i, boxes);
    }
  }

  /** Terrain boxes that the rope's points could reach this tick, or undefined for none. */
  private nearBoxes(host: GrappleHost, line: Line): TerrainBox[] | undefined {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < ROPE_POINTS; i++) {
      const x = line.px[i] as number;
      const y = line.py[i] as number;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    // Points can move a link's length in the passes.
    const pad = line.length / (ROPE_POINTS - 1) + 1;
    let out: TerrainBox[] | undefined;
    for (const b of host.physics.terrainBoxes()) {
      const r = b.angle === 0 ? 0 : Math.min(b.hx, b.hy);
      const ex = b.angle === 0 ? b.hx : Math.sqrt(b.hx * b.hx + b.hy * b.hy);
      const ey = b.angle === 0 ? b.hy : ex;
      if (b.x + ex + r < minX - pad || b.x - ex - r > maxX + pad || b.y + ey + r < minY - pad || b.y - ey - r > maxY + pad) continue;
      (out ??= []).push(b);
    }
    return out;
  }

  /** Pushes point `i` out of any terrain box it is in, by the shortest way, and lets it slide no faster there (friction). */
  private pushOut(line: Line, i: number, boxes: TerrainBox[]): void {
    for (const b of boxes) {
      const wx = (line.px[i] as number) - b.x;
      const wy = (line.py[i] as number) - b.y;
      const c = b.angle === 0 ? 1 : cos(b.angle);
      const s = b.angle === 0 ? 0 : sin(b.angle);
      const lx = c * wx + s * wy;
      const ly = -s * wx + c * wy;
      const inX = b.hx - Math.abs(lx);
      const inY = b.hy - Math.abs(ly);
      if (inX <= 0 || inY <= 0) continue;
      let ox = lx;
      let oy = ly;
      if (inX < inY) ox = lx < 0 ? -b.hx : b.hx;
      else oy = ly < 0 ? -b.hy : b.hy;
      line.px[i] = b.x + c * ox - s * oy;
      line.py[i] = b.y + s * ox + c * oy;
      // Lying on the ground: it stops (its point a tick ago is where it is now).
      line.qx[i] = line.px[i] as number;
      line.qy[i] = line.py[i] as number;
    }
  }

  /**
   * Each shell's path or beam this tick that passes within `THICK` of the rope burns it once, where it passes nearest.
   * Only those whose box meets the rope's are looked at closely: a titan fight has hundreds of shells a tick.
   */
  private burnAll(host: GrappleHost, line: Line, hazards: readonly RopeHazard[]): void {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < ROPE_POINTS; i++) {
      const x = line.px[i] as number;
      const y = line.py[i] as number;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    minX -= THICK;
    minY -= THICK;
    maxX += THICK;
    maxY += THICK;
    for (const h of hazards) {
      if (line.mode === 'home') return;
      if (Math.max(h.x1, h.x2) < minX || Math.min(h.x1, h.x2) > maxX || Math.max(h.y1, h.y2) < minY || Math.min(h.y1, h.y2) > maxY) continue;
      let best = THICK * THICK;
      let at = -1;
      for (let i = 0; i < ROPE_POINTS - 1; i++) {
        const d2 = segDist2(h.x1, h.y1, h.x2, h.y2, line.px[i] as number, line.py[i] as number, line.px[i + 1] as number, line.py[i + 1] as number);
        if (d2 > best) continue;
        best = d2;
        at = i;
      }
      if (at < 0) continue;
      // Where it burns: the nearest point of that link to the shot (worked out again, once, for the cut).
      segDist2(h.x1, h.y1, h.x2, h.y2, line.px[at] as number, line.py[at] as number, line.px[at + 1] as number, line.py[at + 1] as number);
      this.hurt(host, line, h.damage, NEAR.x, NEAR.y);
    }
  }

  /** A blast at (`x`, `y`): a rope with a point within `radius` takes `damage`, cut nearest the middle of the blast. */
  blast(host: GrappleHost, x: number, y: number, radius: number, damage: number): void {
    for (const line of [...this.lines]) {
      let best = (radius + THICK) * (radius + THICK);
      let at = -1;
      for (let i = 0; i < ROPE_POINTS; i++) {
        const dx = (line.px[i] as number) - x;
        const dy = (line.py[i] as number) - y;
        const d2 = dx * dx + dy * dy;
        if (d2 > best) continue;
        best = d2;
        at = i;
      }
      if (at >= 0) this.hurt(host, line, damage, line.px[at] as number, line.py[at] as number);
    }
  }

  /** The rope loses `damage` health; at 0 it is cut at (`x`, `y`), and what is left comes home from there. */
  private hurt(host: GrappleHost, line: Line, damage: number, x: number, y: number): void {
    if (line.mode === 'home' || line.health <= 0) return;
    line.health -= damage;
    if (line.health > 0) return;
    line.health = 0;
    host.events.push({ tick: host.tick, robot: line.robot, kind: 'ropeCut', part: line.grapple.id, x, y });
    // The rope past the cut is gone: the points beyond the nearest one gather at the cut.
    let k = 0;
    let bestD = Infinity;
    for (let i = 0; i < ROPE_POINTS; i++) {
      const dx = (line.px[i] as number) - x;
      const dy = (line.py[i] as number) - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        k = i;
      }
    }
    for (let i = k; i < ROPE_POINTS; i++) {
      line.px[i] = x;
      line.py[i] = y;
      line.qx[i] = x;
      line.qy[i] = y;
    }
    this.goHome(host, line, x, y, 'cut');
  }

  /**
   * A grapple's outputs: `hooked` (1 while its rope is tied to something), `length` (meters of rope out, 0 with none),
   * and `ready` (1 when `fire` would throw now: no rope out).
   */
  output(part: PartInstance, name: string): number | undefined {
    const line = this.lines.find((r) => r.grapple === part);
    if (name === 'hooked') return line?.mode === 'tied' ? 1 : 0;
    if (name === 'length') return line?.length ?? 0;
    if (name === 'ready') return line || part.health <= 0 ? 0 : 1;
    return undefined;
  }

  /** Every rope out, for drawing. Read only. */
  views(): RopeView[] {
    const out: RopeView[] = [];
    for (const line of this.lines) {
      const spec = line.grapple.def.grapple;
      const pts: number[] = [];
      const prev: number[] = [];
      for (let i = 0; i < ROPE_POINTS; i++) {
        pts.push(line.px[i] as number, line.py[i] as number);
        prev.push(line.qx[i] as number, line.qy[i] as number);
      }
      out.push({ robot: line.robot, part: line.grapple.id, length: line.length, pull: line.pull, pts, prev, mode: line.mode, strain: spec ? Math.min(1, line.pull / spec.strength) : 0, health: spec ? Math.max(0, line.health / spec.rope) : 1 });
    }
    return out;
  }

  /** Ropes shape the future. Adds nothing when there are none, so worlds without ropes out hash as before. */
  hashInto(h: StateHasher, host: GrappleHost): void {
    if (this.lines.length === 0) return;
    const owner = this.owners(host);
    h.addString('ropes');
    h.addInt(this.lines.length);
    for (const line of this.lines) {
      h.addInt(owner.get(line.grapple)?.id ?? 0);
      h.addString(line.grapple.id);
      h.addString(line.mode);
      const t = line.target;
      if (!t) h.addString('free');
      else if ('part' in t) {
        h.addInt(owner.get(t.part)?.id ?? 0);
        h.addString(t.part.id);
      } else if ('cell' in t) {
        h.addString('cell');
        h.addInt(t.cell);
      } else {
        h.addString('body');
        h.addInt(t.body);
      }
      h.addF64(line.ox);
      h.addF64(line.oy);
      h.addF64(line.ex);
      h.addF64(line.ey);
      h.addF64(line.evx);
      h.addF64(line.evy);
      h.addF64(line.length);
      h.addF64(line.health);
      h.addInt(line.age);
      for (let i = 0; i < ROPE_POINTS; i++) {
        h.addF64(line.px[i] as number);
        h.addF64(line.py[i] as number);
        h.addF64(line.qx[i] as number);
        h.addF64(line.qy[i] as number);
      }
    }
  }
}

/** Where the last `segDist2` found the second segment nearest the first. */
const NEAR = { x: 0, y: 0 };

/** Squared distance between segments p1-p2 and p3-p4; the point on the second nearest the first goes in `NEAR`. */
function segDist2(x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number): number {
  const ux = x2 - x1;
  const uy = y2 - y1;
  const vx = x4 - x3;
  const vy = y4 - y3;
  const wx = x1 - x3;
  const wy = y1 - y3;
  const a = ux * ux + uy * uy;
  const b = ux * vx + uy * vy;
  const c = vx * vx + vy * vy;
  const d = ux * wx + uy * wy;
  const e = vx * wx + vy * wy;
  const den = a * c - b * b;
  let s: number;
  let t: number;
  if (a <= 1e-12 && c <= 1e-12) {
    s = 0;
    t = 0;
  } else if (a <= 1e-12) {
    s = 0;
    t = clamp01(e / c);
  } else if (c <= 1e-12) {
    t = 0;
    s = clamp01(-d / a);
  } else {
    s = den > 1e-12 ? clamp01((b * e - c * d) / den) : 0;
    t = (b * s + e) / c;
    if (t < 0) {
      t = 0;
      s = clamp01(-d / a);
    } else if (t > 1) {
      t = 1;
      s = clamp01((b - d) / a);
    }
  }
  const cx = x1 + ux * s;
  const cy = y1 + uy * s;
  const qx = x3 + vx * t;
  const qy = y3 + vy * t;
  NEAR.x = qx;
  NEAR.y = qy;
  return (cx - qx) * (cx - qx) + (cy - qy) * (cy - qy);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
