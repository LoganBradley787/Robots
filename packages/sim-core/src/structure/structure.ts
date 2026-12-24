/**
 * Stress: every seam between two parts of one rigid group carries a load, and a seam loaded past what it holds cracks
 * (fatigue) and snaps. Pure functions over plain arrays; the World records the forces and cuts the faces.
 *
 * Model: the method of sections with beam bending (Navier), the hand method of structural engineering, on the grid.
 * - Every cell gets a load: the outside forces on it (gravity, thrust and pushes where they were applied, contacts)
 *   less its mass times the acceleration the whole group gets from those forces (linear, angular, centripetal). So a
 *   falling robot is weightless, and a pushed one carries its tail through its neck. The loads sum to zero.
 * - Cut the group along any grid line. Every piece on one side of the cut is held to the rest only through its faces
 *   on that line, so those faces carry exactly the piece's total load: force and moment (statics, no guess). Every
 *   line, both sides, every piece: four union-find sweeps (top down, bottom up, left to right, right to left), so the
 *   cost is about the number of cells and faces, with no iterations.
 * - How the faces of one cut share that load is the one approximation: as in a beam (plane sections stay plane), the
 *   pull is even plus a straight-line share of the moment, so a cut's strength in bending grows as its width squared.
 *   A long 1-wide arm with an engine at the tip feels the most at its root; a wide waist shrugs it off.
 * - A face holds what the weaker of its two parts holds (`strengthOf`: by default its health times
 *   STRENGTH_PER_HEALTH, and less as it is damaged), in tension and in shear. Compression does not count: two parts
 *   pushed together hold anything here, crushing is crash damage's job.
 * - A seam's load ratio is its worst face's. At or under 1 nothing happens. Over 1 it tires as (ratio)^4 and snaps
 *   when tired out; past SNAP_NOW it snaps at once.
 * Everything in fixed order (parts in their robot's order, cells in part order, faces N E S W), Float64, no Math.pow.
 */

import type { Face, FootprintCell, PartDef, Rotation } from '../parts/types';
import type { Blueprint } from '../blueprint/types';
import type { PartRegistry } from '../parts/registry';
import { assemble } from '../assembly/assemble';
import { footprintOf } from '../parts/footprint';
import { rotateCell, rotateFace } from '../parts/faces';
import type { PartInstance, Robot } from '../world/Robot';

/** Fatigue per second at a load ratio of exactly 1 (and none at or under it). 150%: 4 s, 200%: 1.25 s. */
export const FATIGUE_RATE = 0.05;
/** A load ratio past this snaps the seam at once. */
export const SNAP_NOW = 2.5;
/** At most this many snaps per robot per solve, worst first; the rest wait, so big failures tear over a few frames. */
export const MAX_SNAPS = 8;
/**
 * Seconds a seam's load ratio is averaged over (an exponential average): a sustained load reads in full, a one-tick
 * impulse J (a cannon's recoil, a landing, a ram) reads as about J / LOAD_SMOOTH.
 */
export const LOAD_SMOOTH = 0.25;
/** Seconds a robot's seams settle after it appears (deployed, built, or broken off): solved and shown, nothing tires or snaps. */
export const SETTLE = 1;
/**
 * What a face holds, N, per point of a part's full health, when its def has no `bond`. A frame (60) holds 120 kN, an
 * armor plate (250) 500 kN, a booster (25) 50 kN, a propeller (15) 30 kN. A single face resists bending of a sixth of
 * that, N m (a frame: 20 kN m). At 2000 Anvil and Woodpecker hold at full throttle on the bench (86% and 79%) and a
 * thin wing under big engines still snaps; 2500 gained Anvil nothing in a fight (`notes/NEXT-stress.md`).
 */
export const STRENGTH_PER_HEALTH = 2000;
/**
 * Seconds a contact's push is spread over before it loads seams. The physics meets bodies as perfectly rigid, so a ram
 * or a landing is all delivered in one tick (a ram between titans read 250 kN on one armor seam); real hulls give and
 * spread it. A contact impulse J reads as a push of J / CONTACT_SPREAD fading over about that long; a steady contact
 * (standing on the ground) reads in full.
 */
export const CONTACT_SPREAD = 0.5;

/** One tick of contacts: this tick's (`kx`, `ky`) into the spread push (`hx`, `hy`), which joins the tick's forces. */
export function spreadContacts(g: GroupGraph, dt: number): void {
  const a = dt >= CONTACT_SPREAD ? 1 : dt / CONTACT_SPREAD;
  const { kx, ky, hx, hy, fx, fy } = g;
  for (let i = 0; i < kx.length; i++) {
    const x = (hx[i] as number) + ((kx[i] as number) - (hx[i] as number)) * a;
    const y = (hy[i] as number) + ((ky[i] as number) - (hy[i] as number)) * a;
    hx[i] = x;
    hy[i] = y;
    fx[i] = (fx[i] as number) + x;
    fy[i] = (fy[i] as number) + y;
    kx[i] = 0;
    ky[i] = 0;
  }
  const q = g.ground;
  q.hx += (q.kx - q.hx) * a;
  q.hy += (q.ky - q.hy) * a;
  q.hm += (q.km - q.hm) * a;
  q.fx += q.hx;
  q.fy += q.hy;
  q.fm += q.hm;
  q.kx = 0;
  q.ky = 0;
  q.km = 0;
}

/** How much further from the ground than the nearest cell a cell may be and still help carry the robot (m). */
export const GROUND_GAP = 0.1;

