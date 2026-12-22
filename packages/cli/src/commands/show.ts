import { AIR_SCALE_HEIGHT, dockAll, autoBindings, buildSeconds, createCost, defaultRegistry, footprintOf, jobSeconds, worth, keysScriptsRead, recipeStats, staticStats, formatIssues, rootPartId, toGrid, validateBlueprint, type Binding, type GridForm, type ScriptSpec } from '@robots/sim-core';

/**
 * Combine: the blueprint with its `docked` guests placed at their ports, as it spawns, shown as `show` shows any
 * blueprint (the grid is made from the parts). Guests' parts carry their socket's scope in their tags.
 */
export function showDocked(blueprint: unknown): { ok: boolean; text: string } {
  const registry = defaultRegistry();
  const v = validateBlueprint(blueprint, registry);
  if (!v.blueprint || !v.plan) return { ok: false, text: formatIssues(v.issues) };
  if (!v.blueprint.docked || v.blueprint.docked.length === 0) return { ok: false, text: `${v.blueprint.name} has no docked guests (no "docked" list)` };
  const d = dockAll(v.blueprint, registry);
  if (!d.ok) return { ok: false, text: d.error };
  const bp = d.blueprint;
  const own = new Set(v.blueprint.parts.map((p) => p.id));
  const letter: Record<string, string> = { core: 'C', frame: 'F', battery: 'B', propeller: 'P', gyro: 'G', radar: 'O', dockport: 'D', gun: 'M', laser: 'L', thruster: 'T', armorplate: 'A', warhead: 'X' };
  const cells = new Map<string, string>();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of bp.parts) {
    const def = registry.get(p.part);
    const guest = !own.has(p.id);
    const ch = (letter[p.part] ?? p.part.charAt(0).toUpperCase()) as string;
    for (const fc of footprintOf(def, p.size)) {
      const r = p.rot;
      const ox = r === 0 ? fc.x : r === 90 ? -fc.y : r === 180 ? -fc.x : fc.y;
      const oy = r === 0 ? fc.y : r === 90 ? fc.x : r === 180 ? -fc.y : -fc.x;
      const x = p.x + ox;
      const y = p.y + oy;
      cells.set(`${x},${y}`, guest ? ch.toLowerCase() : ch);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  const rows: string[] = [];
  for (let y = maxY; y >= minY; y--) {
    const row: string[] = [];
    for (let x = minX; x <= maxX; x++) row.push(cells.get(`${x},${y}`) ?? '.');
    rows.push(`  ${row.join(' ')}`);
  }
  const mass = bp.parts.reduce((m, p) => m + registry.get(p.part).mass, 0);
  const lines = [
    `${bp.name} with its guests docked: ${bp.parts.length} parts, ${mass.toFixed(1)} kg, ${d.guests.length + 1} cores (1 awake)`,
    'grid (UPPER: the host, lower: docked guests; C core, F frame, B battery, P propeller, G gyro, O radar, D dock port, M gun):',
    ...rows,
    'docked guests (each core asleep until its seam comes apart):',
    ...d.guests.map((g) => `  ${g.scope}: ${g.name}, core ${g.core ?? 'none'}; the host drives its parts as ${g.scope}.<tag>`),
  ];
  return { ok: true, text: lines.join('\n') };
}

/** Human and AI readable summary: grid, legend, mass, static center of mass, and body structure. */
export function showBlueprint(blueprint: unknown): { ok: boolean; text: string } {
  const registry = defaultRegistry();
  const v = validateBlueprint(blueprint, registry);
  if (!v.blueprint || !v.plan) return { ok: false, text: formatIssues(v.issues) };
  const bp = v.blueprint;
  const plan = v.plan;
  const lines: string[] = [`${bp.name}: ${bp.parts.length} parts`];
  // The file's own grid and legend when it has one, so the letters match what was written; else one made from the parts.
  const own = ownGrid(blueprint);
  const g = own ?? toGrid(bp, registry);
  if (g) lines.push('grid:', ...g.grid.map((r) => `  ${r}`));
  else {
    lines.push('parts (not expressible as a grid):');
    for (const p of bp.parts) lines.push(`  ${p.id}: ${p.part} at (${p.x}, ${p.y}) rot ${p.rot} tags ${p.tags.join(', ')}${p.auto === false ? ', auto controls off' : ''}${p.armed === true ? ', armed at start' : ''}${p.makes !== undefined ? `, makes ${p.makes}` : ''}${p.size !== undefined ? `, hollow ${p.size[0]} by ${p.size[1]}` : ''}${p.mirrored === true ? ', fills from the bottom right' : ''}`);
  }
  const legend = Object.entries(g?.legend ?? {});
  if (legend.length > 0) {
    lines.push('legend:');
    for (const [token, e] of legend) lines.push(`  ${token} = ${e.part} rot ${e.rot ?? 0}${e.tags ? ` tags ${e.tags.join(', ')}` : ''}${e.auto === false ? ', auto controls off' : ''}${e.armed === true ? ', armed at start' : ''}${e.makes !== undefined ? `, makes ${e.makes}` : ''}${e.size !== undefined ? `, hollow ${e.size[0]} by ${e.size[1]}` : ''}${e.mirrored === true ? ', fills from the bottom right' : ''}`);
  }
  // M12: what its fabricator bays build, and what each costs in each bay that makes it.
  if (bp.recipes && bp.recipes.length > 0) {
    lines.push('recipes:');
    for (const r of bp.recipes) {
      const s = recipeStats(r.blueprint, registry);
      const costs = bp.parts
        .filter((p) => p.makes === r.name)
        .map((p) => {
          const f = registry.get(p.part).fabricate;
          if (!f) return '';
          const joules = f.joulesPerKg * s.mass + s.stored;
          // As fast as its time per kg allows, unless its draw cannot pay for that.
          const seconds = Math.max(buildSeconds(s, f.secondsPerKg), joules / registry.get(p.part).powerDraw);
          return `${p.id}: ${seconds.toFixed(1)} s, ${Math.round(joules)} J each`;
        })
        .filter((t) => t !== '');
      lines.push(`  ${r.name}: ${r.blueprint.parts.length} parts, ${s.mass.toFixed(1)} kg${costs.length > 0 ? `; ${costs.join('; ')}` : ' (no bay makes it)'}`);
    }
  }
  // Nanotech: the layouts its scripts may make with module() and make(), and what making each whole takes.
  if (bp.modules && bp.modules.length > 0) {
    lines.push('modules (made by its scripts, part by part):');
    for (const m of bp.modules) {
      let juice = 0;
      let seconds = 0;
      for (const p of m.blueprint.parts) {
        if (!registry.has(p.part)) continue;
        const def = registry.get(p.part);
        const cells = footprintOf(def, p.size);
        juice += worth(def, cells);
        seconds += jobSeconds(def, cells);
      }
      const mg = toGrid(m.blueprint, registry);
      lines.push(`  ${m.name}: ${m.blueprint.parts.length} parts, worth ${juice.toFixed(1)}; made at 1 percent ${createCost(juice).toFixed(1)}, ${seconds.toFixed(1)} s one job at a time; anchor ${rootPartId(m.blueprint, registry) ?? 'none'}`);
      for (const row of mg?.grid ?? []) lines.push(`    ${row}`);
      for (const [token, e] of Object.entries(mg?.legend ?? {})) lines.push(`    ${token} = ${e.part} rot ${e.rot ?? 0}${e.tags ? ` tags ${e.tags.join(', ')}` : ''}`);
    }
  }
  // Mass spread over each part's cells (a big bay weighs along its whole footprint, M12).
  const st = staticStats(bp, registry);
  const mass = st.massKg;
  const mx = st.comX * mass;
  const my = st.comY * mass;
  lines.push(`mass: ${mass.toFixed(3)} kg, center of mass at cell (${(mx / mass).toFixed(3)}, ${(my / mass).toFixed(3)})`);
  // Air: balloons and parachutes, as the canopy logic has them (sim-core world/canopy.ts).
  let volume = 0;
  let gasMass = 0;
  let bags = 0;
  let chutes = 0;
  let chuteDrag = 0;
  let spare = 0;
  for (const p of bp.parts) {
    const def = registry.has(p.part) ? registry.get(p.part) : undefined;
    const cp = def?.canopy;
    if (!def || !cp) continue;
    if (cp.volume > 0) spare += cp.volume * (1.2 - cp.gas) - cp.mass - def.mass;
    bags += cp.volume > 0 ? 1 : 0;
    chutes += cp.volume > 0 ? 0 : 1;
    volume += cp.volume;
    gasMass += cp.volume * cp.gas;
    if (cp.volume === 0) chuteDrag += 0.5 * 1.2 * cp.cd * cp.area;
    // The canopy's own cloth or bag hangs on the robot too.
    gasMass += cp.mass;
  }
  if (bags > 0) {
    const weight = mass + gasMass;
    const lift = volume * 1.2 * 9.81 - gasMass * 9.81;
    // Floats where (air density * volume) matches the robot, its bags and the gas: air thins to half at AIR_SCALE_HEIGHT.
    const rho = weight / volume;
    const h = rho < 1.2 ? AIR_SCALE_HEIGHT * (1.2 / rho - 1) : 0;
    lines.push(rho < 1.2 ? `balloons: ${bags}, ${lift.toFixed(0)} N of lift at the ground against ${(mass * 9.81).toFixed(0)} N of weight: floats at about ${h.toFixed(0)} m` : `balloons: ${bags}, ${lift.toFixed(0)} N of lift at the ground against ${(mass * 9.81).toFixed(0)} N of weight: too heavy to float (each balloon carries about ${(spare / bags).toFixed(1)} kg at the ground: add ${Math.ceil((weight - 1.2 * volume) / Math.max(0.1, spare / bags))} or more)`);
  }
  if (chutes > 0) lines.push(`parachutes: ${chutes}, falls at about ${Math.sqrt(((mass + gasMass) * 9.81) / chuteDrag).toFixed(1)} m/s under them, full`);
  if (st.power > 0) lines.push(`steady power: ${st.power} J/s from its reactors, against ${st.fullDraw} J/s with every part at full`);
  lines.push(`chunks: ${plan.chunks.length}, bodies: ${plan.groups.length}`);
  if (bp.limbsPass === true) lines.push('limbs pass each other (limbsPass): bodies hanging off the hull by joints touch the hull, not each other');
  for (const grp of plan.groups) {
    const joint = grp.joint ? ` joint -> group ${grp.joint.parentGroup}` : '';
    lines.push(`  group ${grp.index}: ${grp.partIds.length} part${grp.partIds.length === 1 ? '' : 's'} origin ${grp.originId}${joint}`);
  }
  const pilot = rootPartId(bp, registry);
  lines.push(`controls of ${pilot ?? 'the robot'}${pilot !== undefined ? ' (the primary core, active from deploy)' : ''}:`);
  const auto = autoBindings(bp, registry);
  if (bp.remote === true) lines.push('  remote: runs no script; a teammate\'s script drives it over radio with drive(), and it holds its last inputs when the link drops');
  if (bp.autoControls === false) lines.push('  auto controls: off');
  else if (auto.length > 0) {
    lines.push('  auto controls:');
    const byKey = new Map<string, string[]>();
    for (const b of auto) byKey.set(b.key, [...(byKey.get(b.key) ?? []), `${b.target} ${b.channel} ${(b.value ?? 0) > 0 ? '+' : ''}${Math.round((b.value ?? 0) * 100)}%`]);
    for (const [key, what] of byKey) lines.push(`    ${key.toUpperCase()}: ${what.join(', ')}`);
  }
  lines.push(...controlLines(bp.bindings, bp.scripts));
  for (const c of bp.cores ?? []) {
    lines.push(`controls of ${c.core}${c.scope !== undefined ? ` (scope ${c.scope}: its parts are tagged ${c.scope}, and its targets mean only those parts)` : ''}, active when its piece breaks off:`);
    lines.push(`  auto controls: ${c.autoControls === false ? 'off' : "on for its piece's parts"}`);
    if (c.remote === true) lines.push('  remote: runs no script; a teammate\'s script drives it over radio with drive(), and it holds its last inputs when the link drops');
    lines.push(...controlLines(c.bindings, c.scripts));
  }
  if (v.issues.length > 0) lines.push(formatIssues(v.issues));
  return { ok: v.ok, text: lines.join('\n') };
}

function ownGrid(raw: unknown): GridForm | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as { grid?: unknown; legend?: unknown };
  if (!Array.isArray(r.grid) || !r.grid.every((row) => typeof row === 'string')) return undefined;
  return { grid: r.grid as string[], legend: (typeof r.legend === 'object' && r.legend !== null ? r.legend : {}) as GridForm['legend'] };
}

