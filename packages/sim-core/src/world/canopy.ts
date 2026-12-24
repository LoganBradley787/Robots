import type { BodyId, PhysicsWorld } from '../physics/PhysicsWorld';
import type { StateHasher } from '../replay/StateHasher';
import type { CanopySpec } from '../parts/types';
import { faceDir, rotateFace } from '../parts/faces';
import { partLists } from './partLists';
import type { PartInstance, Robot } from './Robot';
import type { WorldEvent } from './World';
import { cos, sin } from '../math/fdlibm';

/**
 * Air: parachutes and balloons. A canopy is a few points (`nodes`) the world moves itself, each tied by a line to the
 * part that holds it. The lines only pull (a slack line does nothing), so the canopy pulls its robot from that one
 * point, along the lines, and swings over it like a pendulum: nothing pushes the robot but the lines.
 *
 * - The air pushes on each point against its motion (the canopy's share of `0.5 * 1.2 * cd * area * v^2`), more when
 *   the canopy faces the air (its mouth toward the motion) than edge on, in proportion to how full it is.
 * - A bag of gas floats: `(air density - gas density) * volume * g` up, on air that thins with height.
 * - Neighbor points are held `width / (nodes - 1)` apart once full: a packed canopy streams out as a bundle and spreads
 *   as it fills.
 * - Shells and beams tear the panels they cross (and go on: cloth is no armor); a torn panel drags nothing. A bag pops.
 * - `cut`, or the part being shot off, lets it go: it flies on by itself until it is out of the way.
 *
 * The points are moved in `SUBSTEPS` small steps with the robot's point as a moving end of the lines (gravity on it,
 * and its share of each line's pull by its mass at that point): what the lines did to that end is applied to the body
 * as one force for the physics step. The drag on each point is worked out implicitly, so a light canopy fast through
 * the air slows to the air and never overshoots.
 */

/** How many small steps the points take per tick. */
const SUBSTEPS = 4;
/** How many times per small step the lines and spreaders are made to hold. */
const ITERATIONS = 3;
/** Air density at the ground, kg per cubic meter (the fin's `AIR_DENSITY`). */
const RHO = 1.2;
/** Meters up for the air to thin to half. Game scale: balloons float a few hundred meters up, not 8 km. */
export const AIR_SCALE_HEIGHT = 300;
/** Seconds a loose canopy flies on before it is cleared away. */
const LOOSE_SECONDS = 20;
/** Share of its drag a canopy keeps edge on to the air (1 face on). */
const EDGE_ON = 0.35;
/** Share of the drag a packed canopy streaming out (nothing filled yet) already has. */
const STREAMER = 0.06;
/** A loose canopy empties over this many seconds. */
const COLLAPSE_SECONDS = 2;
/** Points of one canopy that are not neighbors stay at least this share of the cloth between them apart: it never folds back on itself. */
const UNFOLD = 0.92;
/** Share of its full width a packed canopy streams out at. */
const BUNDLE = 0.12;
/** A point this close (m) to the ground under it lies on it. */
const RESTING = 0.05;
/** How close (m) a shell must pass a canopy panel or the edge of a bag to tear it. */
const HIT_REACH = 0.25;

export interface CanopyNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Where it was when the tick began, for drawing between ticks. Not hashed (it is the last tick's x and y). */
  px: number;
  py: number;
}

export interface Canopy {
  /** The part that holds it. Survives its robot being rebuilt. */
  part: PartInstance;
  spec: CanopySpec;
  nodes: CanopyNode[];
  /** Health of each panel between neighbor points (a bag: one, for the bag). */
  panels: number[];
  /** Meters of line paid out so far. */
  line: number;
  /** 0 streaming, 1 full. */
  fill: number;
  /** Let go (cut, or its part is gone): ticks it has been loose. */
  loose?: number;
  /** The robot it was on last time anyone looked, for events. */
  robot: number;
  /** Counted up as canopies open, so a drawing can follow one. Not hashed. */
  id: number;
}

/** What the canopy logic needs of the world. */
export interface CanopyHost {
  physics: PhysicsWorld;
  dt: number;
  tick: number;
  gravityY: number;
  readonly robots: readonly Robot[];
  readonly events: WorldEvent[];
  input(robot: Robot, part: PartInstance, name: string): number;
  /**
   * Whether the point is inside ground (a terrain grid's solid cell, else under y 0). Absent: the ground is y 0. A world
   * with a terrain grid gives it, so a canopy lands on dirt and falls into holes dug in it.
   */
  solid?(x: number, y: number): boolean;
}

