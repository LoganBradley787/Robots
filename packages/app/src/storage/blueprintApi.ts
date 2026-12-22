/** Client for the dev server's blueprint file API (see vite-plugins/blueprintStore.ts). */

export interface BlueprintListing {
  file: string;
  name: string;
  /** M16: what kind of robot it is (`kind` in its file). Absent: none set. */
  kind?: string;
}

const BASE = '/api/blueprints';

/** A safe file stem from a display name: lowercase, dashes, letters and digits only. */
export function slug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return s === '' ? 'blueprint' : s;
}

export function fileForName(name: string): string {
  return `${slug(name)}.json`;
}

async function check(res: Response): Promise<Response> {
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // keep the status text
    }
    throw new Error(msg);
  }
  return res;
}

export async function listBlueprints(): Promise<BlueprintListing[]> {
  return (await (await check(await fetch(BASE))).json()) as BlueprintListing[];
}

export async function loadBlueprintFile(file: string): Promise<unknown> {
  return (await check(await fetch(`${BASE}/${file}`))).json();
}

export async function saveBlueprintFile(file: string, json: unknown): Promise<void> {
  await check(await fetch(`${BASE}/${file}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }));
}

export async function deleteBlueprintFile(file: string): Promise<void> {
  await check(await fetch(`${BASE}/${file}`, { method: 'DELETE' }));
}

/** Sets a saved blueprint's kind in its file (null clears it), leaving the rest of the file as it is. */
export async function setBlueprintKind(file: string, kind: string | null): Promise<void> {
  await check(await fetch(`${BASE}/${file}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind }) }));
}

/** Writes a replay into the repo's `replays/` folder. */
/** A saved replay from `replays/`, as the file has it (`?replay=`). */
export async function loadReplayFile(file: string): Promise<unknown> {
  return (await check(await fetch(`/api/replays/${file}`))).json();
}

export async function saveReplayFile(file: string, json: unknown): Promise<void> {
  await check(await fetch(`/api/replays/${file}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }));
}

/** Terrain: a world file from `worlds/` (`?world=`), or undefined when there is none. */
export async function loadWorldFile(file: string): Promise<unknown> {
  const r = await fetch(`/api/worlds/${file}`);
  if (r.status === 404) return undefined;
  return (await check(r)).json();
}

/** Terrain: writes a world file into `worlds/` (Save terrain). */
export async function saveWorldFile(file: string, json: unknown): Promise<void> {
  await check(await fetch(`/api/worlds/${file}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(json) }));
}

/** `2026-09-23-1512-car.json`: sortable by time, named after the robot you were controlling. */
export function replayFileName(now: Date, robot: string | undefined): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${stamp}-${slug(robot ?? 'world')}.json`;
}

/** A script file's text from `blueprints/`, or undefined when there is none. */
export async function loadScriptFile(file: string): Promise<string | undefined> {
  const res = await fetch(`${BASE}/${file}`);
  if (res.status === 404) return undefined;
  return (await check(res)).text();
}

export async function saveScriptFile(file: string, text: string): Promise<void> {
  await check(await fetch(`${BASE}/${file}`, { method: 'PUT', headers: { 'content-type': 'text/javascript' }, body: text }));
}

/** The shelf of shared behaviors (M16): every file in the repo's `behaviors/` folder with its text. Read only. */
export async function loadShelfFiles(): Promise<{ file: string; text: string }[]> {
  return (await (await check(await fetch('/api/behaviors'))).json()) as { file: string; text: string }[];
}
