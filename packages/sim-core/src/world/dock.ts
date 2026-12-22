import type { BodyId, PhysicsWorld } from '../physics/PhysicsWorld';
import { faceDir, opposite, rotateCell } from '../parts/faces';
import { partMass } from '../parts/footprint';
import { dockFace, isPort } from '../behaviors/dock';
import type { PartInstance, Robot } from './Robot';
import { atan2, cos, hypot, sin } from '../math/fdlibm';

/**
 * Combine: the magnet pass (once a tick, after behaviors, before the physics step). Every latched dock port pulls the
 * nearest latched port of another robot toward its own clamp face and turns the two faces together. Any port fits any
 * port: there is no male or female half. A pair close enough, square enough and slow enough snaps: the heavier robot
 * hosts (ties: the older robot, the lower id) and the world welds the other into it (`World.absorb`). Pairs are found
 * in robot id, then part order. Robots without ports cost a cached empty list and nothing else.
 */

export interface DockHost {
  physics: PhysicsWorld;
  readonly robots: readonly Robot[];
  /** Whether a core is in charge of the robot: a wreck latches nothing. */
  controlled(robot: Robot): boolean;
  input(robot: Robot, part: PartInstance, name: string): number;
  /** Whether a port's sensor cannot see from a to b: a jammer's bubble or a smoke cloud in the way, as for any sensor. */
  blind(ax: number, ay: number, bx: number, by: number): boolean;
}

/** Two ports ready to weld: the host keeps running, the guest's core sleeps in it. */
export interface Snap {
  host: Robot;
  hostPort: PartInstance;
  guest: Robot;
  guestPort: PartInstance;
}

interface DockParts {
  version: number;
  parts: Robot['parts'];
  size: number;
  list: PartInstance[];
}

const cache = new WeakMap<Robot, DockParts>();

/** The robot's dock ports in its part order, cached while the robot is as it was. */
export function dockParts(robot: Robot): PartInstance[] {
  const had = cache.get(robot);
  if (had && had.version === robot.version && had.parts === robot.parts && had.size === robot.parts.size) return had.list;
  const list: PartInstance[] = [];
  for (const p of robot.parts.values()) if (isPort(p.def)) list.push(p);
  cache.set(robot, { version: robot.version, parts: robot.parts, size: robot.parts.size, list });
  return list;
}

/** A port's clamp in the world: the middle of its clamp face, and the face's outward normal. */
interface Clamp {
  robot: Robot;
  part: PartInstance;
  body: BodyId;
  x: number;
  y: number;
  nx: number;
  ny: number;
  latch: number;
}

function clampOf(physics: PhysicsWorld, robot: Robot, part: PartInstance, latch: number): Clamp | undefined {
  const group = robot.groups[part.group];
  const face = dockFace(part);
  if (!group || face === undefined) return undefined;
  const d = faceDir(face);
  const lx = part.localX + 0.5 * d.x;
  const ly = part.localY + 0.5 * d.y;
  const s = physics.state(group.bodyId);
  const c = cos(s.angle);
  const n = sin(s.angle);
  return { robot, part, body: group.bodyId, x: s.x + c * lx - n * ly, y: s.y + n * lx + c * ly, nx: c * d.x - n * d.y, ny: n * d.x + c * d.y, latch };
}

/** The clamp face's middle and outward normal in the world, for drawing. Read only. */
export function clampPose(physics: PhysicsWorld, robot: Robot, part: PartInstance): { x: number; y: number; nx: number; ny: number } | undefined {
  const c = clampOf(physics, robot, part, 0);
  return c ? { x: c.x, y: c.y, nx: c.nx, ny: c.ny } : undefined;
}

/**
 * The port of the same robot that sits face to face with this one across its clamp face, neither face cut: the two
 * are docked. Ports built face to face in one blueprint are docked from the start, the same way.
 */