/**
 * Shares the ground's push over the cells resting on it. A rigid body on many touching points has no one right answer
 * for how much each carries. Rapier pushes evenly along a flat hull however its weight lies, and over a 180 m hull three
 * cells high that mismatch alone bends it past what it holds. A real hull settles until the ground carries what is
 * above it, so each cell starts from that (`base`: what it must push for the part of the robot over it to move with the
 * rest), and a straight line along the ground is added to reach the true total push `f` and balance point (`m` = the
 * sum of push times `x`). No cell pulls. So lying flat loads nothing, while what hangs over a ledge, or a hull landing
 * on one end, still bends. Returns each cell's share, in the order of `x`.
 */
export function shareGround(x: readonly number[], base: readonly number[], f: number, m: number): number[] {
  const out = x.map(() => 0);
  if (x.length === 0 || !(f > 0)) return out;
  let on = x.map((_, i) => i);
  while (on.length > 1) {
    let mean = 0;
    let short = f;
    let turn = m;
    for (const i of on) {
      mean += x[i] as number;
      short -= base[i] as number;
      turn -= (base[i] as number) * (x[i] as number);
    }
    mean /= on.length;
    let spread = 0;
    for (const i of on) spread += ((x[i] as number) - mean) * ((x[i] as number) - mean);
    if (spread < 1e-9) break;
    const a = short / on.length;
    const b = (turn - short * mean) / spread;
    const push = (i: number): number => (base[i] as number) + a + b * ((x[i] as number) - mean);
    const keep = on.filter((i) => push(i) >= 0);
    if (keep.length === on.length) {
      for (const i of on) out[i] = push(i);
      return out;
    }
    on = keep;
  }
  // All of it over one spot (or the balance point is past the last cell): the cell nearest it.
  const at = m / f;
  let best = 0;
  for (let i = 1; i < x.length; i++) if (Math.abs((x[i] as number) - at) < Math.abs((x[best] as number) - at)) best = i;
  out[best] = f;
  return out;
}

/** Solves at least between remaking a group's sweep plans after parts are gone (0.5 s at STRIDE 6). */
export const REPLAN = 5;
/**
 * Solve every this many ticks (10 a second), with the forces of those ticks averaged, staggered by robot id. A titan
 * duel spends about a quarter less time than at 3; loads are averaged over 0.25 s anyway.
 */
export const STRIDE = 6;

/** A part's full face strength (N): its def's `bond`, else its health times STRENGTH_PER_HEALTH. */
export function bondOf(def: PartDef): number {
  return def.bond ?? STRENGTH_PER_HEALTH * def.health;
}

/**
 * The share of its full strength a face keeps however hurt its part is. Repair makes a part at 1 percent health: at no
 * floor a wall being rebuilt under fire was torn off again within a second or two (Anvil, 90 s: 53 of its 133 snaps
 * were on parts it had just made, 7 of 27 with this).
 */
export const HURT_HOLDS = 0.25;

/** What a face on this part holds now (N): from its full strength down to `HURT_HOLDS` of it as its health goes. */
export function strengthOf(p: PartInstance): number {
  const full = bondOf(p.def);
  if (!(p.def.health > 0)) return full;
  const share = p.health / p.def.health;
  return full * (HURT_HOLDS + (1 - HURT_HOLDS) * (share > 1 ? 1 : share > 0 ? share : 0));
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
  /** Number of faces in the seam. */
  faces: number;
  /** What each face holds now, N (the weaker part's `strengthOf`), set on every solve. */
  rating: number;
  /** Seam midpoint in body frame (m) and its direction (unit normal from a to b, of its first face). */
  mx: number;
  my: number;
  nx: number;
  ny: number;
  /** Where part `a` was in the body frame when the graph was built (views follow a seam into a rebuilt body by it). */
  ax: number;
  ay: number;
  /** Load on its worst face, N (ratio times rating), the raw ratio of the last solve, and the averaged ratio. */
  load: number;
  raw: number;
  ratio: number;
  /** Past its limit but left for a later solve (more than MAX_SNAPS at once): looked at again then. */
  due?: boolean;
}

