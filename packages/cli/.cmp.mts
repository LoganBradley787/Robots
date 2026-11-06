// Full duels on QuickJS and on V8, alternating, with the world hash after every tick. Prints one JSON line per run.
const WT = '/home/logan/.t3/worktrees/Robots/t3-0ef99334/packages/cli/src';
const { duel } = await import(`${WT}/commands/duel.ts`);
const { loadBlueprintFile } = await import(`${WT}/blueprintFiles.ts`);
const { createV8Host } = await import(`${WT}/v8Host.ts`);
const variant = (await import('@jitl/quickjs-wasmfile-release-sync')).default;
const { createQuickJsHost } = await import('@robots/sim-core');
const H: Record<string, number> = { 'titan-anvil-rw': 60, 'titan-anvil-r': 60, 'titan-anvil': 60, 'titan-mirage-rw': 150, 'titan-mirage-r': 150, 'titan-hive-r': 150, 'titan-palisade-r': 150, 'titan-shatter-r': 150 };
const pairs = (process.env.PAIRS ?? 'titan-anvil-rw:titan-anvil-r:1').split(' ');
const secs = Number(process.env.SECS ?? 240);
const engines = (process.env.ENGINES ?? 'quickjs,v8').split(',');
for (const p of pairs) {
  const [a, b, seed] = p.split(':') as [string, string, string];
  const runs: Record<string, any> = {};
  for (const engine of engines) {
    const host: any = engine === 'v8' ? await createV8Host() : await createQuickJsHost(variant);
    const hashes: string[] = [];
    const ent = (n: string) => ({ name: n, raw: loadBlueprintFile(n), ...(H[n] !== undefined ? { y: H[n] } : {}) });
    const c0 = process.cpuUsage(); const w0 = performance.now();
    let r: any, err: string | undefined;
    try {
      r = await duel(ent(a), ent(b), { seed: Number(seed), seconds: secs, stop: (w: any) => { if (process.env.NOHASH === undefined) hashes.push(w.hash()); return undefined; }, world: { scripts: host } });
    } catch (e) { err = String(e); }
    const c = process.cpuUsage(c0);
    runs[engine] = { hashes, r };
    console.log(JSON.stringify({ pair: p, engine, err, ticks: r?.ticks, winner: r?.winner, why: r?.why, finalHash: r?.finalHash, crashes: r?.scriptCrashes?.length, cpuMsPerTick: ((c.user + c.system) / 1000 / (r?.ticks ?? 1)).toFixed(3), wallMsPerTick: ((performance.now() - w0) / (r?.ticks ?? 1)).toFixed(3), avgMs: r?.timing.avgMs.toFixed(3), scriptMs: r?.timing.scriptMs.toFixed(3), restMs: r?.timing.restMs.toFixed(3), unsure: host.unsure, counts: host.counts }));
  }
  if (runs.quickjs && runs.v8) {
    const q = runs.quickjs.hashes, v = runs.v8.hashes;
    let first = -1; for (let i = 0; i < Math.max(q.length, v.length); i++) if (q[i] !== v[i]) { first = i + 1; break; }
    const strip = (r: any) => r && JSON.stringify({ ...r, timing: undefined });
    console.log(JSON.stringify({ pair: p, compare: true, ticksCompared: Math.min(q.length, v.length), firstDifferentTick: first, reportsEqual: strip(runs.quickjs.r) === strip(runs.v8.r) }));
  }
}
