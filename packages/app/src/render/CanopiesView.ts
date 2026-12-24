import { Graphics } from 'pixi.js';
import type { CanopyView } from '@robots/sim-core';
import { CanopyDrawing, type Shape } from './canopyShape';
import { PIXELS_PER_METER } from './units';

/** Seconds a cleared canopy fades over at the end. */
const FADE = 3;

/**
 * Parachutes and balloons (air), drawn fresh every frame from the world's canopy points, between the last tick and
 * this one (`alpha`). The shapes come from `canopyShape.ts`; this paints them. Read-only.
 */
export class CanopiesView {
  readonly root = new Graphics();
  private readonly drawing = new CanopyDrawing();

  /** `time`: seconds of simulation, for the flutter (a paused game holds still). `dt`: seconds since the last frame. */
  draw(canopies: readonly CanopyView[], alpha: number, time = 0, dt = 1 / 60): void {
    const g = this.root;
    g.clear();
    for (const { shapes, left } of this.drawing.frame(canopies, alpha, time, dt)) this.paint(shapes, left === undefined ? 1 : Math.max(0, Math.min(1, left / FADE)));
  }

  private paint(shapes: readonly Shape[], alpha: number): void {
    const g = this.root;
    for (const s of shapes) {
      const pts = s.pts.map((p) => ({ x: p.x * PIXELS_PER_METER, y: -p.y * PIXELS_PER_METER }));
      if (s.kind === 'fill') g.poly(pts).fill({ color: s.color, alpha: s.alpha * alpha });
      else g.poly(pts, s.closed === true).stroke({ color: s.color, alpha: s.alpha * alpha, width: s.width * PIXELS_PER_METER, cap: 'round', join: 'round' });
    }
  }
}