/** A rigid group's seams, cells and faces. */
export interface GroupGraph {
  group: number;
  nodes: PartInstance[];
  /** Node (part) centers in body frame, and masses. */
  px: Float64Array;
  py: Float64Array;
  mass: Float64Array;
  bonds: Bond[];
  /** Cells: body-frame position (whole meters), node, mass. */
  cx: Int32Array;
  cy: Int32Array;
  cnode: Int32Array;
  cmass: Float64Array;
  /** Each node's cells. */
  nodeCells: number[][];
  /** Cell by body-frame cell (`cellKey`), node by part id. */
  cellAt: Map<number, number>;
  idNode: Map<string, number>;
  /** Faces: low cell, high cell (above or to the right), whether it lies on a horizontal line, bond (-1: inside one part). */
  fu: Int32Array;
  fv: Int32Array;
  fh: Uint8Array;
  fbond: Int32Array;
  /** Whether a face still holds (both its parts alive), and whether each node's part is gone (`pruneGone`). */
  falive: Uint8Array;
  gone: Uint8Array;
  /** Per bond: its two nodes, and this solve's face strength and raw ratio (typed arrays for the hot loops). */
  bondA: Int32Array;
  bondB: Int32Array;
  bondT: Float64Array;
  bondRaw: Float64Array;
  /** Per node: its part's face strength this solve. */
  nodeStrength: Float64Array;
  /** Seams over what they hold after the last solve (none: nothing can tire), and whether some snap is still due. */
  over: number;
  due?: boolean;
  /** Per node: whether one of its cells is on the outside of the group (has an empty neighbor), so it can touch things. */
  outer: Uint8Array;
  /** The two sweep layouts (horizontal lines, vertical lines). */
  sweeps: [SweepLayout, SweepLayout];
  /**
   * The four sweeps' plans for the current shape, made on the first solve. When parts are gone (`pruneGone`) they are
   * remade, but at most every REPLAN solves: until then a dead part's cells weigh nothing and its faces hold nothing,
   * only the pieces' outlines are a little out of date.
   */
  plans?: SweepPlan[];
  stale: boolean;
  planAge: number;
  /** Outside forces since the last solve, per cell (world frame, N; filled by the World, reset after each solve). */
  fx: Float64Array;
  fy: Float64Array;
  /** Contact forces this tick (`kx`, `ky`) and as spread over CONTACT_SPREAD (`hx`, `hy`), per cell, world frame (`spreadContacts`). */
  kx: Float64Array;
  ky: Float64Array;
  hx: Float64Array;
  hy: Float64Array;
  /**
   * The ground's push on the group: this tick's (`kx`, `ky`, and `km`, its upward push times how far right of the body's
   * middle it acts), as spread over CONTACT_SPREAD (`hx`, `hy`, `hm`), summed since the last solve (`fx`, `fy`, `fm`),
   * and the cell it was last on. Shared over the cells on the ground at the solve (`shareGround`).
   */
  ground: { kx: number; ky: number; km: number; hx: number; hy: number; hm: number; fx: number; fy: number; fm: number; cell: number };
}

/** Cells in layers (rows or columns) and the faces between neighboring layers, for one direction of cut. */
interface SweepLayout {
  /** Across horizontal lines (layers are rows, by y) or vertical lines (layers are columns, by x). */
  horizontal: boolean;
  /** Layer coordinate, ascending. */
  value: Int32Array;
  /** Cells of layer k: cells[cellStart[k] .. cellStart[k + 1]). */
  cellStart: Int32Array;
  cells: Int32Array;
  /** Faces inside layer k (joining cells of one layer). */
  joinStart: Int32Array;
  joins: Int32Array;
  /** Faces on the line between layer k and layer k + 1 (only when their coordinates differ by 1). */
  crossStart: Int32Array;
  cross: Int32Array;
}

export interface RobotGraph {
  version: number;
  chunks: unknown;
  /** The robot's part count when last pruned (`pruneGone`). */
  size: number;
  groups: GroupGraph[];
}

/** A body-frame cell's number (whole meters from the body's origin cell, -16384 to 16383: a small integer, fast in a Map). */
export function cellKey(x: number, y: number): number {
  return (x + 16384) * 32768 + (y + 16384);
}

const LOW_FACES: readonly Face[] = ['N', 'E'];
const DIR: Readonly<Record<Face, { x: number; y: number }>> = { N: { x: 0, y: 1 }, E: { x: 1, y: 0 }, S: { x: 0, y: -1 }, W: { x: -1, y: 0 } };
const OPP: Readonly<Record<Face, Face>> = { N: 'S', E: 'W', S: 'N', W: 'E' };

/** A part's cells after its turn: blueprint cell and attaching faces (less cut ones). */
const BIT: Readonly<Record<Face, number>> = { N: 1, E: 2, S: 4, W: 8 };
/** A footprint after a turn, as cell offsets and attaching faces (a bit mask, N E S W), kept per footprint and turn. */
const turned = new WeakMap<readonly FootprintCell[], Map<number, { dx: number; dy: number; mask: number }[]>>();
function turnedCells(fp: readonly FootprintCell[], rot: number): { dx: number; dy: number; mask: number }[] {
  let byRot = turned.get(fp);
  if (!byRot) turned.set(fp, (byRot = new Map()));
  let cells = byRot.get(rot);
  if (!cells) {
    cells = fp.map((fc) => {
      const off = rotateCell(fc, rot as Rotation);
      let mask = 0;
      for (const f of fc.faces) mask |= BIT[rotateFace(f, rot as Rotation)];
      return { dx: off.x, dy: off.y, mask };
    });
    byRot.set(rot, cells);
  }
  return cells;
}

/** A part's cells after its turn: offset from its own cell and attaching faces (a bit mask, less cut ones). */
function cellsOf(p: PartInstance): { dx: number; dy: number; mask: number }[] {
  const cells = turnedCells(p.footprint ?? p.def.footprint, p.rot);
  const gone = p.cut;
  if (!gone || gone.length === 0) return cells;
  let cut = 0;
  for (const f of gone) cut |= BIT[f];
  return cells.map((c) => ({ dx: c.dx, dy: c.dy, mask: c.mask & ~cut }));
}

/** Builds every group's graph for a robot (parts in the robot's order). */
export function buildGraph(robot: Robot): RobotGraph {
  const groups: GroupGraph[] = [];
  for (const g of robot.groups) {
    const nodes: PartInstance[] = [];
    for (const id of g.partIds) {
      const p = robot.parts.get(id);
      if (p) nodes.push(p);
    }
    groups.push(buildGroup(g.index, nodes));
  }
  return { version: robot.version, chunks: robot.chunks, size: robot.parts.size, groups };
}

/**
 * Parts destroyed since the graph was built (gone from the robot without a rebuild) stop holding anything: their cells
 * weigh nothing and their faces are gone. Cheap (a pass over nodes and faces), run when the part count changed.
 */