/** Where a canopy's lines meet on its part, in the world, and how that point moves and answers a pull. */
interface Tie {
  body: BodyId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 1 / (the mass the point answers a pull with): the body's 1 / m plus arm^2 / I (the most it can be). */
  inv: number;
}

/** What one canopy looks like this tick, for drawing. */
export interface CanopyView {
  /** Each point now and when the tick began (`px`, `py`), for drawing between ticks. */
  nodes: readonly { x: number; y: number; px: number; py: number }[];
  /** Each panel's health over its full health (0 torn). */
  panels: readonly number[];
  /** Where its lines meet now and when the tick began, or undefined once loose. */
  tie?: { x: number; y: number; px: number; py: number };
  fill: number;
  /** A bag's radius (a bag has one node), 0 for a parachute. */
  radius: number;
  /** Which canopy of this world this is: the same number for as long as it is out. */
  id: number;
  /** Its size from its def: how wide it is full, and how long its lines are. */
  width: number;
  line: number;
  /** Share of its points resting on the ground (0 all in the air, 1 lying down). */
  down: number;
  /** Seconds until it is cleared away, once loose. */
  left?: number;
  /** The height of the ground, in a world whose ground is flat. */
  floor?: number;
}

/** A bag's radius: half its `width`. */
export function bagRadius(spec: CanopySpec): number {
  return spec.width / 2;
}

/**
 * Air density at height y (m above the ground), kg per cubic meter: `RHO / (1 + y / AIR_SCALE_HEIGHT)`, half at
 * `AIR_SCALE_HEIGHT` up. Not an exponential (no exact `exp` on every engine), but thinning the same way.
 */
export function airDensity(y: number): number {
  return RHO / (1 + Math.max(0, y) / AIR_SCALE_HEIGHT);
}

export class Canopies {
  readonly list: Canopy[] = [];
  /** Parts whose canopy is out (or gone): a part opens once. Simulation state, hashed through `list` and this. */
  private readonly spent = new Set<PartInstance>();
  private opened = 0;

  /** Every live part's robot, for the parts canopies hang on. */
  private owner(host: CanopyHost, part: PartInstance): Robot | undefined {
    const r = part.holder;
    if (r !== undefined && r.parts.get(part.id) === part && host.robots.includes(r)) return r;
    for (const robot of host.robots) if (robot.parts.get(part.id) === part) return robot;
    return undefined;
  }

  private tie(host: CanopyHost, robot: Robot, part: PartInstance, before = false): Tie | undefined {
    const group = robot.groups[part.group];
    const acts = part.def.acts;
    if (!group || !host.physics.hasBody(group.bodyId)) return undefined;
    const f = acts === undefined ? { x: 0, y: 0 } : faceDir(rotateFace(acts, part.rot));
    const lx = part.localX + 0.5 * f.x;
    const ly = part.localY + 0.5 * f.y;
    const s = before ? host.physics.prevState(group.bodyId) : host.physics.state(group.bodyId);
    const c = cos(s.angle);
    const n = sin(s.angle);
    const x = s.x + c * lx - n * ly;
    const y = s.y + n * lx + c * ly;
    const com = host.physics.massProperties(group.bodyId);
    const rx = x - com.comX;
    const ry = y - com.comY;
    return { body: group.bodyId, x, y, vx: s.vx - s.w * ry, vy: s.vy + s.w * rx, inv: 1 / com.mass + (rx * rx + ry * ry) / com.inertia };
  }

  /** Which way the part sends its canopy out, in the world. */
  private outward(host: CanopyHost, robot: Robot, part: PartInstance): { x: number; y: number } {
    const group = robot.groups[part.group];
    const acts = part.def.acts;
    if (!group || acts === undefined) return { x: 0, y: 1 };
    const f = faceDir(rotateFace(acts, part.rot));
    const s = host.physics.state(group.bodyId);
    const c = cos(s.angle);
    const n = sin(s.angle);
    return { x: c * f.x - n * f.y, y: n * f.x + c * f.y };
  }

