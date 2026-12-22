import { partMass } from '../parts/footprint';
import { mergeCellArrays, type CellRect } from './merge';
import type { BodyId, JointId, PhysicsWorld, ShapeSpec } from '../physics/PhysicsWorld';
import { faceDir, opposite, rotateCell, rotateFace } from '../parts/faces';
import type { BodyGroup, PartInstance } from '../world/Robot';
import type { GroupPlan } from './assemble';
import { cos, sin } from '../math/fdlibm';

/**
 * Friction of a part cell with no `collider.friction` of its own: steel sliding on ground (Rapier's default is 0.5).
 * At 0.5 a car with one frame corner caught on a block could not drive off it: that corner's friction matched the
 * grounded wheel's whole push (Gate 3). At 0.3 it drives off; a box robot still holds on the 18 degree ramp.
 */
export const PART_FRICTION = 0.3;

/**
 * Half the side of a part cell's box collider: a hair under the 0.5 m cell. Neighbors on different bodies (after a
 * split, or a turret next to its base) then start 2 cm apart instead of face to face, where Rapier's contacts snag:
 * a missile released from its rail stuck to the rail and the rotator it sat by (M6).
 */
export const CELL_HALF = 0.49;

/** A part cell's box. */
const BOX: ShapeSpec = { shape: 'box', hx: CELL_HALF, hy: CELL_HALF };

/** World pose of a group's origin cell center and its body angle. */
export interface GroupPose {
  x: number;
  y: number;
  angle: number;
}

/**
 * A group as `buildBodies` takes it. Its parts may come with it, in the order of `partIds` (a rebuild has them at
 * hand); else they are looked up by id. `was` is the `partIds` of the group it was at the last build, when it is that
 * group less parts lost and with parts gained (`fresh`, 1 by place in `parts`), its origin the same.
 */
export type BuildGroup = GroupPlan & { parts?: readonly PartInstance[]; was?: readonly string[]; fresh?: Uint8Array };

/** A ball cell's collider, as `buildBodies` adds it, and which of its group's parts it is (by place in `parts`). */
interface BallCell {
  x: number;
  y: number;
  radius: number;
  mass: number;
  friction: number | undefined;
  owner: string;
  member: number;
}

/**
 * A group's box cells of one friction as columns (`mergeCellArrays`), in the order of its parts and of each part's
 * footprint: each cell's place in the body, owner, mass, and which part it is (by place in `parts`). The first `n`.
 */
interface Cells {
  friction: number;
  n: number;
  xs: Float64Array;
  ys: Float64Array;
  masses: Float64Array;
  owners: string[];
  member: Int32Array;
}

/**
 * A body's colliders, kept with the group they were made for. Keyed by the group's `partIds` (`BodyGroup.partIds`),
 * which a rebuild passes on unchanged only for a group whose parts are the very ones it had (`rebuild.ts`,
 * `stillWhole`); their places, footprints and kinds never change. A group that lost or gained parts is made from the
 * one it was (`BuildGroup.was`): its cells less the lost parts', with the gained parts' among them, in the order a
 * fresh gathering would have them, then merged again. Derived, never hashed.
 */
interface GroupColliders {
  originId: string;
  origin: PartInstance;
  /** The group's index when they were made: its parts' `group` says so. */
  index: number;
  parts: readonly PartInstance[];
  balls: BallCell[];
  /** Box cells by friction, frictions in the order their first cells came, and the same merged into rectangles. */
  cells: Cells[];
  boxes: { friction: number; rects: CellRect[] }[];
}
const groupColliders = new WeakMap<readonly string[], GroupColliders>();

function newCells(friction: number, size: number): Cells {
  const n = Math.max(size, 4);
  return { friction, n: 0, xs: new Float64Array(n), ys: new Float64Array(n), masses: new Float64Array(n), owners: [], member: new Int32Array(n) };
}

function pushCell(b: Cells, x: number, y: number, owner: string, mass: number, member: number): void {
  if (b.n === b.xs.length) {
    const size = 2 * b.n;
    const grow = <T extends Float64Array | Int32Array>(a: T, made: T): T => {
      made.set(a);
      return made;
    };
    b.xs = grow(b.xs, new Float64Array(size));
    b.ys = grow(b.ys, new Float64Array(size));
    b.masses = grow(b.masses, new Float64Array(size));
    b.member = grow(b.member, new Int32Array(size));
  }
  b.xs[b.n] = x;
  b.ys[b.n] = y;
  b.masses[b.n] = mass;
  b.owners[b.n] = owner;
  b.member[b.n] = member;
  b.n++;
}

/** Whether two frictions are one key of a map (SameValueZero). */
const sameKey = (a: number, b: number): boolean => a === b || (a !== a && b !== b);

