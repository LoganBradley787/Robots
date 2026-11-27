import { beforeAll, describe, expect, it, vi } from 'vitest';

// Timed at the classic speed (`TIME_SCALE` 3), as `repair.test.ts` is, so a heal runs long enough to be cut short.
vi.mock('../src/repair/numbers', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/repair/numbers')>();
  const classic = 3;
  return { ...real, TIME_SCALE: classic, jobSeconds: (...a: Parameters<typeof real.jobSeconds>) => (real.jobSeconds(...a) / real.TIME_SCALE) * classic };
});
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { PartInstance, Robot } from '../src/world/Robot';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { BUSY_SECONDS, busyTicks } from '../src/repair/numbers';
import { readFileSync } from 'node:fs';
import { resolveScripts } from '../src/blueprint/scripts';
import { defaultRegistry } from '../src/parts/registry';
import { parsePartDef } from '../src/parts/parsePartDef';

/**
 * A part cannot be healed while it is in use, or for `BUSY_SECONDS` after (Logan, 2026-11-22): each def lists the
 * channels that make it busy (`busy`). Parts without the list (armor, frames, the core) heal at any time.
 */

const open = parseWorldFile({ name: 'open', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });
const registry = defaultRegistry();
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

/** A laser on its side left of a frame, then the core and an armor plate. */
const LASER_BOT = { grid: ['.  L  F  C  A'], legend: { L: { part: 'laser', rot: 90, tags: ['gun'] } } };
const LASER = 'laser@1,0';

/**
 * A script: `body` runs every tick (it may push to `out`), and on tick `end` it logs `out` as JSON once. `frame` is
 * the tick, as scripts count it.
 */
const script = (body: string, end: number): { id: string; source: string } => ({
  id: 'pilot',
  source: `const out = [];\nfunction tick() {\n${body}\nif (frame === ${end}) log(JSON.stringify(out));\n}`,
});

async function run(bp: Record<string, unknown>, body: string, end: number, setup?: (r: Robot) => void, each?: (r: Robot) => void): Promise<{ w: World; r: Robot; out: unknown[] }> {
  // `each` runs after every tick.
  const w = await World.create({ seed: 1, scripts: host }, open);
  const r = w.spawnBlueprint({ format: 1, name: 'bot', ...bp, scripts: [script(body, end)] }, { x: 0, y: 0.6 });
  // Juice to heal with from the start (a scrap at this speed takes seconds).
  r.repair = { tank: 100, jobs: [] };
  setup?.(r);
  for (let i = 0; i <= end + 1; i++) {
    w.step();
    each?.(r);
  }
  const line = w.scriptLogs.find((l) => l.text.startsWith('['));
  return { w, r, out: line ? (JSON.parse(line.text) as unknown[]) : [] };
}

const hurt = (r: Robot, id: string, share: number): PartInstance => {
  const p = r.parts.get(id) as PartInstance;
  p.health = share * p.def.health;
  return p;
};

