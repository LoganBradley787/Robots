import { MATERIALS, TERRAIN_CHUNK, type TerrainGrid } from '@robots/sim-core';

/**
 * The terrain's pixels, apart from Pixi so it can be drawn anywhere: 8 px a cell for a chunk, a pixel a cell for the
 * overview. Render only: nothing here touches the sim.
 *
 * The world is implicitly 3D: a tunnel is a 2D slice through ground that goes on behind it. So behind every cell that
 * was ever dirt (dug out, blown out, or a dirt bomb's lump shot away) the app draws the dark dirt it was cut from, and
 * behind air that never held dirt, open sky.
 */

export const PX = 8;
const CHUNK = TERRAIN_CHUNK;
export const SIDE = CHUNK * PX;
/** The dark dirt behind a dug cell. */
export const BEHIND = [46, 32, 22];

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function hexRgb(hex: string): Rgb {
  const v = parseInt(hex.replace('#', ''), 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}

const COLORS: Rgb[] = MATERIALS.map((m) => (m ? hexRgb(m.color) : { r: 0, g: 0, b: 0 }));

/** A fixed per-pixel hash in 0..1: the same speckles on every redraw. */
function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Shade by height: the ground darkens below y 0, the same at every column so nothing makes stripes. */
function heightShade(y: number): number {
  return 1 - Math.min(0.35, Math.max(0, -y - 2) * 0.01);
}

/** Notes every solid cell of chunk `c` in `ever` (cells that have held dirt). Returns whether the chunk has anything to draw. */
export function noteSolid(g: TerrainGrid, ever: Uint8Array, c: number): boolean {
  const ib = (c % g.cw) * CHUNK;
  const jb = Math.floor(c / g.cw) * CHUNK;
  let any = false;
  for (let j = jb; j < Math.min(g.h, jb + CHUNK); j++) {
    for (let i = ib; i < Math.min(g.w, ib + CHUNK); i++) {
      const k = j * g.w + i;
      if (g.mat[k] !== 0) ever[k] = 1;
      if (ever[k] === 1) any = true;
    }
  }
  return any;
}

/** Chunk `c` into `d` (SIDE x SIDE RGBA, top row first). `scorch` is how burnt each cell is (0 to 255, the app's own). */
export function paintChunkPixels(g: TerrainGrid, ever: Uint8Array, c: number, d: Uint8ClampedArray, scorch?: Uint8Array): void {
  const ib = (c % g.cw) * CHUNK;
  const jb = Math.floor(c / g.cw) * CHUNK;
  const solid = (i: number, j: number): boolean => i < 0 || i >= g.w || j < 0 || (j < g.h && g.mat[j * g.w + i] !== 0);
  for (let cx = 0; cx < CHUNK; cx++) {
    const i = ib + cx;
    if (i >= g.w) continue;
    for (let cy = 0; cy < CHUNK; cy++) {
      const j = jb + cy;
      if (j >= g.h) continue;
      const k = j * g.w + i;
      const m = g.mat[k] as number;
      const ox = cx * PX;
      const oy = (CHUNK - 1 - cy) * PX;
      if (m === 0) {
        if (ever[k] === 1) paintBehind(d, ox, oy, i, j, solid(i, j + 1));
        continue;
      }
      const burnt = scorch ? (scorch[k] as number) / 255 : 0;
      const shade = heightShade(g.y0 + j) * (1 - 0.6 * burnt);
      const full = MATERIALS[m]?.health ?? 1;
      const wear = Math.max(0, Math.min(1, 1 - (g.hp[k] as number) / full));
      paintCell(d, ox, oy, i, j, m, shade, !solid(i, j + 1), !solid(i, j - 1), !solid(i - 1, j), !solid(i + 1, j), wear);
    }
  }
}

/** The whole grid at a pixel a cell into `d` (w x h RGBA, top row first). */
export function paintOverviewPixels(g: TerrainGrid, ever: Uint8Array, d: Uint8ClampedArray): void {
  for (let j = g.h - 1; j >= 0; j--) {
    for (let i = 0; i < g.w; i++) {
      const k = j * g.w + i;
      const m = g.mat[k] as number;
      const at = ((g.h - 1 - j) * g.w + i) * 4;
      if (m === 0) {
        if (ever[k] === 1) {
          d[at] = BEHIND[0]!;
          d[at + 1] = BEHIND[1]!;
          d[at + 2] = BEHIND[2]!;
          d[at + 3] = 255;
        } else d[at + 3] = 0;
        continue;
      }
      const c = COLORS[m] as Rgb;
      const s = heightShade(g.y0 + j) * (0.92 + 0.16 * hash(i, j));
      d[at] = c.r * s;
      d[at + 1] = c.g * s;
      d[at + 2] = c.b * s;
      d[at + 3] = 255;
    }
  }
}

function put(d: Uint8ClampedArray, x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || y < 0 || x >= SIDE || y >= SIDE) return;
  const at = (y * SIDE + x) * 4;
  d[at] = r;
  d[at + 1] = g;
  d[at + 2] = b;
  d[at + 3] = 255;
}

