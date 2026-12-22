import type { Behavior } from './registry';
import { heatScale } from '../world/heat';

/**
 * A laser (M14): while `fire` is above 0.5 and a core is in charge it asks for its full `powerDraw`, and keeps the
 * share it was granted as `beam` (0 to 1) for the world to burn with right after the physics step. Otherwise its beam
 * is 0 and it asks for nothing. The beam itself is the world's (`World.runLasers`): it needs the ray casts.
 * Heat (world rule): past half full it asks for less and burns weaker, down to nothing at full (`heatScale`).
 */
export const laser: Behavior = {
  config: [],
  needsActs: true,
  plan(ctx) {
    const part = ctx.part;
    if (!ctx.controlled || ctx.value('fire') <= 0.5) {
      part.beam = 0;
      return undefined;
    }
    const scale = heatScale(part);
    if (scale === 1) {
      return {
        load: 1,
        run: (grant) => {
          // Limp rule: a hurt laser burns weaker for the same draw.
          const k = ctx.limp === undefined ? 1 : ctx.limp();
          part.beam = k === 1 ? grant : grant * k;
        },
      };
    }
    return {
      load: scale,
      run: (grant) => {
        // Heat rule: a hot laser burns with what it asked for. Limp rule on top: a hurt laser burns weaker still.
        const k = ctx.limp === undefined ? 1 : ctx.limp();
        part.beam = k === 1 ? grant * scale : grant * scale * k;
      },
    };
  },
};
