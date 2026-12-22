import { MAT, MATERIALS } from './materials';
import { TerrainGrid, TerrainGridError } from './TerrainGrid';

/**
 * A terrain recipe: flat dirt `depth` m deep and `width` m wide, centered on x 0, its top at y 0 (where the plain
 * ground's top is), with `BEDROCK_ROWS` of bedrock at the bottom and `AIR_ROWS` of air over it for dirt that lands
 * there. Text: `flat`, `flat:w1200`, `flat:w1200:d30`.
 */
export interface TerrainRecipe {
  width: number;
  depth: number;
}

/** Rows of bedrock under the dirt: nothing digs through it. */
export const BEDROCK_ROWS = 2;
/** Rows of air over the ground, so dirt bombs bursting in the air leave their dirt there. */
export const AIR_ROWS = 60;
export const DEFAULT_RECIPE: TerrainRecipe = { width: 2000, depth: 40 };

export function parseRecipe(text: string): TerrainRecipe {
  const [gen, ...rest] = text.trim().split(':');
  if (gen !== 'flat') throw new TerrainGridError(`unknown terrain "${text}": the only terrain is "flat", with :w<width m> and :d<depth m>, like flat:w2000:d40`);
  const r = { ...DEFAULT_RECIPE };
  for (const p of rest) {
    const v = Number(p.slice(1));
    if (p[0] === 'w' && Number.isInteger(v) && v >= 64 && v <= 20000) r.width = v;
    else if (p[0] === 'd' && Number.isInteger(v) && v >= 4 && v <= 400) r.depth = v;
    else throw new TerrainGridError(`terrain "${text}": "${p}" is not w<64 to 20000> or d<4 to 400>`);
  }
  return r;
}

export function recipeText(r: TerrainRecipe): string {
  const parts = ['flat'];
  if (r.width !== DEFAULT_RECIPE.width) parts.push(`w${r.width}`);
  if (r.depth !== DEFAULT_RECIPE.depth) parts.push(`d${r.depth}`);
  return parts.join(':');
}

export function generateTerrain(r: TerrainRecipe): TerrainGrid {
  const w = r.width;
  const h = r.depth + AIR_ROWS;
  const mat = new Uint8Array(w * h);
  for (let j = 0; j < r.depth; j++) mat.fill(j < BEDROCK_ROWS ? MAT.bedrock : MAT.dirt, j * w, (j + 1) * w);
  return new TerrainGrid(-Math.floor(w / 2), -r.depth, w, h, mat);
}

/** An ASCII picture of the grid, `sx` by `sy` cells a character, top row first: the material most of the block is, or space. */
export function terrainThumbnail(g: TerrainGrid, sx = 8, sy = 4, rows?: { from: number; to: number }): string[] {
  const out: string[] = [];
  const j0 = rows ? Math.max(0, Math.floor(rows.from - g.y0)) : 0;
  const j1 = rows ? Math.min(g.h, Math.ceil(rows.to - g.y0)) : g.h;
  const cols = Math.ceil(g.w / sx);
  for (let top = j1; top > j0; top -= sy) {
    let line = '';
    for (let col = 0; col < cols; col++) {
      const counts = new Map<number, number>();
      let solid = 0;
      let n = 0;
      for (let j = Math.max(j0, top - sy); j < top; j++) {
        for (let i = col * sx; i < Math.min(g.w, (col + 1) * sx); i++) {
          n++;
          const m = g.mat[j * g.w + i] as number;
          if (m === 0) continue;
          solid++;
          counts.set(m, (counts.get(m) ?? 0) + 1);
        }
      }
      if (solid * 3 <= n) {
        line += ' ';
        continue;
      }
      let best = 0;
      let most = -1;
      for (const [m, k] of [...counts].sort((a, b) => a[0] - b[0])) if (k > most) [best, most] = [m, k];
      line += MATERIALS[best]?.char ?? '?';
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out;
}
