/**
 * Stress (prototype): every seam between two parts of one rigid group carries a load, and a seam loaded past what it
 * is rated for cracks (fatigue) and snaps. Pure functions over plain arrays; the World records the forces and cuts
 * the faces.
 *
 * Model (fork 3 B plus the lever term): the parts of a rigid group are the nodes of a graph, the seams (bonds) its
 * edges. Each node gets an imbalance: the outside forces on it (gravity, thrust and pushes recorded where they were
 * applied, contacts) less its mass times the acceleration the whole group gets from those forces (linear, angular and
 * centripetal), so a falling robot is weightless and a pushed one carries its tail through its neck. The imbalance
 * flows through the graph like current through a resistor grid (a Laplacian solved by conjugate gradients, x and y
 * apart, warm started). Bridges (seams whose loss splits the group: necks and 1-wide arms) get their load exactly from
 * the subtree beyond them, plus a lever term: the moment of everything outboard over half a cell, so a long thin arm
 * fails at its root.
 *
 * Fatigue grows as (load / rating)^4, but only past the rating: a seam at or under its rating never tires (review fix,
 * 2026-12-18: no hidden clock in 30 minute duels). Past SNAP_NOW times the rating in one tick a bond snaps at once.
 * Every seam is rated at least for what its robot was built to carry: BUILT_MARGIN times its load at full thrust, whole
 * (`designFloors`), so a stock robot flies safe and only damage that reroutes the load (a thinned waist) or a huge hit
 * snaps a seam. Seams on a `bondFuse` part (the shear pin) keep their own rating. Everything in fixed order (parts in their robot's order, faces N E S W), Float64, no Math.pow.
 */

import type { Face, PartDef } from '../parts/types';
import type { Blueprint } from '../blueprint/types';
import type { PartRegistry } from '../parts/registry';
import { assemble } from '../assembly/assemble';
import { footprintOf } from '../parts/footprint';
import { rotateCell, rotateFace } from '../parts/faces';
import type { PartInstance, Robot } from '../world/Robot';

/** Fatigue per second at a load of exactly the rating. 100% load snaps after 20 s, 50% after 5 min, 200% in 1.3 s. */
export const FATIGUE_RATE = 0.05;
/** A load this many times the rating in a single tick snaps the bond at once. */
export const SNAP_NOW = 2.5;
/** A seam is rated for at least this many times its load at full thrust on the robot as built. */
export const BUILT_MARGIN = 3;
/**
 * Whether contacts between two robots (rams) load seams. Off (review fix, 2026-12-18): rams already do crash damage,
 * and counted here a titan ram put meganewtons through every seam. Shots, debris, the ground and every push through
 * `addForceAt` still load them.
 */
export const CONTACT_LOADS = false;
/** The built-for ground case: standing on its lowest row with this many times its weight (a hard landing). */
export const LANDING = 3;
/** At most this many snaps per robot per tick, worst first; the rest wait, so big failures tear over a few frames. */
export const MAX_SNAPS = 8;
/** Conjugate gradient iterations per group per tick (warm started from last tick). */
export const CG_ITERATIONS = 32;
/**
 * Seconds a seam's load is averaged over (an exponential average): a sustained load reads in full, a one-tick
 * impulse J (a cannon's recoil, a landing) reads as about J / LOAD_SMOOTH. Fatigue and instant snaps use the average,
 * so a gun does not tear its own tower apart in one shot, but tires it a little with each.
 */
export const LOAD_SMOOTH = 0.25;

/**
 * Seconds a robot's seams settle after it appears (deployed, built, or broken off): loads are solved and shown, but
 * nothing tires or snaps. A titan dropped at spawn lands with contact spikes of several times its weight for a few
 * ticks, which shed dozens of seams before it ever moved.
 */
export const SETTLE = 1;
/** Half a cell: the lever arm the moment of an outboard load acts over at a 1-wide seam. */
const LEVER = 0.5;

/**
 * Share of a seam's compression that counts as load. Two parts pushed together hold almost anything; tension (pulled
 * apart) and shear (slid along the seam) are what tear a seam. Without this a titan resting on the ground loaded its
 * bottom seams with its whole weight and shed them in its first second. Crushing is crash damage's job.
 */
