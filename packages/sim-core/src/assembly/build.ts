import { partMass } from '../parts/footprint';
import { mergeCellArrays, type CellRect } from './merge';
import type { JointId, PhysicsWorld, ShapeSpec } from '../physics/PhysicsWorld';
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
 * hand); else they are looked up by id.
 */
export type BuildGroup = GroupPlan & { parts?: readonly PartInstance[] };

/** A ball cell's collider, as `buildBodies` adds it. */
interface BallCell {
  x: number;
  y: number;
  radius: number;
  mass: number;
  friction: number | undefined;
  owner: string;
}

/**
 * A body's colliders, kept with the group they were made for: in a rebuild most groups are as they were (the parts lost
 * were on one or two of a titan's twenty), and merging their thousands of cells again was most of a rebuild. Keyed by
 * the group's `partIds` (`BodyGroup.partIds`), which a rebuild passes on unchanged only for a group whose parts are the
 * very ones it had (`rebuild.ts`, `stillWhole`); their places, footprints and kinds never change. Derived, never hashed.
 */
interface GroupColliders {
  originId: string;
  origin: PartInstance;
  /** The group's index when they were made: its parts' `group` says so. */
  index: number;
  parts: readonly PartInstance[];
  balls: BallCell[];
  /** Box cells merged into rectangles, by friction, frictions in the order their first cells came. */
  boxes: { friction: number; rects: CellRect[] }[];
}
const groupColliders = new WeakMap<readonly string[], GroupColliders>();

/** One friction's box cells while a group is gathered, as columns (`mergeCellArrays`). Reused from one group to the next. */
interface Bucket {
  friction: number;
  n: number;
  xs: Float64Array;
  ys: Float64Array;
  masses: Float64Array;
  owners: string[];
}
const buckets: Bucket[] = [];

function pushCell(b: Bucket, x: number, y: number, owner: string, mass: number): void {
  if (b.n === b.xs.length) {
    const grow = (a: Float64Array): Float64Array => {
      const out = new Float64Array(2 * a.length);
      out.set(a);
      return out;
    };
    b.xs = grow(b.xs);
    b.ys = grow(b.ys);
    b.masses = grow(b.masses);
  }
  b.xs[b.n] = x;
  b.ys[b.n] = y;
  b.masses[b.n] = mass;
  b.owners[b.n] = owner;
  b.n++;
}

/**
 * A group's colliders worked out from its parts: ball cells one by one, box cells merged by friction. Sets each part's
 * group and body-local offset.
 */
function gatherColliders(g: BuildGroup, parts: readonly PartInstance[], origin: PartInstance): GroupColliders {
  const balls: BallCell[] = [];
  let used = 0;
  let last: Bucket | undefined;
  const ids = g.partIds;
  for (let m = 0; m < parts.length; m++) {
    const p = parts[m] as PartInstance;
    const id = ids[m] as string;
    const def = p.def;
    const cells = p.footprint ?? def.footprint;
    const cellMass = partMass(def, cells) / cells.length;
    const ball = def.collider?.shape === 'ball' ? def.collider : undefined;
    const friction = def.collider?.friction ?? PART_FRICTION;
    if (!ball && (last === undefined || !sameKey(last.friction, friction))) {
      last = undefined;
      for (let b = 0; b < used; b++) {
        if (sameKey((buckets[b] as Bucket).friction, friction)) {
          last = buckets[b] as Bucket;
          break;
        }
      }
      if (last === undefined) {
        // A map key: -0 is 0 there.
        const key = friction === 0 ? 0 : friction;
        last = buckets[used];
        if (last === undefined) {
          last = { friction: key, n: 0, xs: new Float64Array(64), ys: new Float64Array(64), masses: new Float64Array(64), owners: [] };
          buckets.push(last);
        } else {
          last.friction = key;
          last.n = 0;
        }
        used++;
      }
    }
    for (let c = 0; c < cells.length; c++) {
      const fc = cells[c] as (typeof cells)[number];
      // A part's own cell needs no turning (most parts are one cell: a big robot has thousands of them).
      const off = fc.x === 0 && fc.y === 0 ? fc : rotateCell(fc, p.rot);
      const x = p.x + off.x - origin.x;
      const y = p.y + off.y - origin.y;
      if (ball) balls.push({ x, y, radius: ball.radius ?? 0.5, mass: cellMass, friction: ball.friction, owner: id });
      else pushCell(last as Bucket, x, y, id, cellMass);
    }
    p.group = g.index;
    p.localX = p.x - origin.x;
    p.localY = p.y - origin.y;
  }
  const boxes: { friction: number; rects: CellRect[] }[] = [];
  for (let b = 0; b < used; b++) {
    const bucket = buckets[b] as Bucket;
    boxes.push({ friction: bucket.friction, rects: mergeCellArrays(bucket.xs, bucket.ys, bucket.owners, bucket.masses, bucket.n, CELL_HALF) });
    // Let go of the names: the scratch outlives the robot.
    bucket.owners.length = 0;
  }
  return { originId: g.originId, origin, index: g.index, parts, balls, boxes };
}

/** Whether two frictions are one key of a map (SameValueZero). */
const sameKey = (a: number, b: number): boolean => a === b || (a !== a && b !== b);

/** Adds a group's colliders to its body: ball cells in part order, then each friction's rectangles. */
function addColliders(physics: PhysicsWorld, bodyId: number, c: GroupColliders): void {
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
    } else made = gatherColliders(g, g.parts ?? g.partIds.map(part), origin);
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
  return groups;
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