describe('a part in use cannot be healed', () => {
  it('a busy laser\'s heal is refused, and it heals 1 s after fire drops to 0', async () => {
    // Fires on frames 5 to 40, then tries to heal every frame from 41, reading `busy`, until a heal goes through.
    // The script keeps a summary: [refused while firing, frames refused after, busy on the first and last of those,
    // the frame it went through, busy then].
    const body = `
      if (frame >= 5 && frame <= 40) set('gun', 'fire', 1);
      if (frame === 20) out.push(heal('${LASER}').why);
      if (frame > 40 && out.length < 6) {
        const busy = own({ of: '${LASER}' })[0].busy;
        const h = heal('${LASER}');
        if (h.ok) out.push(frame, busy);
        else if (h.why === 'in use') { out[1] = (out[1] || 0) + 1; if (out[1] === 1) out[2] = busy; out[3] = busy; }
        else out.push('refused: ' + h.why);
      }`;
    const { w, r, out } = await run(LASER_BOT, body, 140, (bot) => hurt(bot, LASER, 0.5));
    const ticks = Math.round(BUSY_SECONDS / w.dt);
    const [firing, waited, first, last, healedAt, busyThen] = out as [string, number, number, number, number, number];
    expect(firing).toBe('in use');
    // Last fired on frame 40: refused through frame 100, healed on frame 101, a full second after its last busy tick ended.
    expect(waited).toBe(ticks);
    expect(healedAt).toBe(40 + 1 + ticks);
    // `busy` counts down the seconds left: 1 s the frame after it fired, one tick's worth the frame before, 0 when healable.
    expect(first).toBeCloseTo(BUSY_SECONDS, 10);
    expect(last).toBeCloseTo(w.dt, 10);
    expect(busyThen).toBe(0);
    expect(r.repair?.jobs.map((j) => j.part)).toEqual([LASER]);
    w.dispose();
  });

  it('a running heal is dropped the tick its part becomes busy, and keeps what it gained', async () => {
    const body = `
      if (frame === 5) out.push(heal('${LASER}'));
      if (frame === 30) { out.push(jobs().jobs.length); set('gun', 'fire', 1); }
      if (frame === 31) { out.push(jobs().jobs.length); out.push(heal('${LASER}')); }`;
    const seen: number[] = [];
    const { w, r, out } = await run(LASER_BOT, body, 40, (bot) => hurt(bot, LASER, 0.2), (bot) => seen.push((bot.parts.get(LASER) as PartInstance).health));
    const laser = r.parts.get(LASER) as PartInstance;
    expect(out[0]).toMatchObject({ ok: true });
    expect(out[1]).toBe(1);
    expect(out[2]).toBe(0);
    expect(out[3]).toEqual({ ok: false, why: 'in use' });
    // It healed from 20 percent before it was stopped, short of full, and nothing since.
    expect(laser.health).toBeGreaterThan(0.2 * laser.def.health);
    expect(laser.health).toBeLessThan(laser.def.health);
    expect(new Set(seen.slice(-10))).toEqual(new Set([laser.health]));
    expect(r.repair?.jobs).toEqual([]);
    w.dispose();
  });

  it('an armor plate heals under fire, next to a laser that cannot', async () => {
    const bp = { grid: ['.  L  F  C  A  A'], legend: { L: { part: 'laser', rot: 90, tags: ['gun'] } } };
    const plate = 'armorplate@4,0';
    const body = `
      if (frame >= 2) set('gun', 'fire', 1);
      if (frame === 10) { out.push(heal('${plate}')); out.push(heal('${LASER}')); }
      if (frame === 11) out.push(own({ of: '${plate}' })[0].busy);`;
    // The plate is hit a little every tick (a stand-in for a beam), and still comes back up.
    let start = 0;
    const { w, r, out } = await run(
      bp,
      body,
      300,
      (bot) => {
        hurt(bot, LASER, 0.5);
        start = hurt(bot, plate, 0.3).health;
      },
      (bot) => {
        const p = bot.parts.get(plate) as PartInstance;
        p.health -= 0.01;
      },
    );
    expect(out[0]).toMatchObject({ ok: true });
    expect(out[1]).toEqual({ ok: false, why: 'in use' });
    expect(out[2]).toBe(0);
    expect((r.parts.get(plate) as PartInstance).health).toBeGreaterThan(start + 1);
    w.dispose();
  });

  it('a gyro left on its defaults is busy (damp is 1); switched off, it heals a second later', async () => {
    const bp = { grid: ['G  C  A'], legend: { A: { part: 'armorplate' } } };
    const body = `
      if (frame === 10) out.push(heal('gyro@0,0'), own({ of: 'gyro@0,0' })[0].busy);
      if (frame >= 20) { set('gyro@0,0', 'spin', 0); set('gyro@0,0', 'damp', 0); }
      if (frame === 79) out.push(heal('gyro@0,0'));
      if (frame === 80) out.push(heal('gyro@0,0'));`;
    const { w, out } = await run(bp, body, 90, (bot) => hurt(bot, 'gyro@0,0', 0.5));
    expect(out[0]).toEqual({ ok: false, why: 'in use' });
    expect(out[1]).toBeCloseTo(BUSY_SECONDS, 10);
    // Last busy on frame 19 (damp still 1): refused on frame 79, healed on 80.
    expect(out[2]).toEqual({ ok: false, why: 'in use' });
    expect(out[3]).toMatchObject({ ok: true });
    w.dispose();
  });

  it('a reactor at push 0 heals; pushed, it does not', async () => {
    const bp = { grid: ['R  C  A'], legend: { R: { part: 'smallreactor' }, A: { part: 'armorplate' } } };
    const calm = `
      if (frame === 10) out.push(heal('smallreactor@0,0'));`;
    const a = await run(bp, calm, 12, (bot) => hurt(bot, 'smallreactor@0,0', 0.5));
    expect(a.out[0]).toMatchObject({ ok: true });
    a.w.dispose();
    const pushed = `
      if (frame === 1) set('smallreactor@0,0', 'push', 2);
      if (frame === 10) out.push(heal('smallreactor@0,0'), own({ of: 'smallreactor@0,0' })[0].busy);`;
    const b = await run(bp, pushed, 12, (bot) => hurt(bot, 'smallreactor@0,0', 0.5));
    expect(b.out[0]).toEqual({ ok: false, why: 'in use' });
    expect(b.out[1]).toBeGreaterThan(0);
    b.w.dispose();
  });

  it('the core and parts with no busy list read 0 and are never refused as in use', async () => {
    const bp = { grid: ['F  C  A'], legend: { A: { part: 'armorplate' } } };
    const body = `
      if (frame === 10) out.push(own().map((p) => [p.id, p.busy]), heal('core@1,0'));`;
    const { w, out } = await run(bp, body, 12, (bot) => hurt(bot, 'core@1,0', 0.5));
    expect(out[0]).toEqual([
      ['frame@0,0', 0],
      ['core@1,0', 0],
      ['armorplate@2,0', 0],
    ]);
    expect(out[1]).toMatchObject({ ok: true });
    w.dispose();
  });
});