export function pruneGone(graph: RobotGraph, robot: Robot): void {
  if (graph.size === robot.parts.size) return;
  graph.size = robot.parts.size;
  for (const g of graph.groups) {
    let changed = false;
    g.nodes.forEach((p, i) => {
      if (g.gone[i] === 1 || robot.parts.get(p.id) === p) return;
      g.gone[i] = 1;
      changed = true;
      for (const c of g.nodeCells[i] ?? []) g.cmass[c] = 0;
    });
    if (!changed) continue;
    g.stale = true;
    for (let f = 0; f < g.fu.length; f++) {
      if (g.gone[g.cnode[g.fu[f] as number] as number] === 1 || g.gone[g.cnode[g.fv[f] as number] as number] === 1) g.falive[f] = 0;
    }
    for (const b of g.bonds) {
      if (g.gone[b.ia] === 1 || g.gone[b.ib] === 1) {
        b.raw = 0;
        b.ratio = 0;
        b.load = 0;
      }
    }
  }
}

function buildGroup(group: number, nodes: PartInstance[]): GroupGraph {
  const n = nodes.length;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const mass = new Float64Array(n);
  const cxs: number[] = [];
  const cys: number[] = [];
  const cnodes: number[] = [];
  const cmass: number[] = [];
  const cfaces: number[] = [];
  const nodeCells: number[][] = [];
  const cellAt = new Map<number, number>();
  const idNode = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const p = nodes[i] as PartInstance;
    const cells = cellsOf(p);
    const mine: number[] = [];
    let sx = 0;
    let sy = 0;
    for (const c of cells) {
      const x = p.localX + c.dx;
      const y = p.localY + c.dy;
      const k = cellKey(x, y);
      if (cellAt.has(k)) continue; // overlapping cells (should not happen): first part keeps it
      const ci = cxs.length;
      cellAt.set(k, ci);
      cxs.push(x);
      cys.push(y);
      cnodes.push(i);
      cmass.push(0);
      cfaces.push(c.mask);
      mine.push(ci);
      sx += x;
      sy += y;
    }
    for (const ci of mine) cmass[ci] = p.def.mass / mine.length;
    nodeCells.push(mine);
    idNode.set(p.id, i);
    px[i] = mine.length > 0 ? sx / mine.length : p.localX;
    py[i] = mine.length > 0 ? sy / mine.length : p.localY;
    mass[i] = p.def.mass;
  }
  const nc = cxs.length;
  const fu: number[] = [];
  const fv: number[] = [];
  const fh: number[] = [];
  const fbond: number[] = [];
  const byPair = new Map<number, number>();
  const bonds: Bond[] = [];
  for (let ci = 0; ci < nc; ci++) {
    const i = cnodes[ci] as number;
    const faces = cfaces[ci] as number;
    for (const f of LOW_FACES) {
      // Each face once, from its low cell (N and E).
      const d = DIR[f];
      const cj = cellAt.get(cellKey((cxs[ci] as number) + d.x, (cys[ci] as number) + d.y));
      if (cj === undefined) continue;
      const j = cnodes[cj] as number;
      // A part's own cells always hold together: its def only lists the faces other parts attach to (a fab bay, a drill).
      if (j !== i && ((faces & BIT[f]) === 0 || ((cfaces[cj] as number) & BIT[OPP[f]]) === 0)) continue;
      let bond = -1;
      if (j !== i) {
        const lo = i < j ? i : j;
        const hi = i < j ? j : i;
        const pk = lo * n + hi;
        const known = byPair.get(pk);
        const pa = nodes[lo] as PartInstance;
        const pb = nodes[hi] as PartInstance;
        // Normal from a (lo) to b (hi).
        const sign = lo === i ? 1 : -1;
        const smallA = (nodeCells[lo] as number[]).length <= (nodeCells[hi] as number[]).length;
        const cutFace = smallA ? (lo === i ? f : OPP[f]) : lo === i ? OPP[f] : f;
        if (known === undefined) {
          bond = bonds.length;
          byPair.set(pk, bond);
          bonds.push({ a: pa, b: pb, ia: lo, ib: hi, cutPart: smallA ? pa : pb, cutFaces: [cutFace], faces: 0, rating: 0, mx: 0, my: 0, nx: sign * d.x, ny: sign * d.y, ax: pa.localX, ay: pa.localY, load: 0, raw: 0, ratio: 0 });
        } else bond = known;
        const b = bonds[bond] as Bond;
        if (!b.cutFaces.includes(cutFace)) b.cutFaces.push(cutFace);
        b.faces += 1;
        b.mx += (cxs[ci] as number) + 0.5 * d.x;
        b.my += (cys[ci] as number) + 0.5 * d.y;
      }
      fu.push(ci);
      fv.push(cj);
      fh.push(f === 'N' ? 1 : 0);
      fbond.push(bond);
    }
  }
  for (const b of bonds) {
    b.mx /= b.faces;
    b.my /= b.faces;
    b.rating = Math.min(strengthOf(b.a), strengthOf(b.b));
  }
  const cx = Int32Array.from(cxs);
  const cy = Int32Array.from(cys);
  const ffu = Int32Array.from(fu);
  const ffv = Int32Array.from(fv);
  const ffh = Uint8Array.from(fh);
  const sweeps: [SweepLayout, SweepLayout] = [layout(true, cx, cy, ffu, ffh), layout(false, cx, cy, ffu, ffh)];
  return { group, nodes, px, py, mass, bonds, cx, cy, cnode: Int32Array.from(cnodes), cmass: Float64Array.from(cmass), nodeCells, cellAt, idNode, fu: ffu, fv: ffv, fh: ffh, fbond: Int32Array.from(fbond), falive: new Uint8Array(fbond.length).fill(1), gone: new Uint8Array(n), stale: false, planAge: 0, bondA: Int32Array.from(bonds.map((b) => b.ia)), bondB: Int32Array.from(bonds.map((b) => b.ib)), bondT: new Float64Array(bonds.length), bondRaw: new Float64Array(bonds.length), nodeStrength: new Float64Array(n), over: 0, outer: outerNodes(nodeCells, cxs, cys, cellAt), sweeps, fx: new Float64Array(nc), fy: new Float64Array(nc), kx: new Float64Array(nc), ky: new Float64Array(nc), hx: new Float64Array(nc), hy: new Float64Array(nc), ground: { kx: 0, ky: 0, km: 0, hx: 0, hy: 0, hm: 0, fx: 0, fy: 0, fm: 0, cell: 0 } };
}

