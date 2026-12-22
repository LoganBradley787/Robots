import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { TERRAIN_CHUNK, type Terrain } from '@robots/sim-core';
import { noteSolid, paintChunkPixels, paintOverviewPixels, PX, SIDE } from './terrainPaint';
import type { CameraState } from './camera';
import { PIXELS_PER_METER, toScreen } from './units';

/**
 * The terrain grid: up close each 32x32 chunk is a canvas texture at 8 px a cell, lit on edges facing air, darker
 * with depth, cracked where worn; behind every cell that was ever dirt the dark dirt it was cut from (`terrainPaint`).
 * Zoomed out it is one texture at a pixel a cell. Nothing here touches the sim.
 */

/** Below this zoom a cell is under 8 screen pixels: the overview is drawn instead of chunk textures. */
/** How far past a blast's radius the ground it leaves is scorched, m. */
const SCORCH_BAND = 4;
const OVERVIEW_ZOOM = 0.3;
/** Chunk textures kept; the ones farthest from view go first. */
const MAX_CHUNKS = 180;
const CHUNK = TERRAIN_CHUNK;

interface ChunkSprite {
  sprite: Sprite;
  /** Undefined for a chunk with nothing to draw (its sprite shows the shared empty texture). */
  canvas: HTMLCanvasElement | undefined;
  version: number;
  stale: boolean;
}

export class GridTerrainView {
  readonly root = new Container();
  private readonly chunkLayer = new Container();
  private readonly under = new Graphics();
  private overview: { sprite: Sprite; canvas: HTMLCanvasElement; dirty: boolean; at: number } | undefined;
  private readonly chunks = new Map<number, ChunkSprite>();
  private terra: Terrain | undefined;
  /** Cells that have ever held dirt: dark dirt is drawn behind them once dug. */
  private ever: Uint8Array = new Uint8Array(0);
  private seen = new Uint32Array(0);
  private seenWear = new Uint32Array(0);
  /** How burnt each cell is (0 to 255): blasts darken the ground they leave standing. The app's own, not the sim's. */
  private scorch = new Uint8Array(0);

  constructor() {
    this.root.addChild(this.under, this.chunkLayer);
  }

  /** Shows this world's terrain (none clears the view). Called again on Reset world. */
  bind(terra: Terrain | undefined): void {
    for (const c of this.chunks.values()) dropChunk(c);
    this.chunks.clear();
    if (this.overview) this.overview.sprite.destroy({ texture: true, textureSource: true });
    this.overview = undefined;
    this.under.clear();
    this.terra = terra;
    if (!terra) return;
    const g = terra.grid;
    this.ever = new Uint8Array(g.w * g.h);
    for (let k = 0; k < g.mat.length; k++) if (g.mat[k] !== 0) this.ever[k] = 1;
    this.seen = new Uint32Array(terra.chunkVersion);
    this.seenWear = new Uint32Array(terra.chunkWear);
    this.scorch = new Uint8Array(g.w * g.h);
    // Below the grid: more bedrock, so the world does not end in sky.
    const p = toScreen({ x: g.x0, y: g.y0 });
    this.under.rect(p.x, p.y, g.w * PIXELS_PER_METER, 80 * PIXELS_PER_METER).fill({ color: 0x1d1b1f });
    const canvas = document.createElement('canvas');
    canvas.width = g.w;
    canvas.height = g.h;
    const tex = Texture.from(canvas);
    tex.source.scaleMode = 'nearest';
    const sprite = new Sprite(tex);
    const tl = toScreen({ x: g.x0, y: g.y0 + g.h });
    sprite.position.set(tl.x, tl.y);
    sprite.scale.set(PIXELS_PER_METER);
    this.chunkLayer.addChild(sprite);
    this.overview = { sprite, canvas, dirty: true, at: 0 };
  }

  /** Once a frame: chunk textures in view. */
  draw(cam: CameraState, screenW: number, screenH: number, nowMs: number): void {
    const terra = this.terra;
    if (!terra) return;
    const g = terra.grid;
    // Chunks with cells worn (cracks to draw), but none gone.
    for (let c = 0; c < terra.chunkWear.length; c++) {
      const v = terra.chunkWear[c] as number;
      if (v === this.seenWear[c]) continue;
      this.seenWear[c] = v;
      this.markStale(c);
    }
    // Chunks the sim remeshed: cells there were dug or filled.
    for (let c = 0; c < terra.chunkVersion.length; c++) {
      const v = terra.chunkVersion[c] as number;
      if (v === this.seen[c]) continue;
      this.seen[c] = v;
      noteSolid(g, this.ever, c);
      this.markStale(c);
      if (this.overview) this.overview.dirty = true;
    }

    const s = cam.zoom * PIXELS_PER_METER;
    const halfW = screenW / 2 / s;
    const halfH = screenH / 2 / s;
    const useOverview = cam.zoom < OVERVIEW_ZOOM;
    if (this.overview) {
      this.overview.sprite.visible = useOverview;
      if (useOverview && this.overview.dirty && nowMs - this.overview.at > 250) this.paintOverview();
    }
    for (const c of this.chunks.values()) c.sprite.visible = !useOverview;
    if (!useOverview) {
      const i0 = Math.max(0, Math.floor((cam.x - halfW - g.x0) / CHUNK));
      const i1 = Math.min(g.cw - 1, Math.floor((cam.x + halfW - g.x0) / CHUNK));
      const j0 = Math.max(0, Math.floor((cam.y - halfH - g.y0) / CHUNK));
      const j1 = Math.min(g.ch - 1, Math.floor((cam.y + halfH - g.y0) / CHUNK));
      for (let cj = j0; cj <= j1; cj++) {
        for (let ci = i0; ci <= i1; ci++) {
          const c = cj * g.cw + ci;
          const have = this.chunks.get(c);
          if (have && !have.stale) continue;
          this.paintChunk(c, have);
        }
      }
      if (this.chunks.size > MAX_CHUNKS) this.evict(cam);
    }
  }

