import { faceDir, rotateCell, rotateFace } from '../parts/faces';
import { partLists } from './partLists';
import type { PartInstance, Robot } from './Robot';

/**
 * Heat (world rule, off by default). A part with a `heat` block (a laser, a gun) warms as it works: a laser by its
 * beam, a gun by the shot. Its heat is a share of what it holds (`PartInstance.temp`: 0 cold, 1 full). It sheds a
 * little itself, and every working radiator of its chunk (the same robot, turrets and all: no pipes, no routing, no
 * range) sheds more. Up to half full it works at full strength; from there it slows evenly to nothing at full
 * (`heatScale`), so a hot laser's beam visibly thins and a hot gun fires slower, and the heat it makes falls with it.
 * Nothing breaks: heat costs output, never health.
 *
 * The radiators of a chunk run at the heat-weighted heat of its hot parts (`sum f^2 / sum f`), and shed their rating
 * times that, shared out by how hot each part is: one hot laser alone gets all of it, two equally hot ones half each.
 * A radiator works only while the cell its fins face is not one of its robot's (`openRadiators`).
 */

/** Heat (as a share of what a part holds) up to which a part works at full strength. */
export const HEAT_KNEE = 0.5;

/** How hard a part with heat `temp` works: 1 up to the knee, down evenly to 0 at full. Undefined heat (the rule off) is 1. */
export function heatScale(part: PartInstance): number {
  const t = part.temp;
  if (t === undefined || t <= HEAT_KNEE) return 1;
  if (t >= 1) return 0;
  return (1 - t) / (1 - HEAT_KNEE);
}

/** A robot's parts that heat and its radiators that face open air, kept while the robot is as it was. Derived, never hashed. */
interface HeatLists {
  version: number;
  parts: Robot['parts'];
  size: number;
  heaters: PartInstance[];
  /** Radiators whose fins face a cell none of the robot's parts fill (and not sealed in a bay's copy). */
  open: PartInstance[];
  /** Radiators facing one of its own parts: they shed nothing. */
  blocked: PartInstance[];
}

const kept = new WeakMap<Robot, HeatLists>();

/** The robot's heat lists (`HeatLists`). */
export function heatLists(robot: Robot): HeatLists {
  const had = kept.get(robot);
  if (had && had.version === robot.version && had.parts === robot.parts && had.size === robot.parts.size) return had;
  const lists: HeatLists = { version: robot.version, parts: robot.parts, size: robot.parts.size, heaters: [], open: [], blocked: [] };
  const { sealed } = partLists(robot);
  let radiators: PartInstance[] | undefined;
  for (const part of robot.parts.values()) {
    if (part.def.heat !== undefined) lists.heaters.push(part);
    if (part.def.radiator !== undefined && !sealed.has(part.id)) (radiators ??= []).push(part);
  }
  if (radiators) {
    const filled = new Set<number>();
    for (const part of robot.parts.values()) {
      for (const fc of part.footprint ?? part.def.footprint) {
        const off = rotateCell(fc, part.rot);
        filled.add(key(part.x + off.x, part.y + off.y));
      }
    }
    for (const r of radiators) {
      const d = faceDir(rotateFace(r.def.acts ?? 'N', r.rot));
      (filled.has(key(r.x + d.x, r.y + d.y)) ? lists.blocked : lists.open).push(r);
    }
  }
  kept.set(robot, lists);
  return lists;
}

const key = (x: number, y: number): number => (x + 32768) * 65536 + (y + 32768);

/**
 * One tick of heat for one robot, after the weapons fired: lasers warm by this tick's beam (a gun warmed as it fired),
 * then every hot part sheds its own share and its chunk's radiators' share. `chunkOf` names a part's chunk (energy
 * pools and heat both go by chunk). Each radiator's `temp` is set to what its chunk's radiators run at, for drawing.
 */
export function runHeat(robot: Robot, dt: number, chunkOf: (part: PartInstance) => number): void {
  const lists = heatLists(robot);
  if (lists.heaters.length === 0) {
    for (const r of lists.open) r.temp = 0;
    return;
  }
  const many = robot.chunks.length > 1;
  // Each chunk's radiators (watts at full heat), and its hot parts' sum f and sum f^2.
  let shedOf: number[] | undefined;
  let sumF: number[] | undefined;
  let sumF2: number[] | undefined;
  for (const r of lists.open) {
    const c = many ? chunkOf(r) : 0;
    shedOf ??= [];
    shedOf[c] = (shedOf[c] ?? 0) + (r.def.radiator?.shed ?? 0);
  }
  for (const part of lists.heaters) {
    const spec = part.def.heat;
    if (spec === undefined) continue;
    let t = part.temp ?? 0;
    if (spec.make > 0 && part.beam !== undefined && part.beam > 0) t += (spec.make * part.beam * dt) / spec.hold;
    part.temp = t;
    if (t <= 0 || shedOf === undefined) continue;
    const c = many ? chunkOf(part) : 0;
    sumF ??= [];
    sumF2 ??= [];
    sumF[c] = (sumF[c] ?? 0) + t;
    sumF2[c] = (sumF2[c] ?? 0) + t * t;
  }
  for (const part of lists.heaters) {
    const spec = part.def.heat;
    const t = part.temp ?? 0;
    if (spec === undefined || t <= 0) continue;
    let watts = spec.shed * t;
    if (shedOf !== undefined && sumF !== undefined) {
      const c = many ? chunkOf(part) : 0;
      const s = sumF[c] ?? 0;
      if (s > 0) watts += ((shedOf[c] ?? 0) * t * t) / s;
    }
    const next = t - (watts * dt) / spec.hold;
    part.temp = next > 1e-6 ? next : 0;
  }
  for (const r of lists.open) {
    const c = many ? chunkOf(r) : 0;
    const s = sumF?.[c] ?? 0;
    r.temp = s > 0 ? (sumF2?.[c] ?? 0) / s : 0;
  }
}

/** The rule turned off: every part forgets its heat, so the robot works and hashes as if it had never been on. */
export function clearHeat(robot: Robot): void {
  for (const part of robot.parts.values()) if (part.temp !== undefined) part.temp = undefined;
}
