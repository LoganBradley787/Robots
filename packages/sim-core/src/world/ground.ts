import type { WorldFile } from './WorldFile';

/**
 * Where a world's ground is, as scripts read it (the global `ground`, `04`): its top surface is at height `y` and runs
 * from -x to x, in meters, so a robot is over it while |pos.x| <= x. A fact about the world's file (`buildWorld` lays
 * the ground centered on 0 with its top at 0), not a match rule like `arena`: past its ends a robot falls off the
 * world. Every world file has a ground today; null is kept for a world with none or an endless one.
 */
export interface Ground {
  x: number;
  y: number;
}

/** The ground of a world file. */
export function groundOf(file: Pick<WorldFile, 'ground'>): Ground {
  return { x: file.ground.width / 2, y: 0 };
}
