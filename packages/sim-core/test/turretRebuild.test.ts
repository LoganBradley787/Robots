import { beforeAll, describe, expect, it } from 'vitest';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { parseWorldFile } from '../src/world/WorldFile';
import { World } from '../src/world/World';
import type { Robot } from '../src/world/Robot';
import { createQuickJsHost } from '../src/script/quickjs';
import type { ScriptHost } from '../src/script/types';
import { partWorldPose } from '../src/metrics/robotMetrics';
import { wrapAngle } from '../src/physics/PhysicsWorld';

/**
 * A turret made again by repair aims as it did: its rotator reaches the aim its script asks for, and the laser on it
 * turns with it (Juggernaut-rw, 2026-11-06: a turret made again seemed not to aim). Lost by the script's own orders,
 * turret parts outermost first, so nothing falls off and lies in the turret's way: a turret's own parts that fall off
 * (its rotator lost with its plates on) are pieces of their own, and one lying in its swing stops it there.
 */
const open = parseWorldFile({ name: 'open', ground: { width: 4000, thickness: 2 }, spawn: { x: 0, y: 3 }, boxes: [] });
let host: ScriptHost;
beforeAll(async () => {
  host = await createQuickJsHost(variant);
});

/**
 * Swings the turret (tagged `rot`) to `pre`, scraps `lose` in order, builds them back in the opposite order, then swings
 * to `aim`, steering by the rotator's own `angle` reading. One job at a time.
 */
const pilot = (range: number, lose: string[], pre: number, aim: number): { id: string; source: string } => ({
  id: 'pilot',
  source: `const STEPS = ${JSON.stringify([...lose.map((id) => ['scrap', id]), ...[...lose].reverse().map((id) => ['build', id])])};
function tick() {
  state.i ??= 0;
  const want = state.i < STEPS.length ? ${pre} : ${aim};
  if (parts.some((p) => p.tags.includes('rot'))) set('rot', 'turn', Math.max(-1, Math.min(1, 8 * (want - get('rot', 'angle') * ${range}))));
  if (frame < 120 || state.i >= STEPS.length || jobs().jobs.length > 0) return;
  const [op, id] = STEPS[state.i];
  if ((op === 'scrap' ? scrap(id) : build(id)).ok) state.i++;
}`,
});

interface Turret {
  bp: Record<string, unknown>;
  range: number;
  rot: string;
  laser: string;
  base: string;
  /** The turret's parts besides its rotator and laser, outermost first. */
  plates: string[];
  /** How far it is turned when it loses them: no farther than leaves every lost part's place clear to build in. */
  turn: number;
}

/** A light rotator on the core, carrying a laser up; plates to pay with. */
const UPRIGHT: Turret = {
  bp: { legend: { R: { part: 'rotator', tags: ['rot'] }, L: { part: 'laser', rot: 0 } }, grid: ['.  .  =  .  .', '.  .  L  .  .', '.  .  R  .  .', 'A  A  C  A  A'] },
  range: Math.PI / 2,
  rot: 'rotator@2,1',
  laser: 'laser@2,2',
  base: 'core@2,0',
  plates: [],
  turn: 0.6,
};

/** The Juggernaut's front turret in small: a heavy rotator on a post carrying a laser sideways, plates over and under. */
const SIDEWAYS: Turret = {
  bp: {
    legend: { R: { part: 'heavyrotator', rot: 270, tags: ['rot'] }, L: { part: 'laser', rot: 270 } },
    grid: ['.  .  .  A  A  .  .', 'F  F  F  R  L  =  .', 'F  .  .  A  A  .  .', 'F  .  .  .  .  .  .', 'C  A  A  A  A  A  A'],
  },
  range: 2.0944,
  rot: 'heavyrotator@3,3',
  laser: 'laser@4,3',
  base: 'frame@2,3',
  plates: ['armorplate@4,4', 'armorplate@3,4', 'armorplate@4,2', 'armorplate@3,2'],
  // Turned up much more, the place of the plate over the rotator is in the post's frame: 'blocked'.
  turn: 0.3,
};

/** How far the rotator and laser are turned from the part the turret stands on, and the aim asked. */
function turned(w: World, r: Robot, t: Turret): { rotator: number; laser: number; asked: number } {
  const base = partWorldPose(w, r, t.base).angle;
  const at = (id: string): number => wrapAngle(partWorldPose(w, r, id).angle - base);
  return { rotator: at(t.rot), laser: at(t.laser), asked: r.parts.get(t.rot)?.aim ?? NaN };
}

async function swing(t: Turret, lose: string[], pre: number, aim: number): Promise<{ rotator: number; laser: number; asked: number }> {
  const w = await World.create({ seed: 1, scripts: host }, open);
  const r = w.spawnBlueprint({ format: 1, name: 'turret', autoControls: false, ...t.bp, scripts: [pilot(t.range, lose, pre, aim)] }, { x: 0, y: 0.6 });
  for (let i = 0; i < 900; i++) w.step();
  expect(w.events.filter((e) => e.kind === 'partRebuilt').map((e) => (e as { part: string }).part)).toEqual([...lose].reverse());
  expect(w.robots).toHaveLength(1);
  const out = turned(w, r, t);
  w.dispose();
  return out;
}

describe('a turret made again aims as it did', () => {
  for (const [name, t] of [
    ['upright', UPRIGHT],
    ['sideways', SIDEWAYS],
  ] as const) {
    const cases: Record<string, string[]> = {
      'never lost': [],
      'its laser lost': [...t.plates, t.laser],
      'its laser and rotator lost': [...t.plates, t.laser, t.rot],
    };
    for (const [what, lose] of Object.entries(cases)) {
      for (const pre of [0, t.turn]) {
        for (const aim of [0.2, -0.2]) {
          it(`${name}, ${what} turned ${pre}, asked ${aim}`, async () => {
            const out = await swing(t, lose, pre, aim);
            expect(out.asked).toBeCloseTo(aim, 3);
            expect(out.rotator).toBeCloseTo(aim, 2);
            expect(out.laser).toBeCloseTo(aim, 2);
          });
        }
      }
    }
  }
});