export const COMPRESSION = 0.05;

/**
 * Effective load of a seam carrying `lx, ly` (the force part b gets from part a, body frame) across normal `nx, ny`
 * (a toward b), plus a bending term: tension and shear in full, compression at `COMPRESSION`.
 */
export function seamLoad(lx: number, ly: number, nx: number, ny: number, lever: number): number {
  const along = lx * nx + ly * ny; // > 0: a pushes into b (compression)
  const across = lx * ny - ly * nx;
  const pull = along > 0 ? along * COMPRESSION : along;
  return Math.sqrt(pull * pull + across * across + lever * lever);
}

/** Bond rating (N) by category when a def has no `bond`. */
const CATEGORY_BOND: Readonly<Record<string, number>> = {
  Structure: 3000,
  Movement: 1500,
  Energy: 1500,
  Tools: 2000,
  Joints: 4000,
  Sensing: 1000,
  Making: 2000,
};

/** A part's bond value: its def's `bond`, else its category's, else 2000 N. */
export function bondOf(def: PartDef): number {
  return def.bond ?? CATEGORY_BOND[def.category ?? ''] ?? 2000;
}

/** One seam: every attached face between parts `a` and `b` (a before b in the robot's order). */
export interface Bond {
  a: PartInstance;
  b: PartInstance;
  /** Node indices in the group. */
  ia: number;
  ib: number;
  /** Faces of the part to cut when it snaps (the smaller part's, so a 1-cell part loses exactly that seam). */
  cutPart: PartInstance;
  cutFaces: Face[];
  /** Rating, N: the weaker part's bond value times the number of faces. */
  rating: number;
  /** Seam midpoint in body frame (m) and its direction (unit normal from a to b). */
  mx: number;
  my: number;
  nx: number;
  ny: number;
  /** Whether it is a bridge (its loss splits the group). */
  bridge: boolean;
  /** Last solved load, N (averaged over LOAD_SMOOTH), the raw load this tick, and load / rating. */
  load: number;
  raw: number;
  ratio: number;
}

/** A rigid group's bond graph. */
export interface GroupGraph {
  group: number;
  nodes: PartInstance[];
  /** Node centers (body frame) and masses. */
  px: Float64Array;
  py: Float64Array;
  mass: Float64Array;
  bonds: Bond[];
  /** Adjacency: for node i, bond indices in adj[i]. */
  adj: number[][];
  /** Warm start potentials. */
  phiX: Float64Array;
  phiY: Float64Array;
  /** Node by body-frame cell (`cellKey` of the rounded local position), and by part id. */
  cellNode: Map<number, number>;
  idNode: Map<string, number>;
  /** Outside forces this tick, per node (filled by the World, reset after each solve). */
  fx: Float64Array;
  fy: Float64Array;
}

export interface RobotGraph {
  version: number;
  chunks: unknown;
  groups: GroupGraph[];
}

/** A body-frame cell's number (whole meters from the body's origin cell). */
export function cellKey(x: number, y: number): number {
  return (x + 32768) * 65536 + (y + 32768);
}

const FACES: readonly Face[] = ['N', 'E', 'S', 'W'];
const DIR: Readonly<Record<Face, { x: number; y: number }>> = { N: { x: 0, y: 1 }, E: { x: 1, y: 0 }, S: { x: 0, y: -1 }, W: { x: -1, y: 0 } };
const OPP: Readonly<Record<Face, Face>> = { N: 'S', E: 'W', S: 'N', W: 'E' };

/** A part's cells after its turn: blueprint cell and attaching faces (less cut ones). */
function cellsOf(p: PartInstance): { x: number; y: number; faces: Face[] }[] {
  const gone = p.cut;
  return (p.footprint ?? p.def.footprint).map((fc) => {
    const off = rotateCell(fc, p.rot);
    let faces = fc.faces.map((f) => rotateFace(f, p.rot));
    if (gone && gone.length > 0) faces = faces.filter((f) => !gone.includes(f));
    return { x: p.x + off.x, y: p.y + off.y, faces };
  });
}