describe('the busy list in part defs', () => {
  const base = (busy: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'thing',
    name: 'Thing',
    footprint: [{ x: 0, y: 0, faces: ['N', 'E', 'S', 'W'] }],
    mass: 1,
    health: 10,
    symmetry: 4,
    inputs: [{ name: 'fire', min: 0, max: 1, default: 0 }],
    outputs: [{ name: 'hot', min: 0, max: 1, default: 0 }],
    powerDraw: 0,
    sprite: { frame: 'part.frame' },
    busy,
    ...extra,
  });

  it('takes inputs and outputs by name', () => {
    expect(parsePartDef(base(['fire', 'hot']), 'thing.json').busy).toEqual(['fire', 'hot']);
  });

  it('refuses a name that is not one of the part\'s channels, a repeat, an empty list, and a core', () => {
    expect(() => parsePartDef(base(['fier']), 'thing.json')).toThrow("thing.json: busy[0] 'fier' is not one of this part's inputs or outputs (fire, hot)");
    expect(() => parsePartDef(base(['fire', 'fire']), 'thing.json')).toThrow("busy[1] repeats 'fire'");
    expect(() => parsePartDef(base([]), 'thing.json')).toThrow('busy must list at least one channel');
    expect(() => parsePartDef(base(['fire'], { role: 'core' }), 'thing.json')).toThrow('a core can always be healed');
  });

  it('every stock part either lists its own channels or none, and the always-healable ones list none', () => {
    for (const id of ['armorplate', 'frame', 'battery', 'densebattery', 'cell', 'core', 'solar']) expect(registry.get(id).busy, id).toBeUndefined();
    expect(registry.get('gyro').busy).toEqual(['spin', 'damp']);
    expect(registry.get('cannon').busy).toEqual(['fire', 'charged']);
  });
});

