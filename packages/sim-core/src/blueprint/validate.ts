import { dockAll } from '../assembly/absorb';
import { assemble, isCore, partCells, rootPartId, type AssemblyPlan } from '../assembly/assemble';
import { matchesTarget, scopedView } from '../control/target';
import { keyProblem } from '../control/keys';
import { FACES, faceDir, opposite, rotateFace } from '../parts/faces';
import type { PartRegistry } from '../parts/registry';
import type { Face } from '../parts/types';
import { expandBlueprint } from './expand';
import { toFileJson } from './serialize';
import { allScripts } from './scripts';
import { nearestNames } from './nearest';
import { hollowAt, placedRecipeCells, recipePlacement, scopeBase } from '../fabricate/recipe';
import type { Binding, Blueprint, Issue, PlacedPart, ScriptSpec } from './types';

export interface ValidationResult {
  blueprint?: Blueprint;
  plan?: AssemblyPlan;
  issues: Issue[];
  /** True when there are no errors. Warnings do not block spawning. */
  ok: boolean;
}

export class BlueprintError extends Error {
  readonly issues: Issue[];

  constructor(issues: Issue[]) {
    super(`blueprint is invalid:\n${formatIssues(issues)}`);
    this.issues = issues;
  }
}

export function formatIssues(issues: readonly Issue[]): string {
  return issues.map((i) => `${i.severity} ${i.code}: ${i.message}`).join('\n');
}

const MAX_LISTED = 8;

function listIds(ids: readonly string[]): string {
  const shown = ids.slice(0, MAX_LISTED).join(', ');
  return ids.length > MAX_LISTED ? `${shown}, and ${ids.length - MAX_LISTED} more` : shown;
}

/** For a message about a core id that is not there (review Q1): the cores there are, and why an id may have moved. */
function coresHint(cores: readonly PlacedPart[]): string {
  return `(cores here: ${listIds(cores.map((c) => c.id)) || 'none'}; a part's id is <part>@<x>,<y> counted from the bottom left cell, so a new bottom row or left column renames every part)`;
}

/** ` did you mean 'x'?` for a name that is nearly one of `names`, else nothing. */
function didYouMean(word: string, names: readonly string[]): string {
  const near = nearestNames(word, names)[0];
  return near !== undefined ? `; did you mean '${near}'?` : '';
}

/**
 * Grids whose rows differ in length (review Q2), as messages: the file's own, then each recipe's. A token dropped
 * from a row still expands, into a lopsided robot. Rows left empty are not counted. Read from the raw file, since
 * the expanded blueprint no longer knows its rows.
 */
function raggedGrids(raw: unknown, label: string): { message: string; path: string }[] {
  if (typeof raw !== 'object' || raw === null) return [];
  const o = raw as { grid?: unknown; recipes?: unknown };
  const out: { message: string; path: string }[] = [];
  if (Array.isArray(o.grid) && o.grid.every((r) => typeof r === 'string')) {
    const rows = (o.grid as string[]).map((r, row) => ({ row, cells: r.trim() === '' ? 0 : r.trim().split(/\s+/).length })).filter((r) => r.cells > 0);
    const longest = rows.reduce((a, b) => (b.cells > a.cells ? b : a), rows[0] ?? { row: 0, cells: 0 });
    const short = rows.filter((r) => r.cells !== longest.cells);
    if (short.length > 0) {
      out.push({
        message: `${label}grid rows differ in length: row ${longest.row} (from the top) has ${longest.cells} cells, ${listIds(short.map((r) => `row ${r.row} has ${r.cells}`))}; a short row ends early on the right, so write '.' for each empty cell`,
        path: 'grid',
      });
    }
  }
  if (label === '' && typeof o.recipes === 'object' && o.recipes !== null && !Array.isArray(o.recipes)) {
    for (const [name, r] of Object.entries(o.recipes as Record<string, unknown>)) out.push(...raggedGrids(r, `recipe ${name}: `).map((g) => ({ message: g.message, path: `recipes.${name}.grid` })));
  }
  return out;
}

function sortFaces(faces: Face[]): Face[] {
  return FACES.filter((f) => faces.includes(f));
}