/**
 * One part's cells, gathered: a ball cell's collider to `balls`, a box cell to its friction's columns in `cols` (a new
 * friction's last). `member` is its place among its group's parts. Sets its group and body-local offset.
 */
function gatherPart(p: PartInstance, id: string, member: number, g: BuildGroup, origin: PartInstance, balls: BallCell[], cols: Cells[], size: number): void {
  const def = p.def;
  const cells = p.footprint ?? def.footprint;
  const cellMass = partMass(def, cells) / cells.length;
  const ball = def.collider?.shape === 'ball' ? def.collider : undefined;
  let col: Cells | undefined;
  if (!ball) {
    const friction = def.collider?.friction ?? PART_FRICTION;
    for (const c of cols) {
      if (sameKey(c.friction, friction)) {
        col = c;
        break;
      }
    }
    if (col === undefined) {
      // A map key: -0 is 0 there.
      col = newCells(friction === 0 ? 0 : friction, size);
      cols.push(col);
    }
  }
  for (let c = 0; c < cells.length; c++) {
    const fc = cells[c] as (typeof cells)[number];
    // A part's own cell needs no turning (most parts are one cell: a big robot has thousands of them).
    const off = fc.x === 0 && fc.y === 0 ? fc : rotateCell(fc, p.rot);
    const x = p.x + off.x - origin.x;
    const y = p.y + off.y - origin.y;
    if (ball) balls.push({ x, y, radius: ball.radius ?? 0.5, mass: cellMass, friction: ball.friction, owner: id, member });
    else pushCell(col as Cells, x, y, id, cellMass, member);
  }
  p.group = g.index;
  p.localX = p.x - origin.x;
  p.localY = p.y - origin.y;
}

/** A group's colliders with its cells gathered: each friction's cells merged into rectangles. */
function merged(g: BuildGroup, origin: PartInstance, parts: readonly PartInstance[], balls: BallCell[], cells: Cells[]): GroupColliders {
  const boxes = cells.map((c) => ({ friction: c.friction, rects: mergeCellArrays(c.xs, c.ys, c.owners, c.masses, c.n, CELL_HALF) }));
  return { originId: g.originId, origin, index: g.index, parts, balls, cells, boxes };
}

/**
 * A group's colliders worked out from its parts: ball cells one by one, box cells merged by friction. Sets each part's
 * group and body-local offset.
 */
function gatherColliders(g: BuildGroup, parts: readonly PartInstance[], origin: PartInstance): GroupColliders {
  const balls: BallCell[] = [];
  const cols: Cells[] = [];
  const ids = g.partIds;
  for (let m = 0; m < parts.length; m++) gatherPart(parts[m] as PartInstance, ids[m] as string, m, g, origin, balls, cols, parts.length);
  return merged(g, origin, parts, balls, cols);
}

/**
 * A group's colliders made from the ones it had (`prev`): the same parts less those lost, with those gained (`fresh`)
 * gathered and put among them by their places, which is what gathering them all would give. Undefined, before it changes
 * anything, when the parts are not those (a part made again under its id, say): then they are gathered in full.
 */
function regathered(prev: GroupColliders, g: BuildGroup, parts: readonly PartInstance[], origin: PartInstance): GroupColliders | undefined {
  const old = prev.parts;
  const fresh = g.fresh;
  // Each old part's place now, or -1 for one lost: both lists go in blueprint order.
  const newOf = new Int32Array(old.length).fill(-1);
  let i = 0;
  for (let j = 0; j < parts.length; j++) {
    if (fresh !== undefined && fresh[j] === 1) continue;
    while (i < old.length && old[i] !== parts[j]) i++;
    if (i >= old.length) return undefined;
    newOf[i++] = j;
  }
  const ids = g.partIds;
  const freshBalls: BallCell[] = [];
  const freshCols: Cells[] = [];
  for (let j = 0; j < parts.length; j++) {
    const p = parts[j] as PartInstance;
    if (fresh !== undefined && fresh[j] === 1) gatherPart(p, ids[j] as string, j, g, origin, freshBalls, freshCols, 4);
    // A part kept has its offset from the same origin already, and its group's number unless that changed.
    else if (prev.index !== g.index) p.group = g.index;
  }

  const balls: BallCell[] = [];
  let f = 0;
  for (const b of prev.balls) {
    const at = newOf[b.member] as number;
    if (at < 0) continue;
    while (f < freshBalls.length && (freshBalls[f] as BallCell).member < at) balls.push(freshBalls[f++] as BallCell);
    balls.push(at === b.member ? b : { ...b, member: at });
  }
  while (f < freshBalls.length) balls.push(freshBalls[f++] as BallCell);

  const cells: Cells[] = [];
  const taken = new Uint8Array(freshCols.length);
  for (const was of prev.cells) {
    let add: Cells | undefined;
    for (let k = 0; k < freshCols.length; k++) {
      if (sameKey((freshCols[k] as Cells).friction, was.friction)) {
        add = freshCols[k];
        taken[k] = 1;
        break;
      }
    }
    const col = mergedCells(was, add, newOf);
    if (col.n > 0) cells.push(col);
  }
  for (let k = 0; k < freshCols.length; k++) if (taken[k] === 0) cells.push(freshCols[k] as Cells);
  // Frictions in the order their first cells come, as gathering gives them.
  cells.sort((a, b) => (a.member[0] as number) - (b.member[0] as number));
  return merged(g, origin, parts, balls, cells);
}

