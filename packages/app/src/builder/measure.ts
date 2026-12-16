import { footprintOf, partCells, partMass, type PartRegistry, type PlacedPart } from '@robots/sim-core';

/** Inclusive grid coordinates, including the full footprint of rotated and stretched parts. */
export function boundsOf(parts: readonly PlacedPart[], registry: PartRegistry) {
  if (!parts.length) return undefined;
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (const p of parts) {
    const cells = registry.has(p.part) ? partCells(p, registry) : [{ cell: p }];
    for (const { cell } of cells) {
      left = Math.min(left, cell.x);
      right = Math.max(right, cell.x);
      bottom = Math.min(bottom, cell.y);
      top = Math.max(top, cell.y);
    }
  }
  return { left, right, bottom, top, width: right - left + 1, height: top - bottom + 1 };
}

/** Same mass per occupied cell as staticStats. Bin wide machines without allocating by world extent. */
export function massProfile(parts: readonly PlacedPart[], registry: PartRegistry) {
  const bounds = boundsOf(parts, registry);
  if (!bounds) return undefined;
  const count = Math.min(48, bounds.width);
  const columns = Array.from({ length: count }, (_, i) => ({
    left: bounds.left + Math.ceil(i * bounds.width / count),
    right: bounds.left + Math.ceil((i + 1) * bounds.width / count) - 1,
    mass: 0, ids: [] as string[],
  }));
  for (const p of parts) {
    if (!registry.has(p.part)) continue;
    const cells = partCells(p, registry);
    const mass = partMass(registry.get(p.part), footprintOf(registry.get(p.part), p.size)) / cells.length;
    for (const { cell } of cells) {
      const column = columns[Math.floor((cell.x - bounds.left) * count / bounds.width)]!;
      column.mass += mass;
      if (column.ids.at(-1) !== p.id) column.ids.push(p.id);
    }
  }
  return { bounds, columns, peak: Math.max(...columns.map((c) => c.mass)) };
}
