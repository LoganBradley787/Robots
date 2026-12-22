import { Graphics } from 'pixi.js';
import type { RopeView } from '@robots/sim-core';
import { toScreen } from './units';

const ROPE = 0xd9c9a3;
const STRAINED = 0xff7a3a;
const SHADOW = 0x2a2218;
const STICKY = 0x9fe05a;

/**
 * Grapple ropes, drawn fresh every frame along the simulated rope's points (between the last two ticks, as robots
 * are), from the grapple's barrel to its sticky end. A rope under load glows from pale toward orange as its pull nears
 * its strength; one burnt by shots or beams is drawn thinner. The sticky end is a small green blob (no hook).
 * Read-only: nothing here touches the simulation.
 */
export class RopesView {
  readonly root = new Graphics();

  /** `alpha`: how far the frame is from the last tick to the next (0 to 1), as the robots are drawn. */
  draw(ropes: readonly RopeView[], alpha = 1): void {
    const g = this.root;
    g.clear();
    for (const r of ropes) {
      const n = r.pts.length / 2;
      if (n < 2) continue;
      const pts: { x: number; y: number }[] = [];
      const at = (k: number): number => (r.prev[k] as number) + ((r.pts[k] as number) - (r.prev[k] as number)) * alpha;
      for (let i = 0; i < n; i++) pts.push(toScreen({ x: at(2 * i), y: at(2 * i + 1) }));
      const line = (): void => {
        g.moveTo((pts[0] as { x: number }).x, (pts[0] as { y: number }).y);
        for (let i = 1; i < n; i++) g.lineTo((pts[i] as { x: number }).x, (pts[i] as { y: number }).y);
      };
      const width = 1.5 + 1.5 * r.health;
      line();
      g.stroke({ color: SHADOW, width: width + 2.5, alpha: 0.4 });
      line();
      g.stroke({ color: mix(ROPE, STRAINED, r.strain), width, alpha: r.mode === 'home' ? 0.6 : 1 });
      const end = pts[n - 1] as { x: number; y: number };
      if (r.mode !== 'home') g.circle(end.x, end.y, r.mode === 'tied' ? 3.5 : 4.5).fill({ color: STICKY });
    }
  }
}

function mix(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const ch = (c: number, s: number): number => (c >> s) & 0xff;
  const m = (s: number): number => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * k) << s;
  return m(16) | m(8) | m(0);
}