  /** A blast at (x, y): the cells left standing around it burn darker, fully inside its radius, fading out over 4 m past it. */
  scorchAt(x: number, y: number, radius: number): void {
    const terra = this.terra;
    if (!terra) return;
    const g = terra.grid;
    const reach = radius + SCORCH_BAND;
    const i0 = Math.max(0, Math.floor(x - reach - g.x0));
    const i1 = Math.min(g.w - 1, Math.floor(x + reach - g.x0));
    const j0 = Math.max(0, Math.floor(y - reach - g.y0));
    const j1 = Math.min(g.h - 1, Math.floor(y + reach - g.y0));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = j * g.w + i;
        if (g.mat[k] === 0) continue;
        const dx = g.x0 + i + 0.5 - x;
        const dy = g.y0 + j + 0.5 - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > reach) continue;
        this.scorch[k] = Math.min(255, (this.scorch[k] as number) + Math.round(230 * Math.min(1, 1 - (d - radius) / SCORCH_BAND)));
        this.markStale(g.chunkOf(k));
      }
    }
    if (this.overview) this.overview.dirty = true;
  }

  private markStale(c: number): void {
    const have = this.chunks.get(c);
    if (have) have.stale = true;
  }

  private evict(cam: CameraState): void {
    const g = this.terra!.grid;
    const far = [...this.chunks.entries()]
      .map(([c, cs]) => {
        const cx = g.x0 + ((c % g.cw) + 0.5) * CHUNK;
        const cy = g.y0 + (Math.floor(c / g.cw) + 0.5) * CHUNK;
        return { c, cs, d: Math.hypot(cx - cam.x, cy - cam.y) };
      })
      .sort((a, b) => b.d - a.d);
    for (const f of far.slice(0, this.chunks.size - MAX_CHUNKS)) {
      dropChunk(f.cs);
      this.chunks.delete(f.c);
    }
  }

  private paintOverview(): void {
    const o = this.overview!;
    const g = this.terra!.grid;
    const ctx = o.canvas.getContext('2d')!;
    const img = ctx.createImageData(g.w, g.h);
    paintOverviewPixels(g, this.ever, img.data);
    ctx.putImageData(img, 0, 0);
    o.sprite.texture.source.update();
    o.dirty = false;
    o.at = performance.now();
  }

  private paintChunk(c: number, have: ChunkSprite | undefined): void {
    const terra = this.terra!;
    const g = terra.grid;
    const ib = (c % g.cw) * CHUNK;
    const jb = Math.floor(c / g.cw) * CHUNK;
    // A chunk of air that never held dirt is drawn as nothing.
    const any = noteSolid(g, this.ever, c);
    if (!any) {
      if (have) dropChunk(have);
      // An empty placeholder so it is not looked at again until it changes.
      const sprite = new Sprite(Texture.EMPTY);
      this.chunks.set(c, { sprite, canvas: undefined, version: 0, stale: false });
      this.chunkLayer.addChild(sprite);
      return;
    }
    let cs = have;
    if (!cs || !cs.canvas) {
      if (cs) dropChunk(cs);
      const canvas = document.createElement('canvas');
      canvas.width = SIDE;
      canvas.height = SIDE;
      const tex = Texture.from(canvas);
      tex.source.scaleMode = 'nearest';
      const sprite = new Sprite(tex);
      const tl = toScreen({ x: g.x0 + ib, y: g.y0 + jb + CHUNK });
      sprite.position.set(tl.x, tl.y);
      sprite.scale.set(PIXELS_PER_METER / PX);
      this.chunkLayer.addChild(sprite);
      cs = { sprite, canvas, version: 0, stale: false };
      this.chunks.set(c, cs);
    }
    const ctx = cs.canvas!.getContext('2d')!;
    const img = ctx.createImageData(SIDE, SIDE);
    paintChunkPixels(g, this.ever, c, img.data, this.scorch);
    ctx.putImageData(img, 0, 0);
    cs.sprite.texture.source.update();
    cs.stale = false;
  }
}

function dropChunk(c: ChunkSprite): void {
  if (c.canvas) c.sprite.destroy({ texture: true, textureSource: true });
  else c.sprite.destroy();
}