/** Builds every group's bond graph for a robot (parts in the robot's order). */
export function buildGraph(robot: Robot): RobotGraph {
  const groups: GroupGraph[] = [];
  for (const g of robot.groups) {
    const nodes: PartInstance[] = [];
    for (const id of g.partIds) {
      const p = robot.parts.get(id);
      if (p) nodes.push(p);
    }
    const n = nodes.length;
    const px = new Float64Array(n);
    const py = new Float64Array(n);
    const mass = new Float64Array(n);
    // cell key -> node index and the faces of that cell
    const at = new Map<number, { node: number; faces: Face[] }>();
    const key = (x: number, y: number): number => x * 65536 + y;
    const cellLists: { x: number; y: number; faces: Face[] }[][] = [];
    const cellNode = new Map<number, number>();
    const idNode = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const p = nodes[i] as PartInstance;
      const cells = cellsOf(p);
      cellLists.push(cells);
      let sx = 0;
      let sy = 0;
      for (const c of cells) {
        at.set(key(c.x, c.y), { node: i, faces: c.faces });
        sx += c.x - p.x;
        sy += c.y - p.y;
      }
      for (const c of cells) cellNode.set(cellKey(p.localX + c.x - p.x, p.localY + c.y - p.y), i);
      idNode.set(p.id, i);
      px[i] = p.localX + sx / cells.length;
      py[i] = p.localY + sy / cells.length;
      mass[i] = p.def.mass;
    }
    const byPair = new Map<string, Bond>();
    const bonds: Bond[] = [];
    for (let i = 0; i < n; i++) {
      const p = nodes[i] as PartInstance;
      for (const c of cellLists[i] ?? []) {
        for (const f of FACES) {
          if (!c.faces.includes(f)) continue;
          const d = DIR[f];
          const other = at.get(key(c.x + d.x, c.y + d.y));
          if (!other || other.node === i || other.node < i) continue;
          if (!other.faces.includes(OPP[f])) continue;
          const q = nodes[other.node] as PartInstance;
          const pairKey = `${i}|${other.node}`;
          let b = byPair.get(pairKey);
          const smallA = cellLists[i]!.length <= cellLists[other.node]!.length;
          if (!b) {
            b = {
              a: p,
              b: q,
              ia: i,
              ib: other.node,
              cutPart: smallA ? p : q,
              cutFaces: [],
              rating: 0,
              mx: 0,
              my: 0,
              nx: d.x,
              ny: d.y,
              bridge: false,
              load: 0,
              raw: 0,
              ratio: 0,
            };
            byPair.set(pairKey, b);
            bonds.push(b);
          }
          const cf = smallA ? f : OPP[f];
          if (!b.cutFaces.includes(cf)) b.cutFaces.push(cf);
          b.rating += Math.min(bondOf(p.def), bondOf(q.def));
          // midpoint accumulates, averaged below by face count
          b.mx += p.localX + (c.x - p.x) + 0.5 * d.x;
          b.my += p.localY + (c.y - p.y) + 0.5 * d.y;
        }
      }
    }
    // Average the midpoints: rating / per-face rating is the face count.
    for (const b of bonds) {
      const per = Math.min(bondOf(b.a.def), bondOf(b.b.def));
      const k = b.rating / per;
      b.mx /= k;
      b.my /= k;
    }
    const adj: number[][] = [];
    for (let i = 0; i < n; i++) adj.push([]);
    bonds.forEach((b, e) => {
      adj[b.ia]!.push(e);
      adj[b.ib]!.push(e);
    });
    markBridges(n, bonds, adj);
    groups.push({ group: g.index, nodes, px, py, mass, bonds, adj, phiX: new Float64Array(n), phiY: new Float64Array(n), cellNode, idNode, fx: new Float64Array(n), fy: new Float64Array(n) });
  }
  return { version: robot.version, chunks: robot.chunks, groups };
}

