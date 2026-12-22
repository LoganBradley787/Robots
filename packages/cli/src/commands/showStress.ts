import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defaultRegistry, FATIGUE_RATE, loadBlueprint, parseWorldFile, SNAP_NOW, staticStress, World } from '@robots/sim-core';
import { REPO_ROOT } from '../blueprintFiles';

/**
 * `pnpm sim show <bp> --stress`: the robot in free flight with every thruster and propeller at full throttle, whole,
 * solved once by the structure rule's own solver (`staticStress`, the same one the builder's X-ray draws). A digit
 * grid of the worst seam at each part (0 to 9 is 0 to 90% of what it holds, ! is at or over) and a warning per seam
 * at 90% or more, with how fast it tires there. In free flight gravity loads nothing: only thrust against the robot's
 * own inertia does. Hits, rams, landings and damage (a damaged part holds less) come on top in a fight.
 */
export async function showStress(raw: unknown): Promise<string> {
  const file = parseWorldFile(JSON.parse(readFileSync(resolve(REPO_ROOT, 'worlds/flat.json'), 'utf8')));
  const world = await World.create({ seed: 1 }, file);
  try {
    const robot = world.spawnBlueprint(raw, { x: -1000, y: 400 });
    const registry = defaultRegistry();
    const seams = staticStress(loadBlueprint(raw, registry).blueprint, registry) ?? [];
    let thrust = 0;
    for (const p of robot.parts.values()) {
      const force = p.def.behavior === 'thrust' ? Number(p.def.behaviorConfig?.maxForce ?? 0) : 0;
      if (force > 0 && p.def.acts !== undefined) thrust += force;
    }
    const worst = new Map<string, number>();
    for (const b of seams) for (const id of [b.a, b.b]) worst.set(id, Math.max(worst.get(id) ?? 0, b.ratio));
    // The grid, top row first, one character per cell: the worst seam of the part on it.
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const at = new Map<string, string>();
    for (const p of robot.parts.values()) {
      const r = worst.get(p.id);
      const ch = r === undefined ? '.' : r >= 1 ? '!' : String(Math.min(9, Math.floor(r * 10)));
      for (const fc of p.footprint ?? p.def.footprint) {
        const rot = p.rot;
        const x = p.x + (rot === 0 ? fc.x : rot === 90 ? -fc.y : rot === 180 ? -fc.x : fc.y);
        const y = p.y + (rot === 0 ? fc.y : rot === 90 ? fc.x : rot === 180 ? -fc.y : -fc.x);
        at.set(`${x},${y}`, ch);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    let mass = 0;
    for (const p of robot.parts.values()) mass += p.def.mass;
    const top = seams.reduce((m, b) => (b.ratio > m ? b.ratio : m), 0);
    const lines = [
      `${robot.name}: ${mass.toFixed(1)} kg, ${(thrust / 1000).toFixed(2)} kN of thrust at full throttle (structure rule, free flight, whole)`,
      `worst seam: ${Math.round(100 * top)}% of what it holds${top < 0.5 ? ' (safe: room for hits and turns)' : top < 1 ? ' (holds, but a hit or damage there could break it)' : ''}`,
      'worst seam per cell, 0-9 = 0-90% of what it holds, ! at or over, . no seam (or empty):',
    ];
    for (let y = maxY; y >= minY; y--) {
      let row = '  ';
      for (let x = minX; x <= maxX; x++) row += `${at.get(`${x},${y}`) ?? ' '} `;
      lines.push(row.trimEnd());
    }
    const over = seams.filter((b) => b.ratio >= 0.9).sort((a, b) => b.ratio - a.ratio);
    for (const b of over.slice(0, 12)) {
      const r2 = b.ratio * b.ratio;
      const rate = b.ratio > 1 ? FATIGUE_RATE * r2 * r2 : 0;
      const when = b.ratio > SNAP_NOW ? 'snaps at once' : rate > 0 ? `fatigue ${(100 * rate).toFixed(1)}%/s, snaps in about ${(1 / rate).toFixed(rate > 0.1 ? 1 : 0)} s of full throttle` : 'holds, just';
      lines.push(`warn: seam ${b.a} to ${b.b} (${b.faces} face${b.faces === 1 ? '' : 's'}, ${Math.round(b.rating / 1000)} kN each) at ${Math.round(100 * b.ratio)}% at full thrust: ${when}. Wider (more faces side by side) holds bending as width squared; tougher parts on both sides hold more.`);
    }
    if (over.length > 12) lines.push(`and ${over.length - 12} more seams over 90%`);
    if (over.length === 0) lines.push('no seam over 90% at full thrust');
    return lines.join('\n');
  } finally {
    world.dispose();
  }
}