  /** Opens what was told to, lets go what was cut or lost its part, then moves every canopy one tick and pulls its robot. */
  run(host: CanopyHost): void {
    for (const robot of host.robots) {
      const parts = partLists(robot).canopies;
      for (const part of parts) {
        if (this.spent.has(part) || part.health <= 0) continue;
        const spec = part.def.canopy;
        if (spec === undefined) continue;
        if (spec.packed && host.input(robot, part, 'open') <= 0.5) continue;
        this.open(host, robot, part, spec);
      }
    }
    if (this.list.length === 0) return;
    const keep: Canopy[] = [];
    for (const cp of this.list) {
      const robot = cp.loose === undefined ? this.owner(host, cp.part) : undefined;
      if (cp.loose === undefined && (robot === undefined || cp.part.health <= 0 || host.input(robot, cp.part, 'cut') > 0.5)) {
        cp.loose = 0;
        host.events.push({ tick: host.tick, robot: cp.robot, kind: 'canopyLoose', part: cp.part.id });
      }
      const tie = cp.loose === undefined && robot !== undefined ? this.tie(host, robot, cp.part) : undefined;
      if (robot !== undefined) cp.robot = robot.id;
      this.move(host, cp, tie);
      if (cp.loose !== undefined && ++cp.loose * host.dt > LOOSE_SECONDS) continue;
      if (cp.spec.nodes === 1 && (cp.panels[0] ?? 0) <= 0) continue;
      keep.push(cp);
    }
    this.list.length = 0;
    for (const cp of keep) this.list.push(cp);
    this.separate();
  }

  private open(host: CanopyHost, robot: Robot, part: PartInstance, spec: CanopySpec): void {
    const tie = this.tie(host, robot, part);
    if (!tie) return;
    this.spent.add(part);
    const out = this.outward(host, robot, part);
    // Across the way it goes out: a quarter turn of it.
    const ax = -out.y;
    const ay = out.x;
    const nodes: CanopyNode[] = [];
    for (let i = 0; i < spec.nodes; i++) {
      const t = spec.nodes === 1 ? 0 : (2 * i) / (spec.nodes - 1) - 1;
      if (spec.packed) {
        // A bundle just out of the pack, thrown out at `eject` m/s.
        const side = (BUNDLE * spec.width * t) / 2;
        const x = tie.x + out.x * 0.3 + ax * side;
        const y = tie.y + out.y * 0.3 + ay * side;
        nodes.push({ x, y, vx: tie.vx + out.x * spec.eject, vy: tie.vy + out.y * spec.eject, px: x, py: y });
      } else {
        // Out already (a balloon at the start): its lines straight out, the canopy spread.
        const half = spec.width / 2;
        const x = tie.x + out.x * lineLength(spec, t) + ax * half * t;
        const y = tie.y + out.y * lineLength(spec, t) + ay * half * t;
        nodes.push({ x, y, vx: tie.vx, vy: tie.vy, px: x, py: y });
      }
    }
    const panels: number[] = [];
    for (let i = 0; i < Math.max(1, spec.nodes - 1); i++) panels.push(spec.health);
    this.list.push({ part, spec, nodes, panels, line: spec.packed ? 0.3 : spec.line, fill: spec.packed ? 0 : 1, robot: robot.id, id: this.opened++ });
    host.events.push({ tick: host.tick, robot: robot.id, kind: 'canopyOpen', part: part.id });
  }