/** Tarjan's bridges, iterative, from node 0 of each component in order. */
function markBridges(n: number, bonds: Bond[], adj: number[][]): void {
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  let time = 0;
  for (let s = 0; s < n; s++) {
    if (disc[s] !== -1) continue;
    const stack: { v: number; pe: number; k: number }[] = [{ v: s, pe: -1, k: 0 }];
    disc[s] = low[s] = time++;
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const list = adj[top.v]!;
      if (top.k < list.length) {
        const e = list[top.k++]!;
        if (e === top.pe) continue;
        const b = bonds[e]!;
        const w = b.ia === top.v ? b.ib : b.ia;
        if (disc[w] === -1) {
          disc[w] = low[w] = time++;
          stack.push({ v: w, pe: e, k: 0 });
        } else if (disc[w]! < low[top.v]!) low[top.v] = disc[w]!;
      } else {
        stack.pop();
        if (stack.length > 0) {
          const parent = stack[stack.length - 1]!;
          if (low[top.v]! < low[parent.v]!) low[parent.v] = low[top.v]!;
          if (low[top.v]! > disc[parent.v]!) bonds[top.pe]!.bridge = true;
        }
      }
    }
  }
}

/** The body state a solve needs: angle, angular velocity. Positions are body frame. */
export interface GroupMotion {
  angle: number;
  w: number;
  /** Gravity, m/s^2 (world y). */
  gravity: number;
  cos: number;
  sin: number;
  /** The tick, seconds. */
  dt: number;
}

/**
 * Solves one group's loads from its recorded outside forces (`fx`, `fy`, world frame N) plus gravity. Sets every
 * bond's `load` and `ratio`. Forces are reset to 0 afterwards.
 */
export function solveGroup(g: GroupGraph, m: GroupMotion): void {
  const n = g.nodes.length;
  if (n === 0) return;
  const { px, py, mass, fx, fy } = g;
  // Body-frame forces: rotate world forces by -angle.
  const c = m.cos;
  const s = m.sin;
  const bx = new Float64Array(n);
  const by = new Float64Array(n);
  let M = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const wx = fx[i]!;
    const wy = fy[i]! + mass[i]! * m.gravity;
    bx[i] = c * wx + s * wy;
    by[i] = -s * wx + c * wy;
    M += mass[i]!;
    cx += mass[i]! * px[i]!;
    cy += mass[i]! * py[i]!;
  }
  if (!(M > 0)) return;
  cx /= M;
  cy /= M;
  let Fx = 0;
  let Fy = 0;
  let T = 0;
  let I = 0;
  for (let i = 0; i < n; i++) {
    const rx = px[i]! - cx;
    const ry = py[i]! - cy;
    Fx += bx[i]!;
    Fy += by[i]!;
    T += rx * by[i]! - ry * bx[i]!;
    I += mass[i]! * (rx * rx + ry * ry);
  }
  const ax = Fx / M;
  const ay = Fy / M;
  const alpha = I > 1e-9 ? T / I : 0;
  const w2 = m.w * m.w;
  // Imbalance: force less m * (a + alpha x r - w^2 r).
  for (let i = 0; i < n; i++) {
    const rx = px[i]! - cx;
    const ry = py[i]! - cy;
    const accx = ax - alpha * ry - w2 * rx;
    const accy = ay + alpha * rx - w2 * ry;
    bx[i] = bx[i]! - mass[i]! * accx;
    by[i] = by[i]! - mass[i]! * accy;
  }
  cg(g, bx, g.phiX);
  cg(g, by, g.phiY);
  for (const b of g.bonds) {
    const lx = g.phiX[b.ia]! - g.phiX[b.ib]!;
    const ly = g.phiY[b.ia]! - g.phiY[b.ib]!;
    b.raw = seamLoad(lx, ly, b.nx, b.ny, 0);
  }
  bridgeLoads(g, bx, by);
  const k = m.dt >= LOAD_SMOOTH ? 1 : m.dt / LOAD_SMOOTH;
  for (const b of g.bonds) {
    b.load += (b.raw - b.load) * k;
    b.ratio = b.rating > 0 ? b.load / b.rating : 0;
  }
  fx.fill(0);
  fy.fill(0);
}

