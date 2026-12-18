import type { BodyId, PhysicsWorld } from '../physics/PhysicsWorld';
import { faceDir, rotateCell } from '../parts/faces';
import { dockFace, dockRole } from '../behaviors/dock';
import type { PartInstance, Robot } from './Robot';
import { atan2, cos, sin } from '../math/fdlibm';

/**
 * Combine: the magnet pass (once a tick, after behaviors, before the physics step). Every latching dock socket pulls
 * the nearest latching plug of the same key on another robot toward its clamp face and turns the two faces together;
 * a plug close enough, square enough and slow enough is snapped (the world welds its robot into the socket's robot,
 * `World.absorb`). Pairs are found in robot id, then part order. Robots without dock parts cost a cached empty list.
 */

export interface DockHost {
  physics: PhysicsWorld;
  readonly robots: readonly Robot[];
  /** Whether a core is in charge of the robot: a wreck latches nothing. */
  controlled(robot: Robot): boolean;
  input(robot: Robot, part: PartInstance, name: string): number;
  /** Whether a plug's sensor cannot see from a to b: a jammer's bubble or a smoke cloud in the way, as for any sensor. */
  blind(ax: number, ay: number, bx: number, by: number): boolean;
}

/** A socket and plug ready to weld. */
export interface Snap {
  host: Robot;
  socket: PartInstance;
  guest: Robot;
  plug: PartInstance;
}

interface DockParts {
  version: number;
  parts: Robot['parts'];
  size: number;
  list: PartInstance[];
}

const cache = new WeakMap<Robot, DockParts>();

/** The robot's dock parts in its part order, cached while the robot is as it was. */
export function dockParts(robot: Robot): PartInstance[] {
  const had = cache.get(robot);
  if (had && had.version === robot.version && had.parts === robot.parts && had.size === robot.parts.size) return had.list;
  const list: PartInstance[] = [];
  for (const p of robot.parts.values()) if (dockRole(p.def) !== undefined) list.push(p);
  cache.set(robot, { version: robot.version, parts: robot.parts, size: robot.parts.size, list });
  return list;
}

/** A dock part's clamp in the world: the middle of its clamp face, and the face's outward normal. */
interface Clamp {
  robot: Robot;
  part: PartInstance;
  body: BodyId;
  x: number;
  y: number;
  nx: number;
  ny: number;
  angle: number;
  key: number;
  latch: number;
}

function clampOf(physics: PhysicsWorld, robot: Robot, part: PartInstance, latch: number): Clamp | undefined {
  const group = robot.groups[part.group];
  const face = dockFace(part);
  if (!group || face === undefined) return undefined;
  const cells = part.footprint ?? part.def.footprint;
  let cx = 0;
  let cy = 0;
  for (const fc of cells) {
    const r = rotateCell(fc, part.rot);
    cx += r.x;
    cy += r.y;
  }
  cx /= cells.length;
  cy /= cells.length;
  const d = faceDir(face);
  const lx = part.localX + cx + 0.5 * d.x;
  const ly = part.localY + cy + 0.5 * d.y;
  const s = physics.state(group.bodyId);
  const c = cos(s.angle);
  const n = sin(s.angle);
  return {
    robot,
    part,
    body: group.bodyId,
    x: s.x + c * lx - n * ly,
    y: s.y + n * lx + c * ly,
    nx: c * d.x - n * d.y,
    ny: n * d.x + c * d.y,
    angle: s.angle,
    key: part.def.behaviorConfig?.key ?? 0,
    latch,
  };
}

/** The clamp face's middle and outward normal in the world, for drawing. Read only. */
export function clampPose(physics: PhysicsWorld, robot: Robot, part: PartInstance): { x: number; y: number; nx: number; ny: number } | undefined {
  const c = clampOf(physics, robot, part, 0);
  return c ? { x: c.x, y: c.y, nx: c.nx, ny: c.ny } : undefined;
}

