import { Graphics } from 'pixi.js';
import type { CanopyView } from '@robots/sim-core';
import { toScreen } from './units';

const LINE = 0xd9d2c0;
const CLOTH_A = 0xf2ede2;
const CLOTH_B = 0xd8532f;
const CLOTH_EDGE = 0x5a3a2a;
const BAG = 0xd8402f;
const BAG_SHINE = 0xffb4a0;
const BAG_EDGE = 0x6a1a12;

/**
 * Parachutes and balloons (air), drawn fresh every frame from the world's canopy points, between the last tick and
 * this one (`alpha`): the lines from the part's tie to each point, then the canopy as panels in two colors bowed out
 * away from the tie (a torn panel is a ragged gap), or a bag as a round balloon on its string. Read-only.
 */
export class CanopiesView {
  readonly root = new Graphics();

  draw(canopies: readonly CanopyView[], alpha: number): void {
    const g = this.root;
    g.clear();
    for (const cp of canopies) {
      const pts = cp.nodes.map((p) => toScreen({ x: p.px + (p.x - p.px) * alpha, y: p.py + (p.y - p.py) * alpha }));
      const tie = cp.tie ? toScreen({ x: cp.tie.px + (cp.tie.x - cp.tie.px) * alpha, y: cp.tie.py + (cp.tie.y - cp.tie.py) * alpha }) : undefined;
      if (cp.radius > 0) {
        const c = pts[0];
        if (!c) continue;
        const r = toScreen({ x: cp.radius, y: 0 }).x - toScreen({ x: 0, y: 0 }).x;
        if (tie) g.moveTo(tie.x, tie.y).quadraticCurveTo((tie.x + c.x) / 2 + 3, (tie.y + c.y) / 2, c.x, c.y + r * 1.05).stroke({ color: LINE, width: 1.5, alpha: 0.9 });
        g.ellipse(c.x, c.y, r * 0.92, r * 1.05).fill({ color: BAG }).stroke({ color: BAG_EDGE, width: 2 });
        g.ellipse(c.x - r * 0.35, c.y - r * 0.4, r * 0.22, r * 0.32).fill({ color: BAG_SHINE, alpha: 0.6 });
        g.poly([c.x - 3, c.y + r * 1.15, c.x + 3, c.y + r * 1.15, c.x, c.y + r * 1.0]).fill({ color: BAG_EDGE });
        continue;
      }
      if (tie) for (const p of pts) g.moveTo(tie.x, tie.y).lineTo(p.x, p.y).stroke({ color: LINE, width: 1, alpha: 0.8 });
      // Which way the canopy bows: away from its tie (or, loose, away from its points' first-to-last chord's left).
      let mx = 0;
      let my = 0;
      for (const p of pts) {
        mx += p.x;
        my += p.y;
      }
      mx /= Math.max(1, pts.length);
      my /= Math.max(1, pts.length);
      let ox = tie ? mx - tie.x : 0;
      let oy = tie ? my - tie.y : -1;
      const ol = Math.hypot(ox, oy) || 1;
      ox /= ol;
      oy /= ol;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        if (!a || !b) continue;
        const health = cp.panels[i] ?? 0;
        const span = Math.hypot(b.x - a.x, b.y - a.y);
        const bow = span * (0.18 + 0.25 * cp.fill);
        const cx = (a.x + b.x) / 2 + ox * bow;
        const cy = (a.y + b.y) / 2 + oy * bow;
        if (health <= 0) {
          // Torn: two rags hanging off the points.
          g.moveTo(a.x, a.y).lineTo(a.x + (cx - a.x) * 0.35, a.y + (cy - a.y) * 0.35 + 4).stroke({ color: CLOTH_EDGE, width: 2, alpha: 0.8 });
          g.moveTo(b.x, b.y).lineTo(b.x + (cx - b.x) * 0.35, b.y + (cy - b.y) * 0.35 + 4).stroke({ color: CLOTH_EDGE, width: 2, alpha: 0.8 });
          continue;
        }
        const color = i % 2 === 0 ? CLOTH_A : CLOTH_B;
        g.moveTo(a.x, a.y).quadraticCurveTo(cx, cy, b.x, b.y).lineTo(a.x, a.y).fill({ color, alpha: 0.55 + 0.45 * cp.fill });
        g.moveTo(a.x, a.y).quadraticCurveTo(cx, cy, b.x, b.y).stroke({ color: CLOTH_EDGE, width: 1.5, alpha: health < 0.5 ? 0.5 : 0.9 });
        // A hurt panel shows a hole.
        if (health < 1) g.circle((a.x + b.x) / 2 + ox * bow * 0.5, (a.y + b.y) / 2 + oy * bow * 0.5, 1.5 + 3 * (1 - health)).fill({ color: 0x1a1a1a, alpha: 0.7 });
      }
    }
  }
}
