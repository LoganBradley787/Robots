import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateTerrain, MATERIAL_LIST, parseRecipe, recipeText, terrainThumbnail, withTerrain, type WorldFile } from '@robots/sim-core';
import { readJson, REPO_ROOT } from '../blueprintFiles';
import { ARENA_WORLD } from './duel';

/**
 * `terrain show <recipe>`: an ASCII thumbnail of a generated terrain and how much of each material it has.
 * `terrain save <recipe> --save <name>`: worlds/<name>.json, the arena with that terrain baked in.
 */
export function terrainCommand(args: readonly string[], flags: Map<string, string>): number {
  const [sub = '', recipe = ''] = args;
  if (sub !== 'show' && sub !== 'save') {
    console.error('terrain takes show <recipe> or save <recipe> --save <name>, like: pnpm sim terrain show flat:w600:d20');
    return 2;
  }
  let r;
  try {
    r = parseRecipe(recipe);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 2;
  }
  const g = generateTerrain(r);
  if (sub === 'save') {
    const name = flags.get('save');
    if (!name) {
      console.error('terrain save needs --save <name> (writes worlds/<name>.json)');
      return 2;
    }
    const out = resolve(REPO_ROOT, 'worlds', `${name}.json`);
    if (existsSync(out) && !flags.has('force')) {
      console.error(`${out} exists; --force replaces it`);
      return 1;
    }
    const file = withTerrain({ ...(readJson(ARENA_WORLD) as WorldFile), boxes: [] }, recipeText(r));
    writeFileSync(out, `${JSON.stringify({ ...file, name })}\n`);
    console.log(`wrote ${out} (${g.w} by ${g.h} cells, ${file.terrain?.cells?.length ?? 0} characters of cells)`);
    return 0;
  }
  const counts = new Map<number, number>();
  for (const m of g.mat) if (m !== 0) counts.set(m, (counts.get(m) ?? 0) + 1);
  console.log(`terrain ${recipeText(r)}: x ${g.x0}..${g.x1}, y ${g.y0}..${g.y1} (${g.w} by ${g.h} cells), 1 character = 8 by 4 m, the top of the dirt at y 0`);
  for (const line of terrainThumbnail(g)) console.log(line);
  console.log(`materials: ${MATERIAL_LIST.filter((m) => counts.has(m.index)).map((m) => `${m.char} ${m.id} ${counts.get(m.index)}`).join(', ')}`);
  return 0;
}