describe('a bay is in use only while it builds (Logan, 2026-11-26)', () => {
  it('busy while a copy is under way, healable 1 s after it holds the finished copy', async () => {
    const flatFile = parseWorldFile(JSON.parse(readFileSync(new URL('../../../worlds/flat.json', import.meta.url), 'utf8')));
    const bpFile = (file: string): string => readFileSync(new URL(`../../../blueprints/${file}`, import.meta.url), 'utf8');
    const w = await World.create({ seed: 1, scripts: host }, flatFile);
    const d = w.spawnBlueprint(resolveScripts(JSON.parse(bpFile('fab-drone.json')), bpFile).raw, { x: -100, y: 15 });
    const bay = d.parts.get('fabbay@7,3') as PartInstance;
    let builtAt = -1;
    for (let t = 0; t < 400; t++) {
      w.step();
      if (t === 120) {
        // Mid-build: building reads 1 and the bay is in use.
        expect(w.partOutput(d.id, bay.id, 'building')).toBe(1);
        expect(busyTicks(bay, w.tick, w.dt)).toBeGreaterThan(0);
      }
      if (builtAt < 0 && w.events.some((e) => e.kind === 'built' && e.robot === d.id)) builtAt = w.tick;
    }
    expect(builtAt).toBeGreaterThan(0);
    // Holding the finished copy: building reads 0, progress still reads 1, and it heals once its last busy tick is 1 s gone.
    expect(w.partOutput(d.id, bay.id, 'ready')).toBe(1);
    expect(w.partOutput(d.id, bay.id, 'progress')).toBe(1);
    expect(w.partOutput(d.id, bay.id, 'building')).toBe(0);
    expect(w.tick - builtAt).toBeGreaterThan(Math.round(BUSY_SECONDS / w.dt));
    expect(busyTicks(bay, w.tick, w.dt)).toBe(0);
    w.dispose();
  });
});

describe('a bay held idle by `make` (Logan, 2026-11-26)', () => {
  it('make 0 starts nothing and is not in use; back at 1 it builds as before, one hold later', async () => {
    const flatFile = parseWorldFile(JSON.parse(readFileSync(new URL('../../../worlds/flat.json', import.meta.url), 'utf8')));
    const bpFile = (file: string): string => readFileSync(new URL(`../../../blueprints/${file}`, import.meta.url), 'utf8');
    const raw = resolveScripts(JSON.parse(bpFile('fab-drone.json')), bpFile).raw as Record<string, unknown>;
    // Held idle for the first 3 s (frames run from 1), then let go.
    const hold = { id: 'hold', source: "function tick() { set('bay', 'make', frame <= 180 ? 0 : 1); }" };
    const run = async (held: boolean): Promise<{ builtAt: number; busyAt60: number; progressAt170: number }> => {
      const w = await World.create({ seed: 1, scripts: host }, flatFile);
      const d = w.spawnBlueprint({ ...raw, scripts: [...(raw.scripts as unknown[]), ...(held ? [hold] : [])] }, { x: -100, y: 15 });
      const bay = d.parts.get('fabbay@7,3') as PartInstance;
      let builtAt = -1;
      let busyAt60 = -1;
      let progressAt170 = -1;
      for (let t = 0; t < 600 && builtAt < 0; t++) {
        w.step();
        if (w.tick === 90) busyAt60 = busyTicks(bay, w.tick, w.dt);
        if (w.tick === 170) progressAt170 = w.partOutput(d.id, bay.id, 'progress') ?? -1;
        if (w.events.some((e) => e.kind === 'built' && e.robot === d.id)) builtAt = w.tick;
      }
      w.dispose();
      return { builtAt, busyAt60, progressAt170 };
    };
    const free = await run(false);
    const held = await run(true);
    // Held: no progress, and healable (not in use) once a second has passed with nothing built.
    expect(held.progressAt170).toBe(0);
    expect(held.busyAt60).toBe(0);
    // Free, it is building and in use by then.
    expect(free.busyAt60).toBeGreaterThan(0);
    // Let go at frame 181, it builds in the same time it takes free.
    expect(held.builtAt - free.builtAt).toBeGreaterThanOrEqual(175);
    expect(held.builtAt - free.builtAt).toBeLessThanOrEqual(185);
  });
});
