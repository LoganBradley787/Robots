/**
 * Draws sample sheets of the parachute and the balloon to PNG files, from the same shapes the game paints
 * (`src/render/canopyShape.ts`), with a small polygon filler of its own. For looking at the cloth without the game:
 *
 *   pnpm --filter @robots/app exec tsx scripts/draw-canopies.ts <output folder>
 *
 * The rows are real runs of the sim (blueprints/para-car.json dropped from 130 m, blueprints/balloon-platform.json),
 * picked at the moments worth seeing.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { World, parseWorldFile } from '@robots/sim-core';
import { CanopyDrawing, type Pt, type Shape } from '../src/render/canopyShape.ts';

const root = join(fileURLToPath(import.meta.url), '../../../..');
const out = process.argv[2] ?? join(root, 'results/canopies');
mkdirSync(out, { recursive: true });

const SS = 3;
type Rgb = [number, number, number];
const rgb = (c: number): Rgb => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

/** A picture `w` by `h` meters at `scale` pixels per meter. */
class Sheet {
  readonly pw: number;
  readonly ph: number;
  readonly px: Float32Array;
  readonly scale: number;
  constructor(w: number, h: number, scale: number, sky: number) {
    this.scale = scale;
    this.pw = Math.round(w * scale * SS);
    this.ph = Math.round(h * scale * SS);
    this.px = new Float32Array(this.pw * this.ph * 3);
    const c = rgb(sky);
    for (let i = 0; i < this.px.length; i++) this.px[i] = c[i % 3] as number;
  }
  private span(y: number, x0: number, x1: number, c: Rgb, a: number): void {
    for (let x = Math.max(0, Math.ceil(x0 - 0.5)); x <= Math.min(this.pw - 1, Math.floor(x1 - 0.5)); x++) {
      const i = (y * this.pw + x) * 3;
      for (let k = 0; k < 3; k++) this.px[i + k] = (this.px[i + k] as number) * (1 - a) + (c[k] as number) * a;
    }
  }
  poly(pts: Pt[], color: number, alpha: number): void {
    const s = this.scale * SS;
    const q = pts.map((p) => ({ x: p.x * s, y: this.ph - p.y * s }));
    const c = rgb(color);
    const y0 = Math.max(0, Math.floor(Math.min(...q.map((p) => p.y))));
    const y1 = Math.min(this.ph - 1, Math.ceil(Math.max(...q.map((p) => p.y))));
    for (let y = y0; y <= y1; y++) {
      const cuts: { x: number; w: number }[] = [];
      for (let i = 0; i < q.length; i++) {
        const a = q[i] as Pt;
        const b = q[(i + 1) % q.length] as Pt;
        if (a.y <= y + 0.5 === b.y <= y + 0.5) continue;
        cuts.push({ x: a.x + ((y + 0.5 - a.y) / (b.y - a.y)) * (b.x - a.x), w: a.y < b.y ? 1 : -1 });
      }
      cuts.sort((a, b) => a.x - b.x);
      let wind = 0;
      for (let i = 0; i + 1 < cuts.length; i++) {
        wind += (cuts[i] as { w: number }).w;
        if (wind !== 0) this.span(y, (cuts[i] as { x: number }).x, (cuts[i + 1] as { x: number }).x, c, alpha);
      }
    }
  }
  line(pts: Pt[], color: number, alpha: number, width: number, closed: boolean): void {
    const s = this.scale * SS;
    const q = (closed ? [...pts, pts[0] as Pt] : pts).map((p) => ({ x: p.x * s, y: this.ph - p.y * s }));
    const r = Math.max(0.5, (width * s) / 2);
    const c = rgb(color);
    const hit = new Set<number>();
    for (let i = 0; i + 1 < q.length; i++) {
      const a = q[i] as Pt;
      const b = q[i + 1] as Pt;
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      for (let y = Math.max(0, Math.floor(Math.min(a.y, b.y) - r)); y <= Math.min(this.ph - 1, Math.ceil(Math.max(a.y, b.y) + r)); y++)
        for (let x = Math.max(0, Math.floor(Math.min(a.x, b.x) - r)); x <= Math.min(this.pw - 1, Math.ceil(Math.max(a.x, b.x) + r)); x++) {
          const t = l2 > 0 ? Math.max(0, Math.min(1, ((x + 0.5 - a.x) * (b.x - a.x) + (y + 0.5 - a.y) * (b.y - a.y)) / l2)) : 0;
          if ((a.x + (b.x - a.x) * t - x - 0.5) ** 2 + (a.y + (b.y - a.y) * t - y - 0.5) ** 2 <= r * r) hit.add(y * this.pw + x);
        }
    }
    for (const i of hit) for (let k = 0; k < 3; k++) this.px[i * 3 + k] = (this.px[i * 3 + k] as number) * (1 - alpha) + (c[k] as number) * alpha;
  }
  /** Paints shapes with the world point `from` at the sheet's `to`. */
  shapes(list: readonly Shape[], from: Pt, to: Pt): void {
    const move = (p: Pt): Pt => ({ x: p.x - from.x + to.x, y: p.y - from.y + to.y });
    for (const s of list) {
      if (s.kind === 'fill') this.poly(s.pts.map(move), s.color, s.alpha);
      else this.line(s.pts.map(move), s.color, s.alpha, s.width, s.closed === true);
    }
  }
  save(file: string): void {
    const w = Math.floor(this.pw / SS);
    const h = Math.floor(this.ph / SS);
    const png = new PNG({ width: w, height: h });
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        for (let k = 0; k < 3; k++) {
          let v = 0;
          for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) v += this.px[((y * SS + j) * this.pw + x * SS + i) * 3 + k] as number;
          png.data[(y * w + x) * 4 + k] = Math.round(v / (SS * SS));
        }
        png.data[(y * w + x) * 4 + 3] = 255;
      }
    writeFileSync(file, PNG.sync.write(png));
    console.log(file);
  }
}