  /** One tick of one canopy: its points, its lines, and the pull on its robot. */
  private move(host: CanopyHost, cp: Canopy, tie: Tie | undefined): void {
    const spec = cp.spec;
    const dt = host.dt;
    const h = dt / SUBSTEPS;
    const g = host.gravityY;
    const n = cp.nodes.length;
    const m = spec.mass / n;
    // Paying out, then filling with the air through it, or emptying once loose.
    if (cp.loose !== undefined) cp.fill = Math.max(spec.volume > 0 ? cp.fill : 0, cp.fill - dt / COLLAPSE_SECONDS);
    else if (cp.line < spec.line) cp.line = Math.min(spec.line, cp.line + spec.eject * dt);
    else if (cp.fill < 1) {
      const rel = this.relSpeed(cp, tie);
      cp.fill = Math.min(1, cp.fill + (rel * dt) / spec.fill);
    }
    const spread = (spec.width / Math.max(1, n - 1)) * (BUNDLE + (1 - BUNDLE) * cp.fill);
    const drag = 0.5 * RHO * spec.cd * spec.area * (STREAMER + (1 - STREAMER) * cp.fill);
    // Each point's share of the drag: half of each whole panel next to it (a bag: all of it).
    const share: number[] = [];
    const whole = cp.panels.length;
    for (let i = 0; i < n; i++) {
      if (n === 1) {
        share.push((cp.panels[0] ?? 0) > 0 ? 1 : 0);
        continue;
      }
      let s = 0;
      if (i > 0 && (cp.panels[i - 1] ?? 0) > 0) s += 0.5;
      if (i < n - 1 && (cp.panels[i] ?? 0) > 0) s += 0.5;
      share.push(s / whole);
    }
    const lift = spec.volume > 0 && (cp.panels[0] ?? 0) > 0 ? spec.volume * -g : 0;
    // The robot's end of the lines, moved along with the points.
    let tx = tie?.x ?? 0;
    let ty = tie?.y ?? 0;
    let tvx = tie?.vx ?? 0;
    let tvy = tie?.vy ?? 0;
    const tw = tie?.inv ?? 0;
    const w = 1 / m;
    const bx: number[] = [];
    const by: number[] = [];
    for (const p of cp.nodes) {
      p.px = p.x;
      p.py = p.y;
    }
    const resting = cp.nodes.map((p) => lying(host, p));
    for (let step = 0; step < SUBSTEPS; step++) {
      // The canopy's mouth: from its tie (or its first line's end, loose) to the middle of its points.
      let cx = 0;
      let cy = 0;
      for (const p of cp.nodes) {
        cx += p.x;
        cy += p.y;
      }
      cx /= n;
      cy /= n;
      let mx = cx - tx;
      let my = cy - ty;
      const ml = Math.sqrt(mx * mx + my * my);
      if (ml > 0) {
        mx /= ml;
        my /= ml;
      }
      for (let i = 0; i < n; i++) {
        const p = cp.nodes[i] as CanopyNode;
        bx[i] = p.x;
        by[i] = p.y;
        p.vy += g * h;
        if (lift !== 0) p.vy += (lift * (airDensity(p.y) - spec.gas) * h) / spec.mass;
        const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
        const sh = share[i] ?? 0;
        if (sp > 0 && sh > 0) {
          // Face on (moving away from the mouth: the air coming into it) drags most.
          const facing = ml > 0 && n > 1 ? Math.abs((p.vx * mx + p.vy * my) / sp) : 1;
          const k = drag * sh * (EDGE_ON + (1 - EDGE_ON) * facing);
          // Implicit: v' = v / (1 + k |v| h / m), the drag never turns the point around.
          const f = 1 / (1 + (k * sp * h) / m);
          p.vx *= f;
          p.vy *= f;
        }
        p.x += p.vx * h;
        p.y += p.vy * h;
      }
      if (tie) {
        tvy += g * h;
        tx += tvx * h;
        ty += tvy * h;
      }
      for (let it = 0; it < ITERATIONS; it++) {
        // Spreaders between neighbors: as wide as the canopy is full.
        for (let i = 0; i + 1 < n; i++) {
          const a = cp.nodes[i] as CanopyNode;
          const b = cp.nodes[i + 1] as CanopyNode;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d === 0) continue;
          const c = (d - spread) / d / 2;
          a.x += dx * c;
          a.y += dy * c;
          b.x -= dx * c;
          b.y -= dy * c;
        }
        // Points further along the cloth than neighbors are pushed apart if they come together, or the row would fold
        // into a zigzag as narrow as one panel. Not where it lies on the ground: there it is limp, and sags into a hole.
        for (let i = 0; i + 2 < n; i++) {
          if (resting[i]) continue;
          for (let j = i + 2; j < n; j++) {
            if (resting[j]) continue;
            const a = cp.nodes[i] as CanopyNode;
            const b = cp.nodes[j] as CanopyNode;
            const least = spread * (j - i) * UNFOLD;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d === 0 || d >= least) continue;
            const c = (d - least) / d / 2;
            a.x += dx * c;
            a.y += dy * c;
            b.x -= dx * c;
            b.y -= dy * c;
          }
        }
        // Bags of one robot apart: each at least its own size from the others is handled by the world (`separate`).
        if (!tie) continue;
        for (let i = 0; i < n; i++) {
          const p = cp.nodes[i] as CanopyNode;
          const t = n === 1 ? 0 : (2 * i) / (n - 1) - 1;
          const len = Math.min(cp.line, lineLength(spec, t));
          const dx = p.x - tx;
          const dy = p.y - ty;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d <= len || d === 0) continue;
          // A line pulls only once taut; the light point gives way more than the robot.
          const c = (d - len) / d / (w + tw);
          p.x -= dx * c * w;
          p.y -= dy * c * w;
          tx += dx * c * tw;
          ty += dy * c * tw;
          tvx += (dx * c * tw) / h;
          tvy += (dy * c * tw) / h;
        }
      }
      // The ground stops a point (a canopy laid down), and takes its speed along. On a terrain grid a point that went
      // into dirt goes back to where it was across the cell edge it crossed (up first, else sideways too).
      const solid = host.solid;
      for (let i = 0; i < n; i++) {
        const p = cp.nodes[i] as CanopyNode;
        if (solid === undefined) {
          if (p.y < 0) p.y = 0;
        } else if (solid(p.x, p.y)) {
          const ox = bx[i] ?? p.x;
          const oy = by[i] ?? p.y;
          if (!solid(p.x, oy)) p.y = oy;
          else if (!solid(ox, oy)) {
            p.x = ox;
            p.y = oy;
          }
        }
        p.vx = (p.x - (bx[i] ?? p.x)) / h;
        p.vy = (p.y - (by[i] ?? p.y)) / h;
      }
    }
    if (!tie) return;
    // What the lines did to the robot's end over the tick, as one force at its point.
    const jx = (tvx - tie.vx) / tie.inv;
    const jy = (tvy - g * dt - tie.vy) / tie.inv;
    if (jx === 0 && jy === 0) return;
    host.physics.addForceAt(tie.body, jx / dt, jy / dt, tie.x, tie.y);
  }

  /** How fast the canopy's points move through the air on average, relative to nothing (still air). */
  private relSpeed(cp: Canopy, tie: Tie | undefined): number {
    void tie;
    let s = 0;
    for (const p of cp.nodes) s += Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    return s / cp.nodes.length;
  }

  /**
   * A shell or a beam along the segment from (x1, y1) to (x2, y2): every panel it crosses (or bag it passes through)
   * takes `damage`. The shell goes on: cloth stops nothing.
   */
  hit(host: CanopyHost, x1: number, y1: number, x2: number, y2: number, damage: number, by: number): void {
    for (const cp of this.list) {
      const n = cp.nodes.length;
      if (n === 1) {
        const p = cp.nodes[0] as CanopyNode;
        const r = bagRadius(cp.spec) * bagScale(cp) + HIT_REACH;
        if (segPointDistance(x1, y1, x2, y2, p.x, p.y) > r) continue;
        this.damage(host, cp, 0, damage, by);
        continue;
      }
      for (let i = 0; i + 1 < n; i++) {
        if ((cp.panels[i] ?? 0) <= 0) continue;
        const a = cp.nodes[i] as CanopyNode;
        const b = cp.nodes[i + 1] as CanopyNode;
        if (segSegDistance(x1, y1, x2, y2, a.x, a.y, b.x, b.y) > HIT_REACH) continue;
        this.damage(host, cp, i, damage, by);
      }
    }
  }

  private damage(host: CanopyHost, cp: Canopy, i: number, damage: number, by: number): void {
    const before = cp.panels[i] ?? 0;
    if (before <= 0) return;
    const after = before - damage;
    cp.panels[i] = after;
    if (after <= 0) host.events.push({ tick: host.tick, robot: cp.robot, kind: cp.spec.nodes === 1 ? 'canopyPopped' : 'canopyTorn', part: cp.part.id, by });
  }

  /** Bags of the same robot do not sit in each other: each pair is pushed apart to their two radii. */
  separate(): void {
    const bags = this.list.filter((cp) => cp.nodes.length === 1 && cp.loose === undefined);
    for (let i = 0; i < bags.length; i++) {
      const a = bags[i] as Canopy;
      const pa = a.nodes[0] as CanopyNode;
      const ra = bagRadius(a.spec) * bagScale(a);
      for (let j = i + 1; j < bags.length; j++) {
        const b = bags[j] as Canopy;
        const pb = b.nodes[0] as CanopyNode;
        const want = ra + bagRadius(b.spec) * bagScale(b);
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= want * want) continue;
        const d = Math.sqrt(d2);
        // Two bags on one spot: apart along x, the later one to the right.
        const ux = d > 0 ? dx / d : 1;
        const uy = d > 0 ? dy / d : 0;
        const push = (want - d) / 2;
        pa.x -= ux * push;
        pa.y -= uy * push;
        pb.x += ux * push;
        pb.y += uy * push;
      }
    }
  }

  /** Every canopy, for drawing. */
  views(host: CanopyHost): CanopyView[] {
    const out: CanopyView[] = [];
    for (const cp of this.list) {
      let tie: { x: number; y: number; px: number; py: number } | undefined;
      if (cp.loose === undefined) {
        const robot = this.owner(host, cp.part);
        const t = robot ? this.tie(host, robot, cp.part) : undefined;
        let b: Tie | undefined;
        try {
          b = robot ? this.tie(host, robot, cp.part, true) : undefined;
        } catch {
          b = undefined;
        }
        if (t) tie = { x: t.x, y: t.y, px: b?.x ?? t.x, py: b?.y ?? t.y };
      }
      out.push({
        nodes: cp.nodes.map((p) => ({ x: p.x, y: p.y, px: p.px, py: p.py })),
        panels: cp.panels.map((v) => Math.max(0, v / cp.spec.health)),
        ...(tie ? { tie } : {}),
        fill: cp.fill,
        radius: cp.nodes.length === 1 ? bagRadius(cp.spec) * bagScale(cp) : 0,
        id: cp.id,
        width: cp.spec.width,
        line: cp.spec.line,
        down: cp.nodes.filter((p) => lying(host, p)).length / cp.nodes.length,
        ...(host.solid ? {} : { floor: 0 }),
        ...(cp.loose !== undefined ? { left: LOOSE_SECONDS - cp.loose * host.dt } : {}),
      });
    }
    return out;
  }

  /** What a part reports: `out` (1 once its canopy is out and still held), `full` (how full, 0 to 1). */
  output(part: PartInstance, name: string): number {
    const cp = this.list.find((c) => c.part === part && c.loose === undefined);
    if (name === 'out') return cp ? 1 : 0;
    if (name === 'full') return cp ? cp.fill : 0;
    return 0;
  }

  hashInto(h: StateHasher): void {
    if (this.list.length === 0 && this.spent.size === 0) return;
    h.addString('canopies');
    h.addInt(this.spent.size);
    h.addInt(this.list.length);
    for (const cp of this.list) {
      h.addString(cp.part.id);
      h.addF64(cp.line);
      h.addF64(cp.fill);
      h.addInt(cp.loose ?? -1);
      for (const v of cp.panels) h.addF64(v);
      for (const p of cp.nodes) {
        h.addF64(p.x);
        h.addF64(p.y);
        h.addF64(p.vx);
        h.addF64(p.vy);
      }
    }
  }
}