/** Runs on load, in the editor, and in the headless runner. Errors block spawning; warnings do not. */
export function validateBlueprint(raw: unknown, registry: PartRegistry): ValidationResult {
  const expanded = expandBlueprint(raw);
  if (!expanded.blueprint) return { issues: expanded.issues, ok: false };
  const issues: Issue[] = [];
  const err = (code: string, message: string, extra: Partial<Issue> = {}): void => {
    issues.push({ severity: 'error', code, message, ...extra });
  };
  const warn = (code: string, message: string, extra: Partial<Issue> = {}): void => {
    issues.push({ severity: 'warning', code, message, ...extra });
  };

  const src = expanded.blueprint;
  for (const g of raggedGrids(raw, '')) warn('RAGGED_GRID', g.message, { path: g.path });
  // Structural checks. Assembly assumes all of these pass.
  for (const p of src.parts) {
    if (!registry.has(p.part)) {
      err('UNKNOWN_PART', `${p.id} uses part '${p.part}', which does not exist (known: ${registry.ids().join(', ')})`, {
        partId: p.id,
        cell: { x: p.x, y: p.y },
      });
    }
  }
  if (src.parts.length === 0) err('EMPTY', 'blueprint has no parts');
  const seenIds = new Set<string>();
  for (const p of src.parts) {
    if (seenIds.has(p.id)) err('DUPLICATE_ID', `part id '${p.id}' is used by more than one part`, { partId: p.id });
    if (registry.has(p.id)) {
      err('BAD_ID', `part id '${p.id}' is a part type name, so a binding to it would reach every ${p.id}; pick another id, like 'left-${p.id}'`, {
        partId: p.id,
      });
    }
    seenIds.add(p.id);
  }
  // M12: only a stretchy part has a size, within its def's range (checked before cells: a size makes them).
  for (const p of src.parts) {
    if (p.size === undefined || !registry.has(p.part)) continue;
    const st = registry.get(p.part).stretch;
    if (!st) err('BAD_SIZE', `${p.id} has a size, but a ${p.part} does not stretch; remove "size"`, { partId: p.id, cell: { x: p.x, y: p.y } });
    else if (p.size[0] < st.min[0] || p.size[1] < st.min[1] || p.size[0] > st.max[0] || p.size[1] > st.max[1]) {
      err('BAD_SIZE', `${p.id} is ${p.size[0]} by ${p.size[1]}; a ${p.part} is ${st.min[0]} to ${st.max[0]} wide and ${st.min[1]} to ${st.max[1]} tall`, { partId: p.id, cell: { x: p.x, y: p.y } });
    }
  }
  if (issues.length > 0) return { issues, ok: false };

  const occupied = new Map<string, string>();
  for (const p of src.parts) {
    for (const { cell } of partCells(p, registry)) {
      const key = `${cell.x},${cell.y}`;
      const prev = occupied.get(key);
      if (prev !== undefined) err('OVERLAP', `${p.id} overlaps ${prev}`, { partId: p.id, cell });
      else occupied.set(key, p.id);
    }
  }
  for (const c of src.continuations) {
    if (!occupied.has(`${c.x},${c.y}`)) err('BAD_CONTINUATION', `'=' at (${c.x}, ${c.y}) does not continue a multi-cell part`, { cell: c });
  }
  // M10: only a part that needs arming can start armed.
  for (const p of src.parts) {
    if (p.armed !== true || registry.get(p.part).arming === true) continue;
    const armable = registry.ids().filter((id) => registry.get(id).arming === true);
    err('BAD_ARMED', `${p.id} is marked armed, but a ${p.part} is never armed (parts that need arming: ${armable.join(', ') || 'none'}); remove "armed"`, { partId: p.id, cell: { x: p.x, y: p.y } });
  }
  if (issues.length > 0) return { issues, ok: false };

  // Def default tags join the blueprint's tags.
  const blueprint: Blueprint = {
    ...src,
    parts: src.parts.map((p) => {
      const extra = (registry.get(p.part).defaultTags ?? []).filter((t) => !p.tags.includes(t));
      return extra.length > 0 ? { ...p, tags: [...p.tags, ...extra] } : p;
    }),
  };

  const cores = blueprint.parts.filter((p) => isCore(p, registry));
  if (blueprint.primaryCore !== undefined && !cores.some((c) => c.id === blueprint.primaryCore)) {
    err('BAD_PRIMARY_CORE', `primaryCore '${blueprint.primaryCore}' is not a core in this blueprint ${coresHint(cores)}`, { path: 'primaryCore' });
    return { issues, ok: false };
  }
  for (const id of blueprint.corePriority ?? []) {
    if (!cores.some((c) => c.id === id)) err('BAD_CORE_PRIORITY', `corePriority lists '${id}', which is not a core in this blueprint ${coresHint(cores)}`);
  }
  if (cores.length === 0) warn('NO_CORE', 'blueprint has no core; it will spawn as debris');
  const defs = blueprint.parts.filter((p) => registry.has(p.part)).map((p) => registry.get(p.part));
  if (defs.some((d) => d.reactor !== undefined) && !defs.some((d) => d.fuse === true)) warn('REACTOR_NO_FUSE', 'no batteries: power past its rating goes straight into the parts drawing it');
  // Heat: a radiator works only while its fins face a cell none of the robot's parts fill.
  for (const p of src.parts) {
    const def = registry.get(p.part);
    if (def.radiator === undefined) continue;
    const d = faceDir(rotateFace(def.acts ?? 'N', p.rot));
    const at = occupied.get(`${p.x + d.x},${p.y + d.y}`);
    if (at !== undefined) warn('RADIATOR_BLOCKED', `${p.id}'s fins face ${at}, so it cools nothing; turn it to face open air (the arrow in its token is the way its fins face), or move ${at}`, { partId: p.id, cell: { x: p.x, y: p.y } });
  }

  const rootId = rootPartId(blueprint, registry) as string;
  const plan = assemble(blueprint, registry, rootId);

  const unattached = new Set<string>();
  if (blueprint.parts.length > 1) {
    for (const p of blueprint.parts) {
      // The root is where the robot is anchored; when it is alone, the problem is the other parts.
      if (p.id === rootId || (plan.attachedFaces.get(p.id) ?? 0) > 0) continue;
      unattached.add(p.id);
      err('UNATTACHED', `${p.id} has no attached face (${describeFaces(p, registry)} touch${facesCount(p, registry) === 1 ? 'es' : ''} nothing)`, {
        partId: p.id,
        cell: { x: p.x, y: p.y },
      });
    }
  }

  for (const id of plan.lockedJoints) {
    const p = blueprint.parts.find((q) => q.id === id);
    err('LOCKED_JOINT', `${id} cannot turn: the parts it carries also attach to its base another way, or another joint carries them too (a loop)`, {
      partId: id,
      ...(p ? { cell: { x: p.x, y: p.y } } : {}),
    });
  }

  const rootChunk = plan.chunks.find((c) => c.partIds.includes(rootId));
  const inRoot = new Set(rootChunk?.partIds);
  const disconnected = blueprint.parts.map((p) => p.id).filter((id) => !inRoot.has(id) && !unattached.has(id));
  if (disconnected.length > 0) {
    const root = cores.length > 0 ? `the primary core ${rootId}` : `the first part ${rootId}`;
    const n = disconnected.length;
    err('DISCONNECTED', `${n} ${n === 1 ? 'part is' : 'parts are'} not connected to ${root}: ${listIds(disconnected)}`, {
      partId: disconnected[0] as string,
    });
  }

  checkScripts(blueprint.scripts, err, '');
  checkBindings(blueprint.bindings, blueprint.scripts, blueprint.parts, registry, err, warn, '');
  const seenCores = new Set<string>();
  for (const c of blueprint.cores ?? []) {
    const label = `core ${c.core}${c.scope !== undefined ? ` (${c.scope})` : ''}: `;
    if (c.core === rootId) err('BAD_CORE_CONTROLS', `cores lists ${c.core}, the primary core; its controls are the top-level bindings and scripts`, { path: `cores.${c.core}` });
    else if (!cores.some((p) => p.id === c.core)) err('BAD_CORE_CONTROLS', `cores lists '${c.core}', which is not a core in this blueprint ${coresHint(cores)}`, { path: `cores.${c.core}` });
    if (seenCores.has(c.core)) err('BAD_CORE_CONTROLS', `cores lists ${c.core} twice`);
    seenCores.add(c.core);
    checkScripts(c.scripts, err, label);
    // A scoped core sees its members' tags without the prefix, like its bindings were written (M7).
    const view = blueprint.parts.map((p) => {
      const v = scopedView(p, c.scope);
      return { ...p, tags: [...v.tags], matchPart: v.part };
    });
    checkBindings(c.bindings, c.scripts, view, registry, err, warn, label);
  }
  // Remote (2026-12-21): a remote core runs no scripts, and it hears its orders through a radio on its own piece.
  const remoteCheck = (core: string, scripts: readonly ScriptSpec[], label: string, path: string): void => {
    if (scripts.length > 0) err('REMOTE_SCRIPTS', `${label}a remote core runs no scripts of its own (a teammate drives it over radio with drive()); remove its scripts or "remote"`, { path });
    const chunk = plan.chunks.find((ch) => ch.partIds.includes(core));
    const hears = chunk?.partIds.some((id) => {
      const p = blueprint.parts.find((q) => q.id === id);
      return p !== undefined && registry.get(p.part).radio !== undefined;
    });
    if (hears !== true) warn('REMOTE_NO_RADIO', `${label}a remote core with no radio on its piece hears nothing, so nothing can drive it; add a radio (N)`, { path });
  };
  if (blueprint.remote === true) remoteCheck(rootId, blueprint.scripts, '', 'remote');
  for (const c of blueprint.cores ?? []) if (c.remote === true) remoteCheck(c.core, c.scripts, `core ${c.core}${c.scope !== undefined ? ` (${c.scope})` : ''}: `, `cores.${c.core}.remote`);
  const files = new Set<string>();
  for (const s of allScripts(blueprint)) {
    if (s.file !== undefined && files.has(s.file)) err('BAD_SCRIPT', `two scripts use the file '${s.file}'; give each its own`);
    if (s.file !== undefined) files.add(s.file);
  }
  checkRecipes(blueprint, registry, err, warn);
  checkModules(blueprint, registry, err, warn);
  // Combine: guests that start docked must name a socket and a recipe with one plug of its key, and fit without overlap.
  if (blueprint.docked !== undefined && blueprint.docked.length > 0 && !issues.some((i) => i.severity === 'error')) {
    const d = dockAll(blueprint, registry);
    if (!d.ok) err('BAD_DOCKED', d.error, { path: 'docked' });
  }
  const ok = !issues.some((i) => i.severity === 'error');
  return { blueprint, plan, issues, ok };
}

