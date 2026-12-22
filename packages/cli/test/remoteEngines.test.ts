import { describe, expect, it } from 'vitest';
import { parseWorldFile, World, type ScriptHost } from '@robots/sim-core';
import { scriptHost } from '../src/scriptHost';
import { createV8Host } from '../src/v8Host';

/**
 * next/all: the remote build's prelude calls (radio `send()` to '*', to an id and to a tag, `remotes()`, `drive()`) on
 * Fast scripts (V8 with the browser's loop guard) give the same world, tick for tick, as on QuickJS.
 */
const space = parseWorldFile({ name: 'space', ground: { width: 10, thickness: 2 }, spawn: { x: 0, y: 300 } });

const COMMAND = `
  function tick() {
    const r = remotes();
    for (const d of r) drive(d.id, 'gyro', 'spin', ((frame + d.id) % 20) / 20 - 0.5);
    if (frame % 7 === 0) send('*', { frame: frame, n: r.length });
    if (frame % 11 === 0 && r.length > 0) send(String(r[0].id), { to: 'one' });
    if (frame % 13 === 0) send('ears', { to: 'tag' });
    for (const m of inbox) log('cmd heard ' + JSON.stringify(m.data) + ' from ' + m.robot);
  }`;
const EAR = `
  function tick() {
    for (const m of inbox) { log('ear ' + JSON.stringify(m.data)); send(String(m.robot), { back: frame }); }
  }`;

async function scene(host: ScriptHost): Promise<{ hashes: string[]; logs: string[] }> {
  const w = await World.create({ seed: 1, gravityY: 0, scripts: host }, space);
  w.spawnBlueprint({ format: 1, name: 'cmd', grid: ['C  N  B'], scripts: [{ id: 'c', source: COMMAND }] }, { x: 0, y: 300 });
  for (const x of [60, 120, 180]) w.spawnBlueprint({ format: 1, name: 'drone', remote: true, grid: ['C  N  G'] }, { x, y: 300 });
  w.spawnBlueprint({ format: 1, name: 'ear', grid: ['C  N  B'], scripts: [{ id: 'e', source: EAR }], legend: { C: { part: 'core', tags: ['ears'] } } }, { x: -60, y: 300 });
  const hashes: string[] = [];
  for (let i = 0; i < 120; i++) {
    w.step();
    if (i % 10 === 9) hashes.push(w.hash());
  }
  const logs = w.scriptLogs.map((l) => `${l.tick} ${l.robot} ${l.text}`);
  w.dispose();
  return { hashes, logs };
}

describe('remote control on both script engines', () => {
  it('send over radio, remotes() and drive() give the same world on guarded V8 as on QuickJS', async () => {
    const q = await scene(await scriptHost());
    const v = await scene(await createV8Host({ guard: true }));
    expect(q.logs.some((l) => l.includes('ear {"frame"'))).toBe(true);
    expect(q.logs.some((l) => l.includes('cmd heard {"back"'))).toBe(true);
    expect(v.logs).toEqual(q.logs);
    expect(v.hashes).toEqual(q.hashes);
  });
});