/** Conjugate gradients on (L + eps I) phi = f, warm started from phi. */
function cg(g: GroupGraph, f: Float64Array, phi: Float64Array): void {
  const n = g.nodes.length;
  const eps = 1e-6;
  const deg = new Float64Array(n);
  for (let i = 0; i < n; i++) deg[i] = g.adj[i]!.length + eps;
  const mul = (x: Float64Array, out: Float64Array): void => {
    for (let i = 0; i < n; i++) out[i] = deg[i]! * x[i]!;
    for (const b of g.bonds) {
      out[b.ia] = out[b.ia]! - x[b.ib]!;
      out[b.ib] = out[b.ib]! - x[b.ia]!;
    }
  };
  const r = new Float64Array(n);
  const Ap = new Float64Array(n);
  mul(phi, Ap);
  let rr = 0;
  for (let i = 0; i < n; i++) {
    r[i] = f[i]! - Ap[i]!;
    rr += r[i]! * r[i]!;
  }
  const p = Float64Array.from(r);
  const iters = Math.min(CG_ITERATIONS, n + 2);
  for (let k = 0; k < iters && rr > 1e-12; k++) {
    mul(p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i]! * Ap[i]!;
    if (!(pAp > 0)) break;
    const a = rr / pAp;
    let rr2 = 0;
    for (let i = 0; i < n; i++) {
      phi[i] = phi[i]! + a * p[i]!;
      r[i] = r[i]! - a * Ap[i]!;
      rr2 += r[i]! * r[i]!;
    }
    const beta = rr2 / rr;
    rr = rr2;
    for (let i = 0; i < n; i++) p[i] = r[i]! + beta * p[i]!;
  }
}

/**
 * Bridges carry exactly what is beyond them: the sum of the imbalance on the far side, plus the moment of it about the
 * seam over half a cell. A DFS tree from node 0 of each component gives every subtree's sums.
 */
function bridgeLoads(g: GroupGraph, bx: Float64Array, by: Float64Array): void {
  if (!g.bonds.some((b) => b.bridge)) return;
  const n = g.nodes.length;
  const parentEdge = new Int32Array(n).fill(-2);
  const order: number[] = [];
  for (let s = 0; s < n; s++) {
    if (parentEdge[s] !== -2) continue;
    parentEdge[s] = -1;
    const stack = [s];
    while (stack.length > 0) {
      const v = stack.pop()!;
      order.push(v);
      for (const e of g.adj[v]!) {
        const b = g.bonds[e]!;
        const w = b.ia === v ? b.ib : b.ia;
        if (parentEdge[w] !== -2) continue;
        parentEdge[w] = e;
        stack.push(w);
      }
    }
  }
  // Subtree sums of force and of moment about the origin (r x f), children before parents.
  const sx = Float64Array.from(bx);
  const sy = Float64Array.from(by);
  const sm = new Float64Array(n);
  for (let i = 0; i < n; i++) sm[i] = g.px[i]! * by[i]! - g.py[i]! * bx[i]!;
  for (let k = order.length - 1; k >= 0; k--) {
    const v = order[k]!;
    const e = parentEdge[v]!;
    if (e < 0) continue;
    const b = g.bonds[e]!;
    const u = b.ia === v ? b.ib : b.ia;
    sx[u] = sx[u]! + sx[v]!;
    sy[u] = sy[u]! + sy[v]!;
    sm[u] = sm[u]! + sm[v]!;
    if (!b.bridge) continue;
    // Moment of the subtree's forces about the seam midpoint.
    const mom = sm[v]! - (b.mx * sy[v]! - b.my * sx[v]!);
    const lever = mom / LEVER;
    // The seam holds the subtree with minus its sum: b gets -S from a when the subtree is b's side, +S when it is a's.
    const sign = v === b.ib ? -1 : 1;
    b.raw = seamLoad(sign * sx[v]!, sign * sy[v]!, b.nx, b.ny, lever);
  }
}

/** Fatigue added in `dt` at a load ratio (x^4, never Math.pow); none at or under the rating. */
export function fatigueStep(ratio: number, dt: number): number {
  if (ratio <= 1) return 0;
  const r2 = ratio * ratio;
  return dt * FATIGUE_RATE * r2 * r2;
}

/** Carries each seam's averaged load from an old graph into a new one (rebuilt after a split), by its two parts. */
export function carryLoads(from: RobotGraph, to: RobotGraph): void {
  const old = new Map<PartInstance, Map<PartInstance, number>>();
  for (const g of from.groups) {
    for (const b of g.bonds) {
      let m = old.get(b.a);
      if (!m) old.set(b.a, (m = new Map()));
      m.set(b.b, b.load);
    }
  }
  for (const g of to.groups) for (const b of g.bonds) b.load = old.get(b.a)?.get(b.b) ?? 0;
}