/** Issues a module's layout may have: it needs no core, and it may only connect once it is on the robot. */
const MODULE_NOT_ERRORS = new Set(['NO_CORE', 'DISCONNECTED', 'UNATTACHED']);

/**
 * Nanotech: every module is a valid layout on its own. It needs no core, and parts that connect only to the robot are
 * a warning, not an error. Its bays may make the robot's own recipes.
 */
function checkModules(bp: Blueprint, registry: PartRegistry, err: Report, warn: Report): void {
  for (const m of bp.modules ?? []) {
    // A part type that does not exist cannot be laid out to check the rest.
    const unknown = m.blueprint.parts.filter((p) => !registry.has(p.part));
    for (const p of unknown) err('UNKNOWN_PART', `module ${m.name}: ${p.id} uses part '${p.part}', which does not exist`, { path: `modules.${m.name}` });
    if (unknown.length > 0) continue;
    const layout: Blueprint = { ...m.blueprint, ...(bp.recipes !== undefined ? { recipes: bp.recipes } : {}) };
    const v = validateBlueprint(toFileJson(layout, registry, { inlineScripts: true }), registry);
    for (const i of v.issues) {
      if (i.code === 'NO_CORE') continue;
      (i.severity === 'error' && !MODULE_NOT_ERRORS.has(i.code) ? err : warn)(i.code, `module ${m.name}: ${i.message}`, { path: `modules.${m.name}` });
    }
  }
}