export function partner(robot: Robot, port: PartInstance): PartInstance | undefined {
  const face = dockFace(port);
  if (face === undefined || (port.cut ?? []).includes(face)) return undefined;
  const d = faceDir(face);
  const back = opposite(face);
  const r = rotateCell({ x: 0, y: 0 }, port.rot);
  const x = port.x + r.x + d.x;
  const y = port.y + r.y + d.y;
  for (const p of dockParts(robot)) {
    if (p === port || p.x !== x || p.y !== y) continue;
    if (dockFace(p) === back && !(p.cut ?? []).includes(back)) return p;
  }
  return undefined;
}

function cfg(part: PartInstance, key: string, fallback: number): number {
  return part.def.behaviorConfig?.[key] ?? fallback;
}

/** The world velocity of a body at a point. */
function velocityAt(physics: PhysicsWorld, body: BodyId, x: number, y: number): { vx: number; vy: number; w: number } {
  const s = physics.state(body);
  const mp = physics.massProperties(body);
  return { vx: s.vx - s.w * (y - mp.comY), vy: s.vy + s.w * (x - mp.comX), w: s.w };
}

/** Wraps an angle to (-pi, pi]. */
function wrap(a: number): number {
  let r = a;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r <= -Math.PI) r += 2 * Math.PI;
  return r;
}

/** The robot's mass by its live parts (kg), what decides who hosts. */
export function robotMass(robot: Robot): number {
  let m = 0;
  for (const p of robot.parts.values()) m += partMass(p.def, p.footprint ?? p.def.footprint);
  return m;
}

/** Which of two robots hosts when their ports snap: the heavier one, and on equal mass the older one (lower id). */
export function hostOf(a: Robot, b: Robot): Robot {
  const ma = robotMass(a);
  const mb = robotMass(b);
  if (ma !== mb) return ma > mb ? a : b;
  return a.id < b.id ? a : b;
}

/**
 * The pass: writes each port's state, pushes pulled pairs together, and returns the pairs ready to snap, at most one
 * per robot. Nothing at all happens for a world without ports.
 */