/**
 * Fork 4 A: a heal mends cracks. A part healed by `gained` (a share of its full health) takes the same off the fatigue
 * of every seam it is on. Nothing to do when no seam has any (the structure rule off).
 */
export function mendSeams(robot: Robot, part: PartInstance, gained: number): void {
  if (!(gained > 0)) return;
  const mend = (m: Map<string, number>, key: string): void => {
    const f = m.get(key);
    if (f === undefined) return;
    const left = f - gained;
    if (left > 0) m.set(key, left);
    else m.delete(key);
  };
  if (!part.strain) return;
  for (const key of [...part.strain.keys()]) {
    mend(part.strain, key);
    const q = robot.parts.get(key)?.strain;
    if (q) mend(q, part.id);
  }
}

/** The worst crack (seam fatigue, 0 to 1) on a part's seams; 0 with the structure rule off. */
export function crackOf(part: PartInstance): number {
  let worst = 0;
  if (part.strain) for (const f of part.strain.values()) if (f > worst) worst = f;
  return worst;
}

/** The fatigue key of a bond: the two part ids in order. */
export function bondKey(b: Bond): string {
  return b.a.id < b.b.id ? `${b.a.id}|${b.b.id}` : `${b.b.id}|${b.a.id}`;
}

/** A seam as the builder's X-ray draws it: blueprint cells (meters), its normal, load over rating. */
export interface StaticSeam {
  a: string;
  b: string;
  x: number;
  y: number;
  nx: number;
  ny: number;
  ratio: number;
}

/**
 * The structure rule's solve for a blueprint standing still on the bench: the robot in free flight with every
 * thruster and propeller at full throttle (a def with `acts` and `behaviorConfig.maxForce`), each body group alone.
 * For the builder's X-ray and `show --stress`. Undefined when the blueprint does not assemble.
 */
export function staticStress(bp: Blueprint, registry: PartRegistry): StaticSeam[] | undefined {
  let plan;
  try {
    plan = assemble(bp, registry);
  } catch {
    return undefined;
  }
  const byId = new Map(bp.parts.map((p) => [p.id, p]));
  const parts = new Map<string, PartInstance>();
  const groups: Robot['groups'] = [];
  for (const g of plan.groups) {
    const origin = byId.get(g.originId);
    if (!origin) continue;
    for (const id of g.partIds) {
      const p = byId.get(id);
      if (!p || !registry.has(p.part)) continue;
      const def = registry.get(p.part);
      parts.set(id, { id, def, x: p.x, y: p.y, rot: p.rot, tags: p.tags, health: def.health, group: groups.length, localX: p.x - origin.x, localY: p.y - origin.y, ...(p.size ? { footprint: footprintOf(def, p.size) } : {}) } as PartInstance);
    }
    groups.push({ index: groups.length, bodyId: 0, originId: g.originId, partIds: g.partIds.filter((id) => parts.has(id)) });
  }
  const graph = buildGraph({ parts, groups, version: 0, chunks: [] } as unknown as Robot);
  const out: StaticSeam[] = [];
  graph.groups.forEach((gg, gi) => {
    fullThrust(gg);
    const origin = byId.get(groups[gi]?.originId ?? '');
    for (const b of gg.bonds) out.push({ a: b.a.id, b: b.b.id, x: (origin?.x ?? 0) + b.mx, y: (origin?.y ?? 0) + b.my, nx: b.nx, ny: b.ny, ratio: b.ratio });
  });
  return out;
}

/**
 * Every thruster of a group at full throttle, in the body frame, then the solve (the bench case). With `recoil`, every
 * gun and cannon fires at once too: its recoil impulse as a push back along its barrel over LOAD_SMOOTH (what a
 * mount must be built for).
 */