/** Nodes with a cell that has an empty neighbor (no cell of the group there): only these can touch anything. */
function outerNodes(nodeCells: number[][], cx: number[], cy: number[], cellAt: Map<number, number>): Uint8Array {
  const out = new Uint8Array(nodeCells.length);
  nodeCells.forEach((cells, i) => {
    for (const c of cells) {
      const x = cx[c] as number;
      const y = cy[c] as number;
      if (!cellAt.has(cellKey(x + 1, y)) || !cellAt.has(cellKey(x - 1, y)) || !cellAt.has(cellKey(x, y + 1)) || !cellAt.has(cellKey(x, y - 1))) {
        out[i] = 1;
        return;
      }
    }
  });
  return out;
}

/** Lays out cells by row (horizontal lines) or by column (vertical lines). */
function layout(horizontal: boolean, cx: Int32Array, cy: Int32Array, fu: Int32Array, fh: Uint8Array): SweepLayout {
  const coord = horizontal ? cy : cx;
  const nc = coord.length;
  // Cells by coordinate, then index (a counting sort: coordinates span a few hundred meters at most).
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < nc; i++) {
    const v = coord[i] as number;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = nc > 0 ? hi - lo + 1 : 0;
  const count = new Int32Array(span + 1);
  for (let i = 0; i < nc; i++) count[(coord[i] as number) - lo + 1] = (count[(coord[i] as number) - lo + 1] as number) + 1;
  for (let k = 1; k <= span; k++) count[k] = (count[k] as number) + (count[k - 1] as number);
  const order: number[] = new Array<number>(nc);
  for (let i = 0; i < nc; i++) {
    const at = (coord[i] as number) - lo;
    order[count[at] as number] = i;
    count[at] = (count[at] as number) + 1;
  }
  const values: number[] = [];
  const cellStart: number[] = [];
  const layerOf = new Int32Array(nc);
  for (let k = 0; k < order.length; k++) {
    const c = order[k] as number;
    const v = coord[c] as number;
    if (values.length === 0 || values[values.length - 1] !== v) {
      values.push(v);
      cellStart.push(k);
    }
    layerOf[c] = values.length - 1;
  }
  cellStart.push(order.length);
  const L = values.length;
  const joinLists: number[][] = [];
  const crossLists: number[][] = [];
  for (let k = 0; k < L; k++) {
    joinLists.push([]);
    crossLists.push([]);
  }
  for (let f = 0; f < fu.length; f++) {
    const k = layerOf[fu[f] as number] as number;
    // A face on a horizontal line (fh 1) crosses rows; across columns it joins cells of one column, and the other way.
    const crosses = (fh[f] === 1) === horizontal;
    (crosses ? crossLists : joinLists)[k]!.push(f);
  }
  const csr = (lists: number[][]): { start: Int32Array; items: Int32Array } => {
    const start = new Int32Array(lists.length + 1);
    const items: number[] = [];
    lists.forEach((l, k) => {
      start[k] = items.length;
      for (const x of l) items.push(x);
    });
    start[lists.length] = items.length;
    return { start, items: Int32Array.from(items) };
  };
  const j = csr(joinLists);
  const c = csr(crossLists);
  return { horizontal, value: Int32Array.from(values), cellStart: Int32Array.from(cellStart), cells: Int32Array.from(order), joinStart: j.start, joins: j.items, crossStart: c.start, cross: c.items };
}

/** The body state a solve needs. Positions are body frame. */
export interface GroupMotion {
  /** Angular velocity, rad/s. */
  w: number;
  /** Gravity, m/s^2 (world y). */
  gravity: number;
  /** The body's angle as cos and sin. */
  cos: number;
  sin: number;
  /** Seconds since the last solve (the forces in `fx`, `fy` are summed over this many `ticks`). */
  dt: number;
  ticks: number;
}

/** Scratch arrays reused between solves (sized up as needed). Solves are synchronous, so one set is enough. */
const scratch = {
  n: 0,
  lx: new Float64Array(0),
  ly: new Float64Array(0),
  parent: new Int32Array(0),
  size: new Int32Array(0),
  sfx: new Float64Array(0),
  sfy: new Float64Array(0),
  smo: new Float64Array(0),
  secN: new Float64Array(0),
  secS1: new Float64Array(0),
  secS2: new Float64Array(0),
  stamp: new Int32Array(0),
  nf: 0,
  faceU: new Float64Array(0),
  faceT: new Float64Array(0),
};