/** One friction's cells now: the old ones of parts kept (`newOf`, renumbered) and the gained ones, in part order. */
function mergedCells(was: Cells, add: Cells | undefined, newOf: Int32Array): Cells {
  const out = newCells(was.friction, was.n + (add?.n ?? 0));
  let f = 0;
  for (let k = 0; k < was.n; k++) {
    const at = newOf[was.member[k] as number] as number;
    if (at < 0) continue;
    if (add !== undefined) {
      while (f < add.n && (add.member[f] as number) < at) {
        pushCell(out, add.xs[f] as number, add.ys[f] as number, add.owners[f] as string, add.masses[f] as number, add.member[f] as number);
        f++;
      }
    }
    pushCell(out, was.xs[k] as number, was.ys[k] as number, was.owners[k] as string, was.masses[k] as number, at);
  }
  if (add !== undefined) {
    for (; f < add.n; f++) pushCell(out, add.xs[f] as number, add.ys[f] as number, add.owners[f] as string, add.masses[f] as number, add.member[f] as number);
  }
  return out;
}

/** Adds a group's colliders to its body: ball cells in part order, then each friction's rectangles. */
function addColliders(physics: PhysicsWorld, bodyId: BodyId, c: GroupColliders): void {
  for (const b of c.balls) {
    const place = b.friction !== undefined ? { offsetX: b.x, offsetY: b.y, mass: b.mass, friction: b.friction } : { offsetX: b.x, offsetY: b.y, mass: b.mass };
    physics.addCollider(bodyId, { shape: 'ball', radius: b.radius }, place, b.owner);
  }
  for (const { friction, rects } of c.boxes) {
    for (const rect of rects) {
      if (rect.owners.length > 1) physics.addCellBox(bodyId, rect, CELL_HALF, friction);
      // A lone cell needs no walking: a plain collider, its owner by handle. Boxes need no rotation; keeping angle 0 avoids trig in collider poses.
      else physics.addCollider(bodyId, BOX, { offsetX: rect.x, offsetY: rect.y, mass: rect.mass, friction }, rect.owners[0]);
    }
  }
}

/**
 * Creates the rigid bodies, colliders, and joints for one assembled piece: a body per group at `pose(group)`,
 * colliders in part order, joints in group order. Updates every part instance's group and body-local offset.
 * Used at spawn (every pose upright) and when a damaged robot is rebuilt (poses taken from its old bodies, `03`).
 * The same parts and poses always make the same physics.
 */
