import type { Behavior } from './registry';

/**
 * A drill: while `on` is above 0 and a core is in charge it asks for `powerDraw` times `on`, and
 * keeps what it was granted as `drill` (0 to 1) for the world to grind with right after the physics step: the terrain
 * cells and the parts just past its tip (`World.runDrills`, it needs the grid and ray casts). Off, it asks for nothing.
 */
export const drill: Behavior = {
  config: [],
  needsActs: true,
  plan(ctx) {
    const part = ctx.part;
    const on = Math.max(0, Math.min(1, ctx.value('on')));
    if (!ctx.controlled || on <= 0) {
      part.drill = 0;
      return undefined;
    }
    return {
      load: on,
      run: (grant) => {
        part.drill = on * grant;
      },
    };
  },
  output(part, name) {
    if (name === 'biting') return part.biting ?? 0;
    return undefined;
  },
};