function ensure(nc: number, nf: number): void {
  if (scratch.n < nc) {
    const n = nc * 2;
    scratch.n = n;
    scratch.lx = new Float64Array(n);
    scratch.ly = new Float64Array(n);
    scratch.parent = new Int32Array(n);
    scratch.size = new Int32Array(n);
    scratch.sfx = new Float64Array(n);
    scratch.sfy = new Float64Array(n);
    scratch.smo = new Float64Array(n);
    scratch.secN = new Float64Array(n);
    scratch.secS1 = new Float64Array(n);
    scratch.secS2 = new Float64Array(n);
    scratch.stamp = new Int32Array(n);
  }
  if (scratch.nf < nf) {
    const n = nf * 2;
    scratch.nf = n;
    scratch.faceU = new Float64Array(n);
    scratch.faceT = new Float64Array(n);
  }
}

function find(parent: Int32Array, c: number): number {
  let r = c;
  while (parent[r] !== r) r = parent[r] as number;
  // Path compression.
  let x = c;
  while (parent[x] !== r) {
    const nx = parent[x] as number;
    parent[x] = r;
    x = nx;
  }
  return r;
}

/**
 * Solves one group's seams from its recorded outside forces (`fx`, `fy`: world frame, summed over `m.ticks` ticks)
 * plus gravity. Sets every bond's `raw`, `ratio` (averaged over LOAD_SMOOTH), `rating` and `load`. Forces are reset.
 */
export function solveGroup(g: GroupGraph, m: GroupMotion): void {
  const nc = g.cx.length;
  const nf = g.fu.length;
  if (nc === 0) return;
  ensure(nc, nf);
  const { lx, ly, faceU, faceT } = scratch;
  const { cx, cy, cmass, fx, fy } = g;
  const c = m.cos;
  const s = m.sin;
  const per = m.ticks > 0 ? 1 / m.ticks : 1;
  let M = 0;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < nc; i++) {
    const wx = (fx[i] as number) * per;
    const wy = (fy[i] as number) * per + (cmass[i] as number) * m.gravity;
    lx[i] = c * wx + s * wy;
    ly[i] = -s * wx + c * wy;
    const mi = cmass[i] as number;
    M += mi;
    mx += mi * (cx[i] as number);
    my += mi * (cy[i] as number);
  }
  fx.fill(0);
  fy.fill(0);
  if (!(M > 0)) return;
  mx /= M;
  my /= M;
  let Fx = 0;
  let Fy = 0;
  let T = 0;
  let I = 0;
  for (let i = 0; i < nc; i++) {
    const rx = (cx[i] as number) - mx;
    const ry = (cy[i] as number) - my;
    Fx += lx[i] as number;
    Fy += ly[i] as number;
    T += rx * (ly[i] as number) - ry * (lx[i] as number);
    I += (cmass[i] as number) * (rx * rx + ry * ry);
  }
  const ax = Fx / M;
  const ay = Fy / M;
  const alpha = I > 1e-9 ? T / I : 0;
  const w2 = m.w * m.w;
  // d'Alembert: force less m * (a + alpha x r - w^2 r). The loads now sum to zero, force and moment.
  for (let i = 0; i < nc; i++) {
    const rx = (cx[i] as number) - mx;
    const ry = (cy[i] as number) - my;
    const mi = cmass[i] as number;
    lx[i] = (lx[i] as number) - mi * (ax - alpha * ry - w2 * rx);
    ly[i] = (ly[i] as number) - mi * (ay + alpha * rx - w2 * ry);
  }
  // Each face's strength now (its bond's weaker part), and nothing measured yet. Strengths once per part.
  const nn = g.nodes.length;
  const ns = g.nodeStrength;
  for (let i = 0; i < nn; i++) ns[i] = g.gone[i] === 1 ? 0 : strengthOf(g.nodes[i] as PartInstance);
  const nb = g.bonds.length;
  const { bondA, bondB, bondT, bondRaw } = g;
  for (let e = 0; e < nb; e++) {
    const sa = ns[bondA[e] as number] as number;
    const sb = ns[bondB[e] as number] as number;
    bondT[e] = sa < sb ? sa : sb;
    bondRaw[e] = 0;
  }
  for (let f = 0; f < nf; f++) {
    const bi = g.fbond[f] as number;
    faceT[f] = bi < 0 ? 0 : (bondT[bi] as number);
    faceU[f] = 0;
  }
  g.planAge += 1;
  if (g.stale && g.planAge >= REPLAN) {
    delete g.plans;
    g.stale = false;
  }
  if (!g.plans) g.planAge = 0;
  g.plans ??= [planSweep(g, g.sweeps[0], true), planSweep(g, g.sweeps[0], false), planSweep(g, g.sweeps[1], true), planSweep(g, g.sweeps[1], false)];
  for (const plan of g.plans) runPlan(g, plan);
  const k = m.dt >= LOAD_SMOOTH ? 1 : m.dt / LOAD_SMOOTH;
  for (let f = 0; f < nf; f++) {
    const bi = g.fbond[f] as number;
    if (bi >= 0 && (faceU[f] as number) > (bondRaw[bi] as number)) bondRaw[bi] = faceU[f] as number;
  }
  let over = 0;
  for (let e = 0; e < nb; e++) {
    const b = g.bonds[e] as Bond;
    b.rating = bondT[e] as number;
    b.raw = bondRaw[e] as number;
    b.ratio += (b.raw - b.ratio) * k;
    b.load = b.ratio * b.rating;
    if (b.ratio > 1) over += 1;
  }
  g.over = over;
}

