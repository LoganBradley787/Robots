// Mend: the overburn frame (same one-frame neck, full throttle for good) that keeps its neck whole by repair. It
// scraps the spare armor on its nose into its tank while it waits, then, burning, heals whichever neck frame has a
// crack (the strain gauge beside the neck reads the worst one). A heal on a cracked part mends its seams (structure
// rule, fork 4 A) and costs from the tank like health. When the spares run out, the neck goes.
const wait = param('wait', 1.5, { min: 0, max: 30 }); // seconds before lighting the boosters
const crack = param('crack', 0.05, { min: 0, max: 1 }); // gauge fatigue that starts a heal

function setup() {
  state.t = 0;
}

function tick() {
  state.t += dt;
  // Spares into the tank first, one at a time (a scrap takes a moment).
  const spares = parts.filter((p) => p.tags.includes('spare'));
  const busy = jobs()?.jobs ?? [];
  if (spares.length > 0 && !busy.some((j) => j.kind === 'scrap')) scrap(spares[0].id);
  const go = state.t >= wait || keys.down('w');
  set('booster', 'throttle', go ? 1 : 0);
  const tired = get('gauge', 'fatigue') ?? 0;
  if (tired > crack && !busy.some((j) => j.kind === 'heal')) {
    for (const p of parts.filter((q) => q.tags.includes('neck'))) {
      const r = heal(p.id);
      if (r && r.ok) break;
    }
  }
}