export function buildBodies(
  physics: PhysicsWorld,
  parts: ReadonlyMap<string, PartInstance>,
  plan: { groups: BuildGroup[] },
  pose: (group: GroupPlan) => GroupPose,
  limbsPass = false,
): BodyGroup[] {
  const part = (id: string): PartInstance => {
    const p = parts.get(id);
    if (!p) throw new Error(`unknown part ${id}`);
    return p;
  };
  const poses = plan.groups.map((g) => pose(g));
  const groups: BodyGroup[] = [];

  for (const g of plan.groups) {
    const origin = part(g.originId);
    const at = poses[g.index] as GroupPose;
    const bodyId = physics.createBody({ x: at.x, y: at.y, angle: at.angle, kind: 'dynamic' });
    // A body's box cells by friction, merged: its colliders are rectangles of cells, not one a cell.
    let made = groupColliders.get(g.partIds);
    if (made !== undefined && made.originId === g.originId && made.origin === origin) {
      // The same parts as last time, so the same colliders; only the group's number may be new.
      if (made.index !== g.index) {
        for (const p of made.parts) p.group = g.index;
        made.index = g.index;
      }
    } else {
      const members = g.parts ?? g.partIds.map(part);
      const prev = g.was === undefined ? undefined : groupColliders.get(g.was);
      made = (prev !== undefined && prev.originId === g.originId && prev.origin === origin ? regathered(prev, g, members, origin) : undefined) ?? gatherColliders(g, members, origin);
    }
    addColliders(physics, bodyId, made);
    const partIds = [...g.partIds];
    groupColliders.set(partIds, made);
    groups.push({ index: g.index, bodyId, originId: g.originId, partIds });
  }

  // A tumbling piece keeps its angle only if its multibody root is pinned before any joint exists (spike, M6).
  const jointed = new Set(plan.groups.filter((g) => g.joint).map((g) => g.joint?.parentGroup));
  for (const g of plan.groups) {
    if (g.joint || !jointed.has(g.index)) continue;
    physics.keepRootAngle((groups[g.index] as BodyGroup).bodyId, (poses[g.index] as GroupPose).angle);
  }

  // Joints parent first (a multibody grows from its root), which group order does not promise after a split.
  for (const g of treeOrder(plan)) {
    if (!g.joint) continue;
    const parent = groups[g.joint.parentGroup];
    const child = groups[g.index];
    if (!parent || !child) continue;
    const jp = part(g.joint.partId);
    const parentOrigin = part(parent.originId);
    const anchorParentX = jp.x - parentOrigin.x;
    const anchorParentY = jp.y - parentOrigin.y;
    const js = jp.def.joint;
    const motor = js?.motor === 'velocity' ? { targetVelocity: 0, factor: js.motorFactor, maxTorque: js.maxTorque } : undefined;
    const rel = (poses[g.index] as GroupPose).angle - (poses[g.joint.parentGroup] as GroupPose).angle;
    let jointId: JointId;
    if (js?.kind === 'prismatic') {
      // Batch: a piston slides from its mount face across its cell. Its extension now (a piece rebuilt mid-stroke) is
      // how far the child body's origin sits from the parent's anchor along the axis (the child frame's rest axis).
      const dir = faceDir(opposite(rotateFace(js.mountFace, jp.rot)));
      const at = poses[g.index] as GroupPose;
      const pp = poses[g.joint.parentGroup] as GroupPose;
      const c = cos(pp.angle);
      const s = sin(pp.angle);
      const ax = pp.x + c * anchorParentX - s * anchorParentY;
      const ay = pp.y + s * anchorParentX + c * anchorParentY;
      const extension = (at.x - ax) * (cos(at.angle) * dir.x - sin(at.angle) * dir.y) + (at.y - ay) * (sin(at.angle) * dir.x + cos(at.angle) * dir.y);
      jointId = physics.createPrismaticJoint(parent.bodyId, child.bodyId, { x: anchorParentX, y: anchorParentY }, dir, jp.def.behaviorConfig?.stroke ?? 1, extension, rel);
    } else {
      jointId = physics.createRevoluteJoint(parent.bodyId, child.bodyId, { x: anchorParentX, y: anchorParentY }, { x: 0, y: 0 }, motor, rel);
    }
    child.joint = { partId: g.joint.partId, parentGroup: g.joint.parentGroup, jointId, anchorParentX, anchorParentY };
  }
  if (limbsPass) passLimbs(physics, groups);
  return groups;
}

/**
 * Servo (`limbsPass`): each tree of bodies hanging by a joint off a root body (a body with no joint: the hull) is a
 * limb, and the bodies of two different limbs of one piece do not touch. A limb still touches the body it hangs from,
 * its own other bodies, the world and every other robot. The piece is the first group's body.
 */
function passLimbs(physics: PhysicsWorld, groups: BodyGroup[]): void {
  const piece = groups[0]?.bodyId;
  if (piece === undefined) return;
  const limbOf = (g: BodyGroup): BodyGroup | undefined => {
    let at = g;
    for (let hops = 0; hops < groups.length; hops++) {
      const parent = at.joint ? groups[at.joint.parentGroup] : undefined;
      if (!parent) return at === g && !g.joint ? undefined : at;
      if (!parent.joint) return at;
      at = parent;
    }
    return at;
  };
  const marks: [BodyGroup, BodyGroup][] = [];
  for (const g of groups) {
    const limb = limbOf(g);
    if (limb) marks.push([g, limb]);
  }
  if (new Set(marks.map(([, l]) => l)).size < 2) return;
  for (const [g, limb] of marks) physics.setLimb(g.bodyId, piece, limb.bodyId);
}

/** Groups ordered so every joint's parent comes before its child (breadth first from the roots, then group order). */
function treeOrder(plan: { groups: GroupPlan[] }): GroupPlan[] {
  const out: GroupPlan[] = [];
  const placed = new Set<number>();
  let frontier = plan.groups.filter((g) => !g.joint);
  while (frontier.length > 0) {
    for (const g of frontier) {
      out.push(g);
      placed.add(g.index);
    }
    frontier = plan.groups.filter((g) => !placed.has(g.index) && g.joint !== undefined && placed.has(g.joint.parentGroup));
  }
  return out;
}