/** Whether the socket has a part of its own robot across its clamp face, attached back through it: a guest hangs on. */
export function hasGuest(robot: Robot, socket: PartInstance): PartInstance | undefined {
  const face = dockFace(socket);
  if (face === undefined || (socket.cut ?? []).includes(face)) return undefined;
  const d = faceDir(face);
  for (const fc of socket.footprint ?? socket.def.footprint) {
    const r = rotateCell(fc, socket.rot);
    const x = socket.x + r.x + d.x;
    const y = socket.y + r.y + d.y;
    for (const p of robot.parts.values()) {
      if (p === socket || dockRole(p.def) !== 'plug') continue;
      if (p.x === x && p.y === y) return p;
    }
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

/**
 * The pass: writes each dock part's state, pushes pulled pairs together, and returns the pairs ready to snap, at most
 * one per robot. Nothing at all happens for a world without dock parts.
 */
export function runDocks(host: DockHost, dt: number): Snap[] {
  const { physics } = host;
  const robots = [...host.robots].sort((a, b) => a.id - b.id);
  const sockets: Clamp[] = [];
  const plugs: Clamp[] = [];
  let any = false;
  for (const robot of robots) {
    const list = dockParts(robot);
    if (list.length === 0) continue;
    any = true;
    const controlled = host.controlled(robot);
    for (const part of list) {
      const role = dockRole(part.def);
      const latch = controlled ? host.input(robot, part, 'latch') : 0;
      if (role === 'socket') {
        const guest = hasGuest(robot, part);
        if (guest || latch > 0.5 || part.dock) {
          const st = (part.dock ??= { docked: 0, pulling: 0, grant: 1, guestMass: 0, open: 0, range: 0, bearing: 0 });
          st.docked = guest ? 1 : 0;
          st.pulling = 0;
          st.guestMass = guest ? guestMass(robot, part, guest) : 0;
          delete st.toX;
          delete st.toY;
          delete st.fromX;
          delete st.fromY;
        }
        if (!guest && latch > 0.5) {
          const c = clampOf(physics, robot, part, latch);
          if (c) sockets.push(c);
        }
      } else if (role === 'plug') {
        const docked = isPlugged(robot, part);
        const st = (part.dock ??= { docked: 0, pulling: 0, grant: 1, guestMass: 0, open: 0, range: cfg(part, 'seek', 300), bearing: 0 });
        st.docked = docked ? 1 : 0;
        st.open = 0;
        st.range = cfg(part, 'seek', 300);
        st.bearing = 0;
        delete st.toX;
        delete st.toY;
        if (!docked && controlled) {
          const c = clampOf(physics, robot, part, latch);
          if (c) plugs.push(c);
        }
      }
    }
  }
  if (!any) return [];

  // The plug's sensor: range and bearing to the nearest latching socket of its key on another robot.
  for (const p of plugs) {
    const seek = cfg(p.part, 'seek', 300);
    let best: Clamp | undefined;
    let bestD = seek;
    for (const s of sockets) {
      if (s.robot === p.robot || s.key !== p.key) continue;
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d < bestD && !host.blind(p.x, p.y, s.x, s.y)) {
        bestD = d;
        best = s;
      }
    }
    if (best && p.part.dock) {
      p.part.dock.open = 1;
      p.part.dock.range = bestD;
      p.part.dock.bearing = atan2(best.y - p.y, best.x - p.x);
    }
  }

  // Magnets, socket by socket.
  const taken = new Set<PartInstance>();
  const snaps: Snap[] = [];
  const snapped = new Set<Robot>();
  for (const s of sockets) {
    const reach = cfg(s.part, 'reach', 4);
    let best: Clamp | undefined;
    let bestD = reach;
    for (const p of plugs) {
      if (p.robot === s.robot || p.key !== s.key || taken.has(p.part)) continue;
      if (p.latch <= 0.5) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (!best) continue;
    taken.add(best.part);
    const st = s.part.dock;
    const grant = st?.grant ?? 1;
    if (st) {
      st.pulling = 1;
      st.toX = best.x;
      st.toY = best.y;
      st.fromX = s.x;
      st.fromY = s.y;
    }
    const pst = best.part.dock;
    if (pst) {
      pst.toX = s.x;
      pst.toY = s.y;
    }
    // Pull toward the face, falling off to 0 at reach, plus damping of the closing speed so it settles, not bangs.
    const pull = cfg(s.part, 'pull', 600) * grant;
    const d = bestD;
    const ux = d > 1e-6 ? (s.x - best.x) / d : 0;
    const uy = d > 1e-6 ? (s.y - best.y) / d : 0;
    const vp = velocityAt(physics, best.body, best.x, best.y);
    const vs = velocityAt(physics, s.body, s.x, s.y);
    const rvx = vp.vx - vs.vx;
    const rvy = vp.vy - vs.vy;
    const damp = cfg(s.part, 'damp', 0.1) * cfg(s.part, 'pull', 600) * grant;
    const fx = pull * (1 - d / reach) * ux - damp * rvx;
    const fy = pull * (1 - d / reach) * uy - damp * rvy;
    physics.addForceAt(best.body, fx, fy, best.x, best.y);
    physics.addForceAt(s.body, -fx, -fy, s.x, s.y);
    // Turn the plug's face against the socket's: its normal toward the reverse of the socket's.
    const err = wrap(atan2(-s.ny, -s.nx) - atan2(best.ny, best.nx));
    const align = cfg(s.part, 'align', 150) * grant;
    const torque = align * sin(err) - 0.3 * align * (vp.w - vs.w);
    physics.addTorque(best.body, torque);
    physics.addTorque(s.body, -torque);
    // Snap: close, square and slow.
    const rel = Math.hypot(rvx, rvy);
    const degrees = (Math.abs(err) * 180) / Math.PI;
    if (d <= cfg(s.part, 'snapMeters', 0.3) && degrees <= cfg(s.part, 'snapDegrees', 10) && rel <= cfg(s.part, 'snapSpeed', 3)) {
      if (snapped.has(s.robot) || snapped.has(best.robot)) continue;
      snapped.add(s.robot);
      snapped.add(best.robot);
      snaps.push({ host: s.robot, socket: s.part, guest: best.robot, plug: best.part });
    }
  }
  void dt;
  return snaps;
}

/** Whether the plug hangs on a socket of its own robot through its clamp face. */
function isPlugged(robot: Robot, plug: PartInstance): boolean {
  const face = dockFace(plug);
  if (face === undefined) return false;
  const d = faceDir(face);
  const x = plug.x + d.x;
  const y = plug.y + d.y;
  for (const p of robot.parts.values()) {
    if (dockRole(p.def) !== 'socket') continue;
    for (const fc of p.footprint ?? p.def.footprint) {
      const r = rotateCell(fc, p.rot);
      if (p.x + r.x === x && p.y + r.y === y && hasGuest(robot, p) === plug) return true;
    }
  }
  return false;
}

/** The mass of the guest parts on a socket: parts tagged with the guest plug's scope. */
function guestMass(robot: Robot, _socket: PartInstance, plug: PartInstance): number {
  const scope = plug.tags[0];
  if (scope === undefined) return plug.def.mass;
  let m = 0;
  for (const p of robot.parts.values()) if (p.tags[0] === scope) m += p.def.mass;
  return m;
}