function controlLines(bindings: readonly Binding[], scripts: readonly ScriptSpec[]): string[] {
  const out: string[] = [];
  if (bindings.length > 0) {
    out.push('  bindings:');
    for (const b of bindings) out.push(`    ${b.key} ${b.mode} ${b.mode === 'script' ? `${b.script}` : `${b.target} ${b.channel} ${b.value}`}`);
  }
  if (scripts.length > 0) {
    out.push('  scripts:');
    for (const sc of scripts) {
      const params = Object.entries(sc.params).map(([k, v]) => `${k}=${v}`);
      const where = sc.file ?? (typeof sc.source === 'string' ? 'inline' : sc.source.file);
      // Keys the script reads itself (`keys.down('w')`): they are controls too, with no binding to list them.
      const read = typeof sc.source === 'string' ? keysScriptsRead([sc.source]) : { keys: new Set<string>(), any: false };
      const keys = read.any ? ', reads keys (any)' : read.keys.size > 0 ? `, reads keys ${[...read.keys].map((k) => k.toUpperCase()).join(' ')}` : '';
      out.push(`    ${sc.id}: ${sc.enabled ? 'on' : 'off until its key is pressed'}, ${where}${params.length > 0 ? `, params ${params.join(' ')}` : ''}${keys}`);
    }
  }
  return out;
}
