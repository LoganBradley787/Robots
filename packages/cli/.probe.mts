// QuickJS headroom over full duels: budget units (interrupt-handler calls) per script call, and memory per script.
import { QuickJSRuntime, QuickJSWASMModule } from '/home/logan/.t3/worktrees/Robots/t3-0ef99334/node_modules/.pnpm/quickjs-emscripten-core@0.32.0/node_modules/quickjs-emscripten-core/dist/index.mjs';
const WT = '/home/logan/.t3/worktrees/Robots/t3-0ef99334/packages/cli/src';
const { duel } = await import(`${WT}/commands/duel.ts`);
const { loadBlueprintFile } = await import(`${WT}/blueprintFiles.ts`);
const variant = (await import('@jitl/quickjs-wasmfile-release-sync')).default;
const { createQuickJsHost } = await import('@robots/sim-core');
let units = 0;
const setIH = (QuickJSRuntime as any).prototype.setInterruptHandler;
(QuickJSRuntime as any).prototype.setInterruptHandler = function (h: any) { return setIH.call(this, (rt: any) => { units++; return h(rt); }); };
let made: any[] | undefined;
const newRt = (QuickJSWASMModule as any).prototype.newRuntime;
(QuickJSWASMModule as any).prototype.newRuntime = function (...a: any[]) { const r = newRt.apply(this, a); made?.push(r); return r; };
const memOf = (rt: any): number => { try { const m = /memory used\s+\d+\s+(\d+)/.exec(rt.dumpMemoryUsage()); return m ? Number(m[1]) : -1; } catch { return -1; } };
const H: Record<string, number> = { 'titan-anvil-rw': 60, 'titan-anvil-r': 60, 'titan-mirage-rw': 150, 'titan-mirage-r': 150, 'titan-hive-r': 150, 'titan-palisade-r': 150, 'titan-shatter-r': 150 };
for (const p of (process.env.PAIRS ?? '').split(' ')) {
  const [a, b, seed] = p.split(':') as [string, string, string];
  const base: any = await createQuickJsHost(variant);
  const per = new Map<string, { calls: number; maxUnits: number; sumUnits: number; maxMem: number; compileUnits: number; instances: number }>();
  const host = { compile(source: string, opts: any) {
    made = []; const u0 = units;
    const r = base.compile(source, opts);
    const rt = made[0]; made = undefined;
    const name = String(opts.name).replace(/#\d+$/, '');
    const e = per.get(name) ?? { calls: 0, maxUnits: 0, sumUnits: 0, maxMem: 0, compileUnits: 0, instances: 0 };
    e.instances++; e.compileUnits = Math.max(e.compileUnits, units - u0); per.set(name, e);
    if (!r.ok) return r;
    const inst = r.instance; let n = 0;
    const wrap = (f: any) => (fr: any, sv: any) => { const u = units; const out = f.call(inst, fr, sv); const d = units - u; e.calls++; e.sumUnits += d; if (d > e.maxUnits) e.maxUnits = d; if (++n % 120 === 1 && rt) e.maxMem = Math.max(e.maxMem, memOf(rt)); return out; };
    return { ok: true, instance: { params: inst.params, setup: wrap(inst.setup), tick: wrap(inst.tick), dispose: () => { if (rt) e.maxMem = Math.max(e.maxMem, memOf(rt)); inst.dispose(); } } };
  } };
  const ent = (n: string) => ({ name: n, raw: loadBlueprintFile(n), ...(H[n] !== undefined ? { y: H[n] } : {}) });
  const r = await duel(ent(a), ent(b), { seed: Number(seed), seconds: Number(process.env.SECS ?? 240), world: { scripts: host } });
  const rows = [...per].sort((x, y) => y[1].maxUnits - x[1].maxUnits).slice(0, 6).map(([k, v]) => ({ script: k, instances: v.instances, calls: v.calls, maxUnits: v.maxUnits, meanUnits: +(v.sumUnits / Math.max(1, v.calls)).toFixed(3), compileUnits: v.compileUnits, maxMemKB: Math.round(v.maxMem / 1024) }));
  const mem = [...per.values()].reduce((m, v) => Math.max(m, v.maxMem), 0);
  console.log(JSON.stringify({ pair: p, ticks: r.ticks, finalHash: r.finalHash, peakMemKB: Math.round(mem / 1024), top: rows }));
}