function fullThrust(gg: GroupGraph, recoil = false, only?: (i: number) => boolean): void {
  gg.nodes.forEach((p, i) => {
    if (only && !only(i)) return;
    const force = p.def.behavior === 'thrust' ? Number(p.def.behaviorConfig?.maxForce ?? 0) : 0;
    const kick = recoil ? Number(p.def.cannon?.recoil ?? p.def.gun?.recoil ?? 0) / LOAD_SMOOTH : 0;
    if (p.def.acts === undefined || !(force > 0 || kick > 0)) return;
    const d = DIR[rotateFace(p.def.acts, p.rot)];
    const f = (force > 0 ? force : 0) - (kick > 0 ? kick : 0);
    gg.fx[i] = (gg.fx[i] ?? 0) + d.x * f;
    gg.fy[i] = (gg.fy[i] ?? 0) + d.y * f;
  });
  solveGroup(gg, { angle: 0, w: 0, gravity: -9.81, cos: 1, sin: 0, dt: 1 });
}

/**
 * Rated as built: the first time a part is seen under the rule, its seams take a floor of BUILT_MARGIN times their
 * load with every thruster at full throttle and every gun's recoil at once, or only the thrusters on one side of the
 * middle (left, right, low, high: steering), or standing on its lowest row through a
 * landing of LANDING times its weight, whichever is more (the robot whole, as it is now). Kept on the part (`bondFloor`), so pieces
 * that break off keep theirs and a robot that lost parts is not rerated. Parts that already have floors are left alone.
 */
export function designFloors(robot: Robot): void {
  let fresh = false;
  for (const p of robot.parts.values()) if (p.bondFloor === undefined) fresh = true;
  if (!fresh) return;
  const graph = buildGraph(robot);
  const isNew = new Set<PartInstance>();
  for (const p of robot.parts.values()) {
    if (p.bondFloor === undefined) {
      p.bondFloor = new Map<string, number>();
      isNew.add(p);
    }
  }
  for (const gg of graph.groups) {
    if (gg.bonds.length === 0) continue;
    fullThrust(gg, true);
    const flying = gg.bonds.map((b) => b.load);
    // Steering: only the thrusters on one side of the middle at full (a robot turns by throttling one side).
    let mx = 0;
    let my = 0;
    for (let i = 0; i < gg.nodes.length; i++) {
      mx += gg.px[i] as number;
      my += gg.py[i] as number;
    }
    mx /= gg.nodes.length;
    my /= gg.nodes.length;
    const sides: ((i: number) => boolean)[] = [(i) => (gg.px[i] as number) < mx, (i) => (gg.px[i] as number) >= mx, (i) => (gg.py[i] as number) < my, (i) => (gg.py[i] as number) >= my];
    for (const side of sides) {
      fullThrust(gg, false, side);
      gg.bonds.forEach((b, e) => {
        if (b.load > (flying[e] as number)) flying[e] = b.load;
      });
    }
    // Standing on the ground: the lowest row of cells holds the whole group's weight, LANDING times over (a hard landing).
    let low = Infinity;
    let M = 0;
    for (let i = 0; i < gg.nodes.length; i++) {
      if ((gg.py[i] as number) < low) low = gg.py[i] as number;
      M += gg.mass[i] as number;
    }
    const feet: number[] = [];
    for (let i = 0; i < gg.nodes.length; i++) if ((gg.py[i] as number) < low + 0.5) feet.push(i);
    for (const i of feet) gg.fy[i] = (gg.fy[i] ?? 0) + (M * 9.81 * LANDING) / feet.length;
    solveGroup(gg, { angle: 0, w: 0, gravity: -9.81 * LANDING, cos: 1, sin: 0, dt: 1 });
    gg.bonds.forEach((b, e) => {
      if (!isNew.has(b.a) || !isNew.has(b.b)) return;
      const load = b.load > (flying[e] as number) ? b.load : (flying[e] as number);
      const floor = load * BUILT_MARGIN;
      b.a.bondFloor!.set(b.b.id, floor);
      b.b.bondFloor!.set(b.a.id, floor);
    });
  }
}

/** Raises each bond's rating to its built-for floor (seams on a `bondFuse` part, the shear pin, keep theirs). */
export function applyFloors(graph: RobotGraph): void {
  for (const gg of graph.groups) {
    for (const b of gg.bonds) {
      if (b.a.def.bondFuse === true || b.b.def.bondFuse === true) continue;
      const floor = b.a.bondFloor?.get(b.b.id) ?? 0;
      if (floor > b.rating) {
        b.rating = floor;
        b.ratio = b.rating > 0 ? b.load / b.rating : 0;
      }
    }
  }
}
