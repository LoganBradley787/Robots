import { inArena, type Arena, type Rotation } from '@robots/sim-core';
import { teamName } from './deploySettings';

/**
 * What a press on the world does while a robot is held for dropping (Logan, 2026-10-19: several of the same robot
 * without going back to the builder). A click drops it and stops placing; Shift+click drops it and keeps the same
 * robot in hand, with the same team, flip and turn, for the next. A click where it does not fit drops nothing and
 * keeps it in hand. A right click stops placing, as it puts the remove cursor away. The middle button still drags
 * the view.
 */
export type PlacePress = 'drop' | 'drop-and-keep' | 'nothing' | 'stop' | 'pass';

export function placePress(button: number, shift: boolean, fits: boolean): PlacePress {
  if (button === 2) return 'stop';
  if (button !== 0) return 'pass';
  if (!fits) return 'nothing';
  return shift ? 'drop-and-keep' : 'drop';
}

/**
 * The line under the time panel while a robot is held for dropping. `outside`: the drop point is past the match's arena
 * (`?duel=` and replays of one), where a robot is out of play.
 */
export function placingLine(p: { name: string; team: number; flip: boolean; rot: Rotation; ok: boolean; reason?: string; outside?: boolean }): string {
  const how = `${teamName(p.team)}${p.flip ? ', flipped' : ''}${p.rot !== 0 ? `, turned ${p.rot}` : ''}`;
  const here = p.ok ? `fits here${p.outside ? ', but OUTSIDE THE ARENA: out of play' : ''}` : `blocked: ${p.reason ?? 'move the cursor into the world'}`;
  // Whether it fits comes first: on a narrow window the end of the line is cut off.
  return `PLACING ${p.name} as ${how}: ${here}   click drops   Shift+click keeps placing   F flips   R turns   Esc or right click stops`;
}

/**
 * The notice when a robot is dropped outside the arena (Logan, 2026-11-05: an enemy placed out there was out of play
 * and out of radar range, which made testing confusing). Undefined inside it.
 */
export function outsideArenaNotice(name: string, team: number, arena: Readonly<Arena>, at: { x: number; y: number }): string | undefined {
  if (inArena(arena, at)) return undefined;
  const where = Math.abs(at.x) > arena.x ? `${Math.round(Math.abs(at.x))} m from the middle, past its ${arena.x} m edge` : `${Math.round(at.y)} m up, over its ${arena.y} m ceiling`;
  return `${name} (${teamName(team)}) is outside the arena, ${where}: out of play in a match, and robots inside may never see or chase it.`;
}