export function runDocks(host: DockHost, dt: number): Snap[] {
  const { physics } = host;
  let robots: Robot[] | undefined;
  for (const robot of host.robots) if (dockParts(robot).length > 0) (robots ??= []).push(robot);
  if (!robots) return [];
  robots.sort((a, b) => a.id - b.id);
  const open: Clamp[] = [];
  const seekers: Clamp[] = [];
  for (const robot of robots) {
    const controlled = host.controlled(robot);
    for (const part of dockParts(robot)) {
      const latch = controlled ? host.input(robot, part, 'latch') : 0;
      const mate = partner(robot, part);
      // A port on a wreck that never docked has nothing to report; any other port senses, pulls or holds.
      if (!part.dock && !mate && !controlled) continue;
      const st = (part.dock ??= { docked: 0, pulling: 0, grant: 1, open: 0, range: 0, bearing: 0, facing: 0, rest: 0 });
      // Just came undocked (released, or the other side shot off): pulls nothing for a while, so the two get clear.
      if (st.docked === 1 && !mate) st.rest = cfg(part, 'rest', 2);
      else if (st.rest > 0) st.rest = Math.max(0, st.rest - dt);
      st.docked = mate ? 1 : 0;
      st.pulling = 0;
      st.open = 0;
      st.range = cfg(part, 'seek', 300);
      st.bearing = 0;
      st.facing = 0;
      delete st.toX;
      delete st.toY;
      delete st.fromX;
      delete st.fromY;
      if (mate || !controlled) continue;
      const c = clampOf(physics, robot, part, latch);
      if (!c) continue;
      seekers.push(c);
      if (latch > 0.5 && st.rest === 0) open.push(c);
    }
  }

  // The port's sensor: range and bearing to the nearest open port of another robot that faces it (the two faces turned
  // more against each other than not), and the way that port faces. A port facing away could not dock from here.
  for (const p of seekers) {
    const seek = cfg(p.part, 'seek', 300);
    let best: Clamp | undefined;
    let bestD = seek;
    for (const s of open) {
      if (s.robot === p.robot || s.nx * p.nx + s.ny * p.ny >= 0) continue;
      const d = hypot(s.x - p.x, s.y - p.y);
      if (d < bestD && !host.blind(p.x, p.y, s.x, s.y)) {
        bestD = d;
        best = s;
      }
    }
    const st = p.part.dock;
    if (best && st) {
      st.open = 1;
      st.range = bestD;
      st.bearing = atan2(best.y - p.y, best.x - p.x);
      st.facing = atan2(best.ny, best.nx);
    }
  }

  // Magnets: each open port, in order, takes the nearest open port of another robot not yet taken.
  const taken = new Set<PartInstance>();
  const snaps: Snap[] = [];
  const snapped = new Set<Robot>();
  for (const a of open) {
    if (taken.has(a.part)) continue;
    let best: Clamp | undefined;
    let bestD = Infinity;
    for (const b of open) {
      if (b.robot === a.robot || taken.has(b.part)) continue;
      const d = hypot(b.x - a.x, b.y - a.y);
      if (d < Math.min(cfg(a.part, 'reach', 4), cfg(b.part, 'reach', 4)) && d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (!best) continue;
    const b = best;
    taken.add(a.part);
    taken.add(b.part);
    const sa = a.part.dock;
    const sb = b.part.dock;
    if (sa) Object.assign(sa, { pulling: 1, fromX: a.x, fromY: a.y, toX: b.x, toY: b.y });
    if (sb) Object.assign(sb, { pulling: 1, fromX: b.x, fromY: b.y, toX: a.x, toY: a.y });
    // Each port pulls with its half, scaled by its grant: a port without power is still a lump of iron.
    const ga = sa?.grant ?? 1;
    const gb = sb?.grant ?? 1;
    const reach = Math.min(cfg(a.part, 'reach', 4), cfg(b.part, 'reach', 4));
    const pull = 0.5 * (cfg(a.part, 'pull', 600) * ga + cfg(b.part, 'pull', 600) * gb);
    const d = bestD;
    const ux = d > 1e-6 ? (a.x - b.x) / d : 0;
    const uy = d > 1e-6 ? (a.y - b.y) / d : 0;
    const vb = velocityAt(physics, b.body, b.x, b.y);
    const va = velocityAt(physics, a.body, a.x, a.y);
    const rvx = vb.vx - va.vx;
    const rvy = vb.vy - va.vy;
    // Pull toward each other, falling off to 0 at reach, plus damping of the closing speed so it settles, not bangs.
    const damp = 0.1 * pull;
    const fx = pull * (1 - d / reach) * ux - damp * rvx;
    const fy = pull * (1 - d / reach) * uy - damp * rvy;
    physics.addForceAt(b.body, fx, fy, b.x, b.y);
    physics.addForceAt(a.body, -fx, -fy, a.x, a.y);
    // Turn the faces against each other: b's normal toward the reverse of a's.
    const err = wrap(atan2(-a.ny, -a.nx) - atan2(b.ny, b.nx));
    const align = 0.5 * (cfg(a.part, 'align', 150) * ga + cfg(b.part, 'align', 150) * gb);
    const torque = align * sin(err) - 0.3 * align * (vb.w - va.w);
    physics.addTorque(b.body, torque);
    physics.addTorque(a.body, -torque);
    // Snap: close, square and slow.
    const rel = hypot(rvx, rvy);
    const degrees = (Math.abs(err) * 180) / Math.PI;
    const near = Math.min(cfg(a.part, 'snapMeters', 0.3), cfg(b.part, 'snapMeters', 0.3));
    const square = Math.min(cfg(a.part, 'snapDegrees', 10), cfg(b.part, 'snapDegrees', 10));
    const slow = Math.min(cfg(a.part, 'snapSpeed', 3), cfg(b.part, 'snapSpeed', 3));
    if (d <= near && degrees <= square && rel <= slow) {
      if (snapped.has(a.robot) || snapped.has(b.robot)) continue;
      snapped.add(a.robot);
      snapped.add(b.robot);
      const h = hostOf(a.robot, b.robot);
      snaps.push(h === a.robot ? { host: a.robot, hostPort: a.part, guest: b.robot, guestPort: b.part } : { host: b.robot, hostPort: b.part, guest: a.robot, guestPort: a.part });
    }
  }
  return snaps;
}
