import { Texture, TilingSprite } from 'pixi.js';
import type { CameraState } from './camera';
import { PIXELS_PER_METER } from './units';

const WIDTH = 2048;
const HEIGHT = 1024;
const HORIZON = 760;

/** One seamless landscape tile, painted once. Keep the scenery independent of the simulation RNG. */
export function buildSky(): TilingSprite {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d')!;
  let seed = 53;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sky = ctx.createLinearGradient(0, 0, 0, HORIZON);
  sky.addColorStop(0, '#202934');
  sky.addColorStop(.45, '#536571');
  sky.addColorStop(.74, '#d49067');
  sky.addColorStop(1, '#ffcd83');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const sun = ctx.createRadialGradient(1570, 470, 52, 1570, 470, 360);
  sun.addColorStop(0, '#ffcb77cc');
  sun.addColorStop(1, '#ffb55000');
  ctx.fillStyle = sun;
  ctx.fillRect(1200, 100, 740, 740);
  ctx.fillStyle = '#fff2c1';
  ctx.beginPath();
  ctx.arc(1570, 470, 61, 0, Math.PI * 2);
  ctx.fill();
  // Wind-stretched streaks of cloud.
  for (let i = 0; i < 80; i++) {
    const x = random() * WIDTH, y = 160 + random() * 420;
    ctx.fillStyle = i % 2 ? '#fcd09716' : '#39435412';
    for (let k = 0; k < 5; k++) {
      const w = 25 + random() * 220;
      const h = 1 + random() * 7;
      for (const shift of [-WIDTH, 0, WIDTH]) ctx.fillRect(x + shift, y + k * 4, w, h);
    }
  }

  // Haze separates the distant hills from the factory roofs.
  for (const [base, color] of [[607, '#946a5b'], [661, '#6e5c56'], [716, '#504d4a']] as const) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, HEIGHT);
    ctx.lineTo(0, base);
    for (let x = 16; x < WIDTH; x += 16) {
      const phase = x * 2 * Math.PI / WIDTH;
      const ridge = Math.sin(phase * 5) * 49 + Math.sin(phase * 11) * 24 + Math.sin(phase * 21) * 12;
      ctx.lineTo(x, base + ridge * (740 - base) / 120 + random() * 13);
    }
    ctx.lineTo(WIDTH, base);
    ctx.lineTo(WIDTH, HEIGHT);
    ctx.fill();
  }

  const iron = '#393f40';
  for (let x = 0; x < WIDTH; x += 32) {
    const y = 680 + Math.floor(random() * 70);
    ctx.fillStyle = iron;
    ctx.fillRect(x, y, 32, HEIGHT - y);
    ctx.fillRect(x + 4, y - 9, 14, 10);
    if (random() < .3) ctx.fillRect(x + 16, y - 42, 6, 44);
    ctx.fillStyle = '#e0a967';
    for (let k = 0; k < 4; k++) if (random() < .4) ctx.fillRect(x + k * 7, y + 9, 4, 3);
  }

  function crane(x: number, y: number, scale: number) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, Math.abs(scale));
    ctx.fillStyle = ctx.strokeStyle = iron;
    ctx.lineWidth = 4;
    ctx.strokeRect(-10, 0, 20, 520);
    ctx.strokeRect(-102, -12, 382, 12);
    ctx.beginPath();
    for (let i = 0; i < 520; i += 20) {
      ctx.moveTo(-10, i);
      ctx.lineTo(10, i + 20);
    }
    for (let i = -100; i < 274; i += 12) {
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 12, -12);
    }
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-95, -12);
    ctx.lineTo(0, -85);
    ctx.lineTo(245, -12);
    ctx.moveTo(0, -85);
    ctx.lineTo(125, -12);
    ctx.stroke();
    ctx.fillRect(-4, -84, 8, 80);
    ctx.fillRect(-100, -5, 46, 31);
    ctx.fillRect(-14, -7, 43, 29);
    ctx.fillRect(186, 0, 2, 88);
    ctx.fillRect(192, 0, 2, 88);
    ctx.fillRect(184, 88, 12, 13);
    ctx.fillStyle = '#ffc26e';
    ctx.fillRect(12, 2, 12, 9);
    ctx.fillRect(-3, -90, 6, 5);
    ctx.restore();
  }
  crane(394, 414, 1);
  crane(1770, 572, -.68);
  return new TilingSprite({ texture: Texture.from(canvas) });
}

export function positionSky(sky: TilingSprite, cam: CameraState, width: number, height: number): void {
  const scale = Math.max(height / 1200, width / WIDTH);
  // Follow the ground near the surface. At altitude let the horizon recede below the viewport.
  const ground = height / 2 + cam.y * cam.zoom * PIXELS_PER_METER;
  const horizon = Math.min(ground, height * .68 + cam.y * .8);
  sky.width = width;
  sky.height = HEIGHT * scale;
  sky.y = horizon - HORIZON * scale;
  sky.tileScale.set(scale);
  sky.tilePosition.x = (width - WIDTH * scale) / 2 - cam.x * 1.5;
}