/**
 * M12: every recipe is a valid blueprint on its own, and every part with `makes` is a fabricator whose recipe exists
 * and fits its hollow (`recipePlacement`).
 */
function checkRecipes(bp: Blueprint, registry: PartRegistry, err: Report, warn: Report): void {
  const names = (bp.recipes ?? []).map((r) => r.name);
  for (const r of bp.recipes ?? []) {
    const v = validateBlueprint(toFileJson(r.blueprint, registry, { inlineScripts: true }), registry);
    for (const i of v.issues) (i.severity === 'error' ? err : warn)(i.code, `recipe ${r.name}: ${i.message}`, { path: `recipes.${r.name}` });
  }
  for (const p of bp.parts) {
    if (p.mirrored === true && !registry.get(p.part).fabricate) {
      err('BAD_MIRRORED', `${p.id} is marked mirrored, but a ${p.part} builds nothing (only a fabricator fills its hollow from one side); remove "mirrored"`, { partId: p.id, cell: { x: p.x, y: p.y } });
    }
    if (p.makes === undefined) continue;
    const at = { partId: p.id, cell: { x: p.x, y: p.y } };
    if (!registry.get(p.part).fabricate) {
      const makers = registry.ids().filter((id) => registry.get(id).fabricate !== undefined);
      err('BAD_MAKES', `${p.id} makes '${p.makes}', but a ${p.part} builds nothing (parts that do: ${makers.join(', ') || 'none'}); remove "makes"`, at);
      continue;
    }
    const recipe = bp.recipes?.find((r) => r.name === p.makes);
    if (!recipe) {
      err('BAD_MAKES', `${p.id} makes '${p.makes}', which is not one of the blueprint's recipes (${names.join(', ') || 'none'})`, at);
      continue;
    }
    const place = recipePlacement(p, recipe.blueprint, registry);
    if (!place.ok) {
      err('BAD_RECIPE', `${p.id}: ${place.error}`, at);
      continue;
    }
    // Its hollow must be empty, and what it builds must touch nothing but the bay: attached to anything else (a lid
    // over the mouth), it could never be let go.
    const hollow = new Set(hollowAt(p, registry.get(p.part)).map((c) => `${c.x},${c.y}`));
    const byCell = new Map<string, { part: PlacedPart; faces: string[] }>();
    for (const q of bp.parts) for (const c of partCells(q, registry)) byCell.set(`${c.cell.x},${c.cell.y}`, { part: q, faces: c.faces });
    const inside = bp.parts.find((q) => q.id !== p.id && partCells(q, registry).some((c) => hollow.has(`${c.cell.x},${c.cell.y}`)));
    if (inside) err('BAD_RECIPE', `${p.id}'s hollow must be empty: ${inside.id} is in it`, at);
    for (const c of placedRecipeCells(recipe.blueprint, place.at, place.rot, registry)) {
      const touching = c.faces.flatMap((f) => {
        const d = faceDir(f as Face);
        const o = byCell.get(`${c.cell.x + d.x},${c.cell.y + d.y}`);
        return o && o.part.id !== p.id && o.faces.includes(opposite(f as Face)) ? [o.part.id] : [];
      });
      if (touching.length > 0) {
        err('BAD_RECIPE', `${p.id}: what it builds would attach to ${touching[0]} across its mouth and could never be let go; leave the cells in front of its opening clear, or make them parts without faces there`, at);
        break;
      }
    }
  }
  // Copies are named `<the bay's tag><n>`: every bay needs a tag of its own, and nothing else may use those names.
  const bases = new Map<string, string>();
  for (const p of bp.parts) {
    if (p.makes === undefined || !registry.get(p.part).fabricate) continue;
    const base = scopeBase(p, registry.get(p.part));
    if (base === undefined) {
      err('BAD_MAKES', `${p.id} needs a tag: what it builds is named after it (tag it "bay", and its copies are bay1, bay2, ...)`, { partId: p.id });
      continue;
    }
    const other = bases.get(base);
    if (other !== undefined) err('BAD_MAKES', `${p.id} and ${other} both name what they build after the tag '${base}'; give each bay its own tag`, { partId: p.id });
    bases.set(base, p.id);
    const named = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\d+($|\\.)`);
    const clash = bp.parts.flatMap((q) => q.tags).find((t) => named.test(t)) ?? (bp.cores ?? []).map((c) => c.scope ?? '').find((s) => named.test(s));
    if (clash !== undefined) err('BAD_MAKES', `${p.id} names what it builds '${base}1', '${base}2', ..., but the robot already uses '${clash}'; give the bay another tag`, { partId: p.id });
  }
}

function facesOf(p: PlacedPart, registry: PartRegistry): Face[] {
  const faces: Face[] = [];
  for (const { faces: fs } of partCells(p, registry)) for (const f of fs) if (!faces.includes(f)) faces.push(f);
  return sortFaces(faces);
}

function facesCount(p: PlacedPart, registry: PartRegistry): number {
  return facesOf(p, registry).length;
}

function describeFaces(p: PlacedPart, registry: PartRegistry): string {
  const joint = registry.get(p.part).joint;
  if (joint) return `its mount face ${rotateFace(joint.mountFace, p.rot)}`;
  return `its faces ${facesOf(p, registry).join(', ')}`;
}

type Report = (code: string, message: string, extra?: Partial<Issue>) => void;

/** Script ids are names you bind keys to; files live in `blueprints/` and must be plain `.js` names. */
export const SCRIPT_FILE = /^[a-z0-9][a-z0-9._-]*\.js$/;

function checkScripts(scripts: readonly ScriptSpec[], err: Report, label: string): void {
  const seen = new Set<string>();
  for (const s of scripts) {
    if (seen.has(s.id)) err('BAD_SCRIPT', `${label}script id '${s.id}' is used twice`);
    seen.add(s.id);
    if (s.file !== undefined && (!SCRIPT_FILE.test(s.file) || s.file.includes('..'))) {
      err('BAD_SCRIPT', `${label}script '${s.id}' file '${s.file}' must be a plain name in blueprints/ like 'drone.hover.js'`);
    }
  }
}

function checkBindings(
  bindings: readonly Binding[],
  scripts: readonly ScriptSpec[],
  /** `matchPart` stands in for the part type when a scope hides it (`scopedView`). */
  parts: readonly (PlacedPart & { matchPart?: string })[],
  registry: PartRegistry,
  err: Report,
  warn: Report,
  label: string,
): void {
  for (const b of bindings) {
    const problem = keyProblem(b.key);
    if (problem) err('BAD_KEY', `${label}binding ${problem}`);
    if (b.mode === 'script') {
      if (!scripts.some((s) => s.id === b.script)) {
        err('BAD_SCRIPT_REF', `${label}binding key '${b.key}' toggles script '${b.script}', which is not in scripts`);
      }
      continue;
    }
    const tagged = parts.filter((p) => matchesTarget({ part: p.matchPart ?? p.part, tags: p.tags }, b.target as string));
    if (tagged.length === 0) {
      // What a target could have been (review Q1): the tags and part types these controls see, ids left out.
      const tags = [...new Set(parts.flatMap((p) => p.tags.filter((t) => t !== p.id)))];
      const types = [...new Set(parts.map((p) => p.matchPart ?? p.part))];
      const near = didYouMean(b.target as string, [...tags, ...types, ...parts.map((p) => p.id)]);
      err('BAD_TARGET', `${label}binding key '${b.key}' targets '${b.target}' but no part has that tag or part type${near} (tags here: ${listIds(tags) || 'none'}; part types here: ${listIds(types)})`);
      continue;
    }
    const hasInput = (p: PlacedPart): boolean => registry.get(p.part).inputs.some((c) => c.name === b.channel);
    const lacking = tagged.filter((p) => !hasInput(p));
    if (lacking.length === tagged.length) {
      const kinds = [...new Set(tagged.map((p) => p.part))];
      const inputs = (kind: string): string[] => registry.get(kind).inputs.map((c) => c.name);
      const near = didYouMean(b.channel as string, kinds.flatMap(inputs));
      const has = kinds.map((k) => `a ${k}'s inputs: ${inputs(k).join(', ') || 'none'}`).join('; ');
      err('BAD_CHANNEL', `${label}binding key '${b.key}' writes channel '${b.channel}' on tag '${b.target}' but ${kinds.join(' and ')} has no input '${b.channel}'${near} (${has})`);
    } else if (lacking.length > 0) {
      const ids = listIds(lacking.map((p) => p.id));
      warn(
        'CHANNEL_SKIPPED',
        `${label}binding key '${b.key}' writes channel '${b.channel}' on tag '${b.target}'; ${ids} ${lacking.length === 1 ? 'has' : 'have'} no input '${b.channel}' and ${lacking.length === 1 ? 'is' : 'are'} skipped`,
      );
    }
  }
}

/** Validates and returns the blueprint and its assembly plan, or throws BlueprintError with every issue. */
export function loadBlueprint(raw: unknown, registry: PartRegistry): { blueprint: Blueprint; plan: AssemblyPlan; issues: Issue[] } {
  const r = validateBlueprint(raw, registry);
  if (!r.ok || !r.blueprint || !r.plan) throw new BlueprintError(r.issues.filter((i) => i.severity === 'error'));
  return { blueprint: r.blueprint, plan: r.plan, issues: r.issues };
}
