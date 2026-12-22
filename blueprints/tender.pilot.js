// Tender: a carrier that hovers back from the fight with two gun drones docked under it. It lets them go, keeps its
// two belly ports open, and when a drone comes home (CLANK) it is part of the tender: its battery fills from the
// tender's small reactor through the shared pool, and the tender's repair mends its hurt parts, paid by scrapping the
// tender's own stock plates. Full and whole, the drone is let go again. Nothing here is special to docking: a docked
// drone's parts are the tender's own parts while it is docked.

const height = param('height', 30, { min: 5, max: 80 }); // m it hovers at
const back = param('back', 170, { min: 0, max: 300 }); // m it keeps back from the nearest enemy
const full = param('full', 0.95, { min: 0.2, max: 1 }); // battery share a drone is let go at

function setup() {
  state.base = 0.5;
  state.home = self.pos.x;
  state.since = {};
}

function fly(tx, ty) {
  const err = clamp(ty - self.pos.y, -5, 5);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  const lift = clamp(state.base + 0.15 * err - 0.3 * self.vel.y, 0, 1);
  const dx = clamp(tx - self.pos.x, -10, 10);
  const want = clamp(-0.04 * dx + 0.15 * self.vel.x, -0.2, 0.2);
  // Level on its own: an integral takes out a lean its weight puts on it.
  state.trim = clamp((state.trim ?? 0) + 0.5 * (want - self.angle) * dt, -0.5, 0.5);
  const turn = clamp(3 * (want - self.angle) - 2 * self.angVel + state.trim, -1, 1);
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  // Every lifter it holds, a docked drone's too, harder on one side to level.
  const lifters = parts.filter((p) => p.tags.some((t) => t === 'lift' || t.endsWith('.lift')));
  let span = 0.5;
  const along = lifters.map((p) => {
    const m = p.mid;
    const x = c * (m.x - self.pos.x) + s * (m.y - self.pos.y);
    span = Math.max(span, Math.abs(x));
    return x;
  });
  lifters.forEach((p, i) => set(p.id, 'throttle', clamp(lift + 0.3 * turn * along[i] / span, 0, 1)));
  set('gyro', 'spin', -turn);
}

/** The tender's own port for a bay (the drone's carries the bay's name as its scope, `bay1.port`). */
function portOf(bay) {
  return parts.find((p) => p.type === 'dockport' && p.tags.includes(bay) && !p.tags.some((t) => t.startsWith(bay + '.')));
}

function tick() {
  const enemy = contacts.find((c) => c.side === 'enemy' && c.core);
  const tx = enemy ? enemy.pos.x + (self.pos.x < enemy.pos.x ? -back : back) : state.home;
  fly(tx, height);
  let short = false;
  for (const bay of ['bay1', 'bay2']) {
    const port = portOf(bay);
    if (!port) continue;
    const docked = get(port.id, 'docked') > 0.5;
    if (!docked) {
      // Open for a drone coming home.
      set(port.id, 'latch', 1);
      set(port.id, 'release', 0);
      delete state.since[bay];
      continue;
    }
    if (state.since[bay] === undefined) {
      state.since[bay] = time;
      if (self.age > 1) log(`${bay}: drone home, mending and charging`);
    }
    // Mend: heal every hurt part of the drone that is not in use.
    const hurt = own({ of: bay, hurt: true });
    for (const p of hurt) {
      if (p.busy > 0) continue;
      const r = heal(p.id);
      if (!r.ok && r.why === 'tank short') short = true;
    }
    // Charge: its batteries fill from the pool while it is docked.
    const cells = parts.filter((p) => p.tags.includes(bay) && p.type === 'battery');
    let charge = 1;
    for (const p of cells) charge = Math.min(charge, get(p.id, 'charge'));
    const ready = hurt.length === 0 && charge >= full;
    set(port.id, 'latch', ready ? 0 : 1);
    set(port.id, 'release', ready ? 1 : 0);
    if (ready && self.age > 1) log(`${bay}: drone away (${Math.round(100 * charge)}% charge, ${Math.round(time - state.since[bay])} s docked)`);
  }
  // The tank ran dry: sell a stock plate for juice.
  if (short && tank() < 5) {
    const stock = own({ of: 'stock' });
    if (stock.length > 0) {
      const r = scrap(stock[0].id);
      if (r.ok) log(`scrapping ${stock[0].id} for juice`);
    }
  }
}
