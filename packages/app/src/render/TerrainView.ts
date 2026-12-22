import { Container, TilingSprite, type Texture } from 'pixi.js';
import type { WorldFile } from '@robots/sim-core';
import { PIXELS_PER_METER, toScreen, toScreenAngle } from './units';

export interface TerrainTextures {
  ground: Texture;
  groundTop: Texture;
  block: Texture;
}

const VISUAL_DEPTH_M = 40;
const SEAM_OVERLAP_M = 0.05;

function tiled(texture: Texture, widthM: number, heightM: number): TilingSprite {
  const t = new TilingSprite({ texture, width: widthM * PIXELS_PER_METER, height: heightM * PIXELS_PER_METER });
  // One texture tile per 1 m cell, whatever the art resolution.
  t.tileScale.set(PIXELS_PER_METER / texture.width, PIXELS_PER_METER / texture.height);
  return t;
}

/**
 * Static ground and static boxes as tiled sprites. Dynamic world boxes are not drawn yet (none exist).
 * Boxes draw behind the ground so a ramp set into the ground looks embedded rather than clipped.
 */
export function buildTerrainView(file: WorldFile, tex: TerrainTextures, band?: { x0: number; x1: number }): Container {
  const root = new Container();
  if (band) {
    // A terrain grid (GridTerrainView) draws its band: the slab shows only outside it, as the physics has it.
    const half = file.ground.width / 2;
    if (band.x0 > -half) root.addChild(slab({ ...file, ground: { ...file.ground, width: band.x0 + half } }, tex, -half));
    if (band.x1 < half) root.addChild(slab({ ...file, ground: { ...file.ground, width: half - band.x1 } }, tex, band.x1));
  } else root.addChild(slab(file, tex, -file.ground.width / 2));
  for (const b of file.boxes) {
    if (b.dynamic) continue;
    const s = tiled(tex.block, b.w, b.h);
    s.anchor.set(0.5);
    const p = toScreen(b);
    s.position.set(p.x, p.y);
    s.rotation = toScreenAngle((b.angleDeg * Math.PI) / 180);
    root.addChildAt(s, 0);
  }
  return root;
}

/** The ground slab from x = `fromX`, `file.ground.width` wide. */
function slab(file: WorldFile, tex: TerrainTextures, fromX: number): Container {
  const root = new Container();
  const w = file.ground.width;
  const top = tiled(tex.groundTop, w, 1);
  // Drawn deeper than the physics slab so the world reads as solid earth, not a floating plank. The fill overlaps
  // the surface strip a little: with linear filtering the strip's bottom edge samples the wrapped-around top row of
  // its texture (the tan band), which showed as a thin tan seam one meter down.
  const fill = tiled(tex.ground, w, Math.max(VISUAL_DEPTH_M, file.ground.thickness) - 1 + SEAM_OVERLAP_M);
  const left = toScreen({ x: fromX, y: 0 });
  fill.tint = 0x85817b;
  top.position.set(left.x, left.y);
  fill.position.set(left.x, left.y + (1 - SEAM_OVERLAP_M) * PIXELS_PER_METER);
  root.addChild(top, fill);
  return root;
}