const SKY = 0x7fa8c9;
const GROUND = 0x5b6b45;
const HULL = 0x8d949e;
const load = (name: string): Record<string, unknown> => {
  const bp = JSON.parse(readFileSync(join(root, `blueprints/${name}.json`), 'utf8')) as Record<string, unknown>;
  // The sheets drive the parts themselves: no scripts.
  delete bp['scripts'];
  return bp;
};
const flat = parseWorldFile({ name: 'sky', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });

/** Runs a robot and draws its canopies at the given seconds, one cell each. */
async function strip(file: string, name: string, y: number, keys: { key: string; at: number }[], at: number[], cell: { w: number; h: number }, look: number, scale: number, hurt?: (w: World, t: number) => void): Promise<void> {
  const w = await World.create({ seed: 1 }, flat);
  const r = w.spawnBlueprint(load(name), { x: 0, y });
  const sheet = new Sheet(cell.w * at.length, cell.h, scale, SKY);
  const drawing = new CanopyDrawing();
  let next = 0;
  for (let i = 0; next < at.length; i++) {
    const t = i / 60;
    const down = keys.filter((k) => Math.round(k.at * 60) === i).map((k) => k.key);
    w.step(down.length > 0 ? [{ robot: r.id, pressed: down, released: [] }] : []);
    hurt?.(w, t);
    const frame = drawing.frame(w.liveCanopies(), 1, t, 1 / 60);
    if (t < (at[next] as number)) continue;
    const body = w.physics.state(r.groups[0]?.bodyId as number);
    const from = { x: body.x, y: Math.max(0, body.y - look) };
    const to = { x: cell.w * (next + 0.5), y: 1 };
    if (from.y < 1) sheet.poly([{ x: cell.w * next, y: 0 }, { x: cell.w * (next + 1), y: 0 }, { x: cell.w * (next + 1), y: 1 - from.y }, { x: cell.w * next, y: 1 - from.y }], GROUND, 1);
    for (const p of r.parts.values()) {
      const g = r.groups[p.group];
      if (!g || !w.physics.hasBody(g.bodyId)) continue;
      const s = w.physics.state(g.bodyId);
      const c = Math.cos(s.angle);
      const n = Math.sin(s.angle);
      const q = ([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const).map(([dx, dy]) => {
        const lx = p.localX + dx;
        const ly = p.localY + dy;
        return { x: s.x + c * lx - n * ly - from.x + to.x, y: s.y + n * lx + c * ly - from.y + to.y };
      });
      sheet.poly(q, HULL, 1);
      sheet.line(q, 0x454a52, 1, 0.06, true);
    }
    for (const f of frame) sheet.shapes(f.shapes, from, to);
    next++;
  }
  sheet.save(join(out, file));
  w.dispose();
}

const tear = (w: World, t: number): void => {
  // Shells across the canopy: the second panel torn through, the last one holed.
  if (Math.abs(t - 6) > 1e-6) return;
  const list = (w as unknown as { canopies: { list: { panels: number[] }[] } }).canopies.list;
  for (const cp of list) {
    cp.panels[1] = 0;
    cp.panels[3] = 8;
  }
};
await strip('chute-opening.png', 'para-car', 200, [{ key: 'o', at: 2 }], [2.1, 2.25, 2.45, 2.6, 2.75, 2.9, 3.1, 4], { w: 8, h: 14 }, 1, 26);
await strip('chute-hanging.png', 'para-car', 200, [{ key: 'o', at: 2 }], [5, 5.9, 6.2, 7.5], { w: 13, h: 14 }, 1, 26, tear);
await strip('chute-landing.png', 'para-car', 40, [{ key: 'o', at: 1 }, { key: 'k', at: 9.5 }], [9, 9.6, 10, 10.6, 11.3, 12, 14, 20], { w: 9, h: 14 }, 1, 26);
await strip('balloons.png', 'balloon-platform', 5, [{ key: 'k', at: 6 }], [1, 5, 7], { w: 18, h: 13 }, 2, 26);
await strip('close-full.png', 'para-car', 200, [{ key: 'o', at: 2 }], [2.65, 5.9, 7.5], { w: 8, h: 7 }, -8, 60, tear);
await strip('close-heap.png', 'para-car', 40, [{ key: 'o', at: 1 }, { key: 'k', at: 9.5 }], [12.9, 13.4, 20], { w: 8, h: 4 }, 1, 60);
