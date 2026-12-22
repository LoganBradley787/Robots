import table from './materials.json';

/**
 * A terrain material: one row of `materials.json`. Damage to a cell is scaled by the material's own factor for the
 * kind of damage, exactly as a part def's `shellDamage` and `beamDamage` scale damage to a part. A factor of 0 makes
 * the cell immune to that kind (bedrock is immune to all). Cells never move or fall: terrain has no physics.
 */
export interface TerrainMaterial {
  /** Index in the table, from 1 (0 is air). What a grid cell stores. */
  index: number;
  id: string;
  /** One character for ASCII rows and `terrain show`. */
  char: string;
  health: number;
  shellDamage: number;
  beamDamage: number;
  blastDamage: number;
  drill: number;
  friction: number;
  /** Hex color for the app, like "#8a6440". */
  color: string;
}

export type TerrainDamageKind = 'shell' | 'beam' | 'blast' | 'drill';

export class TerrainMaterialError extends Error {}

const KEYS = ['id', 'char', 'health', 'shellDamage', 'beamDamage', 'blastDamage', 'drill', 'friction', 'color'] as const;

/** Reads the material table with actionable errors: a typo in a row names the row and the field. */
export function parseMaterials(raw: unknown): TerrainMaterial[] {
  const root = raw as { materials?: unknown };
  if (typeof raw !== 'object' || raw === null || !Array.isArray(root.materials)) throw new TerrainMaterialError('materials.json must be { "materials": [ ... ] }');
  const out: TerrainMaterial[] = [];
  const chars = new Set<string>([' ', '_']);
  root.materials.forEach((row: unknown, i: number) => {
    const at = `materials[${i}]`;
    if (typeof row !== 'object' || row === null) throw new TerrainMaterialError(`${at} must be an object`);
    const o = row as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!(KEYS as readonly string[]).includes(k)) throw new TerrainMaterialError(`${at}.${k} is not a known field (expected one of: ${KEYS.join(', ')})`);
    const str = (k: string): string => {
      if (typeof o[k] !== 'string' || o[k] === '') throw new TerrainMaterialError(`${at}.${k} must be a non-empty string`);
      return o[k] as string;
    };
    const num = (k: string): number => {
      const v = o[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new TerrainMaterialError(`${at}.${k} must be a number, 0 or more`);
      return v;
    };
    const char = str('char');
    if (char.length !== 1) throw new TerrainMaterialError(`${at}.char must be one character`);
    if (chars.has(char)) throw new TerrainMaterialError(`${at}.char "${char}" is taken (space and _ are air)`);
    chars.add(char);
    const health = num('health');
    if (health <= 0) throw new TerrainMaterialError(`${at}.health must be above 0`);
    out.push({ index: i + 1, id: str('id'), char, health, shellDamage: num('shellDamage'), beamDamage: num('beamDamage'), blastDamage: num('blastDamage'), drill: num('drill'), friction: num('friction'), color: str('color') });
  });
  if (out.length > 254) throw new TerrainMaterialError('at most 254 materials');
  return out;
}

/** The built in table, indexed by cell value: `MATERIALS[0]` is undefined (air). */
export const MATERIAL_LIST: readonly TerrainMaterial[] = parseMaterials(table);
export const MATERIALS: readonly (TerrainMaterial | undefined)[] = [undefined, ...MATERIAL_LIST];

export function materialIndex(id: string): number {
  const m = MATERIAL_LIST.find((x) => x.id === id);
  if (!m) throw new TerrainMaterialError(`no terrain material "${id}" (known: ${MATERIAL_LIST.map((x) => x.id).join(', ')})`);
  return m.index;
}

export function materialByChar(char: string): number | undefined {
  if (char === ' ') return 0;
  return MATERIAL_LIST.find((x) => x.char === char)?.index;
}

/** The factor a material scales one kind of damage by. */
export function damageFactor(m: TerrainMaterial, kind: TerrainDamageKind): number {
  return kind === 'shell' ? m.shellDamage : kind === 'beam' ? m.beamDamage : kind === 'blast' ? m.blastDamage : m.drill;
}

export const MAT = {
  air: 0,
  dirt: materialIndex('dirt'),
  bedrock: materialIndex('bedrock'),
} as const;