/** The dark dirt behind a dug cell, a little darker still in the top rows of pixels under a roof (its shadow). */
function paintBehind(d: Uint8ClampedArray, ox: number, oy: number, i: number, j: number, roofed: boolean): void {
  for (let y = 0; y < PX; y++) {
    for (let x = 0; x < PX; x++) {
      let n = 0.8 + 0.4 * hash(i * PX + x, j * PX + y);
      if (roofed && y < 2) n *= 0.75;
      put(d, ox + x, oy + y, BEHIND[0]! * n, BEHIND[1]! * n, BEHIND[2]! * n);
    }
  }
}

/** A cell worn less than this (a share of its health lost) shows no cracks. */
const WEAR_SHOWN = 0.12;

/** Cracks in a worn cell, longer and more of them the more it is worn. 1 where a crack is, in an 8x8 mask. */
function crackMask(i: number, j: number, wear: number): Uint8Array {
  const mask = new Uint8Array(PX * PX);
  const n = wear > 0.75 ? 3 : wear > 0.45 ? 2 : 1;
  for (let c = 0; c < n; c++) {
    let x = Math.floor(hash(i * 13 + c, j * 7 - c) * PX);
    let y = hash(i + c * 31, j * 3) < 0.5 ? 0 : PX - 1;
    const dy = y === 0 ? 1 : -1;
    const steps = Math.round(3 + wear * 9);
    for (let s = 0; s < steps; s++) {
      if (x >= 0 && x < PX && y >= 0 && y < PX) mask[y * PX + x] = 1;
      const r = hash(i * 101 + s, j * 57 + c * 11);
      if (r < 0.3) x--;
      else if (r > 0.7) x++;
      else y += dy;
    }
  }
  return mask;
}

/** One solid cell's 8x8 pixels: speckled material, lit edges facing air above and beside, a shadow under it. */
function paintCell(d: Uint8ClampedArray, ox: number, oy: number, i: number, j: number, m: number, shade: number, airUp: boolean, airDown: boolean, airLeft: boolean, airRight: boolean, wear: number): void {
  const c = COLORS[m] as Rgb;
  const bedrock = MATERIALS[m]?.id === 'bedrock';
  const cracks = wear > WEAR_SHOWN ? crackMask(i, j, wear) : undefined;
  for (let y = 0; y < PX; y++) {
    for (let x = 0; x < PX; x++) {
      const n = hash(i * PX + x, j * PX + (PX - 1 - y));
      let k = 0.9 + 0.2 * n;
      if (bedrock ? n > 0.9 : n > 0.93) k = bedrock ? 1.4 : 0.7;
      if (cracks && cracks[y * PX + x] === 1) k *= 0.42;
      if (airUp && y < 2) k *= 1.2;
      if (airDown && y >= PX - 2) k *= 0.6;
      if (airLeft && x === 0) k *= 0.8;
      if (airRight && x === PX - 1) k *= 0.8;
      k *= shade;
      put(d, ox + x, oy + y, c.r * k, c.g * k, c.b * k);
    }
  }
}