/** Whether a point lies on the ground. */
function lying(host: CanopyHost, p: { x: number; y: number }): boolean {
  return host.solid ? host.solid(p.x, p.y - RESTING) : p.y <= RESTING;
}

/** A line's length at `t` across the canopy (-1 one edge, 1 the other): the middle a little longer, so it domes. */
function lineLength(spec: CanopySpec, t: number): number {
  return spec.nodes === 1 ? spec.line : spec.line * (1 + 0.15 * (1 - t * t));
}

/** A bag's size: full while it holds gas. */
function bagScale(cp: Canopy): number {
  return (cp.panels[0] ?? 0) > 0 ? 1 : 0;
}

function segPointDistance(x1: number, y1: number, x2: number, y2: number, px: number, py: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
  const ex = x1 + dx * t - px;
  const ey = y1 + dy * t - py;
  return Math.sqrt(ex * ex + ey * ey);
}

function segSegDistance(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  const cross = (ux: number, uy: number, vx: number, vy: number): number => ux * vy - uy * vx;
  const d1 = cross(bx - ax, by - ay, cx - ax, cy - ay);
  const d2 = cross(bx - ax, by - ay, dx - ax, dy - ay);
  const d3 = cross(dx - cx, dy - cy, ax - cx, ay - cy);
  const d4 = cross(dx - cx, dy - cy, bx - cx, by - cy);
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0;
  return Math.min(segPointDistance(ax, ay, bx, by, cx, cy), segPointDistance(ax, ay, bx, by, dx, dy), segPointDistance(cx, cy, dx, dy, ax, ay), segPointDistance(cx, cy, dx, dy, bx, by));
}