/**
 * A sweep's plan: what one sweep does that depends only on the shape, recorded once per shape (`planSweep`) and
 * replayed on every solve (`runPlan`). Layers are added one at a time in order (`up`: lowest first, so the free bodies
 * are the pieces below each line; else highest first, the pieces above); `merges` are the union-find's joins in order
 * (root `a` takes root `b`'s sums), and after each layer `evals` are the faces on the next line with their piece's
 * root and section (faces, middle, second moment).
 */
interface SweepPlan {
  horizontal: boolean;
  /** The normal from the line into the free body (+1 or -1 along the axis) and t x n. */
  nrm: number;
  kappa: number;
  mergeA: Int32Array;
  mergeB: Int32Array;
  /** Per step, where its merges and its evals start (length steps + 1). */
  stepMerge: Int32Array;
  stepEval: Int32Array;
  evFace: Int32Array;
  evRoot: Int32Array;
  evN: Float64Array;
  evMid: Float64Array;
  evInertia: Float64Array;
  evPos: Float64Array;
  evLine: Float64Array;
}

function planSweep(g: GroupGraph, lay: SweepLayout, up: boolean): SweepPlan {
  const nc = g.cx.length;
  ensure(nc, g.fu.length);
  const { parent, size, secN, secS1, secS2, stamp } = scratch;
  const { cx, cy, fu, fv, falive } = g;
  for (let i = 0; i < nc; i++) {
    parent[i] = i;
    size[i] = 1;
    stamp[i] = 0;
  }
  const mergeA: number[] = [];
  const mergeB: number[] = [];
  const union = (a: number, b: number): void => {
    let ra = find(parent, a);
    let rb = find(parent, b);
    if (ra === rb) return;
    if ((size[ra] as number) < (size[rb] as number) || ((size[ra] as number) === (size[rb] as number) && rb < ra)) {
      const t = ra;
      ra = rb;
      rb = t;
    }
    parent[rb] = ra;
    size[ra] = (size[ra] as number) + (size[rb] as number);
    mergeA.push(ra);
    mergeB.push(rb);
  };
  const L = lay.value.length;
  const h = lay.horizontal;
  const nrm = up ? -1 : 1;
  const stepMerge: number[] = [];
  const stepEval: number[] = [];
  const evFace: number[] = [];
  const evRoot: number[] = [];
  const evN: number[] = [];
  const evMid: number[] = [];
  const evInertia: number[] = [];
  const evPos: number[] = [];
  const evLine: number[] = [];
  let st = 0;
  for (let step = 0; step < L; step++) {
    stepMerge.push(mergeA.length);
    stepEval.push(evFace.length);
    const k = up ? step : L - 1 - step;
    for (let q = lay.joinStart[k] as number; q < (lay.joinStart[k + 1] as number); q++) {
      const f = lay.joins[q] as number;
      if (falive[f] === 1) union(fu[f] as number, fv[f] as number);
    }
    const prev = up ? k - 1 : k;
    if (step > 0 && prev >= 0 && prev < L - 1) {
      for (let q = lay.crossStart[prev] as number; q < (lay.crossStart[prev + 1] as number); q++) {
        const f = lay.cross[q] as number;
        if (falive[f] === 1) union(fu[f] as number, fv[f] as number);
      }
    }
    const ahead = up ? k : k - 1;
    if (ahead < 0 || ahead >= L - 1) continue;
    if ((lay.value[ahead + 1] as number) - (lay.value[ahead] as number) !== 1) continue;
    const q0 = lay.crossStart[ahead] as number;
    const q1 = lay.crossStart[ahead + 1] as number;
    const line = (lay.value[ahead] as number) + 0.5;
    st += 1;
    for (let q = q0; q < q1; q++) {
      const f = lay.cross[q] as number;
      if (falive[f] !== 1) continue;
      const cell = up ? (fu[f] as number) : (fv[f] as number);
      const r = find(parent, cell);
      const pos = h ? (cx[cell] as number) : (cy[cell] as number);
      if (stamp[r] !== st) {
        stamp[r] = st;
        secN[r] = 0;
        secS1[r] = 0;
        secS2[r] = 0;
      }
      secN[r] = (secN[r] as number) + 1;
      secS1[r] = (secS1[r] as number) + pos;
      secS2[r] = (secS2[r] as number) + pos * pos;
    }
    for (let q = q0; q < q1; q++) {
      const f = lay.cross[q] as number;
      // Faces inside one part carry load (they are in the section) but never break: not evaluated.
      if (falive[f] !== 1 || (g.fbond[f] as number) < 0) continue;
      const cell = up ? (fu[f] as number) : (fv[f] as number);
      const r = find(parent, cell);
      const n = secN[r] as number;
      const mid = (secS1[r] as number) / n;
      let inertia = (secS2[r] as number) - n * mid * mid;
      if (inertia < 0) inertia = 0;
      evFace.push(f);
      evRoot.push(r);
      evN.push(n);
      evMid.push(mid);
      evInertia.push(inertia + n / 12);
      evPos.push(h ? (cx[cell] as number) : (cy[cell] as number));
      evLine.push(line);
    }
  }
  stepMerge.push(mergeA.length);
  stepEval.push(evFace.length);
  return {
    horizontal: h,
    nrm,
    kappa: h ? nrm : -nrm,
    mergeA: Int32Array.from(mergeA),
    mergeB: Int32Array.from(mergeB),
    stepMerge: Int32Array.from(stepMerge),
    stepEval: Int32Array.from(stepEval),
    evFace: Int32Array.from(evFace),
    evRoot: Int32Array.from(evRoot),
    evN: Float64Array.from(evN),
    evMid: Float64Array.from(evMid),
    evInertia: Float64Array.from(evInertia),
    evPos: Float64Array.from(evPos),
    evLine: Float64Array.from(evLine),
  };
}

