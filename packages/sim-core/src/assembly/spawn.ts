import { footprintOf } from '../parts/footprint';
import type { Blueprint, PlacedPart } from '../blueprint/types';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { buildBodies } from './build';
import type { PartRegistry } from '../parts/registry';
import type { PartDef } from '../parts/types';
import type { Chunk, PartInstance, Robot } from '../world/Robot';
import { isCore, rootPartId, type AssemblyPlan } from './assemble';

export { PART_FRICTION } from './build';

/** A placed part as new: full health, containers full, not yet on a body. */
export function newPart(def: PartDef, p: PlacedPart): PartInstance {
  // M12: a stretchy part placed at another size keeps its own cells.
  const cells = footprintOf(def, p.size);
  // Every field a part may ever get, in one order, so every part has one shape: V8 reads fields of one shape fast and of
  // more than four slowly, and a titan's parts had eleven (headless runs, measured). Absent ones are undefined, which
  // every reader treats as absent; none is tested with `in` or listed with Object.keys.
  const inst: PartInstance = {
    id: p.id,
    def,
    x: p.x,
    y: p.y,
    rot: p.rot,
    tags: [...p.tags],
    health: def.health,
    group: 0,
    localX: 0,
    localY: 0,
    cut: undefined,
    aim: undefined,
    aimRate: undefined,
    sensing: undefined,
    inbox: undefined,
    armed: undefined,
    burn: undefined,
    decoyOf: undefined,
    holding: undefined,
    progress: undefined,
    built: undefined,
    holds: undefined,
    paused: undefined,
    loose: undefined,
    heat: undefined,
    load: undefined,
    cooked: undefined,
    burnt: undefined,
    lastBusy: undefined,
    cooldown: undefined,
    beam: undefined,
    burning: undefined,
    wind: undefined,
    sight: undefined,
    fired: undefined,
    stored: undefined,
    footprint: cells !== def.footprint ? cells : undefined,
    holder: undefined,
  };
  if (def.resource) inst.stored = def.resource.capacity;
  // M10: a part that needs arming starts safe unless the blueprint starts it armed.
  if (def.arming === true) inst.armed = p.armed === true;
  // M12: a fabricator starts empty.
  if (def.fabricate) {
    inst.holding = false;
    inst.progress = 0;
    inst.built = 0;
    inst.paused = false;
  }
  return inst;
}

export interface SpawnArgs {
  id: number;
  tick: number;
  /** World position for the root part's cell center (the primary core, or the first part). */
  at: { x: number; y: number };
  team: number;
}

/**
 * Builds rigid bodies, colliders, and joints for a validated blueprint. Bodies are created in group order and
 * colliders in part order, so the same blueprint always produces the same physics.
 */
export function spawnRobot(physics: PhysicsWorld, registry: PartRegistry, bp: Blueprint, plan: AssemblyPlan, args: SpawnArgs): Robot {
  const byId = new Map(bp.parts.map((p) => [p.id, p]));
  const cell = (id: string): { x: number; y: number } => {
    const p = byId.get(id);
    if (!p) throw new Error(`unknown part ${id}`);
    return { x: p.x, y: p.y };
  };
  const rootId = rootPartId(bp, registry) as string;
  const root = cell(rootId);
  const toWorld = (c: { x: number; y: number }): { x: number; y: number } => ({ x: args.at.x + (c.x - root.x), y: args.at.y + (c.y - root.y) });

  const parts = new Map<string, PartInstance>();
  for (const p of bp.parts) parts.set(p.id, newPart(registry.get(p.part), p));
  // Spawned upright: every body at angle 0, each at its origin cell.
  const groups = buildBodies(physics, parts, plan, (g) => ({ ...toWorld(cell(g.originId)), angle: 0 }), bp.limbsPass === true);

  // A chunk's core: the primary core if the chunk has it, then corePriority, then blueprint order.
  const corePreference = [rootId, ...(bp.corePriority ?? []), ...bp.parts.map((p) => p.id)].filter((id) => {
    const p = byId.get(id);
    return p !== undefined && isCore(p, registry);
  });
  const chunks: Chunk[] = plan.chunks.map((c) => {
    const chunk: Chunk = { partIds: [...c.partIds], groups: [...c.groups] };
    const core = corePreference.find((id) => c.partIds.includes(id));
    if (core !== undefined) chunk.coreId = core;
    return chunk;
  });

  const robot: Robot = { id: args.id, name: bp.name, blueprint: bp, spawnTick: args.tick, spawnX: args.at.x, spawnY: args.at.y, team: args.team, parts, groups, chunks, rootId, version: 0 };
  const primary = bp.parts.find((p) => p.id === rootId);
  if (primary && isCore(primary, registry)) robot.primaryCoreId = rootId;
  return robot;
}
