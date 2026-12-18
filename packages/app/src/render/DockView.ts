import { Container, Graphics, Text } from 'pixi.js';
import { PIXELS_PER_METER, toScreen } from './units';

const ARC = 0x4fc8ff;
const ARC_HOT = 0xd6f4ff;
const YELLOW = 0xf2c230;
const BLACK = 0x1a1c20;
const ZZ = 0xbfd8ff;

export interface DockDraw {
  links: readonly { x1: number; y1: number; x2: number; y2: number; reach: number }[];
  seams: readonly { x: number; y: number; nx: number; ny: number; health: number }[];
  sleepers: readonly { x: number; y: number; robot: number }[];
}

/**
 * Combine (dock parts), drawn fresh each frame: blue magnet arcs between a socket pulling a plug (three bezier arcs
 * that bow less and glow brighter as the gap closes, flickering by the sim's tick, never by random), a hazard stripe
 * on every seam (red when the seam is nearly shot through), and a slow "zz" over each sleeping guest core.
 * Read only: nothing here touches the simulation.
 */
export class DockView {
  readonly root = new Container();
  private readonly g = new Graphics();
  private readonly glow = new Graphics();
  private readonly zz: Text[] = [];

  constructor() {
    this.glow.blendMode = 'add';
    this.root.addChild(this.g);
    this.root.addChild(this.glow);
  }

  draw(docks: DockDraw, tick: number, seconds: number): void {
    const g = this.g;
    const glow = this.glow;
    g.clear();
    glow.clear();
    for (const l of docks.links) {
      const a = toScreen({ x: l.x1, y: l.y1 });
      const b = toScreen({ x: l.x2, y: l.y2 });
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const close = 1 - Math.min(1, len / (l.reach * PIXELS_PER_METER));
      const px = -dy / len;
      const py = dx / len;
      for (let i = 0; i < 3; i++) {
        // Each arc bows to its own side by a flicker that steps with the tick.
        const phase = ((tick * 7 + i * 13) % 11) / 11;
        const bow = (i - 1) * (0.35 - 0.25 * close) * len + (phase - 0.5) * 6;
        const cx = a.x + dx / 2 + px * bow;
        const cy = a.y + dy / 2 + py * bow;
        glow.moveTo(a.x, a.y).quadraticCurveTo(cx, cy, b.x, b.y).stroke({ color: ARC, width: 5, alpha: 0.25 + 0.35 * close });
        glow.moveTo(a.x, a.y).quadraticCurveTo(cx, cy, b.x, b.y).stroke({ color: ARC_HOT, width: 1.5 + close, alpha: 0.6 + 0.4 * close });
      }
      glow.circle(a.x, a.y, 4 + 4 * close).fill({ color: ARC, alpha: 0.5 });
      glow.circle(b.x, b.y, 3 + 3 * close).fill({ color: ARC, alpha: 0.5 });
    }
    for (const s of docks.seams) {
      // The seam line, along the clamp face (perpendicular to its normal), one cell wide.
      const c = toScreen({ x: s.x, y: s.y });
      const tx = -s.ny;
      const ty = s.nx;
      // Screen y is flipped.
      const ux = tx;
      const uy = -ty;
      const half = 0.5 * PIXELS_PER_METER;
      const n = 6;
      for (let i = 0; i < n; i++) {
        const k0 = -half + (2 * half * i) / n;
        const k1 = -half + (2 * half * (i + 1)) / n;
        const color = s.health < 0.35 ? (i % 2 === 0 ? 0xff3030 : BLACK) : i % 2 === 0 ? YELLOW : BLACK;
        g.moveTo(c.x + ux * k0, c.y + uy * k0).lineTo(c.x + ux * k1, c.y + uy * k1).stroke({ color, width: 4, alpha: 0.95 });
      }
    }
    let used = 0;
    for (const z of docks.sleepers) {
      let t = this.zz[used];
      if (!t) {
        t = new Text({ text: 'zz', style: { fontFamily: 'monospace', fontWeight: 'bold', fontSize: 13, fill: ZZ } });
        t.anchor.set(0.5);
        this.zz.push(t);
        this.root.addChild(t);
      }
      used++;
      const p = toScreen({ x: z.x, y: z.y });
      const bob = (seconds * 0.6 + z.robot * 0.37) % 1;
      t.visible = true;
      t.position.set(p.x + 6 * bob, p.y - 14 * bob);
      t.alpha = 0.9 * (1 - bob);
      t.scale.set(0.8 + 0.4 * bob);
    }
    for (let i = used; i < this.zz.length; i++) (this.zz[i] as Text).visible = false;
  }
}