/** Replays a plan with this solve's loads (`scratch.lx`, `ly`): each face's share of its piece's load, worst kept in `faceU`. */
function runPlan(g: GroupGraph, plan: SweepPlan): void {
  const { lx, ly, sfx, sfy, smo, faceU, faceT } = scratch;
  const { cx, cy } = g;
  const nc = cx.length;
  for (let i = 0; i < nc; i++) {
    const x = lx[i] as number;
    const y = ly[i] as number;
    sfx[i] = x;
    sfy[i] = y;
    smo[i] = (cx[i] as number) * y - (cy[i] as number) * x;
  }
  const { mergeA, mergeB, stepMerge, stepEval, evFace, evRoot, evN, evMid, evInertia, evPos, evLine } = plan;
  const h = plan.horizontal;
  const nrm = plan.nrm;
  const kappa = plan.kappa;
  const steps = stepMerge.length - 1;
  for (let step = 0; step < steps; step++) {
    for (let q = stepMerge[step] as number; q < (stepMerge[step + 1] as number); q++) {
      const a = mergeA[q] as number;
      const b = mergeB[q] as number;
      sfx[a] = (sfx[a] as number) + (sfx[b] as number);
      sfy[a] = (sfy[a] as number) + (sfy[b] as number);
      smo[a] = (smo[a] as number) + (smo[b] as number);
    }
    for (let q = stepEval[step] as number; q < (stepEval[step + 1] as number); q++) {
      const f = evFace[q] as number;
      const T = faceT[f] as number;
      if (!(T > 0)) continue;
      const r = evRoot[q] as number;
      const n = evN[q] as number;
      const mid = evMid[q] as number;
      const inertia = evInertia[q] as number;
      const line = evLine[q] as number;
      const Fx = sfx[r] as number;
      const Fy = sfy[r] as number;
      // Moment of the piece's loads about the section's middle.
      const Mm = h ? (smo[r] as number) - (mid * Fy - line * Fx) : (smo[r] as number) - (line * Fy - mid * Fx);
      const Fn = h ? nrm * Fy : nrm * Fx;
      const Ft = h ? Fx : Fy;
      const pull = Fn / n + (kappa * Mm * ((evPos[q] as number) - mid)) / inertia + ((Mm < 0 ? -Mm : Mm) * 0.5) / inertia;
      const tension = pull > 0 ? pull : 0;
      const shear = Ft / n;
      const u = Math.sqrt(tension * tension + shear * shear) / T;
      if (u > (faceU[f] as number)) faceU[f] = u;
    }
  }
}


/** Fatigue added in `dt` at a load ratio (x^4, never Math.pow); none at or under 1. */
export function fatigueStep(ratio: number, dt: number): number {
  if (ratio <= 1) return 0;
  const r2 = ratio * ratio;
  return dt * FATIGUE_RATE * r2 * r2;
}

/** Carries each seam's averaged ratio from an old graph into a new one (rebuilt after a split), by its two parts. */
export function carryLoads(from: RobotGraph, to: RobotGraph): void {
  const old = new Map<PartInstance, Map<PartInstance, number>>();
  for (const g of from.groups) {
    for (const b of g.bonds) {
      let m = old.get(b.a);
      if (!m) old.set(b.a, (m = new Map()));
      m.set(b.b, b.ratio);
    }
  }
  for (const g of to.groups) {
    for (const b of g.bonds) {
      b.ratio = old.get(b.a)?.get(b.b) ?? 0;
      b.load = b.ratio * b.rating;
    }
  }
}

/**
 * A heal mends cracks. A part healed by `gained` (a share of its full health) takes the same off the fatigue of every
 * seam it is on. Nothing to do when no seam has any (the structure rule off).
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

/** A seam as the builder's X-ray draws it: blueprint cells (meters), its normal, load ratio. */
export interface StaticSeam {
  a: string;
  b: string;
  x: number;
  y: number;
  nx: number;
  ny: number;
  ratio: number;
  /** Faces and what each holds (N). */
  faces: number;
  rating: number;
}

/**
 * The structure rule's solve for a blueprint on the bench: the robot in free flight with every thruster and
 * propeller at full throttle (a def with `acts` and `behaviorConfig.maxForce`), each body group alone, whole and at
 * full health. For the builder's X-ray and `show --stress`. Undefined when the blueprint does not assemble.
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
    for (const b of gg.bonds) out.push({ a: b.a.id, b: b.b.id, x: (origin?.x ?? 0) + b.mx, y: (origin?.y ?? 0) + b.my, nx: b.nx, ny: b.ny, ratio: b.ratio, faces: b.faces, rating: b.rating });
  });
  return out;
}

/** Every thruster of a group at full throttle, in the body frame, then the solve (the bench case). */
function fullThrust(gg: GroupGraph): void {
  gg.nodes.forEach((p, i) => {
    const force = p.def.behavior === 'thrust' ? Number(p.def.behaviorConfig?.maxForce ?? 0) : 0;
    if (p.def.acts === undefined || !(force > 0)) return;
    const d = DIR[rotateFace(p.def.acts, p.rot)];
    const cell = gg.nodeCells[i]?.[0];
    if (cell === undefined) return;
    gg.fx[cell] = (gg.fx[cell] as number) + d.x * force;
    gg.fy[cell] = (gg.fy[cell] as number) + d.y * force;
  });
  solveGroup(gg, { w: 0, gravity: -9.81, cos: 1, sin: 0, dt: 1, ticks: 1 });
}
